/**
 * Busca automática das notas de compra (NF-e emitidas contra o CNPJ da empresa) na Focus NFe.
 *
 * O servidor consulta sozinho, de tempos em tempos; o botão BUSCAR só antecipa a consulta.
 *
 *   GET  /focus-nfe/recebidas                               → configuração (token mascarado)
 *   POST /focus-nfe/recebidas                               → { tokenProducao?, ligada, cienciaAutomatica, desde } (só Administrador)
 *   GET  /focus-nfe/nfe-recebidas/pendentes                 → situação da busca e notas que ainda não entraram
 *   POST /focus-nfe/nfe-recebidas/pendentes/:id/ciencia     → antecipa a ciência de uma nota
 *   POST /focus-nfe/jobs/sincronizar · GET /focus-nfe/jobs/:id → antecipa a busca e acompanha
 *
 * Caminho da nota: a Focus lista o RESUMO → o servidor registra a CIÊNCIA da operação (evento oficial
 * na SEFAZ, se estiver ligada) → a SEFAZ libera o XML completo → a nota entra em "Para resolver", pelo
 * mesmo caminho da importação manual (importarNota).
 *
 * AMBIENTE: notas de fornecedor só existem em produção. O token de produção daqui serve só para
 * consultar notas recebidas e registrar ciência; a emissão continua em homologação, com o outro token
 * (lib/servidor/emissao-focus.ts). Nada daqui emite nota.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { ErroRecebimentoCompra, importarNota, registrarCancelamentoNaSefaz } from '@/lib/servidor/recebimento-compras'
import { modoHomologacao } from '@/lib/servidor/homologacao'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const BASE = 'https://api.focusnfe.com.br'
const MINUTO = 60_000
export const configuracaoBusca = {
  /** De quanto em quanto tempo o relógio olha se já é hora. */
  relogioMs: MINUTO,
  intervaloMs: 15 * MINUTO,
  /** Ficou coisa para trás (limite por rodada): volta logo. */
  intervaloComRestoMs: 2 * MINUTO,
  paginasPorRodada: 5,
  /** Limite da Focus: 100 chamadas por minuto por token. */
  notasPorRodada: 30,
  /** Falhas de nota seguidas que param a rodada (a Focus deve estar com problema geral). */
  falhasSeguidas: 3,
}

export type NotaDaFocus = Registro & {
  chave: string
  nomeEmitente: string
  documentoEmitente: string
  valorTotal: number
  dataEmissao: string | null
  situacao: string
  manifestacao: string
  completa: boolean
  /** aguardando = falta o XML completo · importada = está em recebimentosCompra · ignorada = não é compra */
  status: 'aguardando' | 'importada' | 'ignorada'
  motivo?: string
  recebimentoId?: string
  cienciaEm?: string
  cienciaPorNome?: string
  cienciaErro?: string
  cienciaTentativas?: number
  /** A SEFAZ não aceita mais a ciência desta nota (ex.: fora do prazo): o sistema não insiste. */
  cienciaEncerrada?: boolean
  /** Recusada na importação por algo que pode ser corrigido (ex.: CNPJ cadastrado depois): volta ao salvar a configuração. */
  refazer?: boolean
  tentativas?: number
  proximaTentativaEm?: string
}

type ConfigBusca = {
  tokenProducao?: string
  ligada?: boolean
  cienciaAutomatica?: boolean
  /** Só notas emitidas a partir deste dia (AAAA-MM-DD). */
  desde?: string
  /** Última versão já lida da lista da Focus: a próxima consulta pede só o que veio depois. */
  versao?: number
  /** CNPJ a que a versão se refere: trocou a empresa, a leitura recomeça. */
  versaoCnpj?: string
  ultimaEm?: string
  proximaEm?: string
  ultimoResumo?: string
  erro?: string
}

const SISTEMA = { id: 'sistema', nome: 'Busca automática' } as Registro
const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const mascarar = (t: string) => (t.length <= 8 ? '••••' : `${t.slice(0, 4)}••••${t.slice(-4)}`)
export const cnpjDaEmpresa = (banco: Banco) => soDigitos(colecao(banco, 'empresas').find((e) => e.active !== false)?.cnpj)
const pendentes = (banco: Banco) => colecao(banco, 'notasFocusRecebidas') as NotaDaFocus[]
const notaPorChave = (banco: Banco, chave: string) => colecao(banco, 'recebimentosCompra').filter((r) => r.chaveAcesso === chave)

