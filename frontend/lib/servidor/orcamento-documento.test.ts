import { describe, expect, it } from 'vitest'
import { linkSoFuncionaNestaMaquina, textoEnvioOrcamento } from '@/lib/orcamento-documento'
import { montarDocumentoOrcamento, telefonesParaEnvio } from './orcamento-documento'
import type { Banco, Registro } from './banco-json'

const orcamento: Registro = {
  id: 'orc-x',
  numero: '12',
  data: '2026-12-01',
  validade: '2026-12-16',
  clienteId: 'cli-x',
  clienteNome: 'Cliente X',
  cnpj: '12.345.678/0001-95',
  telefone: '(11) 3000-1000',
  condicaoPagamento: 'boleto',
  prazosBoleto: [30, 60],
  prazoEntrega: 'entregar',
  vendedorId: 'usr-1',
  observacoes: 'Interno: não mostrar',
  valorFrete: 10,
  outrasDespesas: 0,
  itens: [
    { codigo: '001', descricao: 'Furadeira', marca: 'Bosch', quantidade: 2, unidade: 'UN', precoUnitario: 100, percentualDesconto: 10, valorSt: 0 },
    { codigo: '', descricao: '', quantidade: 1, precoUnitario: 0 },
  ],
}

function banco(cliente: Record<string, unknown>): Banco {
  return {
    empresas: [{ id: 'e', name: 'Loja Teste', cnpj: '11.222.333/0001-81', active: true }],
    usuarios: [{ id: 'usr-1', name: 'Ana' }],
    clientes: [{ id: 'cli-x', ...cliente }],
    orcamentos: [orcamento],
  }
}

describe('telefonesParaEnvio', () => {
  it('lista primeiro os marcados como WhatsApp e não repete número', () => {
    const lista = telefonesParaEnvio(
      banco({
        telefone: '(11) 3000-1000',
        celularWhatsapp: false,
        contatos: [
          { tipo: 'telefone', valor: '(11) 98888-7777', descricao: 'Compras', whatsapp: true },
          { tipo: 'email', valor: 'a@b.com', whatsapp: false },
        ],
      }),
      orcamento
    )
    expect(lista).toEqual([
      { numero: '5511988887777', exibicao: '(11) 98888-7777', origem: 'Compras', marcado: true },
      { numero: '551130001000', exibicao: '(11) 3000-1000', origem: 'Telefone do cadastro', marcado: false },
    ])
  })

  it('orçamento da tela, só com o CPF/CNPJ do cliente, acha o telefone do cadastro (item 95)', () => {
    const b = banco({ cnpj: '12345678000195', celular: '(11) 98888-7777', celularWhatsapp: true })
    expect(telefonesParaEnvio(b, { ...orcamento, clienteId: undefined }).map((t) => t.numero)).toEqual(['5511988887777', '551130001000'])
  })

  it('o documento mostra o nome do vendedor, que é funcionário (item 94)', () => {
    const b = { ...banco({}), funcionarios: [{ id: 'fun-1', nome: 'Bia' }] } as Banco
    expect(montarDocumentoOrcamento(b, { ...orcamento, vendedorId: 'fun-1' }).vendedor).toBe('Bia')
    expect(montarDocumentoOrcamento(b, orcamento).vendedor).toBe('Ana')
  })

  it('sem cliente cadastrado usa o telefone do orçamento, sem marcação', () => {
    const lista = telefonesParaEnvio({ clientes: [] }, orcamento)
    expect(lista).toEqual([{ numero: '551130001000', exibicao: '(11) 3000-1000', origem: 'Telefone do orçamento', marcado: false }])
  })

  it('ignora número inválido', () => {
    expect(telefonesParaEnvio({ clientes: [] }, { ...orcamento, telefone: '123' })).toEqual([])
  })
})

describe('montarDocumentoOrcamento', () => {
  it('monta o que o cliente vê, sem linhas vazias nem observação interna', () => {
    const doc = montarDocumentoOrcamento(banco({}), orcamento)
    expect(doc.empresa.nome).toBe('Loja Teste')
    expect(doc.vendedor).toBe('Ana')
    expect(doc.condicaoPagamento).toBe('Boleto — 30/60 dias')
    expect(doc.tipoEntrega).toBe('Entregar')
    expect(doc.itens).toHaveLength(1)
    expect(doc.itens[0].total).toBe(180)
    expect(doc.subtotal).toBe(200)
    expect(doc.descontoTotal).toBe(20)
    expect(doc.total).toBe(190)
    expect(JSON.stringify(doc)).not.toContain('Interno')
  })
})

describe('link do orçamento', () => {
  it('avisa quando o link só abre neste computador', () => {
    expect(linkSoFuncionaNestaMaquina('http://localhost:3333/orcamento-cliente/x')).toBe(true)
    expect(linkSoFuncionaNestaMaquina('https://erp.loja.com.br/orcamento-cliente/x')).toBe(false)
  })

  it('mensagem leva o número e o link', () => {
    expect(textoEnvioOrcamento('12', 'https://x/y')).toContain('orçamento nº 12')
    expect(textoEnvioOrcamento('12', 'https://x/y')).toContain('https://x/y')
  })
})
