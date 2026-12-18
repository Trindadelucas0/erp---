import { createHash, randomBytes } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { expedirMissao, travarVendaMissao } from '../missoes-venda/missoes-venda.js'
import { gerarOsSeparacaoDaVenda } from '../vendas-caixa/gerar-os-separacao-venda.js'

const diaMs = 86_400_000
const diaCivil = (data: Date) => data.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const dataDoDia = (dia: string) => new Date(`${dia}T00:00:00Z`)
const hash = (chave: string) => createHash('sha256').update(chave).digest('hex')
const selectVenda = {
  id: true, numero: true, clienteNome: true, pagaEm: true,
  orcamento: { select: {
    prazoEntrega: true, logradouro: true, numeroEndereco: true, bairro: true, cidade: true, uf: true, cep: true,
    pedidoVenda: { select: { numero: true, total: true } },
  } },
  itens: { select: { produtoId: true, quantidade: true } },
  missao: { select: { status: true } },
  requisicoes: {
    where: { tipoOperacao: 'separacao' },
    select: { companyId: true, produtoId: true, quantidade: true, status: true, responsavelId: true },
  },
  expedicao: { select: {
    agendadaPara: true, hora: true, entregadorId: true, saiuEm: true, entregueEm: true, recebidoPor: true,
  } },
} satisfies Prisma.VendaCaixaSelect
type Venda = Prisma.VendaCaixaGetPayload<{select: typeof selectVenda}>
type Db = Prisma.TransactionClient
const chaveSchema = z.object({ chave: z.string().regex(/^[A-Za-z0-9_-]{32}$/) }).strict()
const erroIndisponivel = () => new ErroDaAplicacao('Código de retirada inválido, vencido ou indisponível.', 404)

function resumo(venda: Venda, companyId: string) {
  const modalidade = venda.orcamento?.prazoEntrega === 'entregar' ? 'entrega' : 'retirada'
  const requisicoes = venda.requisicoes.filter((r) => r.companyId === companyId && r.status === 'concluida')
  const separados = new Map<string, Prisma.Decimal>()
  for (const r of requisicoes) {
    if (!r.produtoId || !r.quantidade) continue
    separados.set(r.produtoId, (separados.get(r.produtoId) ?? r.quantidade.mul(0)).plus(r.quantidade))
  }
  const esperado = new Map<string, Prisma.Decimal>()
  for (const i of venda.itens) {
    esperado.set(i.produtoId, (esperado.get(i.produtoId) ?? i.quantidade.mul(0)).plus(i.quantidade))
  }
  const pronta = venda.missao ? ['liberada', 'expedida'].includes(venda.missao.status) :
    esperado.size > 0 && separados.size === esperado.size &&
    [...esperado].every(([id, qtd]) => separados.get(id)?.equals(qtd))
  return {
    id: venda.id, numero: venda.orcamento?.pedidoVenda?.numero ?? String(venda.numero),
    cliente: venda.clienteNome, modalidade, prazoEntrega: venda.orcamento?.prazoEntrega ?? '', pronta, pagoEm: venda.pagaEm,
    endereco: venda.orcamento?.logradouro ? [
      venda.orcamento.logradouro, venda.orcamento.numeroEndereco, venda.orcamento.bairro,
      venda.orcamento.cidade, venda.orcamento.uf, venda.orcamento.cep,
    ].filter(Boolean).join(' · ') : null,
    agendadaPara: venda.expedicao?.agendadaPara?.toISOString().slice(0, 10) ?? null,
    hora: venda.expedicao?.hora ?? null,
    saiuEm: venda.expedicao?.saiuEm ?? null,
    entregueEm: venda.expedicao?.entregueEm ?? null,
    entregadorId: venda.expedicao?.entregadorId ?? null,
  }
}