function configDe(banco: Banco): ConfigBusca {
  return ((banco.focusNfe as { recebidas?: ConfigBusca } | undefined)?.recebidas ?? {}) as ConfigBusca
}

function gravarConfig(banco: Banco, mudanca: Partial<ConfigBusca>) {
  const atual = (banco.focusNfe ?? { apiToken: '', homologacao: true }) as Record<string, unknown>
  banco.focusNfe = { ...atual, recebidas: { ...configDe(banco), ...mudanca } }
}

export function dataValida(v: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T12:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

const primeiroDiaDoMes = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`
}

/** Por que a busca não roda agora ('' = pode rodar). */
function impedimento(banco: Banco): string {
  const c = configDe(banco)
  if (!c.tokenProducao) return 'Falta o token de produção da Focus para buscar notas. O Administrador informa em Configurações › Integrações › Buscador de NF, no quadro “Busca automática de notas de compra”.'
  if (!c.ligada) return 'A busca automática de notas está desligada em Configurações › Integrações › Buscador de NF.'
  if (cnpjDaEmpresa(banco).length !== 14) return 'Cadastre o CNPJ da empresa em Cadastros › Empresas para buscar notas.'
  return ''
}

function configParaTela(banco: Banco) {
  const c = configDe(banco)
  return {
    configurada: !!c.tokenProducao,
    tokenMascarado: c.tokenProducao ? mascarar(c.tokenProducao) : null,
    ligada: c.ligada === true,
    cienciaAutomatica: c.cienciaAutomatica !== false,
    desde: c.desde ?? primeiroDiaDoMes(),
    ...situacaoParaTela(banco),
  }
}

function situacaoParaTela(banco: Banco) {
  const c = configDe(banco)
  return {
    impedimento: impedimento(banco),
    /** Fase de testes: as notas são reais, mas as entradas feitas nela são apagadas ao encerrar. */
    homologacao: modoHomologacao(banco),
    buscando: !!mundo.__erpFocusRodada,
    ultimaEm: c.ultimaEm ?? null,
    proximaEm: c.proximaEm ?? null,
    ultimoResumo: c.ultimoResumo ?? '',
    erro: c.erro ?? '',
    intervaloMinutos: configuracaoBusca.intervaloMs / MINUTO,
  }
}

/** Situação da nota em uma frase, para a tela. */
function explicar(n: NotaDaFocus, cienciaAutomatica: boolean): string {
  if (n.status === 'ignorada') return n.motivo ?? 'Fora da Entrada de Notas.'
  if (n.situacao === 'cancelada') return 'Cancelada pelo fornecedor na SEFAZ.'
  if (temCiencia(n)) return 'Ciência registrada. Aguardando a SEFAZ liberar o arquivo completo.'
  if (n.cienciaErro) {
    return `A ciência não foi registrada: ${n.cienciaErro}. ${
      n.cienciaEncerrada
        ? 'O sistema não tenta mais sozinho: peça o arquivo XML ao fornecedor e use Importar XML, no alto desta tela.'
        : cienciaAutomatica
          ? 'O sistema tenta de novo sozinho.'
          : 'Tente de novo pelo botão.'
    }`
  }
  return cienciaAutomatica ? 'A ciência será registrada na próxima busca.' : 'Falta registrar a ciência da operação para a SEFAZ liberar o arquivo.'
}

function pendentesParaTela(banco: Banco) {
  const { cienciaAutomatica, desde } = configDe(banco)
  const automatica = cienciaAutomatica !== false
  const lista = pendentes(banco)
    .filter((n) => n.status !== 'importada' && n.situacao !== 'cancelada' && noPeriodo(n, desde))
    .sort((a, b) => String(b.dataEmissao ?? '').localeCompare(String(a.dataEmissao ?? '')))
  return {
    ...situacaoParaTela(banco),
    cienciaAutomatica: automatica,
    aguardando: lista.filter((n) => n.status === 'aguardando').length,
    notas: lista.slice(0, 200).map((n) => ({
      id: n.id,
      chave: n.chave,
      numero: String(Number(n.chave.slice(25, 34)) || ''),
      nomeEmitente: n.nomeEmitente,
      documentoEmitente: n.documentoEmitente,
      valorTotal: n.valorTotal,
      dataEmissao: n.dataEmissao,
      status: n.status,
      explicacao: explicar(n, automatica),
      podeDarCiencia: n.status === 'aguardando' && !temCiencia(n),
    })),
  }
}

// ─── Chamadas à Focus ────────────────────────────────────────────────────────

/** Erro que interrompe a rodada inteira (token, limite, Focus fora do ar), já em texto para a tela. */
export class ErroDaFocus extends Error {
  /** `geral`: vale para todas as notas (token, limite). Sem ele, pode ser problema só daquela nota. */
  constructor(mensagem: string, public geral = false) {
    super(mensagem)
  }
}

const recado = (texto: string) => {
  try {
    return String((JSON.parse(texto) as { mensagem?: unknown }).mensagem ?? '').slice(0, 300)
  } catch {
    return ''
  }
}

export async function chamar(token: string, caminho: string, corpo?: unknown): Promise<{ status: number; texto: string; cabecalho: Headers }> {
  let r: Response
  let texto: string
  try {
    r = await fetch(`${BASE}${caminho}`, {
      method: corpo ? 'POST' : 'GET',
      headers: {
        Authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}`,
        ...(corpo ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(corpo ? { body: JSON.stringify(corpo) } : {}),
      signal: AbortSignal.timeout(30_000),
    })
    texto = await r.text()
  } catch {
    throw new ErroDaFocus('Sem conexão com a Focus NFe agora. O sistema tenta de novo sozinho.')
  }
  if (r.status === 401) throw new ErroDaFocus('A Focus recusou o token de produção. Confira o token em Configurações › Integrações › Buscador de NF.', true)
  if (r.status === 429) throw new ErroDaFocus('A Focus pediu para esperar (muitas consultas em um minuto). O sistema tenta de novo sozinho.', true)
  if (r.status >= 500) throw new ErroDaFocus(`A Focus está com problema agora (${r.status}). O sistema tenta de novo sozinho.`)
  return { status: r.status, texto, cabecalho: r.headers }
}

