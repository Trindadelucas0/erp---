import { describe, expect, it } from 'vitest'
import {
  precisaConferir,
  METAS_PADRAO,
  calcularIndicadores,
  compararEnderecos,
  formatarDuracao,
  leituraFoiDigitada,
  metaDaMissaoSeg,
  prioridadeEfetiva,
  tempoLiquidoSeg,
  validarMetas,
  type MissaoRegistro,
} from '@/lib/missoes-separacao'

describe('Missão de separação — regras', () => {
  it('ordem do caminho: endereço crescente com números, sem endereço por último', () => {
    const lista = ['A-01-10', null, 'A-01-02', 'B-01-01']
    expect([...lista].sort(compararEnderecos)).toEqual(['A-01-02', 'A-01-10', 'B-01-01', null])
  })

  it('meta = base + itens × tempo por item + unidades × tempo por unidade', () => {
    expect(metaDaMissaoSeg(METAS_PADRAO, 3, 10)).toBe(60 + 3 * 45 + 10 * 3)
  })

  it('valida as metas e recusa valores fora da faixa', () => {
    expect(validarMetas({ tempoPorItemSeg: 0 })).toEqual({ erro: expect.stringMatching(/Tempo por item/) })
    expect(validarMetas({ prazoAceiteSeg: 120 })).toEqual({ metas: { ...METAS_PADRAO, prazoAceiteSeg: 120 } })
  })

  it('tempo líquido desconta as pausas (inclusive a que está aberta)', () => {
    const base = { aceitaEm: '2026-12-03T10:00:00.000Z', concluidaEm: '2026-12-03T10:10:00.000Z' }
    const pausas = [{ inicio: '2026-12-03T10:02:00.000Z', fim: '2026-12-03T10:05:00.000Z', motivo: 'Banheiro', observacao: null }]
    expect(tempoLiquidoSeg({ ...base, pausas })).toBe(7 * 60)
    const aberta = [{ inicio: '2026-12-03T10:04:00.000Z', fim: null, motivo: 'Refeição', observacao: null }]
    expect(tempoLiquidoSeg({ aceitaEm: base.aceitaEm, pausas: aberta }, new Date('2026-12-03T10:06:00.000Z'))).toBe(4 * 60)
    expect(tempoLiquidoSeg({ aceitaEm: null })).toBeNull()
  })

  it('formata durações em texto', () => {
    expect(formatarDuracao(40)).toBe('40 s')
    expect(formatarDuracao(725)).toBe('12 min 05 s')
    expect(formatarDuracao(3900)).toBe('1 h 05 min')
    expect(formatarDuracao(null)).toBe('—')
  })

  it('indicadores: itens/h, no prazo, precisão, recusas e expiradas por pessoa', () => {
    const m = (extra: Partial<MissaoRegistro>): MissaoRegistro => ({
      id: 'x',
      numero: 1,
      status: 'concluida',
      pedidoVendaId: null,
      pedidoVendaNumero: null,
      clienteNome: null,
      modalidade: null,
      prioridade: 2,
      requisicaoIds: [],
      responsavelId: 'f1',
      responsavelNome: 'Ana',
      convocadaEm: '2026-12-03T13:00:00.000Z',
      prazoAceiteEm: null,
      aceitaEm: '2026-12-03T13:00:30.000Z',
      concluidaEm: '2026-12-03T13:30:30.000Z',
      pausas: [],
      recusas: [],
      erros: [],
      leiturasCertas: 0,
      createdAt: '',
      updatedAt: '',
      ...extra,
    })
    const lista = [
      m({ itens: 4, unidades: 10, tempoLiquidoSeg: 1800, noPrazo: true, leiturasCertas: 18, erros: [{ em: '', tipo: 'produto', valor: 'x', requisicaoId: 'r' }, { em: '', tipo: 'endereco', valor: 'y', requisicaoId: 'r' }] }),
      m({ itens: 2, unidades: 2, tempoLiquidoSeg: 1800, noPrazo: false, leiturasCertas: 4 }),
      m({ status: 'aguardando', responsavelId: null, recusas: [{ pessoaId: 'f1', pessoaNome: 'Ana', motivo: 'x', em: '2026-12-03T14:00:00.000Z', automatica: true }] }),
      m({ responsavelId: 'f2', itens: 9, tempoLiquidoSeg: 600 }),
    ]
    const r = calcularIndicadores(lista, { de: '2026-12-03', ate: '2026-12-03' }, 'f1')
    expect(r).toMatchObject({ missoes: 2, itens: 6, unidades: 12, itensPorHora: 6, noPrazoPct: 50, precisaoPct: 91.7, erros: 2, expiradas: 1, recusas: 0, tempoMedioAceiteSeg: 30 })
    expect(calcularIndicadores(lista, { de: '2026-12-04', ate: '2026-12-04' }, 'f1').missoes).toBe(0)
  })
})

