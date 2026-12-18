/**
 * Transmissão das notas fiscais à SEFAZ pela Focus NFe (API v2, NF-e modelo 55).
 *
 * AMBIENTE: por enquanto SÓ HOMOLOGAÇÃO (notas de teste, sem valor fiscal). O endereço de
 * produção não é usado em lugar nenhum daqui; liberar produção exige mudar este arquivo.
 *
 *   transmitirNota(id)   → envia (ou reenvia, se rejeitada) e acompanha até sair do processamento
 *   consultarNota(id)    → atualiza a situação pela Focus
 *   cancelarNaSefaz(id)  → cancela na SEFAZ uma nota autorizada (antes do cancelamento local)
 *   transmitirPendentes()→ em segundo plano: envia as notas geradas automaticamente
 *                          (caixa, saída do estoque, devolução) que ficaram "aguardando envio"
 */
import { alterarBanco, colecao, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { parametrosPorNcm } from '@/lib/servidor/ncms'
import { conferirNotaParaFocus, montarNotaFocus, type EmitenteFocus } from '@/lib/focus-nfe-nota'
import type { NotaFiscal, ParticipanteNota, SituacaoSefaz, StatusSefaz } from '@/lib/notas-fiscais'

export const AMBIENTE_EMISSAO = 'homologacao' as const
const HOST = 'https://homologacao.focusnfe.com.br'

export type ResultadoTransmissao = { ok: boolean; mensagem: string; nota?: NotaFiscal }

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const notas = (banco: Banco) => colecao(banco, 'notasFiscais') as unknown as NotaFiscal[]

function tokenFocus(banco: Banco): string {
  return String((banco.focusNfe as { apiToken?: string } | undefined)?.apiToken ?? '')
}

export function focusConfigurada(banco: Banco): boolean {
  return tokenFocus(banco).length >= 10
}

/** Empresa emitente da nota: a do CNPJ da nota, senão a primeira ativa. */
function empresaDaNota(banco: Banco, nota: NotaFiscal): Registro | undefined {
  const empresas = colecao(banco, 'empresas')
  const cnpj = digitos(nota.emitente.documento)
  return empresas.find((e) => digitos(e.cnpj) === cnpj) ?? empresas.find((e) => e.active !== false)
}

function emitenteFocus(e: Registro | undefined, nota: NotaFiscal): EmitenteFocus {
  return {
    cnpj: String(e?.cnpj ?? nota.emitente.documento),
    nome: String(e?.name ?? e?.nome ?? nota.emitente.nome),
    inscricaoEstadual: String(e?.inscricaoEstadual ?? ''),
    regimeTributario: String(e?.regimeTributario ?? '3'),
    logradouro: String(e?.logradouro ?? ''),
    numero: String(e?.numero ?? ''),
    complemento: String(e?.complemento ?? ''),
    bairro: String(e?.bairro ?? ''),
    cidade: String(e?.cidade ?? nota.emitente.cidade ?? ''),
    uf: String(e?.estado ?? nota.emitente.uf ?? ''),
    cep: String(e?.cep ?? ''),
    codigoMunicipio: String(e?.codigoMunicipio ?? ''),
    telefone: String(e?.phone ?? ''),
  }
}

/** Completa o endereço do destinatário com o cadastro (cliente/fornecedor do mesmo documento). */
function destinatarioCompleto(banco: Banco, d: ParticipanteNota): ParticipanteNota {
  const doc = digitos(d.documento)
  const cad = [...colecao(banco, 'clientes'), ...colecao(banco, 'fornecedores')].find((p) => doc && digitos(p.cnpj ?? p.cpf) === doc)
  if (!cad) return d
  const s = (v: unknown) => (v === null || v === undefined ? '' : String(v))
  return {
    ...d,
    ie: d.ie || s(cad.ie) || undefined,
    logradouro: d.logradouro || s(cad.logradouro),
    numero: d.numero || s(cad.numero),
    complemento: d.complemento || s(cad.complemento),
    bairro: d.bairro || s(cad.bairro),
    cidade: d.cidade || s(cad.cidade),
    uf: d.uf || s(cad.estado ?? cad.uf),
    cep: d.cep || s(cad.cep),
    codigoMunicipio: d.codigoMunicipio || s(cad.codigoIbge ?? cad.codigoMunicipio),
    indicadorIe: d.indicadorIe || s(cad.indicadorIe),
    email: d.email || s(cad.email),
    telefone: d.telefone || s(cad.telefone ?? cad.celular),
  }
}

/** Chave da nota original para a devolução (venda: a nota de saída do pedido; compra: informada). */
function chaveReferenciada(banco: Banco, nota: NotaFiscal): string | null {
  if (nota.chaveReferenciada) return nota.chaveReferenciada
  if (nota.natureza !== 'devolucao-venda' || !nota.devolucaoId) return null
  const dev = colecao(banco, 'devolucoesVenda').find((x) => x.id === nota.devolucaoId)
  // Pedido com mais de um tipo de entrega: a devolução referencia a nota da parte devolvida.
  const original = notas(banco).find(
    (n) => n.pedidoId && n.pedidoId === dev?.pedidoId && (!dev?.parteId || n.parteId === dev.parteId) && n.tipo === 'saida' && n.sefaz?.status === 'autorizada'
  )
  return original?.sefaz?.chave ?? null
}

function formaPagamento(banco: Banco, nota: NotaFiscal): string | null {
  if (!nota.pedidoId) return null
  const p = colecao(banco, 'pedidosVenda').find((x) => x.id === nota.pedidoId)
  return String((p?.pagamento as { forma?: string } | undefined)?.forma ?? p?.condicaoPagamento ?? '') || null
}

/** Pagamento dividido no caixa: as partes (forma e valor). */
function partesPagamento(banco: Banco, nota: NotaFiscal): { forma: string; valor: number }[] | null {
  if (!nota.pedidoId) return null
  const p = colecao(banco, 'pedidosVenda').find((x) => x.id === nota.pedidoId)
  const partes = (p?.pagamento as { partes?: { forma: string; valor: number }[] | null } | undefined)?.partes
  return Array.isArray(partes) && partes.length > 1 ? partes.map((x) => ({ forma: x.forma, valor: Number(x.valor) || 0 })) : null
}

type RespostaFocus = { status: number; dados: Record<string, unknown> }

async function chamarFocus(token: string, metodo: 'GET' | 'POST' | 'DELETE', caminho: string, corpo?: unknown): Promise<RespostaFocus> {
  const r = await fetch(`${HOST}${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}`,
      ...(corpo ? { 'Content-Type': 'application/json' } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(30000),
  })
  const texto = await r.text()
  let dados: Record<string, unknown> = {}
  try {
    dados = texto ? (JSON.parse(texto) as Record<string, unknown>) : {}
  } catch {
    dados = { mensagem: texto.slice(0, 300) }
  }
  return { status: r.status, dados }
}

/** Mensagem de erro da Focus em texto (inclui a lista de erros, se vier). */
export function mensagemFocus(dados: Record<string, unknown>, padrao: string): string {
  const erros = Array.isArray(dados.erros) ? (dados.erros as { mensagem?: string; campo?: string }[]) : []
  const lista = erros.map((e) => [e.campo, e.mensagem].filter(Boolean).join(': ')).filter(Boolean)
  const principal = String(dados.mensagem_sefaz ?? dados.mensagem ?? '').trim()
  const texto = [principal, ...lista].filter(Boolean).join(' · ')
  return texto || padrao
}

const urlFocus = (caminho: unknown) => {
  const c = String(caminho ?? '')
  if (!c) return null
  return /^https?:\/\//.test(c) ? c : `${HOST}${c.startsWith('/') ? '' : '/'}${c}`
}

/** Situação da nota a partir da resposta de consulta/emissão da Focus. */
export function situacaoDaFocus(dados: Record<string, unknown>, anterior: Partial<SituacaoSefaz>): SituacaoSefaz {
  const mapa: Record<string, StatusSefaz> = {
    processando_autorizacao: 'processando',
    autorizado: 'autorizada',
    erro_autorizacao: 'rejeitada',
    denegado: 'rejeitada',
    cancelado: 'cancelada',
  }
  const status = mapa[String(dados.status ?? '')] ?? anterior.status ?? 'processando'
  const codigo = dados.status_sefaz ? String(dados.status_sefaz) : null
  const mensagens: Record<StatusSefaz, string> = {
    pendente: 'Aguardando envio.',
    processando: 'Enviada; a SEFAZ ainda está processando.',
    autorizada: 'Autorizada pela SEFAZ (homologação, sem valor fiscal).',
    rejeitada: 'Rejeitada pela SEFAZ.',
    cancelada: 'Cancelada na SEFAZ.',
    erro_envio: 'Não enviada.',
  }
  const detalhe = status === 'rejeitada' ? mensagemFocus(dados, '') : String(dados.mensagem_sefaz ?? '')
  return {
    ambiente: AMBIENTE_EMISSAO,
    ref: anterior.ref,
    tentativas: anterior.tentativas,
    status,
    codigoSefaz: codigo ?? anterior.codigoSefaz ?? null,
    mensagem: status === 'rejeitada' && detalhe ? `Rejeitada pela SEFAZ${codigo ? ` (${codigo})` : ''}: ${detalhe}` : mensagens[status] + (detalhe && status !== 'autorizada' ? ` ${detalhe}` : ''),
    chave: dados.chave_nfe ? String(dados.chave_nfe) : anterior.chave ?? null,
    danfeUrl: urlFocus(dados.caminho_danfe) ?? anterior.danfeUrl ?? null,
    xmlUrl: urlFocus(dados.caminho_xml_nota_fiscal) ?? anterior.xmlUrl ?? null,
    xmlCancelamentoUrl: urlFocus(dados.caminho_xml_cancelamento) ?? anterior.xmlCancelamentoUrl ?? null,
    atualizadaEm: new Date().toISOString(),
  }
}

async function gravarSituacao(id: string, sefaz: SituacaoSefaz): Promise<NotaFiscal | undefined> {
  return alterarBanco((banco) => {
    const n = notas(banco).find((x) => x.id === id)
    if (n) n.sefaz = sefaz
    return n ? { ...n } : undefined
  })
}

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms))
const emEnvio = new Set<string>()
export const estaEmEnvio = (id: string) => emEnvio.has(id)

