import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import {
  FILTROS_PADRAO, ORDENACOES_SUGESTAO, TIPOS_SUGESTAO, type FiltrosSugestao,
} from '../../../frontend/lib/sugestao-compras.js'
import { calcularSugestaoCompras, criarPedidoDaSugestao, listarMarcasSugestao, listarProdutosSugestao } from './servico-sugestao-compras.js'

const esquemaConsultaProdutos = z.object({
  q: z.string().trim().max(200).optional(),
  pagina: z.coerce.number().int().min(1).optional(),
  limite: z.coerce.number().int().refine((valor) => [10, 25, 50, 100].includes(valor), 'Limite inválido.').optional(),
}).strict()

const esquemaFiltros = z.object({
  diasEntregaFornecedor: z.number().int().min(0).max(365),
  diasSeguranca: z.number().int().min(0).max(365),
  diasCicloCompra: z.number().int().min(0).max(365),
  percentualCrescimento: z.number().min(-100).max(1000),
  usarDiasDoCadastro: z.boolean(),
  tipoSugestao: z.string().refine((v) => TIPOS_SUGESTAO.some((x) => x.valor === v)),
  fornecedorPedidoId: z.string().max(100),
  produtoIds: z.array(z.string().uuid()).max(10000),
  omitirProdutos: z.boolean(),
  marcas: z.array(z.string().max(100)).max(1000),
  omitirMarcas: z.boolean(),
  somenteComSugestao: z.boolean(),
  somenteAtivos: z.boolean(),
  somenteComVendas: z.boolean(),
  somenteComMinimo: z.boolean(),
  agrupador: z.enum(['nenhum', 'marca', 'fornecedor']),
  ordenacao: z.string().refine((v) => ORDENACOES_SUGESTAO.some((x) => x.valor === v)),
  selecaoMeses: z.enum(['sequenciais', 'manuais']),
  quantidadeMeses: z.number().int().min(1).max(12),
  mesesManuais: z.array(z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)).max(12),
}).strict()

const esquemaPedido = z.object({
  fornecedorId: z.string().uuid(),
  itens: z.array(z.object({ produtoId: z.string().uuid(), quantidade: z.number().positive().finite() })).min(1).max(1000)
    .refine((itens) => new Set(itens.map((item) => item.produtoId)).size === itens.length, 'Produto repetido no pedido.'),
}).strict()

function empresa(requisicao: FastifyRequest) {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

export async function rotasSugestaoCompras(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/produtos', { preHandler: [...auth, middlewareDeAutorizacao('compras:view')] }, async (requisicao) => {
    const consulta = esquemaConsultaProdutos.safeParse(requisicao.query)
    if (!consulta.success) throw new ErroDaAplicacao(consulta.error.issues[0]?.message ?? 'Consulta inválida.', 400)
    return listarProdutosSugestao(empresa(requisicao), {
      busca: consulta.data.q,
      pagina: consulta.data.pagina,
      limite: consulta.data.limite,
    })
  })
  aplicacao.get('/marcas', { preHandler: [...auth, middlewareDeAutorizacao('compras:view')] }, async (requisicao) => (
    listarMarcasSugestao(empresa(requisicao))
  ))
  aplicacao.post('/calcular', { preHandler: [...auth, middlewareDeAutorizacao('compras:view')] }, async (requisicao) => {
    const corpo = z.object({ filtros: esquemaFiltros }).safeParse(requisicao.body)
    if (!corpo.success) throw new ErroDaAplicacao(corpo.error.issues[0]?.message ?? 'Filtros inválidos.', 400)
    const filtros = { ...FILTROS_PADRAO, ...corpo.data.filtros } as FiltrosSugestao
    return calcularSugestaoCompras(empresa(requisicao), filtros)
  })
  aplicacao.post('/pedido', { preHandler: [...auth, middlewareDeAutorizacao('compras:create')] }, async (requisicao, resposta) => {
    const corpo = esquemaPedido.safeParse(requisicao.body)
    if (!corpo.success) throw new ErroDaAplicacao(corpo.error.issues[0]?.message ?? 'Pedido inválido.', 400)
    const resultado = await criarPedidoDaSugestao(empresa(requisicao), requisicao.idDoUsuario!, corpo.data.fornecedorId, corpo.data.itens)
    return resposta.code(201).send(resultado)
  })
}
