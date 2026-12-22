/**
 * Relatórios › Dashboard na API local: GET /relatorios/dashboard
 *
 *  - Vendas do dia, do mês e do ano (líquidas de devoluções), com comparação ao mesmo
 *    período anterior (ontem / mês anterior até o mesmo dia / ano anterior até a mesma data).
 *  - Contas a pagar e a receber em aberto: total, vencidas, vencendo hoje e nos próximos 7 dias.
 *  - Saldo em contas: saldo inicial da conta + movimentações registradas (baixas).
 *  - Limite de compras do mês e metas de compras (Configurações › Compras).
 *  - Logística: tempo médio de separação (início → fim da bipagem) e espera na fila
 *    (pedido liberado → início), pedidos separados no mês, em separação agora.
 */
import { diaBrasilia, mesBrasilia } from '@/lib/data-brasilia'
import { acompanhamento, mesAtualLocal } from '@/lib/servidor/compras-gestao'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { pedidoRecebido } from '@/lib/logistica'

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0
const arred = (v: number) => Math.round(v * 100) / 100
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

type Periodo = { de: string; ate: string }

function somaVendas(banco: Banco, p: Periodo) {
  let total = 0
  let pedidos = 0
  for (const pv of colecao(banco, 'pedidosVenda')) {
    if (!pedidoRecebido(pv)) continue
    const data = diaBrasilia(pv.data ?? pv.createdAt)
    if (data < p.de || data > p.ate) continue
    total += num(pv.total)
    pedidos++
  }
  let devolvido = 0
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.status === 'cancelada' || d.status === 'solicitada') continue
    const data = diaBrasilia(d.data ?? d.createdAt)
    if (data >= p.de && data <= p.ate) devolvido += num(d.total)
  }
  const liquido = total - devolvido
  return { total: arred(liquido), bruto: arred(total), devolvido: arred(devolvido), pedidos, ticketMedio: pedidos ? arred(total / pedidos) : 0 }
}

const variacao = (atual: number, anterior: number) => (anterior > 0 ? arred(((atual - anterior) / anterior) * 100) : null)

function vendas(banco: Banco, hoje: Date) {
  const h = ymd(hoje)
  const ontem = ymd(new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate() - 1))
  const inicioMes = `${h.slice(0, 7)}-01`
  const mesAnterior = new Date(hoje.getFullYear(), hoje.getMonth() - 1, 1)
  const ultimoDiaMesAnterior = new Date(hoje.getFullYear(), hoje.getMonth(), 0).getDate()
  const mesmoDiaMesAnterior = ymd(new Date(mesAnterior.getFullYear(), mesAnterior.getMonth(), Math.min(hoje.getDate(), ultimoDiaMesAnterior)))
  const inicioAno = `${hoje.getFullYear()}-01-01`
  const anoAnterior = hoje.getFullYear() - 1

  const dia = somaVendas(banco, { de: h, ate: h })
  const diaAnterior = somaVendas(banco, { de: ontem, ate: ontem })
  const mes = somaVendas(banco, { de: inicioMes, ate: h })
  const mesAnt = somaVendas(banco, { de: ymd(mesAnterior), ate: mesmoDiaMesAnterior })
  const ano = somaVendas(banco, { de: inicioAno, ate: h })
  const anoAnt = somaVendas(banco, { de: `${anoAnterior}-01-01`, ate: `${anoAnterior}${h.slice(4)}` })

  // Vendas por mês do ano (para a evolução).
  const porMes = Array.from({ length: hoje.getMonth() + 1 }, (_, i) => {
    const inicio = ymd(new Date(hoje.getFullYear(), i, 1))
    const fim = ymd(new Date(hoje.getFullYear(), i + 1, 0))
    return { mes: inicio.slice(0, 7), total: somaVendas(banco, { de: inicio, ate: fim < h ? fim : h }).total }
  })

  return {
    dia: { ...dia, anterior: diaAnterior.total, variacao: variacao(dia.total, diaAnterior.total) },
    mes: { ...mes, anterior: mesAnt.total, variacao: variacao(mes.total, mesAnt.total) },
    ano: { ...ano, anterior: anoAnt.total, variacao: variacao(ano.total, anoAnt.total), porMes },
  }
}

function contas(lista: Registro[], hoje: string) {
  const em7 = ymd(new Date(new Date(`${hoje}T12:00:00`).getTime() + 7 * 86400000))
  const abertas = lista.filter((c) => (c.status === 'aberto' || c.status === 'parcial') && num(c.saldoDevedor) > 0)
  const soma = (f: (c: Registro) => boolean) => {
    const sel = abertas.filter(f)
    return { valor: arred(sel.reduce((s, c) => s + num(c.saldoDevedor), 0)), quantidade: sel.length }
  }
  return {
    emAberto: soma(() => true),
    vencidas: soma((c) => String(c.vencimento) < hoje),
    venceHoje: soma((c) => String(c.vencimento) === hoje),
    proximos7Dias: soma((c) => String(c.vencimento) > hoje && String(c.vencimento) <= em7),
  }
}

