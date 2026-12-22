/**
 * Busca automática dos CT-e (frete) na Focus NFe e vínculo com as notas de compra.
 *
 *   GET  /focus-nfe/recebidas/ctes          → configuração, situação e CT-e encontrados
 *   POST /focus-nfe/recebidas/ctes          → { ligada, desde }
 *   POST /focus-nfe/recebidas/ctes/buscar   → antecipa a busca (o servidor já consulta sozinho)
 *   POST /focus-nfe/recebidas/ctes/{id}/vencimento → { vencimento } do frete, quando o CT-e não traz a cobrança
 *   Tudo aqui é só do Administrador.
 *
 * Só interessa o frete de compra pago pela empresa (FOB). A lista da Focus não diz quem paga nem qual é
 * a nota, então o servidor baixa o XML de cada CT-e e decide por ele e pela NF-e (modFrete).
 *
 * O vínculo não fica gravado: é calculado pela chave da NF-e a cada leitura. Assim vale em qualquer ordem
 * de chegada e continua certo quando a entrada é refeita (ex.: fim do modo homologação).
 *
 * Com a busca ligada, o frete de nota que já entrou vai sozinho para o custo e para o contas a pagar
 * (regras em lib/servidor/frete-cte.ts). Usa o token de produção da busca de
 * notas, só para consultar: nenhum evento é registrado na SEFAZ.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { chamar, cnpjDaEmpresa, configuracaoBusca, dataValida, ErroDaFocus } from '@/lib/servidor/focus-notas-recebidas'
import { classificar, lancarFrete, lerXmlCte, notasFobSemCte, notasPorChave, numeroDaChave, situacaoDoLancamento, temFreteALancar, valorDoCte, type CteDaFocus, type SituacaoCte } from '@/lib/servidor/frete-cte'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const MINUTO = 60_000
const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

// ─── Dados guardados ─────────────────────────────────────────────────────────

type ConfigCtes = {
  ligada?: boolean
  /** Só CT-e emitidos a partir deste dia (AAAA-MM-DD). */
  desde?: string
  versao?: number
  versaoCnpj?: string
  ultimaEm?: string
  proximaEm?: string
  ultimoResumo?: string
  erro?: string
}

const guardados = (banco: Banco) => colecao(banco, 'ctesFocusRecebidos') as CteDaFocus[]
const daFocus = (banco: Banco) => (banco.focusNfe ?? {}) as { recebidas?: { tokenProducao?: string; desde?: string }; ctes?: ConfigCtes }
const configDe = (banco: Banco): ConfigCtes => daFocus(banco).ctes ?? {}
const tokenDe = (banco: Banco) => daFocus(banco).recebidas?.tokenProducao ?? ''
const noPeriodo = (dia: string | null, desde?: string) => !desde || !dia || dia.slice(0, 10) >= desde

const doPeriodo = (banco: Banco) => guardados(banco).filter((x) => noPeriodo(x.dataEmissao, configDe(banco).desde))

function gravarConfig(banco: Banco, mudanca: Partial<ConfigCtes>) {
  banco.focusNfe = { ...((banco.focusNfe as object | undefined) ?? { apiToken: '', homologacao: true }), ctes: { ...configDe(banco), ...mudanca } }
}

/** Por que a busca não roda agora ('' = pode rodar). */
function impedimento(banco: Banco): string {
  if (!tokenDe(banco)) return 'Falta o token de produção da Focus. Informe no quadro “Busca automática de notas de compra”.'
  if (cnpjDaEmpresa(banco).length !== 14) return 'Cadastre o CNPJ da empresa em Cadastros › Empresas.'
  if (!configDe(banco).ligada) return 'A busca de CT-e está desligada.'
  return ''
}

// ─── Tela ────────────────────────────────────────────────────────────────────

const LIMITE_NA_TELA = 200
/** vencimento = a mercadoria entrou, mas falta a data para criar a conta a pagar. */
type SituacaoNaTela = SituacaoCte | 'vencimento'
const ORDEM: SituacaoNaTela[] = ['vencimento', 'conferir', 'aguardando', 'lendo', 'vinculado', 'ignorado']

