import { describe, expect, it } from 'vitest'
import {
  acimaDoTeto,
  completarVt,
  custoAprovadoDia,
  custoDia,
  limparTrechos,
  situacaoVt,
  trajetoAjustado,
  validarConfigVt,
  validarLinha,
  validarTrechos,
  type LinhaTransporte,
} from './vale-transporte'

const linhas: LinhaTransporte[] = [
  { id: 'cara', nome: '0.110', tipo: 'onibus', tarifa: 5.5, ativa: true },
  { id: 'barata', nome: '0.112', tipo: 'onibus', tarifa: 4.5, ativa: true },
  { id: 'metro', nome: 'Metrô', tipo: 'metro', tarifa: 5.5, ativa: true },
  { id: 'velha', nome: 'Linha extinta', tipo: 'onibus', tarifa: 3, ativa: false },
]

describe('Vale-transporte', () => {
  it('custo por dia pela tarifa da lista (o funcionário não digita valor)', () => {
    expect(custoDia([{ linhaId: 'cara', vezesPorDia: 2 }, { linhaId: 'metro', vezesPorDia: 2 }], linhas)).toBe(22)
    expect(custoDia([], linhas)).toBe(0)
  })

  it('situação: declarado, aprovado e nova declaração depois da aprovação', () => {
    const vt = completarVt({ declarado: [{ linhaId: 'cara', vezesPorDia: 2 }], declaradoEm: '2026-12-01T10:00:00Z' })
    expect(situacaoVt(false, vt)).toBe('nao_usa')
    expect(situacaoVt(true, completarVt(null))).toBe('sem_trajeto')
    expect(situacaoVt(true, vt)).toBe('aguardando')
    // Sem aprovação, o contracheque não desconta.
    expect(custoAprovadoDia(true, vt, linhas)).toBeNull()

    // RH aprova trocando pela linha mais barata.
    const aprovado = { ...vt, aprovado: [{ linhaId: 'barata', vezesPorDia: 2 }], aprovadoEm: '2026-12-02T10:00:00Z' }
    expect(situacaoVt(true, aprovado)).toBe('aprovado')
    expect(custoAprovadoDia(true, aprovado, linhas)).toBe(9)
    expect(trajetoAjustado(vt.declarado, aprovado.aprovado)).toBe(true)

    // Nova declaração: aguarda, mas continua valendo o aprovado.
    const novo = { ...aprovado, declarado: [{ linhaId: 'metro', vezesPorDia: 2 }], declaradoEm: '2026-12-03T10:00:00Z' }
    expect(situacaoVt(true, novo)).toBe('aguardando')
    expect(custoAprovadoDia(true, novo, linhas)).toBe(9)
  })

  it('aprovado igual ao declarado (ordem não importa) não é ajuste', () => {
    const a = [{ linhaId: 'cara', vezesPorDia: 2 }, { linhaId: 'metro', vezesPorDia: 2 }]
    expect(trajetoAjustado(a, [...a].reverse())).toBe(false)
    expect(trajetoAjustado(a, [{ linhaId: 'cara', vezesPorDia: 1 }, { linhaId: 'metro', vezesPorDia: 2 }])).toBe(true)
  })

  it('validações', () => {
    expect(validarTrechos([], linhas)).toMatch(/pelo menos uma/)
    expect(validarTrechos([{ linhaId: 'velha', vezesPorDia: 2 }], linhas)).toMatch(/inativa/)
    // O RH pode manter uma linha inativa num trajeto antigo.
    expect(validarTrechos([{ linhaId: 'velha', vezesPorDia: 2 }], linhas, false)).toBe('')
    expect(validarTrechos([{ linhaId: 'cara', vezesPorDia: 1 }, { linhaId: 'cara', vezesPorDia: 1 }], linhas)).toMatch(/duas vezes/)
    expect(validarTrechos([{ linhaId: 'sumiu', vezesPorDia: 2 }], linhas)).toMatch(/não existe/)
    expect(validarLinha({ nome: '', tipo: 'onibus', tarifa: 5 })).toMatch(/nome/)
    expect(validarLinha({ nome: 'X', tipo: 'onibus', tarifa: 0 })).toMatch(/Tarifa/)
    expect(validarConfigVt({ tetoDia: null })).toBe('')
    expect(validarConfigVt({ tetoDia: -1 })).toMatch(/Teto/)
  })

  it('teto e limpeza do que vem da tela', () => {
    expect(acimaDoTeto(22, { tetoDia: 15 })).toBe(true)
    expect(acimaDoTeto(22, { tetoDia: null })).toBe(false)
    expect(limparTrechos([{ linhaId: 'cara', vezesPorDia: '3' }, { vezesPorDia: 2 }, null, { linhaId: 'metro', vezesPorDia: 99 }])).toEqual([
      { linhaId: 'cara', vezesPorDia: 3 },
      { linhaId: 'metro', vezesPorDia: 8 },
    ])
  })
})
