'use client'

/**
 * Configurações › Integrações › Modo homologação (só o Administrador): liga a fase de testes com os
 * funcionários e, no fim, apaga as vendas, o financeiro e os movimentos de estoque feitos nela.
 */
import { useCallback, useEffect, useState } from 'react'
import { ConfirmacaoComSenha, cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type Linha = { lista: string; rotulo: string; apagados: number }
type Situacao = {
  ativo: boolean
  ligadoEm?: string
  ligadoPor?: string
  encerradoEm?: string
  encerradoPor?: string
  resumo: Linha[]
  semCopia: boolean
  apagado?: Linha[]
}

const diaEHora = (iso?: string) => {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''
}

function ListaDeLinhas({ linhas, vazio }: { linhas: Linha[]; vazio: string }) {
  if (!linhas.length) return <p className="text-sm text-muted-foreground">{vazio}</p>
  return (
    <ul className="list-disc space-y-0.5 pl-5 text-sm">
      {linhas.map((l) => (
        <li key={l.lista}>
          {l.apagados} em {l.rotulo}
        </li>
      ))}
    </ul>
  )
}

export function PainelHomologacao() {
  const { recarregarPerfil } = useSessaoDoUsuario()
  const [situacao, setSituacao] = useState<Situacao | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [pedindo, setPedindo] = useState<'ligar' | 'encerrar' | null>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Situacao>('/configuracoes/homologacao')
      setSituacao(data)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar a situação do modo homologação.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function executar(acao: 'ligar' | 'encerrar', token: string) {
    // Erro aqui aparece no quadro da senha (ConfirmacaoComSenha mostra a mensagem da ação).
    const { data } = await clienteHttp.post<Situacao>(`/configuracoes/homologacao/${acao}`, {}, cabecalhoConfirmacao(token))
    setSituacao(data)
    setPedindo(null)
    setAviso(acao === 'ligar' ? 'Modo homologação ligado. A faixa de aviso já aparece em todas as telas.' : 'Homologação encerrada. O sistema voltou ao funcionamento normal.')
    // Atualiza a faixa do alto (a tela pode recarregar: a situação e o que foi apagado vêm do servidor).
    await recarregarPerfil()
  }

  const ativo = situacao?.ativo === true
  // O que o último encerramento apagou (gravado no servidor).
  const apagado = !ativo && situacao?.encerradoEm ? (situacao.apagado ?? null) : null

  return (
    <CardPadrao titulo="Modo homologação (fase de testes)">
      <div className="max-w-2xl space-y-5 text-sm">
        <p className="text-muted-foreground">
          Para os funcionários usarem o sistema no dia a dia sem dinheiro de verdade. Só o Administrador liga e encerra, com a senha.
        </p>

        {erro ? (
          <p role="alert" className="text-destructive">
            {erro}
          </p>
        ) : null}

        {situacao ? (
          <p
            role="status"
            data-homologacao-situacao={ativo ? 'ligado' : 'desligado'}
            className={ativo ? 'rounded-md border border-amber-600 bg-amber-400/20 p-3 font-semibold' : 'rounded-md border border-border bg-muted/30 p-3 font-medium'}
          >
            {ativo
              ? `Situação: LIGADO desde ${diaEHora(situacao.ligadoEm)}${situacao.ligadoPor ? `, por ${situacao.ligadoPor}` : ''}.`
              : `Situação: DESLIGADO.${situacao.encerradoEm ? ` Última fase encerrada em ${diaEHora(situacao.encerradoEm)}${situacao.encerradoPor ? `, por ${situacao.encerradoPor}` : ''}.` : ''}`}
          </p>
        ) : !erro ? (
          <p className="text-muted-foreground">Carregando…</p>
        ) : null}

        <div className="space-y-2">
          <p className="font-medium">Com o modo ligado:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Pix:</strong> o QR Code é de teste e não vai ao banco. Quem recebe (caixa ou vendedor) clica em “Confirmar Pix (homologação)” e a venda fecha.
            </li>
            <li>
              <strong>Cartão:</strong> passa pelo simulador, sem pinpad e sem cobrar. Valor terminado em 51 centavos é negado, para testar a recusa.
            </li>
            <li>
              <strong>Link de cartão:</strong> usa o simulador (precisa de um cartão de crédito cadastrado em Financeiro › Cartões de pagamento).
            </li>
            <li>
              <strong>Boleto:</strong> sai de teste, com números que não existem em banco nenhum. Nada é registrado no banco.
            </li>
            <li>
              <strong>Nota fiscal:</strong> continua em homologação na Focus NFe (sem valor fiscal).
            </li>
            <li>Uma faixa “HOMOLOGAÇÃO — dados de teste” aparece em todas as telas e no comprovante do caixa.</li>
          </ul>
          <p className="text-muted-foreground">
            As regras do sistema continuam valendo (turno do caixa, cliente aprovado, saldo de estoque, limite de desconto, senhas e permissões): são elas que
            estão sendo testadas. As configurações de banco, TEF e link de cartão gravadas não mudam; voltam a valer ao encerrar.
          </p>
        </div>

        <div className="space-y-2">
          <p className="font-medium">Ao encerrar:</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              <strong>Volta ao que era quando o modo foi ligado:</strong> orçamentos, pedidos de venda, devoluções, notas, Pix, links, turnos de caixa, contas a
              receber e a pagar, movimentações e conciliações, pedidos de compra, entradas de nota, requisições, separação, cargas,
              chamadas da logística e todo o estoque (saldo de cada produto e endereços).
            </li>
            <li>
              <strong>Fica como estiver:</strong> clientes, produtos, fornecedores e demais cadastros, cargos e permissões, configurações, ponto e folha. Produto
              cadastrado durante a fase fica com saldo zero.
            </li>
            <li>A numeração de orçamentos, pedidos e notas continua de onde parou (os números usados nos testes não se repetem).</li>
            <li>O sistema guarda uma cópia completa dos dados ao ligar e outra ao encerrar, na pasta de backups do servidor.</li>
          </ul>
        </div>

        {ativo && situacao ? (
          <div className="space-y-2 rounded-md border border-border p-3" data-homologacao-resumo>
            <p className="font-medium">Se encerrar agora, o sistema apaga o que foi criado na fase:</p>
            {situacao.semCopia ? (
              <p role="alert" className="text-destructive">
                A cópia dos dados do início da fase não foi encontrada no servidor. O encerramento fica bloqueado: fale com o suporte.
              </p>
            ) : (
              <ListaDeLinhas linhas={situacao.resumo} vazio="Nada foi criado ainda." />
            )}
            <p className="text-muted-foreground">O que já existia antes e foi alterado na fase (um título recebido, por exemplo) também volta ao que era.</p>
          </div>
        ) : null}

        {apagado ? (
          <div className="space-y-2 rounded-md border border-emerald-600/40 bg-emerald-50 p-3 dark:bg-emerald-950/30" role="status" data-homologacao-apagado>
            <p className="font-medium">Dados de teste apagados no último encerramento:</p>
            <ListaDeLinhas linhas={apagado} vazio="Não havia nada para apagar." />
          </div>
        ) : null}

        {aviso ? (
          <p role="status" className="text-emerald-700 dark:text-emerald-400">
            {aviso}
          </p>
        ) : null}

        {pedindo ? (
          <div className="rounded-md border border-border p-3" data-homologacao-confirmar={pedindo}>
            <ConfirmacaoComSenha
              mensagem={
                pedindo === 'ligar'
                  ? 'Ligar o modo homologação: Pix, cartão, link e boleto passam a ser simulados para todos os usuários, e o sistema guarda uma cópia dos dados de agora. Vendas feitas a partir daqui serão apagadas ao encerrar.'
                  : 'Encerrar a homologação: as vendas, o financeiro, as compras e os movimentos de estoque feitos na fase serão apagados e o estoque volta ao saldo de quando o modo foi ligado. Isto não pode ser desfeito pela tela.'
              }
              onConfirmar={(token) => executar(pedindo, token)}
              onCancelar={() => setPedindo(null)}
            />
          </div>
        ) : situacao ? (
          <div className="flex flex-wrap gap-2">
            {ativo ? (
              <Button
                type="button"
                variant="destructive"
                name="homologacao-encerrar"
                className="min-h-11"
                disabled={situacao.semCopia}
                onClick={() => {
                  setAviso('')
                  setPedindo('encerrar')
                }}
              >
                Encerrar a homologação e apagar os dados de teste
              </Button>
            ) : (
              <BotaoPrimario
                type="button"
                name="homologacao-ligar"
                onClick={() => {
                  setAviso('')
                  setPedindo('ligar')
                }}
              >
                Ligar o modo homologação
              </BotaoPrimario>
            )}
            <Button type="button" variant="outline" name="homologacao-atualizar" className="min-h-11" onClick={() => void carregar()}>
              Atualizar
            </Button>
          </div>
        ) : null}
      </div>
    </CardPadrao>
  )
}
