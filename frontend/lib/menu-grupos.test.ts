import { describe, expect, it } from 'vitest'
import { GRUPOS_DO_MENU, montarEntradasDoMenu, paginaEstaAtiva } from './menu-grupos'
import type { PaginaDoSistema } from '@/types/sessao'

const paginas: PaginaDoSistema[] = [
  { chave: 'pedidos-compra', caminho: '/pedidos-compra', rotulo: 'Pedidos de Compra' },
  { chave: 'entrada-notas', caminho: '/entrada-notas', rotulo: 'Entrada de Notas' },
  { chave: 'contagens', caminho: '/contagens', rotulo: 'Contagens de entrada' },
  { chave: 'auditoria-entradas', caminho: '/auditoria-entradas', rotulo: 'Auditoria de entradas' },
  { chave: 'estoque', caminho: '/estoque', rotulo: 'Estoque' },
  { chave: 'enderecos-wms', caminho: '/enderecos-wms', rotulo: 'Endereços WMS' },
  { chave: 'requisicoes', caminho: '/requisicoes', rotulo: 'Requisições' },
  { chave: 'guardar-mercadorias', caminho: '/guardar-mercadorias', rotulo: 'Guardar mercadorias' },
  { chave: 'separacao', caminho: '/separacao', rotulo: 'Separação de pedidos' },
]

describe('GRUPOS_DO_MENU', () => {
  it('Logística agrupa contagens, estoque e endereços WMS', () => {
    const logistica = GRUPOS_DO_MENU.find((grupo) => grupo.id === 'logistica')
    expect(logistica?.rotulo).toBe('Logística')
    expect(logistica?.chaves).toEqual([
      'minha-missao',
      'contagens',
      'estoque',
      'enderecos-wms',
      'saldos-endereco',
      'requisicoes',
      'separacao',
      'indicadores-separacao',
      'entregas',
      'minhas-entregas',
      'totem-retirada',
      'confirmar-devolucao',
      'guardar-mercadorias',
    ])
  })

  it('Compras não contém contagens', () => {
    const compras = GRUPOS_DO_MENU.find((grupo) => grupo.id === 'compras')
    expect(compras?.chaves).toEqual(['sugestao-compras', 'pedidos-compra', 'entrada-notas', 'auditoria-entradas', 'precificacao', 'vida-fornecedor'])
    expect(compras?.chaves).not.toContain('contagens')
  })

  it('Vendas agrupa orçamentos, pedidos, devolução e receber pagamento', () => {
    const vendas = GRUPOS_DO_MENU.find((grupo) => grupo.id === 'vendas')
    expect(vendas?.rotulo).toBe('Vendas')
    expect(vendas?.chaves).toEqual(['orcamentos', 'pedidos-venda', 'devolucoes-venda', 'receber-pagamento', 'vida-cliente'])
  })

  it('Notas Fiscais vem logo depois de Vendas', () => {
    const ids = GRUPOS_DO_MENU.map((g) => g.id)
    expect(ids.indexOf('notas-fiscais')).toBe(ids.indexOf('vendas') + 1)
    expect(GRUPOS_DO_MENU.find((g) => g.id === 'notas-fiscais')?.chaves).toEqual(['emissao-nf', 'apuracao-impostos', 'nota-manual'])
  })
})

