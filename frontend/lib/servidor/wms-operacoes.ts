/**
 * Operações do WMS em cima do saldo por endereço (ver lib/servidor/estoque-enderecos.ts):
 *
 *  - Guarda dirigida: o sistema sugere onde guardar (picking até o máximo, depois a posição
 *    que já tem o produto, depois uma posição livre perto do picking) e cria a ordem de guarda
 *    do que está sem endereço. O pulmão não tem cadastro: é onde a sobra do picking foi guardada.
 *  - Inventário cíclico: curva ABC pelas saídas e contagem programada por classe
 *    (A conta mais vezes que C). Gera as contagens às cegas dos endereços vencidos.
 *  - Indicadores: acurácia do inventário, ocupação, mercadoria sem endereço, tempo de guarda,
 *    pickings abaixo do mínimo e entregas no prazo.
 *
 * Rotas (todas abaixo de /estoque-enderecos):
 *   GET  /sugestao-guarda?produtoId=&quantidade=  → { sugestao }
 *   POST /guardar            { produtoId, quantidade? } → { requisicoes }
 *   POST /repor              { produtoId? }        → { requisicoes } (varre os pickings, ou só os do produto)
 *   GET  /inventario-ciclico?situacao=&limite=      → { parametros, plano, total, resumo }
 *        situacao: vencidas | contando | proximas (vencem em 7 dias)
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
import { areaDoRegistro, areasEspeciais, comparadorDoCaminho, defeitoComGuardaCancelada, ehEmTransito, enderecosForaDeUso, enderecosNoCaminho, galpaoDoEndereco, galpoes, leitorDeGalpao, limitesDePeso, parametrosCaminho } from '@/lib/servidor/caminho-wms'
import {
  ErroEndereco,
  pickingsDoProduto,
  contextoDasLinhas,
  controlaEndereco,
  criarInventarioEndereco,
  enderecoControlado,
  linhaDoProduto,
  novaRequisicao,
  reporPorDemanda,
  saldoNoEndereco,
  saldosDoProdutoPorEndereco,
} from '@/lib/servidor/estoque-enderecos'

type Resposta = { corpo: unknown; status?: number }

const REQ_ATIVAS = ['pendente', 'disponivel', 'atribuida', 'em_execucao', 'pausada']
const DIA_MS = 86_400_000
const mesmo = (a: unknown, b: unknown) => !!a && !!b && normalizarCodigo(a) === normalizarCodigo(b)
const numero = (v: unknown) => Number(String(v ?? '').replace(',', '.'))

// ─── Guarda dirigida ─────────────────────────────────────────────────────────

export type SugestaoGuarda = {
  endereco: string | null
  /** Quanto cabe no endereço sugerido (null = picking sem máximo ou pulmão: cabe tudo). */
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

/** Posições que não servem para guarda livre: com saldo, picking de algum produto ou com tarefa a caminho. */
function enderecosOcupados(banco: Banco): Set<string> {
  const ocupados = new Set<string>()
  for (const s of colecao(banco, 'saldosEndereco')) if ((Number(s.quantidade) || 0) > 0) ocupados.add(normalizarCodigo(s.endereco))
  for (const p of colecao(banco, 'produtos')) for (const c of pickingsDoProduto(p)) ocupados.add(normalizarCodigo(c.endereco))
  for (const r of colecao(banco, 'requisicoes')) {
    if (REQ_ATIVAS.includes(String(r.status)) && r.destinoCodigo) ocupados.add(normalizarCodigo(r.destinoCodigo))
  }
  return ocupados
}

/** A mesma rua do endereço de referência (LOCAL-RUA) vem primeiro; depois, a ordem do caminho. */
function ordenarPorProximidade(banco: Banco, codigos: string[], referencia: string | null): string[] {
  const rua = (c: string) => c.split('-').slice(0, 2).join('-').toUpperCase()
  const alvo = referencia ? rua(referencia) : ''
  const noCaminho = comparadorDoCaminho(banco)
  return [...codigos].sort((a, b) => (rua(a) === alvo ? 0 : 1) - (rua(b) === alvo ? 0 : 1) || noCaminho(a, b))
}

/** Peso (kg) de uma unidade do produto, se estiver no cadastro. */
const pesoUnitario = (produto: Registro) => Number(produto.pesoKg ?? produto.pesoBruto ?? produto.peso) || 0

