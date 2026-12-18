/**
 * Calendário de feriados do ano (Pessoas › Feriados).
 *
 * O sistema já traz os feriados nacionais (fixos e móveis) e os pontos facultativos;
 * a empresa acrescenta os estaduais/municipais e marca, em cada um, se vai trabalhar
 * ou folgar. Isso entra no ponto (feriado de folga não é dia previsto; trabalhar nele
 * é extra a 100%) e no VA/VT do contracheque (só os dias úteis de verdade).
 */

export type TipoFeriado = 'nacional' | 'facultativo' | 'estadual' | 'municipal'
export type DecisaoFeriado = 'folga' | 'trabalha'

export type Feriado = {
  data: string
  nome: string
  tipo: TipoFeriado
  /** Feriado cadastrado pela empresa (estadual/municipal): pode ser removido. */
  local: boolean
  decisao: DecisaoFeriado
}

/** O que fica salvo por ano. */
export type CalendarioAno = {
  /** Decisão por data (o que não está aqui usa o padrão: feriado = folga, facultativo = trabalha). */
  decisoes: Record<string, DecisaoFeriado>
  /** Feriados estaduais e municipais cadastrados pela empresa. */
  locais: { data: string; nome: string; tipo: 'estadual' | 'municipal' }[]
}

export const ROTULO_TIPO_FERIADO: Record<TipoFeriado, string> = {
  nacional: 'Nacional',
  facultativo: 'Ponto facultativo',
  estadual: 'Estadual',
  municipal: 'Municipal',
}

const doisDigitos = (n: number) => String(n).padStart(2, '0')
const iso = (a: number, m: number, d: number) => `${a}-${doisDigitos(m)}-${doisDigitos(d)}`

function somarDias(dataIso: string, dias: number): string {
  const [a, m, d] = dataIso.split('-').map(Number)
  const dt = new Date(Date.UTC(a, m - 1, d + dias))
  return dt.toISOString().slice(0, 10)
}

/** Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano). */
export function pascoa(ano: number): string {
  const a = ano % 19
  const b = Math.floor(ano / 100)
  const c = ano % 100
  const d = Math.floor(b / 4)
  const e = b % 4
  const f = Math.floor((b + 8) / 25)
  const g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30
  const i = Math.floor(c / 4)
  const k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7
  const m = Math.floor((a + 11 * h + 22 * l) / 451)
  const mes = Math.floor((h + l - 7 * m + 114) / 31)
  const dia = ((h + l - 7 * m + 114) % 31) + 1
  return iso(ano, mes, dia)
}

/** Feriados nacionais (Lei 662/1949, 6.802/1980, 14.759/2023) e pontos facultativos usuais. */
export function feriadosNacionais(ano: number): { data: string; nome: string; tipo: 'nacional' | 'facultativo' }[] {
  const p = pascoa(ano)
  const lista: { data: string; nome: string; tipo: 'nacional' | 'facultativo' }[] = [
    { data: iso(ano, 1, 1), nome: 'Confraternização Universal', tipo: 'nacional' },
    { data: somarDias(p, -48), nome: 'Carnaval (segunda-feira)', tipo: 'facultativo' },
    { data: somarDias(p, -47), nome: 'Carnaval (terça-feira)', tipo: 'facultativo' },
    { data: somarDias(p, -46), nome: 'Quarta-feira de Cinzas (até as 14h)', tipo: 'facultativo' },
    { data: somarDias(p, -2), nome: 'Sexta-feira Santa (Paixão de Cristo)', tipo: 'nacional' },
    { data: iso(ano, 4, 21), nome: 'Tiradentes', tipo: 'nacional' },
    { data: iso(ano, 5, 1), nome: 'Dia do Trabalho', tipo: 'nacional' },
    { data: somarDias(p, 60), nome: 'Corpus Christi', tipo: 'facultativo' },
    { data: iso(ano, 9, 7), nome: 'Independência do Brasil', tipo: 'nacional' },
    { data: iso(ano, 10, 12), nome: 'Nossa Senhora Aparecida', tipo: 'nacional' },
    { data: iso(ano, 11, 2), nome: 'Finados', tipo: 'nacional' },
    { data: iso(ano, 11, 15), nome: 'Proclamação da República', tipo: 'nacional' },
    { data: iso(ano, 11, 20), nome: 'Dia Nacional de Zumbi e da Consciência Negra', tipo: 'nacional' },
    { data: iso(ano, 12, 25), nome: 'Natal', tipo: 'nacional' },
  ]
  return lista.sort((x, y) => x.data.localeCompare(y.data))
}

export function decisaoPadrao(tipo: TipoFeriado): DecisaoFeriado {
  return tipo === 'facultativo' ? 'trabalha' : 'folga'
}

export function calendarioVazio(): CalendarioAno {
  return { decisoes: {}, locais: [] }
}

/** Feriados do ano com a decisão (trabalha/folga) de cada um. */
export function feriadosDoAno(ano: number, cal: CalendarioAno | null | undefined): Feriado[] {
  const c = cal ?? calendarioVazio()
  const nacionais = feriadosNacionais(ano).map((f) => ({ ...f, local: false }))
  const locais = (c.locais ?? []).filter((f) => f.data.startsWith(`${ano}-`)).map((f) => ({ ...f, local: true }))
  return [...nacionais, ...locais]
    .map((f) => ({ ...f, decisao: c.decisoes?.[f.data] ?? decisaoPadrao(f.tipo) }))
    .sort((x, y) => x.data.localeCompare(y.data))
}

/** Datas de feriado em que a empresa não trabalha (para o ponto e o VA/VT). */
export function datasDeFolga(feriados: Feriado[]): string[] {
  return feriados.filter((f) => f.decisao === 'folga').map((f) => f.data)
}

/** Valida um feriado local antes de salvar. */
export function validarFeriadoLocal(f: { data: string; nome: string }, ano: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.data) || !f.data.startsWith(`${ano}-`)) return `Escolha uma data de ${ano}.`
  if (!f.nome.trim()) return 'Informe o nome do feriado.'
  return ''
}
