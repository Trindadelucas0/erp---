/**
 * Modo homologação: os funcionários usam o sistema no dia a dia para testar, sem dinheiro de verdade.
 *
 * Ligado (só o Administrador, em Configurações › Homologação):
 *  - Pix por QR Code não vai ao banco: o QR é de teste e quem recebe confirma pelo botão
 *    "Confirmar Pix (homologação)" (lib/servidor/pix-cobranca.ts);
 *  - cartão passa pelo simulador de TEF e o link de cartão pelo simulador de link;
 *  - boleto sai de teste, sem registro no banco;
 *  - o ponto aceita o leitor simulado.
 *
 * Ao ligar, o sistema guarda uma cópia inteira dos dados. Ao encerrar, vendas, financeiro, compras e
 * estoque voltam ao que eram nessa cópia. Todo o resto fica como está: cadastros (clientes, produtos,
 * cargos…), configurações, ponto e folha.
 *
 *   GET  /configuracoes/homologacao            → situação (e, para o Administrador, o que o encerramento apaga)
 *   POST /configuracoes/homologacao/ligar      → Administrador, com senha
 *   POST /configuracoes/homologacao/encerrar   → Administrador, com senha
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { normalizarConfiguracaoTef, type ConfiguracaoTef } from '@/lib/financeiro/tef'
import { alterarBanco, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { alinharEnderecosDaCopia } from '@/lib/servidor/migracao-enderecos'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

export type EstadoHomologacao = {
  ativo: boolean
  ligadoEm?: string
  ligadoPor?: string
  encerradoEm?: string
  encerradoPor?: string
  /** O que o último encerramento apagou, por lista. */
  apagado?: { lista: string; rotulo: string; apagados: number }[]
}

export function estadoHomologacao(banco: Banco): EstadoHomologacao {
  const e = banco.homologacao as EstadoHomologacao | undefined
  return e && typeof e === 'object' ? { ...e, ativo: e.ativo === true } : { ativo: false }
}

/** O sistema está em homologação: nada de banco, adquirente ou cobrança de verdade. */
export function modoHomologacao(banco: Banco): boolean {
  return estadoHomologacao(banco).ativo
}

/** TEF que vale agora: em homologação, sempre o simulador (aprova sem cobrar o cartão). */
export function configuracaoTefEfetiva(banco: Banco): ConfiguracaoTef {
  const salva = normalizarConfiguracaoTef(banco.configuracaoTef)
  return modoHomologacao(banco) ? { ...salva, ativo: true, provedor: 'simulador', permitirContingencia: true } : salva
}

// ─── O que volta no encerramento ─────────────────────────────────────────────

/**
 * Listas de movimento que voltam ao que eram na cópia, com o nome que a tela mostra. O que não está
 * aqui fica como está (cadastros, configurações, ponto, folha, histórico) — na dúvida, não se apaga.
 * Os números de orçamento, pedido e nota (banco.contadores) também ficam: continuam de onde pararam,
 * para nunca repetir um número já usado na fase.
 */
export const LISTAS_QUE_VOLTAM: Readonly<Record<string, string>> = {
  // Vendas
  orcamentos: 'orçamentos',
  pedidosVenda: 'pedidos de venda',
  devolucoesVenda: 'devoluções de venda',
  notasFiscais: 'notas fiscais',
  pixCobrancas: 'cobranças Pix',
  linksCartao: 'links de cartão',
  linksCartaoSimulador: 'links de cartão (simulador)',
  turnosCaixa: 'turnos de caixa',
  // Financeiro
  contasAReceber: 'contas a receber',
  contasAPagar: 'contas a pagar',
  movimentacoesFinanceiras: 'movimentações financeiras',
  conciliacoesBancarias: 'conciliações bancárias',
  extratosBancarios: 'extratos importados',
  linhasExtrato: 'linhas de extrato',
  // Compras e logística
  pedidosCompra: 'pedidos de compra',
  recebimentosCompra: 'entradas de nota',
  creditosFornecedor: 'créditos de fornecedor',
  pendenciasFornecedor: 'pendências com fornecedor',
  contagensEntrada: 'contagens de entrada',
  requisicoes: 'requisições',
  missoesSeparacao: 'missões de separação',
  interrupcoesLogistica: 'interrupções da logística',
  cargas: 'cargas de entrega',
  chamadasLogistica: 'chamadas da logística',
  // Estoque
  movimentosEstoque: 'movimentos de estoque',
  movimentosEndereco: 'movimentos de endereço',
  saldosEndereco: 'saldos por endereço',
  ajustesInventario: 'ajustes de inventário',
  saidasAvaria: 'saídas da avaria',
}

