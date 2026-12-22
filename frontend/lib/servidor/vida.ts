/**
 * Vida do cliente e Vida do fornecedor na API local (só leitura).
 *
 *   GET /vida-cliente?busca=        → clientes com o total comprado
 *   GET /vida-cliente/:id           → tudo do cliente: pedidos, itens, orçamentos, financeiro, notas, devoluções
 *   GET /vida-fornecedor?busca=     → fornecedores com o total fornecido
 *   GET /vida-fornecedor/:id        → tudo do fornecedor: pedidos de compra, entradas, itens, financeiro
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import { ROTULO_ETAPA, ROTULO_MODALIDADE, etapaDoPedido, modalidadeDoPedido } from '@/lib/logistica'
import { rotuloStatusUi } from '@/lib/status-pedido-compra'
import { soDigitos, type ColunaDaVida, type IndicadorDaVida, type LinhaDaVida, type PessoaNaBusca, type SecaoDaVida, type VidaDaPessoa } from '@/lib/vida'
import { buscarClientes, type MotivoBusca } from '@/lib/busca-cliente'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroVida extends Error {
  constructor(
    mensagem: string,
    public status = 400
  ) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const num = (v: unknown) => Number(v) || 0
const dinheiro = (v: number) => Math.round(v * 100) / 100
const dia = (v: unknown) => diaBrasilia(v) || null
const itensDe = (r: Registro) => (Array.isArray(r.itens) ? (r.itens as Record<string, unknown>[]) : [])
const maisRecente = (datas: (string | null)[]) => datas.filter((d): d is string => !!d).sort().at(-1) ?? null
const porDataDesc = (a: string | null, b: string | null) => String(b ?? '').localeCompare(String(a ?? ''))
const humano = (status: unknown) => {
  const t = String(status ?? '').replace(/_/g, ' ').trim()
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : 'Sem situação'
}
const hoje = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const col = (chave: string, rotulo: string, tipo: ColunaDaVida['tipo'] = 'texto'): ColunaDaVida => ({ chave, rotulo, tipo })
const documentoDe = (p: Registro) => (p.cnpj as string) || (p.cpf as string) || (p.documento as string) || null

function pessoaParaTela(p: Registro) {
  const cidade = [p.cidade, p.estado].filter(Boolean).join(' / ')
  return {
    id: String(p.id),
    nome: String(p.nome ?? p.razaoSocial ?? ''),
    documento: documentoDe(p),
    dados: [
      p.nomeFantasia ? `Nome fantasia: ${p.nomeFantasia}` : '',
      cidade ? `Cidade: ${cidade}` : '',
      p.telefone || p.celular || p.celularWhatsapp ? `Telefone: ${p.telefone || p.celular || p.celularWhatsapp}` : '',
      p.email ? `E-mail: ${p.email}` : '',
      dia(p.createdAt) ? `Cadastrado em ${String(dia(p.createdAt)).split('-').reverse().join('/')}` : '',
    ].filter(Boolean),
    ativo: p.ativo !== false,
  }
}

// ─── Financeiro (igual para os dois lados) ───────────────────────────────────

const CONTA_FECHADA = ['pago', 'recebido', 'cancelado']
/** Vencida: tem data de vencimento e ela já passou (conta sem vencimento não vence). */
const venceu = (c: Registro, d: string) => !!dia(c.vencimento) && String(dia(c.vencimento)) < d
/** Quanto já foi pago; conta quitada sem o valor registrado conta pelo total. */
const pagoDe = (c: Registro) => {
  if (c.status === 'cancelado') return 0
  if (c.valorPagoPrincipal !== undefined && c.valorPagoPrincipal !== null) return num(c.valorPagoPrincipal)
  return ['pago', 'recebido'].includes(String(c.status)) ? num(c.valorTotal) : 0
}

function resumoDasContas(contas: Registro[]) {
  const vivas = contas.filter((c) => c.status !== 'cancelado')
  const abertas = vivas.filter((c) => !CONTA_FECHADA.includes(String(c.status)) && num(c.saldoDevedor) > 0)
  const d = hoje()
  return {
    total: dinheiro(vivas.reduce((s, c) => s + num(c.valorTotal), 0)),
    emAberto: dinheiro(abertas.reduce((s, c) => s + num(c.saldoDevedor), 0)),
    vencido: dinheiro(abertas.filter((c) => venceu(c, d)).reduce((s, c) => s + num(c.saldoDevedor), 0)),
    pago: dinheiro(vivas.reduce((s, c) => s + pagoDe(c), 0)),
  }
}

