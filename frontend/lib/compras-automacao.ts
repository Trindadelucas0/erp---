/**
 * Limite e metas de compras calculados a partir dos dados do sistema (Configurações › Compras).
 *
 * LIMITE (Open-to-Buy, a fórmula de orçamento de compras do varejo), por mês:
 *    custo das vendas previstas (CMV)
 *  + estoque final desejado (CMV por dia × cobertura alvo)
 *  − estoque inicial (hoje, a custo; nos meses seguintes, o estoque desejado do mês anterior)
 *  − o que já está a receber (pedidos de compra em aberto; só no mês atual)
 *  CMV previsto = média dos últimos meses fechados × (1 + crescimento) × sazonalidade
 *  (sazonalidade = mesmo mês do ano anterior ÷ média dos 12 meses, quando há 12 meses de histórico).
 *  Limite por marca = participação da marca no CMV × limite do mês (marcas com 10% ou mais).
 *
 * METAS (do próprio histórico, com meta de melhoria):
 *  - Prazo médio de pagamento ≥ o maior entre o histórico e o prazo médio de recebimento das
 *    vendas (pagar depois de receber protege o caixa).
 *  - Desconto médio ≥ histórico × (1 + melhoria).
 *  - Cobertura ≤ cobertura alvo; giro ≥ 365 ÷ cobertura alvo.
 *  - Concentração no maior fornecedor ≤ histórico − 5 pontos (mínimo 30%; sem histórico, 50%).
 *  - Compras sobre vendas ≤ participação do custo nas vendas + 5 pontos.
 *  - Volume por fornecedor ≥ média mensal comprada (fornecedores com 10% ou mais das compras).
 */
import type { LimiteMarca, MetaVolumeFornecedor, MetasCompras } from '@/lib/compras-gestao'
import { numeroRecebido } from '@/lib/numero-brasileiro'

export type ParametrosAutomacao = {
  /** Meses fechados de histórico (3, 6 ou 12). */
  mesesHistorico: number
  /** % de crescimento esperado das vendas. */
  crescimento: number
  /** Dias de estoque que se quer ter no fim de cada mês. */
  coberturaAlvoDias: number
  /** % de melhoria esperada na negociação (desconto). */
  melhoriaNegociacao: number
  /** Gera também limites por marca. */
  limitesPorMarca: boolean
}

export const PARAMETROS_AUTOMACAO_PADRAO: ParametrosAutomacao = {
  mesesHistorico: 3,
  crescimento: 0,
  coberturaAlvoDias: 45,
  melhoriaNegociacao: 10,
  limitesPorMarca: true,
}

/** Histórico mensal ("AAAA-MM" → valor) e fotografia de hoje, montados pelo servidor. */
export type DadosAutomacao = {
  /** Custo das vendas (quantidade × custo) por mês. */
  cmvPorMes: Record<string, number>
  faturamentoPorMes: Record<string, number>
  comprasPorMes: Record<string, number>
  /** CMV por marca no período do histórico. */
  cmvPorMarca: Record<string, number>
  /** Compras por fornecedor no período do histórico. */
  comprasPorFornecedor: { fornecedorId: string; fornecedorNome: string; valor: number }[]
  /** Média ponderada no histórico (null = sem dados). */
  prazoMedioPagamento: number | null
  prazoMedioRecebimento: number | null
  descontoMedio: number | null
  /** Maior participação de um fornecedor nas compras do histórico (%). */
  concentracaoMaior: number | null
  valorEstoqueHoje: number
  aReceber: number
}

export type LinhaMemoria = { rotulo: string; valor: string; explicacao: string }

export type PropostaAutomatica = {
  limitesPorMes: Record<string, number>
  limiteMensalPadrao: number | null
  limitesMarca: LimiteMarca[]
  metas: MetasCompras
  metasVolumeFornecedor: MetaVolumeFornecedor[]
  memoria: LinhaMemoria[]
  avisos: string[]
}