/** Consulta a Focus e grava a situação. */
export async function consultarNota(id: string): Promise<ResultadoTransmissao> {
  const banco = await lerBanco()
  const nota = notas(banco).find((n) => n.id === id)
  if (!nota) return { ok: false, mensagem: 'Nota não encontrada.' }
  if (!nota.sefaz?.ref) return { ok: false, mensagem: `A nota nº ${nota.numero} ainda não foi enviada à SEFAZ.`, nota }
  const token = tokenFocus(banco)
  if (!token) return { ok: false, mensagem: 'Salve o token da Focus NFe em Configurações › Focus NFe.', nota }
  try {
    const r = await chamarFocus(token, 'GET', `/v2/nfe/${encodeURIComponent(nota.sefaz.ref)}`)
    if (r.status === 404) return { ok: false, mensagem: 'A Focus não encontrou esta nota. Envie de novo.', nota }
    if (r.status >= 400) return { ok: false, mensagem: mensagemFocus(r.dados, `A Focus respondeu ${r.status}.`), nota }
    const sefaz = situacaoDaFocus(r.dados, nota.sefaz)
    const atualizada = await gravarSituacao(id, sefaz)
    return { ok: sefaz.status !== 'rejeitada', mensagem: `Nota nº ${nota.numero}: ${sefaz.mensagem}`, nota: atualizada }
  } catch {
    return { ok: false, mensagem: 'Sem conexão com a Focus NFe agora. Tente consultar de novo em instantes.', nota }
  }
}