function situacaoDaConta(c: Registro, fechada: string): string {
  if (c.status === 'cancelado') return 'Cancelada'
  if (CONTA_FECHADA.includes(String(c.status)) || num(c.saldoDevedor) <= 0) return fechada
  if (venceu(c, hoje())) return 'Vencida'
  return pagoDe(c) > 0 ? 'Parcial' : 'Em aberto'
}

function linhasDeContas(contas: Registro[], fechada: string): LinhaDaVida[] {
  return [...contas]
    .sort((a, b) => porDataDesc(dia(a.vencimento), dia(b.vencimento)))
    .map((c) => ({
      id: String(c.id),
      valores: {
        documento: String(c.numeroDocumento ?? c.codigoExibicao ?? c.codigo ?? ''),
        emissao: dia(c.dataEmissao),
        vencimento: dia(c.vencimento),
        valor: num(c.valorTotal),
        pago: pagoDe(c),
        saldo: c.status === 'cancelado' ? 0 : num(c.saldoDevedor),
        situacao: situacaoDaConta(c, fechada),
      },
    }))
}

const colunasDeContas = (pago: string): ColunaDaVida[] => [
  col('documento', 'Documento'),
  col('emissao', 'Emissão', 'data'),
  col('vencimento', 'Vencimento', 'data'),
  col('valor', 'Valor', 'moeda'),
  col('pago', pago, 'moeda'),
  col('saldo', 'Saldo', 'moeda'),
  col('situacao', 'Situação'),
]

// ─── Cliente ─────────────────────────────────────────────────────────────────

const nomeIgual = (a: unknown, b: unknown) => !!String(a ?? '').trim() && String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase()
/** Pedido do cliente: pelo cadastro, pelo CNPJ/CPF ou, em pedido antigo sem nenhum dos dois, pelo nome igual. */
const ehDoCliente = (cliente: Registro, doc: string) => (p: Registro) =>
  p.clienteId === cliente.id || (!!doc && soDigitos(p.clienteDocumento) === doc) || (!p.clienteId && !soDigitos(p.clienteDocumento) && nomeIgual(p.clienteNome, cliente.nome))
/** Pedido que conta como compra: todos, menos os cancelados (mesma regra do Relatório de vendas). */
const contaComoCompra = (p: Registro) => etapaDoPedido(p) !== 'cancelado'

function pedidosDoCliente(banco: Banco, cliente: Registro): Registro[] {
  return colecao(banco, 'pedidosVenda').filter(ehDoCliente(cliente, soDigitos(documentoDe(cliente))))
}

/**
 * Sem nada digitado: todos os clientes, do maior total comprado para o menor.
 * Com busca: a mesma regra do orçamento (lib/busca-cliente) — código exato, trechos da razão
 * social ou do nome fantasia em qualquer ordem e CNPJ/CPF —, na ordem de relevância.
 */
export function listarClientes(banco: Banco, busca: string): PessoaNaBusca[] {
  const linha = (c: Registro, motivo?: MotivoBusca): PessoaNaBusca => {
    const compras = pedidosDoCliente(banco, c).filter(contaComoCompra)
    return {
      id: String(c.id),
      nome: String(c.nome ?? ''),
      documento: documentoDe(c),
      cidade: [c.cidade, c.estado].filter(Boolean).join(' / ') || null,
      total: dinheiro(compras.reduce((s, p) => s + num(p.total), 0)),
      movimentos: compras.length,
      ultimaData: maisRecente(compras.map((p) => dia(p.data))),
      codigo: Number(c.codigo) || null,
      nomeFantasia: String(c.nomeFantasia ?? '').trim() || null,
      ...(motivo ? { motivo } : {}),
    }
  }
  const clientes = colecao(banco, 'clientes')
  if (!busca.trim()) return clientes.map((c) => linha(c)).sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome))
  const buscaveis = clientes.map((registro) => ({
    id: String(registro.id),
    codigo: Number(registro.codigo) || null,
    nome: String(registro.nome ?? ''),
    nomeFantasia: String(registro.nomeFantasia ?? ''),
    // Cadastro antigo guarda o CNPJ/CPF em `documento`.
    cnpj: String(registro.cnpj ?? '') || null,
    cpf: String(registro.cpf ?? registro.documento ?? '') || null,
    registro,
  }))
  return buscarClientes(buscaveis, busca).map(({ cliente, motivo }) => linha(cliente.registro, motivo))
}

