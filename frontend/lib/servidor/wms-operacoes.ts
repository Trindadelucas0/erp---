/**
 * Operações do WMS em cima do saldo por endereço (ver lib/servidor/estoque-enderecos.ts):
 *
 *  - Guarda dirigida: o sistema sugere onde guardar (picking se couber, depois o pulmão do
 *    produto, depois um endereço livre perto do picking) e cria a ordem de guarda do que
 *    está sem endereço.
 *  - Inventário cíclico: curva ABC pelas saídas e contagem programada por classe
 *    (A conta mais vezes que C). Gera as contagens às cegas dos endereços vencidos.
 *  - Indicadores: acurácia do inventário, ocupação, mercadoria sem endereço, tempo de guarda,
 *    pickings abaixo do mínimo e entregas no prazo.
 *
 * Rotas (todas abaixo de /estoque-enderecos):
 *   GET  /sugestao-guarda?produtoId=&quantidade=  → { sugestao }
 *   POST /guardar            { produtoId, quantidade? } → { requisicoes }
 *   POST /repor                                     → { requisicoes } (varre os pickings)
 *   GET  /inventario-ciclico                        → { parametros, plano, resumo }
 *   PUT  /inventario-ciclico  { diasA, diasB, diasC, porVez } → { parametros }
 *   POST /inventario-ciclico  { quantidade? }      → { requisicoes }
 *   GET  /indicadores                               → { indicadores }
 *   GET  /etiquetas                                 → { enderecos, produtos }
 */
