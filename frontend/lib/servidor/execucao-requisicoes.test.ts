/** Execução das requisições do depósito (guardar, repor, mover, contar) pela mesma rota da tela. */
import { describe, expect, it } from 'vitest'
import { etapaJaConferida, type EtapaConferencia, type RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { saldoNoEndereco } from './estoque-enderecos'
import { tratarRequisicoes } from './logistica'

const joao: Registro = { id: 'u1', nome: 'João Estoquista' }

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    requisicoes: [],
    devolucoesVenda: [],
    pedidosVenda: [],
    enderecosWms: [],
    produtos: [{ id: 'pa', sku: 'TIN-1', codigoBarras: '7890001', nomeVenda: 'Tinta', estoque: 60 }],
    saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'P-01', quantidade: 50 }],
    ...extra,
  } as unknown as Banco
}
const chamar = (b: Banco, metodo: string, caminho: string[], corpo: Record<string, unknown> = {}) =>
  (tratarRequisicoes(b, metodo, ['requisicoes', ...caminho], new URLSearchParams(), corpo, joao).corpo as { requisicao: RequisicaoWms }).requisicao
const criar = (b: Banco, corpo: Record<string, unknown>) =>
  chamar(b, 'POST', [], { tipoOperacao: 'reposicao', produtoId: 'pa', origemCodigo: 'P-01', destinoCodigo: 'A-01', quantidade: 10, ...corpo })

/** Executa como a tela: sempre o primeiro passo que ela considera em aberto. */
function executar(b: Banco, id: string, valores: Partial<Record<EtapaConferencia, string>>): RequisicaoWms {
  let r = chamar(b, 'POST', [id, 'iniciar'])
  for (;;) {
    const proximo = r.passosExigidos.find((p) => !etapaJaConferida(r, p))
    if (!proximo) return r
    r = chamar(b, 'POST', [id, 'conferir'], { etapa: proximo, valor: valores[proximo] ?? '' })
  }
}
const passos = { origem: 'P-01', produto: '7890001', quantidade: '10', destino: 'A-01' }

describe('execução pela tela (itens 16 e 61)', () => {
  it('reposição: a tela pede a quantidade, libera o concluir e o saldo anda', () => {
    const b = banco()
    const id = criar(b, {}).id
    const pronta = executar(b, id, passos)
    expect(pronta).toMatchObject({ conferenciaOk: true, qtdExecutada: 10 })
    expect(chamar(b, 'POST', [id, 'concluir']).status).toBe('concluida')
    expect([saldoNoEndereco(b, 'pa', 'P-01'), saldoNoEndereco(b, 'pa', 'A-01')]).toEqual([40, 10])
  })

  it('inventário: contagem zero também é contagem', () => {
    const b = banco()
    const id = criar(b, { tipoOperacao: 'inventario', destinoCodigo: null, quantidade: null }).id
    expect(executar(b, id, { ...passos, quantidade: '0' }).conferenciaOk).toBe(true)
    chamar(b, 'POST', [id, 'concluir'])
    expect(saldoNoEndereco(b, 'pa', 'P-01')).toBe(0)
  })

  it('recusa quantidade maior que a da ordem, maior que o saldo da origem, zero e código de barras', () => {
    const b = banco()
    const id = criar(b, {}).id
    expect(() => executar(b, id, { ...passos, quantidade: '500' })).toThrow(/QUANTIDADE A MAIS/)
    const informar = (valor: string) => chamar(b, 'POST', [id, 'conferir'], { etapa: 'quantidade', valor })
    expect(() => informar('0')).toThrow(/maior que zero/)
    expect(() => informar('7891234567895')).toThrow(/código de barras/)
    ;(b.saldosEndereco as Registro[])[0].quantidade = 6
    expect(() => informar('10')).toThrow(/tem só 6/)
    expect(informar('6').qtdExecutada).toBe(6)
  })

  it('guardar menos que o pedido: move o que foi guardado e o restante fica em outra ordem', () => {
    const b = banco({ saldosEndereco: [] })
    const id = criar(b, { tipoOperacao: 'armazenagem', origemCodigo: null, destinoCodigo: 'A-01' }).id
    const r = (b.requisicoes as Registro[])[0]
    r.origemCodigo = null
    r.devolucaoItemId = 'i1'
    executar(b, id, { ...passos, quantidade: '4' })
    chamar(b, 'POST', [id, 'concluir'])
    expect(saldoNoEndereco(b, 'pa', 'A-01')).toBe(4)
    const resto = (b.requisicoes as Registro[])[1]
    expect(resto).toMatchObject({ tipoOperacao: 'armazenagem', status: 'disponivel', quantidade: 6, qtdExecutada: 0, destinoCodigo: 'A-01', devolucaoItemId: 'i1', responsavelId: null })
    expect(resto).not.toHaveProperty('conferidoQuantidadeEm')
  })

  it('criar guardar, repor ou mover exige produto e quantidade; a contagem não', () => {
    const b = banco()
    expect(() => criar(b, { tipoOperacao: 'movimentacao', quantidade: null })).toThrow(/quantidade/)
    expect(() => criar(b, { quantidade: 0 })).toThrow(/maior que zero/)
    expect(() => criar(b, { produtoId: null })).toThrow(/produto/)
    expect(criar(b, { tipoOperacao: 'limpeza', produtoId: null, quantidade: null }).status).toBe('disponivel')
  })

  it('movimentação antiga sem quantidade passa a pedir a quantidade em vez de concluir sem mover', () => {
    const b = banco()
    const id = criar(b, { tipoOperacao: 'movimentacao' }).id
    ;(b.requisicoes as Registro[])[0].quantidade = null
    expect(executar(b, id, passos).passosExigidos).toContain('quantidade')
    chamar(b, 'POST', [id, 'concluir'])
    expect(saldoNoEndereco(b, 'pa', 'A-01')).toBe(10)
  })
})

