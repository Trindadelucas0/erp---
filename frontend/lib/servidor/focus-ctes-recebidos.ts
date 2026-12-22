/**
 * Busca automática dos CT-e (frete) na Focus NFe e vínculo com as notas de compra.
 *
 *   GET  /focus-nfe/recebidas/ctes          → configuração, situação e CT-e encontrados
 *   POST /focus-nfe/recebidas/ctes          → { ligada, desde }
 *   POST /focus-nfe/recebidas/ctes/buscar   → antecipa a busca (o servidor já consulta sozinho)
 *   Tudo aqui é só do Administrador.
 *
 * Só interessa o frete de compra pago pela empresa (FOB). A lista da Focus não diz quem paga nem qual é
 * a nota, então o servidor baixa o XML de cada CT-e e decide por ele e pela NF-e (modFrete).
 *
 * O vínculo não fica gravado: é calculado pela chave da NF-e a cada leitura. Assim vale em qualquer ordem
 * de chegada e continua certo quando a entrada é refeita (ex.: fim do modo homologação).
 *
 * Nesta etapa nada muda no custo, no estoque nem no contas a pagar. Usa o token de produção da busca de
 * notas, só para consultar: nenhum evento é registrado na SEFAZ.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { chamar, cnpjDaEmpresa, configuracaoBusca, dataValida, ErroDaFocus } from '@/lib/servidor/focus-notas-recebidas'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const MINUTO = 60_000
const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

// ─── XML do CT-e ─────────────────────────────────────────────────────────────

const ENTIDADES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const blocos = (xml: string, nome: string) =>
  [...xml.matchAll(new RegExp(`<(?:\\w+:)?${nome}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${nome}>`, 'g'))].map((m) => m[1])
const tag = (xml: string, nome: string) => (blocos(xml, nome)[0] ?? '').trim().replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ENTIDADES[e])
const documento = (bloco: string) => soDigitos(tag(bloco, 'CNPJ') || tag(bloco, 'CPF'))

export type CteLido = {
  chave: string
  numero: string
  emitidoEm: string | null
  transportadoraNome: string
  transportadoraCnpj: string
  /** tpCTe: 0 normal, 1 complementar, 2 anulação, 3 substituto, 5 simplificado, 6 substituto do simplificado. */
  tipo: string
  /** CNPJ ou CPF de quem paga o frete ('' = o XML não traz). */
  tomadorDocumento: string
  valorPrestacao: number
  /** O que a transportadora tem a receber (vRec). */
  valorReceber: number
  chavesNfe: string[]
}

/** Lê o XML do CT-e. null = não é um CT-e. */
export function lerXmlCte(xml: string): CteLido | null {
  const texto = String(xml ?? '')
  const chave = /<(?:\w+:)?infCte[^>]*\bId="CTe(\d{44})"/.exec(texto)?.[1]
  if (!chave) return null
  const ide = blocos(texto, 'ide')[0] ?? ''
  const emitente = blocos(texto, 'emit')[0] ?? ''
  const valores = blocos(texto, 'vPrest')[0] ?? blocos(texto, 'total')[0] ?? ''
  const notas = [...blocos(texto, 'infNFe').map((b) => tag(b, 'chave') || tag(b, 'chNFe')), ...blocos(texto, 'chNFe')].map(soDigitos).filter((c) => c.length === 44)
  return {
    chave,
    numero: tag(ide, 'nCT'),
    emitidoEm: tag(ide, 'dhEmi') || null,
    transportadoraNome: tag(emitente, 'xNome') || 'Transportadora sem nome no XML',
    transportadoraCnpj: documento(emitente),
    tipo: tag(ide, 'tpCTe') || '0',
    tomadorDocumento: tomadorDoXml(texto, ide),
    valorPrestacao: Number(tag(valores, 'vTPrest')) || 0,
    valorReceber: Number(tag(valores, 'vRec')) || Number(tag(valores, 'vTRec')) || 0,
    chavesNfe: [...new Set(notas)],
  }
}

function tomadorDoXml(texto: string, ide: string): string {
  // Pagador que não é nenhuma das partes: vem com o próprio documento.
  const outro = blocos(ide, 'toma0?4')[0]
  if (outro) return documento(outro)
  const parte = blocos(ide, 'toma0?3')[0]
  if (parte) {
    const quem = { '0': 'rem', '1': 'exped', '2': 'receb', '3': 'dest' }[tag(parte, 'toma')]
    return quem ? documento(blocos(texto, quem)[0] ?? '') : ''
  }
  // CT-e simplificado: <toma><toma>4</toma><CNPJ>…
  return /<(?:\w+:)?toma>\s*<(?:\w+:)?toma>\d<\/(?:\w+:)?toma>[\s\S]*?<(?:\w+:)?(?:CNPJ|CPF)>(\d+)</.exec(texto)?.[1] ?? ''
}