export type LinhaDoResumo = { lista: string; rotulo: string; apagados: number }

const lista = (banco: Banco, chave: string): Registro[] => (Array.isArray(banco[chave]) ? (banco[chave] as Registro[]) : [])

/** O que o encerramento apaga: registros criados depois da cópia, por lista. */
export function resumoDoEncerramento(atual: Banco, inicio: Banco): LinhaDoResumo[] {
  const linhas: LinhaDoResumo[] = []
  for (const [chave, rotulo] of Object.entries(LISTAS_QUE_VOLTAM)) {
    const antes = new Set(lista(inicio, chave).map((r) => r?.id))
    const apagados = lista(atual, chave).filter((r) => !antes.has(r?.id)).length
    if (apagados) linhas.push({ lista: chave, rotulo, apagados })
  }
  return linhas.sort((a, b) => b.apagados - a.apagados)
}

/**
 * Volta os movimentos ao que eram na cópia e mantém todo o resto. O saldo de estoque de cada produto
 * volta ao da cópia, e o custo também, se mudou por entrada de nota (produto cadastrado na fase fica com saldo zero).
 */
export function aplicarEncerramento(atual: Banco, inicio: Banco, quem: string, agora = new Date().toISOString()): LinhaDoResumo[] {
  const resumo = resumoDoEncerramento(atual, inicio)
  // Custo mudado por entrada de nota do teste volta ao da cópia; custo editado à mão no cadastro fica.
  const movimentosDeAntes = new Set(lista(inicio, 'movimentosEstoque').map((m) => m?.id))
  const compradosNoTeste = new Set(lista(atual, 'movimentosEstoque').filter((m) => m?.tipoMovimento === 'compra' && !movimentosDeAntes.has(m.id)).map((m) => m.produtoId))
  // Frete de CT-e lançado no teste sobre compra de antes dele também mudou o custo.
  const fretes = (banco: Banco) => lista(banco, 'recebimentosCompra').flatMap((r) => ((r?.fretes as { cteId: string; produtoIds?: string[] }[] | undefined) ?? []).map((f) => ({ marca: `${r.id}|${f.cteId}`, produtoIds: f.produtoIds ?? [] })))
  const fretesDeAntes = new Set(fretes(inicio).map((f) => f.marca))
  for (const f of fretes(atual)) if (!fretesDeAntes.has(f.marca)) for (const id of f.produtoIds) compradosNoTeste.add(id)
  for (const chave of Object.keys(LISTAS_QUE_VOLTAM)) {
    if (chave in inicio) atual[chave] = inicio[chave]
    else delete atual[chave]
  }
  const produtosDeAntes = new Map(lista(inicio, 'produtos').map((p) => [p.id, p]))
  for (const p of lista(atual, 'produtos')) {
    const antes = produtosDeAntes.get(p.id)
    if (!antes || !compradosNoTeste.has(p.id)) continue
    for (const campo of ['precoCusto', 'ultimoCustoCompra']) {
      if (antes[campo] === undefined) delete p[campo]
      else p[campo] = antes[campo]
    }
  }
  const saldoAntes = new Map(lista(inicio, 'produtos').map((p) => [p.id, p.estoque]))
  for (const p of lista(atual, 'produtos')) {
    if (saldoAntes.has(p.id)) {
      if (saldoAntes.get(p.id) === undefined) delete p.estoque
      else p.estoque = saldoAntes.get(p.id)
    } else if ('estoque' in p) p.estoque = 0
  }
  // Notas de compra trazidas da Focus são reais: a entrada feita no teste some, e a nota volta para a fila
  // da busca automática, que a coloca de novo em Em análise (lib/servidor/focus-notas-recebidas.ts).
  const entradas = new Set(lista(atual, 'recebimentosCompra').map((r) => r?.id))
  for (const n of lista(atual, 'notasFocusRecebidas')) {
    if (n.status !== 'importada' || entradas.has(String(n.recebimentoId))) continue
    n.status = 'aguardando'
    delete n.recebimentoId
    delete n.proximaTentativaEm
  }
  const anterior = estadoHomologacao(atual)
  // O que foi apagado fica registrado: a tela mostra depois, mesmo recarregada.
  atual.homologacao = { ativo: false, ligadoEm: anterior.ligadoEm, ligadoPor: anterior.ligadoPor, encerradoEm: agora, encerradoPor: quem, apagado: resumo }
  return resumo
}