async function listarNaFocus(token: string, cnpj: string, versao: number) {
  const r = await chamar(token, `/v2/nfes_recebidas?cnpj=${cnpj}${versao ? `&versao=${versao}` : ''}`)
  if (r.status !== 200) {
    throw new ErroDaFocus(
      `A Focus não liberou as notas recebidas${recado(r.texto) ? `: ${recado(r.texto)}` : ` (${r.status})`}. Confira no painel da Focus se o recebimento de NF-e (manifestação) está ligado para o CNPJ da empresa.`
    )
  }
  let itens: Record<string, unknown>[]
  try {
    const lido: unknown = JSON.parse(r.texto)
    if (!Array.isArray(lido)) throw new Error()
    itens = lido as Record<string, unknown>[]
  } catch {
    throw new ErroDaFocus('A Focus respondeu algo que o sistema não entendeu. Ele tenta de novo sozinho.')
  }
  // A versão das próprias notas manda; o cabeçalho só vale se elas vierem sem versão.
  const dasNotas = Math.max(0, ...itens.map((i) => Number(i.versao) || 0))
  const maxima = Math.max(versao, dasNotas || Number(r.cabecalho.get('x-max-version')) || 0)
  return { itens, versao: maxima }
}

// ─── Rodada ──────────────────────────────────────────────────────────────────

const temCiencia = (n: NotaDaFocus) => !!n.cienciaEm || ['ciencia', 'confirmacao'].includes(n.manifestacao)

const noPeriodo = (n: { dataEmissao: string | null }, desde?: string) => !desde || !n.dataEmissao || n.dataEmissao.slice(0, 10) >= desde

/** Por que a nota da lista não é uma compra a dar entrada ('' = é). */
function foraDaEntrada(banco: Banco, n: NotaDaFocus, tipoNfe: string): string {
  if (n.situacao === 'cancelada') return 'Cancelada pelo fornecedor na SEFAZ.'
  if (n.situacao === 'denegada') return 'Uso denegado pela SEFAZ: a nota não vale.'
  if (n.documentoEmitente === cnpjDaEmpresa(banco)) return 'Emitida pela própria empresa: não é compra.'
  if (tipoNfe === '0') return 'Nota de entrada do próprio emitente (devolução ou retorno): não é uma compra.'
  if (['desconhecimento', 'nao_realizada'].includes(n.manifestacao)) return 'Recusada pela empresa na SEFAZ.'
  return ''
}