/**
 * Onde guardar `quantidade` do produto:
 *  1. no picking dele, até o máximo (sem máximo cadastrado, cabe tudo);
 *  2. no pulmão: a posição que já tem o produto guardado, para não espalhar;
 *  3. numa posição livre, a mais perto do picking;
 *  4. nenhum: avisa em texto para a pessoa escolher.
 * Posição bloqueada e área do local nunca são sugeridas, nem posição cujo nível não aguenta o peso.
 */
export function sugerirEnderecoGuarda(banco: Banco, produto: Registro, quantidade: number, ignorar: string[] = [], galpaoId: string | null = null): SugestaoGuarda {
  const produtoId = String(produto.id)
  const foraDeUso = enderecosForaDeUso(banco)
  const limites = limitesDePeso(banco)
  const pesoTotal = pesoUnitario(produto) * quantidade
  const galpaoDe = leitorDeGalpao(banco)
  const serve = (codigo: string) => {
    const chave = normalizarCodigo(codigo)
    if (foraDeUso.has(chave) || ehEmTransito(codigo) || ignorar.some((i) => mesmo(i, codigo))) return false
    // A guarda é sempre no galpão onde a mercadoria está.
    if (galpaoId && galpaoDe(codigo) !== galpaoId) return false
    const limite = limites.get(chave)
    return !(pesoTotal > 0 && limite && pesoTotal > limite)
  }
  const pickings = pickingsDoProduto(produto).filter((c) => !galpaoId || galpaoDe(c.endereco) === galpaoId)

  for (const c of pickings.filter((x) => serve(x.endereco))) {
    const ocupado = arredQtd(saldoNoEndereco(banco, produtoId, c.endereco) + aCaminho(banco, produtoId, c.endereco))
    if (!c.maximo) return { endereco: c.endereco, cabe: null, regra: 'picking', motivo: 'Picking do produto (sem máximo cadastrado).' }
    const espaco = arredQtd(c.maximo - ocupado)
    if (espaco > 0) {
      return { endereco: c.endereco, cabe: espaco, regra: 'picking', motivo: `Picking do produto com espaço para ${espaco} (máximo ${c.maximo}, ocupado ${ocupado}).` }
    }
  }

  const picking = pickings[0]?.endereco ?? null
  const areas = areasEspeciais(banco)
  // Pulmão: onde o produto já está, ou para onde outra guarda dele já está indo (não espalha).
  const comOProduto = [
    ...saldosDoProdutoPorEndereco(banco, produtoId).filter((s) => (Number(s.quantidade) || 0) > 0).map((s) => String(s.endereco)),
    ...colecao(banco, 'requisicoes')
      .filter((r) => r.produtoId === produtoId && r.tipoOperacao === 'armazenagem' && REQ_ATIVAS.includes(String(r.status)) && r.destinoCodigo)
      .map((r) => String(r.destinoCodigo)),
  ]
  const pulmoes = [...new Set(comOProduto.map((c) => c.toUpperCase()))].filter((c) => !areas.has(normalizarCodigo(c)) && !pickings.some((x) => mesmo(x.endereco, c)) && serve(c))
  const [pulmao] = ordenarPorProximidade(banco, pulmoes, picking)
  if (pulmao) {
    const guardado = saldoNoEndereco(banco, produtoId, pulmao)
    return {
      endereco: pulmao,
      cabe: null,
      regra: 'pulmao',
      motivo: guardado > 0 ? `Pulmão: posição que já tem ${guardado} do produto guardado.` : 'Posição para onde outra guarda deste produto já está indo.',
    }
  }

  const ocupados = enderecosOcupados(banco)
  const livres = colecao(banco, 'enderecosWms')
    .filter((a) => !areaDoRegistro(a) && a.codigoCompleto)
    .map((a) => String(a.codigoCompleto))
    .filter((c) => !ocupados.has(normalizarCodigo(c)) && serve(c))
  const [livre] = ordenarPorProximidade(banco, livres, picking)
  if (livre) {
    return {
      endereco: livre,
      cabe: null,
      regra: 'livre',
      motivo: picking ? `Posição livre mais perto do picking ${picking}.` : 'Produto ainda sem picking: a posição onde ele for guardado passa a ser o picking dele.',
    }
  }
  return {
    endereco: null,
    cabe: null,
    regra: 'nenhum',
    motivo: `Não há posição livre para ${quantidade} de ${produto.nomeVenda ?? 'produto'}: cadastre posições em Endereços ou escolha o destino na ordem.`,
  }
}