describe('montarEntradasDoMenu', () => {
  it('apresenta Configurações para quem só tem Contas sem criar item Contas', () => {
    const entradas = montarEntradasDoMenu([
      { chave: 'contas', caminho: '/contas', rotulo: 'Contas' },
    ])
    expect(entradas).toEqual([{
      tipo: 'item',
      pagina: {
        chave: 'configuracoes',
        caminho: '/configuracoes?aba=financeiro&secao=contas',
        rotulo: 'Configurações',
      },
    }])
  })

  it('mantém Configurações uma única vez e retira Contas do grupo Financeiro', () => {
    const config = { chave: 'configuracoes', caminho: '/configuracoes', rotulo: 'Configurações' }
    const entradas = montarEntradasDoMenu([
      { chave: 'contas', caminho: '/configuracoes?aba=financeiro&secao=contas', rotulo: 'Contas' },
      { chave: 'contas-a-pagar', caminho: '/contas-a-pagar', rotulo: 'Contas a Pagar' },
      config,
    ])
    expect(entradas).toEqual([
      { tipo: 'grupo', id: 'financeiro', rotulo: 'Financeiro', filhos: [expect.objectContaining({ chave: 'contas-a-pagar' })] },
      { tipo: 'item', pagina: config },
    ])
  })

  it('a área abre na primeira aba que a pessoa tem', () => {
    const entradas = (lista: PaginaDoSistema[]) => montarEntradasDoMenu(lista).flatMap((e) => (e.tipo === 'grupo' ? e.filhos : [e.pagina]))
    const saldos = { chave: 'saldos-endereco', caminho: '/saldos-endereco', rotulo: 'Saldo por endereço' }
    expect(entradas([...paginas, saldos]).find((p) => p.chave === 'area-estoque')?.caminho).toBe('/saldos-endereco')
    expect(entradas(paginas).find((p) => p.chave === 'area-estoque')?.caminho).toBe('/enderecos-wms')
  })

  it('os Indicadores têm item próprio, e na tela deles o Painel não fica aceso', () => {
    const indicadores = { chave: 'indicadores-separacao', caminho: '/separacao/indicadores', rotulo: 'Indicadores da separação' }
    const filhos = montarEntradasDoMenu([indicadores]).flatMap((e) => (e.tipo === 'grupo' ? e.filhos : [e.pagina]))
    expect(filhos.map((p) => p.chave)).toEqual(['area-painel', 'area-indicadores'])
    const [painel, area] = filhos
    expect(paginaEstaAtiva('/separacao/indicadores', area)).toBe(true)
    expect(paginaEstaAtiva('/separacao/indicadores', painel)).toBe(false)
    expect(paginaEstaAtiva('/separacao/conferencia', painel)).toBe(true)
    expect(paginaEstaAtiva('/separacao/carregamento', painel)).toBe(false)
  })

  it('as telas de entrada de notas ficam no menu e o Recebimento de compras não existe mais', () => {
    const chaves = montarEntradasDoMenu(paginas).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    for (const tela of ['entrada-notas', 'area-recebimento', 'auditoria-entradas']) expect(chaves).toContain(tela)
    expect(GRUPOS_DO_MENU.flatMap((g) => g.chaves)).not.toContain('recebimento-compras')
  })

  it('o totem só sai do menu de quem abre Configurações › Logística › Aparelhos', () => {
    const totem = { chave: 'totem-retirada', caminho: '/totem-retirada', rotulo: 'Totem' }
    const chaves = (abre: boolean) => montarEntradasDoMenu([totem, { chave: 'contas', caminho: '/contas', rotulo: 'Contas' }], abre).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    expect(chaves(false)).toContain('totem-retirada')
    expect(chaves(true)).not.toContain('totem-retirada')
  })

  it('não cria Configurações sem autorização para Contas', () => {
    expect(montarEntradasDoMenu([])).toEqual([])
  })
  it('monta Logística com os itens e Compras sem contagens', () => {
    const entradas = montarEntradasDoMenu(paginas)
    const compras = entradas.find((entrada) => entrada.tipo === 'grupo' && entrada.id === 'compras')
    const logistica = entradas.find(
      (entrada) => entrada.tipo === 'grupo' && entrada.id === 'logistica'
    )

    expect(compras?.tipo).toBe('grupo')
    expect(logistica?.tipo).toBe('grupo')
    if (compras?.tipo !== 'grupo' || logistica?.tipo !== 'grupo') return

    expect(compras.filhos.map((filho) => filho.chave)).toEqual([
      'pedidos-compra',
      'entrada-notas',
      'auditoria-entradas',
    ])
    expect(logistica.rotulo).toBe('Logística')
    expect(logistica.filhos.map((filho) => filho.chave)).toEqual(['area-painel', 'minha-missao', 'area-recebimento', 'area-estoque'])
    expect(logistica.filhos[1]).toMatchObject({ caminho: '/separacao/missao', rotulo: 'Minha missão' })
  })

  it('Minha missão aparece para quem só tem a guarda, e não aparece sem tela do coletor', () => {
    const chaves = (lista: PaginaDoSistema[]) =>
      montarEntradasDoMenu(lista).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    expect(chaves([{ chave: 'guardar-mercadorias', caminho: '/guardar-mercadorias', rotulo: 'Guardar mercadorias' }])).toEqual(['minha-missao'])
    expect(chaves([{ chave: 'estoque', caminho: '/estoque', rotulo: 'Estoque' }])).toEqual(['area-estoque'])
    expect(paginaEstaAtiva('/separacao/missao', { chave: 'area-painel', caminho: '/painel-logistica', rotulo: 'Painel' })).toBe(false)
  })
})
