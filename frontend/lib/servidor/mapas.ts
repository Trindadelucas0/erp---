/**
 * Serviços de mapa usados pelo frete (só no servidor):
 *  - busca de endereço (Nominatim / OpenStreetMap)
 *  - rota de carro com distância e tempo (OSRM)
 * Os dois são serviços públicos e gratuitos, sem chave. Se a rota não responder,
 * usa a distância em linha reta × fator de estrada, avisando que é estimativa.
 */
import { FATOR_ESTRADA, distanciaLinhaRetaKm, pontoValido, type PontoMapa } from '@/lib/frete'

const AGENTE = 'ERP-Sistema-de-Gestao/1.0 (uso interno)'
const TEMPO_LIMITE_MS = 8000

export class ErroMapa extends Error {
  constructor(
    mensagem: string,
    public status = 400
  ) {
    super(mensagem)
  }
}

async function buscarJson(url: string): Promise<unknown> {
  const controle = new AbortController()
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS)
  try {
    const resposta = await fetch(url, {
      headers: { 'User-Agent': AGENTE, 'Accept-Language': 'pt-BR' },
      signal: controle.signal,
      cache: 'no-store',
    })
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`)
    return await resposta.json()
  } finally {
    clearTimeout(timer)
  }
}

export type ResultadoEndereco = PontoMapa & { descricao: string }

export async function buscarEndereco(texto: string): Promise<ResultadoEndereco[]> {
  const termo = texto.trim()
  if (termo.length < 4) throw new ErroMapa('Digite o endereço com rua, número e cidade.')
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=br&addressdetails=0&q=${encodeURIComponent(termo)}`
  let dados: unknown
  try {
    dados = await buscarJson(url)
  } catch {
    throw new ErroMapa('A busca de endereço não respondeu. Marque o ponto direto no mapa.', 502)
  }
  if (!Array.isArray(dados)) return []
  return dados
    .map((d: { lat?: string; lon?: string; display_name?: string }) => ({
      latitude: Number(d.lat),
      longitude: Number(d.lon),
      descricao: String(d.display_name ?? ''),
    }))
    .filter((d) => pontoValido(d))
}

// ─── Localizar o endereço digitado no orçamento ──────────────────────────────

export type PartesEndereco = { cep?: string; logradouro?: string; numero?: string; bairro?: string; cidade?: string; uf?: string }
export type PrecisaoLocal = 'endereco' | 'rua' | 'bairro' | 'cidade'
export type ResultadoLocalizacao = ResultadoEndereco & { precisao: PrecisaoLocal }

const ESTADOS: Record<string, string> = {
  AC: 'Acre', AL: 'Alagoas', AP: 'Amapá', AM: 'Amazonas', BA: 'Bahia', CE: 'Ceará', DF: 'Distrito Federal',
  ES: 'Espírito Santo', GO: 'Goiás', MA: 'Maranhão', MT: 'Mato Grosso', MS: 'Mato Grosso do Sul', MG: 'Minas Gerais',
  PA: 'Pará', PB: 'Paraíba', PR: 'Paraná', PE: 'Pernambuco', PI: 'Piauí', RJ: 'Rio de Janeiro', RN: 'Rio Grande do Norte',
  RS: 'Rio Grande do Sul', RO: 'Rondônia', RR: 'Roraima', SC: 'Santa Catarina', SP: 'São Paulo', SE: 'Sergipe', TO: 'Tocantins',
}

function normalizar(t: string) {
  return t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim()
}