describe('Missão de separação — valor separado por hora e custo do picking', () => {
  const m = (extra: Partial<MissaoRegistro>): MissaoRegistro => ({
    id: 'x',
    numero: 1,
    status: 'concluida',
    pedidoVendaId: null,
    pedidoVendaNumero: null,
    clienteNome: null,
    modalidade: null,
    prioridade: 2,
    requisicaoIds: [],
    responsavelId: 'f1',
    responsavelNome: 'Ana',
    convocadaEm: null,
    prazoAceiteEm: null,
    aceitaEm: '2026-12-03T13:00:00.000Z',
    concluidaEm: '2026-12-03T13:30:00.000Z',
    pausas: [],
    recusas: [],
    erros: [],
    leiturasCertas: 0,
    createdAt: '',
    updatedAt: '',
    ...extra,
  })
  const dia = { de: '2026-12-03', ate: '2026-12-03' }

  it('R$/hora = valor bruto ÷ tempo líquido das missões concluídas', () => {
    const lista = [m({ tempoLiquidoSeg: 1800, valorBruto: 300 }), m({ tempoLiquidoSeg: 1800, valorBruto: 200 }), m({ responsavelId: 'f2', tempoLiquidoSeg: 3600, valorBruto: 100 })]
    expect(calcularIndicadores(lista, dia, 'f1')).toMatchObject({ valorBruto: 500, valorPorHora: 500, missoesSemValor: 0, custoPicking: null, custoPickingPct: null })
    expect(calcularIndicadores(lista, dia)).toMatchObject({ valorBruto: 600, valorPorHora: 300 })
  })

  it('missão sem valor conhecido fica fora da conta, com o tempo dela', () => {
    const lista = [m({ tempoLiquidoSeg: 3600, valorBruto: 400 }), m({ tempoLiquidoSeg: 3600 })]
    expect(calcularIndicadores(lista, dia)).toMatchObject({ valorBruto: 400, valorPorHora: 400, missoesSemValor: 1 })
    // Sem tempo não há R$/hora.
    expect(calcularIndicadores([m({ tempoLiquidoSeg: 0, valorBruto: 400 })], dia).valorPorHora).toBeNull()
  })

  it('missões antigas usam o valor calculado na hora (valorDe)', () => {
    const lista = [m({ id: 'a', tempoLiquidoSeg: 1800 })]
    expect(calcularIndicadores(lista, dia, undefined, { valorDe: () => 90 })).toMatchObject({ valorBruto: 90, valorPorHora: 180 })
  })

  it('custo do picking = custo da hora × horas, e o % sobre o valor separado', () => {
    const lista = [m({ tempoLiquidoSeg: 7200, valorBruto: 1000 })]
    expect(calcularIndicadores(lista, dia, undefined, { custoHora: 15 })).toMatchObject({ custoPicking: 30, custoPickingPct: 3 })
    expect(calcularIndicadores(lista, dia, undefined, { custoHora: 0 })).toMatchObject({ custoPicking: null, custoPickingPct: null })
  })

  it('valida o custo da hora da separação', () => {
    expect(validarMetas({ custoHoraSeparacao: 12.345 })).toEqual({ metas: { ...METAS_PADRAO, custoHoraSeparacao: 12.35 } })
    expect(validarMetas({ custoHoraSeparacao: -1 })).toEqual({ erro: expect.stringMatching(/Custo da hora/) })
    expect(validarMetas({ custoHoraSeparacao: 5000 })).toEqual({ erro: expect.stringMatching(/Custo da hora/) })
  })
})