/** Situação do CT-e com o que já foi lançado por ele. */
function analisar(banco: Banco, cte: CteDaFocus, notas: Map<string, Registro>, cnpj: string) {
  const base = classificar(cte, notas, cnpj)
  const registros = cte.lido?.chavesNfe.flatMap((c) => notas.get(c) ?? []) ?? []
  const { contas, partes, faltaVencimento } = situacaoDoLancamento(banco, cte, registros)
  const lancado = contas.length > 0 || partes.length > 0
  const codigos = [...new Set([...contas.map((c) => String(c.codigo)), ...partes.flatMap((p) => p.frete.contas)])]
  let situacao: SituacaoNaTela = base.situacao
  let explicacao = base.explicacao
  if (lancado && base.situacao !== 'vinculado') {
    situacao = 'conferir'
    explicacao += ` Atenção: o frete já tinha sido lançado${codigos.length ? ` (${codigos.join(', ')})` : ''}. Confira a conta a pagar e o custo dos produtos: o sistema não desfaz sozinho.`
  } else if (base.situacao === 'vinculado') {
    if (faltaVencimento) {
      situacao = 'vencimento'
      explicacao += ' O CT-e não traz o vencimento: informe a data para criar a conta a pagar.'
    } else if (!lancado) explicacao += ' O custo e a conta a pagar são lançados sozinhos depois da entrada da mercadoria.'
  }
  return {
    situacao,
    explicacao,
    notas: base.notas,
    contas: codigos,
    custos: partes.map(({ nota, frete }) => ({ nota, valor: frete.valor, noCusto: frete.noCusto, foraDoCusto: frete.foraDoCusto, motivoFora: frete.motivoFora })),
  }
}

/** CT-e esperando a data de vencimento (para as Pendências do Administrador). */
export function ctesSemVencimento(banco: Banco) {
  if (!configDe(banco).ligada || !guardados(banco).length) return []
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  // As Pendências perguntam a toda hora: descarta antes, sem reler nota, o que já tem conta ou não é da empresa.
  const comConta = new Set(colecao(banco, 'contasAPagar').filter((c) => c.origem === 'cte').map((c) => c.origemId))
  return doPeriodo(banco)
    .filter((x) => x.lido?.tomadorDocumento === cnpj && !comConta.has(x.id) && analisar(banco, x, notas, cnpj).situacao === 'vencimento')
    .map((x) => ({ id: x.id, numero: x.lido?.numero ?? '', transportadoraNome: x.transportadoraNome, valor: valorDoCte(x) }))
}

/** Lança no custo e no contas a pagar os fretes de notas que já entraram. */
function lancarFretes(banco: Banco) {
  if (!configDe(banco).ligada) return
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  for (const x of doPeriodo(banco)) lancarFrete(banco, x, notas, cnpj)
}

export async function lancarFretesPendentes(): Promise<void> {
  // Quase sempre não há nada a lançar: aí o arquivo de dados não é regravado.
  const banco = await lerBanco()
  if (!configDe(banco).ligada || !guardados(banco).some((x) => x.lido)) return
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  if (doPeriodo(banco).some((x) => temFreteALancar(banco, x, notas, cnpj))) await alterarBanco((b) => lancarFretes(b))
}

function paraTela(banco: Banco) {
  const c = configDe(banco)
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  const totais: Record<SituacaoNaTela, number> = { vencimento: 0, conferir: 0, aguardando: 0, lendo: 0, vinculado: 0, ignorado: 0 }
  const lista = doPeriodo(banco)
    .map((x) => {
      const analise = analisar(banco, x, notas, cnpj)
      totais[analise.situacao]++
      return {
        id: x.id,
        chave: x.chave,
        numero: x.lido?.numero || numeroDaChave(x.chave),
        transportadoraNome: x.transportadoraNome,
        valor: valorDoCte(x) || x.valorTotal,
        dataEmissao: x.dataEmissao,
        ...analise,
      }
    })
    .sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || String(b.dataEmissao ?? '').localeCompare(String(a.dataEmissao ?? '')))
  const desde = c.desde ?? daFocus(banco).recebidas?.desde ?? agora().slice(0, 10)
  const semCte = c.ligada ? notasFobSemCte(banco, guardados(banco), desde) : []
  return {
    ligada: c.ligada === true,
    desde,
    impedimento: impedimento(banco),
    temToken: !!tokenDe(banco),
    buscando: !!mundo.__erpCteRodando,
    ultimaEm: c.ultimaEm ?? null,
    proximaEm: c.proximaEm ?? null,
    ultimoResumo: c.ultimoResumo ?? '',
    erro: c.erro ?? '',
    intervaloMinutos: configuracaoBusca.intervaloMs / MINUTO,
    totais,
    ctes: lista.slice(0, LIMITE_NA_TELA),
    totalFobSemCte: semCte.length,
    fobSemCte: semCte.slice(-50).reverse().map((r) => ({ id: r.id, numero: String(r.numeroNota ?? ''), fornecedorNome: String(r.fornecedorNome ?? ''), entradaEm: String(r.entradaEm) })),
  }
}

