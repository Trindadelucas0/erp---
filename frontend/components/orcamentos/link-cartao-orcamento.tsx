'use client'

/**
 * Link de pagamento por cartão de crédito, na tela do orçamento e na lista de orçamentos.
 *
 *  - PainelGerarLinkCartao: o vendedor escolhe as parcelas e gera o link;
 *  - AvisoLinkCartao: o link em aberto do orçamento (copiar, cancelar, concluir) — enquanto ele
 *    existe, o orçamento fica travado, como no Pix;
 *  - QuadroLinksCartao: acompanhamento de todos os links do vendedor, em Vendas › Orçamentos.
 *
 * Quem confere o pagamento e conclui a venda é o servidor (lib/servidor/link-cartao.ts).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { usePodeReceberNoOrcamento } from '@/components/orcamentos/pix-aguardando'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { normalizarRegrasPagamento, recusaFormaMaisCara, recusaFormaNoCaixa } from '@/lib/financeiro/regras-pagamento'
import { formatarMoeda, type OrcamentoRecebimento } from '@/lib/receber-pagamento-orcamento'
import { clienteHttp } from '@/services/api'

export type LinkCartaoDaTela = {
  id: string
  orcamentoId: string
  orcamentoNumero: string
  clienteNome: string
  valor: number
  parcelas: number
  situacao: 'ativa' | 'paga' | 'cancelada' | 'expirada' | 'concluida'
  url: string
  expiraEm: string
  pagoEm: string | null
  finalCartao: string
  provedorNome: string
  simulado: boolean
  criadoEm: string
  criadoPor: string
  ultimaRecusa: string
  pendencia: string
  venda?: { id?: string; numero?: number; nota?: { numero?: number | string } | null } | null
  concluidaPeloSistema?: boolean
  meu?: boolean
}

type SituacaoDoServico = { ativo: boolean; motivo: string; simulado: boolean; parcelasMaximas: number; exigirCartaoCadastrado: boolean }

const INTERVALO_MS = 15_000

const dataHora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Endereço completo do link (o do simulador é uma página do próprio sistema). */
export const enderecoDoLink = (url: string) => (url.startsWith('/') && typeof window !== 'undefined' ? `${window.location.origin}${url}` : url)

const emXVezes = (l: { valor: number; parcelas: number }) => `${formatarMoeda(l.valor)} em ${l.parcelas}x no crédito`

// ─── Link do orçamento ───────────────────────────────────────────────────────

type DoOrcamento = { link: LinkCartaoDaTela | null; trava: string }
const SEM_LINK: DoOrcamento = { link: null, trava: '' }

/** O link em aberto do orçamento. Enquanto existe, confere de tempos em tempos; quando some, chama `aoSumir`. */
export function useLinkCartaoDoOrcamento(orcamentoId: string | null, aoSumir: () => void) {
  const [estado, setEstado] = useState<DoOrcamento>(SEM_LINK)
  const tinha = useRef(false)
  const avisar = useRef(aoSumir)
  avisar.current = aoSumir

  const conferir = useCallback(async () => {
    if (!orcamentoId) return
    try {
      const { data } = await clienteHttp.get<DoOrcamento>(`/receber-pagamento/link-cartao/orcamento/${orcamentoId}`)
      const link = data.link ?? null
      setEstado({ link, trava: link ? (data.trava ?? '') : '' })
      if (tinha.current && !link) avisar.current()
      tinha.current = !!link
    } catch {
      /* sem resposta agora: o servidor continua aplicando a trava ao gravar */
    }
  }, [orcamentoId])

  useEffect(() => {
    tinha.current = false
    setEstado(SEM_LINK)
    void conferir()
  }, [conferir])

  const temLink = !!estado.link
  useEffect(() => {
    if (!temLink) return
    const relogio = window.setInterval(() => void conferir(), INTERVALO_MS)
    return () => window.clearInterval(relogio)
  }, [temLink, conferir])

  return { ...estado, conferir }
}

