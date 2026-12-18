/**
 * Integrações públicas (sem cadastro/chave) usadas para preencher cadastros sozinho:
 *   GET /integracoes/cnpj/:cnpj → dados da Receita Federal (BrasilAPI)
 *   GET /integracoes/bancos     → lista de bancos (BrasilAPI)
 * Resultados ficam em memória por um tempo para não repetir a consulta.
 */
type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const UA = 'ERP-Sistema-de-Gestao/1.0 (uso interno)'
const DOZE_HORAS = 12 * 60 * 60 * 1000
const cache = new Map<string, { em: number; dados: unknown }>()

async function buscarJson(url: string): Promise<{ status: number; dados: unknown }> {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(10000) })
  let dados: unknown = null
  try {
    dados = await r.json()
  } catch {
    dados = null
  }
  return { status: r.status, dados }
}

function digitos(v: string) {
  return v.replace(/\D/g, '')
}

type CnpjBrasilApi = {
  razao_social?: string
  nome_fantasia?: string
  cnae_fiscal?: number | string
  cnae_fiscal_descricao?: string
  cnaes_secundarios?: { codigo?: number | string; descricao?: string }[]
  data_inicio_atividade?: string
  ddd_telefone_1?: string
  ddd_telefone_2?: string
  email?: string | null
  complemento?: string
  opcao_pelo_simples?: boolean | null
  cep?: string | number
  descricao_tipo_de_logradouro?: string
  logradouro?: string
  numero?: string
  bairro?: string
  municipio?: string
  uf?: string
  codigo_municipio_ibge?: number | string
}

function converterCnpj(d: CnpjBrasilApi) {
  const cnaePrincipal = d.cnae_fiscal ? String(d.cnae_fiscal) : ''
  const secundarios = (d.cnaes_secundarios ?? []).filter((c) => c.codigo && String(c.codigo) !== '0')
  const tipo = d.descricao_tipo_de_logradouro?.trim()
  const logradouro = d.logradouro?.trim() ?? ''
  return {
    nome: d.razao_social ?? '',
    nomeFantasia: d.nome_fantasia ?? '',
    cnae: cnaePrincipal,
    cnaes: [
      ...(cnaePrincipal ? [{ codigo: cnaePrincipal, descricao: d.cnae_fiscal_descricao ?? '', principal: true }] : []),
      ...secundarios.map((c) => ({ codigo: String(c.codigo), descricao: c.descricao ?? '', principal: false })),
    ],
    dataFundacao: d.data_inicio_atividade ?? '',
    ie: '',
    email: (d.email ?? '').toLowerCase(),
    telefone: digitos(d.ddd_telefone_1 ?? ''),
    celular: digitos(d.ddd_telefone_2 ?? ''),
    complemento: d.complemento ?? '',
    simplesNacional: d.opcao_pelo_simples === true,
    cep: digitos(String(d.cep ?? '')),
    logradouro: tipo && logradouro && !logradouro.toUpperCase().startsWith(tipo.toUpperCase()) ? `${tipo} ${logradouro}` : logradouro,
    numero: d.numero ?? '',
    bairro: d.bairro ?? '',
    cidade: d.municipio ?? '',
    estado: d.uf ?? '',
    codigoIbge: d.codigo_municipio_ibge ? String(d.codigo_municipio_ibge) : '',
  }
}

export async function tratarIntegracoes(metodo: string, segmentos: string[]): Promise<Resposta | null> {
  if (segmentos[0] !== 'integracoes' || metodo !== 'GET') return null
  const chave = segmentos.join('/')
  const guardado = cache.get(chave)
  if (guardado && Date.now() - guardado.em < DOZE_HORAS) return { corpo: guardado.dados }

  try {
    if (segmentos[1] === 'cnpj' && segmentos[2]) {
      const cnpj = digitos(segmentos[2])
      if (cnpj.length !== 14) return falha('CNPJ deve ter 14 dígitos.')
      const r = await buscarJson(`https://brasilapi.com.br/api/cnpj/v1/${cnpj}`)
      if (r.status === 404) return falha('CNPJ não encontrado na Receita Federal.', 404)
      if (r.status === 400) return falha('CNPJ inválido. Confira os números.', 400)
      if (r.status === 429) return falha('Muitas consultas seguidas na Receita. Aguarde um minuto e tente de novo.', 429)
      if (r.status !== 200 || !r.dados) return falha('Não foi possível consultar a Receita Federal agora. Preencha à mão ou tente mais tarde.', 502)
      const dados = converterCnpj(r.dados as CnpjBrasilApi)
      cache.set(chave, { em: Date.now(), dados })
      return { corpo: dados }
    }
    if (segmentos[1] === 'bancos') {
      const r = await buscarJson('https://brasilapi.com.br/api/banks/v1')
      if (r.status !== 200 || !Array.isArray(r.dados)) return falha('Não foi possível carregar a lista de bancos agora.', 502)
      const bancos = (r.dados as { ispb: string; code: number | null; name: string; fullName: string }[])
        .filter((b) => b.name)
        .map((b) => ({
          ispb: b.ispb,
          code: b.code == null ? null : String(b.code).padStart(3, '0'),
          name: b.name,
          fullName: b.fullName,
          rotulo: b.code == null ? b.name : `${String(b.code).padStart(3, '0')} - ${b.name}`,
        }))
        .sort((a, b) => (a.code ?? '999').localeCompare(b.code ?? '999'))
      const dados = { bancos }
      cache.set(chave, { em: Date.now(), dados })
      return { corpo: dados }
    }
  } catch {
    return falha('Sem conexão com a Receita/BrasilAPI agora. Preencha à mão ou tente mais tarde.', 502)
  }
  return null
}
