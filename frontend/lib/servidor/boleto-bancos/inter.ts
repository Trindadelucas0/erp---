/**
 * Banco Inter — API Cobrança v3 (boleto com Pix).
 * Documentação: https://developers.inter.co/references/cobranca-bolepix
 *
 *   POST /oauth/v2/token                       → token (vale 60 min; reaproveitado)
 *   POST /cobranca/v3/cobrancas                → emite (assíncrono) e devolve codigoSolicitacao
 *   GET  /cobranca/v3/cobrancas/{id}           → situação, nosso número, linha digitável, Pix
 *   GET  /cobranca/v3/cobrancas/{id}/pdf       → PDF em base64
 *   POST /cobranca/v3/cobrancas/{id}/cancelar  → cancela
 *   PUT  /cobranca/v3/cobrancas/webhook        → endereço que o banco avisa
 *
 * Toda chamada usa o certificado e a chave da integração (mTLS).
 */
import { createHash } from 'node:crypto'
import { requisitar } from './http'
import {
  ErroBancoBoleto,
  type BoletoNoBanco,
  type ConectorBoleto,
  type ConectorExtrato,
  type ConectorPix,
  type CredenciaisBoleto,
  type LancamentoNoBanco,
  type PedidoDeBoleto,
  type PixNoBanco,
  type SituacaoNoBanco,
  type SituacaoPix,
  type Transporte,
} from './tipos'

const ENDERECOS: Record<string, string> = {
  producao: 'https://cdpj.partners.bancointer.com.br',
  homologacao: 'https://cdpj-sandbox.partners.uatinter.co',
}

const ESCOPOS = 'boleto-cobranca.read boleto-cobranca.write'

/** Fora de produção, os testes apontam o conector para um banco de mentira local. */
function enderecoBase(c: CredenciaisBoleto): string {
  const deTeste = process.env.NODE_ENV !== 'production' ? process.env.ERP_BOLETO_URL_TESTE : ''
  return deTeste || ENDERECOS[c.ambiente] || ENDERECOS.homologacao
}

const SITUACOES: Record<string, SituacaoNoBanco> = {
  EM_PROCESSAMENTO: 'processando',
  A_RECEBER: 'emitido',
  ATRASADO: 'emitido',
  PROTESTO: 'emitido',
  RECEBIDO: 'pago',
  MARCADO_RECEBIDO: 'pago',
  CANCELADO: 'cancelado',
  EXPIRADO: 'cancelado',
  FALHA_EMISSAO: 'falha',
}

const cortar = (v: unknown, tamanho: number) => String(v ?? '').trim().slice(0, tamanho)
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** Frase do erro que o Inter devolve ({ title, detail, violacoes: [{ razao, propriedade }] }). */
export function mensagemDoErroInter(status: number, texto: string, permissao = 'Cobrança'): string {
  let corpo: Record<string, unknown> = {}
  try {
    corpo = JSON.parse(texto) as Record<string, unknown>
  } catch {
    // resposta sem JSON
  }
  const violacoes = Array.isArray(corpo.violacoes)
    ? (corpo.violacoes as Record<string, unknown>[])
        .map((v) => [v.propriedade, v.razao].filter(Boolean).join(': '))
        .filter(Boolean)
        .join('; ')
    : ''
  const detalhe = [corpo.detail ?? corpo.title ?? corpo.error_description ?? corpo.error ?? corpo.message, violacoes].filter(Boolean).join(' — ')
  if (status === 401 || status === 403) {
    return `O Inter recusou o acesso (${status})${detalhe ? `: ${detalhe}` : ''}. Confira o Client ID, o Client Secret e se a integração tem a permissão de ${permissao}.`
  }
  if (status === 429) return 'O Inter pediu para esperar: muitas chamadas em pouco tempo. Tente de novo em um minuto.'
  if (status >= 500) return `O Inter está fora do ar ou em manutenção (${status}). Tente de novo em instantes.`
  return `O Inter recusou o pedido (${status})${detalhe ? `: ${detalhe}` : ''}.`
}