// ─── Busca ───────────────────────────────────────────────────────────────────

async function listarNaFocus(token: string, cnpj: string, versao: number) {
  const r = await chamar(token, `/v2/ctes_recebidas?cnpj=${cnpj}${versao ? `&versao=${versao}` : ''}`)
  let lido: unknown = null
  try {
    lido = JSON.parse(r.texto)
  } catch {
    // Sem JSON: cai nos erros abaixo.
  }
  if (r.status !== 200) {
    const motivo = String((lido as { mensagem?: unknown } | null)?.mensagem ?? '').slice(0, 300) || String(r.status)
    throw new ErroDaFocus(`A Focus não liberou os CT-e recebidos: ${motivo}. Confira no painel da Focus se o recebimento de CT-e está ligado para o CNPJ da empresa.`)
  }
  if (!Array.isArray(lido)) throw new ErroDaFocus('A Focus respondeu algo que o sistema não entendeu. Ele tenta de novo sozinho.')
  const itens = lido as Record<string, unknown>[]
  const dosItens = Math.max(0, ...itens.map((i) => Number(i.versao) || 0))
  return { itens, versao: Math.max(versao, dosItens || Number(r.cabecalho.get('x-max-version')) || 0) }
}

/** Guarda (ou atualiza) um CT-e da lista. Devolve true quando é novo. */
function guardarResumo(banco: Banco, item: Record<string, unknown>, desde?: string): boolean {
  const chave = soDigitos(item.chave_cte)
  if (chave.length !== 44) return false
  const situacao = String(item.situacao ?? 'autorizado').toLowerCase()
  const existente = guardados(banco).find((x) => x.chave === chave)
  if (existente) {
    existente.situacao = situacao
    return false
  }
  const dataEmissao = item.data_emissao ? String(item.data_emissao) : null
  if (!noPeriodo(dataEmissao, desde)) return false
  guardados(banco).push({
    id: novoId(),
    chave,
    transportadoraNome: String(item.nome_emitente ?? '') || 'Transportadora não informada',
    valorTotal: Number(item.valor_total) || 0,
    dataEmissao,
    situacao,
    lido: null,
    createdAt: agora(),
  })
  return true
}

/** Baixa e lê o XML. Sem ele (ou com arquivo estranho), tenta de novo mais tarde: 2, 4, 8… minutos, até 6 horas. */
async function trazerXml(token: string, id: string, chave: string): Promise<boolean> {
  let texto = ''
  let erro: unknown = null
  try {
    const r = await chamar(token, `/v2/ctes_recebidas/${chave}.xml`)
    if (r.status === 200) texto = r.texto
  } catch (e) {
    // Token e limite valem para todos: param a rodada, sem contar como falha deste CT-e.
    if (!(e instanceof ErroDaFocus) || e.geral) throw e
    erro = e
  }
  const lido = lerXmlCte(texto)
  const certo = lido?.chave === chave
  await alterarBanco((b) => {
    const cte = guardados(b).find((x) => x.id === id)
    if (!cte) return
    if (certo) {
      cte.lido = lido
      if (lido.tomadorDocumento === cnpjDaEmpresa(b)) cte.xml = texto
      delete cte.tentativas
      delete cte.proximaTentativaEm
      return
    }
    cte.tentativas = (Number(cte.tentativas) || 0) + 1
    cte.proximaTentativaEm = new Date(Date.now() + Math.min(2 ** Math.min(cte.tentativas, 12), 360) * MINUTO).toISOString()
  })
  if (erro) throw erro
  return certo
}

type Resumo = { novos: number; lidos: number; resta: boolean }

/** O que, se mudar no meio da rodada, faz o resultado dela não valer mais. */
const identidade = (b: Banco) => JSON.stringify([tokenDe(b), configDe(b).ligada, configDe(b).desde, cnpjDaEmpresa(b)])