/** Leva aos recebimentos o cancelamento feito pelo fornecedor (de novo, se o encerramento dos testes trouxe a cópia antiga). */
function marcarCancelamentos(banco: Banco) {
  for (const n of pendentes(banco)) {
    if (n.situacao === 'cancelada') for (const r of notaPorChave(banco, n.chave)) registrarCancelamentoNaSefaz(r, SISTEMA)
  }
}

/** Guarda (ou atualiza) o resumo de uma nota da lista. Devolve true quando é nova. */
function guardarResumo(banco: Banco, item: Record<string, unknown>, desde: string): boolean {
  const chave = soDigitos(item.chave_nfe)
  if (chave.length !== 44) return false
  const situacao = String(item.situacao ?? 'autorizada')
  const manifestacao = String(item.manifestacao_destinatario ?? 'nulo') || 'nulo'
  const completa = item.nfe_completa === true || item.nfe_completa === 'true' || item.nfe_completa === '1'
  const naEntrada = notaPorChave(banco, chave)

  const existente = pendentes(banco).find((n) => n.chave === chave)
  if (existente) {
    // Só mexe no prazo da próxima tentativa se algo mudou na SEFAZ (ex.: o XML completo chegou).
    if (existente.situacao !== situacao || existente.manifestacao !== manifestacao || existente.completa !== completa) delete existente.proximaTentativaEm
    Object.assign(existente, { situacao, manifestacao, completa })
    const motivo = existente.status === 'aguardando' ? foraDaEntrada(banco, existente, String(item.tipo_nfe ?? '1')) : ''
    if (motivo) Object.assign(existente, { status: 'ignorada', motivo })
    return false
  }
  const dataEmissao = item.data_emissao ? String(item.data_emissao) : null
  // A cancelada antiga também fica guardada: impede alguém de importar o XML dela à mão.
  if (situacao !== 'cancelada' && !noPeriodo({ dataEmissao }, desde)) return false
  const nota = {
    id: novoId(),
    chave,
    nomeEmitente: String(item.nome_emitente ?? '') || 'Emitente não informado',
    documentoEmitente: soDigitos(item.documento_emitente),
    valorTotal: Number(item.valor_total) || 0,
    dataEmissao,
    situacao,
    manifestacao,
    completa,
    status: 'aguardando',
    createdAt: agora(),
  } as unknown as NotaDaFocus
  // Já importada à mão, ou recusada aqui: não entra de novo.
  if (naEntrada.length) Object.assign(nota, { status: 'importada', recebimentoId: naEntrada[naEntrada.length - 1].id })
  else {
    const motivo = foraDaEntrada(banco, nota, String(item.tipo_nfe ?? '1'))
    if (motivo) Object.assign(nota, { status: 'ignorada', motivo })
  }
  pendentes(banco).push(nota)
  return nota.status === 'aguardando'
}

const mudarNota = (id: string, mudar: (n: NotaDaFocus, banco: Banco) => void) =>
  alterarBanco((b) => {
    const n = pendentes(b).find((x) => x.id === id)
    if (n) mudar(n, b)
  })

/** Espera crescente entre tentativas da mesma nota: 2, 4, 8… minutos, até 6 horas. */
const esperar = (tentativas: number) => new Date(Date.now() + Math.min(2 ** Math.min(tentativas, 12) * MINUTO, 6 * 60 * MINUTO)).toISOString()

/** Notas que alguém (ou a rodada) está processando agora: evita registrar a mesma ciência duas vezes. */
const emAndamento = new Set<string>()

