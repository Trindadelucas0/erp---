import { describe, expect, it } from 'vitest'
import { montarCopiaOrcamento, orcamentoCombinaBusca } from './copiar-orcamento'

describe('Copiar orçamento de outro vendedor', () => {
  const origem = {
    id: 'o1',
    numero: '9',
    data: '2026-11-20',
    validade: '2026-11-30',
    status: 'expirado',
    vendedorId: 'ana',
    criadoPor: 'ana',
    clienteNome: 'Mercado Bom Preço Ltda',
    cnpj: '12.345.678/0001-95',
    condicaoPagamento: 'boleto',
    prazoEntrega: 'entregar',
    dataEntrega: '2026-11-25',
    periodoEntrega: 'manha',
    descontoLiberado: { por: 'admin' },
    tokenCliente: 'segredo',
    pedidoVenda: null,
    voltouDoRecebimento: { em: '2026-11-21T10:00:00.000Z', pedidoNumero: '4', motivo: 'prazo' },
    crm: { etapa: 'negociacao', proximoContato: '2026-11-28', interacoes: [{ texto: 'x' }] },
    itens: [{ id: 'i1', produtoId: 'p1', quantidade: 2, preco: 10 }],
  }
  let n = 0
  const copia = montarCopiaOrcamento(origem, {
    hoje: '2026-12-03',
    validade: '2026-12-10',
    usuarioId: 'bruno',
    quem: 'Bruno',
    vendedorOrigemNome: 'Ana Souza',
    novoId: () => `novo-${++n}`,
  })

  it('a cópia fica com quem copiou, em aberto, com data e validade novas', () => {
    expect(copia).toMatchObject({ status: 'em_aberto', data: '2026-12-03', validade: '2026-12-10', vendedorId: 'bruno', criadoPor: 'bruno' })
    expect(copia.copiadoDe).toEqual({ id: 'o1', numero: '9', vendedorId: 'ana', vendedorNome: 'Ana Souza' })
    expect(copia).not.toHaveProperty('id')
    expect(copia).not.toHaveProperty('numero')
  })

  it('leva cliente, condição e itens; não leva liberação, agenda de entrega, link nem histórico', () => {
    expect(copia).toMatchObject({ clienteNome: 'Mercado Bom Preço Ltda', cnpj: '12.345.678/0001-95', condicaoPagamento: 'boleto', prazoEntrega: 'entregar' })
    expect(copia.itens).toEqual([{ id: 'novo-1', produtoId: 'p1', quantidade: 2, preco: 10 }])
    for (const campo of ['descontoLiberado', 'tokenCliente', 'dataEntrega', 'periodoEntrega', 'pedidoVenda']) expect(copia).not.toHaveProperty(campo)
    const crm = copia.crm as { proximoContato: string | null; interacoes: { texto: string }[] }
    expect(crm.proximoContato).toBeNull()
    expect(crm.interacoes.map((i) => i.texto)).toEqual(['Copiado do orçamento nº 9 (vendedor: Ana Souza).'])
  })

  it('a cópia de um orçamento que voltou do caixa nasce sem essa marca', () => {
    expect(copia).not.toHaveProperty('voltouDoRecebimento')
    expect(origem.voltouDoRecebimento.pedidoNumero).toBe('4')
  })

  it('não altera o original', () => {
    expect(origem.itens[0].id).toBe('i1')
    expect(origem.vendedorId).toBe('ana')
  })

  it('busca por nº, cliente sem acento e CPF/CNPJ sem pontuação', () => {
    expect(orcamentoCombinaBusca(origem, '9')).toBe(true)
    expect(orcamentoCombinaBusca(origem, 'preco mercado')).toBe(true)
    expect(orcamentoCombinaBusca(origem, '12345678')).toBe(true)
    expect(orcamentoCombinaBusca(origem, '12.345.678/0001-95')).toBe(true)
    expect(orcamentoCombinaBusca(origem, 'alicerce')).toBe(false)
  })
})
