import { describe, expect, it } from 'vitest'
import { ENDERECO_ORCAMENTO_VAZIO, montarCorpoOrcamento } from './orcamento-api'
import {
  EXEMPLO_ORCAMENTO,
  algumTipoDeEntrega,
  padraoPelaHierarquia,
  trocarPadraoDeEntrega,
  resumoPorTipoEntrega,
  tipoEntregaDoItem,
  tipoEntregaParaGravar,
  tiposDeEntregaDoOrcamento,
  type OrcamentoLayout,
} from './orcamento-layout'

const ENDERECO = { ...ENDERECO_ORCAMENTO_VAZIO, cep: '70000-000', logradouro: 'Rua A', numero: '10', bairro: 'Centro', cidade: 'Brasília', uf: 'DF' }

/** Exemplo (4 itens) com o padrão e o tipo de cada item na ordem. */
function orcamento(padrao: string, tipos: Array<string | undefined>): OrcamentoLayout {
  return {
    ...EXEMPLO_ORCAMENTO,
    prazoEntrega: padrao,
    frete: 'cif',
    valorFrete: 50,
    dataEntrega: '2026-12-20',
    periodoEntrega: 'manha',
    itens: EXEMPLO_ORCAMENTO.itens.map((item, i) => ({ ...item, tipoEntrega: tipos[i] })),
  }
}

describe('tipo de entrega por item', () => {
  it('o item sem tipo próprio segue o padrão do orçamento', () => {
    expect(tipoEntregaDoItem({}, 'entregar')).toBe('entregar')
    expect(tipoEntregaDoItem({ tipoEntrega: '' }, 'entregar')).toBe('entregar')
    expect(tipoEntregaDoItem({ tipoEntrega: 'no_ato' }, 'entregar')).toBe('no_ato')
    // Valor desconhecido não vale: cai no padrão.
    expect(tipoEntregaDoItem({ tipoEntrega: 'qualquer' }, 'entregar')).toBe('entregar')
  })

  it('só grava no item o tipo diferente do padrão', () => {
    expect(tipoEntregaParaGravar('no_ato', 'entregar')).toBe('no_ato')
    expect(tipoEntregaParaGravar('entregar', 'entregar')).toBeUndefined()
    expect(tipoEntregaParaGravar('', 'entregar')).toBeUndefined()
    expect(tipoEntregaParaGravar('qualquer', 'entregar')).toBeUndefined()
  })

  describe('hierarquia: o padrão acompanha o item de nível mais alto', () => {
    const tiposDe = (o: { prazoEntrega: string; itens: Array<{ tipoEntrega?: string | null }> }) => o.itens.map((i) => tipoEntregaDoItem(i, o.prazoEntrega))

    it('um item "Entregar" sobe o padrão "No ato"; os outros continuam no ato', () => {
      const r = padraoPelaHierarquia(orcamento('no_ato', [undefined, 'entregar', undefined, undefined]))
      expect(r.prazoEntrega).toBe('entregar')
      expect(tiposDe(r)).toEqual(['no_ato', 'entregar', 'no_ato', 'no_ato'])
      // Só o que foge do novo padrão fica gravado no item.
      expect(r.itens.map((i) => i.tipoEntrega)).toEqual(['no_ato', undefined, 'no_ato', 'no_ato'])
    })

    it('"Por encomenda" fica acima de "Entregar"', () => {
      expect(padraoPelaHierarquia(orcamento('entregar', [undefined, 'por_encomenda', 'no_ato', 'a_retirar'])).prazoEntrega).toBe('por_encomenda')
    })

    it('padrão "Entregar" com um item "No ato" continua "Entregar"', () => {
      const r = padraoPelaHierarquia(orcamento('entregar', ['no_ato', undefined, undefined, undefined]))
      expect(r.prazoEntrega).toBe('entregar')
      expect(tiposDe(r)).toEqual(['no_ato', 'entregar', 'entregar', 'entregar'])
    })

    it('desce sozinho quando o item de nível mais alto sai ou muda', () => {
      const r = padraoPelaHierarquia(orcamento('entregar', ['no_ato', 'a_retirar', 'no_ato', 'no_ato']))
      expect(r.prazoEntrega).toBe('a_retirar')
      expect(tiposDe(r)).toEqual(['no_ato', 'a_retirar', 'no_ato', 'no_ato'])
    })

    it('sem itens ou com padrão antigo, o padrão fica como está', () => {
      expect(padraoPelaHierarquia({ prazoEntrega: 'entregar', itens: [] }).prazoEntrega).toBe('entregar')
      expect(padraoPelaHierarquia(orcamento('a_combinar', [undefined, 'entregar', undefined, undefined])).prazoEntrega).toBe('a_combinar')
    })

    it('padrão trocado à mão: todos os itens seguem o novo', () => {
      const r = trocarPadraoDeEntrega(orcamento('entregar', ['no_ato', undefined, 'a_retirar', undefined]), 'no_ato')
      expect(r.prazoEntrega).toBe('no_ato')
      expect(tiposDe(r)).toEqual(['no_ato', 'no_ato', 'no_ato', 'no_ato'])
    })
  })

  it('lista os tipos presentes na ordem das opções', () => {
    expect(tiposDeEntregaDoOrcamento(orcamento('entregar', [undefined, 'no_ato', 'por_encomenda', undefined]))).toEqual(['no_ato', 'entregar', 'por_encomenda'])
    expect(tiposDeEntregaDoOrcamento(orcamento('entregar', []))).toEqual(['entregar'])
    // Sem itens vale o padrão.
    expect(tiposDeEntregaDoOrcamento({ prazoEntrega: 'a_retirar', itens: [] })).toEqual(['a_retirar'])
    // Padrão que nenhum item usa não conta.
    expect(tiposDeEntregaDoOrcamento(orcamento('entregar', ['no_ato', 'no_ato', 'no_ato', 'no_ato']))).toEqual(['no_ato'])
  })

  it('algumTipoDeEntrega olha todos os itens', () => {
    const misto = orcamento('no_ato', [undefined, 'entregar', undefined, undefined])
    expect(algumTipoDeEntrega(misto, (t) => t === 'entregar')).toBe(true)
    expect(algumTipoDeEntrega(misto, (t) => t === 'a_retirar')).toBe(false)
  })

  it('resume itens e valor de cada tipo, fechando com o total dos produtos', () => {
    const grupos = resumoPorTipoEntrega(orcamento('entregar', ['no_ato', undefined, undefined, 'no_ato']))
    expect(grupos.map((g) => [g.tipo, g.rotulo, g.qtdItens])).toEqual([
      ['no_ato', 'No ato', 2],
      ['entregar', 'Entregar', 2],
    ])
    // 1,49 + 413,10 (459 − 10%) no ato; 213,75 (5 × 45 − 5%) + 156,00 para entregar.
    expect(grupos[0].total).toBe(414.59)
    expect(grupos[1].total).toBe(369.75)
    expect(Math.round((grupos[0].total + grupos[1].total) * 100) / 100).toBe(784.34)
  })
})