/** Registra a ciência da operação (evento oficial na SEFAZ). Devolve '' ou o motivo de não ter registrado. */
async function darCiencia(token: string, nota: NotaDaFocus, quem: string): Promise<string> {
  const r = await chamar(token, `/v2/nfes_recebidas/${nota.chave}/manifesto`, { tipo: 'ciencia' })
  let lido: { status?: string; status_sefaz?: string; mensagem_sefaz?: string; mensagem?: string } = {}
  try {
    lido = JSON.parse(r.texto) as typeof lido
  } catch {
    // Sem JSON: vale o código da resposta, abaixo.
  }
  // 573 = a ciência já estava registrada (ex.: a resposta anterior se perdeu).
  const registrou = lido.status_sefaz === '573' || (r.status < 300 && (lido.status === 'evento_registrado' || ['135', '136'].includes(String(lido.status_sefaz))))
  const motivo = registrou ? '' : String(lido.mensagem_sefaz || lido.mensagem || `resposta ${r.status} da Focus`).slice(0, 300)
  await mudarNota(nota.id, (n) => {
    if (registrou) {
      // Já estava registrada por alguém: não troca o nome nem a hora.
      if (!n.cienciaEm) Object.assign(n, { cienciaEm: agora(), cienciaPorNome: quem })
      n.tentativas = 0
      delete n.cienciaErro
      delete n.cienciaEncerrada
      delete n.proximaTentativaEm
    } else {
      n.cienciaErro = motivo
      n.cienciaTentativas = (Number(n.cienciaTentativas) || 0) + 1
      n.proximaTentativaEm = esperar(n.cienciaTentativas)
      // 596 = fora do prazo: não adianta insistir.
      if (lido.status_sefaz === '596') n.cienciaEncerrada = true
    }
  })
  return motivo
}

/** Esta nota falhou agora: tenta de novo mais tarde, sem segurar as outras. */
const adiar = (id: string) =>
  mudarNota(id, (n) => {
    n.tentativas = (Number(n.tentativas) || 0) + 1
    n.proximaTentativaEm = esperar(n.tentativas)
  })

/** Baixa o XML completo e põe a nota em "Para resolver". */
async function trazerXml(token: string, nota: NotaDaFocus): Promise<'importada' | 'ignorada' | 'aguardando'> {
  const r = await chamar(token, `/v2/nfes_recebidas/${nota.chave}.xml`)
  if (r.status !== 200 || !/<(?:\w+:)?infNFe[\s>]/.test(r.texto)) {
    await adiar(nota.id)
    return 'aguardando'
  }
  try {
    await alterarBanco((b) => {
      const n = pendentes(b).find((x) => x.id === nota.id)
      if (!n || n.status !== 'aguardando' || n.situacao !== 'autorizada') return
      // Alguém importou (ou recusou) à mão enquanto o arquivo vinha.
      const jaTem = notaPorChave(b, n.chave)
      const rec = jaTem[jaTem.length - 1] ?? importarNota(b, r.texto, SISTEMA)
      if (!jaTem.length) {
        if (rec.chaveAcesso !== n.chave) throw new ErroRecebimentoCompra('O arquivo devolvido pela Focus é de outra nota.')
        rec.xml = r.texto
        rec.origem = 'focus'
      }
      Object.assign(n, { status: 'importada', recebimentoId: rec.id, importadaEm: agora() })
    })
    return 'importada'
  } catch (e) {
    if (!(e instanceof ErroRecebimentoCompra)) throw e
    await mudarNota(nota.id, (n) => void Object.assign(n, { status: 'ignorada', motivo: e.message, refazer: true }))
    return 'ignorada'
  }
}

type Resumo = { novas: number; ciencias: number; importadas: number; ignoradas: number; resta: boolean }

