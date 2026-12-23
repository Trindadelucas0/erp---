import { describe, expect, it } from 'vitest'
import {
  ENDERECO_ORCAMENTO_VAZIO,
  montarCorpoOrcamento,
  orcamentoEmBranco,
} from './orcamento-api'
import {
  EXEMPLO_ORCAMENTO,
  aplicarClienteNoOrcamento,
  avisoQuantidadeForaDoMultiplo,
  enderecoEntregaDoCliente,
  enderecosDoCliente,
  entregaNoAto,
  entregaSemFrete,
  entregaSemEndereco,
  faltaObservacaoInterna,
  modoClienteDoOrcamento,
  opcoesVendedorOrcamento,
  resumirOrcamento,
  situacaoEstoque,
  somarDiasCivil,
  vendedorIdNovoOrcamento,
} from './orcamento-layout'

describe('resumirOrcamento', () => {
  it('soma o exemplo do print em 743,10', () => {
    const resumo = resumirOrcamento(EXEMPLO_ORCAMENTO)

    expect(resumo.subtotal).toBe(841.49)
    // 57,15 de desconto nos itens + 41,24 de desconto geral, como o servidor calcula.
    expect(resumo.descontoTotal).toBe(98.39)
    expect(resumo.frete).toBe(0)
    expect(resumo.outrasDespesas).toBe(0)
    expect(resumo.totalSt).toBe(0)
    expect(resumo.total).toBe(743.1)
    expect(resumo.qtdItens).toBe(4)
    expect(resumo.qtdTotal).toBe(9)
  })

  it('soma ST no total sem misturar no líquido', () => {
    const comSt = {
      ...EXEMPLO_ORCAMENTO,
      itens: EXEMPLO_ORCAMENTO.itens.map((item, indice) =>
        indice === 0 ? { ...item, valorSt: 10.5 } : item
      ),
    }
    const resumo = resumirOrcamento(comSt)
    expect(resumo.totalSt).toBe(10.5)
    expect(resumo.descontoTotal).toBe(98.39)
    expect(resumo.total).toBe(753.6)
  })
})

describe('avisoQuantidadeForaDoMultiplo', () => {
  it('alerta quando a quantidade não é múltiplo e a venda não é fracionada', () => {
    expect(
      avisoQuantidadeForaDoMultiplo({
        permiteVendaFracionada: false,
        multiploVenda: 10,
        quantidade: 15,
      })
    ).toBe('Quantidade deve ser múltipla de 10')
  })

  it('não alerta se a venda é fracionada ou a quantidade fecha o múltiplo', () => {
    expect(
      avisoQuantidadeForaDoMultiplo({
        permiteVendaFracionada: true,
        multiploVenda: 10,
        quantidade: 15,
      })
    ).toBeNull()
    expect(
      avisoQuantidadeForaDoMultiplo({
        permiteVendaFracionada: false,
        multiploVenda: 10,
        quantidade: 20,
      })
    ).toBeNull()
  })
})

describe('opcoesVendedorOrcamento', () => {
  it('lista vendedores e administradores ativos pelo nome e acrescenta o logado', () => {
    const vendedores = [
      { id: 'usr-ana', name: 'Ana Souza', cargo: 'Vendedor' },
      { id: 'usr-bruno', name: 'Bruno Lima', cargo: 'Financeiro' },
      { id: 'usr-admin', name: 'Administrador', cargo: 'Administrador' },
      { id: 'usr-x', name: 'Desligado', cargo: 'Vendedor', active: false },
    ]
    expect(opcoesVendedorOrcamento({ id: 'u-1', name: 'Gustavo Braga' }, 'usr-ana', vendedores)).toEqual([
      { value: 'usr-admin', label: 'Administrador' },
      { value: 'usr-ana', label: 'Ana Souza' },
      { value: 'u-1', label: 'Gustavo Braga' },
    ])
  })

  it('vendedor gravado fora da lista aparece pelo nome', () => {
    const vendedores = [{ id: 'usr-x', name: 'Desligado', cargo: 'Vendedor', active: false }]
    expect(opcoesVendedorOrcamento(null, 'usr-x', vendedores)).toEqual([{ value: 'usr-x', label: 'Desligado' }])
  })
})

describe('vendedorIdNovoOrcamento', () => {
  it('pré-seleciona o usuário quando o cargo contém vendedor', () => {
    expect(vendedorIdNovoOrcamento({ id: 'u-1', cargo: 'Vendedor interno' })).toBe('u-1')
    expect(vendedorIdNovoOrcamento({ id: 'u-1', cargo: 'Caixa' })).toBe('')
    expect(vendedorIdNovoOrcamento({ id: 'u-1', cargo: 'Administrador' })).toBe('u-1')
  })
})

describe('modoClienteDoOrcamento', () => {
  it('orçamento sem cliente abre em busca', () => {
    expect(modoClienteDoOrcamento('')).toBe('buscar')
    expect(modoClienteDoOrcamento('   ', '  ')).toBe('buscar')
  })

  it('cliente digitado sem código abre em digitação', () => {
    expect(modoClienteDoOrcamento('', 'João da Silva')).toBe('digitar')
  })

  it('trata código preenchido como busca', () => {
    expect(modoClienteDoOrcamento('11.838')).toBe('buscar')
  })
})

