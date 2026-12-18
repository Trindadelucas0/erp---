import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import {
  esquemaChamarAtendente,
  esquemaConfirmarChamado,
  esquemaConfirmarPagamento,
  esquemaReceberOrcamento,
} from './esquema-vendas-caixa.js'
import { servicoDeVendasCaixa } from './servico-vendas-caixa.js'
import { abrirTurno, abrirTurnoNaCarteira, abrirTurnoSchema, consultarCaixa, consultarCreditoCaixa, fecharTurno, fecharTurnoSchema, receberCaixaSchema, receberNoCaixa } from './recebimento-caixa.js'

function companyIdDaSessao(requisicao: FastifyRequest): string {
  const companyId = requisicao.empresaAtivaId
  if (!companyId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return companyId
}

function usuarioIdDaSessao(requisicao: FastifyRequest): string {
  const usuarioId = requisicao.idDoUsuario
  if (!usuarioId) throw new ErroDaAplicacao('Não autenticado', 401)
  return usuarioId
}

function idOrcamentoDaUrl(requisicao: FastifyRequest): string {
  const { id } = requisicao.params as { id?: string }
  if (!id || !z.string().uuid().safeParse(id).success) {
    throw new ErroDaAplicacao('Orçamento não encontrado', 404)
  }
  return id
}

async function listar(requisicao: FastifyRequest, resposta: FastifyReply) {
  const lista = await servicoDeVendasCaixa.listar(companyIdDaSessao(requisicao))
  return resposta.send(lista)
}

async function listarAReceber(requisicao: FastifyRequest, resposta: FastifyReply) {
  const lista = await servicoDeVendasCaixa.listarAReceber(companyIdDaSessao(requisicao))
  return resposta.send(lista)
}

async function chavePix(requisicao: FastifyRequest, resposta: FastifyReply) {
  const dados = await servicoDeVendasCaixa.obterChavePix(companyIdDaSessao(requisicao))
  return resposta.send(dados)
}

async function opcoesTotem(requisicao: FastifyRequest, resposta: FastifyReply) {
  const dados = await servicoDeVendasCaixa.obterOpcoesTotem(companyIdDaSessao(requisicao))
  return resposta.send(dados)
}

async function buscarOrcamentos(requisicao: FastifyRequest, resposta: FastifyReply) {
  const { termo } = requisicao.query as { termo?: string }
  const limpo = termo?.trim() ?? ''
  if (!limpo) {
    return resposta.send({ orcamentos: [] })
  }
  const resultado = await servicoDeVendasCaixa.buscarOrcamentos(companyIdDaSessao(requisicao), limpo)
  return resposta.send(resultado)
}

async function obterOrcamento(requisicao: FastifyRequest, resposta: FastifyReply) {
  const id = idOrcamentoDaUrl(requisicao)
  const detalhe = await servicoDeVendasCaixa.obterOrcamentoRecebimento(
    companyIdDaSessao(requisicao),
    id
  )
  return resposta.send(detalhe)
}

async function confirmar(requisicao: FastifyRequest, resposta: FastifyReply) {
  const corpo = esquemaConfirmarPagamento.safeParse(requisicao.body)
  if (!corpo.success) {
    throw new ErroDaAplicacao(corpo.error.errors[0]?.message ?? 'Dados inválidos', 400)
  }
  const venda = await servicoDeVendasCaixa.confirmarPagamento(
    companyIdDaSessao(requisicao),
    usuarioIdDaSessao(requisicao),
    corpo.data
  )
  return resposta.status(201).send({ venda })
}

async function chamar(requisicao: FastifyRequest, resposta: FastifyReply) {
  const corpo = esquemaChamarAtendente.safeParse(requisicao.body)
  if (!corpo.success) {
    throw new ErroDaAplicacao(corpo.error.errors[0]?.message ?? 'Dados inválidos', 400)
  }
  const venda = await servicoDeVendasCaixa.chamarAtendente(
    companyIdDaSessao(requisicao),
    corpo.data
  )
  return resposta.status(201).send({ venda })
}

async function receberOrcamento(requisicao: FastifyRequest, resposta: FastifyReply) {
  const id = idOrcamentoDaUrl(requisicao)
  const corpo = esquemaReceberOrcamento.safeParse(requisicao.body)
  if (!corpo.success) {
    throw new ErroDaAplicacao(corpo.error.errors[0]?.message ?? 'Dados inválidos', 400)
  }
  const resultado = await servicoDeVendasCaixa.receberOrcamento(
    companyIdDaSessao(requisicao),
    usuarioIdDaSessao(requisicao),
    id,
    corpo.data
  )
  return resposta.status(201).send(resultado)
}

async function chamarOrcamento(requisicao: FastifyRequest, resposta: FastifyReply) {
  const id = idOrcamentoDaUrl(requisicao)
  const venda = await servicoDeVendasCaixa.chamarOrcamento(companyIdDaSessao(requisicao), id)
  return resposta.status(201).send({ venda })
}

async function confirmarChamado(requisicao: FastifyRequest, resposta: FastifyReply) {
  const { id } = requisicao.params as { id: string }
  if (!id) throw new ErroDaAplicacao('Venda não encontrada', 404)
  const corpo = esquemaConfirmarChamado.safeParse(requisicao.body)
  if (!corpo.success) {
    throw new ErroDaAplicacao(corpo.error.errors[0]?.message ?? 'Dados inválidos', 400)
  }
  const venda = await servicoDeVendasCaixa.confirmarChamado(
    companyIdDaSessao(requisicao),
    usuarioIdDaSessao(requisicao),
    id,
    corpo.data
  )
  return resposta.send({ venda })
}

export async function rotasDeVendasCaixa(aplicacao: FastifyInstance): Promise<void> {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const operarCaixa = { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')], bodyLimit: 8192 }
  const identidade = (req: FastifyRequest) => ({ companyId: companyIdDaSessao(req), usuarioId: usuarioIdDaSessao(req) })
  aplicacao.get('/caixa', operarCaixa, async (req, reply) =>
    reply.header('Cache-Control', 'private, no-store').send(await consultarCaixa(identidade(req))))
  aplicacao.get('/tef', operarCaixa, async (req, reply) => {
    const caixa = await consultarCaixa(identidade(req))
    return reply.header('Cache-Control', 'private, no-store').send({ tef: caixa.tef })
  })
  const operarTurno = { preHandler: [...auth, middlewareDeAutorizacao('vendas:approve')], bodyLimit: 2048 }
  aplicacao.post('/caixa/turnos', operarTurno, (req) => {
    const dados = abrirTurnoSchema.safeParse(req.body)
    if (!dados.success) throw new ErroDaAplicacao('Confira a carteira e o valor de abertura.', 400)
    return abrirTurno(identidade(req), dados.data)
  })
  aplicacao.post('/caixa/turnos/:id/fechar', operarTurno, (req) => {
    const id = z.object({ id: z.string().uuid() }).safeParse(req.params)
    const dados = fecharTurnoSchema.safeParse(req.body)
    if (!id.success || !dados.success) throw new ErroDaAplicacao('Confira o turno e o valor contado.', 400)
    return fecharTurno(identidade(req), id.data.id, dados.data.valorContado, dados.data.observacao)
  })
  aplicacao.post('/orcamentos/:id/caixa', operarCaixa, (req) => {
    const dados = receberCaixaSchema.safeParse(req.body)
    if (!dados.success) throw new ErroDaAplicacao('Confira o plano de receita e as partes do pagamento.', 400)
    return receberNoCaixa(identidade(req), idOrcamentoDaUrl(req), dados.data)
  })
  aplicacao.get('/orcamentos/:id/credito', operarCaixa, (req, reply) => {
    reply.header('Cache-Control', 'private, no-store')
    return consultarCreditoCaixa(companyIdDaSessao(req), idOrcamentoDaUrl(req))
  })
  aplicacao.get('/', { preHandler: [...auth, middlewareDeAutorizacao('vendas:view')] }, listar)
  aplicacao.get(
    '/a-receber',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:view')] },
    listarAReceber
  )
  aplicacao.get(
    '/chave-pix',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:view')] },
    chavePix
  )
  aplicacao.get(
    '/opcoes-totem',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    opcoesTotem
  )
  aplicacao.get(
    '/orcamentos/busca',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    buscarOrcamentos
  )
  aplicacao.get(
    '/orcamentos/:id',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:view')] },
    obterOrcamento
  )
  aplicacao.post('/', { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] }, confirmar)
  aplicacao.post(
    '/chamar',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    chamar
  )
  aplicacao.post(
    '/orcamentos/:id',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    receberOrcamento
  )
  aplicacao.post(
    '/orcamentos/:id/chamar',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    chamarOrcamento
  )
  aplicacao.post(
    '/:id/confirmar',
    { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] },
    confirmarChamado
  )
}

