import { beforeEach, describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import { ErroLogistica, tratarRequisicoes } from '@/lib/servidor/logistica'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao, type MissaoTela } from '@/lib/servidor/missoes-separacao'

const T0 = new Date('2026-12-03T13:00:00.000Z')
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const ana: Registro = { id: 'f1', nome: 'Ana Separadora' }
const acesso = { supervisor: false, verEquipe: false }

function bancoBase(): Banco {
  const req = (id: string, numero: number, produtoId: string, endereco: string, quantidade: number) => ({
    id,
    numero,
    tipoOperacao: 'separacao',
    status: 'disponivel',
    prioridade: 2,
    pedidoVendaId: 'p1',
    pedidoVendaNumero: 7,
    clienteNome: 'Mercado Bom',
    modalidade: 'no_ato',
    origemCodigo: endereco,
    produtoId,
    produtoNome: produtoId === 'pa' ? 'Tinta' : 'Rolo',
    quantidade,
    qtdExecutada: 0,
    responsavelId: null,
    eventos: [],
    createdAt: T0.toISOString(),
  })
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [
      { id: 'f1', nome: 'Ana Separadora', cargoId: 'c1', acesso: { habilitado: true } },
      { id: 'f2', nome: 'Beto Separador', cargoId: 'c1', acesso: { habilitado: true } },
    ],
    produtos: [
      { id: 'pa', sku: 'TIN-1', codigoBarras: '789001', nomeVenda: 'Tinta' },
      { id: 'pb', sku: 'ROL-1', codigoBarras: '789002', nomeVenda: 'Rolo' },
    ],
    pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao' }],
    requisicoes: [req('r1', 1, 'pa', 'B-01-10', 2), req('r2', 2, 'pb', 'A-01-02', 1)],
    registrosPonto: [],
  } as unknown as Banco
}

const missoesDe = (b: Banco) => b.missoesSeparacao as unknown as MissaoRegistro[]
const acao = (b: Banco, id: string, nome: string, corpo: Record<string, unknown>, agora: Date, usuario = ana) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', id, nome], new URLSearchParams(), corpo, usuario, acesso, agora)
const tela = (r: { corpo: unknown }) => (r.corpo as { missao: MissaoTela }).missao