// ─── Dados guardados ─────────────────────────────────────────────────────────

type CteDaFocus = Registro & {
  chave: string
  transportadoraNome: string
  valorTotal: number
  dataEmissao: string | null
  /** Como a Focus manda: autorizado, cancelado ou denegado. */
  situacao: string
  /** null = o XML ainda não foi baixado. */
  lido: CteLido | null
  /** Guardado só quando a empresa paga o frete. */
  xml?: string
  tentativas?: number
  proximaTentativaEm?: string
}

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

// ─── FOB e vínculo ───────────────────────────────────────────────────────────

/** lendo = falta o XML · aguardando = falta chegar NF-e · conferir = alguém precisa olhar · ignorado = não é frete de compra da empresa */
export type SituacaoCte = 'vinculado' | 'aguardando' | 'conferir' | 'lendo' | 'ignorado'

const ROTULO_FRETE: Record<string, string> = {
  '0': 'por conta do fornecedor (CIF)',
  '1': 'por conta do destinatário (FOB)',
  '2': 'por conta de terceiros',
  '3': 'transporte próprio do fornecedor',
  '4': 'transporte próprio do destinatário',
  '9': 'sem frete',
}

type NotaDoCte = { id: string; numero: string; fornecedorNome: string; frete: string }
export type Classificacao = { situacao: SituacaoCte; explicacao: string; notas: NotaDoCte[] }

const numeroDaChave = (chave: string) => String(Number(chave.slice(25, 34)) || '')
const listaDeNumeros = (chaves: string[]) => chaves.slice(0, 5).map((c) => `NF ${numeroDaChave(c)}`).join(', ') + (chaves.length > 5 ? ` e mais ${chaves.length - 5}` : '')

/** Notas de compra por chave. A que está valendo vence a recusada com a mesma chave. */
export function notasPorChave(banco: Banco): Map<string, Registro> {
  const mapa = new Map<string, Registro>()
  for (const r of colecao(banco, 'recebimentosCompra')) {
    const chave = String(r.chaveAcesso ?? '')
    if (chave && (!mapa.has(chave) || r.status !== 'cancelado')) mapa.set(chave, r)
  }
  return mapa
}

/** Quem paga o frete segundo a NF-e (modFrete), ou '' se o XML não foi guardado. */
const freteDaNota = (r: Registro) => /<(?:\w+:)?modFrete>\s*(\d)/.exec(String(r.xml ?? ''))?.[1] ?? ''

