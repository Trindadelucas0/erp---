/**
 * Configuração da Focus NFe na API local (token, ambiente e regras fiscais).
 *
 *   GET  /focus-nfe/config          → config (token mascarado: nunca volta inteiro)
 *   POST /focus-nfe/config          → { apiToken, homologacao }
 *   PUT  /focus-nfe/regras-fiscais  → regras de conferência das notas de entrada
 *   GET  /focus-nfe/cota            → uso do mês (sem cota contratada aqui)
 *   POST /focus-nfe/testar-conexao  → consulta a Focus com o token salvo
 *   POST /focus-nfe/formato-danfe   → { tokenProducao, formato? }: consulta (sem formato) ou troca o
 *                                     formato do DANFE da empresa na Focus; só o Administrador.
 *                                     Fala com produção (lib/servidor/focus-formato-danfe), como a busca de
 *                                     notas de compra (lib/servidor/focus-notas-recebidas).
 *
 * O token fica no banco local (dados/db.json, fora do Git). A emissão das notas (envio,
 * consulta e cancelamento) está em lib/servidor/emissao-focus.ts.
 *
 * AMBIENTE: só homologação por enquanto (notas de teste, sem valor fiscal). Pedido de
 * produção é recusado aqui e a emissão usa sempre o endereço de homologação.
 */
import { alterarBanco, colecao, lerBanco, type Banco } from '@/lib/servidor/banco-json'
import { aplicarFormatoDanfe, consultarFormatoDanfe, ehFormatoDanfe, ROTULO_FORMATO_DANFE, type FormatoDanfe } from '@/lib/servidor/focus-formato-danfe'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

type ConfigFocusSalva = {
  apiToken: string
  homologacao: boolean
  regrasFiscaisJson?: unknown
  ultimaVersaoNfeRecebida?: number
  /** Última troca do formato do DANFE feita por aqui (o que vale é o que está na Focus). */
  formatoDanfe?: { formato: string | null; aplicadoEm: string }
}

function salva(banco: Banco): ConfigFocusSalva | null {
  return (banco.focusNfe as ConfigFocusSalva | undefined) ?? null
}

function empresa(banco: Banco) {
  return colecao(banco, 'empresas').find((e) => e.active !== false)
}

const mascarar = (t: string) => (t.length <= 8 ? '••••' : `${t.slice(0, 4)}••••${t.slice(-4)}`)
const mascararCnpj = (c: string) => {
  const d = c.replace(/\D/g, '')
  return d.length === 14 ? `${d.slice(0, 2)}.***.***/${d.slice(8, 12)}-${d.slice(12)}` : c
}

function configParaTela(banco: Banco) {
  const c = salva(banco)
  const e = empresa(banco)
  const cnpj = String(e?.cnpj ?? '')
  return {
    configurado: !!c?.apiToken,
    homologacao: true,
    somenteHomologacao: true,
    apiTokenMascarado: c?.apiToken ? mascarar(c.apiToken) : null,
    ultimaVersaoNfeRecebida: c?.ultimaVersaoNfeRecebida ?? 0,
    fonte: 'banco',
    cnpjEmpresa: cnpj || null,
    cnpjMascarado: cnpj ? mascararCnpj(cnpj) : null,
    nomeEmpresa: (e?.name as string) ?? null,
    regrasFiscaisJson: c?.regrasFiscaisJson ?? null,
    formatoDanfe: c?.formatoDanfe ?? null,
  }
}

function mesAtual() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