export async function listarExpedicao(companyId: string, pagina = 1) {
  const ontem = new Date(Date.now() - diaMs)
  const where: Prisma.VendaCaixaWhereInput = {
    companyId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId } } },
    OR: [{ expedicao: null }, { expedicao: { entregueEm: null } }, { expedicao: { entregueEm: { gte: ontem } } }],
  }
  const porPagina = 50
  const [vendas, total, entregadores] = await clientePrisma.$transaction([
    clientePrisma.vendaCaixa.findMany({
      where,
      select: selectVenda,
      orderBy: [{ expedicao: { agendadaPara: { sort: 'asc', nulls: 'last' } } }, { numero: 'asc' }],
      take: porPagina,
      skip: (pagina - 1) * porPagina,
    }),
    clientePrisma.vendaCaixa.count({ where }),
    clientePrisma.funcionario.findMany({
      where: { companyId, ativo: true, cargo: { companyId, ativo: true, funcoes: { has: 'entrega' } } },
      select: { id: true, pessoa: { select: { nome: true } }, acesso: { select: { userId: true } } },
      orderBy: { pessoa: { nome: 'asc' } },
    }),
  ], { isolationLevel: 'RepeatableRead' })
  const idsResponsaveis = [...new Set(vendas.flatMap((v) => v.requisicoes.map((r) => r.responsavelId).filter((id): id is string => !!id)))]
  const hoje = dataDoDia(diaCivil(new Date()))
  const [usuarios, batidas, tarefas] = await Promise.all([
    clientePrisma.user.findMany({ where: { id: { in: idsResponsaveis }, companies: { some: { companyId } } }, select: { id: true, name: true } }),
    clientePrisma.pontoMarcacao.groupBy({ by: ['funcionarioId'], where: { companyId, dia: hoje, funcionarioId: { in: entregadores.map((f) => f.id) } }, _count: { _all: true } }),
    clientePrisma.requisicaoWms.groupBy({ by: ['responsavelId'], where: { companyId, responsavelId: { in: entregadores.map((f) => f.acesso?.userId).filter((id): id is string => !!id) }, status: { in: ['atribuida', 'em_execucao', 'pausada'] } }, _count: { _all: true } }),
  ])
  const nomes = new Map(usuarios.map((u) => [u.id, u.name]))
  const batidasPorFuncionario = new Map(batidas.map((b) => [b.funcionarioId, b._count._all]))
  const tarefasPorUsuario = new Map(tarefas.map((t) => [t.responsavelId, t._count._all]))
  const colaboradores = entregadores.map((f) => { const noTurno = (batidasPorFuncionario.get(f.id) ?? 0) % 2 === 1
    const tarefasAbertas = f.acesso?.userId ? tarefasPorUsuario.get(f.acesso.userId) ?? 0 : 0
    return { id: f.id, nome: f.pessoa.nome, noTurno, tarefasAbertas, livre: noTurno && tarefasAbertas === 0 } })
  const lista = vendas.map((venda) => {
    const base = resumo(venda, companyId)
    const separacoes = venda.requisicoes.filter((r) => r.companyId === companyId)
    const modalidade = ['a_retirar', 'entregar', 'encomenda'].includes(venda.orcamento?.prazoEntrega ?? '')
      ? venda.orcamento!.prazoEntrega as 'a_retirar' | 'entregar' | 'encomenda' : 'no_ato'
    const etapa = base.entregueEm ? 'entregue' : base.saiuEm ? 'saiu_para_entrega' : base.pronta ? 'separado'
      : separacoes.some((r) => ['atribuida', 'em_execucao', 'pausada'].includes(r.status)) ? 'em_separacao' : 'aguardando_separacao'
    return { ...base, numero: String(base.numero), clienteNome: base.cliente,
      total: venda.orcamento?.pedidoVenda?.total ?? 0, modalidade, etapa,
      agendamento: base.agendadaPara ? { data: base.agendadaPara, hora: base.hora } : null,
      endereco: base.endereco ?? '', quantidadeItens: venda.itens.length,
      separacao: { total: separacoes.length, concluidas: separacoes.filter((r) => r.status === 'concluida').length,
        responsaveis: [...new Set(separacoes.map((r) => r.responsavelId).filter((id): id is string => !!id).map((id) => nomes.get(id) ?? 'Responsável'))],
        semResponsavel: separacoes.filter((r) => r.status !== 'concluida' && !r.responsavelId).length },
      entregador: colaboradores.find((f) => f.id === base.entregadorId)?.nome ?? null, aviso: null }
  })
  return { pedidos: vendas.map((venda) => resumo(venda, companyId)),
    entregas: lista.filter((p) => p.modalidade === 'entregar'), balcao: lista.filter((p) => p.modalidade !== 'entregar'),
    entregadores: colaboradores, total, porPagina }
}

export async function liberarSeparacaoVenda(companyId: string, vendaId: string, usuarioId: string) {
  return clientePrisma.$transaction(async (tx) => {
    await travarVendaMissao(tx, companyId, vendaId)
    const venda = await tx.vendaCaixa.findFirst({
      where: { companyId, id: vendaId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId } } } },
      select: { id: true, numero: true, expedicao: { select: { saiuEm: true } }, itens: { select: { produtoId: true, quantidade: true } } },
    })
    if (!venda) throw new ErroDaAplicacao('Venda paga não encontrada.', 404)
    if (venda.expedicao?.saiuEm) throw new ErroDaAplicacao('A venda já saiu do estoque.', 409)
    await gerarOsSeparacaoDaVenda({ companyId, vendaCaixaId: venda.id, numeroVenda: venda.numero, usuarioId,
      itens: venda.itens.map((i) => ({ produtoId: i.produtoId, quantidade: Number(i.quantidade) })), tx })
    const ordens = await tx.requisicaoWms.findMany({ where: { companyId, vendaCaixaId: venda.id, tipoOperacao: 'separacao' }, select: { numero: true } })
    return { separacoes: ordens.map((r) => r.numero) }
  }, { timeout: 15000 })
}