export function vidaDoCliente(banco: Banco, id: string): VidaDaPessoa {
  const cliente = colecao(banco, 'clientes').find((c) => c.id === id)
  if (!cliente) throw new ErroVida('Cliente não encontrado.', 404)
  const doc = soDigitos(documentoDe(cliente))
  const pedidos = pedidosDoCliente(banco, cliente).sort((a, b) => porDataDesc(dia(a.data), dia(b.data)))
  const idsDosPedidos = new Set(pedidos.map((p) => String(p.id)))
  const compras = pedidos.filter(contaComoCompra)
  const totalComprado = dinheiro(compras.reduce((s, p) => s + num(p.total), 0))

  const colunasItens = [col('codigo', 'Código'), col('descricao', 'Produto'), col('quantidade', 'Qtd.', 'numero'), col('unitario', 'Preço unit.', 'moeda'), col('total', 'Total', 'moeda')]
  const linhasPedidos: LinhaDaVida[] = pedidos.map((p) => ({
    id: String(p.id),
    valores: {
      numero: `nº ${p.numero}`,
      data: dia(p.data),
      situacao: ROTULO_ETAPA[etapaDoPedido(p)],
      entrega: ROTULO_MODALIDADE[modalidadeDoPedido(p.prazoEntrega)],
      pagamento: String(p.condicaoPagamentoNome ?? p.condicaoPagamento ?? ''),
      itens: itensDe(p).length,
      total: num(p.total),
    },
    itens: {
      colunas: colunasItens,
      linhas: itensDe(p).map((i, n) => ({
        id: String(i.id ?? n),
        valores: { codigo: String(i.codigo ?? ''), descricao: String(i.descricao ?? ''), quantidade: num(i.quantidade), unitario: num(i.precoUnitario), total: num(i.total) },
      })),
    },
  }))

  // Itens comprados, agrupados por produto (sem os pedidos cancelados).
  const porProduto = new Map<string, { codigo: string; descricao: string; marca: string; quantidade: number; total: number; pedidos: Set<string>; ultima: string | null }>()
  for (const p of compras) {
    for (const i of itensDe(p)) {
      const chave = String(i.produtoId ?? i.codigo ?? i.descricao ?? '')
      const g = porProduto.get(chave) ?? { codigo: String(i.codigo ?? ''), descricao: String(i.descricao ?? ''), marca: String(i.marca ?? ''), quantidade: 0, total: 0, pedidos: new Set<string>(), ultima: null }
      g.quantidade += num(i.quantidade)
      g.total += num(i.total)
      g.pedidos.add(String(p.id))
      g.ultima = maisRecente([g.ultima, dia(p.data)])
      porProduto.set(chave, g)
    }
  }
  const linhasProdutos: LinhaDaVida[] = [...porProduto.entries()]
    .sort((a, b) => b[1].total - a[1].total)
    .map(([chave, g]) => ({
      id: chave,
      valores: { codigo: g.codigo, descricao: g.descricao, marca: g.marca, quantidade: Math.round(g.quantidade * 1000) / 1000, pedidos: g.pedidos.size, total: dinheiro(g.total), medio: g.quantidade ? dinheiro(g.total / g.quantidade) : 0, ultima: g.ultima },
    }))

  const orcamentos = colecao(banco, 'orcamentos')
    .filter((o) => o.clienteId === cliente.id || (!!doc && (soDigitos(o.cnpj) === doc || soDigitos(o.clienteCodigo) === doc)))
    .sort((a, b) => porDataDesc(dia(a.data), dia(b.data)))

  // Venda no cartão gera a conta em nome da adquirente: entra pela origem (o pedido).
  const contas = colecao(banco, 'contasAReceber').filter((c) => c.pessoaId === cliente.id || (c.origem === 'pedido_venda' && idsDosPedidos.has(String(c.origemId))))
  const fin = resumoDasContas(contas)
  const creditos = colecao(banco, 'contasAPagar').filter((c) => c.creditoCliente && ((c.pessoa as { id?: string } | undefined)?.id === cliente.id || c.pessoaId === cliente.id))
  const creditoAberto = dinheiro(creditos.filter((c) => c.status === 'aberto' || c.status === 'parcial').reduce((s, c) => s + num(c.saldoDevedor), 0))

  const notas = colecao(banco, 'notasFiscais')
    .filter((n) => idsDosPedidos.has(String(n.pedidoId)) || (!!doc && soDigitos((n.destinatario as { documento?: string } | undefined)?.documento) === doc))
    .sort((a, b) => porDataDesc(dia(a.dataEmissao), dia(b.dataEmissao)))
  const devolucoes = colecao(banco, 'devolucoesVenda')
    .filter((d) => d.clienteId === cliente.id || idsDosPedidos.has(String(d.pedidoId)))
    .sort((a, b) => porDataDesc(dia(a.data ?? a.createdAt), dia(b.data ?? b.createdAt)))
  // Só conta o que a logística já recebeu (como no Relatório de vendas): pedida ou cancelada não soma.
  const totalDevolvido = dinheiro(devolucoes.filter((d) => !['cancelada', 'solicitada'].includes(String(d.status))).reduce((s, d) => s + num(d.total), 0))

  const indicadores: IndicadorDaVida[] = [
    { rotulo: 'Total comprado', valor: totalComprado, tipo: 'moeda', detalhe: `${compras.length} pedido${compras.length === 1 ? '' : 's'}, sem os cancelados` },
    { rotulo: 'Ticket médio', valor: compras.length ? dinheiro(totalComprado / compras.length) : 0, tipo: 'moeda' },
    { rotulo: 'Última compra', valor: maisRecente(compras.map((p) => dia(p.data))), tipo: 'data' },
    { rotulo: 'Em aberto', valor: fin.emAberto, tipo: 'moeda', detalhe: 'a receber', tom: fin.emAberto > 0 ? 'alerta' : undefined },
    { rotulo: 'Vencido', valor: fin.vencido, tipo: 'moeda', tom: fin.vencido > 0 ? 'ruim' : 'bom' },
    { rotulo: 'Devolvido', valor: totalDevolvido, tipo: 'moeda', detalhe: creditoAberto > 0 ? `crédito do cliente em aberto: R$ ${creditoAberto.toFixed(2).replace('.', ',')}` : undefined },
  ]

  const secoes: SecaoDaVida[] = [
    {
      id: 'pedidos',
      rotulo: 'Pedidos',
      vazio: 'Este cliente ainda não tem pedido de venda.',
      colunas: [col('numero', 'Pedido'), col('data', 'Data', 'data'), col('situacao', 'Situação'), col('entrega', 'Entrega'), col('pagamento', 'Pagamento'), col('itens', 'Itens', 'numero'), col('total', 'Total', 'moeda')],
      linhas: linhasPedidos,
    },
    {
      id: 'produtos',
      rotulo: 'Itens comprados',
      vazio: 'Nenhum item comprado ainda (pedidos cancelados não entram).',
      colunas: [col('codigo', 'Código'), col('descricao', 'Produto'), col('marca', 'Marca'), col('quantidade', 'Qtd. total', 'numero'), col('pedidos', 'Pedidos', 'numero'), col('medio', 'Preço médio', 'moeda'), col('total', 'Total', 'moeda'), col('ultima', 'Última compra', 'data')],
      linhas: linhasProdutos,
    },
    {
      id: 'financeiro',
      rotulo: 'Financeiro',
      vazio: 'Nenhuma conta a receber deste cliente.',
      colunas: colunasDeContas('Recebido'),
      linhas: linhasDeContas(contas, 'Recebida'),
    },
    {
      id: 'orcamentos',
      rotulo: 'Orçamentos',
      vazio: 'Nenhum orçamento para este cliente.',
      colunas: [col('numero', 'Orçamento'), col('data', 'Data', 'data'), col('validade', 'Validade', 'data'), col('situacao', 'Situação'), col('itens', 'Itens', 'numero'), col('total', 'Total', 'moeda')],
      linhas: orcamentos.map((o) => ({
        id: String(o.id),
        valores: { numero: `nº ${o.numero}`, data: dia(o.data), validade: dia(o.validade), situacao: humano(o.status), itens: itensDe(o).length, total: num(o.total) },
      })),
    },
    {
      id: 'notas',
      rotulo: 'Notas fiscais',
      vazio: 'Nenhuma nota fiscal emitida para este cliente.',
      colunas: [col('numero', 'Nota'), col('data', 'Emissão', 'data'), col('tipo', 'Tipo'), col('natureza', 'Natureza'), col('pedido', 'Pedido'), col('situacao', 'Situação'), col('valor', 'Valor', 'moeda')],
      linhas: notas.map((n) => ({
        id: String(n.id),
        valores: {
          numero: `nº ${n.numero}`,
          data: dia(n.dataEmissao),
          tipo: n.tipo === 'entrada' ? 'Entrada (devolução)' : 'Saída (venda)',
          natureza: String(n.naturezaRotulo ?? n.natureza ?? ''),
          pedido: n.pedidoNumero ? `nº ${n.pedidoNumero}` : '',
          situacao: humano(n.status),
          valor: num((n.totais as { valorNota?: number } | undefined)?.valorNota),
        },
      })),
    },
    {
      id: 'devolucoes',
      rotulo: 'Devoluções',
      vazio: 'Nenhuma devolução deste cliente.',
      colunas: [col('numero', 'Devolução'), col('data', 'Data', 'data'), col('pedido', 'Pedido'), col('motivo', 'Motivo'), col('situacao', 'Situação'), col('total', 'Total', 'moeda')],
      linhas: devolucoes.map((d) => ({
        id: String(d.id),
        valores: { numero: `nº ${d.numero}`, data: dia(d.data ?? d.createdAt), pedido: `nº ${d.pedidoNumero ?? ''}`, motivo: String(d.motivo ?? ''), situacao: humano(d.status), total: num(d.total) },
      })),
    },
  ]
  return { pessoa: pessoaParaTela(cliente), indicadores, secoes }
}