describe('somarDiasCivil', () => {
  it('soma dias na data civil sem deslocar fuso', () => {
    expect(somarDiasCivil('2026-09-16', 14)).toBe('2026-09-30')
  })
})

describe('enderecoEntregaDoCliente', () => {
  it('copia o endereço principal do cadastro', () => {
    expect(
      enderecoEntregaDoCliente({
        nome: 'Cliente',
        cep: '01310100',
        logradouro: 'Av. Paulista',
        numero: '1000',
        bairro: 'Bela Vista',
        cidade: 'São Paulo',
        estado: 'SP',
      })
    ).toEqual({
      cep: '01310-100',
      logradouro: 'Av. Paulista',
      numero: '1000',
      bairro: 'Bela Vista',
      cidade: 'São Paulo',
      uf: 'SP',
    })
  })
})

describe('enderecosDoCliente', () => {
  it('cadastro com um endereço só: ele é o principal', () => {
    expect(enderecosDoCliente({ nome: 'C', cep: '01310100', logradouro: 'Av. Paulista', numero: '1000', bairro: 'Bela Vista', cidade: 'São Paulo', estado: 'SP' })).toEqual([
      {
        chave: 'principal',
        nome: 'Principal',
        linha: 'Av. Paulista, 1000 · Bela Vista · São Paulo/SP',
        principal: true,
        temPonto: false,
        endereco: { cep: '01310-100', logradouro: 'Av. Paulista', numero: '1000', bairro: 'Bela Vista', cidade: 'São Paulo', uf: 'SP' },
      },
    ])
    expect(enderecosDoCliente({ nome: 'Sem endereço' })).toEqual([])
  })

  it('lista de endereços: o principal primeiro, depois os de entrega com o apelido e o ponto de cada um', () => {
    const opcoes = enderecosDoCliente({
      nome: 'C',
      logradouro: 'CAMPO ANTIGO',
      enderecos: [
        { tipo: 'entrega', apelido: 'OBRA', cep: '72005100', logradouro: 'RUA 12', numero: '4', cidade: 'BRASÍLIA', estado: 'DF', ponto: { chave: '72005100|rua 12|4', latitude: -15.8, longitude: -48 } },
        { tipo: 'principal', cep: '70040010', logradouro: 'SBN QUADRA 1', numero: '10', cidade: 'BRASÍLIA', estado: 'DF' },
        { tipo: 'entrega', apelido: '', cep: '', logradouro: '', cidade: '' },
        { tipo: 'entrega', apelido: '', cep: '71900100', logradouro: 'RUA 600', numero: '22', cidade: 'BRASÍLIA', estado: 'DF' },
      ],
    })
    expect(opcoes.map((o) => [o.chave, o.nome, o.temPonto])).toEqual([
      ['principal', 'Principal', false],
      ['entrega-0', 'OBRA', true],
      ['entrega-3', 'Entrega', false],
    ])
    expect(opcoes[0].endereco.logradouro).toBe('SBN QUADRA 1')
    // O endereço que entra sozinho no orçamento é o principal da lista, não o campo simples antigo.
    expect(enderecoEntregaDoCliente({ nome: 'C', logradouro: 'CAMPO ANTIGO', enderecos: [{ tipo: 'principal', logradouro: 'SBN QUADRA 1', cidade: 'BRASÍLIA' }] }).logradouro).toBe('SBN QUADRA 1')
  })
})

describe('montarCorpoOrcamento — endereço', () => {
  const enderecoPreenchido = {
    cep: '01310-100',
    logradouro: 'Av. Paulista',
    numero: '1000',
    bairro: 'Bela Vista',
    cidade: 'São Paulo',
    uf: 'SP',
  }

  it('zera endereço quando Tipo de entrega é No ato', () => {
    const orcamento = { ...orcamentoEmBranco(), prazoEntrega: 'no_ato' }
    const corpo = montarCorpoOrcamento(orcamento, enderecoPreenchido, '', '')
    expect(corpo.endereco).toEqual(ENDERECO_ORCAMENTO_VAZIO)
  })

  it('zera frete e valorFrete quando Tipo de entrega é No ato', () => {
    const orcamento = {
      ...orcamentoEmBranco(),
      prazoEntrega: 'no_ato',
      frete: 'cif',
      valorFrete: 25,
    }
    const corpo = montarCorpoOrcamento(orcamento, enderecoPreenchido, '', '')
    expect(corpo.frete).toBe('')
    expect(corpo.valorFrete).toBe(0)
  })

  it('mantém endereço quando Tipo de entrega é Entregar', () => {
    const orcamento = { ...orcamentoEmBranco(), prazoEntrega: 'entregar' }
    const corpo = montarCorpoOrcamento(orcamento, enderecoPreenchido, '', '')
    expect(corpo.endereco).toEqual(enderecoPreenchido)
  })

  it('zera endereço e Frete quando Tipo de entrega é A retirar', () => {
    const orcamento = {
      ...orcamentoEmBranco(),
      prazoEntrega: 'a_retirar',
      frete: 'fob',
      valorFrete: 10,
    }
    const corpo = montarCorpoOrcamento(orcamento, enderecoPreenchido, '', '')
    expect(corpo.endereco).toEqual(ENDERECO_ORCAMENTO_VAZIO)
    expect(corpo.frete).toBe('')
    expect(corpo.valorFrete).toBe(0)
  })

  it('mantém frete quando Tipo de entrega é Entregar', () => {
    const orcamento = {
      ...orcamentoEmBranco(),
      prazoEntrega: 'entregar',
      frete: 'cif',
      valorFrete: 25,
    }
    const corpo = montarCorpoOrcamento(orcamento, enderecoPreenchido, '', '')
    expect(corpo.frete).toBe('cif')
    expect(corpo.valorFrete).toBe(25)
  })
})