/**
 * A pessoa bipou, na guarda, um lugar diferente do sugerido. Devolve o código do novo destino
 * quando ele serve, ou o motivo da recusa. Serve: posição cadastrada, em uso, que não seja o
 * picking de outro produto e cujo nível aguente o peso. Área do local não serve.
 */
export function outroDestinoDaGuarda(banco: Banco, r: Registro, bipado: string): { codigo: string } | { problema: string } {
  const semSeparador = (v: unknown) => normalizarCodigo(v).replace(/[^A-Z0-9]/g, '')
  const cadastro = colecao(banco, 'enderecosWms').find((a) => a.codigoCompleto && (mesmo(a.codigoCompleto, bipado) || semSeparador(a.codigoCompleto) === semSeparador(bipado)))
  if (!cadastro) return { problema: `ENDEREÇO INCORRETO: "${bipado}" não existe em Endereços. O sugerido é ${r.destinoCodigo}.` }
  const codigo = String(cadastro.codigoCompleto)
  if (areaDoRegistro(cadastro)) return { problema: `${codigo} é uma área do local, não é lugar de guardar. O sugerido é ${r.destinoCodigo}.` }
  if (enderecosForaDeUso(banco).has(normalizarCodigo(codigo))) return { problema: `${codigo} está bloqueado. Guarde em ${r.destinoCodigo} ou em outra posição.` }
  const dono = colecao(banco, 'produtos').find((p) => p.id !== r.produtoId && pickingsDoProduto(p).some((c) => mesmo(c.endereco, codigo)))
  if (dono) return { problema: `${codigo} é o picking de ${dono.nomeVenda ?? 'outro produto'}. Guarde em ${r.destinoCodigo} ou em outra posição.` }
  const produto = colecao(banco, 'produtos').find((p) => p.id === r.produtoId)
  const limite = limitesDePeso(banco).get(normalizarCodigo(codigo))
  const peso = produto ? pesoUnitario(produto) * (Number(r.qtdExecutada) || Number(r.quantidade) || 0) : 0
  if (limite && peso > limite) return { problema: `${codigo} aguenta até ${limite} kg e esta guarda pesa ${arredQtd(peso)} kg. Escolha outra posição.` }
  return { codigo }
}

/** Quanto do produto está sem endereço e ainda sem ordem de guarda aberta. */
export function pendenteDeGuarda(banco: Banco, produto: Registro): number {
  const linha = linhaDoProduto(banco, produto)
  let emGuarda = 0
  for (const r of colecao(banco, 'requisicoes')) {
    // Guarda que sai de um lugar com saldo (recebimento, expedição, avaria) não mexe no que está a endereçar.
    if (r.tipoOperacao !== 'armazenagem' || r.produtoId !== produto.id || (r.origemCodigo && enderecoControlado(banco, String(produto.id), String(r.origemCodigo)))) continue
    // Devolvido com problema e guarda cancelada: não vira guarda comum, no meio da mercadoria de venda.
    if (REQ_ATIVAS.includes(String(r.status)) || r.status === 'bloqueada' || defeitoComGuardaCancelada(banco, r)) emGuarda += Number(r.quantidade) || 0
  }
  return arredQtd(Math.max(0, linha.aEnderecar - emGuarda))
}

/**
 * Cria as ordens de guarda do que está sem endereço: enche o picking primeiro e manda o
 * resto para o pulmão ou para uma posição livre, sempre no galpão onde a mercadoria está
 * (o da origem). Devolve as ordens criadas.
 */