// ─── Fornecedor ──────────────────────────────────────────────────────────────

const PEDIDO_COMPRA_FORA = ['rascunho', 'cancelado']
const totalDoPedidoCompra = (p: Registro) => num(p.totalLiquido ?? p.totalPedido)

function pedidosDoFornecedor(banco: Banco, f: Registro): Registro[] {
  return colecao(banco, 'pedidosCompra').filter((p) => p.fornecedorPessoaId === f.id)
}

function entradasDoFornecedor(banco: Banco, f: Registro): Registro[] {
  const doc = soDigitos(documentoDe(f))
  return colecao(banco, 'recebimentosCompra').filter((r) => r.fornecedorId === f.id || (!!doc && soDigitos(r.fornecedorCnpj) === doc))
}

export function listarFornecedores(banco: Banco, busca: string): PessoaNaBusca[] {
  const termo = busca.trim().toLowerCase()
  const d = soDigitos(busca)
  return colecao(banco, 'fornecedores')
    .filter((f) => !termo || String(f.nome ?? '').toLowerCase().includes(termo) || String(f.nomeFantasia ?? '').toLowerCase().includes(termo) || (!!d && soDigitos(documentoDe(f)).includes(d)))
    .map((f) => {
      const pedidos = pedidosDoFornecedor(banco, f).filter((p) => !PEDIDO_COMPRA_FORA.includes(String(p.status)))
      const entradas = entradasDoFornecedor(banco, f)
      return {
        id: String(f.id),
        nome: String(f.nome ?? ''),
        documento: documentoDe(f),
        cidade: [f.cidade, f.estado].filter(Boolean).join(' / ') || null,
        total: dinheiro(pedidos.reduce((s, p) => s + totalDoPedidoCompra(p), 0)),
        movimentos: pedidos.length + entradas.length,
        ultimaData: maisRecente([...pedidos.map((p) => dia(p.createdAt)), ...entradas.map((r) => dia(r.emitidaEm) ?? dia(r.createdAt))]),
      }
    })
    .sort((a, b) => b.total - a.total || a.nome.localeCompare(b.nome))
}