/** Decide se o CT-e é frete de compra pago pela empresa e a quais notas ele pertence. */
export function classificar(cte: Pick<CteDaFocus, 'situacao' | 'lido'>, notas: Map<string, Registro>, cnpjEmpresa: string): Classificacao {
  const responder = (situacao: SituacaoCte, explicacao: string, achadas: NotaDoCte[] = []): Classificacao => ({ situacao, explicacao, notas: achadas })
  if (cte.situacao.startsWith('cancel')) return responder('ignorado', 'Cancelado pela transportadora na SEFAZ.')
  if (cte.situacao.startsWith('deneg')) return responder('ignorado', 'Uso denegado pela SEFAZ: o CT-e não vale.')
  const lido = cte.lido
  if (!lido) return responder('lendo', 'Esperando o arquivo completo da Focus. O sistema tenta de novo sozinho.')

  // Nota emitida pela própria empresa (posições 7 a 20 da chave): é frete de venda ou devolução.
  const deCompra = lido.chavesNfe.filter((c) => c.slice(6, 20) !== cnpjEmpresa)
  if (lido.chavesNfe.length && !deCompra.length) return responder('ignorado', 'Frete de nota emitida pela própria empresa: não é de compra.')

  const empresaPaga = lido.tomadorDocumento === cnpjEmpresa
  const registros = deCompra.flatMap((c) => notas.get(c) ?? [])
  const achadas = registros.map((r) => ({
    id: r.id,
    numero: String(r.numeroNota ?? ''),
    fornecedorNome: String(r.fornecedorNome ?? ''),
    frete: ROTULO_FRETE[freteDaNota(r)] ?? 'não informado no arquivo da nota',
  }))

  if (!empresaPaga) {
    const fob = registros.filter((r) => freteDaNota(r) === '1')
    if (fob.length) {
      return responder('conferir', `A NF ${fob.map((r) => r.numeroNota).join(', ')} diz que o frete é por conta da empresa, mas ${lido.tomadorDocumento ? 'o CT-e cobra de outra pessoa' : 'o CT-e não diz quem paga'}.`, achadas)
    }
    if (!lido.tomadorDocumento) return responder('conferir', 'O CT-e não diz quem paga o frete.', achadas)
    return responder('ignorado', 'O frete não é pago pela empresa.', achadas)
  }

  if (lido.tipo === '1') return responder('conferir', 'CT-e complementar: acrescenta valor a outro CT-e. Confira a qual frete ele pertence.', achadas)
  if (lido.tipo === '2') return responder('conferir', 'CT-e de anulação: desfaz outro CT-e. Confira qual.', achadas)
  if (lido.tipo === '3' || lido.tipo === '6') return responder('conferir', 'CT-e que substitui outro. Confira para o frete não contar duas vezes.', achadas)
  if (!deCompra.length) return responder('conferir', 'A empresa paga este frete, mas o CT-e não traz a chave de nenhuma NF-e.')
  if (deCompra.length !== lido.chavesNfe.length) return responder('conferir', 'O CT-e junta notas de compra e notas emitidas pela própria empresa.', achadas)

  const recusadas = registros.filter((r) => r.status === 'cancelado' || r.canceladaNaSefazEm)
  if (recusadas.length) return responder('conferir', `A NF ${recusadas.map((r) => r.numeroNota).join(', ')} deste frete foi recusada ou cancelada.`, achadas)
  const outras = registros.filter((r) => freteDaNota(r) !== '1')
  if (outras.length) {
    return responder('conferir', `A empresa paga este CT-e, mas ${outras.map((r) => `na NF ${r.numeroNota} o frete está como ${ROTULO_FRETE[freteDaNota(r)] ?? 'não informado'}`).join('; ')}.`, achadas)
  }
  const faltam = deCompra.filter((c) => !notas.has(c))
  if (faltam.length) return responder('aguardando', `Falta chegar em Entrada de Notas: ${listaDeNumeros(faltam)}. O vínculo é feito sozinho quando a nota entrar.`, achadas)
  return responder('vinculado', `Frete FOB vinculado a ${achadas.length === 1 ? '1 nota' : `${achadas.length} notas`}.`, achadas)
}

// ─── Tela ────────────────────────────────────────────────────────────────────

const LIMITE_NA_TELA = 200
const ORDEM: SituacaoCte[] = ['conferir', 'aguardando', 'lendo', 'vinculado', 'ignorado']

function paraTela(banco: Banco) {
  const c = configDe(banco)
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  const totais: Record<SituacaoCte, number> = { conferir: 0, aguardando: 0, lendo: 0, vinculado: 0, ignorado: 0 }
  const lista = guardados(banco)
    .filter((x) => noPeriodo(x.dataEmissao, c.desde))
    .map((x) => {
      const { situacao, explicacao, notas: achadas } = classificar(x, notas, cnpj)
      totais[situacao]++
      return {
        id: x.id,
        chave: x.chave,
        numero: x.lido?.numero || numeroDaChave(x.chave),
        transportadoraNome: x.transportadoraNome,
        valor: x.lido?.valorReceber || x.lido?.valorPrestacao || x.valorTotal,
        dataEmissao: x.dataEmissao,
        situacao,
        explicacao,
        notas: achadas,
      }
    })
    .sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || String(b.dataEmissao ?? '').localeCompare(String(a.dataEmissao ?? '')))
  return {
    ligada: c.ligada === true,
    desde: c.desde ?? daFocus(banco).recebidas?.desde ?? agora().slice(0, 10),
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
  })().finally(() => {
    mundo.__erpCteRodando = null
  })
  return mundo.__erpCteRodando
}

/** O relógio chama: roda só se a busca está ligada e chegou a hora. */
export async function buscarCtesSeChegouAHora(): Promise<void> {
  if (mundo.__erpCteRodando) return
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

/** Rotas da busca de CT-e. null = não é daqui. */
export async function tratarBuscaDeCtes(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean): Promise<Resposta | null> {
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
  return falha('Rota da busca de CT-e não encontrada.', 404)
}