// ─── Cópias em arquivo (dados/backups) ───────────────────────────────────────

const DIRETORIO = path.join(process.cwd(), 'dados', 'backups')
export const COPIA_DO_INICIO = 'homologacao-inicio.json'

/** Onde as cópias ficam. Os testes trocam por memória. */
export const copiasDaHomologacao = {
  async gravar(nome: string, texto: string): Promise<void> {
    await fs.mkdir(DIRETORIO, { recursive: true })
    const temporario = path.join(DIRETORIO, `${nome}.tmp`)
    await fs.writeFile(temporario, texto, 'utf8')
    await fs.rename(temporario, path.join(DIRETORIO, nome))
  },
  async ler(nome: string): Promise<string | null> {
    try {
      return await fs.readFile(path.join(DIRETORIO, nome), 'utf8')
    } catch {
      return null
    }
  },
}

async function copiaDoInicio(): Promise<Banco | null> {
  const texto = await copiasDaHomologacao.ler(COPIA_DO_INICIO)
  if (!texto) return null
  try {
    return JSON.parse(texto) as Banco
  } catch {
    return null
  }
}

// ─── Ligar, encerrar e situação ──────────────────────────────────────────────

export async function situacaoDaHomologacao(comResumo: boolean): Promise<Resposta> {
  const banco = await lerBanco()
  const estado = estadoHomologacao(banco)
  if (!comResumo) return { corpo: { ativo: estado.ativo } }
  let resumo: LinhaDoResumo[] = []
  let semCopia = false
  if (estado.ativo) {
    const inicio = await copiaDoInicio()
    if (inicio) resumo = resumoDoEncerramento(banco, inicio)
    else semCopia = true
  }
  return { corpo: { ...estado, resumo, semCopia } }
}

export async function ligarHomologacao(quem: string): Promise<Resposta> {
  return alterarBanco(async (banco): Promise<Resposta> => {
    if (modoHomologacao(banco)) return falha('O modo homologação já está ligado.', 409)
    // A cópia é tirada antes de qualquer mudança: é para ela que os movimentos voltam no fim.
    try {
      await copiasDaHomologacao.gravar(COPIA_DO_INICIO, JSON.stringify(banco))
    } catch {
      return falha('Não foi possível guardar a cópia dos dados. O modo homologação não foi ligado.', 500)
    }
    banco.homologacao = { ativo: true, ligadoEm: new Date().toISOString(), ligadoPor: quem }
    return { corpo: { ...estadoHomologacao(banco), resumo: [], semCopia: false } }
  })
}

export async function encerrarHomologacao(quem: string): Promise<Resposta> {
  return alterarBanco(async (banco): Promise<Resposta> => {
    if (!modoHomologacao(banco)) return falha('O modo homologação não está ligado.', 409)
    const inicio = await copiaDoInicio()
    if (!inicio) {
      return falha('A cópia dos dados do início da homologação não foi encontrada (dados/backups/homologacao-inicio.json). Nada foi apagado: fale com o suporte antes de encerrar.', 409)
    }
    // Guarda também como estava no fim, para nada se perder de vez.
    const carimbo = new Date().toISOString().replace(/[:.]/g, '-')
    try {
      await copiasDaHomologacao.gravar(`homologacao-fim-${carimbo}.json`, JSON.stringify(banco))
    } catch {
      return falha('Não foi possível guardar a cópia dos dados de teste. Nada foi apagado.', 500)
    }
    // O código dos endereços pode ter mudado desde a cópia: saldos e requisições voltam com o código de hoje.
    alinharEnderecosDaCopia(inicio, banco)
    aplicarEncerramento(banco, inicio, quem)
    return { corpo: { ...estadoHomologacao(banco), resumo: [], semCopia: false } }
  })
}
