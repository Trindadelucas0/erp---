/** Saldo por endereço que não pode enganar a venda nem a separação (itens 62, 63, 64 e 107). */
import { describe, expect, it } from 'vitest'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { disponiveisDosProdutos, saldosDoProduto } from './estoque'
import { alocarSeparacao, controlaEndereco, saldoNoEndereco, talvezRepor } from './estoque-enderecos'
import { criarOrdensDoItem, tratarRequisicoes } from './logistica'
import { moverSaldo } from './estoque-enderecos'
import { pendenteDeGuarda } from './wms-operacoes'

const joao: Registro = { id: 'u1', nome: 'João Estoquista' }
const AVARIA = { id: 'e9', codigoCompleto: 'Z-01', status: 'ativo', tipoEndereco: 'avaria' }

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    requisicoes: [],
    devolucoesVenda: [],
    pedidosVenda: [],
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
    expect(() => chamar(b, ['g1', 'concluir'])).toThrow(/não há endereço do tipo Avaria/)
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)

    ;(b.enderecosWms as Registro[]).push(AVARIA as unknown as Registro)
    const volta = chamar(b, ['g1', 'concluir'])
    expect(volta.aviso).toMatch(/Z-01/)
    expect(volta.requisicao).toMatchObject({ status: 'em_execucao', destinoCodigo: 'Z-01', conferenciaOk: false })
    conferir(b, 'g1', 'destino', 'Z-01')
    expect(chamar(b, ['g1', 'concluir']).requisicao.status).toBe('concluida')
    expect(saldosDoProduto(b, 'pa').qtdDisponivel).toBe(8)
  })

  it('peça só na avaria não liga o controle por endereço do produto', () => {
    const b = banco({ enderecosWms: [AVARIA], saldosEndereco: [{ id: 's9', produtoId: 'pa', endereco: 'Z-01', quantidade: 1 }] })
    expect(controlaEndereco(b, 'pa')).toBe(false)
    expect(alocarSeparacao(b, produto(b), 3)).toEqual([{ endereco: 'A-01', quantidade: 3, semSaldo: false }])
  })
})

describe('endereço bloqueado ou inativo (item 107)', () => {
  it('não separa dele nem repõe a partir dele, e a ordem diz onde está o saldo', () => {
    const b = banco({
      enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }, { id: 'e2', codigoCompleto: 'B-01', status: 'bloqueado' }],
      saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-01', quantidade: 2 }, { id: 's2', produtoId: 'pa', endereco: 'B-01', quantidade: 8 }],
    })
    produto(b).enderecosEstoque = [{ endereco: 'A-01', tipo: 'picking', minimo: 5 }]
    expect(talvezRepor(b, 'pa', 'A-01')).toBeNull()
    const ordens = criarOrdensDoItem(b, { id: 'p1', numero: 7, prazoEntrega: 'no_ato' } as unknown as Registro, {}, produto(b), 5, null)
    expect(ordens.map((r) => [r.origemCodigo, r.quantidade])).toEqual([['A-01', 2], [null, 3]])
    expect(String(ordens[1].observacao)).toContain('8 em B-01')
  })
})
