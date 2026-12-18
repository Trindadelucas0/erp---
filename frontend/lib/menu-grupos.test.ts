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
      'totem-retirada',
      'confirmar-devolucao',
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

  it('tira do menu a tela que abre por dentro de outra, mas só para quem tem a principal', () => {
    const saldos = { chave: 'saldos-endereco', caminho: '/saldos-endereco', rotulo: 'Saldo por endereço' }
    const indicadores = { chave: 'indicadores-separacao', caminho: '/separacao/indicadores', rotulo: 'Indicadores da separação' }
    const chaves = (lista: PaginaDoSistema[]) =>
      montarEntradasDoMenu(lista).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    expect(chaves([...paginas, saldos, indicadores])).not.toContain('enderecos-wms')
    // Sem a tela principal, a de dentro continua no menu.
    expect(chaves(paginas)).toContain('enderecos-wms')
  })

  it('os Indicadores da separação têm item próprio no menu, logo depois da Separação de pedidos', () => {
    const separacao = { chave: 'separacao', caminho: '/separacao', rotulo: 'Separação de pedidos' }
    const indicadores = { chave: 'indicadores-separacao', caminho: '/separacao/indicadores', rotulo: 'Indicadores da separação' }
    const chaves = (lista: PaginaDoSistema[]) =>
      montarEntradasDoMenu(lista).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    const comAsDuas = chaves([indicadores, separacao])
    expect(comAsDuas.indexOf('indicadores-separacao')).toBe(comAsDuas.indexOf('separacao') + 1)
    expect(chaves([indicadores])).toContain('indicadores-separacao')
    // Na tela dos indicadores só o item dela fica aceso.
    expect(paginaEstaAtiva('/separacao/indicadores', indicadores)).toBe(true)
    expect(paginaEstaAtiva('/separacao/indicadores', separacao)).toBe(false)
    expect(paginaEstaAtiva('/separacao/conferencia', separacao)).toBe(true)
  })

  it('as telas de entrada de notas ficam no menu e o Recebimento de compras não existe mais', () => {
    const chaves = montarEntradasDoMenu(paginas).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    for (const tela of ['entrada-notas', 'contagens', 'auditoria-entradas']) expect(chaves).toContain(tela)
    expect(GRUPOS_DO_MENU.flatMap((g) => g.chaves)).not.toContain('recebimento-compras')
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
    // Minha missão tem item próprio; Guardar mercadorias saiu do menu (a guarda chega pela Minha missão).
    expect(logistica.filhos.map((filho) => filho.chave)).toEqual([
      'minha-missao',
      'contagens',
      'estoque',
      'enderecos-wms',
      'requisicoes',
      'separacao',
    ])
    expect(logistica.filhos[0]).toMatchObject({ caminho: '/separacao/missao', rotulo: 'Minha missão' })
  })

  it('Minha missão aparece para quem só tem a guarda, e não aparece sem tela do coletor', () => {
    const chaves = (lista: PaginaDoSistema[]) =>
      montarEntradasDoMenu(lista).flatMap((e) => (e.tipo === 'grupo' ? e.filhos.map((f) => f.chave) : [e.pagina.chave]))
    expect(chaves([{ chave: 'guardar-mercadorias', caminho: '/guardar-mercadorias', rotulo: 'Guardar mercadorias' }])).toEqual(['minha-missao'])
    expect(chaves([{ chave: 'estoque', caminho: '/estoque', rotulo: 'Estoque' }])).toEqual(['estoque'])
    expect(paginaEstaAtiva('/separacao/missao', { chave: 'separacao', caminho: '/separacao', rotulo: 'Separação de pedidos' })).toBe(false)
  })
})