/** Token e chamadas ao Inter para um conjunto de permissões (cada serviço pede o seu token). */
function criarAcesso(transporte: Transporte, escopos: string, permissao: string) {
  const tokens = new Map<string, { token: string; expiraEm: number }>()
  const chaveDoToken = (c: CredenciaisBoleto) =>
    createHash('sha256').update([enderecoBase(c), c.clientId, c.clientSecret, c.certificadoPem, escopos].join('|')).digest('hex')

  async function obterToken(c: CredenciaisBoleto): Promise<string> {
    const chave = chaveDoToken(c)
    const guardado = tokens.get(chave)
    if (guardado && guardado.expiraEm > Date.now() + 60_000) return guardado.token
    const corpo = new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, grant_type: 'client_credentials', scope: escopos }).toString()
    const r = await transporte({
      url: `${enderecoBase(c)}/oauth/v2/token`,
      metodo: 'POST',
      cabecalhos: { 'Content-Type': 'application/x-www-form-urlencoded' },
      corpo,
      certificadoPem: c.certificadoPem,
      chavePem: c.chavePem,
    })
    if (r.status < 200 || r.status >= 300) throw new ErroBancoBoleto(mensagemDoErroInter(r.status, r.texto, permissao), r.status)
    let dados: { access_token?: string; expires_in?: number } = {}
    try {
      dados = JSON.parse(r.texto) as typeof dados
    } catch {
      // tratado abaixo
    }
    if (!dados.access_token) throw new ErroBancoBoleto('O Inter não devolveu o token de acesso. Tente de novo em instantes.')
    tokens.set(chave, { token: dados.access_token, expiraEm: Date.now() + (Number(dados.expires_in) || 3600) * 1000 })
    return dados.access_token
  }

  async function chamar(
    c: CredenciaisBoleto,
    metodo: 'GET' | 'POST' | 'PUT' | 'PATCH',
    caminho: string,
    corpo?: unknown,
    aceitar: number[] = []
  ): Promise<{ status: number; dados: Record<string, unknown> }> {
    for (let tentativa = 0; ; tentativa++) {
      const token = await obterToken(c)
      const r = await transporte({
        url: `${enderecoBase(c)}${caminho}`,
        metodo,
        cabecalhos: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(c.contaCorrente ? { 'x-conta-corrente': c.contaCorrente } : {}),
        },
        corpo: corpo !== undefined ? JSON.stringify(corpo) : undefined,
        certificadoPem: c.certificadoPem,
        chavePem: c.chavePem,
      })
      // Token recusado: pode ter sido revogado antes da hora. Pede outro uma vez.
      if (r.status === 401 && tentativa === 0) {
        tokens.delete(chaveDoToken(c))
        continue
      }
      if ((r.status < 200 || r.status >= 300) && !aceitar.includes(r.status)) {
        throw new ErroBancoBoleto(mensagemDoErroInter(r.status, r.texto, permissao), r.status)
      }
      let dados: Record<string, unknown> = {}
      try {
        dados = r.texto ? (JSON.parse(r.texto) as Record<string, unknown>) : {}
      } catch {
        // corpo vazio ou sem JSON (204, 202)
      }
      return { status: r.status, dados }
    }
  }

  return { obterToken, chamar }
}

const rotuloAmbiente = (c: CredenciaisBoleto) => (c.ambiente === 'producao' ? 'Produção' : 'Homologação (sandbox)')

