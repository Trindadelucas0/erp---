import { describe, expect, it } from 'vitest'
import { situacaoPontoParaEntrar, type DadosPontoParaEntrar } from './ponto-para-entrar'

// 2026-12-11 é sexta-feira.
const base: DadosPontoParaEntrar = {
  ehAdmin: false,
  externo: false,
  jornada: { dias: ['seg', 'ter', 'qua', 'qui', 'sex'], pontoParaEntrar: 'bloquear' },
  data: '2026-12-11',
  feriados: [],
  marcacoesHoje: 0,
  liberacao: null,
}

describe('situacaoPontoParaEntrar', () => {
  it('bloqueia quem é da jornada, em dia de trabalho, sem ponto batido', () => {
    expect(situacaoPontoParaEntrar(base)).toBe('bloquear')
  })

  it('só avisa quando a jornada está em "só avisar"', () => {
    expect(situacaoPontoParaEntrar({ ...base, jornada: { ...base.jornada, pontoParaEntrar: 'avisar' } })).toBe('avisar')
  })

  it('libera depois da primeira marcação do dia', () => {
    expect(situacaoPontoParaEntrar({ ...base, marcacoesHoje: 1 })).toBe('livre')
  })

  it('não vale para Administrador, acesso externo nem quem não tem jornada', () => {
    expect(situacaoPontoParaEntrar({ ...base, ehAdmin: true })).toBe('livre')
    expect(situacaoPontoParaEntrar({ ...base, externo: true })).toBe('livre')
    expect(situacaoPontoParaEntrar({ ...base, jornada: null })).toBe('livre')
  })

  it('jornada sem o parâmetro (antiga) ou com "não exigir" não bloqueia', () => {
    expect(situacaoPontoParaEntrar({ ...base, jornada: { dias: ['sex'] } })).toBe('livre')
    expect(situacaoPontoParaEntrar({ ...base, jornada: { dias: ['sex'], pontoParaEntrar: 'nao' } })).toBe('livre')
  })

  it('não vale em dia de folga da jornada nem em feriado', () => {
    expect(situacaoPontoParaEntrar({ ...base, data: '2026-12-12' })).toBe('livre') // sábado
    expect(situacaoPontoParaEntrar({ ...base, feriados: ['2026-12-11'] })).toBe('livre')
  })

  it('a liberação de emergência vale só no dia em que foi dada', () => {
    const liberacao = { data: '2026-12-11', motivo: 'Leitor quebrado', porId: 'adm', porNome: 'Admin', em: '2026-12-11T11:00:00.000Z' }
    expect(situacaoPontoParaEntrar({ ...base, liberacao })).toBe('livre')
    expect(situacaoPontoParaEntrar({ ...base, data: '2026-12-14', liberacao })).toBe('bloquear') // segunda seguinte
  })
})