describe('mover ou repor sem destino', () => {
  const total = (b: Banco) => (b.saldosEndereco as Registro[]).reduce((s, x) => s + Number(x.quantidade), 0)
  const semDestino = (tipoOperacao: string, extra: Record<string, unknown> = {}): Registro => ({
    id: 'q1', numero: 9, tipoOperacao, status: 'disponivel', prioridade: 3, produtoId: 'pa', quantidade: 10, origemCodigo: 'P-01', destinoCodigo: null, responsavelId: null, eventos: [], ...extra,
  })

  it('não deixa criar, nem com destino que não existe', () => {
    const b = banco()
    for (const tipoOperacao of ['movimentacao', 'reposicao']) {
      expect(() => criar(b, { tipoOperacao, destinoCodigo: null })).toThrow(/endereço de destino/)
      expect(() => criar(b, { tipoOperacao, destinoCodigo: undefined, destinoEnderecoId: 'nao-existe' })).toThrow(/endereço de destino/)
    }
    expect(b.requisicoes).toEqual([])
  })

  it('ordem antiga sem destino: não inicia; com o destino na ficha, anda e o saldo total não muda', () => {
    const b = banco({ requisicoes: [semDestino('movimentacao')], enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }] })
    expect(chamar(b, 'GET', ['q1'])).toMatchObject({ faltaDestino: expect.stringContaining('endereço de destino') })
    expect(() => chamar(b, 'POST', ['q1', 'iniciar'])).toThrow(/requisição nº 9/)
    expect(chamar(b, 'PATCH', ['q1'], { destinoEnderecoId: 'e1' }).destinoCodigo).toBe('A-01')
    executar(b, 'q1', passos)
    chamar(b, 'POST', ['q1', 'concluir'])
    expect([saldoNoEndereco(b, 'pa', 'P-01'), saldoNoEndereco(b, 'pa', 'A-01'), total(b)]).toEqual([40, 10, 50])
  })

  it('já em execução sem destino: não conclui nem mexe no saldo, e aceita o destino que faltava', () => {
    for (const tipo of ['reposicao', 'armazenagem']) {
      const feito = { status: 'em_execucao', responsavelId: 'u1', qtdExecutada: 10, conferidoOrigemEm: 'x', conferidoProdutoEm: 'x', conferidoQuantidadeEm: 'x' }
      const b = banco({ requisicoes: [semDestino(tipo, feito)], enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }] })
      expect(() => chamar(b, 'POST', ['q1', 'concluir'])).toThrow(/endereço de destino/)
      expect(saldoNoEndereco(b, 'pa', 'P-01')).toBe(50)
      chamar(b, 'PATCH', ['q1'], { destinoEnderecoId: 'e1' })
      chamar(b, 'POST', ['q1', 'conferir'], { etapa: 'destino', valor: 'A-01' })
      chamar(b, 'POST', ['q1', 'concluir'])
      expect([saldoNoEndereco(b, 'pa', 'P-01'), saldoNoEndereco(b, 'pa', 'A-01')]).toEqual([40, 10])
    }
  })

  it('ordem sem destino não é entregue a uma pessoa, que ficaria presa a ela', () => {
    const b = banco({ funcionarios: [{ id: 'u1', nome: 'João' }], requisicoes: [semDestino('movimentacao')], enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }] })
    expect(() => chamar(b, 'POST', ['q1', 'atribuir'], { usuarioId: 'u1' })).toThrow(/endereço de destino/)
    expect(chamar(b, 'PATCH', ['q1'], { responsavelId: 'u1', destinoEnderecoId: 'e1' })).toMatchObject({ responsavelId: 'u1', destinoCodigo: 'A-01' })
  })
})
