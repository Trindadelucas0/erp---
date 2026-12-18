import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacaoQualquer } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { buscarConvocacao, executarAcaoMissao, responderConvocacao } from './missoes-venda.js'
import { conferenciaParaTela } from './conferencia-origem.js'

const metas = {
  tempoBaseSeg: 60, tempoPorItemSeg: 45, tempoPorUnidadeSeg: 3, prazoAceiteSeg: 45,
  envelhecimentoMin: 15, esperaMaxMin: 10, semSinalMin: 3, loteMaxPedidos: 1,
  loteMaxItens: 3, exigirConferencia: true, areasExpedicao: [],
}
const indicadoresVazios = {
  missoes: 0, itens: 0, unidades: 0, tempoLiquidoSeg: 0, tempoPausaSeg: 0,
  itensPorHora: null, unidadesPorHora: null, noPrazoPct: null, precisaoPct: null,
  erros: 0, errosEndereco: 0, digitadasPct: null, faltas: 0,
  divergenciasConferencia: 0, recusas: 0, expiradas: 0, tempoMedioAceiteSeg: null,
}
const id = z.object({ id: z.string().uuid() })
const disponibilidade = z.object({ disponivel: z.boolean() }).strict()
const acao = z.enum(['aceitar', 'recusar', 'pausar', 'retomar', 'concluir', 'falta'])

function contexto(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return { companyId: req.empresaAtivaId, usuarioId: req.idDoUsuario! }
}

async function situacaoOperador(companyId: string, usuarioId: string) {
  const vinculo = await clientePrisma.funcionarioAcesso.findUnique({
    where: { userId_companyId: { companyId, userId: usuarioId } },
    select: { funcionario: { select: { id: true, ativo: true, cargo: { select: { funcoesLogistica: { select: { funcao: { select: { ativa: true, atividades: true } } } } } } } } },
  })
  const funcionario = vinculo?.funcionario
  const operador = !!funcionario?.ativo && funcionario.cargo.funcoesLogistica.some((f) =>
    f.funcao.ativa && f.funcao.atividades.some((atividade) =>
      ['separacao', 'contagem_entrada', 'armazenagem', 'reposicao', 'inventario', 'movimentacao'].includes(atividade)))
  if (!funcionario || !operador) return { operador: false, noTurno: false }
  const hoje = new Date(new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) + 'T00:00:00Z')
  const batidas = await clientePrisma.pontoMarcacao.count({ where: { companyId, funcionarioId: funcionario.id, dia: hoje } })
  return { operador, noTurno: batidas % 2 === 1 }
}

