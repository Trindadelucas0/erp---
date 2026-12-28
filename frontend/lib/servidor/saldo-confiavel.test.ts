/** Saldo por endereço que não pode enganar a venda nem a separação (itens 62, 63, 64 e 107). */
import { describe, expect, it } from 'vitest'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { disponiveisDosProdutos, faltaDeEstoque, saldosDoProduto } from './estoque'
import { alocarSeparacao, controlaEndereco, saldoNoEndereco, talvezRepor } from './estoque-enderecos'
import { criarOrdensDoItem, tratarRequisicoes } from './logistica'
import { moverSaldo } from './estoque-enderecos'
import { pendenteDeGuarda } from './wms-operacoes'

const joao: Registro = { id: 'u1', nome: 'João Estoquista' }
/** A avaria é a área pronta do local A (em Endereços). */
const AVARIA = { id: 'e9', localId: 'local-a', area: 'avaria', codigo: 'AVA', codigoCompleto: 'A-AVA', status: 'ativo' }

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    requisicoes: [],
    devolucoesVenda: [],
    pedidosVenda: [],
    estruturaWms: [{ id: 'local-a', nivel: 'departamento', codigo: 'A', nome: 'A', parentId: null, sequencia: 1, status: 'ativo' }],
    enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }],
    produtos: [{ id: 'pa', sku: 'TIN-1', codigoBarras: '7890001', nomeVenda: 'Tinta', estoque: 10, enderecosEstoque: [{ endereco: 'A-01' }] }],
    saldosEndereco: [],
    ...extra,
  } as unknown as Banco
}
const chamar = (b: Banco, caminho: string[], corpo: Record<string, unknown> = {}) =>
  tratarRequisicoes(b, 'POST', ['requisicoes', ...caminho], new URLSearchParams(), corpo, joao).corpo as { requisicao: RequisicaoWms; aviso?: string }
const conferir = (b: Banco, id: string, etapa: string, valor: string) => chamar(b, [id, 'conferir'], { etapa, valor })
const produto = (b: Banco) => (b.produtos as Registro[])[0]

describe('inventário com movimento no meio (item 62)', () => {
  it('separação entre contar e concluir não vira perda nem volta ao endereço', () => {
    const b = banco({
      saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-01', quantidade: 10 }],
      requisicoes: [{ id: 'q1', numero: 1, tipoOperacao: 'inventario', status: 'disponivel', produtoId: 'pa', origemCodigo: 'A-01', quantidade: null, qtdExecutada: 0, eventos: [] }],
    })
    chamar(b, ['q1', 'iniciar'])
    conferir(b, 'q1', 'origem', 'A-01')
    conferir(b, 'q1', 'produto', '7890001')
    conferir(b, 'q1', 'quantidade', '9')
    moverSaldo(b, 'pa', 'A-01', -4, 'Separação', joao)
    chamar(b, ['q1', 'concluir'])
    expect(saldoNoEndereco(b, 'pa', 'A-01')).toBe(5)
    expect((b.ajustesInventario as Registro[]).map((a) => a.diferenca)).toEqual([-1])
  })
})

describe('pendente de guarda (item 63)', () => {
  it('a volta de separação cancelada já é uma guarda: não gera outra', () => {
    const b = banco({
      saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-01', quantidade: 7 }],
      requisicoes: [
        { id: 'r1', tipoOperacao: 'separacao', status: 'cancelada', produtoId: 'pa', baixaEndereco: 3, origemCodigo: 'A-01' },
        { id: 'g1', tipoOperacao: 'armazenagem', status: 'disponivel', produtoId: 'pa', quantidade: 3, voltaDeSeparacaoId: 'r1' },
      ],
    })
    expect(pendenteDeGuarda(b, produto(b))).toBe(0)
  })
})

