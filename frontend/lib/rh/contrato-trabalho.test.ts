import { describe, expect, it } from 'vitest'
import { dataPorExtenso, montarContratoTrabalho, pendenciasContrato, type DadosContratoTrabalho } from './contrato-trabalho'

const dados: DadosContratoTrabalho = {
  empresa: { razao: 'Comercial Teste Ltda', cnpj: '11222333000181', endereco: 'Rua A, 10, Centro', cidade: 'Brasília', estado: 'DF' },
  colaborador: { nome: 'Maria Teste', cpf: '52998224725', rg: '1234567', pis: '12056412545', nacionalidade: 'Brasileira', estadoCivil: 'solteiro', endereco: 'Rua B, 20, Taguatinga/DF' },
  cargo: { nome: 'Vendedor', cbo: '5211-10' },
  salario: 2200,
  jornada: { nome: 'Comercial', resumo: 'seg a sex · 08:00–12:00, 13:00–17:00 · 8h/dia · 40h/semana' },
  dataAdmissao: '2026-12-15',
  contratoExperiencia: '45/45',
  hoje: '2026-12-02',
}

describe('Contrato de trabalho', () => {
  it('preenche colaborador, cargo, salário, jornada e experiência', () => {
    const t = montarContratoTrabalho(dados)
    expect(t).toContain('Comercial Teste Ltda, inscrita no CNPJ sob o nº 11.222.333/0001-81')
    expect(t).toContain('Maria Teste, brasileira, solteiro(a), inscrito(a) no CPF sob o nº 529.982.247-25')
    expect(t).toContain('**Vendedor** (CBO 5211-10)')
    expect(t).toMatch(/salário mensal de \*\*R\$\s2\.200,00\*\*/)
    expect(t).toContain('08:00–12:00, 13:00–17:00')
    expect(t).toContain('**45 dias**, com início em 15/12/2026')
    expect(t).toContain('mais **45 dias**')
    expect(t).toContain('Brasília, 2 de dezembro de 2026.')
  })

  it('cláusula de jornada conforme banco de horas ou hora extra', () => {
    expect(montarContratoTrabalho({ ...dados, jornada: { ...dados.jornada, compensacao: 'banco_horas' } })).toContain('**banco de horas**')
    expect(montarContratoTrabalho({ ...dados, jornada: { ...dados.jornada, compensacao: 'hora_extra' } })).toContain('**horas extras**, com o adicional mínimo de 50%')
  })

  it('sem experiência: prazo indeterminado', () => {
    expect(montarContratoTrabalho({ ...dados, contratoExperiencia: '' })).toContain('vigora por **prazo indeterminado**, com início em 15/12/2026')
  })

  it('lista o que falta para gerar', () => {
    expect(pendenciasContrato(dados)).toEqual([])
    expect(pendenciasContrato({ ...dados, salario: null, cargo: { nome: '' } })).toEqual([
      'cargo',
      'salário (defina na contratação ou numa regra de salário do cargo)',
    ])
  })

  it('data por extenso', () => {
    expect(dataPorExtenso('2026-03-01')).toBe('1 de março de 2026')
  })
})
