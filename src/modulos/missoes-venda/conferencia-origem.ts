import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'

type Contexto = { companyId: string; usuarioId: string }

export async function conferenciaParaTela({ companyId, usuarioId }: Contexto, vendaId: string) {
  const missao = await clientePrisma.missaoVenda.findUnique({
    where: { companyId_vendaId: { companyId, vendaId } },
    include: {
      venda: { select: { numero: true, clienteNome: true, status: true } },
      itens: { select: { produtoId: true, quantidade: true } },
      conferencias: { select: { produtoId: true, quantidade: true } },
      eventos: { where: { acao: { in: ['encaminhar', 'liberar', 'divergencia'] } }, orderBy: { createdAt: 'desc' }, take: 4, select: { acao: true, createdAt: true } },
    },
  })
  if (!missao || missao.venda.status !== 'paga' || !['conferencia', 'conferindo', 'divergencia', 'liberada'].includes(missao.status)) {
    throw new ErroDaAplicacao('Conferência não encontrada.', 404)
  }
  if (missao.separadorId === usuarioId || (missao.conferenteId && missao.conferenteId !== usuarioId)) {
    throw new ErroDaAplicacao('Outra pessoa deve conferir a separação.', 403)
  }
  const idsProdutos = [...new Set(missao.itens.map((i) => i.produtoId))]
  const idsUsuarios = [missao.separadorId, missao.conferenteId].filter((id): id is string => !!id)
  const [produtos, usuarios] = await Promise.all([
    clientePrisma.produto.findMany({ where: { companyId, id: { in: idsProdutos } }, select: { id: true, nomeVenda: true, sku: true, unidade: true } }),
    clientePrisma.user.findMany({ where: { id: { in: idsUsuarios }, companies: { some: { companyId } } }, select: { id: true, name: true } }),
  ])
  const produto = new Map(produtos.map((p) => [p.id, p]))
  const nome = new Map(usuarios.map((u) => [u.id, u.name]))
  const contado = new Map(missao.conferencias.map((i) => [i.produtoId, Number(i.quantidade)]))
  const separado = new Map<string, number>()
  for (const item of missao.itens) separado.set(item.produtoId, (separado.get(item.produtoId) ?? 0) + Number(item.quantidade))
  const finalizada = ['divergencia', 'liberada'].includes(missao.status)
  const itens = idsProdutos.map((id) => ({
    produtoId: id, produtoNome: produto.get(id)?.nomeVenda ?? 'Produto', produtoSku: produto.get(id)?.sku ?? null,
    unidade: produto.get(id)?.unidade ?? 'UN', contado: contado.get(id) ?? 0,
    separado: finalizada ? separado.get(id) ?? 0 : null,
  }))
  const divergencias = finalizada ? itens.filter((i) => i.contado !== i.separado).map((i) => ({
    produtoId: i.produtoId, produtoNome: i.produtoNome, separado: i.separado ?? 0, conferido: i.contado,
  })) : []
  const status = missao.status === 'conferencia' ? 'pendente'
    : missao.status === 'conferindo' ? 'em_andamento'
      : missao.status === 'divergencia' ? 'divergente' : 'aprovada'
  return {
    id: missao.vendaId, numero: missao.venda.numero,
    pedidos: [{ id: missao.vendaId, numero: missao.venda.numero, clienteNome: missao.venda.clienteNome, letra: 'A' }],
    separadorNome: nome.get(missao.separadorId) ?? null,
    concluidaEm: missao.eventos.find((e) => e.acao === 'encaminhar')?.createdAt.toISOString() ?? null,
    volumes: missao.volumes, areaExpedicao: missao.area, status,
    conferenteNome: missao.conferenteId ? nome.get(missao.conferenteId) ?? null : null,
    itens, divergencias, liberacao: null, conferidaPorQuemSeparou: null,
  }
}