export function gerarGuarda(banco: Banco, produto: Registro, quantidade: number, origem: string, origemCodigo: string | null = null): Registro[] {
  const criadas: Registro[] = []
  const usados: string[] = []
  let falta = arredQtd(quantidade)
  const galpaoId = galpoes(banco).length > 1 ? galpaoDoEndereco(banco, origemCodigo) : null
  for (let volta = 0; volta < 6 && falta > 1e-9; volta++) {
    const s = sugerirEnderecoGuarda(banco, produto, falta, usados, galpaoId)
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
  /** Contagem aberta: alguém já começou, e quem é o responsável (null = o sistema ainda vai chamar). */
  contando: boolean
  responsavelNome: string | null
}

/** Endereços com saldo, com a classe, a última contagem e se a contagem está vencida. */
export function planoCiclico(banco: Banco, agora = new Date()): LinhaCiclico[] {
  const p = parametrosCiclico(banco)
  const classes = curvaAbc(banco, agora)
  const produtos = colecao(banco, 'produtos')
  const intervalo: Record<ClasseAbc, number> = { A: p.diasA, B: p.diasB, C: p.diasC }
  const abertas = colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'inventario' && REQ_ATIVAS.includes(String(r.status)))
  const linhas: LinhaCiclico[] = []
  const abertaEm = new Map(abertas.map((r) => [`${r.produtoId}|${normalizarCodigo(r.origemCodigo)}`, r]))
  for (const s of colecao(banco, 'saldosEndereco')) {
    const produto = produtos.find((x) => x.id === s.produtoId)
    if (!produto || produto.ativo === false) continue
    const quantidade = Number(s.quantidade) || 0
    const bloqueado = !!s.bloqueadoAteContagem
    // Endereço zerado e sem bloqueio não tem o que contar.
    if (quantidade <= 0 && !bloqueado) continue
    const classe = classes.get(String(s.produtoId)) ?? 'C'
    const aberta = abertaEm.get(`${s.produtoId}|${normalizarCodigo(s.endereco)}`)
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
      contagemAberta: !!aberta,
      contando: aberta?.status === 'em_execucao' || aberta?.status === 'pausada',
      responsavelNome: aberta?.responsavelNome ? String(aberta.responsavelNome) : null,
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

  // Ocupação: posições em uso (fora as bloqueadas e as áreas) com algum saldo.
  const foraDeUso = enderecosForaDeUso(banco)
  const ativos = colecao(banco, 'enderecosWms').filter((a) => !areaDoRegistro(a) && !foraDeUso.has(normalizarCodigo(a.codigoCompleto)))
  const comSaldo = new Set(
    colecao(banco, 'saldosEndereco')
      .filter((s) => (Number(s.quantidade) || 0) > 0)
      .map((s) => normalizarCodigo(s.endereco))
  )
  const ocupados = ativos.filter((a) => comSaldo.has(normalizarCodigo(a.codigoCompleto))).length

  // Mercadoria sem endereço e pickings abaixo do mínimo.
  let produtosAEnderecar = 0
  let unidadesAEnderecar = 0
  let pickingsAbaixo = 0
  let bloqueados = 0
  const contexto = contextoDasLinhas(banco)
  for (const p of colecao(banco, 'produtos')) {
    if (p.ativo === false || !controlaEndereco(banco, String(p.id))) continue
    const linha = linhaDoProduto(banco, p, contexto)
    if (linha.aEnderecar > 1e-9) {
      produtosAEnderecar++
      unidadesAEnderecar = arredQtd(unidadesAEnderecar + linha.aEnderecar)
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
    aEnderecar: { produtos: produtosAEnderecar, unidades: unidadesAEnderecar },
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
    const produtoId = corpo.produtoId == null ? undefined : String(corpo.produtoId)
    return { corpo: { requisicoes: reporPorDemanda(banco, produtoId).map(paraLista) }, status: 201 }
  }

  if (rota === 'inventario-ciclico') {
    if (metodo === 'GET') {
      const plano = planoCiclico(banco)
      const situacoes: Record<string, LinhaCiclico[]> = {
        vencidas: plano.filter((l) => l.vencido && !l.contagemAberta),
        contando: plano.filter((l) => l.contagemAberta),
        proximas: plano.filter((l) => !l.vencido && !l.contagemAberta && l.diasSemContar != null && l.intervaloDias - l.diasSemContar <= 7),
      }
      const lista = situacoes[params.get('situacao') ?? ''] ?? plano
      const limite = Math.min(200, Math.floor(Number(params.get('limite'))) || 200)
      return {
        corpo: {
          parametros: parametrosCiclico(banco),
          plano: lista.slice(0, Math.max(1, limite)),
          total: lista.length,
          resumo: { enderecos: plano.length, vencidos: situacoes.vencidas.length, emContagem: situacoes.contando.length, proximas: situacoes.proximas.length },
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
      .filter((a) => a.codigoCompleto)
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
