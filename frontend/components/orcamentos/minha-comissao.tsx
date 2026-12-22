'use client'

/**
 * "Ver minha comissão", no quadro da meta em Orçamentos: abre a janela com a conta do mês, cada venda,
 * as devoluções e o que ainda falta o cliente pagar. O valor não aparece na tela de Orçamentos (o
 * cliente pode estar olhando) e é buscado de novo a cada abertura.
 */
import { useCallback, useEffect, useState } from 'react'
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { Abas } from '@/components/ui/abas'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { cn } from '@/lib/utils'
import { contaDaComissao, mesVizinho, posicaoNasFaixas, somarLinhas, type LinhaComissao, type MinhaComissao as Dados } from '@/lib/vendas/minha-comissao'
import { clienteHttp } from '@/services/api'

const POR_VEZ = 30

const nomeDoMes = (competencia: string, comAno = false) => {
  const [a, m] = competencia.split('-').map(Number)
  return new Date(a, m - 1, 15).toLocaleDateString('pt-BR', comAno ? { month: 'long', year: 'numeric' } : { month: 'long' })
}
const diaMes = (data: string) => (data ? `${data.slice(8, 10)}/${data.slice(5, 7)}` : '—')
const porcento = (v: number) => `${v.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
/** Sinal escrito, e não só a cor. */
const comSinal = (v: number) => `${v < 0 ? '− ' : v > 0 ? '+ ' : ''}${formatarMoeda(Math.abs(v))}`
const corDoValor = (v: number) => (v < 0 ? 'text-destructive' : v > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-muted-foreground')

export function MinhaComissao() {
  const [aberta, setAberta] = useState(false)
  const fechar = useCallback(() => setAberta(false), [])
  return (
    <div className="shrink-0 text-xs text-muted-foreground print:hidden">
      <button type="button" name="ver-minha-comissao" className="-my-2 block py-2 underline" aria-haspopup="dialog" onClick={() => setAberta(true)}>
        Ver minha comissão
      </button>
      {aberta && <JanelaComissao aoFechar={fechar} />}
    </div>
  )
}

function JanelaComissao({ aoFechar }: { aoFechar: () => void }) {
  /** Vazio = mês atual (quem diz qual é o servidor). */
  const [competencia, setCompetencia] = useState('')
  const [tentativa, setTentativa] = useState(0)
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    let valendo = true
    clienteHttp
      .get<Dados>('/metas-vendas/minha-comissao', { params: competencia ? { competencia } : {} })
      .then(({ data }) => valendo && setDados(data))
      .catch((falha: unknown) => valendo && setErro(extrairMensagemApi(falha, 'Não foi possível calcular a sua comissão.')))
    return () => {
      valendo = false
    }
  }, [competencia, tentativa])

  function buscar(mes: string) {
    setDados(null)
    setErro('')
    setCompetencia(mes)
    setTentativa((n) => n + 1)
  }

  const mes = competencia || dados?.competencia || ''
  return (
    <Modal aberto aoFechar={aoFechar} titulo="Minha comissão" descricao="Só as suas vendas. É a mesma conta usada no seu contracheque." largura="3xl" alturaMinimaConteudo="md" manterPosicao>
      <div className="space-y-4 text-sm text-foreground">
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="outline" name="comissao-mes-anterior" disabled={!mes} onClick={() => buscar(mesVizinho(mes, -1))}>
            <ChevronLeft className="size-4" aria-hidden /> <span className="sr-only sm:not-sr-only">Mês anterior</span>
          </Button>
          <p className="text-center text-base font-semibold first-letter:uppercase">{mes ? nomeDoMes(mes, true) : 'Mês atual'}</p>
          <Button type="button" variant="outline" name="comissao-mes-seguinte" disabled={!dados || dados.competencia >= dados.mesAtual} onClick={() => buscar(mesVizinho(mes, 1))}>
            <span className="sr-only sm:not-sr-only">Mês seguinte</span> <ChevronRight className="size-4" aria-hidden />
          </Button>
        </div>
        {!dados && !erro && <p role="status">Calculando a comissão…</p>}
        {erro && (
          <div role="alert" className="space-y-2">
            <p className="text-destructive">{erro}</p>
            <Button type="button" variant="outline" name="comissao-tentar-de-novo" onClick={() => buscar(competencia)}>
              Tentar de novo
            </Button>
          </div>
        )}
        {dados && <Conteudo key={dados.competencia} d={dados} />}
      </div>
    </Modal>
  )
}

function Conteudo({ d }: { d: Dados }) {
  const [aba, setAba] = useState('vendas')
  const noMesAtual = d.competencia === d.mesAtual
  const previsto = somarLinhas(d.aReceber, 'comissao')
  const listas: Record<string, { linhas: LinhaComissao[]; vazio: string; explica: string }> = {
    vendas: {
      linhas: d.vendas,
      vazio: noMesAtual ? 'Nenhuma venda contou para a comissão neste mês ainda.' : 'Nenhuma venda contou para a comissão neste mês.',
      explica: d.momento === 'pago' ? 'A data é a do pagamento: a venda conta quando o cliente paga.' : 'A data é a do pedido: a venda conta no mês em que foi fechada, depois de paga.',
    },
    devolucoes: {
      linhas: d.devolucoes,
      vazio: 'Nenhuma devolução neste mês.',
      explica: 'A devolução desconta a comissão do que voltou, no mês em que foi registrada, mesmo que a venda seja de outro mês.',
    },
    aReceber: {
      linhas: d.aReceber,
      vazio: 'Nenhum pedido seu está esperando pagamento.',
      explica: 'Previsão: estes pedidos só entram na comissão depois que o cliente pagar.',
    },
  }

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        <section aria-label="Valor da comissão" className="flex flex-col justify-center rounded-lg border border-border bg-muted/40 p-4">
          <p className="text-muted-foreground">
            Sua comissão de {nomeDoMes(d.competencia)}
            {noMesAtual ? ', até agora' : ''}
          </p>
          <p className="text-3xl font-bold tabular-nums sm:text-4xl" data-testid="valor-comissao">
            {formatarMoeda(d.comissao)}
          </p>
          {d.semRegra ? (
            <p className="mt-1">{d.semRegra}.</p>
          ) : (
            <p className="mt-1 text-muted-foreground">sobre {formatarMoeda(d.base)} em vendas que geram comissão, já sem as devoluções</p>
          )}
          {d.aReceber.length > 0 && previsto > 0 && (
            <p className="mt-3 border-t border-border pt-3">
              Pode somar mais <strong className="tabular-nums">{formatarMoeda(previsto)}</strong> quando {d.aReceber.length === 1 ? 'o cliente de 1 pedido pagar' : `os clientes de ${d.aReceber.length} pedidos pagarem`}.
            </p>
          )}
        </section>

        <section aria-label="Como chegamos nesse valor" className="rounded-lg border border-border p-4">
          <h3 className="font-semibold">Como chegamos nesse valor</h3>
          <dl className="mt-2 space-y-1.5">
            {contaDaComissao(d).map((p) => (
              <div key={p.rotulo} className="flex items-baseline justify-between gap-3">
                <dt className="text-muted-foreground">{p.rotulo}</dt>
                <dd className={cn('shrink-0 tabular-nums', corDoValor(p.valor))}>{comSinal(p.valor)}</dd>
              </div>
            ))}
            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2 font-semibold">
              <dt>Sua comissão</dt>
              <dd className="shrink-0 tabular-nums">{formatarMoeda(d.comissao)}</dd>
            </div>
          </dl>
        </section>
      </div>

      {d.contrachequeFechado && <p className="rounded-md border border-border p-3">O contracheque deste mês já foi fechado: vale o valor escrito nele.</p>}

      {d.regra && <Regra d={d} noMesAtual={noMesAtual} />}

      <div>
        <Abas
          abas={[
            { id: 'vendas', rotulo: 'Vendas', contador: d.vendas.length },
            { id: 'devolucoes', rotulo: 'Devoluções', contador: d.devolucoes.length },
            ...(noMesAtual ? [{ id: 'aReceber', rotulo: 'Esperando pagamento', contador: d.aReceber.length }] : []),
          ]}
          abaAtiva={aba}
          aoMudar={setAba}
        />
        <Lista key={aba} {...listas[aba]} previsao={aba === 'aReceber'} />
      </div>
    </>
  )
}

function Regra({ d, noMesAtual }: { d: Dados; noMesAtual: boolean }) {
  const { atual, falta } = posicaoNasFaixas(d.faixas, d.baseRegra)
  return (
    <section aria-label="Sua regra" className="rounded-lg border border-border p-4">
      <h3 className="font-semibold">Sua regra</h3>
      {d.faixas.length === 0 ? (
        <p className="mt-1 text-muted-foreground">{d.regra}</p>
      ) : (
        <>
          <p className="mt-1 text-muted-foreground">Cada parte do que você vende paga o percentual da sua faixa.</p>
          <ol className="mt-2 grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
            {d.faixas.map((f, i) => (
              <li key={i} className={cn('rounded-md border p-2', i === atual ? 'border-primary bg-primary/5' : 'border-border')}>
                <span className="block text-lg font-semibold tabular-nums">{porcento(f.percentual)}</span>
                <span className="block text-xs text-muted-foreground">{f.ate == null ? (i ? `acima de ${formatarMoeda(d.faixas[i - 1].ate ?? 0)}` : 'qualquer valor') : `até ${formatarMoeda(f.ate)}`}</span>
                {i === atual && <span className="block text-xs font-semibold text-foreground">{noMesAtual ? 'Você está aqui' : 'Você chegou aqui'}</span>}
              </li>
            ))}
          </ol>
          {noMesAtual && falta !== null && (
            <p className="mt-2">
              Faltam <strong className="tabular-nums">{formatarMoeda(falta)}</strong> em vendas que geram comissão para começar a ganhar {porcento(d.faixas[atual + 1].percentual)} no que passar disso.
            </p>
          )}
          {/com % próprio/.test(d.regra) && <p className="mt-2 text-muted-foreground">Alguns produtos têm percentual próprio: ele aparece em cada item.</p>}
        </>
      )}
    </section>
  )
}

function Lista({ linhas, vazio, explica, previsao }: { linhas: LinhaComissao[]; vazio: string; explica: string; previsao: boolean }) {
  const [mostrar, setMostrar] = useState(POR_VEZ)
  if (!linhas.length) return <p className="py-6 text-center text-muted-foreground">{vazio}</p>
  return (
    <div className="pt-3">
      <p className="text-xs text-muted-foreground">{explica} Clique numa linha para ver os itens.</p>
      <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
        {linhas.slice(0, mostrar).map((l) => (
          <Linha key={l.id} l={l} previsao={previsao} />
        ))}
      </ul>
      {linhas.length > mostrar && (
        <Button type="button" variant="outline" name="comissao-mostrar-mais" className="mt-2 w-full" onClick={() => setMostrar((n) => n + POR_VEZ)}>
          Mostrar mais ({linhas.length - mostrar})
        </Button>
      )}
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 font-semibold">
        <span>
          Total: <span className="tabular-nums">{formatarMoeda(somarLinhas(linhas, 'valor'))}</span>
        </span>
        <span>
          {previsao ? 'Comissão prevista' : 'Comissão'}: <span className="tabular-nums">{comSinal(somarLinhas(linhas, 'comissao'))}</span>
        </span>
      </p>
    </div>
  )
}

function Linha({ l, previsao }: { l: LinhaComissao; previsao: boolean }) {
  const [aberta, setAberta] = useState(false)
  const idItens = `itens-comissao-${l.id}`
  return (
    <li>
      <button
        type="button"
        name={`ver-itens-pedido-${l.numero}`}
        aria-expanded={aberta}
        aria-controls={idItens}
        className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={() => setAberta(!aberta)}
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{l.cliente || 'Cliente não informado'}</span>
          <span className="block text-xs text-muted-foreground">
            {diaMes(l.data)} · Pedido nº {l.numero} · {formatarMoeda(l.valor)}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn('block font-semibold tabular-nums', previsao ? 'text-foreground' : corDoValor(l.comissao))}>{comSinal(l.comissao)}</span>
          <span className="block text-xs text-muted-foreground">{l.base === 0 ? 'não gera comissão' : l.base !== l.valor ? `sobre ${formatarMoeda(l.base)}` : previsao ? 'prevista' : 'de comissão'}</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted-foreground transition-transform', aberta && 'rotate-180')} aria-hidden />
      </button>
      <ul id={idItens} hidden={!aberta} className="space-y-2 border-t border-border bg-muted/30 px-3 py-2.5">
        {aberta &&
          l.itens.map((i, n) => (
            <li key={n} className="flex items-baseline justify-between gap-3">
              <span className="min-w-0">
                <span className="block break-words">{i.nome}</span>
                <span className="block text-xs text-muted-foreground">
                  {i.quantidade ? `Qtd. ${i.quantidade.toLocaleString('pt-BR')} · ` : ''}
                  {formatarMoeda(i.valor)} · {i.motivo || (i.percentual === null ? 'pelas faixas da sua regra' : `${porcento(i.percentual)} de comissão`)}
                </span>
              </span>
              <span className={cn('shrink-0 tabular-nums', previsao ? 'text-foreground' : corDoValor(i.comissao))}>{comSinal(i.comissao)}</span>
            </li>
          ))}
      </ul>
    </li>
  )
}