async function rodada(antecipada: boolean): Promise<Resumo> {
  const resumo: Resumo = { novas: 0, ciencias: 0, importadas: 0, ignoradas: 0, resta: false }

  for (let pagina = 0; ; pagina++) {
    const banco = await lerBanco()
    if (impedimento(banco)) return resumo
    const c = configDe(banco)
    const cnpj = cnpjDaEmpresa(banco)
    const lida = (c.versaoCnpj ?? cnpj) === cnpj ? Number(c.versao) || 0 : 0
    const { itens, versao } = await listarNaFocus(c.tokenProducao!, cnpj, lida)
    // As notas e a versão são gravadas juntas: se algo falhar, a próxima consulta pede de novo.
    const mudouNoMeio = await alterarBanco((b) => {
      const atual = configDe(b)
      if (atual.tokenProducao !== c.tokenProducao || atual.desde !== c.desde || cnpjDaEmpresa(b) !== cnpj) return true
      for (const item of itens) if (guardarResumo(b, item, c.desde ?? primeiroDiaDoMes())) resumo.novas++
      marcarCancelamentos(b)
      if (versao !== c.versao || c.versaoCnpj !== cnpj) gravarConfig(b, { versao, versaoCnpj: cnpj })
      return false
    })
    if (mudouNoMeio) return { ...resumo, resta: true }
    if (itens.length < 100 || versao === lida) break
    if (pagina + 1 >= configuracaoBusca.paginasPorRodada) {
      resumo.resta = true
      break
    }
  }

  const banco = await lerBanco()
  const vez = pendentes(banco).filter(
    (n) =>
      n.status === 'aguardando' &&
      n.situacao === 'autorizada' &&
      noPeriodo(n, configDe(banco).desde) &&
      (antecipada || !n.proximaTentativaEm || n.proximaTentativaEm <= agora())
  )
  let feitas = 0
  let seguidas = 0
  for (const { id } of vez) {
    if (feitas >= configuracaoBusca.notasPorRodada) {
      resumo.resta = true
      break
    }
    // Lê de novo a cada nota: desligar a busca ou a ciência no meio da rodada vale na hora.
    const atual = await lerBanco()
    if (impedimento(atual)) break
    const c = configDe(atual)
    const token = c.tokenProducao!
    const nota = pendentes(atual).find((n) => n.id === id)
    if (!nota || nota.status !== 'aguardando' || nota.situacao !== 'autorizada' || !noPeriodo(nota, c.desde) || emAndamento.has(nota.chave)) continue
    if (notaPorChave(atual, nota.chave).length) {
      await mudarNota(nota.id, (n, b) => void Object.assign(n, { status: 'importada', recebimentoId: notaPorChave(b, n.chave).at(-1)?.id }))
      continue
    }
    const faltaCiencia = !nota.completa && !temCiencia(nota)
    if (faltaCiencia && (c.cienciaAutomatica === false || nota.cienciaEncerrada)) continue
    emAndamento.add(nota.chave)
    try {
      if (faltaCiencia) {
        feitas++
        const recusa = await darCiencia(token, nota, SISTEMA.nome as string)
        seguidas = 0
        if (recusa) continue
        resumo.ciencias++
      }
      feitas++
      const fim = await trazerXml(token, nota)
      seguidas = 0
      if (fim === 'importada') resumo.importadas++
      if (fim === 'ignorada') resumo.ignoradas++
    } catch (e) {
      // Problema em uma nota não segura as outras; token, limite ou várias falhas seguidas param a rodada.
      if (!(e instanceof ErroDaFocus) || e.geral) throw e
      await adiar(nota.id)
      if (++seguidas >= configuracaoBusca.falhasSeguidas) throw e
    } finally {
      emAndamento.delete(nota.chave)
    }
  }
  return resumo
}

function textoDoResumo(r: Resumo): string {
  const partes = [
    r.importadas ? `${r.importadas} nota(s) entraram em Para resolver` : '',
    r.novas ? `${r.novas} nota(s) nova(s) encontrada(s)` : '',
    r.ciencias ? `${r.ciencias} ciência(s) registrada(s)` : '',
    r.ignoradas ? `${r.ignoradas} fora da entrada (veja o motivo na lista)` : '',
  ].filter(Boolean)
  return partes.length ? `${partes.join('; ')}.` : 'Nenhuma nota nova.'
}

type Trabalho = { id: string; status: 'rodando' | 'ok' | 'erro'; progresso: number; mensagem: string; logResumo: null }
/** No globalThis para valer mesmo quando o módulo é carregado duas vezes. */
const mundo = globalThis as {
  __erpFocusRodada?: Trabalho | null
  __erpFocusUltima?: Trabalho
  __erpFocusRelogio?: ReturnType<typeof setInterval>
  __erpFocusBuscar?: () => Promise<void>
}

