/**
 * Linhas de ônibus do DF (as mesmas do app DF no Ponto), pelo servidor de mapas público da
 * Semob-DF: camada "percuso das linhas", com número, nome, faixa tarifária, tarifa e o
 * percurso de cada sentido. Não é um serviço documentado: a importação é feita uma vez, quando
 * o RH pede; se ele sair do ar, as linhas já importadas continuam valendo.
 *
 * Aqui fica só o cálculo (sem rede): quais linhas passam a até X metros do local da empresa.
 */

export const URL_WFS_SEMOB = 'https://geoserver.semob.df.gov.br/geoserver/ows'
export const CAMADA_PERCURSOS = 'semob:percuso das linhas'

export type Ponto = { latitude: number; longitude: number }

export type LinhaDf = {
  /** Número da linha (ex.: "0.110", "348.1"). */
  numero: string
  nome: string
  faixa: string
  tarifa: number
  /** Menor distância (m) entre o local da empresa e o percurso (qualquer sentido). */
  distanciaM: number
}

type Geometria = { type: string; coordinates: unknown }
type Feicao = { geometry?: Geometria | null; properties?: Record<string, unknown> | null }

/** Caixa (lon/lat) que contém o círculo do raio — o servidor filtra por ela, o cálculo exato é aqui. */
export function caixaDoRaio(p: Ponto, raioM: number): [number, number, number, number] {
  const dLat = raioM / 110540
  const dLon = raioM / (111320 * Math.cos((p.latitude * Math.PI) / 180))
  return [p.longitude - dLon, p.latitude - dLat, p.longitude + dLon, p.latitude + dLat]
}

export function urlPercursosNaCaixa(p: Ponto, raioM: number): string {
  const [x1, y1, x2, y2] = caixaDoRaio(p, raioM)
  const q = new URLSearchParams({
    service: 'WFS',
    version: '1.0.0',
    request: 'GetFeature',
    outputFormat: 'application/json',
    srsName: 'EPSG:4326',
    maxFeatures: '5000',
    typeName: CAMADA_PERCURSOS,
    bbox: `${x1},${y1},${x2},${y2},EPSG:4326`,
  })
  return `${URL_WFS_SEMOB}?${q.toString()}`
}

/** Menor distância (m) do ponto a uma linha (LineString ou MultiLineString), em projeção local. */
export function distanciaAoPercursoM(p: Ponto, g: Geometria | null | undefined): number {
  if (!g) return Infinity
  const partes = (g.type === 'MultiLineString' ? g.coordinates : g.type === 'LineString' ? [g.coordinates] : []) as number[][][]
  const kx = 111320 * Math.cos((p.latitude * Math.PI) / 180)
  const ky = 110540
  let min = Infinity
  for (const parte of partes) {
    if (!Array.isArray(parte)) continue
    for (let i = 1; i < parte.length; i++) {
      const ax = (parte[i - 1][0] - p.longitude) * kx
      const ay = (parte[i - 1][1] - p.latitude) * ky
      const bx = (parte[i][0] - p.longitude) * kx
      const by = (parte[i][1] - p.latitude) * ky
      const dx = bx - ax
      const dy = by - ay
      const t = dx || dy ? Math.max(0, Math.min(1, (-ax * dx - ay * dy) / (dx * dx + dy * dy))) : 0
      min = Math.min(min, Math.hypot(ax + t * dx, ay + t * dy))
    }
  }
  return min
}

/**
 * Linhas ativas que passam a até `raioM` metros do ponto. Cada sentido vem como uma feição:
 * fica uma por número, com a menor distância. Ordenadas da mais perto para a mais longe.
 */
export function linhasProximas(feicoes: readonly Feicao[], p: Ponto, raioM: number): LinhaDf[] {
  const porNumero = new Map<string, LinhaDf>()
  for (const f of feicoes) {
    const props = f.properties ?? {}
    const numero = String(props.cd_linha ?? '').trim()
    if (!numero) continue
    if (props.situacao != null && String(props.situacao).toUpperCase() !== 'ATIVA') continue
    const distancia = distanciaAoPercursoM(p, f.geometry)
    if (!(distancia <= raioM)) continue
    const atual = porNumero.get(numero)
    if (atual && atual.distanciaM <= distancia) continue
    porNumero.set(numero, {
      numero,
      nome: String(props.tx_linha ?? '').replace(/\s+/g, ' ').trim(),
      faixa: String(props.fx_tarifaria ?? '').trim(),
      tarifa: Math.round((Number(props.vl_tarifa) || 0) * 100) / 100,
      distanciaM: Math.round(distancia),
    })
  }
  return [...porNumero.values()].sort((a, b) => a.distanciaM - b.distanciaM || a.numero.localeCompare(b.numero, 'pt-BR', { numeric: true }))
}

/** Nome da linha no cadastro: "0.110 – Rodoviária do Plano Piloto / UNB" (até 80 caracteres). */
export function nomeParaCadastro(l: Pick<LinhaDf, 'numero' | 'nome'>): string {
  return `${l.numero} – ${l.nome}`.slice(0, 80)
}