async function rodada(antecipada: boolean, usada: string): Promise<Resumo> {
  const resumo: Resumo = { novos: 0, lidos: 0, resta: false }
  for (let pagina = 1; ; pagina++) {
    const banco = await lerBanco()
    if (identidade(banco) !== usada) return resumo
    const c = configDe(banco)
    const cnpj = cnpjDaEmpresa(banco)
    const lida = (c.versaoCnpj ?? cnpj) === cnpj ? Number(c.versao) || 0 : 0
    const { itens, versao } = await listarNaFocus(tokenDe(banco), cnpj, lida)
    // Os CT-e e a versão são gravados juntos: se algo falhar, a próxima consulta pede de novo.
    const mudou = await alterarBanco((b) => {
      if (identidade(b) !== usada) return true
      for (const item of itens) if (guardarResumo(b, item, c.desde)) resumo.novos++
      gravarConfig(b, { versao, versaoCnpj: cnpj })
      return false
    })
    if (mudou) return resumo
    if (itens.length < 100 || versao === lida) break
    if (pagina >= configuracaoBusca.paginasPorRodada) {
      resumo.resta = true
      break
    }
  }

  const banco = await lerBanco()
  const vez = guardados(banco).filter(
    (x) => !x.lido && x.situacao.startsWith('autoriz') && noPeriodo(x.dataEmissao, configDe(banco).desde) && (antecipada || !x.proximaTentativaEm || x.proximaTentativaEm <= agora())
  )
  resumo.resta ||= vez.length > configuracaoBusca.notasPorRodada
  let seguidas = 0
  for (const { id, chave } of vez.slice(0, configuracaoBusca.notasPorRodada)) {
    // Desligar a busca (ou trocar o token) no meio da rodada vale na hora.
    const atual = await lerBanco()
    if (identidade(atual) !== usada) break
    try {
      if (await trazerXml(tokenDe(atual), id, chave)) resumo.lidos++
      seguidas = 0
    } catch (e) {
      if (!(e instanceof ErroDaFocus) || e.geral || ++seguidas >= configuracaoBusca.falhasSeguidas) throw e
    }
  }
  return resumo
}

/** No globalThis para valer mesmo quando o módulo é carregado duas vezes. */
const mundo = globalThis as {
  __erpCteRodando?: Promise<void> | null
  __erpCteRelogio?: ReturnType<typeof setInterval>
  __erpCteBuscar?: () => Promise<void>
}

/** Começa uma rodada (ou devolve a que já está rodando). Nunca rejeita: o erro fica escrito na configuração. */
export function buscarCtes(antecipada = false): Promise<void> {
  mundo.__erpCteRodando ??= (async () => {
    let usada = ''
    let erro = ''
    let resumo: Resumo | null = null
    try {
      const banco = await lerBanco()
      if (impedimento(banco)) return
      usada = identidade(banco)
      resumo = await rodada(antecipada, usada)
    } catch (e) {
      erro = e instanceof ErroDaFocus ? e.message : 'A busca de CT-e parou por um erro inesperado. O sistema tenta de novo sozinho.'
      if (!(e instanceof ErroDaFocus)) console.error('[focus-ctes] rodada falhou:', e instanceof Error ? e.message : 'erro desconhecido')
    }
    const espera = resumo?.resta ? configuracaoBusca.intervaloComRestoMs : configuracaoBusca.intervaloMs
    const texto = resumo && (resumo.novos || resumo.lidos ? `${resumo.novos} CT-e novo(s) encontrado(s) e ${resumo.lidos} lido(s).` : 'Nenhum CT-e novo.')
    await alterarBanco((b) => {
      // Configuração trocada no meio: o resultado é da antiga, e a próxima busca já está marcada para agora.
      if (identidade(b) !== usada) return
      gravarConfig(b, { ultimaEm: agora(), proximaEm: new Date(Date.now() + espera).toISOString(), erro, ...(texto ? { ultimoResumo: texto } : {}) })
    }).catch(() => console.error('[focus-ctes] não foi possível gravar o resultado da busca'))
    await lancarFretesPendentes().catch(avisarFalhaDoLancamento)
  })().finally(() => {
    mundo.__erpCteRodando = null
  })
  return mundo.__erpCteRodando
}

const avisarFalhaDoLancamento = (e: unknown) => console.error('[focus-ctes] lançamento do frete falhou:', e instanceof Error ? e.message : 'erro desconhecido')

/** O relógio chama: roda só se a busca está ligada e chegou a hora. */
export async function buscarCtesSeChegouAHora(): Promise<void> {
  if (mundo.__erpCteRodando) return
  // A mercadoria pode ter entrado desde a última volta: o frete não espera a próxima busca.
  await lancarFretesPendentes().catch(avisarFalhaDoLancamento)
  const banco = await lerBanco()
  const proxima = configDe(banco).proximaEm
  if (impedimento(banco) || (proxima && proxima > agora())) return
  await buscarCtes()
}