/** Envia a nota à SEFAZ (homologação) e acompanha por alguns segundos. */
export async function transmitirNota(id: string): Promise<ResultadoTransmissao> {
  if (emEnvio.has(id)) return { ok: false, mensagem: 'Esta nota já está sendo enviada. Aguarde.' }
  emEnvio.add(id)
  try {
    const banco = await lerBanco()
    const nota = notas(banco).find((n) => n.id === id)
    if (!nota) return { ok: false, mensagem: 'Nota não encontrada.' }
    if (nota.status === 'cancelada') return { ok: false, mensagem: `A nota nº ${nota.numero} está cancelada.`, nota }
    const atual = nota.sefaz?.status
    if (atual === 'autorizada') return { ok: true, mensagem: `A nota nº ${nota.numero} já está autorizada.`, nota }
    if (atual === 'processando') return consultarNota(id)
    const token = tokenFocus(banco)
    if (!token) return { ok: false, mensagem: 'Salve o token da Focus NFe em Configurações › Focus NFe para transmitir.', nota }

    const empresa = empresaDaNota(banco, nota)
    const emitente = emitenteFocus(empresa, nota)
    const notaCompleta: NotaFiscal = { ...nota, destinatario: destinatarioCompleto(banco, nota.destinatario) }
    const ctx = {
      homologacao: true,
      emitente,
      formaPagamento: formaPagamento(banco, nota),
      partesPagamento: partesPagamento(banco, nota),
      chaveReferenciada: chaveReferenciada(banco, nota),
      ncms: parametrosPorNcm(banco),
    }
    const erros = conferirNotaParaFocus(notaCompleta, ctx)
    if (erros.length) {
      const sefaz: SituacaoSefaz = { ambiente: AMBIENTE_EMISSAO, status: 'erro_envio', ref: nota.sefaz?.ref, tentativas: nota.sefaz?.tentativas ?? 0, mensagem: `Não enviada: ${erros.join(' ')}`, atualizadaEm: new Date().toISOString() }
      const n = await gravarSituacao(id, sefaz)
      return { ok: false, mensagem: `Nota nº ${nota.numero} não enviada: ${erros.join(' ')}`, nota: n }
    }

    // Nova referência a cada tentativa depois de rejeição (o número da nota é o mesmo).
    const tentativas = (nota.sefaz?.tentativas ?? 0) + 1
    const ref = `nf${nota.serie}-${nota.numero}-${nota.id.slice(0, 8)}-t${tentativas}`
    const payload = montarNotaFocus(notaCompleta, ctx)
    let r: RespostaFocus
    try {
      r = await chamarFocus(token, 'POST', `/v2/nfe?ref=${encodeURIComponent(ref)}`, payload)
    } catch {
      const sefaz: SituacaoSefaz = { ambiente: AMBIENTE_EMISSAO, status: 'erro_envio', ref, tentativas, mensagem: 'Sem conexão com a Focus NFe. Envie de novo em instantes.', atualizadaEm: new Date().toISOString() }
      const n = await gravarSituacao(id, sefaz)
      return { ok: false, mensagem: `Nota nº ${nota.numero}: sem conexão com a Focus NFe.`, nota: n }
    }
    if (r.status === 401 || r.status === 403) {
      const sefaz: SituacaoSefaz = { ambiente: AMBIENTE_EMISSAO, status: 'erro_envio', ref, tentativas, mensagem: 'A Focus recusou o token de homologação. Confira em Configurações › Focus NFe.', atualizadaEm: new Date().toISOString() }
      const n = await gravarSituacao(id, sefaz)
      return { ok: false, mensagem: sefaz.mensagem, nota: n }
    }
    if (r.status >= 400) {
      const msg = mensagemFocus(r.dados, `A Focus respondeu ${r.status}.`)
      const sefaz: SituacaoSefaz = { ambiente: AMBIENTE_EMISSAO, status: 'erro_envio', ref, tentativas, mensagem: `A Focus não aceitou a nota: ${msg}`, atualizadaEm: new Date().toISOString() }
      const n = await gravarSituacao(id, sefaz)
      return { ok: false, mensagem: `Nota nº ${nota.numero}: ${sefaz.mensagem}`, nota: n }
    }
    let sefaz = situacaoDaFocus(r.dados, { ref, tentativas, status: 'processando' })
    let n = await gravarSituacao(id, sefaz)
    // A Focus processa em segundo plano: acompanha por até ~8 segundos.
    for (let i = 0; i < 4 && sefaz.status === 'processando'; i++) {
      await espera(2000)
      try {
        const c = await chamarFocus(token, 'GET', `/v2/nfe/${encodeURIComponent(ref)}`)
        if (c.status < 400) {
          sefaz = situacaoDaFocus(c.dados, sefaz)
          n = await gravarSituacao(id, sefaz)
        }
      } catch {
        break
      }
    }
    return { ok: sefaz.status === 'autorizada' || sefaz.status === 'processando', mensagem: `Nota nº ${nota.numero}: ${sefaz.mensagem}`, nota: n }
  } finally {
    emEnvio.delete(id)
  }
}