/** "Setor Habitacional Vicente Pires - Trecho 3" → "Vicente Pires" (o nome que o mapa conhece). */
export function nucleoBairro(bairro: string): string {
  return bairro
    .replace(/\s*[-–]\s*trecho\s*\d+.*$/i, '')
    .replace(/^(setor habitacional|setor|condom[ií]nio|residencial|loteamento|parque)\s+/i, '')
    .trim()
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Tenta do mais preciso ao menos preciso e só aceita um ponto que caia no bairro/cidade
 * informados (evita marcar uma "Quadra 1" de outra cidade). O serviço pede no máximo
 * 1 consulta por segundo, por isso as tentativas são espaçadas.
 */
export async function localizarEndereco(e: PartesEndereco): Promise<ResultadoLocalizacao | null> {
  const logradouro = (e.logradouro ?? '').trim()
  const numero = (e.numero ?? '').trim()
  const bairro = (e.bairro ?? '').trim()
  const cidade = (e.cidade ?? '').trim()
  const uf = (e.uf ?? '').trim().toUpperCase()
  const estado = ESTADOS[uf] ?? uf
  const bairroCurto = nucleoBairro(bairro)
  if (!cidade && !bairro) throw new ErroMapa('Preencha pelo menos a cidade do endereço de entrega.')

  const pertence = (descricao: string, exigeBairro: boolean) => {
    const d = normalizar(descricao)
    const temBairro = !!bairroCurto && d.includes(normalizar(bairroCurto))
    const temCidade = !!cidade && d.includes(normalizar(cidade))
    const temEstado = !!estado && d.includes(normalizar(estado))
    if (exigeBairro && bairroCurto) return temBairro && (temCidade || temEstado)
    return (temCidade || temBairro) && (!estado || temEstado)
  }

  const tentativas: { texto: string; precisao: PrecisaoLocal; exigeBairro: boolean }[] = []
  const local = [bairroCurto, cidade, estado].filter(Boolean).join(', ')
  if (logradouro && numero) tentativas.push({ texto: `${logradouro}, ${numero}, ${local}`, precisao: 'endereco', exigeBairro: false })
  if (logradouro) tentativas.push({ texto: `${logradouro}, ${local}`, precisao: 'rua', exigeBairro: !!bairroCurto })
  if (bairroCurto) tentativas.push({ texto: [bairroCurto, cidade !== bairroCurto ? cidade : '', estado].filter(Boolean).join(', '), precisao: 'bairro', exigeBairro: true })
  if (bairroCurto && cidade) tentativas.push({ texto: `${bairroCurto}, ${estado}`, precisao: 'bairro', exigeBairro: true })
  if (cidade) tentativas.push({ texto: `${cidade}, ${estado}`, precisao: 'cidade', exigeBairro: false })

  for (const [i, t] of tentativas.entries()) {
    if (i > 0) await esperar(1100)
    let achados: ResultadoEndereco[] = []
    try {
      achados = await buscarEndereco(t.texto)
    } catch {
      continue
    }
    const valido = achados.find((a) => pertence(a.descricao, t.exigeBairro))
    if (valido) return { ...valido, precisao: t.precisao }
  }
  return null
}

export type ResultadoRota = {
  distanciaKm: number
  tempoMin: number
  fonte: 'rota' | 'linha_reta'
  /** Traçado da rota [lat, lng] para desenhar no mapa (vazio na estimativa). */
  tracado: [number, number][]
}

export async function calcularRota(origem: PontoMapa, destino: PontoMapa, velocidadeMediaKmH: number): Promise<ResultadoRota> {
  if (!pontoValido(origem)) throw new ErroMapa('Defina o ponto de saída em Configurações › Logística › Veículos e frete.')
  if (!pontoValido(destino)) throw new ErroMapa('Marque no mapa o local da entrega.')
  const coords = `${origem.longitude},${origem.latitude};${destino.longitude},${destino.latitude}`
  try {
    const dados = (await buscarJson(
      `https://router.project-osrm.org/route/v1/driving/${coords}?overview=simplified&geometries=geojson`
    )) as { code?: string; routes?: { distance: number; duration: number; geometry?: { coordinates?: [number, number][] } }[] }
    const rota = dados.code === 'Ok' ? dados.routes?.[0] : undefined
    if (rota && rota.distance >= 0) {
      return {
        distanciaKm: Math.round((rota.distance / 1000) * 10) / 10,
        tempoMin: Math.max(1, Math.round(rota.duration / 60)),
        fonte: 'rota',
        tracado: (rota.geometry?.coordinates ?? []).map(([lng, lat]) => [lat, lng]),
      }
    }
  } catch {
    /* cai na estimativa abaixo */
  }
  const km = Math.round(distanciaLinhaRetaKm(origem, destino) * FATOR_ESTRADA * 10) / 10
  return {
    distanciaKm: km,
    tempoMin: Math.max(1, Math.round((km / (velocidadeMediaKmH || 40)) * 60)),
    fonte: 'linha_reta',
    tracado: [],
  }
}