export function criarConectorInter(transporte: Transporte = requisitar): ConectorBoleto {
  const { obterToken, chamar } = criarAcesso(transporte, ESCOPOS, 'Cobrança')

  function paraBoleto(idNoBanco: string, dados: Record<string, unknown>): BoletoNoBanco {
    const cobranca = (dados.cobranca ?? {}) as Record<string, unknown>
    const boleto = (dados.boleto ?? {}) as Record<string, unknown>
    const pix = (dados.pix ?? {}) as Record<string, unknown>
    const original = String(cobranca.situacao ?? '')
    const recebido = Number(String(cobranca.valorTotalRecebido ?? '').replace(',', '.'))
    return {
      idNoBanco,
      situacao: SITUACOES[original] ?? 'processando',
      situacaoOriginal: original,
      nossoNumero: String(boleto.nossoNumero ?? ''),
      linhaDigitavel: String(boleto.linhaDigitavel ?? ''),
      codigoBarras: String(boleto.codigoBarras ?? ''),
      pixCopiaECola: String(pix.pixCopiaECola ?? ''),
      valorRecebido: Number.isFinite(recebido) && recebido > 0 ? recebido : null,
      dataSituacao: cobranca.dataSituacao ? String(cobranca.dataSituacao).slice(0, 10) : null,
    }
  }

  return {
    banco: 'inter',
    nome: 'Banco Inter',
    valorMinimo: 2.5,

    async testar(c) {
      await obterToken(c)
      // Prova que o token serve para a API de cobrança (404 = sem aviso cadastrado, também é sucesso).
      await chamar(c, 'GET', '/cobranca/v3/cobrancas/webhook', undefined, [404])
      return `Conexão com o Banco Inter funcionando em ${rotuloAmbiente(c)}. Credenciais e certificado aceitos.`
    },

    async emitir(c, pedido: PedidoDeBoleto) {
      const p = pedido.pagador
      const corpo: Record<string, unknown> = {
        seuNumero: cortar(pedido.seuNumero, 15),
        valorNominal: Math.round(pedido.valor * 100) / 100,
        dataVencimento: pedido.vencimento,
        numDiasAgenda: Math.max(0, Math.min(60, Math.round(pedido.diasAposVencimento))),
        pagador: {
          cpfCnpj: soDigitos(p.cpfCnpj),
          tipoPessoa: p.tipoPessoa,
          nome: cortar(p.nome, 100),
          endereco: cortar(p.endereco, 100),
          numero: cortar(p.numero, 10),
          complemento: cortar(p.complemento, 30),
          bairro: cortar(p.bairro, 60),
          cidade: cortar(p.cidade, 60),
          uf: cortar(p.uf, 2).toUpperCase(),
          cep: soDigitos(p.cep),
          ...(p.email && p.email.length <= 50 ? { email: p.email } : {}),
        },
      }
      if (pedido.multaPercentual > 0) corpo.multa = { codigo: 'PERCENTUAL', taxa: Math.round(pedido.multaPercentual * 100) / 100 }
      if (pedido.jurosPercentualMes > 0) corpo.mora = { codigo: 'TAXAMENSAL', taxa: Math.round(pedido.jurosPercentualMes * 100) / 100 }
      const { dados } = await chamar(c, 'POST', '/cobranca/v3/cobrancas', corpo)
      const idNoBanco = String(dados.codigoSolicitacao ?? '')
      if (!idNoBanco) throw new ErroBancoBoleto('O Inter aceitou o pedido mas não devolveu o código do boleto. Use "Tentar de novo".')
      return { idNoBanco }
    },

    async consultar(c, idNoBanco) {
      const { dados } = await chamar(c, 'GET', `/cobranca/v3/cobrancas/${encodeURIComponent(idNoBanco)}`)
      return paraBoleto(idNoBanco, dados)
    },

    async localizar(c, seuNumero, vencimento) {
      const filtro = new URLSearchParams({ dataInicial: vencimento, dataFinal: vencimento, filtrarDataPor: 'VENCIMENTO', seuNumero: cortar(seuNumero, 15) })
      const { dados } = await chamar(c, 'GET', `/cobranca/v3/cobrancas?${filtro.toString()}`)
      const lista = Array.isArray(dados.cobrancas) ? (dados.cobrancas as Record<string, unknown>[]) : []
      for (const item of lista) {
        const cobranca = ((item.cobranca as Record<string, unknown> | undefined) ?? item) as Record<string, unknown>
        if (String(cobranca.seuNumero ?? '') !== cortar(seuNumero, 15)) continue
        const situacao = SITUACOES[String(cobranca.situacao ?? '')]
        if (situacao === 'cancelado' || situacao === 'falha') continue
        const id = String(cobranca.codigoSolicitacao ?? '')
        if (id) return id
      }
      return null
    },

    async pdf(c, idNoBanco) {
      const { dados } = await chamar(c, 'GET', `/cobranca/v3/cobrancas/${encodeURIComponent(idNoBanco)}/pdf`)
      const base64 = String(dados.pdf ?? '')
      if (!base64) throw new ErroBancoBoleto('O Inter ainda não tem o PDF deste boleto. Tente de novo em instantes.')
      return Buffer.from(base64, 'base64')
    },

    async cancelar(c, idNoBanco, motivo) {
      await chamar(c, 'POST', `/cobranca/v3/cobrancas/${encodeURIComponent(idNoBanco)}/cancelar`, {
        motivoCancelamento: cortar(motivo, 50) || 'Cancelado pelo sistema',
      })
    },

    async registrarAviso(c, url) {
      await chamar(c, 'PUT', '/cobranca/v3/cobrancas/webhook', { webhookUrl: url })
    },
  }
}