function documentosDaBusca(digitos: string) {
  if (digitos.length === 11) {
    return [digitos, `${digitos.slice(0, 3)}.${digitos.slice(3, 6)}.${digitos.slice(6, 9)}-${digitos.slice(9)}`]
  }
  if (digitos.length === 14) {
    return [digitos, `${digitos.slice(0, 2)}.${digitos.slice(2, 5)}.${digitos.slice(5, 8)}/${digitos.slice(8, 12)}-${digitos.slice(12)}`]
  }
  return []
}

export async function buscarRetiradasTotem(companyId: string, busca: string) {
  const documentos = documentosDaBusca(busca)
  const vendas = await clientePrisma.vendaCaixa.findMany({
    where: {
      companyId, status: 'paga',
      OR: [{ expedicao: null }, { expedicao: { saiuEm: null } }],
      orcamento: {
        companyId, prazoEntrega: { in: ['a_retirar', 'encomenda'] },
        pedidoVenda: { is: { companyId } },
        OR: [
          { pedidoVenda: { is: { companyId, numero: busca } } },
          ...(documentos.length ? [{ cnpj: { in: documentos } }] : []),
        ],
      },
    },
    select: selectVenda,
    orderBy: { pagaEm: 'desc' },
    take: 10,
  })
  return { pedidos: vendas.map((venda) => {
    const pedido = resumo(venda, companyId)
    return {
      id: pedido.id, numero: pedido.numero, cliente: pedido.cliente,
      quantidadeItens: venda.itens.length,
      etapa: pedido.pronta ? 'separado' : venda.missao ? 'em_separacao' : 'aguardando_separacao',
      podeRetirar: pedido.pronta && !pedido.saiuEm,
    }
  }) }
}

async function lerVenda(db: Db, companyId: string, vendaId: string) {
  const venda = await db.vendaCaixa.findFirst({
    where: { id: vendaId, companyId, status: 'paga', orcamento: { companyId, pedidoVenda: { is: { companyId } } } },
    select: selectVenda,
  })
  if (!venda) throw new ErroDaAplicacao('Venda paga e vinculada a pedido não encontrada.', 404)
  return resumo(venda, companyId)
}

async function registrar(tx: Db, companyId: string, vendaId: string, usuarioId: string, acao: string, dados: Prisma.ExpedicaoVendaUncheckedUpdateInput) {
  await tx.expedicaoVenda.upsert({
    where: { companyId_vendaId: { companyId, vendaId } },
    create: { ...dados, companyId, vendaId } as Prisma.ExpedicaoVendaUncheckedCreateInput,
    update: dados,
  })
  await tx.expedicaoVendaEvento.create({ data: { companyId, vendaId, usuarioId, acao } })
}

const agendamento = z.object({
  dia: z.string().regex(/^20\d{2}-\d{2}-\d{2}$/),
  hora: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).nullable(),
}).strict()
const saida = z.object({ entregadorId: z.string().uuid() }).strict()
const recebido = z.object({ recebidoPor: z.string().trim().max(150).default('') }).strict()
type Acao = 'agendar' | 'sair' | 'entregar' | 'codigo-retirada' | 'retirar-balcao' | 'retirar-totem'