export async function tratarFocusNfe(metodo: string, segmentos: string[], corpo: Record<string, unknown>): Promise<Resposta | null> {
  if (segmentos[0] !== 'focus-nfe') return null
  const acao = segmentos[1]

  if (acao === 'config' && metodo === 'GET') return { corpo: { config: configParaTela(await lerBanco()) } }

  if (acao === 'config' && metodo === 'POST') {
    const token = String(corpo.apiToken ?? '').trim()
    if (token.length < 10) return falha('Informe o token da Focus NFe (copie do painel da Focus).')
    if (corpo.homologacao === false) {
      return falha('Produção ainda está bloqueada: as notas ficam em homologação (teste, sem valor fiscal) até a liberação.')
    }
    const homologacao = true
    const config = await alterarBanco((banco) => {
      banco.focusNfe = { ...(salva(banco) ?? {}), apiToken: token, homologacao }
      return configParaTela(banco)
    })
    return { corpo: { config } }
  }

  if (acao === 'regras-fiscais' && (metodo === 'PUT' || metodo === 'POST')) {
    const config = await alterarBanco((banco) => {
      const atual = salva(banco) ?? { apiToken: '', homologacao: true }
      banco.focusNfe = { ...atual, regrasFiscaisJson: corpo.regrasFiscaisJson ?? corpo }
      return configParaTela(banco)
    })
    return { corpo: { config } }
  }

  // Formato do DANFE: configuração da empresa na Focus (produção). Sem `formato`, só consulta.
  if (acao === 'formato-danfe' && metodo === 'POST') {
    const token = String(corpo.tokenProducao ?? '').trim()
    if (token.length < 10) return falha('Informe o token de produção da Focus NFe (ele não fica salvo aqui).')
    const pedido = corpo.formato
    const trocar = pedido !== undefined && pedido !== null && pedido !== ''
    if (trocar && !ehFormatoDanfe(pedido)) return falha('Formato de DANFE inválido. Escolha Retrato, Paisagem ou Simplificado (tipo 2).')
    const cnpj = String(empresa(await lerBanco())?.cnpj ?? '').replace(/\D/g, '')
    if (cnpj.length !== 14) return falha('Cadastre o CNPJ da empresa em Cadastros › Empresas.')
    const r = trocar ? await aplicarFormatoDanfe(token, cnpj, pedido as FormatoDanfe) : await consultarFormatoDanfe(token, cnpj)
    if (!r.ok) return falha(r.mensagem, r.status)
    const naFocus = r.formato ? ROTULO_FORMATO_DANFE[r.formato] : 'não informado pela Focus'
    if (!trocar) return { corpo: { formato: r.formato, aplicado: false, mensagem: `Formato do DANFE gravado hoje na Focus: ${naFocus}.` } }
    const formatoDanfe = { formato: r.formato, aplicadoEm: new Date().toISOString() }
    await alterarBanco((banco) => {
      banco.focusNfe = { ...(salva(banco) ?? { apiToken: '', homologacao: true }), formatoDanfe }
    })
    return {
      corpo: {
        formato: r.formato,
        aplicado: true,
        formatoDanfe,
        mensagem: `Formato do DANFE trocado na Focus para ${naFocus}${r.empresaNome ? ` (${r.empresaNome})` : ''}. Vale para as notas emitidas a partir de agora.`,
      },
    }
  }

  if (acao === 'cota' && metodo === 'GET') {
    return {
      corpo: {
        cota: { habilitada: false, usados: 0, cota: 0, restantes: 0, mesReferencia: mesAtual(), custoExtraCentavos: 0 },
      },
    }
  }

  if (acao === 'testar-conexao' && metodo === 'POST') {
    const banco = await lerBanco()
    const c = salva(banco)
    if (!c?.apiToken) return { corpo: { sucesso: false, mensagem: 'Salve o token da Focus NFe antes de testar.' } }
    const cnpj = String(empresa(banco)?.cnpj ?? '').replace(/\D/g, '')
    if (cnpj.length !== 14) return { corpo: { sucesso: false, mensagem: 'Cadastre o CNPJ da empresa em Cadastros › Empresas.' } }
    const base = 'https://homologacao.focusnfe.com.br'
    const ambiente = 'homologação'
    try {
      const r = await fetch(`${base}/v2/nfes_recebidas?cnpj=${cnpj}`, {
        headers: { Authorization: `Basic ${Buffer.from(`${c.apiToken}:`).toString('base64')}` },
        signal: AbortSignal.timeout(10000),
      })
      if (r.status === 401 || r.status === 403) {
        return { corpo: { sucesso: false, mensagem: `A Focus recusou o token (${ambiente}). Confira se o token é deste ambiente.`, ambiente } }
      }
      if (r.status >= 500) return { corpo: { sucesso: false, mensagem: `A Focus está fora do ar agora (${r.status}). Tente mais tarde.`, ambiente } }
      return {
        corpo: {
          sucesso: true,
          mensagem: `Token de emissão aceito em ${ambiente}, para o CNPJ ${mascararCnpj(cnpj)}. Este teste não confere a busca de notas de compra, que usa o token de produção.`,
          ambiente,
          fonte: 'banco',
          cnpjMascarado: mascararCnpj(cnpj),
        },
      }
    } catch {
      return { corpo: { sucesso: false, mensagem: 'Sem conexão com a Focus NFe agora. Verifique a internet e tente de novo.', ambiente } }
    }
  }

  return null
}
