import type { FastifyInstance, FastifyRequest } from 'fastify'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { ajustarEstoqueEndereco, listarEstoqueEnderecos, listarMovimentosEndereco } from './estoque-enderecos.js'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { consultarIndicadoresEstoque } from './indicadores-estoque.js'
import { gerarGuardaDoSaldo } from './gerar-guarda-origem.js'

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return req.empresaAtivaId
}

export async function rotasEstoqueEnderecos(app: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  const leitura = { preHandler: [...auth, middlewareDeAutorizacao('estoque:view')] }
  app.get('/', leitura, (req) => listarEstoqueEnderecos(empresa(req), req.query))
  app.get('/movimentos', leitura, (req) => listarMovimentosEndereco(empresa(req), req.query))
  app.post('/ajuste', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')] },
    (req) => ajustarEstoqueEndereco(empresa(req), req.idDoUsuario!, req.body))
  app.post('/guardar', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')], bodyLimit: 512 },
    (req) => gerarGuardaDoSaldo(empresa(req), req.body))
  app.get('/indicadores', leitura, (req) => consultarIndicadoresEstoque(empresa(req)))
  app.get('/inventario-ciclico', leitura, async (req) => {
    const companyId = empresa(req)
    return {
      parametros: await clientePrisma.configuracaoOperacaoWms.findUnique({ where: { companyId } }) ?? { diasA: 30, diasB: 60, diasC: 90, porVez: 10, serpentina: false },
      plano: await clientePrisma.requisicaoWms.findMany({ where: { companyId, tipoOperacao: 'inventario', status: { notIn: ['concluida', 'cancelada'] } }, orderBy: [{ prioridade: 'asc' }, { createdAt: 'asc' }], take: 100 }),
    }
  })
  app.put('/inventario-ciclico', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')] }, async (req) => {
    const entrada = z.object({ diasA: z.coerce.number().int().min(1).max(365), diasB: z.coerce.number().int().min(1).max(730), diasC: z.coerce.number().int().min(1).max(1095), porVez: z.coerce.number().int().min(1).max(100), serpentina: z.boolean().default(false) }).strict().safeParse(req.body)
    if (!entrada.success || !(entrada.data.diasA < entrada.data.diasB && entrada.data.diasB < entrada.data.diasC)) throw new ErroDaAplicacao('Os intervalos A, B e C devem ser crescentes.', 400)
    return clientePrisma.configuracaoOperacaoWms.upsert({ where: { companyId: empresa(req) }, create: { companyId: empresa(req), ...entrada.data }, update: entrada.data })
  })
  app.post('/inventario-ciclico', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')] }, async (req) => {
    const body = z.object({ quantidade: z.coerce.number().int().min(1).max(100).optional() }).strict().safeParse(req.body ?? {})
    if (!body.success) throw new ErroDaAplicacao('Quantidade inválida.', 400)
    const companyId = empresa(req)
    return clientePrisma.$transaction(async (tx) => {
      const config = await tx.configuracaoOperacaoWms.findUnique({ where: { companyId } })
      const posicoes = await tx.estoquePosicao.findMany({ where: { companyId, quantidade: { gt: 0 } }, orderBy: { updatedAt: 'asc' }, take: body.data.quantidade ?? config?.porVez ?? 10 })
      const ultimo = await tx.requisicaoWms.aggregate({ where: { companyId }, _max: { numero: true } })
      const requisicoes = []
      for (let indice = 0; indice < posicoes.length; indice++) {
        const posicao = posicoes[indice]!
        const existente = await tx.requisicaoWms.findFirst({ where: { companyId, tipoOperacao: 'inventario', produtoId: posicao.produtoId, origemEnderecoId: posicao.enderecoId, status: { notIn: ['concluida', 'cancelada'] } } })
        if (existente) continue
        requisicoes.push(await tx.requisicaoWms.create({ data: { companyId, numero: (ultimo._max.numero ?? 0) + indice + 1, tipoOperacao: 'inventario', prioridade: 3, status: 'disponivel', produtoId: posicao.produtoId, origemEnderecoId: posicao.enderecoId, quantidade: posicao.quantidade, observacao: 'Inventário cíclico automático' } }))
      }
      return { requisicoes }
    }, { isolationLevel: 'Serializable' })
  })
  app.post('/repor', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')] }, async (req) => {
    const entrada = z.object({ produtoId: z.string().uuid(), origemEnderecoId: z.string().uuid(), destinoEnderecoId: z.string().uuid(), quantidade: z.coerce.number().positive(), operacaoId: z.string().uuid() }).strict().safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Confira produto, origem, destino e quantidade da reposição.', 400)
    const companyId = empresa(req)
    return clientePrisma.$transaction(async (tx) => {
      const existente = await tx.requisicaoWms.findFirst({ where: { companyId, observacao: `op:${entrada.data.operacaoId}` } })
      if (existente) return existente
      const ultimo = await tx.requisicaoWms.aggregate({ where: { companyId }, _max: { numero: true } })
      return tx.requisicaoWms.create({ data: { companyId, numero: (ultimo._max.numero ?? 0) + 1, tipoOperacao: 'reposicao', prioridade: 2, status: 'disponivel', produtoId: entrada.data.produtoId, origemEnderecoId: entrada.data.origemEnderecoId, destinoEnderecoId: entrada.data.destinoEnderecoId, quantidade: entrada.data.quantidade, observacao: `op:${entrada.data.operacaoId}` } })
    }, { isolationLevel: 'Serializable' })
  })
  app.get('/caminho', leitura, async (req) => {
    const companyId = empresa(req); const config = await clientePrisma.configuracaoOperacaoWms.findUnique({ where: { companyId } })
    const enderecos = await clientePrisma.enderecoWms.findMany({ where: { companyId, ativo: true }, orderBy: [{ rua: 'asc' }, { sequencia: 'asc' }, { codigo: 'asc' }], select: { id: true, codigoCompleto: true, rua: true, codigo: true, andar: true, sequencia: true } })
    if (config?.serpentina) enderecos.sort((a, b) => a.rua.localeCompare(b.rua) || ((a.sequencia % 2 ? -1 : 1) * a.codigo.localeCompare(b.codigo)))
    return { parametros: { serpentina: config?.serpentina ?? false }, total: enderecos.length,
      amostra: enderecos.slice(0, 24).map((endereco) => endereco.codigoCompleto) }
  })
  app.put('/caminho', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')], bodyLimit: 512 }, async (req) => {
    const entrada = z.object({ serpentina: z.boolean() }).strict().safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Configuração do caminho inválida.', 400)
    const companyId = empresa(req)
    await clientePrisma.configuracaoOperacaoWms.upsert({ where: { companyId },
      create: { companyId, serpentina: entrada.data.serpentina }, update: entrada.data })
    return { parametros: entrada.data }
  })
  app.get('/etiquetas', leitura, async (req) => {
    const ids = z.object({ ids: z.string().max(2000).optional() }).safeParse(req.query)
    if (!ids.success) throw new ErroDaAplicacao('Selecione endereços para imprimir.', 400)
    const companyId = empresa(req)
    if (ids.data.ids) {
      const selecionados = ids.data.ids.split(',').filter(Boolean).slice(0, 100)
      return { etiquetas: await clientePrisma.enderecoWms.findMany({ where: { companyId, id: { in: selecionados } }, select: { id: true, codigoCompleto: true, local: true, area: true } }) }
    }
    const [enderecos, produtos] = await Promise.all([
      clientePrisma.enderecoWms.findMany({ where: { companyId, ativo: true }, select: { codigoCompleto: true }, orderBy: { codigoCompleto: 'asc' }, take: 500 }),
      clientePrisma.produto.findMany({ where: { companyId, ativo: true }, select: { id: true, nomeVenda: true, sku: true, codigoBarras: true, unidade: true }, orderBy: { nomeVenda: 'asc' }, take: 500 }),
    ])
    return { enderecos: enderecos.map((e) => e.codigoCompleto), produtos: produtos.map((p) => ({
      id: p.id, nome: p.nomeVenda, sku: p.sku, codigoBarras: p.codigoBarras, unidade: p.unidade,
    })) }
  })
  app.get('/ajustes-inventario', leitura, async (req) => ({
    pendentes: await clientePrisma.ajusteInventarioWms.findMany({ where: { companyId: empresa(req), status: 'pendente' }, orderBy: { createdAt: 'asc' } }),
    decididos: await clientePrisma.ajusteInventarioWms.findMany({ where: { companyId: empresa(req), status: { not: 'pendente' } }, orderBy: { decididoEm: 'desc' }, take: 50 }),
  }))
  app.post('/ajustes-inventario/:id/:acao', { preHandler: [...auth, middlewareDeAutorizacao('estoque:edit')] }, async (req, reply) => {
    const chave = z.object({ id: z.string().uuid(), acao: z.enum(['aprovar', 'dispensar']) }).safeParse(req.params)
    const corpo = z.object({ motivo: z.string().trim().max(300).default('') }).safeParse(req.body ?? {})
    if (!chave.success || !corpo.success) throw new ErroDaAplicacao('Decisão de inventário inválida.', 400)
    const companyId = empresa(req)
    const resultado = await clientePrisma.$transaction(async (tx) => {
      const ajuste = await tx.ajusteInventarioWms.findFirst({ where: { companyId, id: chave.data.id } })
      if (!ajuste) throw new ErroDaAplicacao('Ajuste não encontrado.', 404)
      if (ajuste.status !== 'pendente') return ajuste
      if (chave.data.acao === 'aprovar') {
        const posicao = await tx.estoquePosicao.findFirst({ where: { companyId, produtoId: ajuste.produtoId, enderecoId: ajuste.enderecoId } })
        if (!posicao || !posicao.quantidade.equals(ajuste.quantidadeAntes)) throw new ErroDaAplicacao('O saldo mudou desde a contagem; faça uma nova contagem.', 409)
        await tx.estoquePosicao.update({ where: { companyId_id: { companyId, id: posicao.id } }, data: { quantidade: ajuste.quantidadeContada } })
        await tx.estoquePosicaoMovimento.create({ data: { companyId, posicaoId: posicao.id, operacaoId: ajuste.operacaoId, anterior: ajuste.quantidadeAntes, quantidade: ajuste.quantidadeContada, motivo: corpo.data.motivo || 'Inventário aprovado', usuarioId: req.idDoUsuario! } })
      }
      return tx.ajusteInventarioWms.update({ where: { companyId_id: { companyId, id: ajuste.id } }, data: { status: chave.data.acao === 'aprovar' ? 'aprovado' : 'dispensado', motivo: corpo.data.motivo || null, decididoPor: req.idDoUsuario!, decididoEm: new Date() } })
    }, { isolationLevel: 'Serializable' })
    return reply.send(resultado)
  })
}