/**
 * Banco Inter — API Pix (cobrança imediata, no padrão do Banco Central).
 * Documentação: https://developers.inter.co/references/pix
 *
 *   PUT /pix/v2/cob/{txid}   → cria a cobrança e devolve o "copia e cola" (o texto do QR Code)
 *   GET /pix/v2/cob/{txid}   → situação (ATIVA, CONCLUIDA…) e o Pix recebido
 *
 * Usa as mesmas credenciais do boleto, com as permissões de Pix (cob.read e cob.write) marcadas
 * na integração do Internet Banking.
 */
const ESCOPOS_PIX = 'cob.read cob.write'

const SITUACOES_PIX: Record<string, SituacaoPix> = {
  ATIVA: 'ativa',
  CONCLUIDA: 'paga',
  REMOVIDA_PELO_USUARIO_RECEBEDOR: 'cancelada',
  REMOVIDA_PELO_PSP: 'cancelada',
}

export function criarConectorPixInter(transporte: Transporte = requisitar): ConectorPix {
  const { obterToken, chamar } = criarAcesso(transporte, ESCOPOS_PIX, 'Pix (cobrança: consultar e emitir)')

  function paraPix(txid: string, dados: Record<string, unknown>): PixNoBanco {
    const original = String(dados.status ?? '')
    const recebidos = Array.isArray(dados.pix) ? (dados.pix as Record<string, unknown>[]) : []
    const recebido = recebidos[0]
    const valorPago = recebidos.reduce((s, p) => s + (Number(String(p.valor ?? '').replace(',', '.')) || 0), 0)
    return {
      txid: String(dados.txid ?? txid),
      // Pix já recebido vale como pago mesmo que o texto da situação ainda não tenha virado.
      situacao: recebido ? 'paga' : (SITUACOES_PIX[original] ?? 'ativa'),
      situacaoOriginal: original,
      copiaECola: String(dados.pixCopiaECola ?? ''),
      valorPago: valorPago > 0 ? Math.round(valorPago * 100) / 100 : null,
      pagoEm: recebido?.horario ? String(recebido.horario) : null,
      endToEndId: String(recebido?.endToEndId ?? ''),
    }
  }

  return {
    banco: 'inter',
    nome: 'Banco Inter',

    async testar(c) {
      await obterToken(c)
      return `Pix do Banco Inter funcionando em ${rotuloAmbiente(c)}. As credenciais têm a permissão de cobrança Pix.`
    },

    async criar(c, pedido) {
      const { dados } = await chamar(c, 'PUT', `/pix/v2/cob/${encodeURIComponent(pedido.txid)}`, {
        calendario: { expiracao: Math.max(60, Math.round(pedido.expiraEmSegundos)) },
        valor: { original: pedido.valor.toFixed(2) },
        chave: pedido.chave,
        solicitacaoPagador: cortar(pedido.descricao, 140),
      })
      const pix = paraPix(pedido.txid, dados)
      if (!pix.copiaECola) throw new ErroBancoBoleto('O Inter criou a cobrança mas não devolveu o código do Pix (copia e cola). Tente gerar de novo.')
      return pix
    },

    async consultar(c, txid) {
      const { dados } = await chamar(c, 'GET', `/pix/v2/cob/${encodeURIComponent(txid)}`)
      return paraPix(txid, dados)
    },

    // PATCH /pix/v2/cob/{txid} com a situação "removida pelo recebedor": só vale para cobrança ainda ativa.
    async cancelar(c, txid) {
      const { dados } = await chamar(c, 'PATCH', `/pix/v2/cob/${encodeURIComponent(txid)}`, { status: 'REMOVIDA_PELO_USUARIO_RECEBEDOR' })
      return paraPix(txid, dados)
    },
  }
}