async function missaoAtual(companyId: string, usuarioId: string) {
  const m = await clientePrisma.missaoVenda.findFirst({
    where: { companyId, separadorId: usuarioId, status: { in: ['separando', 'pausada', 'falta', 'divergencia'] } },
    orderBy: { createdAt: 'asc' },
    include: {
      venda: { select: { numero: true, clienteNome: true, requisicoes: { where: { companyId, tipoOperacao: 'separacao' }, select: { id: true, numero: true, prioridade: true, produtoId: true } } } },
      itens: { include: { posicao: { select: { endereco: { select: { codigoCompleto: true } } } } } },
      eventos: { orderBy: { createdAt: 'asc' }, select: { acao: true, motivo: true, createdAt: true } },
    },
  })
  if (!m) return null
  const produtos = await clientePrisma.produto.findMany({ where: { companyId, id: { in: m.itens.map((i) => i.produtoId) } }, select: { id: true, nomeVenda: true, sku: true, unidade: true } })
  const porId = new Map(produtos.map((p) => [p.id, p]))
  const agora = new Date()
  const itens = m.itens.map((i, index) => {
    const produto = porId.get(i.produtoId)
    const requisicao = m.venda.requisicoes.find((r) => r.produtoId === i.produtoId)
    return {
      requisicaoId: i.id, numero: requisicao?.numero ?? index + 1,
      produtoNome: produto?.nomeVenda ?? 'Produto', produtoSku: produto?.sku ?? null,
      unidade: produto?.unidade ?? 'UN', caixas: [], endereco: i.posicao?.endereco.codigoCompleto ?? null,
      enderecoConferido: i.enderecoLido, semSaldoNoEndereco: false,
      quantidade: Number(i.quantidade), separada: Number(i.separada),
      completo: i.separada.gte(i.quantidade), emFalta: m.status === 'falta',
      pedidoNumero: m.venda.numero, letra: 'A',
    }
  })
  const pausas = m.eventos.filter((e) => e.acao === 'pausar').map((e) => ({ inicio: e.createdAt.toISOString(), fim: m.eventos.find((r) => r.acao === 'retomar' && r.createdAt > e.createdAt)?.createdAt.toISOString() ?? null, motivo: e.motivo ?? 'Pausa', observacao: null }))
  const unidades = itens.reduce((s, i) => s + i.quantidade, 0)
  return {
    id: m.vendaId, numero: m.venda.numero, status: m.status === 'separando' ? 'em_execucao' : m.status,
    pedidoVendaNumero: m.venda.numero, clienteNome: m.venda.clienteNome,
    pedidos: [{ id: m.vendaId, numero: m.venda.numero, clienteNome: m.venda.clienteNome, letra: 'A' }],
    modalidade: null, prioridade: Math.min(...m.venda.requisicoes.map((r) => r.prioridade), 3), prioridadeEfetiva: 3,
    responsavelId: usuarioId, responsavelNome: null, semSinalSeg: null,
    convocadaEm: null, prazoAceiteEm: null, aceitaEm: m.createdAt.toISOString(), concluidaEm: null,
    pausas, pausaAberta: pausas.find((p) => !p.fim) ?? null,
    metaSeg: metas.tempoBaseSeg + itens.length * metas.tempoPorItemSeg + unidades * metas.tempoPorUnidadeSeg,
    tempoLiquidoSeg: Math.max(0, Math.round((agora.getTime() - m.createdAt.getTime()) / 1000)),
    itens, itemAtualId: itens.find((i) => !i.completo)?.requisicaoId ?? null,
    totalItens: itens.length, itensCompletos: itens.filter((i) => i.completo).length,
    itensEmFalta: m.status === 'falta' ? 1 : 0, unidades,
    unidadesSeparadas: itens.reduce((s, i) => s + i.separada, 0),
    erros: 0, leiturasCertas: m.eventos.filter((e) => ['endereco', 'separar'].includes(e.acao)).length,
    faltas: [], reatribuicoes: [], volumes: m.volumes, areaExpedicao: m.area,
    conferencia: null, agora: agora.toISOString(),
  }
}

async function consultar(req: FastifyRequest) {
  const { companyId, usuarioId } = contexto(req)
  const [registro, ativa, ofertaAtual, fila, conferenciasPendentes, tarefa, situacao] = await Promise.all([
    clientePrisma.disponibilidadeLogistica.findUnique({ where: { companyId_usuarioId: { companyId, usuarioId } } }),
    missaoAtual(companyId, usuarioId),
    clientePrisma.convocacaoMissaoVenda.findFirst({ where: { companyId, separadorId: usuarioId, estado: 'ofertada', venceEm: { gt: new Date() } }, include: { venda: { select: { numero: true, clienteNome: true } } } }),
    clientePrisma.vendaCaixa.count({ where: { companyId, status: 'paga', missao: null, requisicoes: { some: { companyId, tipoOperacao: 'separacao', status: 'disponivel' } } } }),
    clientePrisma.missaoVenda.count({ where: { companyId, status: 'conferencia', separadorId: { not: usuarioId } } }),
    clientePrisma.requisicaoWms.findFirst({ where: { companyId, responsavelId: usuarioId, status: { in: ['atribuida', 'em_execucao', 'pausada'] } }, orderBy: [{ prioridade: 'asc' }, { createdAt: 'asc' }], include: { produto: { select: { nomeVenda: true, sku: true } }, origemEndereco: { select: { codigoCompleto: true } }, destinoEndereco: { select: { codigoCompleto: true } } } }),
    situacaoOperador(companyId, usuarioId),
  ])
  let oferta = ofertaAtual
  if (situacao.operador && situacao.noTurno && registro?.disponivel && !ativa && !oferta) {
    await buscarConvocacao(companyId, usuarioId, false)
    oferta = await clientePrisma.convocacaoMissaoVenda.findFirst({ where: { companyId, separadorId: usuarioId, estado: 'ofertada', venceEm: { gt: new Date() } }, include: { venda: { select: { numero: true, clienteNome: true } } } })
  }
  const missao = ativa ?? (oferta ? {
    id: oferta.id, numero: oferta.venda.numero, status: 'convocada',
    pedidoVendaNumero: oferta.venda.numero, clienteNome: oferta.venda.clienteNome,
    pedidos: [{ id: oferta.vendaId, numero: oferta.venda.numero, clienteNome: oferta.venda.clienteNome, letra: 'A' }],
    modalidade: null, prioridade: 3, prioridadeEfetiva: 3, responsavelId: usuarioId,
    responsavelNome: null, semSinalSeg: null, convocadaEm: oferta.criadaEm.toISOString(), prazoAceiteEm: oferta.venceEm.toISOString(),
    aceitaEm: null, concluidaEm: null, pausas: [], pausaAberta: null,
    metaSeg: 0, tempoLiquidoSeg: 0, itens: [], itemAtualId: null, totalItens: 0,
    itensCompletos: 0, itensEmFalta: 0, unidades: 0, unidadesSeparadas: 0,
    erros: 0, leiturasCertas: 0, faltas: [], reatribuicoes: [], volumes: null,
    areaExpedicao: null, conferencia: null, agora: new Date().toISOString(),
  } : null)
  return {
    operador: situacao.operador, noTurno: situacao.noTurno, disponivel: registro?.disponivel ?? false,
    missao, fila, conferenciasPendentes, meuDia: indicadoresVazios, metas,
    proximaTarefa: tarefa && !missao ? {
      id: tarefa.id, numero: tarefa.numero, tipoOperacao: tarefa.tipoOperacao,
      prioridade: tarefa.prioridade, status: tarefa.status,
      produtoNome: tarefa.produto?.nomeVenda ?? null, produtoSku: tarefa.produto?.sku ?? null,
      quantidade: tarefa.quantidade ? Number(tarefa.quantidade) : null,
      origemCodigo: tarefa.origemEndereco?.codigoCompleto ?? null,
      destinoCodigo: tarefa.destinoEndereco?.codigoCompleto ?? null,
      observacao: tarefa.observacao, minha: true,
    } : null,
    tarefasNaFila: 0, contagemEntrada: null, missaoPausada: null,
  }
}

