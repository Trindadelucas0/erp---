/**
 * Títulos (contas a pagar e a receber) lançados e editados pela tela.
 *
 * A tela manda só os dados do título (pessoa, plano, documento, vencimento, valores). O estado
 * financeiro — situação, saldo, valor pago e baixas — é do sistema: nasce aqui e só muda pela
 * baixa (lib/servidor/baixas.ts), pelo caixa ou pela conciliação. Sem isso, um título lançado à
 * mão ficava sem situação e não aparecia para dar baixa, e uma edição podia trocar o saldo.
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { proximoCodigo } from '@/lib/servidor/financeiro-vendas'
import { contaEhDoCliente, contemTexto, FORMA_NAO_INFORMADA, formaDoTitulo, SITUACAO_EM_ABERTO } from '@/lib/contas-a-receber'

export const COLECOES_DE_TITULO = new Set(['contasAPagar', 'contasAReceber'])

/** Campos que a tela não grava: quem cuida é a baixa, o caixa e a conciliação. */
const CAMPOS_DO_SISTEMA = [
  'codigo',
  'codigoExibicao',
  'status',
  'saldoDevedor',
  'valorLiquido',
  'valorPagoPrincipal',
  'totalJurosBaixas',
  'totalMultaBaixas',
  'baixas',
  'origem',
  'origemId',
  'cartao',
  'formaPagamento',
  'boleto',
  'contatosCobranca',
  'pessoa',
  'planoFinanceiro',
]

const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => Number(v) || 0

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Tira do que a tela mandou os campos que são do sistema. */
export function tirarCamposDoSistema(corpo: Record<string, unknown>) {
  for (const campo of CAMPOS_DO_SISTEMA) delete corpo[campo]
}

function pessoaDoTitulo(banco: Banco, pessoaId: unknown) {
  if (!pessoaId) return null
  for (const nome of ['fornecedores', 'clientes', 'funcionarios', 'transportadoras', 'adquirentes']) {
    const p = colecao(banco, nome).find((x) => x.id === pessoaId)
    if (p) {
      return {
        id: String(p.id),
        nome: String(p.razaoSocial ?? p.nome ?? ''),
        nomeFantasia: (p.nomeFantasia as string) ?? null,
        documento: ((p.cnpj ?? p.cpf ?? null) as string | null) ?? null,
      }
    }
  }
  return null
}

function planoDoTitulo(banco: Banco, planoId: unknown) {
  const p = planoId ? colecao(banco, 'planosFinanceiros').find((x) => x.id === planoId) : undefined
  return p ? { id: p.id, codigo: p.codigo, nome: p.nome } : null
}

const liquido = (t: Registro) => arred(num(t.valorTotal) - num(t.valorDesconto))

function situacaoPeloSaldo(t: Registro): string {
  if (num(t.saldoDevedor) <= 0.004) return 'pago'
  return num(t.valorPagoPrincipal) > 0 ? 'parcial' : 'aberto'
}

/** Título novo lançado pela tela: nasce em aberto, com código, saldo e os dados da pessoa e do plano. */
export function completarTituloNovo(banco: Banco, nomeColecao: string, novo: Registro) {
  const codigo = proximoCodigo(banco, colecao(banco, nomeColecao), nomeColecao === 'contasAPagar' ? 'CP' : 'CR')
  Object.assign(novo, {
    codigo,
    codigoExibicao: codigo,
    origem: 'manual',
    pessoa: pessoaDoTitulo(banco, novo.pessoaId),
    planoFinanceiro: planoDoTitulo(banco, novo.planoFinanceiroId),
    dataCadastro: novo.dataCadastro ?? hojeLocal(),
    status: 'aberto',
    valorLiquido: liquido(novo),
    saldoDevedor: liquido(novo),
    valorPagoPrincipal: 0,
    totalJurosBaixas: 0,
    totalMultaBaixas: 0,
    parcelas: [],
    baixas: [],
  })
}

/** Por que este título não pode ser editado com estes dados ('' = pode). Chamar antes de gravar. */
export function travaDaEdicaoDoTitulo(atual: Registro, corpo: Record<string, unknown>): string {
  const nome = String(atual.codigo ?? 'Este título')
  if (atual.status === 'cancelado') return `${nome} está cancelado e não pode ser alterado.`
  const novoLiquido = arred(num(corpo.valorTotal ?? atual.valorTotal) - num(corpo.valorDesconto ?? atual.valorDesconto))
  if (novoLiquido === liquido(atual)) return ''
  if (novoLiquido <= 0) return 'O valor do título, menos o desconto, precisa ser maior que zero.'
  const pago = num(atual.valorPagoPrincipal)
  if (novoLiquido < pago - 0.004) {
    return `${nome} já tem R$ ${pago.toFixed(2).replace('.', ',')} pagos: o valor não pode ficar menor que isso. Estorne a baixa antes de reduzir o valor.`
  }
  return ''
}

