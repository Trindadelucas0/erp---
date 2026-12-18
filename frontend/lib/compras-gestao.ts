/**
 * Gestão de compras (Configurações › Compras) — regras puras.
 *
 * LIMITE DE COMPRAS (orçamento de compras do mês, o "Open-to-Buy" do varejo)
 *  - Limite mensal geral (com exceções por mês, ex.: dezembro maior), por fornecedor e por marca.
 *  - Comprometido no mês = pedidos de compra aprovados no mês (aprovado, enviado, parcial ou
 *    recebido). Saldo = limite − comprometido.
 *  - Política ao estourar: só avisar, exigir aprovação do Administrador ou bloquear.
 *  - Alçada: pedido acima de um valor só o Administrador aprova, mesmo dentro do limite.
 *  - Alerta ao atingir um % do limite (padrão 80%).
 *
 * METAS DE COMPRAS (indicadores de gestão, apurados por mês)
 *  - Prazo médio de pagamento (≥ dias): quanto mais prazo, melhor para o caixa.
 *  - Desconto médio negociado (≥ %).
 *  - Giro de estoque (≥ vezes/ano) = custo das vendas de 12 meses ÷ valor do estoque.
 *  - Cobertura de estoque (≤ dias) = valor do estoque ÷ custo das vendas por dia (90 dias).
 *  - Concentração no maior fornecedor (≤ % das compras do mês): reduz dependência.
 *  - Compras sobre vendas (≤ % do faturamento do mês): evita comprar mais do que vende.
 *  - Meta de volume por fornecedor (≥ R$/mês): acordos comerciais e bonificações.
 */

import { validarParametrosAutomacao } from '@/lib/compras-automacao'

export type PoliticaLimite = 'avisar' | 'exigir_aprovacao' | 'bloquear'

export const POLITICAS_LIMITE: { valor: PoliticaLimite; rotulo: string; descricao: string }[] = [
  { valor: 'avisar', rotulo: 'Só avisar', descricao: 'O pedido é aprovado e o sistema mostra o aviso de limite estourado.' },
  { valor: 'exigir_aprovacao', rotulo: 'Exigir aprovação do Administrador', descricao: 'Quem não é Administrador não consegue aprovar o pedido que estoura o limite.' },
  { valor: 'bloquear', rotulo: 'Bloquear', descricao: 'Ninguém aprova pedido que estoure o limite (aumente o limite ou divida o pedido).' },
]

export type LimiteFornecedor = { fornecedorId: string; fornecedorNome: string; valorMensal: number }
export type LimiteMarca = { marca: string; valorMensal: number }
export type MetaVolumeFornecedor = { fornecedorId: string; fornecedorNome: string; valorMensal: number }

export type MetasCompras = {
  prazoMedioPagamentoMin: number | null
  descontoMedioMin: number | null
  giroEstoqueMin: number | null
  coberturaEstoqueMax: number | null
  concentracaoFornecedorMax: number | null
  comprasSobreVendasMax: number | null
}

export type ConfigCompras = {
  limiteMensalPadrao: number | null
  /** Exceções por mês ("AAAA-MM" → valor). */
  limitesPorMes: Record<string, number>
  limitesFornecedor: LimiteFornecedor[]
  limitesMarca: LimiteMarca[]
  politica: PoliticaLimite
  /** Pedido acima deste valor só o Administrador aprova (null = sem alçada). */
  alcadaAprovacao: number | null
  /** Avisa ao atingir este % do limite. */
  alertaPercentual: number
  metas: MetasCompras
  metasVolumeFornecedor: MetaVolumeFornecedor[]
  /** Cálculo automático pelo histórico (lib/compras-automacao.ts). */
  automacao?: AutomacaoCompras
}

export type AutomacaoCompras = {
  /** Recalcula sozinho no primeiro uso de cada mês. */
  ativo: boolean
  parametros: import('@/lib/compras-automacao').ParametrosAutomacao
  /** Último mês calculado ("AAAA-MM") e quando. */
  ultimoCalculo: string | null
  calculadoEm: string | null
}

export const CONFIG_COMPRAS_PADRAO: ConfigCompras = {
  limiteMensalPadrao: null,
  limitesPorMes: {},
  limitesFornecedor: [],
  limitesMarca: [],
  politica: 'exigir_aprovacao',
  alcadaAprovacao: null,
  alertaPercentual: 80,
  metas: {
    prazoMedioPagamentoMin: null,
    descontoMedioMin: null,
    giroEstoqueMin: null,
    coberturaEstoqueMax: null,
    concentracaoFornecedorMax: null,
    comprasSobreVendasMax: null,
  },
  metasVolumeFornecedor: [],
}

