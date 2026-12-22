/**
 * Regras de negócio do cargo (fase 4 dos acessos), usadas na tela e no servidor:
 *  - limites de valor (alçadas): pagar conta, aprovar pedido de compra e estornar baixa;
 *  - escopo de dados: "só os meus" ou "todos" nas telas que sabem quem é o dono do registro;
 *  - avisos de separação de funções: um cargo que junta funções que deveriam ficar com
 *    pessoas diferentes (só aviso, não bloqueia).
 * O desconto máximo continua em lib/descontos.
 */
import { permitidasDoCargo, rotuloPermitida, type AcessoGravado } from '@/lib/permissoes'
import { lerNumeroBr } from '@/lib/numero-brasileiro'

const formatarMoeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

// ─── Limites de valor ────────────────────────────────────────────────────────

export type CampoLimite = 'pagamento' | 'pedidoCompra' | 'estorno'
/** Valor em reais; null (ou ausente) = sem limite. */
export type LimitesCargo = Partial<Record<CampoLimite, number | null>>

export const LIMITES_VALOR: readonly { campo: CampoLimite; rotulo: string; descricao: string }[] = [
  {
    campo: 'pagamento',
    rotulo: 'Valor máximo de conta a pagar que pode dar baixa (R$)',
    descricao: 'Vale pelo valor total da conta, mesmo que a baixa seja parcial. Conta acima disso, só alguém com limite maior paga.',
  },
  {
    campo: 'pedidoCompra',
    rotulo: 'Valor máximo de pedido de compra que pode aprovar (R$)',
    descricao: 'Conferido na aprovação, quando a compra fica comprometida (precisa de “Aprovar pedido de compra” nas permissões). O rascunho pode ser montado com qualquer valor.',
  },
  {
    campo: 'estorno',
    rotulo: 'Valor máximo de estorno (cancelar baixa) (R$)',
    descricao: 'Vale para contas a pagar e a receber, pelo valor da baixa que será cancelada.',
  },
]

const ROTULO_CURTO: Record<CampoLimite, string> = {
  pagamento: 'Baixa de conta a pagar',
  pedidoCompra: 'Aprovar pedido de compra',
  estorno: 'Estorno de baixa',
}

/** Limite do cargo para o campo; null = sem limite. Valor inválido gravado direto vale como 0 (o mais seguro). */
export function limiteDoCargoPara(cargo: { limites?: LimitesCargo | null; acesso?: { administrador?: boolean } | null } | null | undefined, campo: CampoLimite): number | null {
  if (cargo?.acesso?.administrador) return null
  const valor = cargo?.limites?.[campo]
  if (valor == null) return null
  return typeof valor === 'number' && Number.isFinite(valor) && valor >= 0 ? valor : 0
}

export function passaDoLimiteValor(valor: number, limite: number | null): boolean {
  return limite != null && valor > limite + 0.005
}

export function textoLimiteValor(limite: number | null | undefined): string {
  return limite == null ? 'sem limite' : `até ${formatarMoeda(limite)}`
}

/** Mensagem de recusa quando passa do limite. */
export function mensagemLimite(campo: CampoLimite, valor: number, limite: number): string {
  return `${ROTULO_CURTO[campo]} de ${formatarMoeda(valor)} passa do limite do seu cargo (${formatarMoeda(limite)}). Peça a alguém com limite maior.`
}

/** Converte o texto do campo (aceita "1.234,56" e "1234.56"). Em branco = sem limite. */
export function lerValorLimite(texto: string): { valor: number | null; erro: string } {
  const limpo = texto.trim().replace(/^R\$\s*/i, '')
  if (!limpo) return { valor: null, erro: '' }
  const valor = lerNumeroBr(limpo)
  if (valor == null || valor < 0 || Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6) return { valor: null, erro: 'Digite um valor em reais, como 5000 ou 5.000,00.' }
  return { valor, erro: '' }
}

export function valorParaTexto(valor: number | null | undefined): string {
  return valor == null ? '' : valor.toFixed(2).replace('.', ',')
}

/** Normaliza o que vem da tela/API: só os campos conhecidos, números ≥ 0 ou null. */
export function normalizarLimites(bruto: unknown): LimitesCargo {
  const origem = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const saida: LimitesCargo = {}
  for (const { campo } of LIMITES_VALOR) {
    const v = origem[campo]
    saida[campo] = typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v * 100) / 100 : null
  }
  return saida
}

// ─── Escopo de dados ─────────────────────────────────────────────────────────

export type Escopo = 'meus' | 'todos'
export type EscopoCargo = Partial<Record<string, Escopo>>