/** Depois de gravar a edição: refaz o saldo e a situação se o valor mudou, e os dados da pessoa e do plano. */
export function ajustarTituloEditado(banco: Banco, titulo: Registro, liquidoAntes: number) {
  if (liquido(titulo) !== liquidoAntes) {
    titulo.valorLiquido = liquido(titulo)
    titulo.saldoDevedor = arred(Math.max(0, liquido(titulo) - num(titulo.valorPagoPrincipal)))
    titulo.status = situacaoPeloSaldo(titulo)
  }
  // Títulos do sistema (cartão, crédito) guardam a pessoa pelo próprio fluxo: só troca se achar o cadastro.
  titulo.pessoa = pessoaDoTitulo(banco, titulo.pessoaId) ?? titulo.pessoa ?? null
  titulo.planoFinanceiro = planoDoTitulo(banco, titulo.planoFinanceiroId) ?? titulo.planoFinanceiro ?? null
}

export const liquidoDoTitulo = liquido

// ─── Filtros da lista de títulos ─────────────────────────────────────────────

/** Parâmetros que esta lista entende (o filtro genérico, por igualdade exata, não vê nenhum deles). */
export const FILTROS_DE_TITULO = ['pessoaId', 'vencimentoDe', 'vencimentoAte', 'codigo', 'numeroDocumento', 'valorMin', 'valorMax', 'forma', 'cartaoId', 'situacao']

/**
 * Filtra títulos pelos campos da tela: cliente (inclui parcelas de cartão das vendas dele),
 * período de vencimento, código e documento por parte do texto, faixa de valor, forma de
 * recebimento e cartão.
 */
export function filtrarTitulos(lista: Registro[], params: URLSearchParams): Registro[] {
  const texto = (chave: string) => (params.get(chave) ?? '').trim()
  const numero = (chave: string) => (texto(chave) ? Number(texto(chave).replace(',', '.')) : null)
  const pessoaId = texto('pessoaId')
  const de = texto('vencimentoDe').slice(0, 10)
  const ate = texto('vencimentoAte').slice(0, 10)
  const codigo = texto('codigo')
  const documento = texto('numeroDocumento')
  const valorMin = numero('valorMin')
  const valorMax = numero('valorMax')
  const forma = texto('forma')
  const cartaoId = texto('cartaoId')
  // "Em aberto" junta aberto e parcial (o filtro genérico só sabe comparar um status).
  const emAberto = texto('situacao') === SITUACAO_EM_ABERTO
  return lista.filter((t) => {
    if (emAberto && t.status !== 'aberto' && t.status !== 'parcial') return false
    if (pessoaId && !contaEhDoCliente(t, pessoaId)) return false
    const vencimento = String(t.vencimento ?? '').slice(0, 10)
    if (de && !(vencimento && vencimento >= de)) return false
    if (ate && !(vencimento && vencimento <= ate)) return false
    if (codigo && !contemTexto(t.codigoExibicao ?? t.codigo, codigo) && !contemTexto(t.codigo, codigo)) return false
    if (documento && !contemTexto(t.numeroDocumento, documento)) return false
    if (valorMin != null && Number.isFinite(valorMin) && num(t.valorTotal) < valorMin) return false
    if (valorMax != null && Number.isFinite(valorMax) && num(t.valorTotal) > valorMax) return false
    if (forma) {
      const doTitulo = formaDoTitulo(t)
      if (forma === FORMA_NAO_INFORMADA ? doTitulo !== null : doTitulo !== forma) return false
    }
    if (cartaoId && (t.cartao as { cartaoId?: unknown } | null | undefined)?.cartaoId !== cartaoId) return false
    return true
  })
}

/** Filtros da aba Recebimentos: período do pagamento e busca por código, documento, pagador ou cliente. */
export function filtrarBaixas<T extends Record<string, unknown>>(baixas: T[], params: URLSearchParams): T[] {
  const de = (params.get('pagoEmDe') ?? '').slice(0, 10)
  const ate = (params.get('pagoEmAte') ?? '').slice(0, 10)
  const q = (params.get('q') ?? '').trim()
  return baixas.filter((b) => {
    const dia = String(b.pagoEm ?? '').slice(0, 10)
    if (de && !(dia && dia >= de)) return false
    if (ate && !(dia && dia <= ate)) return false
    if (!q) return true
    const pessoa = b.pessoa as { nome?: unknown; nomeFantasia?: unknown } | null | undefined
    const cartao = b.cartao as { clienteNome?: unknown } | null | undefined
    return [b.codigo, b.codigoExibicao, b.numeroDocumento, pessoa?.nome, pessoa?.nomeFantasia, cartao?.clienteNome].some((v) => contemTexto(v, q))
  })
}

/** Título com baixa valendo não se exclui: some o histórico do que foi pago. */
export function travaDaExclusaoDoTitulo(atual: Registro): string {
  const baixas = (atual.baixas as { canceladaEm?: string | null }[] | undefined) ?? []
  if (baixas.some((b) => !b.canceladaEm)) {
    return `${atual.codigo ?? 'Este título'} tem baixa registrada e não pode ser excluído. Estorne a baixa antes.`
  }
  return ''
}