export function vidaDoFornecedor(banco: Banco, id: string): VidaDaPessoa {
  const f = colecao(banco, 'fornecedores').find((x) => x.id === id)
  if (!f) throw new ErroVida('Fornecedor não encontrado.', 404)
  const pedidos = pedidosDoFornecedor(banco, f).sort((a, b) => porDataDesc(dia(a.createdAt), dia(b.createdAt)))
  const validos = pedidos.filter((p) => !PEDIDO_COMPRA_FORA.includes(String(p.status)))
  const totalComprado = dinheiro(validos.reduce((s, p) => s + totalDoPedidoCompra(p), 0))
  const entradas = entradasDoFornecedor(banco, f).sort((a, b) => porDataDesc(dia(a.emitidaEm) ?? dia(a.createdAt), dia(b.emitidaEm) ?? dia(b.createdAt)))
  const totalEntradas = dinheiro(entradas.filter((r) => r.status !== 'cancelado').reduce((s, r) => s + num(r.valorTotal), 0))

  const colunasItensPedido = [col('codigo', 'Código'), col('descricao', 'Produto'), col('quantidade', 'Qtd.', 'numero'), col('unitario', 'Preço unit.', 'moeda'), col('total', 'Total', 'moeda')]
  const colunasItensEntrada = [col('codigo', 'Código do fornecedor'), col('descricao', 'Descrição na nota'), col('quantidade', 'Qtd.', 'numero'), col('unitario', 'Valor unit.', 'moeda'), col('total', 'Total', 'moeda')]

  // Itens fornecidos, agrupados por produto, a partir dos pedidos de compra que valem.
  const porProduto = new Map<string, { codigo: string; descricao: string; marca: string; quantidade: number; total: number; pedidos: Set<string>; ultima: string | null; ultimoPreco: number }>()
  for (const p of [...validos].reverse()) {
    for (const i of itensDe(p)) {
      const chave = String(i.produtoId ?? i.produtoSku ?? i.produtoNome ?? '')
      const g = porProduto.get(chave) ?? { codigo: String(i.produtoSku ?? ''), descricao: String(i.produtoNome ?? ''), marca: String(i.produtoMarca ?? ''), quantidade: 0, total: 0, pedidos: new Set<string>(), ultima: null, ultimoPreco: 0 }
      g.quantidade += num(i.quantidade)
      g.total += num(i.totalLiquido ?? i.total)
      g.pedidos.add(String(p.id))
      g.ultima = maisRecente([g.ultima, dia(p.createdAt)])
      g.ultimoPreco = num(i.precoUnitario)
      porProduto.set(chave, g)
    }
  }

  const contas = colecao(banco, 'contasAPagar').filter((c) => !c.creditoCliente && (c.pessoaId === f.id || (c.pessoa as { id?: string } | undefined)?.id === f.id))
  const fin = resumoDasContas(contas)

  const indicadores: IndicadorDaVida[] = [
    { rotulo: 'Total em pedidos', valor: totalComprado, tipo: 'moeda', detalhe: `${validos.length} pedido${validos.length === 1 ? '' : 's'} de compra` },
    { rotulo: 'Notas de entrada', valor: totalEntradas, tipo: 'moeda', detalhe: `${entradas.length} entrada${entradas.length === 1 ? '' : 's'}` },
    { rotulo: 'Último movimento', valor: maisRecente([...validos.map((p) => dia(p.createdAt)), ...entradas.map((r) => dia(r.emitidaEm) ?? dia(r.createdAt))]), tipo: 'data' },
    { rotulo: 'A pagar', valor: fin.emAberto, tipo: 'moeda', detalhe: 'em aberto', tom: fin.emAberto > 0 ? 'alerta' : undefined },
    { rotulo: 'Vencido', valor: fin.vencido, tipo: 'moeda', tom: fin.vencido > 0 ? 'ruim' : 'bom' },
    { rotulo: 'Já pago', valor: fin.pago, tipo: 'moeda' },
  ]

  const secoes: SecaoDaVida[] = [
    {
      id: 'pedidos',
      rotulo: 'Pedidos de compra',
      vazio: 'Nenhum pedido de compra para este fornecedor.',
      colunas: [col('numero', 'Pedido'), col('data', 'Data', 'data'), col('situacao', 'Situação'), col('pagamento', 'Pagamento'), col('itens', 'Itens', 'numero'), col('total', 'Total', 'moeda')],
      linhas: pedidos.map((p) => ({
        id: String(p.id),
        valores: { numero: `nº ${p.numero}`, data: dia(p.createdAt), situacao: rotuloStatusUi(String(p.status ?? '')), pagamento: String(p.condicaoPagamento ?? ''), itens: itensDe(p).length, total: totalDoPedidoCompra(p) },
        itens: {
          colunas: colunasItensPedido,
          linhas: itensDe(p).map((i, n) => ({
            id: String(i.id ?? n),
            valores: { codigo: String(i.produtoSku ?? ''), descricao: String(i.produtoNome ?? ''), quantidade: num(i.quantidade), unitario: num(i.precoUnitario), total: num(i.totalLiquido ?? i.total) },
          })),
        },
      })),
    },
    {
      id: 'entradas',
      rotulo: 'Entradas (notas)',
      vazio: 'Nenhuma nota de entrada deste fornecedor.',
      colunas: [col('nota', 'Nota'), col('emissao', 'Emissão', 'data'), col('entrada', 'Lançada em', 'data'), col('situacao', 'Situação'), col('itens', 'Itens', 'numero'), col('valor', 'Valor', 'moeda')],
      linhas: entradas.map((r) => ({
        id: String(r.id),
        valores: { nota: `NF ${r.numeroNota ?? ''}`, emissao: dia(r.emitidaEm), entrada: dia(r.createdAt), situacao: humano(r.status), itens: itensDe(r).length, valor: num(r.valorTotal) },
        itens: {
          colunas: colunasItensEntrada,
          linhas: itensDe(r).map((i, n) => ({
            id: String(i.id ?? n),
            valores: { codigo: String(i.codigoFornecedor ?? ''), descricao: String(i.descricao ?? ''), quantidade: num(i.quantidade), unitario: num(i.valorUnitario), total: num(i.valorTotal) },
          })),
        },
      })),
    },
    {
      id: 'produtos',
      rotulo: 'Itens fornecidos',
      vazio: 'Nenhum item em pedido de compra deste fornecedor.',
      colunas: [col('codigo', 'Código'), col('descricao', 'Produto'), col('marca', 'Marca'), col('quantidade', 'Qtd. total', 'numero'), col('pedidos', 'Pedidos', 'numero'), col('ultimoPreco', 'Último preço', 'moeda'), col('total', 'Total', 'moeda'), col('ultima', 'Última compra', 'data')],
      linhas: [...porProduto.entries()]
        .sort((a, b) => b[1].total - a[1].total)
        .map(([chave, g]) => ({
          id: chave,
          valores: { codigo: g.codigo, descricao: g.descricao, marca: g.marca, quantidade: Math.round(g.quantidade * 1000) / 1000, pedidos: g.pedidos.size, ultimoPreco: g.ultimoPreco, total: dinheiro(g.total), ultima: g.ultima },
        })),
    },
    {
      id: 'financeiro',
      rotulo: 'Financeiro',
      vazio: 'Nenhuma conta a pagar para este fornecedor.',
      colunas: colunasDeContas('Pago'),
      linhas: linhasDeContas(contas, 'Paga'),
    },
  ]
  return { pessoa: pessoaParaTela(f), indicadores, secoes }
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

export function tratarVida(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams): Resposta {
  if (metodo !== 'GET') throw new ErroVida('Esta consulta é só de leitura.', 405)
  const [recurso, id] = segmentos
  const busca = String(params.get('busca') ?? '')
  if (recurso === 'vida-cliente') return { corpo: id ? vidaDoCliente(banco, id) : { pessoas: listarClientes(banco, busca) } }
  if (recurso === 'vida-fornecedor') return { corpo: id ? vidaDoFornecedor(banco, id) : { pessoas: listarFornecedores(banco, busca) } }
  throw new ErroVida('Consulta não encontrada.', 404)
}
