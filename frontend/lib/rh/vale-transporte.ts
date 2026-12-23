/**
 * Vale-transporte (Pessoas › Vale-transporte).
 *
 * O VT é de cada funcionário, não do cargo:
 *  1. O RH cadastra as linhas e tarifas da região (o funcionário não digita valor).
 *  2. O funcionário declara o trajeto escolhendo as linhas (no link de admissão ou pelo RH).
 *  3. O RH aprova o trajeto — pode trocar por linhas mais baratas, com motivo.
 *  4. O contracheque usa só o trajeto aprovado: custo por dia × dias de benefício.
 *     Trajeto novo aguardando aprovação não muda o que já estava aprovado.
 */

export const TIPOS_CONDUCAO = [
  { valor: 'onibus', rotulo: 'Ônibus' },
  { valor: 'metro', rotulo: 'Metrô' },
  { valor: 'brt', rotulo: 'BRT' },
  { valor: 'trem', rotulo: 'Trem' },
  { valor: 'outro', rotulo: 'Outro' },
] as const

export type TipoConducao = (typeof TIPOS_CONDUCAO)[number]['valor']

export type LinhaTransporte = {
  id: string
  /** Ex.: "0.110 – Taguatinga / Plano Piloto". */
  nome: string
  tipo: TipoConducao
  /** Valor de uma passagem (R$). */
  tarifa: number
  /** Inativa: não aparece para escolher, mas trajetos antigos continuam com ela. */
  ativa: boolean
  /** Número da linha no DF no Ponto, quando foi importada de lá (evita importar duas vezes). */
  codigoDf?: string | null
}

/** Uma condução do trajeto: a linha e quantas vezes por dia (ida + volta = 2). */
export type TrechoVT = { linhaId: string; vezesPorDia: number }

export type EventoVT = { em: string; por: string; texto: string }

export type ValeTransporteFuncionario = {
  /** Trajeto que o funcionário declarou. */
  declarado: TrechoVT[]
  declaradoEm: string | null
  /** Trajeto que o RH aprovou (é o que o contracheque usa). */
  aprovado: TrechoVT[] | null
  aprovadoEm: string | null
  aprovadoPor: string | null
  /** Por que o aprovado é diferente do declarado. */
  motivoAjuste: string
  historico: EventoVT[]
}

export type ConfigValeTransporte = {
  /** Custo máximo por dia antes de avisar o RH (null = sem teto). */
  tetoDia: number | null
  /**
   * Local da empresa para buscar as linhas que passam perto. null = usa o ponto de saída do
   * frete (Configurações › Logística › Veículos e frete).
   */
  localEmpresa?: { latitude: number; longitude: number; descricao: string } | null
}

export type SituacaoVT = 'nao_usa' | 'sem_trajeto' | 'aguardando' | 'aprovado'

export const ROTULO_SITUACAO_VT: Record<SituacaoVT, string> = {
  nao_usa: 'Não usa vale-transporte',
  sem_trajeto: 'Usa VT, mas ainda não declarou o trajeto',
  aguardando: 'Trajeto aguardando aprovação do RH',
  aprovado: 'Trajeto aprovado',
}

const arred = (v: number) => Math.round(v * 100) / 100

export function vtVazio(): ValeTransporteFuncionario {
  return { declarado: [], declaradoEm: null, aprovado: null, aprovadoEm: null, aprovadoPor: null, motivoAjuste: '', historico: [] }
}

/** Lê o que veio do banco/da tela e devolve trechos válidos (linha preenchida, 1 a 8 vezes). */
export function limparTrechos(valor: unknown): TrechoVT[] {
  if (!Array.isArray(valor)) return []
  return valor
    .filter((t): t is Record<string, unknown> => !!t && typeof t === 'object' && !!(t as Record<string, unknown>).linhaId)
    .map((t) => ({ linhaId: String(t.linhaId), vezesPorDia: Math.min(8, Math.max(1, Math.floor(Number(t.vezesPorDia) || 1))) }))
    .slice(0, 12)
}

export function completarVt(v: Partial<ValeTransporteFuncionario> | null | undefined): ValeTransporteFuncionario {
  const base = vtVazio()
  if (!v) return base
  return {
    declarado: limparTrechos(v.declarado),
    declaradoEm: v.declaradoEm ?? null,
    aprovado: v.aprovado == null ? null : limparTrechos(v.aprovado),
    aprovadoEm: v.aprovadoEm ?? null,
    aprovadoPor: v.aprovadoPor ?? null,
    motivoAjuste: String(v.motivoAjuste ?? ''),
    historico: Array.isArray(v.historico) ? v.historico.slice(-50) : [],
  }
}

