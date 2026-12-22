/** RH no servidor: contracheque, férias e ajuste do ponto, com o banco em memória (nunca toca o arquivo de dados). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { JORNADA_VAZIA, diaDaSemana } from '@/lib/rh/jornadas'
import { diasDaCompetencia } from '@/lib/rh/ponto'
import { tratarPessoas } from '@/lib/servidor/pessoas'

type Corpo = Record<string, unknown>
const RH = { id: 'rh', nome: 'Pessoa do RH' } as unknown as Registro
const COMERCIAL = { ...JORNADA_VAZIA, id: 'j1', nome: 'Comercial', compensacao: 'hora_extra' }
const DIA_CHEIO = ['08:00', '12:00', '13:00', '17:00']

async function chamar(metodo: string, caminho: string, corpo: Corpo = {}) {
  const r = await tratarPessoas(metodo, caminho.split('/').filter(Boolean), corpo, RH, true)
  return { status: r?.status ?? 200, passou: r === null, corpo: (r?.corpo ?? {}) as Corpo }
}
const colecao = (nome: string) => memoria.banco[nome] as Corpo[]
const agoraE = (iso: string) => vi.useFakeTimers({ now: new Date(iso), toFake: ['Date'] })

beforeEach(() => {
  memoria.banco = {
    funcionarios: [{ id: 'f1', nome: 'Pessoa Um', cpf: '52998224725', cargoId: 'c1', jornadaId: 'j1', dataAdmissao: '2025-01-01', ativo: true }],
    jornadas: [COMERCIAL],
    regrasSalario: [{ id: 'r1', nome: 'Auxiliar', cargoIds: ['c1'], base: 'fixo', valorFixo: 3000, adicionais: [], valeAlimentacaoDia: null }],
    registrosPonto: [],
    contracheques: [],
    ferias: [],
  }
})
afterEach(() => vi.useRealTimers())

type Contracheque = { proventos: { descricao: string; valor: number }[]; descontos: { descricao: string; valor: number }[]; avisos: string[]; id: string; status: string; reaberturas?: Corpo[] }
async function gerar(competencia: string) {
  const r = await chamar('POST', 'contracheques/gerar', { competencia })
  return (r.corpo.contracheques as Contracheque[])[0]
}

describe('férias (itens 3 e 4)', () => {
  it('contracheque do mês de férias não desconta falta nem DSR', async () => {
    agoraE('2026-10-05T10:00:00')
    colecao('ferias').push({ id: 'fe1', funcionarioId: 'f1', periodoAquisitivoInicio: '2025-01-01', inicio: '2026-09-01', dias: 30, abonoDias: 0 })
    const c = await gerar('2026-09')
    expect(c.descontos.map((d) => d.descricao)).toEqual(['INSS'])
    expect(c.avisos.join(' ')).toMatch(/Férias: 30 dias/)
  })

  it('admitido antes de a empresa usar o ponto programa 30 dias, com os feriados fora da conta', async () => {
    agoraE('2026-02-10T10:00:00')
    // Começou a usar o ponto em novembro/2025; bateu todos os dias úteis menos os feriados.
    const feriados = ['2025-11-20', '2025-12-25']
    memoria.banco.registrosPonto = ['2025-11', '2025-12', '2026-01']
      .flatMap(diasDaCompetencia)
      .filter((d) => !['sab', 'dom'].includes(diaDaSemana(d)) && !feriados.includes(d))
      .map((data, i) => ({ id: `p${i}`, funcionarioId: 'f1', data, batidas: DIA_CHEIO }))
    const r = await chamar('POST', 'ferias', { funcionarioId: 'f1', periodoAquisitivoInicio: '2025-01-01', inicio: '2026-04-01', dias: 30, abonoDias: 0 })
    // null = passou nas regras e segue para a gravação genérica.
    expect(r.corpo).toEqual({})
    expect(r.passou).toBe(true)
  })
})