/** Cancela na SEFAZ uma nota autorizada. Devolve erro em texto se a SEFAZ não cancelou. */
export async function cancelarNaSefaz(id: string, justificativa: string): Promise<{ ok: true; sefaz?: SituacaoSefaz } | { ok: false; mensagem: string }> {
  const banco = await lerBanco()
  const nota = notas(banco).find((n) => n.id === id)
  if (!nota) return { ok: false, mensagem: 'Nota não encontrada.' }
  const s = nota.sefaz
  if (!s || s.status === 'pendente' || s.status === 'erro_envio' || s.status === 'rejeitada' || s.status === 'cancelada') return { ok: true }
  if (s.status === 'processando') return { ok: false, mensagem: `A nota nº ${nota.numero} ainda está em processamento na SEFAZ. Clique em "Consultar" e cancele depois.` }
  const token = tokenFocus(banco)
  if (!token || !s.ref) return { ok: false, mensagem: 'Sem o token da Focus NFe não dá para cancelar na SEFAZ uma nota autorizada.' }
  try {
    const r = await chamarFocus(token, 'DELETE', `/v2/nfe/${encodeURIComponent(s.ref)}`, { justificativa: justificativa.trim().slice(0, 255) })
    if (r.status >= 400 || r.dados.status !== 'cancelado') {
      return { ok: false, mensagem: `A SEFAZ não cancelou a nota nº ${nota.numero}: ${mensagemFocus(r.dados, `resposta ${r.status}`)}` }
    }
    return { ok: true, sefaz: situacaoDaFocus(r.dados, s) }
  } catch {
    return { ok: false, mensagem: 'Sem conexão com a Focus NFe. A nota não foi cancelada; tente de novo.' }
  }
}

/** Marca a nota recém-gerada para envio automático (quando a Focus está configurada). */
export function marcarParaEnvio(banco: Banco, nota: NotaFiscal) {
  if (!focusConfigurada(banco)) return
  nota.sefaz = { ambiente: AMBIENTE_EMISSAO, status: 'pendente', mensagem: 'Aguardando envio à SEFAZ.', tentativas: 0, atualizadaEm: new Date().toISOString() }
}

let varrendo = false
/** Envia, uma a uma e em segundo plano, as notas "aguardando envio". */
export function transmitirPendentes(): void {
  if (varrendo) return
  varrendo = true
  void (async () => {
    try {
      const banco = await lerBanco()
      if (!focusConfigurada(banco)) return
      const ids = notas(banco)
        .filter((n) => n.status === 'gerada' && n.sefaz?.status === 'pendente')
        .map((n) => n.id)
      for (const id of ids) await transmitirNota(id).catch(() => undefined)
    } catch {
      // segue: a nota continua "aguardando envio" e pode ser enviada pela tela
    } finally {
      varrendo = false
    }
  })()
}