/**
 * Banco Inter — API Banking (saldo e extrato da conta).
 * Documentação: https://developers.inter.co/references/banking
 *
 *   GET /banking/v2/saldo?dataSaldo=AAAA-MM-DD                        → saldo disponível e bloqueios
 *   GET /banking/v2/extrato/completo?dataInicio=&dataFim=&pagina=     → lançamentos com identificação, em páginas
 *   GET /banking/v2/extrato?dataInicio=&dataFim=                      → lançamentos simples (usado se o completo não existir)
 *
 * Usa as mesmas credenciais, com a permissão de extrato (extrato.read) marcada na integração.
 */
const ESCOPOS_EXTRATO = 'extrato.read'
const PAGINAS_NO_MAXIMO = 200

const numeroDoBanco = (v: unknown) => {
  const n = Number(String(v ?? '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}

export function criarConectorExtratoInter(transporte: Transporte = requisitar): ConectorExtrato {
  const { chamar } = criarAcesso(transporte, ESCOPOS_EXTRATO, 'Extrato (consultar extrato e saldo)')

  function paraLancamento(t: Record<string, unknown>): LancamentoNoBanco | null {
    const data = String(t.dataTransacao ?? t.dataEntrada ?? t.dataInclusao ?? '').slice(0, 10)
    const valor = Math.round(Math.abs(numeroDoBanco(t.valor)) * 100) / 100
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !valor) return null
    const saida = String(t.tipoOperacao ?? '').toUpperCase().startsWith('D')
    const historico = [t.titulo, t.descricao].map((x) => String(x ?? '').trim()).filter(Boolean).join(' - ')
    return {
      idNoBanco: String(t.idTransacao ?? ''),
      data,
      historico: historico || String(t.tipoTransacao ?? '') || 'Sem histórico',
      documento: null,
      valor: saida ? -valor : valor,
    }
  }

  const lista = (dados: Record<string, unknown>) =>
    (Array.isArray(dados.transacoes) ? (dados.transacoes as Record<string, unknown>[]) : []).map(paraLancamento).filter((l): l is LancamentoNoBanco => l !== null)

  return {
    banco: 'inter',
    nome: 'Banco Inter',
    diasMaximos: 90,

    async saldo(c, data) {
      const { dados } = await chamar(c, 'GET', `/banking/v2/saldo?dataSaldo=${encodeURIComponent(data)}`)
      const bloqueado = numeroDoBanco(dados.bloqueadoCheque) + numeroDoBanco(dados.bloqueadoJudicialmente) + numeroDoBanco(dados.bloqueadoAdministrativo)
      return { disponivel: Math.round(numeroDoBanco(dados.disponivel) * 100) / 100, bloqueado: Math.round(bloqueado * 100) / 100 }
    },

    async extrato(c, de, ate) {
      const periodo = `dataInicio=${encodeURIComponent(de)}&dataFim=${encodeURIComponent(ate)}`
      const lancamentos: LancamentoNoBanco[] = []
      for (let pagina = 0; pagina < PAGINAS_NO_MAXIMO; pagina++) {
        const { status, dados } = await chamar(c, 'GET', `/banking/v2/extrato/completo?${periodo}&pagina=${pagina}`, undefined, pagina === 0 ? [404] : [])
        if (status === 404) {
          // Sem o extrato completo: usa o simples, que vem inteiro em uma resposta.
          const simples = await chamar(c, 'GET', `/banking/v2/extrato?${periodo}`)
          return lista(simples.dados)
        }
        const daPagina = Array.isArray(dados.transacoes) ? dados.transacoes.length : 0
        lancamentos.push(...lista(dados))
        const total = Number(dados.totalPaginas)
        if (!daPagina || dados.ultimaPagina === true || (Number.isFinite(total) && pagina + 1 >= total)) return lancamentos
      }
      throw new ErroBancoBoleto('O extrato deste período é grande demais para buscar de uma vez. Busque um período menor.')
    },
  }
}
