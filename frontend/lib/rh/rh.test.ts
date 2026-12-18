import { describe, expect, it } from 'vitest'
import {
  JORNADA_VAZIA,
  diaDaSemana,
  formatarMinutos,
  minutosTrabalhoPorDia,
  resumoJornada,
  validarJornada,
} from './jornadas'
import { apurarMes, minutosTrabalhados } from './ponto'
import {
  CONFIG_FOLHA_PADRAO,
  calcularComissao,
  calcularContracheque,
  calcularInss,
  cargosDaRegra,
  diasDeContratoNoMes,
  interpretarValor,
  regraDoCargo,
  validarRegraComissao,
  type RegraComissao,
  type RegraSalario,
} from './folha'
import { periodosAquisitivos, validarProgramacao } from './ferias'
import { atingimento, avaliarFuncionario, type Cargo } from './desempenho'
import { novaAdmissao, pendenciasDaAdmissao } from './admissao'

const logistica = { ...JORNADA_VAZIA, nome: 'Logística', compensacao: 'hora_extra' as const }

describe('jornadas', () => {
  it('logística 8–12, almoço, 13–17, seg a sex', () => {
    expect(minutosTrabalhoPorDia(logistica)).toBe(480)
    expect(resumoJornada(logistica)).toBe('Seg a Sex · 08:00–12:00, 13:00–17:00 · 8h/dia · 40h/semana')
    expect(validarJornada(logistica)).toEqual({})
  })
  it('formata minutos e dia da semana', () => {
    expect(formatarMinutos(450)).toBe('7h30')
    expect(formatarMinutos(-15)).toBe('-0h15')
    expect(diaDaSemana('2026-11-30')).toBe('seg')
  })
  it('recusa horário inválido e sem dias', () => {
    const e = validarJornada({ ...logistica, dias: [], periodos: [{ tipo: 'trabalho', nome: '', inicio: '25:00', fim: '12:00' }] })
    expect(e.dias).toBeTruthy()
    expect(e.periodos).toMatch(/inválido/)
  })
})

describe('ponto', () => {
  it('soma pares de batidas', () => {
    expect(minutosTrabalhados(['13:00', '08:00', '17:10', '12:00'])).toBe(490)
    expect(minutosTrabalhados(['08:00'])).toBe(0)
  })
  it('apura faltas, atrasos, extras e ignora dias futuros', () => {
    // nov/2026: dia 2 é segunda
    const registros = [
      { data: '2026-11-02', batidas: ['08:00', '12:00', '13:00', '17:00'] },
      { data: '2026-11-03', batidas: ['08:25', '12:00', '13:00', '17:00'] },
      { data: '2026-11-04', batidas: ['08:00', '12:00', '13:00', '18:00'] },
    ]
    const r = apurarMes('2026-11', registros, logistica, { hoje: '2026-11-06' })
    expect(r.diasTrabalhados).toBe(3)
    expect(r.faltas).toBe(1) // dia 5 (quinta) sem batida; dia 6 é hoje (em aberto)
    expect(r.diasComAtraso).toBe(1)
    expect(r.extras).toBe(60)
    expect(r.debito).toBe(25)
  })
  it('hoje em aberto não vira falta nem débito', () => {
    const r = apurarMes('2026-11', [{ data: '2026-11-30', batidas: ['08:00'] }], logistica, {
      hoje: '2026-11-30',
      admissao: '2026-11-30',
    })
    expect(r).toMatchObject({ faltas: 0, debito: 0, saldo: 0, previsto: 0, diasTrabalhados: 1, incompletos: 1 })
    const semBatida = apurarMes('2026-11', [], logistica, { hoje: '2026-11-30', admissao: '2026-11-30' })
    expect(semBatida.faltas).toBe(0)
  })

  it('não conta dias antes da admissão', () => {
    const r = apurarMes('2026-11', [], logistica, { hoje: '2026-11-30', admissao: '2026-11-25' })
    expect(r.faltas).toBe(3) // 25, 26 e 27 (dia 30 é hoje, ainda em aberto)
  })
})