function saldoContas(banco: Banco) {
  const movimentos = colecao(banco, 'movimentacoesFinanceiras')
  const lista = colecao(banco, 'contas')
    .filter((c) => c.ativo !== false)
    .map((c) => {
      const mov = movimentos.filter((m) => m.contaId === c.id).reduce((s, m) => s + (m.tipo === 'entrada' ? num(m.valor) : -num(m.valor)), 0)
      const saldo = arred(num(c.saldoInicial) + mov)
      return { id: String(c.id), nome: String(c.nome ?? ''), saldo, limite: num(c.limiteChequeEspecial) }
    })
  const total = arred(lista.reduce((s, c) => s + c.saldo, 0))
  return { contas: lista, total, disponivelComLimite: arred(total + lista.reduce((s, c) => s + c.limite, 0)) }
}

const minutos = (de: unknown, ate: unknown) => {
  const a = new Date(String(de)).getTime()
  const b = new Date(String(ate)).getTime()
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? (b - a) / 60000 : null
}

function logistica(banco: Banco, mes: string) {
  const seps = colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'separacao')
  const concluidasMes = seps.filter((r) => r.status === 'concluida' && mesBrasilia(r.concluidoEm) === mes)
  // Por pedido: do primeiro início ao último fim (o pedido pode ter várias ordens, uma por item).
  const porPedido = new Map<string, Registro[]>()
  for (const r of concluidasMes) {
    const chave = String(r.pedidoVendaId ?? r.id)
    porPedido.set(chave, [...(porPedido.get(chave) ?? []), r])
  }
  const temposSeparacao: number[] = []
  const temposEspera: number[] = []
  for (const ordens of porPedido.values()) {
    const inicio = ordens.map((r) => String(r.iniciadoEm ?? '')).filter(Boolean).sort()[0]
    const fim = ordens.map((r) => String(r.concluidoEm ?? '')).filter(Boolean).sort().at(-1)
    const criada = ordens.map((r) => String(r.createdAt ?? '')).filter(Boolean).sort()[0]
    const sep = minutos(inicio, fim)
    const esp = minutos(criada, inicio)
    if (sep != null) temposSeparacao.push(sep)
    if (esp != null) temposEspera.push(esp)
  }
  const media = (v: number[]) => (v.length ? arred(v.reduce((s, x) => s + x, 0) / v.length) : null)
  const pedidosSeparadosMes = pedidosDaLogistica(banco).filter(
    (p) => mesBrasilia((p.separacao as { concluidaEm?: string } | undefined)?.concluidaEm) === mes
  ).length
  return {
    tempoMedioSeparacaoMin: media(temposSeparacao),
    tempoMedioEsperaMin: media(temposEspera),
    pedidosSeparadosMes,
    ordensConcluidasMes: concluidasMes.length,
    emSeparacaoAgora: new Set(seps.filter((r) => ['em_execucao', 'pausada'].includes(String(r.status))).map((r) => r.pedidoVendaId ?? r.id)).size,
    aguardandoSeparador: new Set(seps.filter((r) => ['pendente', 'disponivel', 'atribuida'].includes(String(r.status))).map((r) => r.pedidoVendaId ?? r.id)).size,
  }
}

export function montarDashboard(banco: Banco, hoje = new Date()) {
  const h = ymd(hoje)
  const mes = mesAtualLocal(hoje)
  const compras = acompanhamento(banco, mes)
  const metasComValor = compras.metas.filter((m) => m.meta != null)
  return {
    geradoEm: new Date().toISOString(),
    hoje: h,
    vendas: vendas(banco, hoje),
    contasAPagar: contas(colecao(banco, 'contasAPagar'), h),
    contasAReceber: contas(colecao(banco, 'contasAReceber'), h),
    saldoContas: saldoContas(banco),
    limiteCompras: { competencia: mes, ...compras.geral, pedidosNoMes: compras.pedidosNoMes },
    metasCompras: {
      definidas: metasComValor.length,
      atingidas: metasComValor.filter((m) => m.atingida === true).length,
      itens: [
        ...metasComValor.map((m) => ({ rotulo: m.rotulo, meta: m.meta, realizado: m.realizado, unidade: m.unidade, sentido: m.sentido, atingida: m.atingida })),
        ...compras.volumeFornecedores.map((v) => ({
          rotulo: `Volume com ${v.fornecedorNome}`,
          meta: v.valorMensal,
          realizado: v.realizado,
          unidade: 'R$',
          sentido: 'minimo' as const,
          atingida: v.falta <= 0,
        })),
      ],
    },
    logistica: logistica(banco, mes),
  }
}