describe('devolvido com problema (item 64)', () => {
  const guarda = (extra: Record<string, unknown> = {}) => ({
    id: 'g1', numero: 1, tipoOperacao: 'armazenagem', status: 'disponivel', produtoId: 'pa', quantidade: 2, qtdExecutada: 0,
    destinoCodigo: null, devolucaoId: 'd1', devolucaoItemId: 'i1', eventos: [], ...extra,
  })
  const devolucao = (condicao: string) => ({ id: 'd1', numero: '1', status: 'recebida', itens: [], conferencia: { i1: { conferida: 2, qualidade: { condicao } } } })
  const foto = 'data:image/jpeg;base64,AAAA'

  it('não conta como disponível enquanto espera a guarda; perfeita conta', () => {
    const b = banco({ requisicoes: [guarda()], devolucoesVenda: [devolucao('avariada')] })
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
    expect(disponiveisDosProdutos(b, ['pa']).get('pa')).toBe(8)
    const boa = banco({ requisicoes: [guarda()], devolucoesVenda: [devolucao('perfeita')] })
    expect(saldosDoProduto(boa, 'pa').qtdDisponivel).toBe(10)
  })

  it('sem área de avaria não conclui; cadastrada depois, a ordem ganha o destino e o endereço é pedido', () => {
    // A baixa disse perfeita (destino de venda); quem guarda achou avaria.
    const b = banco({ requisicoes: [guarda({ destinoCodigo: 'A-01' })], devolucoesVenda: [devolucao('perfeita')] })
    chamar(b, ['g1', 'iniciar'])
    conferir(b, 'g1', 'produto', '7890001')
    conferir(b, 'g1', 'quantidade', '2')
    conferir(b, 'g1', 'destino', 'A-01')
    const r = chamar(b, ['g1', 'qualidade'], { condicao: 'avariada', observacao: 'lata amassada', foto }).requisicao
    expect([r.destinoCodigo, r.destinoSugerido]).toEqual([null, 'avaria_sem_area'])
    expect(() => chamar(b, ['g1', 'concluir'])).toThrow(/não há área de avaria em uso/)
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)

    ;(b.enderecosWms as Registro[]).push(AVARIA as unknown as Registro)
    const volta = chamar(b, ['g1', 'concluir'])
    expect(volta.aviso).toMatch(/A-AVA/)
    expect(volta.requisicao).toMatchObject({ status: 'em_execucao', destinoCodigo: 'A-AVA', conferenciaOk: false })
    conferir(b, 'g1', 'destino', 'A-AVA')
    expect(chamar(b, ['g1', 'concluir']).requisicao.status).toBe('concluida')
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
  })

  it('guarda cancelada: continua fora da venda; reaberta e guardada na avaria, conta uma vez só', () => {
    const b = banco({ enderecosWms: [AVARIA], requisicoes: [guarda()], devolucoesVenda: [devolucao('avariada')] })
    const cancelada = chamar(b, ['g1', 'cancelar'], { motivo: 'erro' }).requisicao
    expect(cancelada).toMatchObject({ status: 'cancelada', defeitoSemGuarda: true })
    expect((b.devolucoesVenda as Registro[])[0].status).toBe('concluida')
    expect([saldosDoProduto(b, 'pa').qtdDisponivel, disponiveisDosProdutos(b, ['pa']).get('pa')]).toEqual([8, 8])

    expect(chamar(b, ['g1', 'reabrir']).requisicao).toMatchObject({ status: 'disponivel', defeitoSemGuarda: false, responsavelId: null })
    expect((b.devolucoesVenda as Registro[])[0].status).toBe('recebida')
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
    chamar(b, ['g1', 'iniciar'])
    conferir(b, 'g1', 'produto', '7890001')
    conferir(b, 'g1', 'quantidade', '2')
    chamar(b, ['g1', 'qualidade'], { condicao: 'avariada', observacao: 'lata amassada', foto })
    conferir(b, 'g1', 'destino', 'A-AVA')
    chamar(b, ['g1', 'concluir'])
    expect(saldoNoEndereco(b, 'pa', 'A-AVA')).toBe(2)
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
    expect((b.devolucoesVenda as Registro[])[0].status).toBe('concluida')
  })

  it('defeito achado por quem guardava vale depois de cancelar e de reabrir; perfeita na nova conferência libera', () => {
    const b = banco({ requisicoes: [guarda({ destinoCodigo: 'A-01', status: 'em_execucao', responsavelId: 'u1', qualidade: { condicao: 'avariada' } })], devolucoesVenda: [devolucao('perfeita')] })
    chamar(b, ['g1', 'cancelar'], { motivo: 'erro' })
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
    chamar(b, ['g1', 'reabrir'])
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
    chamar(b, ['g1', 'iniciar'])
    chamar(b, ['g1', 'qualidade'], { condicao: 'perfeita', observacao: 'só a caixa', foto })
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(10)
  })

  it('cancelada com a mercadoria perfeita volta à venda e não se reabre; a com defeito não vira guarda comum', () => {
    const boa = banco({ requisicoes: [guarda({ status: 'cancelada' })], devolucoesVenda: [devolucao('perfeita')] })
    expect(saldosDoProduto(boa, 'pa').qtdDisponivel).toBe(10)
    expect(() => chamar(boa, ['g1', 'reabrir'])).toThrow(/Só reabre/)
    const ruim = banco({ requisicoes: [guarda({ status: 'cancelada' })], devolucoesVenda: [devolucao('avariada')] })
    expect(pendenteDeGuarda(ruim, produto(ruim))).toBe(8)
  })

  it('peça só na avaria não liga o controle por endereço do produto', () => {
    const b = banco({ enderecosWms: [AVARIA], saldosEndereco: [{ id: 's9', produtoId: 'pa', endereco: 'A-AVA', quantidade: 1 }] })
    expect(controlaEndereco(b, 'pa')).toBe(false)
    expect(alocarSeparacao(b, produto(b), 3)).toEqual([{ endereco: 'A-01', quantidade: 3, semSaldo: false }])
  })
})