export async function rotasMissoesSeparacaoOrigem(app: FastifyInstance) {
  const protegido = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacaoQualquer('missoes:view', 'missoes:edit')] }
  const conferir = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao('conferencia-wms:view')] }
  app.addHook('onRequest', async (_req, reply) => { reply.header('Cache-Control', 'private, no-store') })
  app.get('/conferencias', conferir, async (req) => {
    const { companyId, usuarioId } = contexto(req)
    const linhas = await clientePrisma.missaoVenda.findMany({
      where: { companyId, status: { in: ['conferencia', 'conferindo', 'divergencia'] },
        OR: [{ conferenteId: null }, { conferenteId: usuarioId }, { separadorId: usuarioId }] },
      orderBy: { createdAt: 'asc' }, take: 100,
      select: { vendaId: true, status: true, separadorId: true, conferenteId: true, volumes: true, area: true,
        venda: { select: { numero: true, clienteNome: true } },
        itens: { select: { produtoId: true } },
        eventos: { where: { acao: 'encaminhar' }, orderBy: { createdAt: 'desc' }, take: 1, select: { createdAt: true } },
      },
    })
    const usuarios = await clientePrisma.user.findMany({
      where: { id: { in: linhas.map((m) => m.separadorId) }, companies: { some: { companyId } } },
      select: { id: true, name: true },
    })
    const nomes = new Map(usuarios.map((u) => [u.id, u.name]))
    return { exigirConferencia: true, conferencias: linhas.map((m) => ({
      id: m.vendaId, numero: m.venda.numero,
      pedidos: [{ id: m.vendaId, numero: m.venda.numero, clienteNome: m.venda.clienteNome, letra: 'A' }],
      separadorNome: nomes.get(m.separadorId) ?? null,
      concluidaEm: m.eventos[0]?.createdAt.toISOString() ?? null,
      volumes: m.volumes, areaExpedicao: m.area,
      status: m.status === 'conferencia' ? 'pendente' : m.status === 'conferindo' ? 'em_andamento' : 'divergente',
      conferenteNome: null, divergencias: [], liberacao: null,
      quantidadeItens: new Set(m.itens.map((i) => i.produtoId)).size,
      souSeparador: m.separadorId === usuarioId, podeConferirSozinho: false,
    })) }
  })
  app.get('/:id/conferencia', conferir, async (req) => {
    const params = id.safeParse(req.params)
    if (!params.success) throw new ErroDaAplicacao('Conferência não encontrada.', 404)
    return { conferencia: await conferenciaParaTela(contexto(req), params.data.id) }
  })
  for (const nome of ['conferencia-iniciar', 'conferencia-bipar', 'conferencia-finalizar', 'conferencia-recontar'] as const) {
    app.post(`/:id/${nome}`, { ...conferir, bodyLimit: 2048 }, async (req) => {
      const params = id.safeParse(req.params)
      if (!params.success) throw new ErroDaAplicacao('Conferência não encontrada.', 404)
      const { companyId, usuarioId } = contexto(req)
      const identidade = { companyId, usuarioId, vendaId: params.data.id }
      if (nome === 'conferencia-iniciar') await executarAcaoMissao(identidade, { acao: 'iniciar-conferencia' }, false)
      if (nome === 'conferencia-finalizar') await executarAcaoMissao(identidade, { acao: 'concluir-conferencia' }, false)
      if (nome === 'conferencia-recontar') await executarAcaoMissao(identidade, { acao: 'recontar-conferencia' }, false)
      if (nome === 'conferencia-bipar') {
        const entrada = z.object({ valor: z.string().trim().min(1).max(128), quantidade: z.string().regex(/^\d{1,9}(?:[.,]\d{1,4})?$/).optional(), operacaoId: z.string().uuid().optional() }).strict().safeParse(req.body)
        if (!entrada.success) throw new ErroDaAplicacao('Confira a leitura da conferência.', 400)
        await executarAcaoMissao(identidade, { acao: 'conferir', codigo: entrada.data.valor,
          quantidade: new Prisma.Decimal((entrada.data.quantidade ?? '1').replace(',', '.')),
          operacaoId: entrada.data.operacaoId ?? randomUUID() }, false)
      }
      return { conferencia: await conferenciaParaTela(identidade, params.data.id) }
    })
  }
  app.get('/minha', protegido, consultar)
  app.get('/chamado', protegido, async (req) => {
    const { companyId, usuarioId } = contexto(req)
    const registro = await clientePrisma.disponibilidadeLogistica.findUnique({ where: { companyId_usuarioId: { companyId, usuarioId } }, select: { interrupcao: true } })
    return { interrupcao: registro?.interrupcao ?? null }
  })
  app.post('/interrupcao/atender', protegido, async (req) => {
    const { companyId, usuarioId } = contexto(req)
    const registro = await clientePrisma.disponibilidadeLogistica.findUnique({ where: { companyId_usuarioId: { companyId, usuarioId } }, select: { interrupcao: true } })
    if (!registro?.interrupcao) throw new ErroDaAplicacao('Não há interrupção crítica pendente.', 409)
    await clientePrisma.disponibilidadeLogistica.update({ where: { companyId_usuarioId: { companyId, usuarioId } }, data: { interrupcao: Prisma.DbNull } })
    return { atendida: true }
  })
  app.post('/disponibilidade', { ...protegido, bodyLimit: 1024 }, async (req) => {
    const entrada = disponibilidade.safeParse(req.body)
    if (!entrada.success) throw new ErroDaAplicacao('Disponibilidade inválida.', 400)
    const { companyId, usuarioId } = contexto(req)
    const situacao = await situacaoOperador(companyId, usuarioId)
    if (entrada.data.disponivel && (!situacao.operador || !situacao.noTurno)) throw new ErroDaAplicacao('O operador precisa estar vinculado à logística e em turno.', 403)
    const emTrabalho = await clientePrisma.requisicaoWms.count({ where: { companyId, responsavelId: usuarioId, status: { in: ['atribuida', 'em_execucao', 'pausada'] } } })
    if (entrada.data.disponivel && emTrabalho) throw new ErroDaAplicacao('Conclua a tarefa atual antes de ficar disponível.', 409)
    await clientePrisma.disponibilidadeLogistica.upsert({ where: { companyId_usuarioId: { companyId, usuarioId } }, create: { companyId, usuarioId, disponivel: entrada.data.disponivel }, update: entrada.data })
    if (entrada.data.disponivel) await buscarConvocacao(companyId, usuarioId, false)
    return consultar(req)
  })
  app.post('/:id/bipar', { ...protegido, bodyLimit: 2048 }, async (req) => {
    const params = id.safeParse(req.params)
    const entrada = z.object({ valor: z.string().trim().min(1).max(128), requisicaoId: z.string().uuid().optional(), quantidade: z.string().regex(/^\d{1,9}(?:[.,]\d{1,4})?$/).optional(), operacaoId: z.string().uuid().optional(), digitado: z.boolean().optional() }).strict().safeParse(req.body)
    if (!params.success || !entrada.success) throw new ErroDaAplicacao('Confira a leitura.', 400)
    const { companyId, usuarioId } = contexto(req)
    const vendaId = params.data.id
    const missao = await clientePrisma.missaoVenda.findUnique({
      where: { companyId_vendaId: { companyId, vendaId } },
      include: { itens: { include: { posicao: { select: { endereco: { select: { codigoCompleto: true } } } } } } },
    })
    if (!missao || missao.separadorId !== usuarioId) throw new ErroDaAplicacao('Missão não encontrada.', 404)
    if (missao.status !== 'separando') throw new ErroDaAplicacao('A missão não está em separação.', 409)
    const item = entrada.data.requisicaoId
      ? missao.itens.find((i) => i.id === entrada.data.requisicaoId)
      : missao.itens.find((i) => i.separada.lt(i.quantidade))
    if (!item) throw new ErroDaAplicacao('Item da missão não encontrado.', 404)
    const identidade = { companyId, usuarioId, vendaId }
    const endereco = item.posicao?.endereco.codigoCompleto
    if (endereco && !item.enderecoLido) {
      await executarAcaoMissao(identidade, { acao: 'endereco', itemId: item.id, codigo: entrada.data.valor }, false)
      return { missao: await missaoAtual(companyId, usuarioId), leitura: { tipo: 'endereco' } }
    }
    const antes = Number(item.separada)
    await executarAcaoMissao(identidade, {
      acao: 'separar', itemId: item.id, codigo: entrada.data.valor,
      quantidade: new Prisma.Decimal((entrada.data.quantidade ?? '1').replace(',', '.')),
      operacaoId: entrada.data.operacaoId ?? randomUUID(),
    }, false)
    const depois = await clientePrisma.missaoVendaItem.findFirst({ where: { companyId, vendaId, id: item.id }, select: { separada: true } })
    return { missao: await missaoAtual(companyId, usuarioId), leitura: { tipo: 'produto', soma: Number(depois?.separada ?? 0) - antes, embalagem: false } }
  })
  app.post('/:id/:acao', { ...protegido, bodyLimit: 2048 }, async (req) => {
    const params = id.extend({ acao }).safeParse(req.params)
    if (!params.success) throw new ErroDaAplicacao('Missão não encontrada.', 404)
    const { companyId, usuarioId } = contexto(req)
    const { id: missaoId, acao: nome } = params.data
    const resumoAntes = nome === 'concluir' ? await missaoAtual(companyId, usuarioId) : null
    if (nome === 'aceitar' || nome === 'recusar') {
      await responderConvocacao(companyId, usuarioId, missaoId, nome === 'aceitar')
    } else {
      const identidade = { companyId, usuarioId, vendaId: missaoId }
      const corpo = z.object({ motivo: z.string().trim().min(3).max(300).optional(), volumes: z.union([z.number(), z.record(z.string(), z.number())]).optional(), areaExpedicao: z.string().trim().max(80).optional(), requisicaoId: z.string().uuid().optional() }).passthrough().safeParse(req.body ?? {})
      if (!corpo.success) throw new ErroDaAplicacao('Confira os dados da missão.', 400)
      if (nome === 'pausar' || nome === 'falta') {
        if (!corpo.data.motivo) throw new ErroDaAplicacao('Informe o motivo.', 400)
        if (nome === 'falta') {
          const itemId = corpo.data.requisicaoId
          if (!itemId) throw new ErroDaAplicacao('Selecione o item em falta.', 400)
          await executarAcaoMissao(identidade, { acao: 'falta', itemId, motivo: corpo.data.motivo }, false)
        } else await executarAcaoMissao(identidade, { acao: 'pausar', motivo: corpo.data.motivo }, false)
      } else if (nome === 'retomar') await executarAcaoMissao(identidade, { acao: 'retomar' }, false)
      else {
        const volumes = corpo.data.volumes
        const total = typeof volumes === 'number' ? volumes : volumes?.[missaoId]
        if (!Number.isInteger(total) || !total || total < 1 || total > 10000) throw new ErroDaAplicacao('Informe os volumes.', 400)
        await executarAcaoMissao(identidade, { acao: 'encaminhar', volumes: total, area: corpo.data.areaExpedicao || 'Área não informada' }, false)
      }
    }
    const atual = await consultar(req)
    return { missao: atual.missao, ...(nome === 'concluir' && resumoAntes ? { concluida: { ...resumoAntes, status: 'concluida', concluidaEm: new Date().toISOString(), conferencia: { status: 'pendente', conferenteNome: null, divergencias: [] } } } : {}) }
  })
}