describe('folha', () => {
  it('INSS progressivo pela tabela', () => {
    expect(calcularInss(1621, CONFIG_FOLHA_PADRAO.tabelaInss)).toBe(121.57)
    expect(calcularInss(3000, CONFIG_FOLHA_PADRAO.tabelaInss)).toBe(248.6)
    expect(calcularInss(20000, CONFIG_FOLHA_PADRAO.tabelaInss)).toBe(988.09)
  })
  it('comissão percentual e por faixas', () => {
    const simples: RegraComissao = { id: 'c', nome: '2%', tipo: 'percentual', percentual: 2, faixas: [] }
    expect(calcularComissao(simples, 50000)).toBe(1000)
    const faixas: RegraComissao = {
      id: 'f', nome: 'Faixas', tipo: 'faixas', percentual: null,
      faixas: [{ ate: 10000, percentual: 1 }, { ate: null, percentual: 3 }],
    }
    expect(calcularComissao(faixas, 30000)).toBe(700)
    expect(validarRegraComissao({ ...faixas, faixas: [{ ate: null, percentual: 1 }, { ate: 5, percentual: 2 }] }).faixas).toBeTruthy()
  })
  it('lê valores brasileiros', () => {
    expect(interpretarValor('1.518,00')).toBe(1518)
    expect(interpretarValor('25')).toBe(25)
    expect(interpretarValor('abc')).toBeNaN()
  })
  it('dias de contrato no mês', () => {
    expect(diasDeContratoNoMes('2026-11', '2025-01-10')).toBe(30)
    expect(diasDeContratoNoMes('2026-11', '2026-11-21')).toBe(10)
    expect(diasDeContratoNoMes('2026-11', '2026-12-01')).toBe(0)
  })
  it('contracheque: mínimo + comissão + V.A., faltas e INSS', () => {
    const regra: RegraSalario = {
      id: 'r', nome: 'Vendedor', cargoId: 'cg', base: 'minimo', valorFixo: null,
      regraComissaoId: 'c', valeAlimentacaoDia: 25, adicionais: [],
    }
    const comissao: RegraComissao = { id: 'c', nome: '2%', tipo: 'percentual', percentual: 2, faixas: [] }
    const apuracao = apurarMes('2026-11', [{ data: '2026-11-02', batidas: ['08:00', '12:00', '13:00', '17:00'] }], logistica, { hoje: '2026-11-04' })
    const cc = calcularContracheque({
      competencia: '2026-11',
      funcionario: { id: 'f', nome: 'Ana', cargo: 'Vendedor', dataAdmissao: '2025-01-01' },
      regra, comissao, config: CONFIG_FOLHA_PADRAO, apuracao, baseComissao: 10000,
    })
    const valor = (cod: string) => [...cc.proventos, ...cc.descontos].find((l) => l.codigo === cod)?.valor
    expect(valor('001')).toBe(1621)
    expect(valor('020')).toBe(200)
    expect(valor('016')).toBe(40) // DSR da comissão: 200 ÷ 25 úteis × 5 domingos
    expect(valor('101')).toBe(54.03) // 1 falta (dia 3)
    expect(valor('103')).toBe(54.03) // perde o DSR da semana da falta
    // VA pelos dias úteis do mês: 21 (seg a sex de novembro) − 1 falta = 20 dias × R$ 25
    expect(valor('040')).toBe(500)
    expect(cc.baseInss).toBe(1752.94)
    expect(valor('111')).toBeUndefined() // isento de IRRF
    expect(cc.fgts).toBe(140.24)
    expect(cc.liquido).toBe(Math.round((cc.totalProventos - cc.totalDescontos) * 100) / 100)
  })

  it('regra para vários cargos e regra antiga de um cargo só', () => {
    const regras = [
      { id: 'a', cargoIds: ['vend', 'caixa'], ativo: true },
      { id: 'b', cargoId: 'log' },
      { id: 'c', cargoIds: ['adm'], ativo: false },
    ]
    expect(regraDoCargo(regras, 'caixa')?.id).toBe('a')
    expect(regraDoCargo(regras, 'log')?.id).toBe('b')
    expect(regraDoCargo(regras, 'adm')).toBeNull()
    expect(cargosDaRegra({ cargoId: 'x' })).toEqual(['x'])
  })

  it('adicional fixo fora da base do INSS: pago, mas não entra na base', () => {
    const base: RegraSalario = { id: 'r', nome: 'Fixo', cargoIds: ['c'], base: 'fixo', valorFixo: 3000, regraComissaoId: null, valeAlimentacaoDia: null, adicionais: [] }
    const calcular = (incideInss: boolean) =>
      calcularContracheque({
        competencia: '2026-11',
        funcionario: { id: 'f', nome: 'Ana', dataAdmissao: '2025-01-01' },
        regra: { ...base, adicionais: [{ descricao: 'Ajuda de custo', valor: 300, incideInss }] },
        comissao: null,
        config: CONFIG_FOLHA_PADRAO,
        apuracao: null,
        baseComissao: 0,
      })
    const com = calcular(true)
    const sem = calcular(false)
    expect(com.baseInss).toBe(3300)
    expect(sem.baseInss).toBe(3000)
    expect(sem.proventos.find((p) => p.descricao === 'Ajuda de custo')).toMatchObject({ valor: 300, referencia: 'não incide INSS' })
    expect(sem.totalProventos).toBe(com.totalProventos)
  })

  it('prêmio: pago nos proventos, fora do INSS/FGTS, dentro do IRRF; motivo de quem não ganhou vai aos avisos', () => {
    const regra: RegraSalario = { id: 'r', nome: 'Fixo', cargoIds: ['c'], base: 'fixo', valorFixo: 6000, regraComissaoId: null, valeAlimentacaoDia: null, adicionais: [] }
    const calcular = (premios: { descricao: string; referencia: string; valor: number }[]) =>
      calcularContracheque({
        competencia: '2026-11',
        funcionario: { id: 'f', nome: 'Ana', dataAdmissao: '2025-01-01' },
        regra,
        comissao: null,
        config: CONFIG_FOLHA_PADRAO,
        apuracao: null,
        baseComissao: 0,
        premios,
        avisosPremios: ['Premiação “Separação” não paga neste mês: Sem separação registrada no mês.'],
      })
    const sem = calcular([])
    const com = calcular([{ descricao: 'Prêmio: Assiduidade', referencia: 'Nenhuma falta no mês', valor: 500 }])
    expect(com.proventos.find((p) => p.codigo === '060')).toMatchObject({ descricao: 'Prêmio: Assiduidade', valor: 500 })
    expect(com.baseInss).toBe(sem.baseInss)
    expect(com.fgts).toBe(sem.fgts)
    expect(com.baseIrrf).toBeGreaterThan(sem.baseIrrf ?? 0)
    expect(com.avisos).toContain('Premiação “Separação” não paga neste mês: Sem separação registrada no mês.')
  })
})