describe('Missão de separação — prioridade, leitura e metas novas', () => {
  it('prioridade sobe um nível a cada envelhecimentoMin na fila, sem passar de 1', () => {
    const agora = new Date('2026-12-03T13:40:00.000Z')
    expect(prioridadeEfetiva(3, '2026-12-03T13:30:00.000Z', 15, agora)).toBe(3)
    expect(prioridadeEfetiva(3, '2026-12-03T13:20:00.000Z', 15, agora)).toBe(2)
    expect(prioridadeEfetiva(3, '2026-12-03T12:00:00.000Z', 15, agora)).toBe(1)
    expect(prioridadeEfetiva(3, '2026-12-03T12:00:00.000Z', 0, agora)).toBe(3)
  })

  it('leitura com leitor é uma rajada de teclas; devagar ou colada é digitada', () => {
    expect(leituraFoiDigitada([8, 10, 9, 12, 7], false)).toBe(false)
    expect(leituraFoiDigitada([180, 220, 150], false)).toBe(true)
    expect(leituraFoiDigitada([8, 10, 9], true)).toBe(true)
    expect(leituraFoiDigitada([8], false)).toBe(true)
  })

  it('validarMetas normaliza áreas de expedição e o liga/desliga da conferência', () => {
    const r = validarMetas({ ...METAS_PADRAO, areasExpedicao: 'doca-1, Balcao ,,' as unknown as string[], conferencia: 'todos' })
    expect('metas' in r && r.metas.areasExpedicao).toEqual(['DOCA-1', 'BALCAO'])
    expect('metas' in r && r.metas.exigirConferencia).toBe(true)
    // Só `true` liga: texto qualquer não liga a conferência por engano.
    const t = validarMetas({ ...METAS_PADRAO, exigirConferencia: 'sim' as unknown as boolean })
    expect('metas' in t && t.metas.exigirConferencia).toBe(false)
    expect(validarMetas({ ...METAS_PADRAO, loteMaxPedidos: 9 })).toHaveProperty('erro')
  })
})

describe('quais pedidos são conferidos', () => {
  const entrega = { entrega: true, total: 100 }
  const balcao = { entrega: false, total: 900 }
  it('gravação antiga vale para todos ou nenhum', () => {
    expect(validarMetas({ exigirConferencia: true })).toMatchObject({ metas: { conferencia: 'todos', exigirConferencia: true } })
    expect(validarMetas({})).toMatchObject({ metas: { conferencia: 'desligada', exigirConferencia: false } })
  })
  it('segue o modo escolhido', () => {
    expect(precisaConferir({ ...METAS_PADRAO, conferencia: 'todos' }, [balcao])).toBe(true)
    expect(precisaConferir({ ...METAS_PADRAO, conferencia: 'entregas' }, [balcao])).toBe(false)
    expect(precisaConferir({ ...METAS_PADRAO, conferencia: 'entregas' }, [balcao, entrega])).toBe(true)
    expect(precisaConferir({ ...METAS_PADRAO, conferencia: 'acima_valor', conferenciaAcimaDe: 500 }, [entrega])).toBe(false)
    expect(precisaConferir({ ...METAS_PADRAO, conferencia: 'acima_valor', conferenciaAcimaDe: 500 }, [balcao])).toBe(true)
  })
  it('acima de um valor exige o valor', () => {
    expect(validarMetas({ conferencia: 'acima_valor' })).toHaveProperty('erro')
  })
})