import { arredQtd, compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { cadastroDoEndereco, comparadorDoCaminho, defeitoComGuardaCancelada, enderecosNoCaminho, parametrosCaminho, tipoEnderecoValido } from '@/lib/servidor/caminho-wms'
import {
  ErroEndereco,
  configEnderecos,
  controlaEndereco,
  criarInventarioEndereco,
  linhaDoProduto,
  novaRequisicao,
  reporPorDemanda,
  saldoNoEndereco,
} from '@/lib/servidor/estoque-enderecos'

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']
const DIA_MS = 86_400_000
const mesmo = (a: unknown, b: unknown) => !!a && !!b && normalizarCodigo(a) === normalizarCodigo(b)
const numero = (v: unknown) => Number(String(v ?? '').replace(',', '.'))

// ─── Guarda dirigida ─────────────────────────────────────────────────────────

export type SugestaoGuarda = {
  endereco: string | null
  /** Quanto cabe no endereço sugerido (null = sem capacidade cadastrada, cabe tudo). */
  cabe: number | null
  regra: 'picking' | 'pulmao' | 'livre' | 'nenhum'
  motivo: string
}

/** Quantidade do produto já a caminho do endereço (guardas, reposições e movimentações abertas). */
function aCaminho(banco: Banco, produtoId: string, endereco: string): number {
  let total = 0
  for (const r of colecao(banco, 'requisicoes')) {
    if (r.produtoId !== produtoId || !REQ_ATIVAS.includes(String(r.status))) continue
    if (!['armazenagem', 'reposicao', 'movimentacao'].includes(String(r.tipoOperacao))) continue
    if (mesmo(r.destinoCodigo, endereco)) total += Number(r.quantidade) || 0
  }
  return arredQtd(total)
}

/** Endereços que não servem para guarda livre: com saldo, no cadastro de algum produto ou com tarefa a caminho. */
function enderecosOcupados(banco: Banco): Set<string> {
  const ocupados = new Set<string>()
  for (const s of colecao(banco, 'saldosEndereco')) if ((Number(s.quantidade) || 0) > 0) ocupados.add(normalizarCodigo(s.endereco))
  for (const p of colecao(banco, 'produtos')) for (const c of configEnderecos(p)) ocupados.add(normalizarCodigo(c.endereco))
  for (const r of colecao(banco, 'requisicoes')) {
    if (REQ_ATIVAS.includes(String(r.status)) && r.destinoCodigo) ocupados.add(normalizarCodigo(r.destinoCodigo))
  }
  return ocupados
}

/** Mesma zona e mesma rua do endereço de referência (DEP-RUA) vêm primeiro; depois, a ordem do caminho. */
function ordenarPorProximidade(banco: Banco, codigos: string[], referencia: string | null): string[] {
  const rua = (c: string) => c.split('-').slice(0, 2).join('-').toUpperCase()
  const zona = (c: string | null) => String(cadastroDoEndereco(banco, c)?.zona ?? '').trim().toUpperCase()
  const alvo = referencia ? rua(referencia) : ''
  const zonaAlvo = zona(referencia)
  const zonaDe = new Map(codigos.map((c) => [c, zona(c)]))
  const noCaminho = comparadorDoCaminho(banco)
  const foraDaZona = (c: string) => (zonaAlvo && zonaDe.get(c) === zonaAlvo ? 0 : 1)
  return [...codigos].sort((a, b) => foraDaZona(a) - foraDaZona(b) || (rua(a) === alvo ? 0 : 1) - (rua(b) === alvo ? 0 : 1) || noCaminho(a, b))
}

/** Peso (kg) de uma unidade do produto, se estiver no cadastro. */
const pesoUnitario = (produto: Registro) => Number(produto.pesoKg ?? produto.pesoBruto ?? produto.peso) || 0

/**
 * Onde guardar `quantidade` do produto:
 *  1. picking do produto, se abaixo do mínimo ou com espaço (capacidade − saldo − a caminho);
 *  2. pulmão do cadastro do produto (primeiro o que já tem saldo dele, para não espalhar);
 *  3. endereço ativo e livre, o mais perto do picking;
 *  4. nenhum: avisa em texto para a pessoa escolher.
 */
export function sugerirEnderecoGuarda(banco: Banco, produto: Registro, quantidade: number, ignorar: string[] = []): SugestaoGuarda {
  const produtoId = String(produto.id)
  const config = configEnderecos(produto).filter((c) => !ignorar.some((i) => mesmo(i, c.endereco)))
  const ativos = colecao(banco, 'enderecosWms').filter((a) => (a.status ?? 'ativo') === 'ativo')
  const existeEAtivo = (codigo: string) => {
    const ap = colecao(banco, 'enderecosWms').find((a) => mesmo(a.codigoCompleto, codigo))
    // Endereço só do cadastro do produto (fora da estrutura WMS) continua valendo.
    return !ap || (ap.status ?? 'ativo') === 'ativo'
  }

  for (const c of config.filter((x) => x.tipo === 'picking' && existeEAtivo(x.endereco))) {
    const ocupado = arredQtd(saldoNoEndereco(banco, produtoId, c.endereco) + aCaminho(banco, produtoId, c.endereco))
    if (c.capacidade > 0) {
      const espaco = arredQtd(c.capacidade - ocupado)
      if (espaco > 0) {
        return {
          endereco: c.endereco,
          cabe: espaco,
          regra: 'picking',
          motivo: `Picking do produto com espaço para ${espaco} (capacidade ${c.capacidade}, ocupado ${ocupado}).`,
        }
      }
    } else if (c.minimo > 0 ? ocupado < c.minimo : !config.some((x) => x.tipo === 'pulmao')) {
      return {
        endereco: c.endereco,
        cabe: null,
        regra: 'picking',
        motivo: c.minimo > 0 ? `Picking abaixo do mínimo (${ocupado} de ${c.minimo}).` : 'Único endereço do cadastro do produto.',
      }
    }
  }

  const pulmoes = config
    .filter((x) => x.tipo === 'pulmao' && existeEAtivo(x.endereco))
    .map((c) => ({ ...c, saldo: saldoNoEndereco(banco, produtoId, c.endereco) }))
    .sort((a, b) => (a.saldo > 0 ? 0 : 1) - (b.saldo > 0 ? 0 : 1) || compararEnderecos(a.endereco, b.endereco))
  if (pulmoes.length) {
    const p = pulmoes[0]
    return {
      endereco: p.endereco,
      cabe: null,
      regra: 'pulmao',
      motivo: p.saldo > 0 ? `Pulmão do produto que já tem ${p.saldo} guardado.` : 'Pulmão do cadastro do produto.',
    }
  }

  const ocupados = enderecosOcupados(banco)
  const pesoTotal = pesoUnitario(produto) * quantidade
  const livres = ativos
    // Só endereço de armazenagem: recebimento, expedição, avaria e quarentena não recebem guarda.
    .filter((a) => tipoEnderecoValido(a.tipoEndereco) === 'armazenagem')
    // Com peso no produto e limite no endereço, não sugere onde o peso não cabe.
    .filter((a) => !(pesoTotal > 0 && Number(a.capacidadePesoKg) > 0 && pesoTotal > Number(a.capacidadePesoKg)))
    .map((a) => String(a.codigoCompleto ?? ''))
    .filter((c) => c && !ocupados.has(normalizarCodigo(c)) && !ignorar.some((i) => mesmo(i, c)))
  const picking = config.find((x) => x.tipo === 'picking')?.endereco ?? null
  const [livre] = ordenarPorProximidade(banco, livres, picking)
  if (livre) {
    return {
      endereco: livre,
      cabe: null,
      regra: 'livre',
      motivo: picking ? `Endereço livre mais perto do picking ${picking}.` : 'Primeiro endereço livre na ordem do caminho.',
    }
  }
  return {
    endereco: null,
    cabe: null,
    regra: 'nenhum',
    motivo: `Não há endereço livre para ${quantidade} de ${produto.nomeVenda ?? 'produto'}: cadastre endereços em Estoque e endereços ou escolha o destino na ordem.`,
  }
}

/** Quanto do produto está sem endereço e ainda sem ordem de guarda aberta. */
export function pendenteDeGuarda(banco: Banco, produto: Registro): number {
  const linha = linhaDoProduto(banco, produto)
  let emGuarda = 0
  for (const r of colecao(banco, 'requisicoes')) {
    // Vale também a volta de separação cancelada ou reduzida: o que ela leva já não conta como "em expedição".
    if (r.tipoOperacao !== 'armazenagem' || r.produtoId !== produto.id) continue
    // Devolvido com problema e guarda cancelada: não vira guarda comum, no meio da mercadoria de venda.
    if (REQ_ATIVAS.includes(String(r.status)) || r.status === 'bloqueada' || defeitoComGuardaCancelada(banco, r)) emGuarda += Number(r.quantidade) || 0
  }
  return arredQtd(Math.max(0, linha.semEndereco - emGuarda))
}

/**
 * Cria as ordens de guarda do que está sem endereço: enche o picking primeiro e manda o
 * resto para o pulmão ou endereço livre. Devolve as ordens criadas.
 */
export function gerarGuarda(banco: Banco, produto: Registro, quantidade: number, origem: string, origemCodigo: string | null = null): Registro[] {
  const criadas: Registro[] = []
  const usados: string[] = []
  let falta = arredQtd(quantidade)
  for (let volta = 0; volta < 6 && falta > 1e-9; volta++) {
    const s = sugerirEnderecoGuarda(banco, produto, falta, usados)
    const qtd = s.cabe != null ? arredQtd(Math.min(falta, s.cabe)) : falta
    criadas.push(
      novaRequisicao(
        banco,
        {
          tipoOperacao: 'armazenagem',
          prioridade: 3,
          produtoId: produto.id,
          produtoNome: produto.nomeVenda ?? null,
          produtoSku: produto.sku ?? null,
          origemCodigo,
          destinoCodigo: s.endereco,
          destinoSugerido: s.regra,
          quantidade: qtd,
          observacao: `Guardar ${qtd} ${produto.unidade ?? 'UN'} (${origem}). ${s.endereco ? `Destino sugerido: ${s.endereco}. ` : ''}${s.motivo}`,
        },
        `Guarda dirigida (${origem}).`
      )
    )
    falta = arredQtd(falta - qtd)
    if (!s.endereco) break
    usados.push(s.endereco)
  }
  return criadas
}

// ─── Inventário cíclico (curva ABC) ──────────────────────────────────────────

export type ClasseAbc = 'A' | 'B' | 'C'
export type ParametrosCiclico = { diasA: number; diasB: number; diasC: number; porVez: number }
export const CICLICO_PADRAO: ParametrosCiclico = { diasA: 30, diasB: 60, diasC: 90, porVez: 10 }
const JANELA_ABC_DIAS = 90

export function parametrosCiclico(banco: Banco): ParametrosCiclico {
  const g = (banco.inventarioCiclico ?? {}) as Partial<ParametrosCiclico>
  const inteiro = (v: unknown, padrao: number, min: number, max: number) => {
    const n = Math.round(Number(v))
    return Number.isFinite(n) && n >= min && n <= max ? n : padrao
  }
  return {
    diasA: inteiro(g.diasA, CICLICO_PADRAO.diasA, 1, 730),
    diasB: inteiro(g.diasB, CICLICO_PADRAO.diasB, 1, 730),
    diasC: inteiro(g.diasC, CICLICO_PADRAO.diasC, 1, 730),
    porVez: inteiro(g.porVez, CICLICO_PADRAO.porVez, 1, 200),
  }
}

/**
 * Curva ABC pelo valor que saiu (quantidade × custo) nos últimos 90 dias: os produtos que
 * somam 80% do valor são A, os 15% seguintes são B e o resto (e quem não vendeu) é C.
 */
export function curvaAbc(banco: Banco, agora = new Date()): Map<string, ClasseAbc> {
  const desde = new Date(agora.getTime() - JANELA_ABC_DIAS * DIA_MS).toISOString()
  const valor = new Map<string, number>()
  for (const m of colecao(banco, 'movimentosEstoque')) {
    if (m.tipoMovimento !== 'venda' || String(m.data ?? '') < desde) continue
    // Saída é negativa; a entrega que voltou é positiva e desconta.
    const qtd = -(Number(m.quantidade) || 0)
    // Sem custo cadastrado, a quantidade ainda ordena o giro.
    const custo = Number(m.precoCusto) > 0 ? Number(m.precoCusto) : 1
    valor.set(String(m.produtoId), (valor.get(String(m.produtoId)) ?? 0) + qtd * custo)
  }
  const total = [...valor.values()].reduce((s, v) => s + v, 0)
  const classes = new Map<string, ClasseAbc>()
  let acumulado = 0
  for (const [produtoId, v] of [...valor.entries()].sort((a, b) => b[1] - a[1])) {
    // Classifica pelo acumulado ANTES do produto: o primeiro da lista é sempre A.
    const antes = total > 0 ? acumulado / total : 1
    classes.set(produtoId, antes < 0.8 ? 'A' : antes < 0.95 ? 'B' : 'C')
    acumulado += v
  }
  return classes
}

export type LinhaCiclico = {
  produtoId: string
  produtoNome: string
  sku: string | null
  endereco: string
  classe: ClasseAbc
  quantidade: number
  contadoEm: string | null
  diasSemContar: number | null
  intervaloDias: number
  vencido: boolean
  bloqueado: boolean
  contagemAberta: boolean
}

/** Endereços com saldo, com a classe, a última contagem e se a contagem está vencida. */
export function planoCiclico(banco: Banco, agora = new Date()): LinhaCiclico[] {
  const p = parametrosCiclico(banco)
  const classes = curvaAbc(banco, agora)
  const produtos = colecao(banco, 'produtos')
  const intervalo: Record<ClasseAbc, number> = { A: p.diasA, B: p.diasB, C: p.diasC }
  const abertas = colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'inventario' && REQ_ATIVAS.includes(String(r.status)))
  const linhas: LinhaCiclico[] = []
  for (const s of colecao(banco, 'saldosEndereco')) {
    const produto = produtos.find((x) => x.id === s.produtoId)
    if (!produto || produto.ativo === false) continue
    const quantidade = Number(s.quantidade) || 0
    const bloqueado = !!s.bloqueadoAteContagem
    // Endereço zerado e sem bloqueio não tem o que contar.
    if (quantidade <= 0 && !bloqueado) continue
    const classe = classes.get(String(s.produtoId)) ?? 'C'
    const contadoEm = typeof s.contadoEm === 'string' ? s.contadoEm : null
    const dias = contadoEm ? Math.floor((agora.getTime() - new Date(contadoEm).getTime()) / DIA_MS) : null
    linhas.push({
      produtoId: String(s.produtoId),
      produtoNome: String(produto.nomeVenda ?? ''),
      sku: (produto.sku as string) ?? null,
      endereco: String(s.endereco),
      classe,
      quantidade,
      contadoEm,
      diasSemContar: dias,
      intervaloDias: intervalo[classe],
      // Nunca contado conta como vencido.
      vencido: bloqueado || dias == null || dias >= intervalo[classe],
      bloqueado,
      contagemAberta: abertas.some((r) => r.produtoId === s.produtoId && mesmo(r.origemCodigo, s.endereco)),
    })
  }
  // Mais atrasado primeiro: bloqueado, depois o que passou mais do prazo (nunca contado = topo).
  const atraso = (l: LinhaCiclico) => (l.diasSemContar == null ? Number.MAX_SAFE_INTEGER : l.diasSemContar - l.intervaloDias)
  return linhas.sort(
    (a, b) => (a.bloqueado ? 0 : 1) - (b.bloqueado ? 0 : 1) || atraso(b) - atraso(a) || a.classe.localeCompare(b.classe) || compararEnderecos(a.endereco, b.endereco)
  )
}

