import { z } from 'zod'

const dinheiro = z.preprocess(
  (v) => v === '' || v === undefined ? null : typeof v === 'string' ? Number(v.replace(',', '.')) : v,
  z.number().finite().min(0).max(9999999999999.99).nullable()
)
const dinheiroPositivo = z.preprocess(
  (v) => typeof v === 'string' ? Number(v.replace(',', '.')) : v,
  z.number().finite().positive().max(9999999999999.99)
)
const dinheiroNaoNegativo = z.preprocess(
  (v) => typeof v === 'string' ? Number(v.replace(',', '.')) : v,
  z.number().finite().min(0).max(9999999999999.99)
)
const mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)
const limiteFornecedor = z.object({
  fornecedorId: z.string().uuid(),
  fornecedorNome: z.string().trim().min(1).max(200),
  valorMensal: dinheiroPositivo,
}).strict()
const limiteMarca = z.object({
  marca: z.string().trim().min(1).max(120),
  valorMensal: dinheiroPositivo,
}).strict()

export const configuracaoComprasPadrao = {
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
} as const

export const esquemaConfiguracaoCompras = z.object({
  limiteMensalPadrao: dinheiro,
  limitesPorMes: z.record(mes, dinheiroNaoNegativo),
  limitesFornecedor: z.array(limiteFornecedor).max(500),
  limitesMarca: z.array(limiteMarca).max(500),
  politica: z.enum(['avisar', 'exigir_aprovacao', 'bloquear']),
  alcadaAprovacao: dinheiro,
  alertaPercentual: z.coerce.number().int().min(1).max(100),
  metas: z.object({
    prazoMedioPagamentoMin: dinheiro,
    descontoMedioMin: dinheiro,
    giroEstoqueMin: dinheiro,
    coberturaEstoqueMax: dinheiro,
    concentracaoFornecedorMax: dinheiro,
    comprasSobreVendasMax: dinheiro,
  }).strict(),
  metasVolumeFornecedor: z.array(limiteFornecedor).max(500),
}).strict().superRefine((dados, ctx) => {
  for (const [campo, linhas] of [
    ['limitesFornecedor', dados.limitesFornecedor],
    ['limitesMarca', dados.limitesMarca],
    ['metasVolumeFornecedor', dados.metasVolumeFornecedor],
  ] as const) {
    const ids = linhas.map(l => 'marca' in l ? l.marca.toLocaleLowerCase('pt-BR') : l.fornecedorId)
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: [campo], message: 'Item repetido' })
    }
  }
  for (const campo of ['descontoMedioMin', 'concentracaoFornecedorMax', 'comprasSobreVendasMax'] as const) {
    const valor = dados.metas[campo]
    if (valor != null && valor > 100) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['metas', campo], message: 'Percentual deve ser de 0 a 100' })
  }
})

export type ConfiguracaoCompras = z.infer<typeof esquemaConfiguracaoCompras>