describe('Missões de separação (convocação ativa)', () => {
  beforeEach(() => {
    tirarPresenca('f1')
    tirarPresenca('f2')
  })

  it('agrupa o pedido numa missão e só convoca quem está disponível no coletor', () => {
    const b = bancoBase()
    expect(convocarEquipe(b, T0).missoes).toBe(0)
    expect(missoesDe(b)).toHaveLength(1)
    expect(missoesDe(b)[0]).toMatchObject({ status: 'aguardando', requisicaoIds: ['r1', 'r2'], pedidoVendaNumero: 7 })

    marcarPresenca('f1', T0.getTime())
    expect(convocarEquipe(b, T0).missoes).toBe(1)
    const m = missoesDe(b)[0]
    expect(m).toMatchObject({ status: 'convocada', responsavelId: 'f1', prazoAceiteEm: mais(90).toISOString() })
    expect((b.requisicoes as Registro[]).every((r) => r.status === 'atribuida' && r.responsavelId === 'f1')).toBe(true)
  })

  it('sem aceite no prazo a missão volta e vai para outra pessoa; quem deixou expirar fica 5 min sem ela', () => {
    const b = bancoBase()
    marcarPresenca('f1', T0.getTime())
    convocarEquipe(b, T0)
    marcarPresenca('f1', mais(91).getTime())
    convocarEquipe(b, mais(91))
    const m = missoesDe(b)[0]
    expect(m.status).toBe('aguardando')
    expect(m.recusas[0]).toMatchObject({ pessoaId: 'f1', automatica: true })

    marcarPresenca('f2', mais(92).getTime())
    marcarPresenca('f1', mais(92).getTime())
    convocarEquipe(b, mais(92))
    expect(m).toMatchObject({ status: 'convocada', responsavelId: 'f2' })
  })

  it('recusa exige motivo e devolve à fila', () => {
    const b = bancoBase()
    marcarPresenca('f1', T0.getTime())
    convocarEquipe(b, T0)
    const id = missoesDe(b)[0].id
    expect(() => acao(b, id, 'recusar', {}, mais(5))).toThrow(/motivo/)
    acao(b, id, 'recusar', { motivo: 'Em outra tarefa' }, mais(5))
    expect(missoesDe(b)[0]).toMatchObject({ status: 'aguardando', responsavelId: null })
    expect(missoesDe(b)[0].recusas[0]).toMatchObject({ motivo: 'Em outra tarefa', automatica: false })
  })

  it('execução: ordem do caminho, erros gravados, pausa descontada e conclusão do pedido', () => {
    const b = bancoBase()
    marcarPresenca('f1', T0.getTime())
    convocarEquipe(b, T0)
    const id = missoesDe(b)[0].id

    const aceita = tela(acao(b, id, 'aceitar', {}, mais(10)))
    expect(aceita.status).toBe('em_execucao')
    // A-01-02 vem antes de B-01-10 no caminho.
    expect(aceita.itens.map((i) => i.endereco)).toEqual(['A-01-02', 'B-01-10'])
    expect(aceita.itemAtualId).toBe('r2')
    expect(aceita.metaSeg).toBe(60 + 2 * 45 + 3 * 3)

    // Endereço errado: responde 409, mas o erro fica gravado (não desfaz).
    const errado = acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(20))
    expect(errado.status).toBe(409)
    expect(missoesDe(b)[0].erros).toHaveLength(1)

    acao(b, id, 'bipar', { valor: 'A0102' }, mais(25))
    expect(acao(b, id, 'bipar', { valor: '789001' }, mais(30)).status).toBe(409) // produto de outro item
    acao(b, id, 'bipar', { valor: '789002' }, mais(35))

    // Pausa de 60 s não conta no tempo.
    expect(() => acao(b, id, 'pausar', {}, mais(40))).toThrow(/motivo/)
    acao(b, id, 'pausar', { motivo: 'Banheiro' }, mais(40))
    expect(() => acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(50))).toThrow(/pausada/)
    acao(b, id, 'retomar', {}, mais(100))

    expect(() => acao(b, id, 'concluir', { volumes: 1 }, mais(105))).toThrow(/Faltam 1 item/)
    acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(110))
    acao(b, id, 'bipar', { valor: '789001' }, mais(115))
    acao(b, id, 'bipar', { valor: 'TIN-1' }, mais(120))

    expect(() => acao(b, id, 'concluir', {}, mais(125))).toThrow(/volumes/)
    const fim = acao(b, id, 'concluir', { volumes: 2 }, mais(130))
    const resumo = (fim.corpo as { concluida: MissaoTela }).concluida
    const m = missoesDe(b)[0]
    expect(m).toMatchObject({ status: 'concluida', itens: 2, unidades: 3, leiturasCertas: 5, noPrazo: true })
    // Aceite em +10, fim em +130, menos 60 s de pausa.
    expect(m.tempoLiquidoSeg).toBe(60)
    expect(resumo.tempoLiquidoSeg).toBe(60)
    expect((b.requisicoes as Registro[]).every((r) => r.status === 'concluida')).toBe(true)
    expect((b.pedidosVenda as Registro[])[0].status).toBe('separado')
    expect((b.pedidosVenda as Registro[])[0].separacao).toMatchObject({ missaoNumero: m.numero, volumes: 2 })

    const minha = tratarMissoesSeparacao(b, 'GET', ['missoes-separacao', 'minha'], new URLSearchParams('disponivel=1'), {}, ana, acesso, mais(140))
    const dia = (minha.corpo as { meuDia: { missoes: number; precisaoPct: number; erros: number; errosEndereco: number } }).meuDia
    expect(dia.missoes).toBe(1)
    // Precisão só das leituras de produto: 3 certas e 1 errada; o endereço errado conta à parte.
    expect(dia.precisaoPct).toBe(75)
    expect(dia.erros).toBe(1)
    expect(dia.errosEndereco).toBe(1)
  })

  it('ordem de missão não é executada avulsa pela tela antiga', () => {
    const b = bancoBase()
    convocarEquipe(b, T0)
    expect(() => tratarRequisicoes(b, 'POST', ['requisicoes', 'r1', 'iniciar'], new URLSearchParams(), {}, ana)).toThrow(ErroLogistica)
    expect(() => tratarRequisicoes(b, 'POST', ['requisicoes', 'r1', 'iniciar'], new URLSearchParams(), {}, ana)).toThrow(/Minha missão/)
  })

  it('metas: só o supervisor muda', () => {
    const b = bancoBase()
    const put = (sup: boolean) =>
      tratarMissoesSeparacao(b, 'PUT', ['missoes-separacao', 'metas'], new URLSearchParams(), { tempoPorItemSeg: 30 }, ana, { supervisor: sup, verEquipe: sup })
    expect(() => put(false)).toThrow(/supervisor/)
    expect(put(true).corpo).toMatchObject({ metas: { tempoPorItemSeg: 30 } })
  })
})