/** Cria as contagens às cegas dos endereços vencidos (os mais atrasados primeiro). */
export function gerarContagensCiclicas(banco: Banco, quantidade: number, agora = new Date()): Registro[] {
  const criadas: Registro[] = []
  for (const l of planoCiclico(banco, agora)) {
    if (criadas.length >= quantidade) break
    if (!l.vencido || l.contagemAberta) continue
    const texto =
      l.diasSemContar == null
        ? 'nunca contado'
        : `${l.diasSemContar} dia(s) sem contar (classe ${l.classe}: a cada ${l.intervaloDias} dias)`
    criadas.push(criarInventarioEndereco(banco, l.produtoId, l.endereco, `Inventário cíclico: ${texto}.`))
  }
  return criadas
}

// ─── Indicadores ─────────────────────────────────────────────────────────────

const percentual = (parte: number, total: number) => (total > 0 ? Math.round((parte * 1000) / total) / 10 : null)

export function indicadoresWms(banco: Banco, agora = new Date()) {
  const desde30 = new Date(agora.getTime() - 30 * DIA_MS).toISOString()
  const desde90 = new Date(agora.getTime() - 90 * DIA_MS).toISOString()
  const requisicoes = colecao(banco, 'requisicoes')

  // Acurácia: contagens concluídas que bateram com o saldo do sistema.
  const contagens = requisicoes.filter(
    (r) => r.tipoOperacao === 'inventario' && r.status === 'concluida' && r.saldoAntesContagem != null && String(r.concluidoEm ?? '') >= desde90
  )
  const certas = contagens.filter((r) => Math.abs(Number(r.divergenciaContagem) || 0) < 1e-9).length

  // Ocupação: endereços ativos com algum saldo.
  const ativos = colecao(banco, 'enderecosWms').filter((a) => (a.status ?? 'ativo') === 'ativo')
  const comSaldo = new Set(
    colecao(banco, 'saldosEndereco')
      .filter((s) => (Number(s.quantidade) || 0) > 0)
      .map((s) => normalizarCodigo(s.endereco))
  )
  const ocupados = ativos.filter((a) => comSaldo.has(normalizarCodigo(a.codigoCompleto))).length

  // Mercadoria sem endereço e pickings abaixo do mínimo.
  let produtosSemEndereco = 0
  let unidadesSemEndereco = 0
  let pickingsAbaixo = 0
  let bloqueados = 0
  for (const p of colecao(banco, 'produtos')) {
    if (p.ativo === false || !controlaEndereco(banco, String(p.id))) continue
    const linha = linhaDoProduto(banco, p)
    if (linha.semEndereco > 1e-9) {
      produtosSemEndereco++
      unidadesSemEndereco = arredQtd(unidadesSemEndereco + linha.semEndereco)
    }
    for (const e of linha.enderecos) {
      if (e.tipo === 'picking' && e.minimo > 0 && e.quantidade < e.minimo) pickingsAbaixo++
      if (e.bloqueadoAteContagem) bloqueados++
    }
  }

  // Tempo de guarda: da criação da ordem até guardar (últimos 30 dias).
  const guardas = requisicoes.filter((r) => r.tipoOperacao === 'armazenagem' && r.status === 'concluida' && String(r.concluidoEm ?? '') >= desde30)
  const horas = guardas
    .map((r) => (new Date(String(r.concluidoEm)).getTime() - new Date(String(r.createdAt)).getTime()) / 3_600_000)
    .filter((h) => Number.isFinite(h) && h >= 0)
  const abertasDe = (tipo: string) => requisicoes.filter((r) => r.tipoOperacao === tipo && REQ_ATIVAS.includes(String(r.status))).length

  // Entregas no prazo: entregue até o dia agendado (últimos 30 dias).
  const entregues = pedidosDaLogistica(banco).filter((p) => {
    const em = String((p.entrega as { entregueEm?: string } | undefined)?.entregueEm ?? '')
    return em >= desde30 && !!(p.agendamento as { data?: string } | undefined)?.data
  })
  const noPrazo = entregues.filter((p) => {
    const em = new Date(String((p.entrega as { entregueEm?: string }).entregueEm))
    const dia = `${em.getFullYear()}-${String(em.getMonth() + 1).padStart(2, '0')}-${String(em.getDate()).padStart(2, '0')}`
    return dia <= String((p.agendamento as { data?: string }).data)
  }).length

  const plano = planoCiclico(banco, agora)
  const classes = { A: 0, B: 0, C: 0 }
  for (const l of plano) classes[l.classe]++

  return {
    acuraciaInventario: { percentual: percentual(certas, contagens.length), contagens: contagens.length, certas, periodoDias: 90 },
    ocupacao: { percentual: percentual(ocupados, ativos.length), ocupados, enderecosAtivos: ativos.length },
    semEndereco: { produtos: produtosSemEndereco, unidades: unidadesSemEndereco },
    pickingsAbaixoDoMinimo: pickingsAbaixo,
    enderecosBloqueados: bloqueados,
    guarda: {
      abertas: abertasDe('armazenagem'),
      concluidas30Dias: guardas.length,
      tempoMedioHoras: horas.length ? Math.round((horas.reduce((s, h) => s + h, 0) / horas.length) * 10) / 10 : null,
    },
    reposicoesAbertas: abertasDe('reposicao'),
    contagensAbertas: abertasDe('inventario'),
    contagensVencidas: plano.filter((l) => l.vencido && !l.contagemAberta).length,
    enderecosPorClasse: classes,
    entregasNoPrazo: { percentual: percentual(noPrazo, entregues.length), entregas: entregues.length, noPrazo, periodoDias: 30 },
  }
}

