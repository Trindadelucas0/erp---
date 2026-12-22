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
import { registrarMarcacao, tratarPontoRep } from '@/lib/servidor/ponto-rep'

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
describe('turno que passa da meia-noite (item 5)', () => {
  const NOTURNA = {
    ...JORNADA_VAZIA,
    id: 'j2',
    nome: 'Noite',
    compensacao: 'hora_extra',
    periodos: [
      { tipo: 'trabalho', nome: '', inicio: '22:00', fim: '02:00' },
      { tipo: 'intervalo', nome: '', inicio: '02:00', fim: '03:00' },
      { tipo: 'trabalho', nome: '', inicio: '03:00', fim: '06:00' },
    ],
  }
  const doisDigitos = (n: number) => String(n).padStart(2, '0')
  const bater = (iso: string) => {
    vi.setSystemTime(new Date(iso))
    const r = registrarMarcacao(memoria.banco as Banco, colecao('funcionarios')[0] as Registro, { coletor: '02', metodo: 'senha' })
    expect('erro' in r).toBe(false)
  }
  /** Todas as noites de segunda a sexta de setembro/2026, batidas no registrador de verdade. */
  function baterSetembro() {
    agoraE('2026-09-01T21:00:00')
    for (const d of diasDaCompetencia('2026-09').filter((x) => !['sab', 'dom'].includes(diaDaSemana(x)))) {
      const amanha = new Date(`${d}T12:00:00`)
      amanha.setDate(amanha.getDate() + 1)
      const seguinte = `${amanha.getFullYear()}-${doisDigitos(amanha.getMonth() + 1)}-${doisDigitos(amanha.getDate())}`
      for (const iso of [`${d}T22:00:00`, `${seguinte}T02:00:00`, `${seguinte}T03:00:00`, `${seguinte}T06:00:00`]) bater(iso)
    }
  }

  beforeEach(() => {
    colecao('jornadas').push(NOTURNA)
    Object.assign(colecao('funcionarios')[0], { jornadaId: 'j2', dataAdmissao: '2026-09-01' })
    Object.assign(memoria.banco, { empresas: [{ id: 'e1', cnpj: '11222333000181', razaoSocial: 'Empresa Teste' }], configRepP: { empresaId: 'e1' }, marcacoesRep: [], eventosRep: [] })
    // Feriado de 7 de setembro trabalhado: fora do que este teste mede.
    memoria.banco.calendarioFeriados = { 2026: { decisoes: { '2026-09-07': 'trabalha' }, locais: [] } }
  })

  it('contracheque: só o adicional noturno, sem extras, atrasos nem faltas inventados', async () => {
    baterSetembro()
    vi.setSystemTime(new Date('2026-10-05T10:00:00'))
    const c = await gerar('2026-09')
    expect(c.descontos.map((d) => d.descricao)).toEqual(['INSS'])
    expect(c.proventos.map((p) => p.descricao)).toEqual(['Salário base', 'Adicional noturno 20%', 'DSR sobre extras, noturno e comissão'])
    // A marcação gravada continua no dia e na hora reais.
    expect(colecao('registrosPonto').find((x) => x.data === '2026-10-01')).toMatchObject({ batidas: ['02:00', '03:00', '06:00'] })
    expect((await integridade()).problemas).toEqual([])
  })

  const integridade = async () => (await tratarPontoRep('GET', ['ponto', 'integridade'], new URLSearchParams(), {}, RH))!.corpo as { problemas: unknown[] }

  it('AFD e AEJ: data e hora reais; no AEJ a madrugada sai como saída do turno, na sequência certa', async () => {
    baterSetembro()
    const arquivo = async (tipo: string) => {
      const r = await tratarPontoRep('GET', ['ponto', tipo], new URLSearchParams({ inicio: '2026-09-02', fim: '2026-09-02' }), {}, RH)
      return Buffer.from(String((r!.corpo as Corpo).conteudoBase64), 'base64').toString('latin1')
    }
    const afd = await arquivo('afd')
    expect(afd.split('\r\n').filter((l) => l[9] === '7').map((l) => l.slice(10, 26))).toEqual(['2026-09-02T02:00', '2026-09-02T03:00', '2026-09-02T06:00', '2026-09-02T22:00'])
    const aej = (await arquivo('aej')).split('\r\n').filter((l) => l.startsWith('05|')).map((l) => l.split('|'))
    expect(aej.map((c) => `${c[2].slice(0, 16)} ${c[4]}${c[5]}`)).toEqual(['2026-09-02T02:00 S1', '2026-09-02T03:00 E2', '2026-09-02T06:00 S2', '2026-09-02T22:00 E1'])
  })

  it('ajuste da madrugada do dia 1 não muda o turno de um mês já fechado', async () => {
    baterSetembro()
    vi.setSystemTime(new Date('2026-10-05T10:00:00'))
    colecao('contracheques').push({ id: 'cc9', funcionarioId: 'f1', competencia: '2026-09', status: 'fechado' })
    const ajustar = (batidas: string[]) => chamar('POST', 'registros-ponto/ajustar', { funcionarioId: 'f1', data: '2026-10-01', batidas, motivo: 'teste' })
    const recusado = await ajustar(['02:00', '03:00'])
    expect(recusado.status).toBe(409)
    expect(String(recusado.corpo.mensagem)).toMatch(/09\/2026/)
    // A entrada da noite do dia 1 já é de outubro: pode.
    expect((await ajustar(['02:00', '03:00', '06:00', '22:00'])).status).toBe(200)
  })
})
describe('ajustar com a tela aberta há tempo (item 78)', () => {
  const ajustar = (corpo: Corpo) => chamar('POST', 'registros-ponto/ajustar', { funcionarioId: 'f1', data: '2026-10-01', motivo: 'esqueceu', ...corpo })
  beforeEach(() => {
    agoraE('2026-10-01T14:00:00')
    // A tela foi aberta às 9h, com [08:00]; depois disso bateram 12:00 e 13:00.
    memoria.banco.registrosPonto = [{ id: 'p1', funcionarioId: 'f1', data: '2026-10-01', batidas: ['08:00', '12:00', '13:00'], originais: ['08:00', '12:00', '13:00'], ajustes: [], abono: null }]
  })

  it('recusa e não mexe nas batidas novas', async () => {
    const r = await ajustar({ batidas: ['08:00'], abono: { tipo: 'atestado_medico' }, batidasVistas: ['08:00'], abonoVisto: null })
    expect(r.status).toBe(409)
    expect(r.corpo).toMatchObject({ pontoMudou: true })
    expect(String(r.corpo.mensagem)).toMatch(/08:00, 12:00, 13:00/)
    expect(colecao('registrosPonto')[0]).toMatchObject({ batidas: ['08:00', '12:00', '13:00'], ajustes: [], abono: null })
  })

  it('recusa também se outra pessoa abonou no meio tempo', async () => {
    colecao('registrosPonto')[0].abono = { tipo: 'atestado_medico', motivo: 'x', por: 'y', em: 'z' }
    expect((await ajustar({ batidas: ['08:00', '12:00', '13:00', '17:00'], batidasVistas: ['08:00', '12:00', '13:00'], abonoVisto: null })).status).toBe(409)
  })

  it('com a tela em dia (ou sem o campo, como o agente) salva', async () => {
    expect((await ajustar({ batidas: ['08:00', '12:00', '13:00', '17:00'], batidasVistas: ['13:00', '08:00', '12:00'], abonoVisto: null })).status).toBe(200)
    expect((await ajustar({ batidas: ['08:00', '12:00', '13:00', '17:10'] })).status).toBe(200)
  })
})