export type ChaveMeta = keyof MetasCompras

export const DEFINICAO_METAS: { chave: ChaveMeta; rotulo: string; unidade: string; sentido: 'minimo' | 'maximo'; ajuda: string }[] = [
  { chave: 'prazoMedioPagamentoMin', rotulo: 'Prazo médio de pagamento', unidade: 'dias', sentido: 'minimo', ajuda: 'Média ponderada pelo valor dos prazos negociados (ex.: 30/60 = 45 dias).' },
  { chave: 'descontoMedioMin', rotulo: 'Desconto médio negociado', unidade: '%', sentido: 'minimo', ajuda: 'Desconto dos itens sobre o valor cheio dos pedidos do mês.' },
  { chave: 'giroEstoqueMin', rotulo: 'Giro de estoque', unidade: 'vezes/ano', sentido: 'minimo', ajuda: 'Custo das vendas dos últimos 12 meses ÷ valor do estoque hoje.' },
  { chave: 'coberturaEstoqueMax', rotulo: 'Cobertura de estoque', unidade: 'dias', sentido: 'maximo', ajuda: 'Quantos dias o estoque dura no ritmo de venda dos últimos 90 dias.' },
  { chave: 'concentracaoFornecedorMax', rotulo: 'Concentração no maior fornecedor', unidade: '%', sentido: 'maximo', ajuda: 'Quanto das compras do mês foi para um único fornecedor.' },
  { chave: 'comprasSobreVendasMax', rotulo: 'Compras sobre vendas', unidade: '%', sentido: 'maximo', ajuda: 'Compras do mês ÷ faturamento de vendas do mês.' },
]

// ─── Validação ───────────────────────────────────────────────────────────────

const numeroOuNull = (v: unknown): number | null => {
  if (v === '' || v == null) return null
  const n = Number(String(v).replace(',', '.'))
  return Number.isFinite(n) ? n : NaN
}

/** Confere e normaliza a configuração. Devolve a config pronta ou o primeiro erro. */
export function validarConfigCompras(entrada: Record<string, unknown>): { config: ConfigCompras; erro: string } {
  const c = { ...CONFIG_COMPRAS_PADRAO, ...entrada } as Record<string, unknown>
  const falha = (erro: string) => ({ config: CONFIG_COMPRAS_PADRAO, erro })
  const positivoOuNull = (v: unknown, rotulo: string): number | null | string => {
    const n = numeroOuNull(v)
    if (n != null && (Number.isNaN(n) || n < 0)) return `${rotulo}: informe um valor maior ou igual a zero.`
    return n
  }
  const limiteMensalPadrao = positivoOuNull(c.limiteMensalPadrao, 'Limite mensal')
  if (typeof limiteMensalPadrao === 'string') return falha(limiteMensalPadrao)
  const alcadaAprovacao = positivoOuNull(c.alcadaAprovacao, 'Alçada de aprovação')
  if (typeof alcadaAprovacao === 'string') return falha(alcadaAprovacao)
  const alerta = numeroOuNull(c.alertaPercentual) ?? 80
  if (Number.isNaN(alerta) || alerta < 1 || alerta > 100) return falha('Alerta do limite: de 1% a 100%.')
  if (!POLITICAS_LIMITE.some((p) => p.valor === c.politica)) return falha('Política do limite inválida.')

  const limitesPorMes: Record<string, number> = {}
  for (const [mes, valor] of Object.entries((c.limitesPorMes ?? {}) as Record<string, unknown>)) {
    if (!/^\d{4}-\d{2}$/.test(mes)) return falha(`Mês inválido: ${mes}.`)
    const n = numeroOuNull(valor)
    if (n == null) continue
    if (Number.isNaN(n) || n < 0) return falha(`Limite de ${mes}: valor inválido.`)
    limitesPorMes[mes] = n
  }

  const linhas = <T extends Record<string, unknown>>(lista: unknown, chave: keyof T & string, rotulo: string) => {
    const itens = (Array.isArray(lista) ? lista : []) as T[]
    const vistos = new Set<string>()
    for (const item of itens) {
      const id = String(item[chave] ?? '').trim()
      if (!id) return `${rotulo}: escolha o item de cada linha.`
      if (vistos.has(id.toLowerCase())) return `${rotulo}: "${id}" aparece duas vezes.`
      vistos.add(id.toLowerCase())
      const n = numeroOuNull(item.valorMensal)
      if (n == null || Number.isNaN(n) || n <= 0) return `${rotulo}: informe um valor mensal maior que zero.`
    }
    return itens.map((i) => ({ ...i, valorMensal: Number(numeroOuNull(i.valorMensal)) }))
  }
  const limitesFornecedor = linhas<LimiteFornecedor>(c.limitesFornecedor, 'fornecedorId', 'Limite por fornecedor')
  if (typeof limitesFornecedor === 'string') return falha(limitesFornecedor)
  const limitesMarca = linhas<LimiteMarca>(c.limitesMarca, 'marca', 'Limite por marca')
  if (typeof limitesMarca === 'string') return falha(limitesMarca)
  const metasVolumeFornecedor = linhas<MetaVolumeFornecedor>(c.metasVolumeFornecedor, 'fornecedorId', 'Meta de volume por fornecedor')
  if (typeof metasVolumeFornecedor === 'string') return falha(metasVolumeFornecedor)

  const metasEntrada = { ...CONFIG_COMPRAS_PADRAO.metas, ...((c.metas ?? {}) as Partial<MetasCompras>) }
  const metas = { ...CONFIG_COMPRAS_PADRAO.metas }
  for (const def of DEFINICAO_METAS) {
    const n = numeroOuNull(metasEntrada[def.chave])
    if (n != null && (Number.isNaN(n) || n < 0)) return falha(`Meta "${def.rotulo}": valor inválido.`)
    if (n != null && def.unidade === '%' && n > 100) return falha(`Meta "${def.rotulo}": de 0 a 100%.`)
    metas[def.chave] = n
  }

  // Automação: confere os parâmetros quando vierem.
  let automacao: AutomacaoCompras | undefined
  if (c.automacao && typeof c.automacao === 'object') {
    const a = c.automacao as Partial<AutomacaoCompras>
    const { parametros, erro } = validarParametrosAutomacao(a.parametros ?? {})
    if (erro) return falha(`Cálculo automático: ${erro}`)
    automacao = { ativo: a.ativo === true, parametros, ultimoCalculo: a.ultimoCalculo ?? null, calculadoEm: a.calculadoEm ?? null }
  }

  return {
    config: {
      limiteMensalPadrao,
      limitesPorMes,
      limitesFornecedor,
      limitesMarca: limitesMarca.map((l) => ({ ...l, marca: l.marca.trim() })),
      politica: c.politica as PoliticaLimite,
      alcadaAprovacao,
      alertaPercentual: alerta,
      metas,
      metasVolumeFornecedor,
      ...(automacao ? { automacao } : {}),
    },
    erro: '',
  }
}