const arred = (v: number) => Math.round(v * 100) / 100
const arredCentena = (v: number) => Math.max(0, Math.round(v / 100) * 100)
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })

export function mesesAntes(competencia: string, n: number): string[] {
  const [a, m] = competencia.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(a, m - 2 - i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
}

export function mesesDepois(competencia: string, n: number): string[] {
  const [a, m] = competencia.split('-').map(Number)
  return Array.from({ length: n }, (_, i) => {
    const d = new Date(a, m - 1 + i, 1)
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  })
}

const diasNoMes = (competencia: string) => {
  const [a, m] = competencia.split('-').map(Number)
  return new Date(a, m, 0).getDate()
}

/** Fator de sazonalidade do mês: mesmo mês do ano anterior ÷ média dos 12 meses (precisa de 12 meses). */
export function fatorSazonal(cmvPorMes: Record<string, number>, competencia: string, mesAtual: string): number {
  const ultimos12 = mesesAntes(mesAtual, 12)
  if (ultimos12.some((m) => cmvPorMes[m] == null)) return 1
  const media = ultimos12.reduce((s, m) => s + (cmvPorMes[m] ?? 0), 0) / 12
  const [a, mm] = competencia.split('-').map(Number)
  const anoAnterior = `${a - 1}-${String(mm).padStart(2, '0')}`
  const valor = cmvPorMes[anoAnterior]
  if (!media || valor == null) return 1
  // Limita entre 0,5 e 2 para um mês atípico não distorcer o limite.
  return Math.min(2, Math.max(0.5, valor / media))
}

export function calcularProposta(d: DadosAutomacao, p: ParametrosAutomacao, mesAtual: string): PropostaAutomatica {
  const memoria: LinhaMemoria[] = []
  const avisos: string[] = []
  const historico = mesesAntes(mesAtual, p.mesesHistorico)
  const comDados = historico.filter((m) => (d.cmvPorMes[m] ?? 0) > 0)
  const cmvMedio = historico.reduce((s, m) => s + (d.cmvPorMes[m] ?? 0), 0) / historico.length
  const faturamentoMedio = historico.reduce((s, m) => s + (d.faturamentoPorMes[m] ?? 0), 0) / historico.length
  const comprasMedias = historico.reduce((s, m) => s + (d.comprasPorMes[m] ?? 0), 0) / historico.length
  if (comDados.length < historico.length) {
    avisos.push(`Só ${comDados.length} de ${historico.length} meses do histórico têm vendas: a proposta fica menos confiável. Revise antes de aplicar.`)
  }
  memoria.push({
    rotulo: 'Custo das vendas (CMV) médio por mês',
    valor: moeda(cmvMedio),
    explicacao: `Média de ${historico.length} meses fechados (${[...historico].reverse().join(', ')}), quantidade vendida × preço de custo.`,
  })

  // ── Limite por mês (12 meses a partir do atual) ──
  const limitesPorMes: Record<string, number> = {}
  let estoqueInicial = d.valorEstoqueHoje
  for (const [i, mes] of mesesDepois(mesAtual, 12).entries()) {
    const cmvPrevisto = cmvMedio * (1 + p.crescimento / 100) * fatorSazonal(d.cmvPorMes, mes, mesAtual)
    const estoqueFinal = (cmvPrevisto / diasNoMes(mes)) * p.coberturaAlvoDias
    const aReceber = i === 0 ? d.aReceber : 0
    const limite = arredCentena(cmvPrevisto + estoqueFinal - estoqueInicial - aReceber)
    limitesPorMes[mes] = limite
    if (i === 0) {
      memoria.push({
        rotulo: `Limite de ${mes}`,
        valor: moeda(limite),
        explicacao:
          `CMV previsto ${moeda(cmvPrevisto)} + estoque final desejado ${moeda(estoqueFinal)} (${p.coberturaAlvoDias} dias) − estoque hoje ${moeda(estoqueInicial)} − a receber ${moeda(aReceber)}.` +
          (limite === 0 ? ' Ficou zero: o estoque atual já cobre o mês (excesso de estoque).' : ''),
      })
    }
    estoqueInicial = estoqueFinal
  }
  const proximos = Object.values(limitesPorMes).slice(1)
  const limiteMensalPadrao = proximos.length ? arredCentena(proximos.reduce((s, v) => s + v, 0) / proximos.length) : null
  memoria.push({
    rotulo: 'Limite dos meses seguintes',
    valor: `${moeda(Math.min(...proximos))} a ${moeda(Math.max(...proximos))}`,
    explicacao: 'Com o estoque já no nível desejado: CMV previsto do mês (com sazonalidade, se houver 12 meses de histórico).',
  })

  // ── Limite por marca (participação no CMV) ──
  const limitesMarca: LimiteMarca[] = []
  const totalCmvMarcas = Object.values(d.cmvPorMarca).reduce((s, v) => s + v, 0)
  // Base: o limite do mês atual; se ele zerou (excesso de estoque), o dos meses seguintes.
  const limiteAtual = (limitesPorMes[mesAtual] ?? 0) > 0 ? limitesPorMes[mesAtual] : limiteMensalPadrao ?? 0
  if (p.limitesPorMarca && totalCmvMarcas > 0 && limiteAtual > 0) {
    for (const [marca, cmv] of Object.entries(d.cmvPorMarca).sort((a, b) => b[1] - a[1])) {
      const participacao = cmv / totalCmvMarcas
      if (participacao < 0.1) continue
      // Folga de 20% sobre a participação, para não travar a compra de oportunidade.
      limitesMarca.push({ marca, valorMensal: arredCentena(limiteAtual * participacao * 1.2) || 100 })
    }
    if (limitesMarca.length) {
      memoria.push({
        rotulo: 'Limite por marca',
        valor: `${limitesMarca.length} marca(s)`,
        explicacao: `Participação da marca no CMV × limite mensal (${moeda(limiteAtual)}), com 20% de folga. Só marcas com 10% ou mais do CMV.`,
      })
    }
  }

  // ── Metas ──
  const cobertura = Math.max(1, Math.round(p.coberturaAlvoDias))
  const prazoMeta = d.prazoMedioPagamento == null && d.prazoMedioRecebimento == null ? null : Math.round(Math.max(d.prazoMedioPagamento ?? 0, d.prazoMedioRecebimento ?? 0))
  // Sem desconto no histórico, "melhorar" zero continua zero: fica sem meta (defina à mão).
  const descontoMeta = d.descontoMedio == null || d.descontoMedio <= 0 ? null : arred(Math.min(100, d.descontoMedio * (1 + p.melhoriaNegociacao / 100)))
  const concentracaoMeta = d.concentracaoMaior == null ? 50 : Math.round(Math.max(30, Math.min(100, d.concentracaoMaior - 5)))
  const custoSobreVendas = faturamentoMedio > 0 ? (cmvMedio / faturamentoMedio) * 100 : null
  const metas: MetasCompras = {
    prazoMedioPagamentoMin: prazoMeta,
    descontoMedioMin: descontoMeta,
    giroEstoqueMin: arred(365 / cobertura),
    coberturaEstoqueMax: cobertura,
    concentracaoFornecedorMax: concentracaoMeta,
    comprasSobreVendasMax: custoSobreVendas == null ? null : Math.min(100, Math.round(custoSobreVendas + 5)),
  }
  memoria.push(
    {
      rotulo: 'Meta de prazo médio de pagamento',
      valor: prazoMeta == null ? 'sem dados' : `≥ ${prazoMeta} dias`,
      explicacao: `Maior entre o prazo pago hoje (${d.prazoMedioPagamento ?? '—'} dias) e o prazo que você dá aos clientes (${d.prazoMedioRecebimento ?? '—'} dias).`,
    },
    {
      rotulo: 'Meta de desconto médio',
      valor: descontoMeta == null ? 'sem meta' : `≥ ${descontoMeta.toLocaleString('pt-BR')}%`,
      explicacao:
        descontoMeta == null
          ? 'Os pedidos do histórico não tiveram desconto: defina a meta à mão (referência de mercado: 2% a 5%).'
          : `Desconto do histórico (${d.descontoMedio}%) + ${p.melhoriaNegociacao}% de melhoria.`,
    },
    { rotulo: 'Metas de cobertura e giro', valor: `≤ ${cobertura} dias · ≥ ${metas.giroEstoqueMin} vezes/ano`, explicacao: 'Cobertura alvo informada; giro = 365 ÷ cobertura.' },
    {
      rotulo: 'Meta de concentração no maior fornecedor',
      valor: `≤ ${concentracaoMeta}%`,
      explicacao: d.concentracaoMaior == null ? 'Sem histórico de compras: referência de mercado de 50%.' : `Histórico ${d.concentracaoMaior}% − 5 pontos (redução gradual; mínimo 30%).`,
    },
    {
      rotulo: 'Meta de compras sobre vendas',
      valor: metas.comprasSobreVendasMax == null ? 'sem dados' : `≤ ${metas.comprasSobreVendasMax}%`,
      explicacao: custoSobreVendas == null ? 'Sem vendas no histórico.' : `O custo é ${arred(custoSobreVendas)}% das vendas; meta com 5 pontos de folga. Compras médias hoje: ${moeda(comprasMedias)}/mês.`,
    }
  )

  // ── Volume por fornecedor ──
  const totalFornecedores = d.comprasPorFornecedor.reduce((s, f) => s + f.valor, 0)
  const metasVolumeFornecedor: MetaVolumeFornecedor[] = d.comprasPorFornecedor
    .filter((f) => totalFornecedores > 0 && f.valor / totalFornecedores >= 0.1)
    .sort((a, b) => b.valor - a.valor)
    .map((f) => ({ fornecedorId: f.fornecedorId, fornecedorNome: f.fornecedorNome, valorMensal: arredCentena((f.valor / historico.length) * (1 + p.crescimento / 100)) || 100 }))
  if (metasVolumeFornecedor.length) {
    memoria.push({
      rotulo: 'Meta de volume por fornecedor',
      valor: `${metasVolumeFornecedor.length} fornecedor(es)`,
      explicacao: 'Média mensal comprada no histórico (com o crescimento). Só fornecedores com 10% ou mais das compras.',
    })
  }

  return { limitesPorMes, limiteMensalPadrao, limitesMarca, metas, metasVolumeFornecedor, memoria, avisos }
}

export function validarParametrosAutomacao(p: Partial<ParametrosAutomacao>): { parametros: ParametrosAutomacao; erro: string } {
  const r = { ...PARAMETROS_AUTOMACAO_PADRAO, ...p }
  const n = numeroRecebido
  const parametros: ParametrosAutomacao = {
    mesesHistorico: n(r.mesesHistorico),
    crescimento: n(r.crescimento),
    coberturaAlvoDias: n(r.coberturaAlvoDias),
    melhoriaNegociacao: n(r.melhoriaNegociacao),
    limitesPorMarca: r.limitesPorMarca !== false,
  }
  if (![3, 6, 12].includes(parametros.mesesHistorico)) return { parametros, erro: 'Histórico: 3, 6 ou 12 meses.' }
  if (!Number.isFinite(parametros.crescimento) || parametros.crescimento < -90 || parametros.crescimento > 300) return { parametros, erro: 'Crescimento: de −90% a 300%.' }
  if (!Number.isFinite(parametros.coberturaAlvoDias) || parametros.coberturaAlvoDias < 1 || parametros.coberturaAlvoDias > 365) return { parametros, erro: 'Cobertura alvo: de 1 a 365 dias.' }
  if (!Number.isFinite(parametros.melhoriaNegociacao) || parametros.melhoriaNegociacao < 0 || parametros.melhoriaNegociacao > 100) return { parametros, erro: 'Melhoria na negociação: de 0% a 100%.' }
  return { parametros, erro: '' }
}