function BotaoCopiarLink({ link, nome }: { link: LinkCartaoDaTela; nome: string }) {
  const [copiado, setCopiado] = useState(false)
  const [erro, setErro] = useState('')
  async function copiar() {
    try {
      await navigator.clipboard.writeText(enderecoDoLink(link.url))
      setCopiado(true)
      setErro('')
    } catch {
      setErro('Não deu para copiar sozinho. Selecione o endereço e copie.')
    }
  }
  return (
    <>
      <Button type="button" variant="outline" name={nome} className="min-h-11 bg-background" onClick={() => void copiar()}>
        {copiado ? 'Link copiado' : 'Copiar o link'}
      </Button>
      {erro ? (
        <span role="alert" className="self-center text-destructive">
          {erro}
        </span>
      ) : null}
    </>
  )
}

/** Aviso do link em aberto, no alto do orçamento: o endereço para enviar, a trava e o cancelamento. */
export function AvisoLinkCartao({ link, trava, aoMudar }: { link: LinkCartaoDaTela; trava: string; aoMudar: () => void }) {
  const [confirmando, setConfirmando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')

  async function pedir(oQue: 'cancelar' | 'concluir', falhou: string) {
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post(`/receber-pagamento/link-cartao/${link.id}/${oQue}`, {})
      setConfirmando(false)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, falhou))
    } finally {
      setOcupado(false)
      aoMudar()
    }
  }

  return (
    <div id="orcamento-link-cartao" role="status" data-link-situacao={link.situacao} className="space-y-2 rounded-md border border-amber-500/60 bg-amber-50 p-3 text-sm print:hidden dark:bg-amber-950/30">
      <p className="font-medium">{trava}</p>
      {link.simulado ? <p>Link do simulador: não movimenta dinheiro de verdade.</p> : null}
      {link.situacao === 'paga' ? (
        <>
          <p>
            Pago com o cartão final {link.finalCartao || '—'}.{' '}
            {link.pendencia
              ? `A venda ainda não foi concluída: ${link.pendencia} O sistema tenta de novo sozinho a cada 5 minutos.`
              : 'O sistema conclui o recebimento sozinho em instantes.'}
          </p>
          <Button type="button" name="concluir-link-cartao" className="min-h-11" disabled={ocupado} onClick={() => void pedir('concluir', 'Não foi possível concluir o recebimento.')}>
            {ocupado ? 'Concluindo…' : 'Concluir o recebimento agora'}
          </Button>
        </>
      ) : confirmando ? (
        <>
          <p>O link que o cliente recebeu deixa de valer. Se ele ainda for pagar, você terá de gerar e enviar outro. Cancelar o link?</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" name="confirmar-cancelar-link-cartao" className="min-h-11" disabled={ocupado} onClick={() => void pedir('cancelar', 'Não foi possível cancelar o link. O orçamento continua travado.')}>
              {ocupado ? 'Cancelando…' : 'Sim, cancelar o link'}
            </Button>
            <Button type="button" variant="outline" name="manter-link-cartao" className="min-h-11" disabled={ocupado} onClick={() => setConfirmando(false)}>
              Manter o link
            </Button>
          </div>
        </>
      ) : (
        <>
          <p>
            {emXVezes(link)}. Envie o endereço abaixo ao cliente. Os campos ficam travados para o valor não mudar; quando o cliente pagar, a
            venda é concluída sozinha.
          </p>
          <label htmlFor="orcamento-link-cartao-endereco" className="block font-medium">
            Endereço do link
          </label>
          <input
            id="orcamento-link-cartao-endereco"
            name="link-cartao-endereco"
            readOnly
            className={classesCampo}
            value={enderecoDoLink(link.url)}
            onFocus={(e) => e.currentTarget.select()}
          />
          {link.ultimaRecusa ? (
            <p role="alert" className="text-destructive" id="orcamento-link-cartao-recusa">
              {link.ultimaRecusa}
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <BotaoCopiarLink link={link} nome="copiar-link-cartao" />
            <Button type="button" variant="outline" name="cancelar-link-cartao-e-editar" className="min-h-11 bg-background" onClick={() => setConfirmando(true)}>
              Cancelar o link e editar
            </Button>
          </div>
        </>
      )}
      {erro ? (
        <p id="orcamento-link-cartao-erro" role="alert" className="text-destructive">
          {erro}
        </p>
      ) : null}
    </div>
  )
}

/** Painel "Enviar link de cartão": parcelas e o botão de gerar. O valor é sempre o do orçamento. */
export function PainelGerarLinkCartao({ orcamentoId, aoGerar, aoFechar }: { orcamentoId: string; aoGerar: () => void; aoFechar: () => void }) {
  const [servico, setServico] = useState<SituacaoDoServico | null>(null)
  const [detalhe, setDetalhe] = useState<OrcamentoRecebimento | null>(null)
  const [parcelas, setParcelas] = useState(1)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const caixaRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    caixaRef.current?.scrollIntoView({ block: 'nearest' })
    clienteHttp
      .get<SituacaoDoServico>('/receber-pagamento/link-cartao')
      .then(({ data }) => setServico(data))
      .catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível conferir o link de cartão.')))
  }, [])

  // A condição do orçamento, para oferecer só as parcelas que ela aceita (o servidor confere de novo ao gerar).
  useEffect(() => {
    let ativo = true
    clienteHttp
      .get<{ orcamento: OrcamentoRecebimento }>(`/receber-pagamento/orcamentos/${orcamentoId}`)
      .then(({ data }) => {
        if (ativo) setDetalhe(data.orcamento)
      })
      .catch((e) => {
        if (ativo) setErro(extrairMensagemApi(e, 'Não foi possível ler a condição de pagamento do orçamento.'))
      })
    return () => {
      ativo = false
    }
  }, [orcamentoId])

  async function gerar() {
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post('/receber-pagamento/link-cartao', { orcamentoId, parcelas: parcelaValida })
      aoGerar()
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível gerar o link de cartão.'))
    } finally {
      setOcupado(false)
    }
  }

  const maximo = Math.max(1, servico?.parcelasMaximas ?? 1)
  // As mesmas regras do servidor: limite de parcelas da condição e custo maior que o negociado.
  const motivoDaParcela = (n: number): string => {
    if (!detalhe) return ''
    const formas = detalhe.formasPagamento ?? []
    const regras = normalizarRegrasPagamento(detalhe.regrasPagamento)
    const negociado = detalhe.pagamentoNegociado ?? null
    const custos = detalhe.custoCondicao ?? null
    const limite = Number(detalhe.parcelasCredito) || 0
    return (
      recusaFormaNoCaixa(regras, formas, negociado, custos, 'cartao_credito', n) ||
      (formas.length && limite && n > limite ? `A condição deste orçamento aceita o crédito em até ${limite}x.` : '') ||
      recusaFormaMaisCara(regras, negociado, custos, 'cartao_credito', n)
    )
  }
  const todas = Array.from({ length: maximo }, (_, i) => i + 1)
  const liberadas = detalhe ? todas.filter((n) => !motivoDaParcela(n)) : []
  const parcelaValida = liberadas.includes(parcelas) ? parcelas : liberadas[0] ?? 0
  const semParcela = !!detalhe && liberadas.length === 0
  return (
    <div ref={caixaRef} id="gerar-link-cartao" className="print:hidden">
      <CardPadrao
        titulo="Enviar link de cartão de crédito"
        acoes={
          <Button type="button" variant="outline" name="gerar-link-cartao-fechar" disabled={ocupado} onClick={aoFechar}>
            Fechar
          </Button>
        }
      >
        <div className="max-w-xl space-y-3 text-sm">
          {!servico && !erro ? <p role="status" className="text-muted-foreground">Conferindo…</p> : null}
          {servico && !servico.ativo ? (
            <p role="alert" className="text-destructive">
              {servico.motivo}
            </p>
          ) : null}
          {servico?.ativo ? (
            <>
              <p className="text-muted-foreground">
                O cliente recebe um endereço e paga com o cartão de crédito dele. O valor é o do orçamento.
                {servico.exigirCartaoCadastrado ? ' Só é aceito cartão com final cadastrado no cliente.' : ''}
                {servico.simulado ? ' Atenção: o link está no simulador e não movimenta dinheiro de verdade.' : ''}
              </p>
              <div className="space-y-1">
                <label htmlFor="link-cartao-parcelas-orcamento" className="font-medium">
                  Parcelas
                </label>
                <select
                  id="link-cartao-parcelas-orcamento"
                  name="link-cartao-parcelas"
                  className={classesCampo}
                  value={parcelaValida}
                  disabled={ocupado || !liberadas.length}
                  aria-describedby="link-cartao-parcelas-aviso"
                  onChange={(e) => setParcelas(Number(e.target.value) || 1)}
                >
                  {liberadas.map((n) => (
                    <option key={n} value={n}>
                      {n}x
                    </option>
                  ))}
                </select>
                {!detalhe && !erro ? (
                  <p id="link-cartao-parcelas-aviso" role="status" className="text-xs text-muted-foreground">
                    Conferindo a condição do orçamento…
                  </p>
                ) : semParcela ? (
                  <p id="link-cartao-parcelas-aviso" role="alert" className="text-destructive">
                    O link de cartão não pode ser usado neste orçamento: {motivoDaParcela(1)}
                  </p>
                ) : detalhe && liberadas.length < todas.length ? (
                  <p id="link-cartao-parcelas-aviso" role="status" className="text-xs text-muted-foreground">
                    A condição deste orçamento libera o link em até {liberadas[liberadas.length - 1]}x.
                  </p>
                ) : null}
              </div>
              <BotaoPrimario type="button" name="gerar-link-cartao" className="min-h-11" disabled={ocupado || !liberadas.length} onClick={() => void gerar()}>
                {ocupado ? 'Gerando…' : 'Gerar o link'}
              </BotaoPrimario>
            </>
          ) : null}
          {erro ? (
            <p id="gerar-link-cartao-erro" role="alert" className="text-destructive">
              {erro}
            </p>
          ) : null}
        </div>
      </CardPadrao>
    </div>
  )
}