/** Telas em que o registro sabe quem é o dono (o vendedor). */
export const TELAS_COM_ESCOPO: readonly { chave: string; rotulo: string; descricao: string }[] = [
  {
    chave: 'orcamentos',
    rotulo: 'Orçamentos',
    descricao: 'Só os meus: vê, abre e altera só os orçamentos em que é o vendedor, e o orçamento novo fica no nome dele. Os dos outros aparecem só na busca para copiar.',
  },
  {
    chave: 'pedidos-venda',
    rotulo: 'Pedidos de venda',
    descricao: 'Só os meus: vê e abre só os pedidos em que é o vendedor. Vale também para os últimos preços do cliente e para os relatórios de vendas e de comissão.',
  },
]

export const ROTULO_ESCOPO: Record<Escopo, string> = { meus: 'Só os meus', todos: 'Todos' }

/**
 * Escopo do cargo numa tela. Cargo que ainda não escolheu (sem `escopo` gravado) segue a regra
 * de antes desta opção: cargo com "vendedor" no nome vê só os seus; os outros veem todos.
 */
export function escopoDoCargo(
  cargo: { nome?: unknown; escopo?: EscopoCargo | null; acesso?: { administrador?: boolean } | null } | null | undefined,
  tela: string
): Escopo {
  if (!cargo || cargo.acesso?.administrador) return 'todos'
  const escolhido = cargo.escopo?.[tela]
  if (escolhido === 'meus' || escolhido === 'todos') return escolhido
  return /vendedor/i.test(String(cargo.nome ?? '')) ? 'meus' : 'todos'
}

export function normalizarEscopo(bruto: unknown): EscopoCargo {
  const origem = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const saida: EscopoCargo = {}
  for (const { chave } of TELAS_COM_ESCOPO) saida[chave] = origem[chave] === 'meus' ? 'meus' : 'todos'
  return saida
}

/** Escopo de todas as telas do cargo, já com a regra de partida aplicada (para a tela do cargo). */
export function escopoCompletoDoCargo(cargo: Parameters<typeof escopoDoCargo>[0]): EscopoCargo {
  return Object.fromEntries(TELAS_COM_ESCOPO.map(({ chave }) => [chave, escopoDoCargo(cargo, chave)]))
}

/** Dono do orçamento ou do pedido de venda. */
export function donoDoRegistro(r: { vendedorId?: unknown; criadoPor?: unknown } | null | undefined): string {
  return String(r?.vendedorId || r?.criadoPor || '')
}

// ─── Separação de funções ────────────────────────────────────────────────────

export type ConflitoFuncoes = { id: string; texto: string; risco: string; lado1: string[]; lado2: string[] }

export const CONFLITOS_FUNCOES: readonly ConflitoFuncoes[] = [
  {
    id: 'fornecedor-pagamento',
    texto: 'Cadastrar ou editar fornecedor e dar baixa em contas a pagar',
    risco: 'A mesma pessoa poderia criar um fornecedor e pagar a ele.',
    lado1: ['fornecedores/create', 'fornecedores/edit'],
    lado2: ['contas-a-pagar/baixar'],
  },
  {
    id: 'caixa-estorno',
    texto: 'Receber pagamento no caixa e estornar baixa em contas a receber',
    risco: 'A mesma pessoa poderia receber e depois cancelar o recebimento.',
    lado1: ['receber-pagamento/create'],
    lado2: ['contas-a-receber/estornar'],
  },
  {
    id: 'cliente-aprovacao',
    texto: 'Criar cliente e aprovar cliente',
    risco: 'A mesma pessoa poderia cadastrar e aprovar o próprio cliente.',
    lado1: ['clientes/create'],
    lado2: ['clientes-aprovacao/approve'],
  },
  {
    id: 'compra-entrada',
    texto: 'Criar pedido de compra e dar entrada na nota',
    risco: 'A mesma pessoa poderia comprar e confirmar o recebimento da própria compra.',
    lado1: ['pedidos-compra/create'],
    lado2: ['entrada-notas/dar-entrada'],
  },
  {
    id: 'ajuste-contagem',
    texto: 'Ajustar estoque e fazer a contagem de entrada',
    risco: 'A mesma pessoa poderia contar a mercadoria e acertar o estoque para bater.',
    lado1: ['estoque/edit'],
    lado2: ['contagens/edit'],
  },
]

/** Conflitos que uma lista do permitido junta (cada um com o que, de cada lado, causou o aviso). */
export function conflitosDasPermitidas(permitidas: readonly string[]): { conflito: ConflitoFuncoes; de: string[]; com: string[] }[] {
  const tem = new Set(permitidas)
  return CONFLITOS_FUNCOES.flatMap((conflito) => {
    const de = conflito.lado1.filter((c) => tem.has(c))
    const com = conflito.lado2.filter((c) => tem.has(c))
    return de.length && com.length ? [{ conflito, de: de.map(rotuloPermitida), com: com.map(rotuloPermitida) }] : []
  })
}

/** Conflitos do cargo. O Administrador pode tudo: o aviso não se aplica. */
export function conflitosDoCargo(acesso: AcessoGravado | null | undefined) {
  if (!acesso || acesso.administrador) return []
  return conflitosDasPermitidas(permitidasDoCargo(acesso))
}
