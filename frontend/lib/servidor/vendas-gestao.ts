/**
 * Gestão de vendas na API local.
 *
 *   GET|PUT /comissao-vendas                   → regras de comissão (Pessoas › Salários; quem tem a tela)
 *   GET     /relatorios/vendas?inicio&fim      → vendas do período (totais, por dia, vendedor, produto, cliente, pagamento)
 *   GET|PUT /configuracoes/metas-vendas?competencia=AAAA-MM → metas geral e por vendedor, com o realizado (Administrador)
 *   GET     /metas-vendas/minha                → meta e realizado do mês de quem está logado
 *   GET     /metas-vendas/minha-comissao?competencia → comissão do mês, venda a venda, de quem está logado (nunca a de outra pessoa)
 *   GET     /promocoes                         → promoções (com a situação)
 *   GET     /promocoes/vigentes                → preço promocional por produto, hoje
 *   POST|PUT|DELETE /promocoes[/:id]           → Administrador; preço nunca abaixo do custo
 *   Orçamentos e pedidos de venda: o vendedor só vê e mexe nos dele (Administrador e
 *   demais cargos veem todos).
 *   GET  /orcamentos/outros-vendedores?q=      → resumo dos orçamentos dos outros vendedores (para copiar)
 *   GET  /orcamentos/ultimos-precos?documento&cliente&produtoId&codigo → últimas vendas do produto a este cliente
 *   GET  /orcamentos/ultimo-pedido?documento&cliente → último pedido de venda do cliente (número, data, total)
 *   GET  /orcamentos/:id/estoque               → itens sem estoque disponível agora (aviso da tela)
 *   POST /orcamentos/:id/copiar                → cópia do orçamento de outro vendedor para quem está logado
 *   GET  /orcamentos/painel?periodo=mes        → lista resumida do painel de Orçamentos (encerrados só do período)
 *   GET  /orcamentos/aguardando-recebimento    → orçamentos no caixa ou com Pix/link enviado (lib/servidor/aguardando-recebimento)
 *   POST /orcamentos/:id/cancelar-recebimento  → desiste do recebimento: o orçamento volta a "em aberto"
 *   POST /orcamentos/:id/crm                  → { etapa?, proximoContato?, texto? }
 *   POST /orcamentos/:id/perder                → { motivo, detalhe } justificativa obrigatória
 *   POST /orcamentos/:id/reabrir               → volta para negociação: validade padrão a partir de
 *                                                hoje e preços atualizados pelo cadastro atual
 *                                                (recusa com Pix ou link em aberto)
 *   GET  /relatorios/dre?inicio&fim&regime     → DRE pelos planos financeiros
 *   GET  /relatorios/comissao?inicio&fim       → comissão por vendedor
 *   GET  /relatorios/estoque                   → posição e valor do estoque
 */
import { paiDoPlano, tipoDoPlano } from '@/lib/servidor/planos-financeiros'
import {
  CONFIG_COMISSAO_PADRAO,
  calcularComissaoVendedor,
  comissaoPorItem,
  completarConfigComissao,
  descreverRegra,
  percentualEspecial,
  validarConfigComissao,
  type ConfigComissaoVendas,
  regraEfetiva,
  type ItemComissao,
  type MomentoComissao,
  type RegraComissaoNomeada,
} from '@/lib/vendas/comissao'
import type { LinhaComissao, MinhaComissao } from '@/lib/vendas/minha-comissao'
import { SOBRA_COMISSAO_DESDE, abaterSobra, proximaCompetencia, type SobraComissao } from '@/lib/vendas/sobra-comissao'
import { diaBrasilia, hojeBrasilia, mesBrasilia } from '@/lib/data-brasilia'
import { regraDoCargo, type RegraSalario } from '@/lib/rh/folha'
import { entregaSemFrete, erroProdutosRepetidos, rotuloTipoEntrega } from '@/lib/orcamento-layout'
import { normalizarParametrizacao } from '@/lib/parametrizacao-custos'
import { erroClienteSemCadastro, erroVendaPessoaFisica, normalizarParametrosVendas } from '@/lib/entrega-agendada'
import { documentoDoPedido, erroClienteInativo, erroClienteNaoAprovado } from '@/lib/servidor/credito-cliente'
import { precoAtualDeVenda } from '@/lib/servidor/itens-orcamento'
import { linkEmAbertoDoOrcamento, travaDoLinkNoOrcamento } from '@/lib/servidor/link-cartao'
import { pixEmAbertoDoOrcamento, travaDoPixNoOrcamento } from '@/lib/servidor/pix-cobranca'
import { etapaDoPedido, pedidoRecebido } from '@/lib/logistica'
import {
  atualizarPrecosDoOrcamento,
  descreverAlteracoes,
  totalDoOrcamento,
  validadeAPartirDeHoje,
  type AlteracaoPreco,
  type ItemParaReabrir,
} from '@/lib/vendas/reabrir-orcamento'
import { melhorPromocao, situacaoPromocao, validarPromocao, type ProdutoPreco, type Promocao } from '@/lib/vendas/promocoes'
import { CRM_VAZIO, ETAPAS_CRM, MOTIVOS_PERDA, crmDo, rotuloMotivo, type CrmOrcamento } from '@/lib/vendas/crm'
import { avisosMeta, metaVazia, progresso, validarMeta, type MetaMes } from '@/lib/vendas/metas'
import { baixaCancelada, dataDaBaixa, valorDaBaixa } from '@/lib/servidor/baixas'
import { acharProdutoDoItem, faltaDeEstoqueDoOrcamento, saldosDoProduto } from '@/lib/servidor/estoque'
import { montarPerfilPessoa } from '@/lib/servidor/acessos'
import { pedidoSemCusto } from '@/lib/servidor/pedido-venda-detalhe'
import { ehUsuarioAgente } from '@/lib/servidor/agente-claude'
import { cancelarRecebimentoDoOrcamento, listarAguardandoRecebimento, type AguardandoRecebimento } from '@/lib/servidor/aguardando-recebimento'
import { dataDeEncerramento, ehPeriodoPainel, inicioDoPeriodo, type OrcamentoPainel, type PeriodoPainel } from '@/lib/vendas/painel-orcamentos'
import { alterarBanco, colecao, lerBanco, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { escopoDoCargo } from '@/lib/regras-cargo'
import { montarCopiaOrcamento, orcamentoCombinaBusca, type ResumoOrcamentoOutroVendedor } from '@/lib/vendas/copiar-orcamento'

type Resposta = { corpo: unknown; status?: number }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

const dois = (n: number) => String(n).padStart(2, '0')
const hoje = () => hojeBrasilia()
const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

// ─── Quem vê o quê ───────────────────────────────────────────────────────────

/**
 * Escopo "só os meus" do cargo (Pessoas › Cargos › Escopo de dados): a pessoa vê só os próprios
 * orçamentos (tela "orcamentos") ou pedidos de venda (tela "pedidos-venda"). Ver lib/regras-cargo.
 */
export function ehVendedorRestrito(banco: Banco, usuario: Registro, tela: 'orcamentos' | 'pedidos-venda' = 'orcamentos'): boolean {
  if (montarPerfilPessoa(banco, usuario).ehAdmin) return false
  // Agente Claude não é vendedor: não tem orçamentos "dele", então vê os que o cargo permite.
  if (ehUsuarioAgente(usuario)) return false
  const cargo = colecao(banco, 'cargos').find((c) => c.id === usuario.cargoId)
  return escopoDoCargo((cargo ?? (usuario.cargo ? { nome: usuario.cargo } : undefined)) as Parameters<typeof escopoDoCargo>[0], tela) === 'meus'
}

export function donoDoOrcamento(o: Registro): string {
  return String(o.vendedorId || o.criadoPor || '')
}

export function vendedorDoPedido(banco: Banco, p: Registro): string {
  if (p.vendedorId) return String(p.vendedorId)
  const o = colecao(banco, 'orcamentos').find((x) => x.id === p.orcamentoId)
  return o ? donoDoOrcamento(o) : ''
}

function filtrarParametros(lista: Registro[], params: URLSearchParams): Registro[] {
  let saida = lista
  const termo = (params.get('q') ?? params.get('busca') ?? '').trim().toLowerCase()
  if (termo) saida = saida.filter((i) => JSON.stringify(i).toLowerCase().includes(termo))
  params.forEach((valor, chave) => {
    if (!valor || ['q', 'busca', 'termo', 'pagina', 'limite'].includes(chave)) return
    if (!saida.some((i) => chave in i)) return
    saida = saida.filter((i) => String(i[chave]) === valor)
  })
  return saida
}

/** Nome de quem é o orçamento (funcionário ou usuário); '—' quando não acha. */
function nomeDaPessoa(banco: Banco, id: string): string {
  if (!id) return '—'
  const pessoa = colecao(banco, 'funcionarios').find((x) => x.id === id) ?? colecao(banco, 'usuarios').find((x) => x.id === id)
  return String(pessoa?.nome ?? pessoa?.name ?? '—')
}

function semSegredos<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (k, valor) => (k === 'senhaHash' || k === 'login' ? undefined : valor))) as T
}

/** Quantos itens o painel lateral mostra no resumo do orçamento. */
const ITENS_NO_RESUMO_DO_PAINEL = 3

/**
 * Lista do painel de Orçamentos. Os abertos vêm todos; os encerrados (fechados e perdidos), só os
 * do período, mais os que ainda esperam o recebimento. `donoId` restringe ao vendedor.
 */