describe('montarCorpoOrcamento com tipo por item', () => {
  it('padrão "No ato" com um item "Entregar" mantém frete, endereço e data', () => {
    const corpo = montarCorpoOrcamento(orcamento('no_ato', [undefined, 'entregar', undefined, undefined]), ENDERECO, '', '')
    expect(corpo.valorFrete).toBe(50)
    expect(corpo.frete).toBe('cif')
    expect(corpo.endereco).toEqual(ENDERECO)
    expect(corpo.dataEntrega).toBe('2026-12-20')
    expect(corpo.periodoEntrega).toBe('manha')
    expect(corpo.itens.map((i) => i.tipoEntrega)).toEqual([undefined, 'entregar', undefined, undefined])
  })

  it('padrão "Entregar" com todos os itens "No ato" não leva frete, endereço nem data', () => {
    const corpo = montarCorpoOrcamento(orcamento('entregar', ['no_ato', 'no_ato', 'no_ato', 'no_ato']), ENDERECO, '', '')
    expect(corpo.valorFrete).toBe(0)
    expect(corpo.endereco).toEqual(ENDERECO_ORCAMENTO_VAZIO)
    expect(corpo.dataEntrega).toBeNull()
  })

  it('item com o mesmo tipo do padrão vai sem tipo próprio', () => {
    const corpo = montarCorpoOrcamento(orcamento('entregar', ['entregar', 'no_ato', undefined, undefined]), ENDERECO, '', '')
    expect(corpo.itens.map((i) => i.tipoEntrega)).toEqual([undefined, 'no_ato', undefined, undefined])
  })
})
