import { describe, expect, it } from 'vitest'
import { esquemaFuncionario } from './rotas-funcionarios.js'

const valido = {
  cpf: '529.982.247-25', nome: 'Funcionário Teste', cargoId: '00000000-0000-4000-8000-000000000001',
  jornadaId: null, dataAdmissao: '2026-01-10', contratoExperiencia: '30/60',
  dataDesligamento: null, tipoDesligamento: null, ativo: true,
}

describe('cadastro de funcionários', () => {
  it('normaliza CPF e aceita contrato de experiência até 90 dias', () => {
    const resultado = esquemaFuncionario.parse(valido)
    expect(resultado.cpf).toBe('52998224725')
  })

  it('recusa CPF inválido, experiência acima de 90 dias e data inexistente', () => {
    expect(esquemaFuncionario.safeParse({ ...valido, cpf: '11111111111' }).success).toBe(false)
    expect(esquemaFuncionario.safeParse({ ...valido, contratoExperiencia: '60/60' }).success).toBe(false)
    expect(esquemaFuncionario.safeParse({ ...valido, dataAdmissao: '2026-02-31' }).success).toBe(false)
  })

  it('exige data e tipo de desligamento juntos, após admissão', () => {
    expect(esquemaFuncionario.safeParse({ ...valido, dataDesligamento: '2026-02-01' }).success).toBe(false)
    expect(esquemaFuncionario.safeParse({ ...valido, dataDesligamento: '2026-01-01', tipoDesligamento: 'indenizado' }).success).toBe(false)
    expect(esquemaFuncionario.safeParse({ ...valido, dataDesligamento: '2026-02-01', tipoDesligamento: 'trabalhado' }).success).toBe(true)
  })
})