describe('contracheque gerado de novo e AEJ (item 120)', () => {
  it('o motivo da reabertura continua no contracheque', async () => {
    agoraE('2026-10-05T10:00:00')
    const c = await gerar('2026-09')
    await chamar('POST', `contracheques/${c.id}/fechar`)
    await chamar('POST', `contracheques/${c.id}/reabrir`, { motivo: 'hora extra errada' })
    expect((await gerar('2026-09')).reaberturas).toMatchObject([{ motivo: 'hora extra errada' }])
    expect((await gerar('2026-09')).reaberturas).toHaveLength(1)
  })

  it('AEJ: só é original o que foi feito no registrador, e cada marcação sai uma vez', async () => {
    agoraE('2026-10-05T10:00:00')
    const ajuste = (tipo: string, hora: string) => ({ tipo, hora, motivo: 'ajuste', por: 'RH', em: '2026-10-01T18:00:00.000Z' })
    Object.assign(memoria.banco, {
      empresas: [{ id: 'e1', cnpj: '11222333000181', razaoSocial: 'Empresa Teste' }],
      configRepP: { empresaId: 'e1' },
      registrosPonto: [
        {
          id: 'p1', funcionarioId: 'f1', data: '2026-10-01', batidas: ['08:00', '12:00', '18:00'], originais: ['08:00', '12:00', '12:01'], abono: null,
          // 17:00 incluída por engano e retirada; 18:00 retirada e reincluída; 12:00 (original) idem; 12:01 desconsiderada.
          ajustes: [ajuste('inclusao', '17:00'), ajuste('desconsiderada', '17:00'), ajuste('inclusao', '18:00'), ajuste('desconsiderada', '18:00'), ajuste('inclusao', '18:00'),
            ajuste('desconsiderada', '12:00'), ajuste('inclusao', '12:00'), ajuste('desconsiderada', '12:01')],
        },
      ],
    })
    const r = await tratarPontoRep('GET', ['ponto', 'aej'], new URLSearchParams({ inicio: '2026-10-01', fim: '2026-10-01' }), {}, RH)
    const linhas = Buffer.from(String((r!.corpo as Corpo).conteudoBase64), 'base64').toString('latin1').split('\r\n').filter((l) => l.startsWith('05|')).map((l) => l.split('|'))
    expect(linhas.map((c) => `${c[2].slice(11, 16)} ${c[4]} ${c[6]}`).sort()).toEqual(['08:00 E O', '12:00 S O', '12:01 D O', '17:00 D I', '18:00 E I'])
  })
})