/** Começa uma rodada (ou devolve a que já está rodando). A promessa nunca rejeita: o erro fica escrito. */
export function buscarNotas(antecipada = false): { trabalho: Trabalho; criado: boolean; fim: Promise<void> } {
  if (mundo.__erpFocusRodada) return { trabalho: mundo.__erpFocusRodada, criado: false, fim: Promise.resolve() }
  const trabalho: Trabalho = { id: novoId(), status: 'rodando', progresso: 10, mensagem: 'Buscando notas de compra na Focus…', logResumo: null }
  mundo.__erpFocusRodada = trabalho
  mundo.__erpFocusUltima = trabalho
  const fim = (async () => {
    let erro = ''
    let resumo: Resumo | null = null
    let usada = ''
    const identidade = (b: Banco) => {
      const c = configDe(b)
      return JSON.stringify([c.tokenProducao, c.desde, c.ligada])
    }
    try {
      usada = identidade(await lerBanco())
      resumo = await rodada(antecipada)
    } catch (e) {
      erro = e instanceof ErroDaFocus ? e.message : 'A busca de notas parou por um erro inesperado. O sistema tenta de novo sozinho.'
      if (!(e instanceof ErroDaFocus)) console.error('[focus-recebidas] rodada falhou:', e instanceof Error ? e.message : 'erro desconhecido')
    }
    const texto = resumo ? textoDoResumo(resumo) : ''
    const espera = resumo?.resta ? configuracaoBusca.intervaloComRestoMs : configuracaoBusca.intervaloMs
    try {
      await alterarBanco((b) => {
        // Configuração trocada no meio: o resultado é da antiga, e a próxima busca já está marcada para agora.
        if (identidade(b) !== usada) return
        gravarConfig(b, { ultimaEm: agora(), proximaEm: new Date(Date.now() + espera).toISOString(), erro, ...(resumo ? { ultimoResumo: texto } : {}) })
      })
    } catch {
      erro ||= 'A busca terminou, mas não foi possível gravar o resultado.'
    }
    Object.assign(trabalho, { status: erro ? 'erro' : 'ok', progresso: 100, mensagem: erro || texto })
    mundo.__erpFocusRodada = null
  })()
  return { trabalho, criado: true, fim }
}

/** O relógio chama: roda só se a busca está ligada e chegou a hora. */
export async function buscarSeChegouAHora(): Promise<void> {
  if (mundo.__erpFocusRodada) return
  const banco = await lerBanco()
  const proxima = configDe(banco).proximaEm
  if (impedimento(banco) || (proxima && proxima > agora())) return
  await buscarNotas().fim
}