/** Contrato do card de turno da interface da origem. */
export async function rotasDeTurnoCaixaDaOrigem(aplicacao: FastifyInstance): Promise<void> {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const identidade = (req: FastifyRequest) => ({ companyId: companyIdDaSessao(req), usuarioId: usuarioIdDaSessao(req) })
  const operarTurno = { preHandler: [...auth, middlewareDeAutorizacao('vendas:approve')], bodyLimit: 2048 }
  aplicacao.get('/turnos-caixa/atual', { preHandler: [...auth, middlewareDeAutorizacao('vendas:create')] }, async (req, reply) => {
    const caixa = await consultarCaixa(identidade(req))
    const turno = caixa.turno && {
      id: caixa.turno.id,
      numero: caixa.turno.numero,
      status: 'aberto',
      operadorNome: caixa.turno.operadorNome,
      abertoEm: caixa.turno.abertoEm,
      valorAbertura: Number(caixa.turno.valorAbertura),
      totalDinheiro: Number(caixa.turno.valorVendas),
      quantidadeVendas: caixa.turno.quantidadeVendas,
      valorEsperado: Number(caixa.turno.valorAbertura) + Number(caixa.turno.valorVendas),
    }
    const carteira = caixa.contas.find((conta) => conta.tipo === 'caixa' && /carteira/i.test(conta.nome))
    return reply.header('Cache-Control', 'private, no-store').send({ turno, contaCarteira: carteira ? { nome: carteira.nome } : null })
  })
  aplicacao.post('/turnos-caixa/abrir', operarTurno, (req) => {
    const valor = z.object({ valorAbertura: z.coerce.string() }).safeParse(req.body)
    const dados = abrirTurnoSchema.shape.valorAbertura.safeParse(valor.success ? valor.data.valorAbertura : undefined)
    if (!dados.success) throw new ErroDaAplicacao('Confira o valor de abertura do turno.', 400)
    return abrirTurnoNaCarteira(identidade(req), dados.data)
  })
  aplicacao.post('/turnos-caixa/:id/fechar', operarTurno, async (req) => {
    const id = z.object({ id: z.string().uuid() }).safeParse(req.params)
    const corpo = z.object({ valorContado: z.coerce.string(), observacao: z.string().trim().max(500).optional() }).safeParse(req.body)
    const dados = fecharTurnoSchema.safeParse(corpo.success ? corpo.data : undefined)
    if (!id.success || !dados.success) throw new ErroDaAplicacao('Confira o turno e o valor contado.', 400)
    const fechamento = await fecharTurno(identidade(req), id.data.id, dados.data.valorContado, dados.data.observacao)
    return { ...fechamento, mensagem: 'Turno fechado. O valor contado e a diferença foram registrados.' }
  })
}