describe('férias', () => {
  it('gera períodos aquisitivos e saldo', () => {
    const progs = [{ id: 'p', funcionarioId: 'f', periodoAquisitivoInicio: '2024-03-01', inicio: '2025-04-01', dias: 20, abonoDias: 10 }]
    const ps = periodosAquisitivos('2024-03-01', '2026-11-30', progs)
    expect(ps).toHaveLength(3)
    expect(ps[0]).toMatchObject({ inicio: '2024-03-01', fim: '2025-02-28', saldo: 0, completo: true })
    expect(ps[1]).toMatchObject({ inicio: '2025-03-01', saldo: 30, completo: true, vencido: false })
    expect(ps[2].completo).toBe(false)
  })
  it('valida partes, abono e saldo', () => {
    const [p] = periodosAquisitivos('2024-03-01', '2026-11-30', [])
    const base = { funcionarioId: 'f', periodoAquisitivoInicio: p.inicio, inicio: '2025-05-04', abonoDias: 0 }
    expect(validarProgramacao({ ...base, dias: 4 }, p, [])).toContain('As férias precisam ter pelo menos 5 dias.')
    expect(validarProgramacao({ ...base, dias: 30 }, p, [])).toEqual([])
    expect(validarProgramacao({ ...base, dias: 20, abonoDias: 11 }, p, []).join()).toMatch(/abono/)
  })
})

describe('desempenho e admissão', () => {
  it('avalia métricas do cargo', () => {
    const cargo: Cargo = {
      id: 'c', nome: 'Vendedor', descricao: '',
      metricas: [
        { id: 'm1', nome: 'Vendas', fonte: 'manual', unidade: 'R$', meta: 50000, maiorMelhor: true },
        { id: 'm2', nome: 'Assiduidade', fonte: 'assiduidade', unidade: '%', meta: 95, maiorMelhor: true },
      ],
    }
    const apuracao = apurarMes('2026-11', [{ data: '2026-11-02', batidas: ['08:00', '17:00'] }], logistica, { hoje: '2026-11-04' })
    const r = avaliarFuncionario(cargo, apuracao, [{ metricaId: 'm1', valor: 60000 }])
    expect(r.resultados[0].atingimento).toBe(120)
    expect(r.resultados[1].realizado).toBe(50)
    expect(atingimento({ meta: 10, maiorMelhor: false }, 5)).toBe(200)
  })
  it('admissão lista o que falta', () => {
    const p = pendenciasDaAdmissao(novaAdmissao())
    expect(p).toContain('CPF válido')
    expect(p).toContain('Documento: Exame admissional (ASO)')
  })
})