describe('entregaNoAto', () => {
  it('reconhece só o tipo No ato', () => {
    expect(entregaNoAto('no_ato')).toBe(true)
    expect(entregaNoAto('a_retirar')).toBe(false)
    expect(entregaNoAto('entregar')).toBe(false)
  })
})

describe('entregaSemEndereco', () => {
  it('reconhece No ato e A retirar, sem incluir Entregar ou Por encomenda', () => {
    expect(entregaSemEndereco('no_ato')).toBe(true)
    expect(entregaSemEndereco('a_retirar')).toBe(true)
    expect(entregaSemEndereco('entregar')).toBe(false)
    expect(entregaSemEndereco('por_encomenda')).toBe(false)
  })
})

describe('situacaoEstoque (ponto da coluna Estoque)', () => {
  it('vermelho quando a quantidade passa do estoque', () => {
    expect(situacaoEstoque(38, 45)).toBe('sem')
    expect(situacaoEstoque(0, 1)).toBe('sem')
  })
  it('laranja quando cobre a quantidade mas sobram menos de 2 depois do pedido', () => {
    expect(situacaoEstoque(1, 1)).toBe('baixo')
    expect(situacaoEstoque(3, 2)).toBe('baixo')
    expect(situacaoEstoque(38, 37)).toBe('baixo')
  })
  it('verde quando sobram 2 ou mais', () => {
    expect(situacaoEstoque(112, 1)).toBe('ok')
    expect(situacaoEstoque(4, 2)).toBe('ok')
  })
  it('sem estoque informado', () => {
    expect(situacaoEstoque(null, 1)).toBe('desconhecido')
  })
})

describe('faltaObservacaoInterna', () => {
  it('exige a observação interna para entregar e por encomenda', () => {
    expect(faltaObservacaoInterna('entregar', '')).toMatch(/obrigatória para entregar/)
    expect(faltaObservacaoInterna('encomenda', '   ')).toMatch(/obrigatória para por encomenda/)
    expect(faltaObservacaoInterna('por_encomenda', '')).toMatch(/obrigatória para por encomenda/)
    expect(faltaObservacaoInterna('entregar', 'Portão azul, ligar antes')).toBeNull()
  })

  it('não exige no ato nem a retirar', () => {
    expect(faltaObservacaoInterna('no_ato', '')).toBeNull()
    expect(faltaObservacaoInterna('a_retirar', undefined)).toBeNull()
  })
})

describe('entregaSemFrete', () => {
  it('reconhece No ato e A retirar, sem incluir Entregar ou Por encomenda', () => {
    expect(entregaSemFrete('no_ato')).toBe(true)
    expect(entregaSemFrete('a_retirar')).toBe(true)
    expect(entregaSemFrete('entregar')).toBe(false)
    expect(entregaSemFrete('por_encomenda')).toBe(false)
  })
})

describe('aplicarClienteNoOrcamento', () => {
  it('copia o CNPJ da pessoa jurídica para o código e para o documento', () => {
    const dados = aplicarClienteNoOrcamento({
      tipo: 'PJ',
      nome: 'B&F COMERCIO',
      cnpj: '12345678000190',
      telefone: '6134013340',
      email: 'contato@bef.com.br',
    })

    expect(dados.clienteCodigo).toBe('12.345.678/0001-90')
    expect(dados.cnpj).toBe('12.345.678/0001-90')
    expect(dados.clienteNome).toBe('B&F COMERCIO')
    expect(dados.telefone).toBe('(61) 3401-3340')
    expect(dados.email).toBe('contato@bef.com.br')
    expect(dados.contato).toBe('')
  })

  it('copia o CPF da pessoa física e deixa o contato vazio', () => {
    const dados = aplicarClienteNoOrcamento({
      tipo: 'PF',
      nome: 'João Silva',
      cpf: '12345678909',
      email: 'joao@email.com',
    })

    expect(dados.clienteCodigo).toBe('123.456.789-09')
    expect(dados.cnpj).toBe('123.456.789-09')
    expect(dados.clienteNome).toBe('João Silva')
    expect(dados.telefone).toBe('')
    expect(dados.contato).toBe('')
  })
})