export function montarPainelOrcamentos(
  banco: Banco,
  donoId: string | null,
  periodo: PeriodoPainel
): { orcamentos: OrcamentoPainel[]; aguardando: AguardandoRecebimento[]; periodo: PeriodoPainel } {
  const dia = hoje()
  const desde = inicioDoPeriodo(periodo, dia)
  const aguardando = listarAguardandoRecebimento(banco, donoId)
  const esperando = new Set(aguardando.map((a) => a.orcamentoId))
  const codigoPorDocumento = new Map<string, number>()
  for (const c of colecao(banco, 'clientes')) {
    const documento = String(c.cnpj || c.cpf || '').replace(/\D/g, '')
    if (documento && c.codigo) codigoPorDocumento.set(documento, Number(c.codigo))
  }
  const nomes = new Map<string, string>()
  const nomeDe = (pessoaId: string) => {
    if (!nomes.has(pessoaId)) nomes.set(pessoaId, nomeDaPessoa(banco, pessoaId))
    return nomes.get(pessoaId)!
  }
  const lista: OrcamentoPainel[] = []
  for (const o of colecao(banco, 'orcamentos')) {
    const dono = donoDoOrcamento(o)
    if (donoId && dono !== donoId) continue
    const status = String(o.status ?? 'em_aberto')
    const crm = (o.crm ?? null) as OrcamentoPainel['crm']
    const data = String(o.data ?? '').slice(0, 10)
    const encerrado = status === 'convertido' || status === 'perdido'
    if (encerrado && desde && !esperando.has(String(o.id)) && dataDeEncerramento({ status, data, crm }) < desde) continue
    const itens = Array.isArray(o.itens) ? (o.itens as Registro[]).filter((i) => String(i.descricao ?? '').trim()) : []
    const documento = String(o.cnpj ?? '').replace(/\D/g, '')
    const tipoEntrega = String(o.prazoEntrega ?? '')
    lista.push({
      id: String(o.id),
      numero: String(o.numero ?? ''),
      clienteNome: String(o.clienteNome ?? ''),
      cnpj: o.cnpj ? String(o.cnpj) : null,
      codigoCliente: (documento && codigoPorDocumento.get(documento)) || null,
      data,
      validade: o.validade ? String(o.validade).slice(0, 10) : null,
      status,
      total: num(o.total),
      vendedorId: dono,
      vendedorNome: nomeDe(dono),
      qtdItens: itens.length,
      itens: itens.slice(0, ITENS_NO_RESUMO_DO_PAINEL).map((i) => ({ descricao: String(i.descricao), quantidade: num(i.quantidade), unidade: String(i.unidade ?? '') })),
      entrega: tipoEntrega ? rotuloTipoEntrega(tipoEntrega) : '',
      frete: entregaSemFrete(tipoEntrega) ? '' : String(o.frete ?? '').toUpperCase(),
      crm,
    })
  }
  lista.sort((a, b) => (Number(b.numero) || 0) - (Number(a.numero) || 0))
  return { orcamentos: lista, aguardando, periodo }
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

export async function tratarVendasGestao(
  metodo: string,
  segmentos: string[],
  query: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos
  if (recurso === 'comissao-vendas' && !id) return tratarConfigComissao(metodo, corpo, usuario)
  // Endereço antigo (a tela saiu de Configurações): não deixa cair no CRUD genérico.
  if (recurso === 'configuracoes' && id === 'comissao-vendas') {
    return falha('A comissão de vendas mudou para Pessoas › Salários › aba “Comissão de vendas”.', 410)
  }
  if (recurso === 'configuracoes' && id === 'metas-vendas') return tratarConfigMetas(metodo, query, corpo, usuario)
  if (recurso === 'metas-vendas' && id === 'minha' && metodo === 'GET') return minhaMeta(usuario)
  if (recurso === 'metas-vendas' && id === 'minha-comissao' && !acao && metodo === 'GET') return { corpo: minhaComissao(await lerBanco(), String(usuario.id), query.get('competencia')) }
  if (recurso === 'promocoes') return tratarPromocoes(metodo, id, corpo, usuario)
  if (recurso === 'relatorios' && ['dre', 'comissao', 'estoque', 'vendas'].includes(id ?? '') && metodo === 'GET') {
    const banco = await lerBanco()
    if (id === 'dre') return relatorioDre(banco, query)
    if (id === 'comissao') return relatorioComissao(banco, query, usuario)
    if (id === 'vendas') return relatorioVendas(banco, query, usuario)
    return relatorioEstoque(banco)
  }
  if (recurso === 'orcamentos') return tratarOrcamento(metodo, id, acao, query, corpo, usuario)
  if (recurso === 'pedidos-venda' && metodo === 'GET') {
    const banco = await lerBanco()
    if (!ehVendedorRestrito(banco, usuario, 'pedidos-venda')) return null
    const meus = colecao(banco, 'pedidosVenda').filter((p) => vendedorDoPedido(banco, p) === usuario.id)
    if (!id) {
      const lista = filtrarParametros(meus, query)
      return { corpo: { pedidos: semSegredos(lista.map(pedidoSemCusto)), total: lista.length } }
    }
    const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === id)
    if (pedido && !meus.includes(pedido)) return falha('Este pedido é de outro vendedor.', 404)
    return null
  }
  return null
}

// ─── Comissão ────────────────────────────────────────────────────────────────

async function tratarConfigComissao(metodo: string, corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta> {
  const banco = await lerBanco()
  if (metodo === 'GET') {
    return { corpo: { config: completarConfigComissao(banco.configComissaoVendas as Partial<ConfigComissaoVendas>), padrao: CONFIG_COMISSAO_PADRAO } }
  }
  if (metodo !== 'PUT' && metodo !== 'PATCH') return falha('Rota não encontrada.', 404)
  // Quem pode gravar é decidido em lib/autorizacao.ts (acesso à tela Pessoas › Salários).
  const nova = completarConfigComissao(corpo as Partial<ConfigComissaoVendas>)
  const erro = validarConfigComissao(nova)
  if (erro) return falha(erro)
  const final = { ...nova, atualizadoEm: new Date().toISOString(), atualizadoPor: String(usuario.nome ?? usuario.id) }
  await alterarBanco((b) => {
    b.configComissaoVendas = final
  })
  return { corpo: { config: final, ok: true } }
}

// ─── Metas de vendas ─────────────────────────────────────────────────────────

function competenciaAnterior(c: string): string {
  const [a, m] = c.split('-').map(Number)
  return m === 1 ? `${a - 1}-12` : `${a}-${dois(m - 1)}`
}

function metasDoBanco(banco: Banco): Record<string, MetaMes> {
  return (banco.metasVendas as Record<string, MetaMes> | undefined) ?? {}
}

/** Composição do mês de um vendedor: vendido em produtos, devoluções (abatem) e frete (fora da meta). */
export type DetalheRealizado = { produtos: number; devolucoes: number; frete: number }

/**
 * Vendido no mês (produtos dos pedidos já recebidos no caixa, sem frete) menos as devoluções.
 * `detalhePorVendedor` separa produtos, devoluções e o frete cobrado (que não conta na meta).
 */
export function realizadoDoMes(
  banco: Banco,
  competencia: string
): { geral: number; porVendedor: Record<string, number>; detalhePorVendedor: Record<string, DetalheRealizado> } {
  const porVendedor: Record<string, number> = {}
  const detalhe: Record<string, DetalheRealizado> = {}
  const doVendedor = (vendedor: string) => (detalhe[vendedor] ??= { produtos: 0, devolucoes: 0, frete: 0 })
  let geral = 0
  const somar = (vendedor: string, valor: number) => {
    geral += valor
    if (vendedor) porVendedor[vendedor] = (porVendedor[vendedor] ?? 0) + valor
  }
  const pedidos = colecao(banco, 'pedidosVenda')
  for (const p of pedidos) {
    if (!pedidoRecebido(p) || !String(p.data ?? '').startsWith(competencia)) continue
    const valor = ((p.itens as Registro[] | undefined) ?? []).reduce((s, i) => s + num(i.total), 0)
    const vendedor = vendedorDoPedido(banco, p)
    somar(vendedor, valor)
    if (vendedor) {
      doVendedor(vendedor).produtos += valor
      doVendedor(vendedor).frete += num(p.valorFrete)
    }
  }
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (['cancelada', 'solicitada'].includes(String(d.status)) || mesBrasilia(d.data ?? d.createdAt) !== competencia) continue
    const pedido = pedidos.find((x) => x.id === d.pedidoId)
    const vendedor = pedido ? vendedorDoPedido(banco, pedido) : ''
    const valor = num(d.total ?? d.valorTotal)
    somar(vendedor, -valor)
    if (vendedor) doVendedor(vendedor).devolucoes += valor
  }
  return {
    geral: arred(geral),
    porVendedor: Object.fromEntries(Object.entries(porVendedor).map(([k, v]) => [k, arred(v)])),
    detalhePorVendedor: Object.fromEntries(
      Object.entries(detalhe).map(([k, v]) => [k, { produtos: arred(v.produtos), devolucoes: arred(v.devolucoes), frete: arred(v.frete) }])
    ),
  }
}