/** Liga o relógio (um por processo). A rota chama ao ser carregada; os testes não ligam. */
export function ligarBuscaDeCtes() {
  mundo.__erpCteBuscar = buscarCtesSeChegouAHora
  if (mundo.__erpCteRelogio || process.env.VITEST) return
  mundo.__erpCteRelogio = setInterval(() => void mundo.__erpCteBuscar?.().catch(() => undefined), configuracaoBusca.relogioMs)
  mundo.__erpCteRelogio.unref?.()
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

async function salvar(corpo: Record<string, unknown>): Promise<Resposta> {
  const desde = String(corpo.desde ?? '').trim()
  if (!dataValida(desde)) return falha('Informe a data “Buscar CT-e emitidos a partir de”.')
  const ligada = corpo.ligada === true
  if (ligada) {
    const banco = await lerBanco()
    const cnpj = cnpjDaEmpresa(banco)
    if (!tokenDe(banco)) return falha('Falta o token de produção da Focus. Informe no quadro “Busca automática de notas de compra” e salve antes.')
    if (cnpj.length !== 14) return falha('Cadastre o CNPJ da empresa em Cadastros › Empresas.')
    // Confere antes de gravar: recebimento de CT-e desligado na Focus aparece na hora.
    try {
      await listarNaFocus(tokenDe(banco), cnpj, Number(configDe(banco).versao) || 0)
    } catch (e) {
      if (e instanceof ErroDaFocus) return falha(`${e.message.replace(/ (O sistema|Ele) tenta de novo sozinho\./, '')} Nada foi salvo.`)
      throw e
    }
  }
  const config = await alterarBanco((b) => {
    // Data nova: relê a lista toda (o que já foi guardado não repete).
    const recomecar = configDe(b).desde !== desde
    gravarConfig(b, { ligada, desde, erro: '', proximaEm: agora(), ...(recomecar ? { versao: 0 } : {}) })
    return paraTela(b)
  })
  return { corpo: { ...config, mensagem: ligada ? 'Busca de CT-e ligada. A primeira consulta começa em até um minuto.' : 'Configuração salva. A busca de CT-e está desligada.' } }
}

async function informarVencimento(id: string, corpo: Record<string, unknown>, quem: string): Promise<Resposta> {
  const vencimento = String(corpo.vencimento ?? '').trim()
  if (!dataValida(vencimento)) return falha('Informe o vencimento do frete.')
  return alterarBanco((b): Resposta => {
    const cte = guardados(b).find((x) => x.id === id)
    if (!cte) return falha('CT-e não encontrado.', 404)
    if (!configDe(b).ligada) return falha('A busca de CT-e está desligada: ligue para lançar o frete.', 409)
    if (analisar(b, cte, notasPorChave(b), cnpjDaEmpresa(b)).situacao !== 'vencimento') return falha('Este CT-e não está esperando vencimento. Atualize a página.', 409)
    cte.vencimentoInformado = vencimento
    cte.vencimentoInformadoPor = quem
    lancarFretes(b)
    return { corpo: { ...paraTela(b), mensagem: `Conta a pagar do CT-e ${cte.lido?.numero ?? ''} criada com vencimento em ${vencimento.split('-').reverse().join('/')}.` } }
  })
}

/** Rotas da busca de CT-e. null = não é daqui. */
export async function tratarBuscaDeCtes(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean, quem = ''): Promise<Resposta | null> {
  if (segmentos[0] !== 'focus-nfe' || segmentos[1] !== 'recebidas' || segmentos[2] !== 'ctes') return null
  if (!ehAdmin) return falha('Só o Administrador vê e altera a busca de CT-e.', 403)
  if (!segmentos[3]) {
    if (metodo === 'GET') return { corpo: paraTela(await lerBanco()) }
    if (metodo === 'POST') return salvar(corpo)
  }
  if (segmentos[3] === 'buscar' && metodo === 'POST') {
    const motivo = impedimento(await lerBanco())
    if (motivo) return falha(motivo, 409)
    void buscarCtes(true)
    return { corpo: { mensagem: 'Buscando CT-e na Focus…' } }
  }
  if (segmentos[3] && segmentos[4] === 'vencimento' && metodo === 'POST') return informarVencimento(segmentos[3], corpo, quem)
  return falha('Rota da busca de CT-e não encontrada.', 404)
}