export async function executarExpedicao(companyId: string, vendaId: string, usuarioId: string, acao: Acao, corpo: unknown) {
  return clientePrisma.$transaction(async (tx) => {
    await travarVendaMissao(tx, companyId, vendaId)
    const p = await lerVenda(tx, companyId, vendaId)
    const agora = new Date()
    if (acao === 'agendar') {
      const entrada = agendamento.safeParse(corpo)
      if (!entrada.success) throw new ErroDaAplicacao('Informe data e hora válidas.', 400)
      const { dia, hora } = entrada.data
      const data = dataDoDia(dia)
      const hoje = dataDoDia(diaCivil(agora))
      if (!Number.isFinite(data.getTime()) || data.toISOString().slice(0, 10) !== dia ||
          data < hoje || data.getTime() - hoje.getTime() > 30 * diaMs) {
        throw new ErroDaAplicacao('Agende a entrega entre hoje e os próximos 30 dias.', 400)
      }
      if (p.modalidade !== 'entrega' || p.saiuEm) throw new ErroDaAplicacao('Esta venda não pode ser agendada.', 409)
      await registrar(tx, companyId, vendaId, usuarioId, acao, { agendadaPara: data, hora })
      return { mensagem: 'Entrega agendada.' }
    }
    if (acao === 'entregar' && p.modalidade === 'entrega' && p.saiuEm) {
      if (p.entregueEm) return { mensagem: 'Entrega já confirmada.' }
      const entrada = recebido.safeParse(corpo)
      if (!entrada.success) throw new ErroDaAplicacao('Confira o nome de quem recebeu.', 400)
      await registrar(tx, companyId, vendaId, usuarioId, acao, {
        entregueEm: agora, entreguePorId: usuarioId, recebidoPor: entrada.data.recebidoPor || null,
      })
      return { mensagem: 'Entrega confirmada.' }
    }
    if (p.saiuEm || !p.pronta) throw new ErroDaAplicacao('A venda deve estar separada e aguardando saída.', 409)
    if (acao === 'sair' && p.modalidade === 'entrega') {
      const entrada = saida.safeParse(corpo)
      if (!entrada.success) throw new ErroDaAplicacao('Selecione o entregador.', 400)
      if (!p.endereco || (p.agendadaPara && p.agendadaPara > diaCivil(agora))) {
        throw new ErroDaAplicacao('Confira o endereço e a data da entrega antes da saída.', 409)
      }
      const entregador = await tx.funcionario.findFirst({
        where: { id: entrada.data.entregadorId, companyId, ativo: true, cargo: { companyId, ativo: true, funcoes: { has: 'entrega' } } },
        select: { id: true },
      })
      if (!entregador) throw new ErroDaAplicacao('Entregador ativo não encontrado.', 404)
      await expedirMissao(tx, { companyId, vendaId, usuarioId })
      await registrar(tx, companyId, vendaId, usuarioId, acao, { saiuEm: agora, saiuPorId: usuarioId, entregadorId: entregador.id })
      return { mensagem: 'Saída confirmada.' }
    }
    if (p.modalidade === 'retirada' && acao === 'codigo-retirada') {
      const chave = randomBytes(24).toString('base64url')
      await registrar(tx, companyId, vendaId, usuarioId, acao, {
        retiradaHash: hash(chave), retiradaExpiraEm: new Date(agora.getTime() + diaMs),
      })
      return { mensagem: 'Código válido por 24 horas. Envie ao cliente.', chave }
    }
    if (p.modalidade === 'retirada' && (acao === 'retirar-balcao' || acao === 'retirar-totem')) {
      if (acao === 'retirar-totem' && !['a_retirar', 'encomenda'].includes(p.prazoEntrega)) {
        throw new ErroDaAplicacao('Pedido indisponível para retirada no totem.', 409)
      }
      await expedirMissao(tx, { companyId, vendaId, usuarioId })
      await registrar(tx, companyId, vendaId, usuarioId, acao, {
        saiuEm: agora, entregueEm: agora, saiuPorId: usuarioId, entreguePorId: usuarioId,
        retiradaHash: null, retiradaExpiraEm: null,
      })
      return { mensagem: 'Retirada confirmada.' }
    }
    throw new ErroDaAplicacao('Esta ação não é permitida para a venda.', 409)
  }, { timeout: 15000 })
}

export async function usarCodigoRetirada(companyId: string, usuarioId: string, corpo: unknown, confirmar: boolean) {
  const dados = chaveSchema.safeParse(corpo)
  if (!dados.success) throw erroIndisponivel()
  const retiradaHash = hash(dados.data.chave)
  return clientePrisma.$transaction(async (tx) => {
    const procurar = () => tx.expedicaoVenda.findFirst({
      where: { companyId, retiradaHash, retiradaExpiraEm: { gt: new Date() }, saiuEm: null },
      select: { vendaId: true },
    })
    const operacao = await procurar()
    if (!operacao) throw erroIndisponivel()
    if (confirmar) {
      await travarVendaMissao(tx, companyId, operacao.vendaId)
      if (!(await procurar())) throw erroIndisponivel()
    }
    const p = await lerVenda(tx, companyId, operacao.vendaId)
    if (p.modalidade !== 'retirada' || !p.pronta || p.saiuEm) throw erroIndisponivel()
    if (!confirmar) return { numero: p.numero, mensagem: 'Pedido separado para retirada.' }
    const agora = new Date()
    await expedirMissao(tx, { companyId, vendaId: p.id, usuarioId })
    await registrar(tx, companyId, p.id, usuarioId, 'retirar-totem', {
      saiuEm: agora, entregueEm: agora, saiuPorId: usuarioId, entreguePorId: usuarioId,
      retiradaHash: null, retiradaExpiraEm: null,
    })
    return { numero: p.numero, mensagem: 'Retirada confirmada.' }
  }, { timeout: 15000 })
}