// ─── Acompanhamento (Vendas › Orçamentos) ────────────────────────────────────

function LinhaDoLink({ link, ehAdmin, aoMudar }: { link: LinkCartaoDaTela; ehAdmin: boolean; aoMudar: () => void }) {
  const [confirmando, setConfirmando] = useState<'cancelar' | 'estornar-sem-venda' | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')

  async function pedir(oQue: 'cancelar' | 'concluir' | 'estornar-sem-venda') {
    setOcupado(true)
    setErro('')
    setConfirmando(null)
    try {
      await clienteHttp.post(`/receber-pagamento/link-cartao/${link.id}/${oQue}`, {})
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível concluir a ação.'))
    } finally {
      setOcupado(false)
      aoMudar()
    }
  }

  const situacao =
    link.situacao === 'ativa'
      ? `Aguardando o cliente pagar. O link vale até ${dataHora(link.expiraEm)}. Enquanto isso o orçamento fica travado para alteração.`
      : link.situacao === 'paga'
        ? link.pendencia
          ? `Pago (cartão final ${link.finalCartao || '—'}), mas a venda não foi concluída: ${link.pendencia} O sistema tenta de novo sozinho a cada 5 minutos.`
          : 'Pago. O sistema conclui o recebimento em instantes.'
        : link.situacao === 'expirada'
          ? 'Venceu sem pagamento. Abra o orçamento e gere outro link.'
          : 'Cancelado: o link enviado ao cliente não vale mais.'
  const podeConcluir = link.meu || ehAdmin

  return (
    <li className="space-y-2 rounded-md border border-border p-3 text-sm" data-link-cartao={link.id} data-link-situacao={link.situacao}>
      <p className="font-medium">
        Orçamento nº {link.orcamentoNumero} · {link.clienteNome || 'Cliente não informado'} · {emXVezes(link)}
      </p>
      <p role="status" className={link.situacao === 'ativa' ? 'text-muted-foreground' : link.pendencia || link.situacao !== 'paga' ? 'text-destructive' : 'text-foreground'}>
        {situacao}
      </p>
      {link.situacao === 'ativa' && link.ultimaRecusa ? (
        <p role="alert" className="text-destructive">
          {link.ultimaRecusa}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Gerado em {dataHora(link.criadoEm)}
        {link.meu ? '' : ` por ${link.criadoPor}`}.{link.simulado ? ' Simulador: não movimenta dinheiro.' : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        {link.situacao === 'ativa' ? <BotaoCopiarLink link={link} nome={`link-cartao-copiar-${link.id}`} /> : null}
        {link.situacao === 'ativa' && confirmando !== 'cancelar' ? (
          <Button type="button" variant="outline" name={`link-cartao-cancelar-${link.id}`} className="min-h-11" disabled={ocupado} onClick={() => setConfirmando('cancelar')}>
            Cancelar o link
          </Button>
        ) : null}
        {link.situacao === 'paga' && link.pendencia && podeConcluir ? (
          <Button type="button" name={`link-cartao-concluir-${link.id}`} className="min-h-11" disabled={ocupado} onClick={() => void pedir('concluir')}>
            {ocupado ? 'Concluindo…' : 'Tentar concluir agora'}
          </Button>
        ) : null}
        {link.situacao === 'paga' && link.pendencia && ehAdmin && confirmando !== 'estornar-sem-venda' ? (
          <Button type="button" variant="outline" name={`link-cartao-estornar-${link.id}`} className="min-h-11" disabled={ocupado} onClick={() => setConfirmando('estornar-sem-venda')}>
            Estornar sem venda
          </Button>
        ) : null}
        <Link href={`/orcamentos/${link.orcamentoId}`} className="inline-flex min-h-11 items-center rounded-md border border-input px-3 font-medium underline">
          Abrir o orçamento
        </Link>
      </div>
      {confirmando ? (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3">
          <p>
            {confirmando === 'cancelar'
              ? 'O link enviado ao cliente deixa de valer e o orçamento volta a poder ser alterado. Cancelar o link?'
              : 'O valor é devolvido ao cartão do cliente, o link sai da lista sem virar venda e o orçamento é destravado. Estornar?'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="destructive" name={`link-cartao-confirmar-${link.id}`} className="min-h-11" disabled={ocupado} onClick={() => void pedir(confirmando)}>
              {confirmando === 'cancelar' ? 'Sim, cancelar o link' : 'Sim, estornar sem venda'}
            </Button>
            <Button type="button" variant="outline" name={`link-cartao-desistir-${link.id}`} className="min-h-11" onClick={() => setConfirmando(null)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}
      {erro ? (
        <p role="alert" className="text-destructive">
          {erro}
        </p>
      ) : null}
    </li>
  )
}

/** Quadro "Links de cartão" na lista de orçamentos: acompanha os links enviados e o que já foi pago. */
export function QuadroLinksCartao() {
  const pode = usePodeReceberNoOrcamento()
  const { perfil } = useSessaoDoUsuario()
  const [links, setLinks] = useState<LinkCartaoDaTela[] | null>(null)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ links: LinkCartaoDaTela[] }>('/receber-pagamento/link-cartao/aguardando')
      setLinks(data.links ?? [])
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os links de cartão.'))
    }
  }, [])

  useEffect(() => {
    if (!pode) return
    void carregar()
    const relogio = window.setInterval(() => void carregar(), INTERVALO_MS)
    return () => window.clearInterval(relogio)
  }, [pode, carregar])

  if (!pode || !links || (!links.length && !erro)) return null
  const concluidos = links.filter((l) => l.situacao === 'concluida')
  const outros = links.filter((l) => l.situacao !== 'concluida')
  const emAberto = links.filter((l) => l.situacao === 'ativa' || l.situacao === 'paga').length
  return (
    <div id="links-cartao" className="scroll-mt-20">
      <CardPadrao
        titulo={`Links de cartão (${emAberto})`}
        descricao="Links de cartão de crédito que você gerou no orçamento. O sistema confere o pagamento e conclui o recebimento sozinho, mesmo com esta tela fechada."
        acoes={
          <Button type="button" variant="outline" name="links-cartao-atualizar" onClick={() => void carregar()}>
            Conferir agora
          </Button>
        }
      >
        <div className="space-y-3">
          {erro ? (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          ) : null}
          {concluidos.map((c) => (
            <p key={c.id} role="status" className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30" data-link-concluido={c.id}>
              Link de {emXVezes(c)} recebido (cartão final {c.finalCartao || '—'}) — orçamento nº {c.orcamentoNumero}
              {c.clienteNome ? ` (${c.clienteNome})` : ''}.{c.venda?.numero ? ` Pedido de venda nº ${c.venda.numero}.` : ''}
              {c.venda?.nota ? ` Nota fiscal nº ${c.venda.nota.numero} emitida.` : ''}
              {c.concluidaPeloSistema ? ' Concluído pelo sistema.' : ''}
              {c.simulado ? ' Simulador: não movimentou dinheiro.' : ''}{' '}
              {c.venda?.id ? (
                <Link href={`/pedidos-venda/${c.venda.id}`} className="font-medium underline">
                  Abrir o pedido
                </Link>
              ) : null}
            </p>
          ))}
          {outros.length ? (
            <ul className="space-y-3">
              {outros.map((l) => (
                <LinhaDoLink key={l.id} link={l} ehAdmin={perfil?.ehAdmin === true} aoMudar={() => void carregar()} />
              ))}
            </ul>
          ) : null}
        </div>
      </CardPadrao>
    </div>
  )
}
