import { describe, expect, it } from 'vitest'
import {
  atalhosProximoContato,
  carteiraContraMeta,
  inicioDoPeriodo,
  itemDaFila,
  prazoEmPalavras,
  resumoDoMes,
  ultimoContato,
} from '@/lib/vendas/painel-orcamentos'

const HOJE = '2026-12-21' // segunda-feira
const aberto = (extra: Record<string, unknown> = {}) => ({ status: 'em_aberto', validade: '2026-12-30', crm: null, ...extra })
const comContato = (data: string, validade = '2026-12-30') => aberto({ validade, crm: { proximoContato: data } })

describe('fila "Para fazer hoje"', () => {
  it('vencido sem justificativa e contato atrasado ficam em Atrasados', () => {
    expect(itemDaFila(aberto({ validade: '2026-12-18' }), HOJE, null)).toMatchObject({ grupo: 'atrasados', acao: 'justificar', texto: 'Vencido há 3 dias, sem justificativa' })
    expect(itemDaFila(comContato('2026-12-19'), HOJE, null)).toMatchObject({ grupo: 'atrasados', acao: 'contato', texto: 'Contato atrasado há 2 dias' })
    expect(itemDaFila(comContato('2026-12-20'), HOJE, null)?.texto).toBe('Contato atrasado desde ontem')
  })

  it('contato de hoje, validade de hoje e Pix ou link enviado ficam em Hoje', () => {
    expect(itemDaFila(comContato(HOJE), HOJE, null)).toMatchObject({ grupo: 'hoje', acao: 'contato' })
    expect(itemDaFila(aberto({ validade: HOJE }), HOJE, null)).toMatchObject({ grupo: 'hoje', acao: 'fechar', texto: 'Vence hoje' })
    expect(itemDaFila(aberto(), HOJE, { tipo: 'pix', expiraEm: '' })).toMatchObject({ grupo: 'hoje', acao: 'acompanhar', texto: 'Pix enviado' })
  })

  it('o que está no caixa não entra na fila: não depende do vendedor', () => {
    expect(itemDaFila(comContato(HOJE), HOJE, { tipo: 'caixa', expiraEm: '' })).toBeNull()
  })

  it('até 3 dias à frente entra em Próximos dias, pelo que vier primeiro', () => {
    expect(itemDaFila(comContato('2026-12-22'), HOJE, null)).toMatchObject({ grupo: 'proximos', texto: 'Contato amanhã' })
    expect(itemDaFila(aberto({ validade: '2026-12-23' }), HOJE, null)).toMatchObject({ grupo: 'proximos', texto: 'Vence em 2 dias' })
    expect(itemDaFila(comContato('2026-12-24', '2026-12-23'), HOJE, null)?.motivo).toBe('vence_proximo')
    expect(itemDaFila(comContato('2026-12-25', '2026-12-30'), HOJE, null)).toBeNull()
  })

  it('fechado e perdido nunca entram', () => {
    expect(itemDaFila({ status: 'convertido', validade: '2026-12-01' }, HOJE, null)).toBeNull()
    expect(itemDaFila({ status: 'perdido', validade: HOJE }, HOJE, null)).toBeNull()
  })
})

describe('datas e períodos', () => {
  it('escreve o prazo em palavras', () => {
    expect(prazoEmPalavras(HOJE, HOJE)).toBe('vence hoje')
    expect(prazoEmPalavras('2026-12-22', HOJE)).toBe('vence amanhã')
    expect(prazoEmPalavras('2026-12-26', HOJE)).toBe('vence em 5 dias')
    expect(prazoEmPalavras('2026-12-20', HOJE)).toBe('venceu ontem')
    expect(prazoEmPalavras('2026-12-11', HOJE)).toBe('venceu há 10 dias')
  })

  it('atalhos do próximo contato: semana que vem é a próxima segunda', () => {
    expect(atalhosProximoContato(HOJE).map((a) => a.data)).toEqual(['2026-12-22', '2026-12-24', '2026-12-28'])
    // Numa quinta-feira, a próxima segunda.
    expect(atalhosProximoContato('2026-12-24')[2].data).toBe('2026-12-28')
  })

  it('início de cada período', () => {
    expect(inicioDoPeriodo('mes', HOJE)).toBe('2026-12-01')
    expect(inicioDoPeriodo('3meses', HOJE)).toBe('2026-10-01')
    expect(inicioDoPeriodo('3meses', '2026-01-15')).toBe('2025-11-01')
    expect(inicioDoPeriodo('ano', HOJE)).toBe('2026-01-01')
    expect(inicioDoPeriodo('tudo', HOJE)).toBe('')
  })
})

describe('resumo do mês e meta', () => {
  const perda = (motivo: string, em = `${HOJE}T10:00:00.000Z`) => ({ perda: { motivo, detalhe: 'x', em, por: 'v' } })

  it('conta fechados e perdidos do mês e aponta o principal motivo de perda', () => {
    const r = resumoDoMes(
      [
        { status: 'em_aberto', validade: '2026-12-30', data: '2026-12-10', total: 100 },
        { status: 'convertido', data: '2026-12-05', total: 300 },
        { status: 'convertido', data: '2026-11-05', total: 999 },
        { status: 'perdido', data: '2026-11-20', total: 50, crm: perda('concorrente') as never },
        { status: 'perdido', data: '2026-12-02', total: 70, crm: perda('concorrente') as never },
        { status: 'perdido', data: '2026-12-02', total: 80, crm: perda('preco') as never },
        { status: 'perdido', data: '2026-10-02', total: 10, crm: perda('preco', '2026-10-03T10:00:00.000Z') as never },
      ],
      HOJE
    )
    expect(r).toMatchObject({ negociacao: 1, valorNegociacao: 100, ganhos: 1, valorGanhos: 300, perdidos: 3, valorPerdidos: 200, conversao: 25 })
    expect(r.principalMotivo).toEqual({ motivo: 'concorrente', quantidade: 2 })
  })

  it('liga a carteira em negociação à meta', () => {
    expect(carteiraContraMeta(null, 0, 1000)).toBe('')
    expect(carteiraContraMeta(60000, 42300, 31800)).toBe('Fechando 56% disso, a meta é batida.')
    expect(carteiraContraMeta(60000, 42300, 1000)).toMatch(/Mesmo fechando tudo/)
    expect(carteiraContraMeta(60000, 61000, 1000)).toMatch(/Meta já batida/)
    expect(carteiraContraMeta(60000, 42300, 0)).toBe('')
  })

  it('último contato ignora registros que não são conversa', () => {
    const interacoes = [
      { em: '2026-12-10T10:00:00Z', por: 'v', texto: 'Orçamento criado.', tipo: 'etapa' as const },
      { em: '2026-12-12T10:00:00Z', por: 'v', texto: 'Pediu desconto.', tipo: 'contato' as const },
      { em: '2026-12-13T10:00:00Z', por: 'v', texto: 'Etapa: Em contato.', tipo: 'etapa' as const },
    ]
    expect(ultimoContato({ status: 'em_aberto', crm: { interacoes } })?.texto).toBe('Pediu desconto.')
    expect(ultimoContato({ status: 'em_aberto', crm: null })).toBeNull()
  })
})
