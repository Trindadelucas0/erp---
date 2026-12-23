import { describe, expect, it } from 'vitest'
import {
  PARAMETROS_LOGISTICA_PADRAO,
  entregasLiberadasAte,
  normalizarParametrosLogistica,
  validarParametrosLogistica,
} from '@/lib/parametros-logistica'

describe('parâmetros da logística', () => {
  it('sem nada gravado, vale o padrão', () => {
    expect(normalizarParametrosLogistica(undefined)).toEqual(PARAMETROS_LOGISTICA_PADRAO)
  })

  it('valor estragado volta ao padrão sem derrubar os outros', () => {
    const p = normalizarParametrosLogistica({ horaEntrega: '99:00', avisarSupervisorMin: 10, campoVelho: 1 })
    expect(p).toEqual({ ...PARAMETROS_LOGISTICA_PADRAO, avisarSupervisorMin: 10 })
  })

  it('muda só o campo enviado e recusa o que está fora do limite', () => {
    const base = { ...PARAMETROS_LOGISTICA_PADRAO, prazoAceitarSeg: 90 }
    expect(validarParametrosLogistica({ inicioRetirada: 'pagamento' }, base)).toEqual({ parametros: { ...base, inicioRetirada: 'pagamento' } })
    expect(validarParametrosLogistica({ prazoAceitarSeg: 5 })).toHaveProperty('erro')
    expect(validarParametrosLogistica({ esperaTarefaLivreMin: '' })).toHaveProperty('erro')
    expect(validarParametrosLogistica({ inicioEntrega: 'amanha' })).toHaveProperty('erro')
    expect(validarParametrosLogistica({ conferirCarregamento: 'sim' })).toHaveProperty('erro')
  })

  it('a entrega do dia só entra na separação a partir do horário', () => {
    const p = PARAMETROS_LOGISTICA_PADRAO
    expect(entregasLiberadasAte(p, new Date(2026, 11, 22, 5, 59))).toBe('2026-12-21')
    expect(entregasLiberadasAte(p, new Date(2026, 11, 22, 6, 0))).toBe('2026-12-22')
  })

  it('com um dia de antecedência, libera a de amanhã, também na virada do ano', () => {
    const p = { ...PARAMETROS_LOGISTICA_PADRAO, inicioEntrega: 'dia_antes' as const, horaEntrega: '14:00' }
    expect(entregasLiberadasAte(p, new Date(2026, 11, 31, 13, 59))).toBe('2026-12-31')
    expect(entregasLiberadasAte(p, new Date(2026, 11, 31, 14, 0))).toBe('2027-01-01')
  })
})