async function tratarConfigMetas(metodo: string, query: URLSearchParams, corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta> {
  const banco = await lerBanco()
  if (!montarPerfilPessoa(banco, usuario).ehAdmin) return falha('Só o Administrador vê e define as metas de todos. O vendedor vê a própria meta em Orçamentos.', 403)
  if (metodo === 'GET') {
    const competencia = /^\d{4}-\d{2}$/.test(query.get('competencia') ?? '') ? String(query.get('competencia')) : hoje().slice(0, 7)
    const metas = metasDoBanco(banco)
    const meta = metas[competencia] ?? metaVazia(competencia)
    const realizado = realizadoDoMes(banco, competencia)
    const cargos = colecao(banco, 'cargos')
    const vendedores = colecao(banco, 'funcionarios')
      .filter((f) => !f.externo && (!f.dataDesligamento || String(f.dataDesligamento) >= `${competencia}-01`))
      .map((f) => {
        const cargo = String(cargos.find((c) => c.id === f.cargoId)?.nome ?? f.cargo ?? '')
        return { id: String(f.id), nome: String(f.nome ?? ''), cargo, ehVendedor: /vendedor/i.test(cargo) }
      })
      .sort((a, b) => Number(b.ehVendedor) - Number(a.ehVendedor) || a.nome.localeCompare(b.nome, 'pt-BR'))
    const d = hoje()
    return {
      corpo: {
        meta,
        anterior: metas[competenciaAnterior(competencia)] ?? null,
        realizado,
        progressoGeral: progresso(meta.geral, realizado.geral, competencia, d),
        progressoPorVendedor: Object.fromEntries(
          vendedores.map((v) => [v.id, progresso(meta.porVendedor[v.id] ?? null, realizado.porVendedor[v.id] ?? 0, competencia, d)])
        ),
        avisos: avisosMeta(meta),
        vendedores,
      },
    }
  }
  if (metodo !== 'PUT' && metodo !== 'PATCH') return falha('Rota não encontrada.', 404)
  const porVendedorBruto = (corpo.porVendedor ?? {}) as Record<string, unknown>
  const nova: MetaMes = {
    competencia: String(corpo.competencia ?? ''),
    geral: corpo.geral == null || corpo.geral === '' ? null : Number(corpo.geral),
    porVendedor: Object.fromEntries(
      Object.entries(porVendedorBruto)
        .filter(([, v]) => v != null && v !== '')
        .map(([k, v]) => [k, Number(v)])
    ),
    observacoes: String(corpo.observacoes ?? '').slice(0, 1000),
  }
  const erro = validarMeta(nova)
  if (erro) return falha(erro)
  const funcionarios = colecao(banco, 'funcionarios')
  if (Object.keys(nova.porVendedor).some((id) => !funcionarios.some((f) => f.id === id))) return falha('Vendedor não encontrado.')
  const final = { ...nova, atualizadoEm: new Date().toISOString(), atualizadoPor: String(usuario.nome ?? usuario.id) }
  await alterarBanco((b) => {
    b.metasVendas = { ...metasDoBanco(b), [final.competencia]: final }
  })
  return { corpo: { meta: final, avisos: avisosMeta(final), ok: true } }
}

/** Meta do mês de quem está logado (tela de Orçamentos). */
async function minhaMeta(usuario: Registro): Promise<Resposta> {
  const banco = await lerBanco()
  const competencia = hoje().slice(0, 7)
  const meta = metasDoBanco(banco)[competencia]
  const valor = meta?.porVendedor[String(usuario.id)] ?? null
  const mes = realizadoDoMes(banco, competencia)
  const realizado = mes.porVendedor[String(usuario.id)] ?? 0
  const detalhe = mes.detalhePorVendedor[String(usuario.id)] ?? { produtos: 0, devolucoes: 0, frete: 0 }
  return { corpo: { competencia, ...progresso(valor, realizado, competencia, hoje()), ...detalhe } }
}

// ─── Promoções ───────────────────────────────────────────────────────────────

function produtosPreco(banco: Banco): ProdutoPreco[] {
  return colecao(banco, 'produtos').map((p) => ({
    id: String(p.id),
    nome: String(p.nomeVenda ?? p.sku ?? p.id),
    precoVenda: num(p.precoVenda),
    precoCusto: num(p.precoCusto),
  }))
}

function normalizarPromocao(corpo: Record<string, unknown>): Omit<Promocao, 'id'> {
  return {
    nome: String(corpo.nome ?? '').trim(),
    ativo: corpo.ativo !== false,
    inicio: String(corpo.inicio ?? '').slice(0, 10),
    fim: String(corpo.fim ?? '').slice(0, 10),
    tipo: corpo.tipo === 'preco_fixo' ? 'preco_fixo' : 'percentual',
    valor: num(corpo.valor),
    produtoIds: Array.isArray(corpo.produtoIds) ? [...new Set((corpo.produtoIds as unknown[]).map(String))] : [],
    observacoes: String(corpo.observacoes ?? '').slice(0, 500),
  }
}

async function tratarPromocoes(metodo: string, id: string | undefined, corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta> {
  const banco = await lerBanco()
  const lista = colecao(banco, 'promocoes') as unknown as Promocao[]
  const data = hoje()
  if (metodo === 'GET' && id === 'vigentes') {
    const precos: Record<string, { preco: number; promocao: string; promocaoId: string; fim: string }> = {}
    for (const p of produtosPreco(banco)) {
      const melhor = melhorPromocao(lista, p.id, p.precoVenda, data)
      if (melhor) precos[p.id] = { preco: melhor.preco, promocao: melhor.promocao.nome, promocaoId: melhor.promocao.id, fim: melhor.promocao.fim }
    }
    return { corpo: { precos, data } }
  }
  if (metodo === 'GET') {
    const comSituacao = lista.map((p) => ({ ...p, situacao: situacaoPromocao(p, data) }))
    if (id) {
      const p = comSituacao.find((x) => x.id === id)
      return p ? { corpo: { promocao: p } } : falha('Promoção não encontrada.', 404)
    }
    return { corpo: { promocoes: comSituacao, total: comSituacao.length } }
  }
  if (!montarPerfilPessoa(banco, usuario).ehAdmin) return falha('Só o Administrador cadastra promoções.', 403)
  if (metodo === 'DELETE' && id) {
    const ok = await alterarBanco((b) => {
      const itens = colecao(b, 'promocoes')
      const i = itens.findIndex((x) => x.id === id)
      if (i < 0) return false
      itens.splice(i, 1)
      return true
    })
    return ok ? { corpo: { ok: true } } : falha('Promoção não encontrada.', 404)
  }
  if ((metodo === 'POST' && !id) || ((metodo === 'PUT' || metodo === 'PATCH') && id)) {
    const dados = normalizarPromocao(corpo)
    const erro = validarPromocao(dados, produtosPreco(banco))
    if (erro) return falha(erro)
    const salva = await alterarBanco((b) => {
      const itens = colecao(b, 'promocoes')
      const quem = String(usuario.nome ?? usuario.id)
      if (!id) {
        const nova = { ...dados, id: novoId(), criadoPor: quem, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() }
        itens.push(nova)
        return nova
      }
      const atual = itens.find((x) => x.id === id)
      if (!atual) return null
      Object.assign(atual, dados, { atualizadoPor: quem, updatedAt: new Date().toISOString() })
      return atual
    })
    if (!salva) return falha('Promoção não encontrada.', 404)
    return { corpo: { promocao: salva }, status: id ? 200 : 201 }
  }
  return falha('Rota não encontrada.', 404)
}

// ─── Orçamentos: visibilidade e CRM ──────────────────────────────────────────

async function tratarOrcamento(
  metodo: string,
  id: string | undefined,
  acao: string | undefined,
  query: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<Resposta | null> {
  const banco = await lerBanco()
  const restrito = ehVendedorRestrito(banco, usuario)
  const orcamentos = colecao(banco, 'orcamentos')

  // Busca nos orçamentos dos outros vendedores, só para copiar (resumo, sem os itens).
  if (metodo === 'GET' && id === 'outros-vendedores' && !acao) {
    const termo = String(query.get('q') ?? '')
    const lista = orcamentos
      .filter((o) => donoDoOrcamento(o) !== usuario.id && o.status !== 'convertido' && orcamentoCombinaBusca(o, termo))
      .sort((a, b) => (Number(b.numero) || 0) - (Number(a.numero) || 0))
      .slice(0, 30)
      .map(
        (o): ResumoOrcamentoOutroVendedor => ({
          id: String(o.id),
          numero: String(o.numero ?? ''),
          data: String(o.data ?? ''),
          validade: o.validade ? String(o.validade) : null,
          status: String(o.status ?? ''),
          clienteNome: String(o.clienteNome ?? ''),
          cnpj: o.cnpj ? String(o.cnpj) : null,
          vendedorNome: nomeDaPessoa(banco, donoDoOrcamento(o)),
          total: num(o.total),
        })
      )
    return { corpo: { orcamentos: lista } }
  }

  // Últimos preços do produto para o cliente do orçamento (pedidos de venda não cancelados).
  if (metodo === 'GET' && id === 'ultimos-precos' && !acao) {
    const documento = String(query.get('documento') ?? '').replace(/\D/g, '')
    const produtoId = String(query.get('produtoId') ?? '').trim()
    const codigo = String(query.get('codigo') ?? '').trim()
    // Código do cliente no orçamento: o id do cadastro ou, em orçamento digitado, o próprio CPF/CNPJ.
    const codigoCliente = String(query.get('cliente') ?? '').trim()
    const cadastro = codigoCliente ? colecao(banco, 'clientes').find((c) => c.id === codigoCliente) : undefined
    const documentos = new Set(
      [documento, codigoCliente.replace(/\D/g, ''), String(cadastro?.cnpj ?? cadastro?.cpf ?? cadastro?.documento ?? '').replace(/\D/g, '')].filter(
        (d) => d.length === 11 || d.length === 14
      )
    )
    if (!cadastro && documentos.size === 0) return falha('Informe o cliente do orçamento para consultar os últimos preços.')
    const restritoPedidos = ehVendedorRestrito(banco, usuario, 'pedidos-venda')
    if (!produtoId && !codigo) return falha('Informe o produto para consultar os últimos preços.')
    const vendas: Record<string, unknown>[] = []
    for (const p of colecao(banco, 'pedidosVenda')) {
      if (etapaDoPedido(p) === 'cancelado') continue
      // O vendedor só vê os pedidos dele (a mesma regra da lista de pedidos).
      if (restritoPedidos && vendedorDoPedido(banco, p) !== usuario.id) continue
      const doCliente = (cadastro && p.clienteId === cadastro.id) || documentos.has(documentoDoPedido(banco, p))
      if (!doCliente) continue
      for (const item of Array.isArray(p.itens) ? (p.itens as Registro[]) : []) {
        // O código só decide quando falta o vínculo de um dos lados (dois produtos podem ter o mesmo código).
        const ehOProduto = produtoId && item.produtoId ? item.produtoId === produtoId : codigo && String(item.codigo ?? '') === codigo
        if (!ehOProduto) continue
        const preco = num(item.precoUnitario)
        const desconto = num(item.percentualDesconto)
        vendas.push({
          pedidoId: String(p.id),
          pedidoNumero: String(p.numero ?? ''),
          data: diaBrasilia(p.data) || diaBrasilia(p.createdAt),
          quantidade: num(item.quantidade),
          unidade: String(item.unidade ?? ''),
          precoUnitario: preco,
          percentualDesconto: desconto,
          precoLiquido: arred(preco * (1 - desconto / 100)),
          condicao: String(p.condicaoPagamentoNome ?? p.condicaoPagamento ?? ''),
          vendedorNome: nomeDaPessoa(banco, vendedorDoPedido(banco, p)),
        })
      }
    }
    vendas.sort((a, b) => String(b.data).localeCompare(String(a.data)) || (Number(b.pedidoNumero) || 0) - (Number(a.pedidoNumero) || 0))
    return { corpo: { vendas: vendas.slice(0, 10), total: vendas.length, soMinhasVendas: restritoPedidos } }
  }

  // Último pedido do cliente (cartão do cliente na tela do orçamento): número, data e valor.
  if (metodo === 'GET' && id === 'ultimo-pedido' && !acao) {
    const documento = String(query.get('documento') ?? '').replace(/\D/g, '')
    const codigoCliente = String(query.get('cliente') ?? '').trim()
    const cadastro = codigoCliente ? colecao(banco, 'clientes').find((c) => c.id === codigoCliente) : undefined
    const documentos = new Set(
      [documento, codigoCliente.replace(/\D/g, ''), String(cadastro?.cnpj ?? cadastro?.cpf ?? cadastro?.documento ?? '').replace(/\D/g, '')].filter(
        (d) => d.length === 11 || d.length === 14
      )
    )
    if (!cadastro && documentos.size === 0) return { corpo: { pedido: null } }
    // O vendedor só vê os pedidos dele (a mesma regra da lista de pedidos).
    const restritoPedidos = ehVendedorRestrito(banco, usuario, 'pedidos-venda')
    let ultimo: { id: string; numero: string; data: string; total: number } | null = null
    for (const p of colecao(banco, 'pedidosVenda')) {
      // Pedido com mais de um tipo de entrega: conta o pedido inteiro, não cada parte.
      if (etapaDoPedido(p) === 'cancelado' || p.pedidoPaiId) continue
      if (restritoPedidos && vendedorDoPedido(banco, p) !== usuario.id) continue
      const doCliente = (cadastro && p.clienteId === cadastro.id) || documentos.has(documentoDoPedido(banco, p))
      if (!doCliente) continue
      const data = diaBrasilia(p.data) || diaBrasilia(p.createdAt)
      const numero = String(p.numero ?? '')
      if (!ultimo || data > ultimo.data || (data === ultimo.data && (Number(numero) || 0) > (Number(ultimo.numero) || 0))) {
        ultimo = { id: String(p.id), numero, data, total: num(p.total) }
      }
    }
    return { corpo: { pedido: ultimo, soMeusPedidos: restritoPedidos } }
  }

  // Aba "Aguardando recebimento": orçamentos no caixa ou com Pix/link enviado ao cliente.
  if (metodo === 'GET' && id === 'aguardando-recebimento' && !acao) {
    return { corpo: { aguardando: listarAguardandoRecebimento(banco, restrito ? String(usuario.id) : null) } }
  }

  // Painel de Orçamentos: a lista resumida (sem os itens completos), com os encerrados só do período.
  if (metodo === 'GET' && id === 'painel' && !acao) {
    const periodo = query.get('periodo')
    return { corpo: montarPainelOrcamentos(banco, restrito ? String(usuario.id) : null, ehPeriodoPainel(periodo) ? periodo : 'mes') }
  }

  // Aviso da tela do orçamento: o que já não tem estoque disponível (outro vendeu ou reservou enquanto se negociava).
  if (metodo === 'GET' && id && acao === 'estoque') {
    const o = orcamentos.find((x) => x.id === id)
    if (!o) return falha('Orçamento não encontrado.', 404)
    if (restrito && donoDoOrcamento(o) !== usuario.id) return falha('Este orçamento é de outro vendedor.', 404)
    return { corpo: { faltas: (o.status ?? 'em_aberto') === 'em_aberto' ? faltaDeEstoqueDoOrcamento(banco, o) : [] } }
  }

  // Copiar orçamento de outro vendedor: a cópia fica com quem está logado; o original não muda.
  if (metodo === 'POST' && id && acao === 'copiar') {
    let erro = ''
    const copia = await alterarBanco((b) => {
      const lista = colecao(b, 'orcamentos')
      const origem = lista.find((x) => x.id === id)
      if (!origem) {
        erro = 'Orçamento não encontrado.'
        return null
      }
      if (donoDoOrcamento(origem) === usuario.id) {
        erro = 'Este orçamento já é seu. Abra-o pela lista.'
        return null
      }
      if (origem.status === 'convertido') {
        erro = `O orçamento nº ${origem.numero} já virou pedido de venda.`
        return null
      }
      const dia = hoje()
      const agora = new Date().toISOString()
      const nova: Registro = {
        ...montarCopiaOrcamento(origem, {
          hoje: dia,
          validade: validadeAPartirDeHoje(dia, normalizarParametrizacao(b.parametrizacaoCustos).validadeOrcamentoDias),
          usuarioId: String(usuario.id),
          quem: String(usuario.nome ?? usuario.id),
          vendedorOrigemNome: nomeDaPessoa(b, donoDoOrcamento(origem)),
          novoId,
        }),
        id: novoId(),
        numero: String(proximoNumero(b, 'orcamentos', lista)),
        createdAt: agora,
        updatedAt: agora,
      }
      // Validade nova só com preço conferido, como na reabertura.
      const { itens, alteracoes } = atualizarPrecosDoOrcamento((nova.itens ?? []) as ItemParaReabrir[], (produtoId) => precoAtualDeVenda(b, produtoId, dia))
      nova.itens = itens
      nova.total = totalDoOrcamento(nova as Parameters<typeof totalDoOrcamento>[0])
      if (alteracoes.length) {
        const crm = nova.crm as CrmOrcamento
        crm.interacoes.push({ em: agora, por: String(usuario.nome ?? usuario.id), texto: `Preços atualizados: ${descreverAlteracoes(alteracoes)}.`, tipo: 'etapa' })
      }
      lista.push(nova)
      return nova
    })
    if (!copia) return falha(erro || 'Não foi possível copiar o orçamento.', erro === 'Orçamento não encontrado.' ? 404 : 409)
    return { corpo: { orcamento: semSegredos([copia])[0] }, status: 201 }
  }

  // Rotas de apoio (/orcamentos/proximo-numero etc.) seguem para o tratamento normal.
  const orcamento = id ? orcamentos.find((o) => o.id === id) : undefined
  if (id && !orcamento) return null
  const ehMeu = !orcamento || donoDoOrcamento(orcamento) === usuario.id

  if (metodo === 'GET' && !id) {
    if (!restrito) return null
    const lista = filtrarParametros(orcamentos.filter((o) => donoDoOrcamento(o) === usuario.id), query)
    return { corpo: { orcamentos: semSegredos(lista), total: lista.length } }
  }
  if (orcamento && restrito && !ehMeu) return falha('Este orçamento é de outro vendedor.', metodo === 'GET' ? 404 : 403)
  if (metodo === 'GET') return null

  // Desistir do recebimento (caixa, Pix ou link): o orçamento volta a "em aberto".
  if (metodo === 'POST' && id && acao === 'cancelar-recebimento') {
    return cancelarRecebimentoDoOrcamento(id, String(usuario.nome ?? usuario.id))
  }

  // O mesmo produto não pode aparecer em duas linhas do orçamento (a tela avisa antes; aqui é a trava).
  if ((metodo === 'POST' && !id) || ((metodo === 'PUT' || metodo === 'PATCH') && id && !acao)) {
    const erroRepetido = Array.isArray(corpo.itens) ? erroProdutosRepetidos(corpo.itens as { produtoId?: string | null; descricao?: string }[]) : ''
    if (erroRepetido) return falha(erroRepetido)
    // Parâmetros de vendas: cliente digitado (sem cadastro) só se for permitido.
    const semCadastro = erroClienteSemCadastro(normalizarParametrosVendas(banco.parametrosVendas), corpo)
    if (semCadastro) return falha(semCadastro)
    // Cliente do cadastro ainda não aprovado não entra no orçamento.
    const naoAprovado = erroClienteNaoAprovado(banco, { ...(orcamento ?? {}), ...corpo })
    if (naoAprovado) return falha(naoAprovado)
    const inativo = orcamento ? null : erroClienteInativo(banco, corpo)
    if (inativo) return falha(inativo)
    // Parâmetros de vendas sem PF: orçamento só para cliente com CNPJ.
    const pessoaFisica = erroVendaPessoaFisica(normalizarParametrosVendas(banco.parametrosVendas), { ...(orcamento ?? {}), ...corpo })
    if (pessoaFisica) return falha(pessoaFisica)
  }

  if (metodo === 'POST' && !id) {
    // Agente Claude não é vendedor: o orçamento precisa do vendedor de verdade (comissão e metas).
    if (ehUsuarioAgente(usuario) && !colecao(banco, 'funcionarios').some((f) => f.id === corpo.vendedorId)) {
      return falha('Informe em "vendedorId" o funcionário que é o vendedor deste orçamento (consulte "funcionarios"). O agente não é vendedor.')
    }
    corpo.criadoPor = usuario.id
    if (restrito || !corpo.vendedorId) corpo.vendedorId = usuario.id
    corpo.crm = { ...CRM_VAZIO, interacoes: [{ em: new Date().toISOString(), por: String(usuario.nome ?? usuario.id), texto: 'Orçamento criado.', tipo: 'etapa' }] }
    return null
  }

  if (!orcamento) return null

  if ((metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    if (orcamento.status === 'perdido') return falha('Orçamento perdido não se edita. Clique em “Reabrir negociação” primeiro.', 409)
    delete corpo.crm
    delete corpo.criadoPor
    if (restrito) delete corpo.vendedorId
    return null
  }
  if (metodo === 'DELETE') return null

  if (metodo === 'POST' && (acao === 'finalizar' || acao === 'desconto') && orcamento.status === 'perdido') {
    return falha('Orçamento perdido. Reabra a negociação antes de fechar o pedido.', 409)
  }

  if (metodo === 'POST' && (acao === 'crm' || acao === 'perder' || acao === 'reabrir')) {
    const quem = String(usuario.nome ?? usuario.id)
    const em = new Date().toISOString()
    let erro = ''
    let precosAlterados: AlteracaoPreco[] = []
    const atualizado = await alterarBanco((b) => {
      const o = colecao(b, 'orcamentos').find((x) => x.id === id)
      if (!o) {
        erro = 'Orçamento não encontrado.'
        return null
      }
      const crm: CrmOrcamento = crmDo(o as unknown as { status: string; crm?: Partial<CrmOrcamento> })
      if (acao === 'crm') {
        if (o.status === 'convertido' || o.status === 'perdido') {
          erro = 'Este orçamento já foi encerrado. Para negociar de novo, reabra.'
          return null
        }
        const texto = String(corpo.texto ?? '').trim().slice(0, 1000)
        const etapa = corpo.etapa as string | undefined
        if (etapa && !ETAPAS_CRM.some((e) => e.valor === etapa)) {
          erro = 'Etapa inválida.'
          return null
        }
        if ('proximoContato' in corpo) {
          const data = corpo.proximoContato ? String(corpo.proximoContato).slice(0, 10) : null
          if (data && !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
            erro = 'Data do próximo contato inválida.'
            return null
          }
          crm.proximoContato = data
        }
        if (etapa && etapa !== crm.etapa) {
          crm.interacoes.push({ em, por: quem, texto: `Etapa: ${ETAPAS_CRM.find((e) => e.valor === etapa)!.rotulo}.`, tipo: 'etapa' })
          crm.etapa = etapa as CrmOrcamento['etapa']
        }
        if (texto) crm.interacoes.push({ em, por: quem, texto, tipo: 'contato' })
        if (!texto && !etapa && !('proximoContato' in corpo)) {
          erro = 'Escreva o contato feito ou mude a etapa.'
          return null
        }
      }
      if (acao === 'perder') {
        if (o.status === 'convertido') {
          erro = 'Este orçamento já virou pedido.'
          return null
        }
        const motivo = String(corpo.motivo ?? '')
        const detalhe = String(corpo.detalhe ?? '').trim().slice(0, 1000)
        if (!MOTIVOS_PERDA.some((m) => m.valor === motivo)) {
          erro = 'Escolha o motivo de não ter fechado.'
          return null
        }
        if (detalhe.length < 5) {
          erro = 'Explique em poucas palavras o que aconteceu (mínimo 5 letras).'
          return null
        }
        // Pix ou link na mão do cliente continuaria pagável depois de "não fechou": cancela-se primeiro.
        erro = travaDoPixNoOrcamento(b, o) || travaDoLinkNoOrcamento(b, o)
        if (erro) {
          erro = erro.replace('Para alterar o orçamento, cancele', 'Para marcar como não fechado, cancele')
          return null
        }
        crm.perda = { motivo: motivo as NonNullable<CrmOrcamento['perda']>['motivo'], detalhe, em, por: quem }
        crm.proximoContato = null
        crm.interacoes.push({ em, por: quem, texto: `Perdido: ${rotuloMotivo(motivo)} — ${detalhe}`, tipo: 'perda' })
        o.status = 'perdido'
      }
      if (acao === 'reabrir') {
        if (o.status === 'convertido') {
          erro = 'Este orçamento já virou pedido.'
          return null
        }
        // Validade: a padrão das configurações, contada de hoje (o vendedor não escolhe).
        const validade = validadeAPartirDeHoje(hoje(), normalizarParametrizacao(b.parametrizacaoCustos).validadeOrcamentoDias)
        // Pix ou link na mão do cliente tem o valor de antes: cancela-se primeiro. Já pago, reabre
        // sem mexer no preço (o valor pago tem de continuar batendo com o total).
        const pago = [pixEmAbertoDoOrcamento(b, String(o.id)), linkEmAbertoDoOrcamento(b, String(o.id))].some((c) => c?.situacao === 'paga')
        if (!pago) {
          erro = travaDoPixNoOrcamento(b, o) || travaDoLinkNoOrcamento(b, o)
          if (erro) return null
        }
        // Preços: confere com o cadastro atual (promoção vigente ou preço de venda) e atualiza o que mudou.
        let alteracoes: AlteracaoPreco[] = []
        if (!pago) {
          const conferidos = atualizarPrecosDoOrcamento((Array.isArray(o.itens) ? o.itens : []) as ItemParaReabrir[], (produtoId) => precoAtualDeVenda(b, produtoId))
          alteracoes = conferidos.alteracoes
          o.itens = conferidos.itens
          o.total = totalDoOrcamento(o as Parameters<typeof totalDoOrcamento>[0])
        }
        precosAlterados = alteracoes
        // Negociação nova: o desconto acima do limite pede nova liberação.
        if (!pago) delete o.descontoLiberado
        o.status = 'em_aberto'
        o.validade = validade
        crm.perda = null
        crm.interacoes.push({
          em,
          por: quem,
          texto:
            `Negociação reaberta, válido até ${validade.split('-').reverse().join('/')}.` +
            (pago
              ? ' O cliente já pagou: os preços foram mantidos.'
              : alteracoes.length
                ? ` Preços atualizados: ${descreverAlteracoes(alteracoes)}.`
                : ' Preços conferidos: nenhum mudou.'),
          tipo: 'reabertura',
        })
      }
      o.crm = crm
      o.updatedAt = em
      return o
    })
    if (!atualizado) return falha(erro, erro === 'Orçamento não encontrado.' ? 404 : 400)
    return { corpo: { orcamento: semSegredos(atualizado), ok: true, precosAlterados } }
  }
  return null
}

// ─── Relatórios ──────────────────────────────────────────────────────────────

function periodo(query: URLSearchParams): { inicio: string; fim: string } {
  const d = hoje()
  const inicio = /^\d{4}-\d{2}-\d{2}$/.test(query.get('inicio') ?? '') ? String(query.get('inicio')) : `${d.slice(0, 7)}-01`
  const fim = /^\d{4}-\d{2}-\d{2}$/.test(query.get('fim') ?? '') ? String(query.get('fim')) : d
  return { inicio, fim }
}

const dentro = (data: unknown, p: { inicio: string; fim: string }) => {
  const d = diaBrasilia(data)
  return !!d && d >= p.inicio && d <= p.fim
}

function relatorioDre(banco: Banco, query: URLSearchParams): Resposta {
  const p = periodo(query)
  const regime = query.get('regime') === 'caixa' ? 'caixa' : 'competencia'
  const planos = colecao(banco, 'planosFinanceiros')
  const pai = paiDoPlano
  // Líquido de cada plano: o que veio de conta a receber soma, o que veio de conta a pagar diminui.
  const valores = new Map<string, number>()
  // Totais pelo tipo do plano: estorno de despesa diminui a despesa; plano de resultado entra pelo líquido.
  const totais = { receita: 0, despesa: 0, resultado: 0 }
  let semPlano = { receita: 0, despesa: 0 }

  function somar(contas: Registro[], tipo: 'receita' | 'despesa') {
    for (const c of contas) {
      if (c.status === 'cancelado') continue
      let valor = 0
      if (regime === 'competencia') {
        if (!dentro(c.dataEmissao ?? c.dataCadastro ?? c.vencimento, p)) continue
        valor = num(c.valorLiquido ?? c.valorTotal)
      } else {
        // Baixa desta tela e baixa do caixa têm formatos diferentes: lê os dois (lib/servidor/baixas.ts).
        for (const b of (c.baixas as Registro[] | undefined) ?? []) if (dentro(dataDaBaixa(b), p) && !baixaCancelada(b)) valor += valorDaBaixa(b)
      }
      if (!valor) continue
      const planoId = String(c.planoFinanceiroId ?? '')
      if (!planos.some((pl) => pl.id === planoId)) {
        semPlano = { ...semPlano, [tipo]: semPlano[tipo] + valor }
        continue
      }
      const liquido = tipo === 'receita' ? valor : -valor
      // Soma no plano e em todos os planos acima dele.
      let atual: Registro | undefined = planos.find((pl) => pl.id === planoId)
      totais[tipoDoPlano(planos, atual!)] += liquido
      while (atual) {
        valores.set(String(atual.id), (valores.get(String(atual.id)) ?? 0) + liquido)
        const idPai = pai(atual)
        atual = idPai ? planos.find((pl) => pl.id === idPai) : undefined
      }
    }
  }
  somar(colecao(banco, 'contasAReceber'), 'receita')
  somar(colecao(banco, 'contasAPagar'), 'despesa')

  const nivel = (pl: Registro): number => {
    let n = 0
    let atual = pl
    while (pai(atual) && n < 10) {
      const proximo = planos.find((x) => x.id === pai(atual))
      if (!proximo) break
      atual = proximo
      n++
    }
    return n
  }
  const linhas = planos
    .filter((pl) => pl.mostrarNaDre !== false && pl.ativo !== false)
    .sort((a, b) => String(a.codigo).localeCompare(String(b.codigo), 'pt-BR', { numeric: true }))
    .map((pl) => ({
      id: pl.id,
      codigo: String(pl.codigo ?? ''),
      nome: String(pl.nome ?? ''),
      tipo: tipoDoPlano(planos, pl),
      nivel: nivel(pl),
      // Despesa aparece positiva (a tela põe entre parênteses); os outros, com o sinal do líquido.
      valor: arred((tipoDoPlano(planos, pl) === 'despesa' ? -1 : 1) * (valores.get(String(pl.id)) ?? 0)) || 0,
    }))
  const receitas = arred(totais.receita + semPlano.receita)
  const despesas = arred(semPlano.despesa - totais.despesa)
  const outrosResultados = arred(totais.resultado)

  // Indicadores de vendas (pedidos do período): receita de vendas e custo estimado.
  const produtos = colecao(banco, 'produtos')
  let vendas = 0
  let custo = 0
  for (const ped of colecao(banco, 'pedidosVenda')) {
    if (!pedidoRecebido(ped) || !dentro(ped.data, p)) continue
    for (const item of (ped.itens as Registro[] | undefined) ?? []) {
      vendas += num(item.total)
      const prod = acharProdutoDoItem(produtos, item)
      custo += num(item.quantidade) * num(item.precoCusto ?? prod?.precoCusto)
    }
  }
  return {
    corpo: {
      periodo: p,
      regime,
      linhas,
      semPlano: { receita: arred(semPlano.receita), despesa: arred(semPlano.despesa) },
      receitas,
      despesas,
      outrosResultados,
      resultado: arred(receitas - despesas + outrosResultados),
      vendas: { receitaMercadorias: arred(vendas), custoEstimado: arred(custo), margemBruta: arred(vendas - custo), margemPercentual: vendas ? arred(((vendas - custo) / vendas) * 100) : 0 },
    },
  }
}

/**
 * Relatórios › Vendas: pedidos de venda já recebidos no caixa (sem os cancelados), pela data
 * do pedido. Valores dos produtos sem frete. O vendedor vê só as próprias vendas.
 */
function relatorioVendas(banco: Banco, query: URLSearchParams, usuario: Registro): Resposta {
  const p = periodo(query)
  const restrito = ehVendedorRestrito(banco, usuario, 'pedidos-venda')
  const produtos = colecao(banco, 'produtos')
  const funcionarios = colecao(banco, 'funcionarios')
  const nomeVendedor = (id: string) => (id ? String(funcionarios.find((f) => f.id === id)?.nome ?? 'Vendedor removido') : 'Sem vendedor')

  type Soma = { pedidos: number; valor: number }
  const porDia = new Map<string, Soma>()
  const porVendedor = new Map<string, Soma & { devolucoes: number }>()
  const porCliente = new Map<string, Soma>()
  const porPagamento = new Map<string, Soma>()
  const porProduto = new Map<string, { codigo: string; descricao: string; quantidade: number; valor: number; custo: number }>()
  const lista: { id: string; numero: string; data: string; cliente: string; vendedor: string; pagamento: string; itens: number; valor: number }[] = []
  let bruto = 0
  let descontos = 0
  let custo = 0
  let itensVendidos = 0
  const somar = <T extends Soma>(m: Map<string, T>, chave: string, valor: number, novo: () => T) => {
    const atual = m.get(chave) ?? novo()
    atual.pedidos += 1
    atual.valor += valor
    m.set(chave, atual)
  }

  const pedidos = colecao(banco, 'pedidosVenda')
  for (const ped of pedidos) {
    if (!pedidoRecebido(ped) || !dentro(ped.data, p)) continue
    const vendedor = vendedorDoPedido(banco, ped)
    if (restrito && vendedor !== usuario.id) continue
    let valorPedido = 0
    let qtdItens = 0
    for (const item of (ped.itens as Registro[] | undefined) ?? []) {
      const prod = acharProdutoDoItem(produtos, item)
      const quantidade = num(item.quantidade)
      const valor = num(item.total)
      const cheio = num(item.precoUnitario) * quantidade
      const custoItem = num(item.precoCusto ?? prod?.precoCusto) * quantidade
      valorPedido += valor
      qtdItens += quantidade
      descontos += Math.max(0, cheio - valor)
      custo += custoItem
      const chave = String(prod?.id ?? item.codigo ?? item.descricao ?? '?')
      const atual = porProduto.get(chave) ?? { codigo: String(prod?.sku ?? item.codigo ?? ''), descricao: String(prod?.nomeVenda ?? item.descricao ?? ''), quantidade: 0, valor: 0, custo: 0 }
      atual.quantidade += quantidade
      atual.valor += valor
      atual.custo += custoItem
      porProduto.set(chave, atual)
    }
    bruto += valorPedido
    itensVendidos += qtdItens
    const dia = String(ped.data).slice(0, 10)
    const cliente = String(ped.clienteNome ?? 'Cliente não informado')
    const pagamento = String(ped.condicaoPagamento ?? '').trim() || 'Não informada'
    somar(porDia, dia, valorPedido, () => ({ pedidos: 0, valor: 0 }))
    somar(porVendedor, vendedor, valorPedido, () => ({ pedidos: 0, valor: 0, devolucoes: 0 }))
    somar(porCliente, cliente, valorPedido, () => ({ pedidos: 0, valor: 0 }))
    somar(porPagamento, pagamento, valorPedido, () => ({ pedidos: 0, valor: 0 }))
    lista.push({ id: String(ped.id), numero: String(ped.numero ?? ''), data: dia, cliente, vendedor: nomeVendedor(vendedor), pagamento, itens: qtdItens, valor: arred(valorPedido) })
  }

  // Devoluções do período (dos pedidos que o usuário pode ver).
  let devolucoes = 0
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (['cancelada', 'solicitada'].includes(String(d.status)) || !dentro(d.data ?? d.createdAt, p)) continue
    const ped = pedidos.find((x) => x.id === d.pedidoId)
    const vendedor = ped ? vendedorDoPedido(banco, ped) : ''
    if (restrito && vendedor !== usuario.id) continue
    const valor = num(d.total ?? d.valorTotal)
    devolucoes += valor
    // Quem só teve devolução no período também aparece: a soma das linhas fecha com o total.
    const v = porVendedor.get(vendedor) ?? { pedidos: 0, valor: 0, devolucoes: 0 }
    v.devolucoes += valor
    porVendedor.set(vendedor, v)
  }

  // Recebido pelo vendedor na tela do orçamento (Pix do QR Code e cartão no TEF), pela data do
  // recebimento. Não passa pela gaveta do caixa: é por aqui que se confere quem recebeu o quê.
  const ROTULO_FORMA: Record<string, string> = { pix: 'Pix (QR Code)', cartao_debito: 'Cartão de débito (TEF)', cartao_credito: 'Cartão de crédito (TEF)' }
  const recebidoVendedor = new Map<string, { recebidoPor: string; forma: string; pedidos: number; valor: number }>()
  for (const ped of pedidos) {
    const pg = ped.pagamento as { origem?: string; forma?: string; recebidoEm?: string; recebidoPor?: string; recebidoPorId?: string } | undefined
    if (!pg || pg.origem !== 'vendedor' || ped.status === 'cancelado' || !dentro(pg.recebidoEm, p)) continue
    if (restrito && pg.recebidoPorId !== usuario.id) continue
    const forma = String(pg.forma ?? '')
    const chave = `${pg.recebidoPorId ?? pg.recebidoPor}|${forma}`
    const atual = recebidoVendedor.get(chave) ?? { recebidoPor: String(pg.recebidoPor ?? ''), forma: ROTULO_FORMA[forma] ?? forma, pedidos: 0, valor: 0 }
    atual.pedidos += 1
    atual.valor += num(ped.total)
    recebidoVendedor.set(chave, atual)
  }

  const ordenar = <T extends { valor: number }>(l: T[]) => l.sort((a, b) => b.valor - a.valor)
  const qtdPedidos = lista.length
  const liquido = bruto - devolucoes
  return {
    corpo: {
      periodo: p,
      somenteProprias: restrito,
      totais: {
        pedidos: qtdPedidos,
        itensVendidos: arred(itensVendidos),
        faturamento: arred(bruto),
        descontos: arred(descontos),
        devolucoes: arred(devolucoes),
        liquido: arred(liquido),
        custo: arred(custo),
        margem: arred(bruto - custo),
        margemPercentual: bruto ? arred(((bruto - custo) / bruto) * 100) : 0,
        ticketMedio: qtdPedidos ? arred(bruto / qtdPedidos) : 0,
      },
      porDia: [...porDia.entries()].map(([data, s]) => ({ data, pedidos: s.pedidos, valor: arred(s.valor) })).sort((a, b) => a.data.localeCompare(b.data)),
      porVendedor: ordenar(
        [...porVendedor.entries()].map(([id, s]) => ({
          vendedorId: id,
          nome: nomeVendedor(id),
          pedidos: s.pedidos,
          valor: arred(s.valor),
          devolucoes: arred(s.devolucoes),
          ticketMedio: s.pedidos ? arred(s.valor / s.pedidos) : 0,
        }))
      ),
      porProduto: ordenar(
        [...porProduto.values()].map((x) => ({
          ...x,
          quantidade: arred(x.quantidade),
          valor: arred(x.valor),
          custo: arred(x.custo),
          margem: arred(x.valor - x.custo),
          margemPercentual: x.valor ? arred(((x.valor - x.custo) / x.valor) * 100) : 0,
        }))
      ).slice(0, 100),
      porCliente: ordenar([...porCliente.entries()].map(([nome, s]) => ({ nome, pedidos: s.pedidos, valor: arred(s.valor) }))).slice(0, 50),
      porPagamento: ordenar([...porPagamento.entries()].map(([forma, s]) => ({ forma, pedidos: s.pedidos, valor: arred(s.valor) }))),
      recebidoPeloVendedor: [...recebidoVendedor.values()]
        .map((x) => ({ ...x, valor: arred(x.valor) }))
        .sort((a, b) => a.recebidoPor.localeCompare(b.recebidoPor) || b.valor - a.valor),
      pedidos: lista.sort((a, b) => b.data.localeCompare(a.data) || b.numero.localeCompare(a.numero)),
    },
  }
}

/** Item com o que a tela mostra; motivo = por que não gera comissão ('' = gera). */
type ItemDaVenda = ItemComissao & { nome: string; quantidade: number | null; motivo: string }
/** Uma venda ou uma devolução, com os itens. */
type Movimento = { devolucao: boolean; id: string; numero: string; data: string; cliente: string; itens: ItemDaVenda[] }
type VendasDoVendedor = { movimentos: Movimento[]; itens: ItemComissao[]; pedidos: { id: string; numero: string; data: string; cliente: string; valor: number }[]; devolucoes: ItemComissao[]; valorDevolvido: number }

/**
 * Comissão escolhida na regra de salário do cargo do funcionário (Pessoas › Salários):
 * undefined = o cargo não tem regra de salário; null = "Sem comissão"; senão o id da regra.
 */
export function escolhaComissaoDoCargo(banco: Banco, funcionarioId: string): string | null | undefined {
  const f = colecao(banco, 'funcionarios').find((x) => x.id === funcionarioId)
  if (!f) return undefined
  const regra = regraDoCargo(colecao(banco, 'regrasSalario') as unknown as RegraSalario[], f.cargoId as string | undefined)
  if (!regra) return undefined
  return regra.regraComissaoId || null
}

/**
 * Vendas (itens e devoluções) de cada vendedor no período. A data que conta (pagamento ou
 * fechamento do pedido) é a da regra de comissão do vendedor; sem regra, o pagamento.
 * `aReceber` recebe os pedidos que ainda esperam o pagamento: não são venda, só aparecem como previsão.
 */
function vendasPorVendedor(banco: Banco, config: ConfigComissaoVendas, p: { inicio: string; fim: string }, soDoVendedor?: string, aReceber?: Movimento[]): Map<string, VendasDoVendedor> {
  const momentos = new Map<string, MomentoComissao>()
  const momentoDo = (vendedor: string): MomentoComissao => {
    if (!momentos.has(vendedor)) momentos.set(vendedor, regraEfetiva(config, vendedor, escolhaComissaoDoCargo(banco, vendedor))?.momento ?? 'pago')
    return momentos.get(vendedor)!
  }
  const produtos = colecao(banco, 'produtos')
  // Cliente marcado "Calcula comissão sobre este cliente? Não": a venda conta, mas não paga comissão.
  const clientesSemComissao = new Set(colecao(banco, 'clientes').filter((c) => c.calculaComissao === false).map((c) => String(c.id)))
  const porVendedor = new Map<string, VendasDoVendedor>()
  const acumulado = (v: string) => {
    if (!porVendedor.has(v)) porVendedor.set(v, { movimentos: [], itens: [], pedidos: [], devolucoes: [], valorDevolvido: 0 })
    return porVendedor.get(v)!
  }
  // Produto sem "Gera comissão" ou cliente sem comissão: nunca gera comissão (nem se estiver numa regra).
  const itemComissao = (item: Registro, valor: number, quantidade: number | null, clientePaga: boolean): ItemDaVenda => {
    const prod = acharProdutoDoItem(produtos, item)
    const motivo = !clientePaga ? 'Cliente marcado para não gerar comissão' : !prod ? 'Produto não encontrado no cadastro' : !prod.flagComissao ? 'Produto não gera comissão' : ''
    return { valor, geraComissao: !motivo, produtoId: prod ? String(prod.id) : null, nome: String(item.descricao || prod?.nomeVenda || item.codigo || 'Produto'), quantidade, motivo }
  }
  const itensDoPedido = (ped: Registro): ItemDaVenda[] => {
    const clientePaga = !clientesSemComissao.has(String(ped.clienteId ?? ''))
    return ((ped.itens as Registro[] | undefined) ?? []).map((item) => itemComissao(item, num(item.total), num(item.quantidade) || null, clientePaga))
  }
  const movimento = (ped: Registro, data: string, itens: ItemDaVenda[]): Movimento => ({ devolucao: false, id: String(ped.id), numero: String(ped.numero ?? ''), data, cliente: String(ped.clienteNome ?? ''), itens })
  const pedidos = colecao(banco, 'pedidosVenda')
  for (const ped of pedidos) {
    // Só venda recebida no caixa gera comissão; a regra escolhe só a data (pagamento ou fechamento).
    const recebido = pedidoRecebido(ped)
    if (!recebido && !(aReceber && etapaDoPedido(ped) === 'aguardando_pagamento')) continue
    const vendedor = vendedorDoPedido(banco, ped)
    if (!vendedor || (soDoVendedor && vendedor !== soDoVendedor)) continue
    if (!recebido) {
      const data = diaBrasilia(ped.data)
      // Na regra do pagamento conta quando pagar; na do fechamento, no mês do pedido.
      if (momentoDo(vendedor) === 'pago' || dentro(data, p)) aReceber?.push(movimento(ped, data, itensDoPedido(ped)))
      continue
    }
    const pago = ped.pagamento as { recebidoEm?: string } | undefined
    const dataBase = momentoDo(vendedor) === 'pago' ? (pago ? diaBrasilia(pago.recebidoEm ?? ped.data) : '') : String(ped.data ?? '')
    if (!dentro(dataBase, p)) continue
    const a = acumulado(vendedor)
    const itens = itensDoPedido(ped)
    const valorPedido = itens.reduce((s, i) => s + i.valor, 0)
    a.itens.push(...itens)
    a.movimentos.push(movimento(ped, diaBrasilia(dataBase), itens))
    a.pedidos.push({ id: String(ped.id), numero: String(ped.numero), data: dataBase, cliente: String(ped.clienteNome ?? ''), valor: arred(valorPedido) })
  }
  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (['cancelada', 'solicitada'].includes(String(d.status)) || !dentro(d.data ?? d.createdAt, p)) continue
    const ped = pedidos.find((x) => x.id === d.pedidoId)
    const vendedor = ped ? vendedorDoPedido(banco, ped) : ''
    if (!vendedor || (soDoVendedor && vendedor !== soDoVendedor)) continue
    // Devolução de cliente sem comissão não mexe na comissão (a venda dele também não entrou).
    if (clientesSemComissao.has(String(ped?.clienteId ?? ''))) continue
    // Nem a de pedido que não conta como venda (não pago ou cancelado).
    if (!ped || !pedidoRecebido(ped)) continue
    const a = acumulado(vendedor)
    const itens = itensDevolvidos(ped, d).map(({ item, valor, quantidade }) => itemComissao(item, valor, quantidade, true))
    a.valorDevolvido += itens.reduce((s, i) => s + i.valor, 0)
    a.devolucoes.push(...itens)
    a.movimentos.push({ ...movimento(ped, diaBrasilia(d.data ?? d.createdAt), itens), devolucao: true, id: String(d.id) })
  }
  return porVendedor
}

/**
 * O que foi devolvido, item a item e sem o frete (que não entra na comissão). Devolução antiga,
 * gravada só com o valor: reparte entre os itens do pedido na proporção do que foi vendido.
 */
function itensDevolvidos(ped: Registro, d: Registro): { item: Registro; valor: number; quantidade: number | null }[] {
  const vendidos = (ped.itens as Registro[] | undefined) ?? []
  const devolvidos = d.itens as Registro[] | undefined
  if (Array.isArray(devolvidos)) {
    return devolvidos.map((i) => ({ item: vendidos.find((x) => x.id === i.itemId) ?? i, valor: num(i.total), quantidade: num(i.quantidade) || null }))
  }
  const valor = Math.max(0, num(d.total ?? d.valorTotal) - num(d.valorFrete))
  const totalVendido = vendidos.reduce((s, i) => s + num(i.total), 0)
  return totalVendido > 0 ? vendidos.map((item) => ({ item, valor: (valor * num(item.total)) / totalVendido, quantidade: null })) : []
}

/** Por que o vendedor está sem regra (texto da coluna "Regra"). */
function textoSemRegra(escolha: string | null | undefined): string {
  if (escolha === null) return 'Sem comissão (regra de salário do cargo)'
  if (escolha) return 'A regra de comissão escolhida no cargo foi excluída'
  return 'Nenhuma regra para este vendedor'
}

const mesInteiro = (competencia: string) => {
  const [a, m] = competencia.split('-').map(Number)
  return { inicio: `${competencia}-01`, fim: `${competencia}-${String(new Date(Date.UTC(a, m, 0)).getUTCDate()).padStart(2, '0')}` }
}

/**
 * Desconto de comissão que cada vendedor traz para a competência (lib/vendas/sobra-comissao). É sempre
 * recalculado a partir do primeiro mês, e não um saldo guardado: gerar a folha de novo não desconta
 * duas vezes. Mês com contracheque fechado não é recalculado: vale o que ficou escrito nele, e só a
 * diferença entre o que ele descontou e o que devia ter trazido segue adiante.
 */
export function descontosTrazidos(banco: Banco, config: ConfigComissaoVendas, competencia: string, soDoVendedor?: string): Map<string, number> {
  const saldos = new Map<string, number>()
  if (competencia <= SOBRA_COMISSAO_DESDE) return saldos
  // Daqui a dois anos não há venda nem devolução: o saldo não muda mais, e não há o que recalcular.
  const [ano, m] = hojeBrasilia().split('-')
  const limite = `${Number(ano) + 2}-${m}`
  if (competencia > limite) competencia = limite
  const fechados = colecao(banco, 'contracheques').filter((c) => c.status === 'fechado' && (!soDoVendedor || c.funcionarioId === soDoVendedor))
  for (let mes = SOBRA_COMISSAO_DESDE; mes < competencia; mes = proximaCompetencia(mes)) {
    const vendas = vendasPorVendedor(banco, config, mesInteiro(mes), soDoVendedor)
    const doMes = new Map(fechados.filter((c) => c.competencia === mes).map((c) => [String(c.funcionarioId), c.sobraComissao as SobraComissao | null | undefined]))
    for (const vendedor of new Set([...vendas.keys(), ...saldos.keys(), ...doMes.keys()])) {
      const trazido = saldos.get(vendedor) ?? 0
      const a = vendas.get(vendedor)
      let sobra: number
      if (doMes.has(vendedor)) {
        const escrito = doMes.get(vendedor)
        sobra = arred((escrito?.sobra ?? 0) + trazido - (escrito?.trazido ?? 0))
      } else {
        const calculo = calcularComissaoVendedor(config, vendedor, a?.itens ?? [], a?.devolucoes ?? [], escolhaComissaoDoCargo(banco, vendedor))
        sobra = abaterSobra(calculo.comissaoBruta, trazido, !!calculo.regra).sobra
      }
      if (sobra) saldos.set(vendedor, sobra)
      else saldos.delete(vendedor)
    }
  }
  return saldos
}

/**
 * Comissão do funcionário na competência (AAAA-MM), para o contracheque. Mesmo cálculo de
 * Relatórios › Comissão. regra null = sem comissão no mês (o desconto trazido, se houver, segue adiante).
 */
export function comissaoDoMes(
  banco: Banco,
  funcionarioId: string,
  competencia: string
): SobraComissao & { regra: RegraComissaoNomeada | null; base: number; comissao: number } {
  return contaDoMes(banco, funcionarioId, competencia).resultado
}

function contaDoMes(banco: Banco, funcionarioId: string, competencia: string, aReceber?: Movimento[]) {
  const config = completarConfigComissao(banco.configComissaoVendas as Partial<ConfigComissaoVendas>)
  const escolha = escolhaComissaoDoCargo(banco, funcionarioId)
  const vendas = vendasPorVendedor(banco, config, mesInteiro(competencia), funcionarioId, aReceber).get(funcionarioId)
  const trazido = descontosTrazidos(banco, config, competencia, funcionarioId).get(funcionarioId) ?? 0
  const calculo = calcularComissaoVendedor(config, funcionarioId, vendas?.itens ?? [], vendas?.devolucoes ?? [], escolha)
  const saldo = abaterSobra(calculo.comissaoBruta, trazido, !!calculo.regra)
  // Antes do primeiro mês, o que passava de zero era perdoado: continua assim.
  if (competencia < SOBRA_COMISSAO_DESDE) saldo.sobra = 0
  // Cargo sem regra de salário e sem venda nem desconto no mês (ex.: financeiro): nada de linha "Comissão R$ 0,00".
  const semNada = escolha === undefined && !vendas?.pedidos.length && !saldo.trazido && !saldo.sobra
  const resultado = { ...saldo, regra: semNada ? null : calculo.regra, base: Math.max(0, arred(calculo.baseRegra + calculo.baseEspecial)) }
  return { resultado, calculo, escolha, vendas }
}

/** Comissão de um mês da própria pessoa, venda a venda (janela "Minha comissão" em Orçamentos). Mesmo cálculo do contracheque. */
export function minhaComissao(banco: Banco, pessoaId: string, pedida?: string | null): MinhaComissao {
  const mesAtual = hoje().slice(0, 7)
  const competencia = /^20\d{2}-(0[1-9]|1[0-2])$/.test(pedida ?? '') && pedida! < mesAtual ? pedida! : mesAtual
  const aguardando: Movimento[] = []
  // A previsão é de agora: em mês que já passou não há o que esperar.
  const { resultado, calculo, escolha, vendas } = contaDoMes(banco, pessoaId, competencia, competencia === mesAtual ? aguardando : undefined)
  const { regra } = calculo
  const naOrdem = (x: Movimento, y: Movimento) => x.data.localeCompare(y.data) || Number(x.devolucao) - Number(y.devolucao) || x.numero.localeCompare(y.numero, 'pt-BR', { numeric: true })
  const movimentos = [...(vendas?.movimentos ?? [])].sort(naOrdem)
  aguardando.sort(naOrdem)

  const linha = (m: Movimento, comissoes: number[]): LinhaComissao => ({
    id: m.id,
    numero: m.numero,
    data: m.data,
    cliente: m.cliente,
    valor: arred(m.itens.reduce((s, i) => s + i.valor, 0)),
    base: regra ? arred(m.itens.reduce((s, i) => s + (i.geraComissao ? i.valor : 0), 0)) : 0,
    comissao: arred(comissoes.reduce((s, v) => s + v, 0)),
    itens: m.itens.map((i, n) => ({
      nome: i.nome,
      quantidade: i.quantidade,
      valor: arred(i.valor),
      percentual: regra && i.geraComissao ? (percentualEspecial(regra, i.produtoId) ?? (regra.tipo === 'percentual' ? regra.percentual : null)) : null,
      comissao: comissoes[n],
      motivo: i.motivo || (regra ? '' : 'Sem regra de comissão'),
    })),
  })
  const porItem = comissaoPorItem(regra, movimentos, calculo.comissaoBruta)
  const linhas = movimentos.map((m, n) => ({ devolucao: m.devolucao, linha: linha(m, porItem[n]) }))
  const previsao = comissaoPorItem(regra, [...movimentos, ...aguardando]).slice(movimentos.length)
  // Mais recente primeiro.
  const lista = (devolucao: boolean) => linhas.filter((l) => l.devolucao === devolucao).map((l) => l.linha).reverse()

  return {
    competencia,
    mesAtual,
    comissao: resultado.comissao,
    base: resultado.base,
    regra: regra ? descreverRegra(regra) : '',
    momento: regra?.momento ?? 'pago',
    faixas: regra?.tipo === 'faixas' ? regra.faixas : [],
    baseRegra: calculo.baseRegra,
    semRegra: regra ? '' : textoSemRegra(escolha),
    sobra: { comissaoDoMes: resultado.comissaoDoMes, trazido: resultado.trazido, sobra: resultado.sobra },
    contrachequeFechado: colecao(banco, 'contracheques').some((c) => c.status === 'fechado' && c.competencia === competencia && c.funcionarioId === pessoaId),
    vendas: lista(false),
    devolucoes: lista(true),
    aReceber: aguardando.map((m, n) => linha(m, previsao[n])).reverse(),
  }
}

/** O mesmo, ou null quando não há comissão no mês. */
export function comissaoDoFuncionario(
  banco: Banco,
  funcionarioId: string,
  competencia: string
): { regra: RegraComissaoNomeada; base: number; comissao: number } | null {
  const r = comissaoDoMes(banco, funcionarioId, competencia)
  return r.regra ? { regra: r.regra, base: r.base, comissao: r.comissao } : null
}

function relatorioComissao(banco: Banco, query: URLSearchParams, usuario: Registro): Resposta {
  const p = periodo(query)
  const config = completarConfigComissao(banco.configComissaoVendas as Partial<ConfigComissaoVendas>)
  const restrito = ehVendedorRestrito(banco, usuario, 'pedidos-venda')
  const funcionarios = colecao(banco, 'funcionarios')
  const so = restrito ? String(usuario.id) : undefined
  const porVendedor = vendasPorVendedor(banco, config, p, so)
  // O valor trazido é do mês: só entra quando o período é um mês só, a partir do dia 1º.
  const mes = p.inicio.slice(0, 7)
  const umMes = p.inicio.endsWith('-01') && p.fim.slice(0, 7) === mes
  const trazidos = umMes ? descontosTrazidos(banco, config, mes, so) : new Map<string, number>()
  for (const v of trazidos.keys()) if (!porVendedor.has(v)) porVendedor.set(v, { movimentos: [], itens: [], pedidos: [], devolucoes: [], valorDevolvido: 0 })
  const vendedores = [...porVendedor.entries()].map(([vendedorId, a]) => {
    const escolha = escolhaComissaoDoCargo(banco, vendedorId)
    const calculo = calcularComissaoVendedor(config, vendedorId, a.itens, a.devolucoes, escolha)
    const saldo = umMes && mes >= SOBRA_COMISSAO_DESDE ? abaterSobra(calculo.comissaoBruta, trazidos.get(vendedorId) ?? 0, !!calculo.regra) : null
    return {
      vendedorId,
      nome: String(funcionarios.find((f) => f.id === vendedorId)?.nome ?? vendedorId),
      quantidadePedidos: a.pedidos.length,
      vendas: arred(a.pedidos.reduce((s, x) => s + x.valor, 0)),
      devolucoes: arred(a.valorDevolvido),
      baseRegra: calculo.baseRegra,
      baseEspecial: calculo.baseEspecial,
      comissao: saldo?.comissao ?? calculo.comissao,
      sobraComissao: saldo && { comissaoDoMes: saldo.comissaoDoMes, trazido: saldo.trazido, sobra: saldo.sobra },
      contrachequeFechado: umMes && colecao(banco, 'contracheques').some((c) => c.status === 'fechado' && c.competencia === mes && c.funcionarioId === vendedorId),
      baseSemComissao: calculo.baseSemComissao,
      regra: calculo.regra
        ? `${calculo.regra.nome}: ${descreverRegra(calculo.regra)} · conta ${calculo.regra.momento === 'pago' ? 'quando o cliente paga' : 'quando o pedido é fechado'}${escolha ? ' (regra de salário do cargo)' : ''}`
        : textoSemRegra(escolha),
      pedidos: a.pedidos.sort((x, y) => x.data.localeCompare(y.data)),
    }
  })
  vendedores.sort((a, b) => b.vendas - a.vendas)
  return {
    corpo: {
      periodo: p,
      config: { regras: config.regras.length },
      descontoTrazidoIncluido: umMes && mes >= SOBRA_COMISSAO_DESDE,
      vendedores,
      totais: {
        vendas: arred(vendedores.reduce((s, v) => s + v.vendas, 0)),
        comissao: arred(vendedores.reduce((s, v) => s + v.comissao, 0)),
      },
    },
  }
}

function relatorioEstoque(banco: Banco): Resposta {
  const d = hoje()
  const ha = (dias: number) => {
    const x = new Date()
    x.setDate(x.getDate() - dias)
    return `${x.getFullYear()}-${dois(x.getMonth() + 1)}-${dois(x.getDate())}`
  }
  const de30 = ha(30)
  const de90 = ha(90)
  const vendidos30 = new Map<string, number>()
  const vendidos90 = new Map<string, number>()
  const produtos = colecao(banco, 'produtos')
  for (const ped of colecao(banco, 'pedidosVenda')) {
    if (!pedidoRecebido(ped)) continue
    const data = String(ped.data ?? '')
    if (data < de90) continue
    for (const item of (ped.itens as Registro[] | undefined) ?? []) {
      const prod = acharProdutoDoItem(produtos, item)
      if (!prod) continue
      const id = String(prod.id)
      vendidos90.set(id, (vendidos90.get(id) ?? 0) + num(item.quantidade))
      if (data >= de30) vendidos30.set(id, (vendidos30.get(id) ?? 0) + num(item.quantidade))
    }
  }
  const linhas = produtos
    .filter((p) => p.ativo !== false && p.controlaEstoque !== false)
    .map((p) => {
      const s = saldosDoProduto(banco, String(p.id))
      const custo = num(p.precoCusto)
      const venda = num(p.precoVenda)
      const v30 = vendidos30.get(String(p.id)) ?? 0
      const v90 = vendidos90.get(String(p.id)) ?? 0
      const mediaDia = v30 / 30
      const cobertura = mediaDia > 0 ? Math.floor(s.qtdDisponivel / mediaDia) : null
      const situacao =
        s.qtdFisica <= 0 ? 'zerado' : v90 === 0 ? 'sem_giro' : cobertura != null && cobertura < 7 ? 'cobertura_baixa' : 'ok'
      return {
        id: String(p.id),
        sku: String(p.sku ?? ''),
        nome: String(p.nomeVenda ?? ''),
        unidade: String(p.unidade ?? 'UN'),
        fisico: s.qtdFisica,
        reservado: s.qtdReservada,
        disponivel: s.qtdDisponivel,
        custo,
        venda,
        valorCusto: arred(s.qtdFisica * custo),
        valorVenda: arred(s.qtdFisica * venda),
        vendidos30: v30,
        coberturaDias: cobertura,
        situacao,
        curva: '' as 'A' | 'B' | 'C' | '',
      }
    })
  // Curva ABC pelo valor em estoque (custo): A = 80% do valor, B = próximos 15%, C = resto.
  const totalCusto = linhas.reduce((s, l) => s + Math.max(0, l.valorCusto), 0)
  let acumulado = 0
  for (const l of [...linhas].sort((a, b) => b.valorCusto - a.valorCusto)) {
    acumulado += Math.max(0, l.valorCusto)
    const fracao = totalCusto ? acumulado / totalCusto : 1
    l.curva = l.valorCusto <= 0 ? 'C' : fracao <= 0.8 ? 'A' : fracao <= 0.95 ? 'B' : 'C'
  }
  linhas.sort((a, b) => b.valorCusto - a.valorCusto)
  return {
    corpo: {
      data: d,
      linhas,
      totais: {
        produtos: linhas.length,
        valorCusto: arred(linhas.reduce((s, l) => s + l.valorCusto, 0)),
        valorVenda: arred(linhas.reduce((s, l) => s + l.valorVenda, 0)),
        zerados: linhas.filter((l) => l.situacao === 'zerado').length,
        semGiro: linhas.filter((l) => l.situacao === 'sem_giro').length,
        coberturaBaixa: linhas.filter((l) => l.situacao === 'cobertura_baixa').length,
      },
    },
  }
}
