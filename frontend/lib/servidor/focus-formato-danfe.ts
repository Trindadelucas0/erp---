/**
 * Formato do DANFE na Focus NFe (retrato, paisagem ou Simplificado Tipo 2).
 *
 * O formato é uma configuração da EMPRESA na Focus (campo `orientacao_danfe`) e vale para
 * todas as notas dela. A API de Empresas da Focus só existe no endereço de PRODUÇÃO, por
 * isso este é o ÚNICO arquivo que fala com produção — e só para ler e trocar essa
 * configuração. A emissão das notas continua só em homologação (lib/servidor/emissao-focus.ts).
 *
 * O token de produção é digitado pelo Administrador a cada uso: serve para a chamada e é
 * descartado. Não é gravado no banco, não volta na resposta e não entra em mensagem de erro.
 *
 *   consultarFormatoDanfe(token, cnpj)         → formato gravado hoje na Focus
 *   aplicarFormatoDanfe(token, cnpj, formato)  → troca e devolve o formato que ficou gravado
 */
const HOST_PRODUCAO = 'https://api.focusnfe.com.br'

export const FORMATOS_DANFE = ['portrait', 'landscape', 'simplified'] as const
export type FormatoDanfe = (typeof FORMATOS_DANFE)[number]

export const ROTULO_FORMATO_DANFE: Record<FormatoDanfe, string> = {
  portrait: 'Retrato (normal)',
  landscape: 'Paisagem',
  simplified: 'Simplificado (tipo 2)',
}

export const ehFormatoDanfe = (v: unknown): v is FormatoDanfe => FORMATOS_DANFE.includes(v as FormatoDanfe)

export type ResultadoFormatoDanfe =
  | { ok: true; formato: FormatoDanfe | null; empresaNome: string }
  | { ok: false; mensagem: string; status: number }

type Chamada = { status: number; dados: unknown }

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const erro = (mensagem: string, status = 502): ResultadoFormatoDanfe => ({ ok: false, mensagem, status })

async function chamar(token: string, metodo: 'GET' | 'PUT', caminho: string, corpo?: unknown): Promise<Chamada> {
  const r = await fetch(`${HOST_PRODUCAO}${caminho}`, {
    method: metodo,
    headers: {
      Authorization: `Basic ${Buffer.from(`${token}:`).toString('base64')}`,
      ...(corpo ? { 'Content-Type': 'application/json' } : {}),
    },
    body: corpo ? JSON.stringify(corpo) : undefined,
    signal: AbortSignal.timeout(20000),
  })
  const texto = await r.text()
  let dados: unknown = null
  try {
    dados = texto ? JSON.parse(texto) : null
  } catch {
    dados = { mensagem: texto.slice(0, 300) }
  }
  return { status: r.status, dados }
}

/** Texto do erro devolvido pela Focus (mensagem e lista de erros, se vier). */
function textoDoErro(dados: unknown): string {
  const d = (dados && typeof dados === 'object' ? dados : {}) as { mensagem?: unknown; erros?: unknown }
  const erros = Array.isArray(d.erros) ? (d.erros as { mensagem?: string; campo?: string }[]) : []
  const lista = erros.map((e) => [e.campo, e.mensagem].filter(Boolean).join(': ')).filter(Boolean)
  return [String(d.mensagem ?? '').trim(), ...lista].filter(Boolean).join(' · ').slice(0, 400)
}

function recusa(r: Chamada, oQue: string): ResultadoFormatoDanfe {
  if (r.status === 401 || r.status === 403) {
    return erro('A Focus recusou o token. Esta consulta usa o endereço de produção: informe o token de produção (se continuar recusando, use o token principal da conta, no Painel da Focus).', 400)
  }
  if (r.status >= 500) return erro(`A Focus está fora do ar agora (${r.status}). Tente mais tarde.`)
  const detalhe = textoDoErro(r.dados)
  return erro(`A Focus não ${oQue} (resposta ${r.status})${detalhe ? `: ${detalhe}` : '.'}`)
}

type EmpresaFocus = { id: string; nome: string; formato: FormatoDanfe | null }

function lerEmpresa(bruto: unknown): EmpresaFocus | null {
  if (!bruto || typeof bruto !== 'object') return null
  const e = bruto as Record<string, unknown>
  if (e.id === undefined || e.id === null || e.id === '') return null
  return { id: String(e.id), nome: String(e.nome ?? e.nome_fantasia ?? ''), formato: ehFormatoDanfe(e.orientacao_danfe) ? e.orientacao_danfe : null }
}

async function acharEmpresa(token: string, cnpj: string): Promise<{ empresa: EmpresaFocus } | { falha: ResultadoFormatoDanfe }> {
  const r = await chamar(token, 'GET', `/v2/empresas?cnpj=${cnpj}`)
  if (r.status >= 400) return { falha: recusa(r, 'devolveu as empresas da conta') }
  // Confere o CNPJ aqui também: se a Focus ignorar o filtro, a lista vem com todas as empresas.
  const lista = Array.isArray(r.dados) ? r.dados : []
  const achada = lista.find((e) => digitos((e as { cnpj?: unknown } | null)?.cnpj) === cnpj)
  const empresa = lerEmpresa(achada)
  if (!empresa) return { falha: erro('A Focus não tem empresa com o CNPJ cadastrado aqui para este token. Confira o CNPJ em Cadastros › Empresas e se o token é da mesma conta.', 404) }
  return { empresa }
}

const SEM_CONEXAO = 'Sem conexão com a Focus NFe agora. Verifique a internet e tente de novo.'

export async function consultarFormatoDanfe(token: string, cnpj: string): Promise<ResultadoFormatoDanfe> {
  try {
    const achado = await acharEmpresa(token, cnpj)
    if ('falha' in achado) return achado.falha
    return { ok: true, formato: achado.empresa.formato, empresaNome: achado.empresa.nome }
  } catch {
    return erro(SEM_CONEXAO)
  }
}

export async function aplicarFormatoDanfe(token: string, cnpj: string, formato: FormatoDanfe): Promise<ResultadoFormatoDanfe> {
  try {
    const achado = await acharEmpresa(token, cnpj)
    if ('falha' in achado) return achado.falha
    const { empresa } = achado
    const r = await chamar(token, 'PUT', `/v2/empresas/${encodeURIComponent(empresa.id)}`, { orientacao_danfe: formato })
    if (r.status >= 400) return recusa(r, 'aceitou a troca do formato')
    // Só dá a troca por feita com o que a Focus devolve; se a resposta não trouxer o campo, consulta de novo.
    let gravado = lerEmpresa(r.dados)?.formato ?? null
    if (!gravado) {
      const depois = await acharEmpresa(token, cnpj)
      if ('falha' in depois) return depois.falha
      gravado = depois.empresa.formato
    }
    if (gravado !== formato) {
      return erro(`A Focus respondeu sem erro, mas o formato gravado lá é “${gravado ? ROTULO_FORMATO_DANFE[gravado] : 'não informado'}”. Confira no Painel da Focus.`)
    }
    return { ok: true, formato: gravado, empresaNome: empresa.nome }
  } catch {
    return erro(SEM_CONEXAO)
  }
}
