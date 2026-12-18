'use client'

/**
 * Configurações › Integrações › Link de cartão: liga o link de pagamento por cartão de crédito
 * na tela do orçamento e define as regras (validade, parcelas, cartão cadastrado).
 */
import { useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import {
  CONFIGURACAO_LINK_CARTAO_PADRAO,
  PROVEDORES_LINK_CARTAO,
  normalizarConfiguracaoLinkCartao,
  validarConfiguracaoLinkCartao,
  type ConfiguracaoLinkCartao,
  type ProvedorLinkCartao,
} from '@/lib/financeiro/link-cartao'
import { clienteHttp } from '@/services/api'

type CartaoDaLista = { id: string; nomeExibicao: string; tipo: string; ativo?: boolean }

export function PainelLinkCartao({ podeAlterar }: { podeAlterar: boolean }) {
  const [config, setConfig] = useState<ConfiguracaoLinkCartao>(CONFIGURACAO_LINK_CARTAO_PADRAO)
  const [cartoes, setCartoes] = useState<CartaoDaLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ texto: string; erro: boolean } | null>(null)

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ linkCartao: ConfiguracaoLinkCartao }>('/configuracoes/link-cartao'),
      clienteHttp.get<{ cartoes: CartaoDaLista[] }>('/cartoes-pagamento').catch(() => ({ data: { cartoes: [] as CartaoDaLista[] } })),
    ])
      .then(([c, lista]) => {
        setConfig(normalizarConfiguracaoLinkCartao(c.data.linkCartao))
        setCartoes((lista.data.cartoes ?? []).filter((x) => x.tipo === 'credito'))
      })
      .catch((e) => setMensagem({ texto: extrairMensagemApi(e, 'Não foi possível carregar a configuração do link de cartão.'), erro: true }))
      .finally(() => setCarregando(false))
  }, [])

  const problema = validarConfiguracaoLinkCartao(config)
  const bloqueado = carregando || !podeAlterar
  const mudar = (parte: Partial<ConfiguracaoLinkCartao>) => setConfig((c) => ({ ...c, ...parte }))
  const simulador = config.provedor === 'simulador'

  async function salvar() {
    if (problema) {
      setMensagem({ texto: problema, erro: true })
      return
    }
    setSalvando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.put<{ linkCartao: ConfiguracaoLinkCartao }>('/configuracoes/link-cartao', config)
      setConfig(normalizarConfiguracaoLinkCartao(data.linkCartao))
      setMensagem({ texto: 'Configuração do link de cartão salva.', erro: false })
    } catch (e) {
      setMensagem({ texto: extrairMensagemApi(e, 'Não foi possível salvar a configuração do link de cartão.'), erro: true })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao titulo="Link de pagamento por cartão de crédito">
      <div className="max-w-xl space-y-5">
        <p className="text-sm text-muted-foreground">
          Com o link ligado, o vendedor gera na tela do orçamento um endereço de pagamento e envia ao cliente. O cliente paga com o cartão
          de crédito, e o sistema conclui a venda sozinho quando a empresa de pagamento confirma. Só cliente autorizado no cadastro
          (Clientes › Contato) recebe link.
        </p>

        <fieldset className="space-y-3" disabled={bloqueado}>
          <legend className="sr-only">Configuração do link de cartão</legend>
          <label htmlFor="link-cartao-ativo" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
            <input
              type="checkbox"
              id="link-cartao-ativo"
              name="link-cartao-ativo"
              className="mt-0.5 h-4 w-4"
              checked={config.ativo}
              onChange={(e) => mudar({ ativo: e.target.checked })}
            />
            <span>
              <span className="font-medium">Usar link de cartão no orçamento</span>
              <span className="block text-muted-foreground">Desligado: o botão de gerar link não aparece para o vendedor.</span>
            </span>
          </label>

          <div className="space-y-1">
            <label htmlFor="link-cartao-provedor" className="text-sm font-medium">
              Empresa de pagamento
            </label>
            <select
              id="link-cartao-provedor"
              name="link-cartao-provedor"
              className={classesCampo}
              value={config.provedor}
              onChange={(e) => mudar({ provedor: e.target.value as ProvedorLinkCartao })}
            >
              {PROVEDORES_LINK_CARTAO.map((p) => (
                <option key={p.valor} value={p.valor}>
                  {p.rotulo}
                </option>
              ))}
            </select>
            {simulador ? (
              <p className="text-xs text-amber-700 dark:text-amber-400" role="note">
                Simulador: a página de pagamento é do próprio sistema e nenhum dinheiro é cobrado. Só gera link em ambiente de teste; no sistema
                em produção o botão do orçamento avisa que falta a empresa de pagamento. Para receber de
                verdade é preciso integrar uma empresa de pagamento, que ainda não foi escolhida.
              </p>
            ) : null}
          </div>

          <div className="space-y-1">
            <label htmlFor="link-cartao-cartao" className="text-sm font-medium">
              Cartão de crédito do link (taxas e prazos)
            </label>
            <select
              id="link-cartao-cartao"
              name="link-cartao-cartao"
              className={classesCampo}
              value={config.cartaoId}
              onChange={(e) => mudar({ cartaoId: e.target.value })}
            >
              <option value="">Escolha o cartão…</option>
              {cartoes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nomeExibicao}
                  {c.ativo === false ? ' (inativo)' : ''}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              Cadastrado em Financeiro › Cartões de Pagamento. As taxas e os prazos dele geram os recebíveis das vendas pagas por link.
              {!carregando && !cartoes.length ? ' Nenhum cartão de crédito cadastrado ainda.' : ''}
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <InputPadrao
              rotulo="Validade do link (horas)"
              id="link-cartao-validade"
              name="link-cartao-validade"
              type="number"
              min={1}
              max={168}
              value={String(config.validadeHoras)}
              onChange={(e) => mudar({ validadeHoras: Number(e.target.value) || 0 })}
            />
            <InputPadrao
              rotulo="Máximo de parcelas no link"
              id="link-cartao-parcelas"
              name="link-cartao-parcelas"
              type="number"
              min={1}
              max={18}
              value={String(config.parcelasMaximas)}
              onChange={(e) => mudar({ parcelasMaximas: Number(e.target.value) || 0 })}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            Validade de 1 a 168 horas (7 dias); parcelas de 1 a 18. A condição de pagamento do orçamento pode limitar ainda mais as parcelas.
          </p>

          <label htmlFor="link-cartao-exigir-final" className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
            <input
              type="checkbox"
              id="link-cartao-exigir-final"
              name="link-cartao-exigir-final"
              className="mt-0.5 h-4 w-4"
              checked={config.exigirCartaoCadastrado}
              onChange={(e) => mudar({ exigirCartaoCadastrado: e.target.checked })}
            />
            <span>
              <span className="font-medium">Aceitar só cartão com final cadastrado no cliente</span>
              <span className="block text-muted-foreground">
                O valor é primeiro reservado no cartão; o sistema confere os 4 últimos dígitos com o cadastro do cliente e só então cobra. Se
                o final não estiver cadastrado, a reserva é solta, nada é cobrado e o vendedor é avisado. Desligado: qualquer cartão do
                cliente autorizado é aceito.
              </span>
            </span>
          </label>
        </fieldset>

        {problema && !carregando ? (
          <p className="text-sm text-destructive" role="alert">
            {problema}
          </p>
        ) : null}
        {!podeAlterar ? <p className="text-sm text-muted-foreground">Você pode ver, mas só quem tem “Configurações: editar” altera.</p> : null}
        <div className="flex items-center gap-3">
          <BotaoPrimario type="button" name="link-cartao-salvar" onClick={() => void salvar()} disabled={carregando || salvando || !podeAlterar}>
            {salvando ? 'Salvando…' : 'Salvar link de cartão'}
          </BotaoPrimario>
          {mensagem ? (
            <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-emerald-600 dark:text-emerald-400'}>
              {mensagem.texto}
            </p>
          ) : null}
        </div>
      </div>
    </CardPadrao>
  )
}
