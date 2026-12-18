import { describe, expect, it } from 'vitest'
import {
  FORM_FUNCIONARIO_VAZIO,
  fimDaExperiencia,
  formParaCorpoFuncionario,
  funcionarioParaForm,
  interpretarContratoExperiencia,
  interpretarSalario,
  situacaoFuncionario,
  validarFormFuncionario,
  type FormFuncionario,
} from './funcionarios'

const formValido: FormFuncionario = {
  ...FORM_FUNCIONARIO_VAZIO,
  cpf: '123.456.789-09',
  nome: 'João Pereira da Silva',
  cargoId: 'cargo-conferente',
  jornadaId: 'jornada-logistica',
  empresaIds: ['emp-1'],
  dataAdmissao: '2026-11-02',
  contratoExperiencia: '45/45',
}

describe('interpretarContratoExperiencia', () => {
  it('aceita 30/60, 45/45 e 90', () => {
    expect(interpretarContratoExperiencia('30/60')).toEqual({ periodos: [30, 60], total: 90, erro: '' })
    expect(interpretarContratoExperiencia('45 / 45').total).toBe(90)
    expect(interpretarContratoExperiencia('90').periodos).toEqual([90])
    expect(interpretarContratoExperiencia('').erro).toBe('')
  })

  it('recusa mais de 90 dias, mais de 2 períodos e texto', () => {
    expect(interpretarContratoExperiencia('60/60').erro).toMatch(/120 dias/)
    expect(interpretarContratoExperiencia('30/30/30').erro).toMatch(/2 períodos/)
    expect(interpretarContratoExperiencia('trinta').erro).toMatch(/barra/)
  })
})

describe('interpretarSalario', () => {
  it('lê formatos brasileiros', () => {
    expect(interpretarSalario('2.500,50')).toBe(2500.5)
    expect(interpretarSalario('R$ 1.412')).toBe(1412)
    expect(interpretarSalario('1800')).toBe(1800)
    expect(interpretarSalario('')).toBeNull()
    expect(interpretarSalario('dois mil')).toBeNaN()
  })
})

describe('situacaoFuncionario', () => {
  const base = { dataAdmissao: '2026-11-02', contratoExperiencia: '45/45', dataDesligamento: null }
  it('fica em experiência até o último dia do contrato', () => {
    expect(fimDaExperiencia('2026-11-02', '45/45')).toBe('2027-01-30')
    expect(situacaoFuncionario(base, '2027-01-30')).toBe('experiencia')
    expect(situacaoFuncionario(base, '2027-01-31')).toBe('ativo')
  })
  it('desligado a partir da data de desligamento', () => {
    expect(situacaoFuncionario({ ...base, dataDesligamento: '2026-12-10' }, '2026-12-09')).toBe('experiencia')
    expect(situacaoFuncionario({ ...base, dataDesligamento: '2026-12-10' }, '2026-12-10')).toBe('desligado')
  })
})

describe('validarFormFuncionario', () => {
  it('formulário completo não tem erros', () => {
    expect(validarFormFuncionario(formValido)).toEqual({})
  })

  it('exige CPF válido, nome, cargo, empresa e admissão', () => {
    const erros = validarFormFuncionario({ ...FORM_FUNCIONARIO_VAZIO, cpf: '111.111.111-11' })
    expect(Object.keys(erros).sort()).toEqual(['cargoId', 'cpf', 'dataAdmissao', 'empresaIds', 'nome'])
  })

  it('desligamento exige data e tipo juntos, e não antes da admissão', () => {
    expect(validarFormFuncionario({ ...formValido, dataDesligamento: '2026-12-01' }).tipoDesligamento).toBeTruthy()
    expect(validarFormFuncionario({ ...formValido, tipoDesligamento: 'indenizado' }).dataDesligamento).toBeTruthy()
    expect(
      validarFormFuncionario({ ...formValido, dataDesligamento: '2026-10-01', tipoDesligamento: 'trabalhado' })
        .dataDesligamento
    ).toMatch(/antes da admissão/)
  })
})

describe('acesso ao sistema e externos', () => {
  it('acesso exige senha quando ainda não há senha gravada', () => {
    expect(validarFormFuncionario({ ...formValido, acessoHabilitado: true }).senhaNova).toMatch(/senha/)
    expect(validarFormFuncionario({ ...formValido, acessoHabilitado: true, temSenha: true })).toEqual({})
    expect(validarFormFuncionario({ ...formValido, acessoHabilitado: true, senhaNova: '123' }).senhaNova).toMatch(/6 caracteres/)
    expect(validarFormFuncionario({ ...formValido, acessoHabilitado: true, senhaNova: 'segura1' })).toEqual({})
  })

  it('externo não precisa de cargo, admissão nem contrato', () => {
    const externo = { ...FORM_FUNCIONARIO_VAZIO, externo: true, cpf: '529.982.247-25', nome: 'Contador', empresaIds: ['emp-1'] }
    expect(validarFormFuncionario(externo)).toEqual({})
    // Sem cargo, as telas vêm das exceções, dadas depois de salvar.
    expect(validarFormFuncionario({ ...externo, acessoHabilitado: true, temSenha: true })).toEqual({})
    expect(validarFormFuncionario({ ...externo, acessoHabilitado: true, temSenha: true, paginasExtras: ['contas-a-pagar'] })).toEqual({})
    const corpo = formParaCorpoFuncionario({ ...externo, dataAdmissao: '2026-01-01' })
    expect(corpo).toMatchObject({ externo: true, dataAdmissao: '', salario: null, jornadaId: null })
  })

  it('senha só vai no corpo quando digitada', () => {
    expect('senhaNova' in formParaCorpoFuncionario(formValido)).toBe(false)
    expect(formParaCorpoFuncionario({ ...formValido, acessoHabilitado: true, senhaNova: 'segura1' })).toMatchObject({
      senhaNova: 'segura1',
      acesso: { habilitado: true },
    })
  })
})

describe('conversão form ↔ API', () => {
  it('ida e volta preserva os dados', () => {
    const corpo = formParaCorpoFuncionario(
      { ...formValido, contratoExperiencia: '45 + 45' },
      { cargo: 'Conferente', jornada: 'Logística' }
    )
    expect(corpo).toMatchObject({
      cpf: '12345678909',
      // Sem salário por pessoa: o valor antigo é limpo (vale a regra de salário do cargo).
      salario: null,
      contratoExperiencia: '45/45',
      tipoDesligamento: null,
      cargoId: 'cargo-conferente',
      cargo: 'Conferente',
      escalaTrabalho: 'Logística',
    })
    const volta = funcionarioParaForm({ id: 'f1', ...corpo })
    expect(volta.cpf).toBe('123.456.789-09')
    expect(volta.jornadaId).toBe('jornada-logistica')
  })
})