/** Custo por dia do trajeto (tarifa atual de cada linha × vezes por dia). */
export function custoDia(trechos: readonly TrechoVT[], linhas: readonly LinhaTransporte[]): number {
  return arred(trechos.reduce((s, t) => s + (linhas.find((l) => l.id === t.linhaId)?.tarifa ?? 0) * t.vezesPorDia, 0))
}

export function situacaoVt(optaValeTransporte: boolean | null | undefined, vt: ValeTransporteFuncionario): SituacaoVT {
  if (!optaValeTransporte) return 'nao_usa'
  if (!vt.declarado.length && !vt.aprovado?.length) return 'sem_trajeto'
  // Declarou depois da última aprovação (ou nunca foi aprovado): aguardando.
  if (!vt.aprovado || (vt.declaradoEm && vt.aprovadoEm && vt.declaradoEm > vt.aprovadoEm)) return 'aguardando'
  return 'aprovado'
}

/**
 * Custo por dia que o contracheque usa: o do trajeto aprovado. null = não usa VT ou ainda não
 * tem trajeto aprovado (aí o contracheque avisa e não desconta).
 */
export function custoAprovadoDia(optaValeTransporte: boolean | null | undefined, vt: ValeTransporteFuncionario, linhas: readonly LinhaTransporte[]): number | null {
  if (!optaValeTransporte || !vt.aprovado?.length) return null
  return custoDia(vt.aprovado, linhas)
}

/** O trajeto aprovado é diferente do declarado (precisa de motivo). */
export function trajetoAjustado(declarado: readonly TrechoVT[], aprovado: readonly TrechoVT[]): boolean {
  const chave = (l: readonly TrechoVT[]) =>
    [...l]
      .map((t) => `${t.linhaId}×${t.vezesPorDia}`)
      .sort()
      .join('|')
  return chave(declarado) !== chave(aprovado)
}

export function acimaDoTeto(custo: number, config: ConfigValeTransporte): boolean {
  return config.tetoDia != null && config.tetoDia > 0 && custo > config.tetoDia
}

/** Erro do trajeto, ou ''. `soAtivas`: na declaração só se escolhe linha ativa. */
export function validarTrechos(trechos: readonly TrechoVT[], linhas: readonly LinhaTransporte[], soAtivas = true): string {
  if (!trechos.length) return 'Escolha pelo menos uma condução.'
  const vistas = new Set<string>()
  for (const t of trechos) {
    const linha = linhas.find((l) => l.id === t.linhaId)
    if (!linha) return 'Uma das conduções não existe mais na lista de linhas. Escolha outra.'
    if (soAtivas && !linha.ativa) return `A linha “${linha.nome}” está inativa. Escolha outra.`
    if (vistas.has(t.linhaId)) return `A linha “${linha.nome}” aparece duas vezes: use “vezes por dia”.`
    vistas.add(t.linhaId)
    if (!Number.isInteger(t.vezesPorDia) || t.vezesPorDia < 1 || t.vezesPorDia > 8) return 'Vezes por dia: de 1 a 8.'
  }
  return ''
}

export function validarLinha(l: Pick<LinhaTransporte, 'nome' | 'tipo' | 'tarifa'>): string {
  if (!l.nome.trim()) return 'Informe o nome ou número da linha.'
  if (!TIPOS_CONDUCAO.some((t) => t.valor === l.tipo)) return 'Escolha o tipo de condução.'
  if (!Number.isFinite(l.tarifa) || l.tarifa <= 0 || l.tarifa > 100) return 'Tarifa entre R$ 0,01 e R$ 100,00.'
  return ''
}

export function validarConfigVt(c: ConfigValeTransporte): string {
  if (c.tetoDia != null && (!Number.isFinite(c.tetoDia) || c.tetoDia <= 0 || c.tetoDia > 500)) return 'Teto por dia entre R$ 0,01 e R$ 500,00 (ou deixe vazio).'
  const l = c.localEmpresa
  if (l && !(Number.isFinite(l.latitude) && Number.isFinite(l.longitude) && Math.abs(l.latitude) <= 90 && Math.abs(l.longitude) <= 180)) {
    return 'Local da empresa inválido: cole as coordenadas do Google Maps (ex.: -15.8338, -48.0563).'
  }
  return ''
}

/** Texto curto do trajeto, ex.: "Ônibus 0.110 × 2 + Metrô × 2". */
export function descreverTrajeto(trechos: readonly TrechoVT[], linhas: readonly LinhaTransporte[]): string {
  if (!trechos.length) return '—'
  return trechos.map((t) => `${linhas.find((l) => l.id === t.linhaId)?.nome ?? 'Linha removida'} × ${t.vezesPorDia}`).join(' + ')
}