/** Liga o relógio (um por processo). A rota chama ao ser carregada; os testes não ligam. */
export function ligarBuscaDeNotas() {
  mundo.__erpFocusBuscar = buscarSeChegouAHora
  if (mundo.__erpFocusRelogio || process.env.VITEST) return
  mundo.__erpFocusRelogio = setInterval(() => void mundo.__erpFocusBuscar?.().catch(() => undefined), configuracaoBusca.relogioMs)
  mundo.__erpFocusRelogio.unref?.()
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

async function salvarConfig(corpo: Record<string, unknown>): Promise<Resposta> {
  const novoToken = String(corpo.tokenProducao ?? '').trim()
  if (novoToken && novoToken.length < 10) return falha('O token de produção está incompleto. Copie de novo no painel da Focus.')
  const desde = String(corpo.desde ?? '').trim()
  if (!dataValida(desde)) return falha('Informe a data “Buscar notas emitidas a partir de”.')
  const banco = await lerBanco()
  const token = novoToken || configDe(banco).tokenProducao || ''
  const ligada = corpo.ligada === true
  if (ligada && !token) return falha('Informe o token de produção da Focus para ligar a busca.')
  const cnpj = cnpjDaEmpresa(banco)
  if (ligada && cnpj.length !== 14) return falha('Cadastre o CNPJ da empresa em Cadastros › Empresas.')
  // Confere antes de gravar: token errado ou recebimento desligado na Focus aparece na hora.
  if (ligada || novoToken) {
    try {
      await listarNaFocus(token, cnpj, Number(configDe(banco).versao) || 0)
    } catch (e) {
      if (e instanceof ErroDaFocus) return falha(`${e.message.replace(' O sistema tenta de novo sozinho.', '').replace(' Ele tenta de novo sozinho.', '')} Nada foi salvo.`)
      throw e
    }
  }
  const config = await alterarBanco((b) => {
    const atual = configDe(b)
    const recomecar = (atual.desde ?? '') !== desde || (!!novoToken && novoToken !== atual.tokenProducao)
    gravarConfig(b, {
      ...(novoToken ? { tokenProducao: novoToken } : {}),
      ligada,
      cienciaAutomatica: corpo.cienciaAutomatica !== false,
      desde,
      erro: '',
      // Data ou token novos: relê a lista toda (o que já entrou não entra de novo).
      ...(recomecar ? { versao: 0 } : {}),
      proximaEm: agora(),
    })
    // Recusadas na importação ganham nova chance (ex.: a empresa do destinatário foi cadastrada depois).
    for (const n of pendentes(b)) {
      if (n.status !== 'ignorada' || !n.refazer) continue
      n.status = 'aguardando'
      delete n.refazer
      delete n.motivo
      delete n.proximaTentativaEm
    }
    return configParaTela(b)
  })
  return { corpo: { config, mensagem: ligada ? 'Busca automática ligada. A primeira consulta começa em até um minuto.' : 'Configuração salva. A busca automática está desligada.' } }
}

async function cienciaManual(id: string, usuario: Registro): Promise<Resposta> {
  const banco = await lerBanco()
  const motivo = impedimento(banco)
  if (motivo) return falha(motivo, 409)
  const nota = pendentes(banco).find((n) => n.id === id)
  if (!nota) return falha('Nota não encontrada na lista da Focus.', 404)
  if (nota.status !== 'aguardando' || nota.situacao !== 'autorizada') return falha('Esta nota não está esperando ciência.', 409)
  if (temCiencia(nota)) return falha('A ciência desta nota já foi registrada.', 409)
  if (emAndamento.has(nota.chave)) return falha('Esta nota já está sendo processada agora. Aguarde um instante.', 409)
  const token = configDe(banco).tokenProducao!
  let fim: 'importada' | 'ignorada' | 'aguardando'
  emAndamento.add(nota.chave)
  try {
    const recusa = await darCiencia(token, nota, String(usuario.nome ?? ''))
    if (recusa) return falha(`A SEFAZ não registrou a ciência: ${recusa}`, 502)
    // A ciência já valeu: se o arquivo ainda não veio (ou a Focus falhou agora), a busca automática continua.
    fim = await trazerXml(token, nota).catch((e: unknown) => {
      if (e instanceof ErroDaFocus) return 'aguardando' as const
      throw e
    })
  } catch (e) {
    if (e instanceof ErroDaFocus) return falha(e.message, 502)
    throw e
  } finally {
    emAndamento.delete(nota.chave)
  }
  const mensagem =
    fim === 'importada'
      ? 'Ciência registrada e nota colocada em Para resolver.'
      : fim === 'ignorada'
        ? 'Ciência registrada, mas a nota não entra na Entrada de Notas. Veja o motivo na lista.'
        : 'Ciência registrada. A nota entra sozinha quando a SEFAZ liberar o arquivo completo.'
  return { corpo: { mensagem } }
}

/** Rotas da busca. null = não é daqui (a lista e o XML das notas importadas ficam em entrada-notas.ts). */
export async function tratarBuscaDeNotas(metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): Promise<Resposta | null> {
  if (segmentos[0] !== 'focus-nfe') return null
  const [, recurso, id, extra, acao] = segmentos
  if (recurso === 'recebidas' && !id) {
    if (metodo === 'GET') return { corpo: { config: configParaTela(await lerBanco()) } }
    if (metodo === 'POST') return salvarConfig(corpo)
  }
  if (recurso === 'nfe-recebidas' && id === 'pendentes') {
    if (metodo === 'GET' && !extra) return { corpo: pendentesParaTela(await lerBanco()) }
    if (metodo === 'POST' && extra && acao === 'ciencia') return cienciaManual(extra, usuario)
    return falha('Rota da busca de notas não encontrada.', 404)
  }
  if (recurso === 'jobs') {
    if (metodo === 'POST' && id === 'sincronizar') {
      const motivo = impedimento(await lerBanco())
      if (motivo) return falha(motivo, 409)
      const { trabalho, criado } = buscarNotas(true)
      return { corpo: { jobId: trabalho.id, status: trabalho.status, criado } }
    }
    if (metodo === 'GET' && id) {
      const trabalho = [mundo.__erpFocusRodada, mundo.__erpFocusUltima].find((t) => t?.id === id)
      return trabalho ? { corpo: { job: trabalho } } : falha('Esta busca não existe mais. Clique em BUSCAR de novo.', 404)
    }
    return falha('Rota da busca de notas não encontrada.', 404)
  }
  return null
}