export type IndicadoresWms = ReturnType<typeof indicadoresWms>

// ─── Rotas ───────────────────────────────────────────────────────────────────

const paraLista = (r: Registro) => ({ id: r.id, numero: r.numero, produtoNome: r.produtoNome ?? null, origemCodigo: r.origemCodigo ?? null, destinoCodigo: r.destinoCodigo ?? null, quantidade: r.quantidade ?? null })

/** Devolve a resposta da rota, ou null se não for uma rota deste módulo. */
export function tratarOperacoesWms(
  banco: Banco,
  metodo: string,
  rota: string | undefined,
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  _usuario: Registro
): Resposta | null {
  if (rota === 'sugestao-guarda' && metodo === 'GET') {
    const produto = colecao(banco, 'produtos').find((p) => p.id === params.get('produtoId'))
    if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
    const quantidade = numero(params.get('quantidade') ?? '1')
    if (!Number.isFinite(quantidade) || quantidade <= 0) throw new ErroEndereco('Informe a quantidade a guardar (maior que zero).')
    return { corpo: { sugestao: sugerirEnderecoGuarda(banco, produto, quantidade) } }
  }

  if (rota === 'guardar' && metodo === 'POST') {
    const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
    if (!produto) throw new ErroEndereco('Escolha o produto.', 404)
    const pendente = pendenteDeGuarda(banco, produto)
    if (pendente <= 0) {
      throw new ErroEndereco(`${produto.nomeVenda ?? 'O produto'} não tem mercadoria sem endereço esperando guarda (o que havia já tem ordem aberta).`, 409)
    }
    const informada = corpo.quantidade == null || String(corpo.quantidade).trim() === '' ? pendente : numeroRecebido(corpo.quantidade)
    if (!Number.isFinite(informada) || informada <= 0) throw new ErroEndereco('Informe a quantidade a guardar (maior que zero).')
    if (informada > pendente + 1e-9) throw new ErroEndereco(`Só há ${pendente} sem endereço para guardar.`, 409)
    const criadas = gerarGuarda(banco, produto, informada, 'mercadoria sem endereço')
    return { corpo: { requisicoes: criadas.map(paraLista) }, status: 201 }
  }

  // Pedido do supervisor: a contagem é às cegas e o sistema chama quem conta.
  if (rota === 'contar' && metodo === 'POST') {
    const produto = colecao(banco, 'produtos').find((p) => p.id === corpo.produtoId)
    const endereco = String(corpo.endereco ?? '').trim().toUpperCase()
    if (!produto || !endereco) throw new ErroEndereco('Escolha o produto e o endereço.', 404)
    if (!linhaDoProduto(banco, produto).enderecos.some((e) => normalizarCodigo(e.endereco) === normalizarCodigo(endereco))) throw new ErroEndereco(`O produto não está no endereço ${endereco}.`, 404)
    return { corpo: { requisicao: paraLista(criarInventarioEndereco(banco, String(produto.id), endereco, 'Contagem pedida em Onde está.')) }, status: 201 }
  }

  if (rota === 'repor' && metodo === 'POST') {
    return { corpo: { requisicoes: reporPorDemanda(banco).map(paraLista) }, status: 201 }
  }

  if (rota === 'inventario-ciclico') {
    if (metodo === 'GET') {
      const plano = planoCiclico(banco)
      return {
        corpo: {
          parametros: parametrosCiclico(banco),
          plano: plano.slice(0, 200),
          resumo: { enderecos: plano.length, vencidos: plano.filter((l) => l.vencido && !l.contagemAberta).length, emContagem: plano.filter((l) => l.contagemAberta).length },
        },
      }
    }
    if (metodo === 'PUT') {
      for (const [campo, rotulo, max] of [['diasA', 'Classe A', 730], ['diasB', 'Classe B', 730], ['diasC', 'Classe C', 730], ['porVez', 'Contagens por vez', 200]] as const) {
        const v = numero(corpo[campo])
        if (!Number.isInteger(v) || v < 1 || v > max) throw new ErroEndereco(`${rotulo}: informe um número inteiro de 1 a ${max}.`)
      }
      banco.inventarioCiclico = { diasA: numero(corpo.diasA), diasB: numero(corpo.diasB), diasC: numero(corpo.diasC), porVez: numero(corpo.porVez) }
      return { corpo: { parametros: parametrosCiclico(banco) } }
    }
    if (metodo === 'POST') {
      const p = parametrosCiclico(banco)
      const quantidade = corpo.quantidade == null || String(corpo.quantidade).trim() === '' ? p.porVez : numero(corpo.quantidade)
      if (!Number.isInteger(quantidade) || quantidade < 1 || quantidade > 200) throw new ErroEndereco('Informe quantas contagens gerar (1 a 200).')
      const criadas = gerarContagensCiclicas(banco, quantidade)
      return { corpo: { requisicoes: criadas.map(paraLista) }, status: 201 }
    }
  }

  // Caminho da separação: a ordem vem da árvore de endereços; a serpentina alterna o sentido das ruas.
  if (rota === 'caminho') {
    if (metodo === 'PUT') banco.caminhoWms = { serpentina: corpo.serpentina === true }
    if (metodo === 'GET' || metodo === 'PUT') {
      const ordem = enderecosNoCaminho(banco)
      return { corpo: { parametros: parametrosCaminho(banco), total: ordem.length, amostra: ordem.slice(0, 60) } }
    }
  }

  if (rota === 'indicadores' && metodo === 'GET') return { corpo: { indicadores: indicadoresWms(banco) } }

  if (rota === 'etiquetas' && metodo === 'GET') {
    const enderecos = colecao(banco, 'enderecosWms')
      .filter((a) => (a.status ?? 'ativo') !== 'inativo' && a.codigoCompleto)
      .map((a) => String(a.codigoCompleto))
      .sort(compararEnderecos)
    const produtos = colecao(banco, 'produtos')
      .filter((p) => p.ativo !== false)
      .map((p) => ({
        id: String(p.id),
        nome: String(p.nomeVenda ?? ''),
        sku: (p.sku as string) ?? null,
        codigoBarras: (p.codigoBarras as string) ?? null,
        unidade: String(p.unidade ?? 'UN'),
      }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
    return { corpo: { enderecos, produtos } }
  }

  return null
}