// ─── Limite ─────────────────────────────────────────────────────────────────

export function limiteGeralDoMes(config: ConfigCompras, competencia: string): number | null {
  return config.limitesPorMes[competencia] ?? config.limiteMensalPadrao
}

export type SituacaoLimite = 'sem_limite' | 'ok' | 'alerta' | 'estourado'

export type UsoLimite = { limite: number | null; comprometido: number; saldo: number | null; percentual: number | null; situacao: SituacaoLimite }

const arred = (v: number) => Math.round(v * 100) / 100

export function usoDoLimite(limite: number | null, comprometido: number, alertaPercentual: number): UsoLimite {
  if (limite == null) return { limite, comprometido: arred(comprometido), saldo: null, percentual: null, situacao: 'sem_limite' }
  const percentual = limite > 0 ? arred((comprometido / limite) * 100) : comprometido > 0 ? 100 : 0
  const situacao: SituacaoLimite = comprometido > limite + 0.005 ? 'estourado' : percentual >= alertaPercentual ? 'alerta' : 'ok'
  return { limite, comprometido: arred(comprometido), saldo: arred(limite - comprometido), percentual, situacao }
}

export const ROTULO_SITUACAO: Record<SituacaoLimite, string> = {
  sem_limite: 'Sem limite',
  ok: 'Dentro do limite',
  alerta: 'Perto do limite',
  estourado: 'Limite estourado',
}

/** Prazo médio (dias) de uma condição como "30/60/90" ou "28 35 42"; à vista = 0. */
export function prazoMedioCondicao(condicao: unknown): number | null {
  const texto = String(condicao ?? '').toLowerCase()
  if (!texto.trim()) return null
  if (/vista/.test(texto)) return 0
  const dias = (texto.match(/\d+/g) ?? []).map(Number).filter((n) => n >= 0 && n <= 720)
  if (!dias.length) return null
  return arred(dias.reduce((s, d) => s + d, 0) / dias.length)
}

/** A meta foi atingida? (null quando não há meta ou não há como medir). */
export function metaAtingida(sentido: 'minimo' | 'maximo', meta: number | null, realizado: number | null): boolean | null {
  if (meta == null || realizado == null) return null
  return sentido === 'minimo' ? realizado >= meta - 1e-9 : realizado <= meta + 1e-9
}