describe('endereço bloqueado (item 107)', () => {
  it('não separa dele nem repõe a partir dele, e a ordem diz onde está o saldo', () => {
    const b = banco({
      enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }, { id: 'e2', codigoCompleto: 'B-01', status: 'bloqueado' }],
      saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-01', quantidade: 2 }, { id: 's2', produtoId: 'pa', endereco: 'B-01', quantidade: 8 }],
    })
    produto(b).enderecosEstoque = [{ endereco: 'A-01', minimo: 5 }]
    expect(talvezRepor(b, 'pa', 'A-01')).toBeNull()
    const ordens = criarOrdensDoItem(b, { id: 'p1', numero: 7, prazoEntrega: 'no_ato' } as unknown as Registro, {}, produto(b), 5, null)
    expect(ordens.map((r) => [r.origemCodigo, r.quantidade])).toEqual([['A-01', 2], [null, 3]])
    expect(String(ordens[1].observacao)).toContain('8 em B-01')
  })

  it('o que está em endereço bloqueado sai do disponível em todas as contas, uma vez só', () => {
    const b = banco({
      enderecosWms: [
        { id: 'e1', codigoCompleto: 'A-01', status: 'ativo' },
        { id: 'e2', codigoCompleto: 'B-01', status: 'bloqueado' },
        { id: 'e3', codigoCompleto: 'C-01', status: 'bloqueado' },
        { ...AVARIA, id: 'e4', status: 'bloqueado' },
      ],
      saldosEndereco: [['A-01', 2], ['b-01', 3], ['C-01', 1], ['A-AVA', 1]].map(([endereco, quantidade], i) => ({ id: `s${i}`, produtoId: 'pa', endereco, quantidade })),
    })
    expect(saldosDoProduto(b, 'pa')).toMatchObject({ qtdFisica: 10, qtdBloqueada: 5, qtdDisponivel: 5 })
    expect(disponiveisDosProdutos(b, ['pa']).get('pa')).toBe(5)
    expect(faltaDeEstoque(b, [{ produtoId: 'pa', quantidade: 5 }], { disponivel: true })).toEqual([])
    expect(faltaDeEstoque(b, [{ produtoId: 'pa', quantidade: 6 }], { disponivel: true })).toHaveLength(1)
    // Reativado o endereço, volta a contar.
    ;(b.enderecosWms as Registro[])[1].status = 'ativo'
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
  })
})
