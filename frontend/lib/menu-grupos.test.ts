import { describe, expect, it } from 'vitest'
import { GRUPOS_DO_MENU, montarEntradasDoMenu } from './menu-grupos'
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
    expect(logistica?.chaves).toEqual(expect.arrayContaining([
      'contagens', 'estoque', 'enderecos-wms', 'saldos-endereco',
      'separacao', 'separacao-missao', 'separacao-conferencia',
      'separacao-indicadores',
    ]))
  })

  it('Compras não contém contagens', () => {
    const compras = GRUPOS_DO_MENU.find((grupo) => grupo.id === 'compras')
    expect(compras?.chaves).toEqual(expect.arrayContaining(['pedidos-compra', 'sugestao-compras', 'entrada-notas', 'auditoria-entradas']))
    expect(compras?.chaves).not.toContain('contagens')
  })

  it('Vendas agrupa orçamentos e receber pagamento', () => {
    const vendas = GRUPOS_DO_MENU.find((grupo) => grupo.id === 'vendas')
    expect(vendas?.rotulo).toBe('Vendas')
    expect(vendas?.chaves).toEqual(expect.arrayContaining(['orcamentos', 'pedidos-venda', 'receber-pagamento', 'devolucoes-venda']))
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
    expect(logistica.filhos.map((filho) => filho.chave)).toEqual([
      'minha-missao',
      'contagens',
      'estoque',
      'enderecos-wms',
      'requisicoes',
      'separacao',
    ])
  })

  it('agrupa as páginas Fastify sem criar rotas nem ampliar o menu do perfil', () => {
    const permitidas: PaginaDoSistema[] = [
      { chave: 'emissao-fiscal', caminho: '/notas-fiscais/emissao', rotulo: 'Emissão de NF-e' },
      { chave: 'apuracao-fiscal', caminho: '/notas-fiscais/apuracao', rotulo: 'Apuração fiscal' },
      { chave: 'nota-fiscal-manual', caminho: '/notas-fiscais/manual', rotulo: 'Nota fiscal manual' },
      { chave: 'separacao-missao', caminho: '/separacao/missao', rotulo: 'Minha missão' },
      { chave: 'separacao-conferencia', caminho: '/separacao/conferencia', rotulo: 'Conferência de separação' },
      { chave: 'comissao-vendas', caminho: '/relatorios/comissao', rotulo: 'Comissão de vendas' },
      { chave: 'salarios-rh', caminho: '/pessoas/salarios', rotulo: 'Salários' },
      { chave: 'contracheques-rh', caminho: '/pessoas/contra-cheques', rotulo: 'Contracheques' },
      { chave: 'aprovacoes-pendentes', caminho: '/aprovacoes-pendentes', rotulo: 'Aprovações pendentes' },
    ]
    const entradas = montarEntradasDoMenu(permitidas)
    expect(entradas.filter((entrada) => entrada.tipo === 'item')).toEqual([])
    expect(entradas.map((entrada) => entrada.tipo === 'grupo' && entrada.id)).toEqual([
      'notas-fiscais', 'logistica', 'relatorios', 'pessoas',
    ])
    const mostradas = entradas.flatMap((entrada) => entrada.tipo === 'grupo' ? entrada.filhos : [entrada.pagina])
    expect(mostradas.map(({ chave, caminho }) => ({ chave, caminho })).sort((a, b) => a.chave.localeCompare(b.chave))).toEqual(
      permitidas.filter(({ chave }) => chave !== 'aprovacoes-pendentes' && chave !== 'separacao-conferencia')
        .map(({ chave, caminho }) => ({ chave, caminho }))
        .sort((a, b) => a.chave.localeCompare(b.chave))
    )
    expect(montarEntradasDoMenu([permitidas[0]])).toEqual([
      { tipo: 'grupo', id: 'notas-fiscais', rotulo: 'Notas Fiscais', filhos: [permitidas[0]] },
    ])
  })
})
