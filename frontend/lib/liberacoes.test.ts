import { describe, expect, it } from 'vitest'
import { autorizarRota, alteraAcesso } from './autorizacao'
import {
  CATALOGO_TELAS,
  acessoComExtras,
  alternarItem,
  alternarTela,
  alternarTudoDaTela,
  dependenciaEmFalta,
  extrasAPartirDoEfetivo,
  itemLiberado,
  normalizarBloqueios,
  preservarCamposBloqueados,
  resumoDaTela,
  telaDoCatalogo,
  type AcessoDetalhado,
} from './liberacoes'
import { paginasPermitidas } from './perfil-design-cliente'

const tela = (chave: string) => telaDoCatalogo(chave)!
const VAZIO: AcessoDetalhado = { paginas: [], permissoes: [], bloqueios: [] }

describe('catálogo de liberações', () => {
  it('tem todas as telas do sistema, sem chave repetida', () => {
    expect(CATALOGO_TELAS.map((t) => t.chave)).toEqual(paginasPermitidas.map((p) => p.chave))
    const chaves = CATALOGO_TELAS.flatMap((t) => [...t.acoes, ...t.detalhes.map((d) => d.chave)].map((i) => `${t.chave}/${i}`))
    expect(new Set(chaves).size).toBe(chaves.length)
  })
})

describe('cargo: telas, ações e campos', () => {
  it('abrir a tela entra só para consulta', () => {
    const a = alternarTela(VAZIO, tela('orcamentos'), true)
    expect(a.paginas).toEqual(['orcamentos'])
    expect(a.permissoes).toEqual(['vendas:view'])
    expect(itemLiberado(a, tela('orcamentos'), 'edit')).toBe(false)
    // Tudo começa negado: nem as ações nem os detalhes (ex.: Enviar ao cliente) vêm liberados.
    expect(itemLiberado(a, tela('orcamentos'), 'enviar')).toBe(false)
    expect(resumoDaTela(a, tela('orcamentos')).liberados).toBe(0)
  })

  it('a ação de uma tela não vaza para outra tela do mesmo módulo', () => {
    let a = alternarTela(alternarTela(VAZIO, tela('orcamentos'), true), tela('pedidos-venda'), true)
    a = alternarItem(a, tela('orcamentos'), 'edit', true)
    expect(a.permissoes).toContain('vendas:edit')
    expect(itemLiberado(a, tela('orcamentos'), 'edit')).toBe(true)
    expect(itemLiberado(a, tela('pedidos-venda'), 'edit')).toBe(false)
    // Desligando a última tela que usa, a permissão do módulo sai.
    a = alternarItem(a, tela('orcamentos'), 'edit', false)
    expect(a.permissoes).not.toContain('vendas:edit')
    expect(a.bloqueios).not.toContain('orcamentos/edit')
  })

  it('cargo antigo (sem bloqueios) continua com tudo que o módulo dava', () => {
    const antigo: AcessoDetalhado = { paginas: ['produtos'], permissoes: ['produtos:view', 'produtos:edit'], bloqueios: [] }
    expect(itemLiberado(antigo, tela('produtos'), 'edit')).toBe(true)
    expect(itemLiberado(antigo, tela('produtos'), 'campo:preco-venda')).toBe(true)
    expect(itemLiberado(antigo, tela('produtos'), 'create')).toBe(false)
  })

  it('liberar tudo e fechar a tela limpam o que sobra', () => {
    let a = alternarTudoDaTela(VAZIO, tela('produtos'), true)
    expect(resumoDaTela(a, tela('produtos'))).toMatchObject({ aberta: true, liberados: resumoDaTela(a, tela('produtos')).total })
    a = alternarItem(a, tela('produtos'), 'campo:preco-venda', false)
    expect(a.bloqueios).toEqual(['produtos/campo:preco-venda'])
    a = alternarTela(a, tela('produtos'), false)
    expect(a).toEqual(VAZIO)
  })

  it('turno do caixa começa desligado; ligar libera', () => {
    let a = alternarTela(VAZIO, tela('receber-pagamento'), true)
    a = alternarItem(a, tela('receber-pagamento'), 'create', true)
    expect(itemLiberado(a, tela('receber-pagamento'), 'create')).toBe(true)
    expect(itemLiberado(a, tela('receber-pagamento'), 'turno')).toBe(false)
    a = alternarItem(a, tela('receber-pagamento'), 'turno', true)
    expect(itemLiberado(a, tela('receber-pagamento'), 'turno')).toBe(true)
  })

  it('normalizarBloqueios tira bloqueio de tela fechada ou item que não existe', () => {
    expect(
      normalizarBloqueios({ paginas: ['produtos'], permissoes: [], bloqueios: ['produtos/edit', 'clientes/edit', 'produtos/xyz'] })
    ).toEqual(['produtos/edit'])
  })
})

describe('pessoa: extras sobre o cargo', () => {
  const cargo: AcessoDetalhado = {
    paginas: ['orcamentos', 'produtos'],
    permissoes: ['vendas:view', 'vendas:create', 'produtos:view', 'produtos:edit'],
    bloqueios: ['produtos/campo:preco-venda'],
  }

  it('gravação antiga: a tela extra segue as permissões de módulo, como antes', () => {
    const efetivo = acessoComExtras(cargo, { paginasExtras: ['pedidos-venda'], permissoesExtras: ['vendas:edit'] }, false)
    expect(itemLiberado(efetivo, tela('pedidos-venda'), 'edit')).toBe(true)
    expect(itemLiberado(efetivo, tela('produtos'), 'campo:preco-venda')).toBe(false)
  })

  it('extra libera o que o cargo bloqueia, sem vazar para outras telas', () => {
    let efetivo = acessoComExtras(cargo, { paginasExtras: [], permissoesExtras: [] }, true)
    efetivo = alternarItem(efetivo, tela('produtos'), 'campo:preco-venda', true)
    efetivo = alternarTela(efetivo, tela('pedidos-venda'), true)
    efetivo = alternarItem(efetivo, tela('pedidos-venda'), 'edit', true)
    const extras = extrasAPartirDoEfetivo(cargo, efetivo)
    expect(extras.paginasExtras).toEqual(['pedidos-venda'])
    expect(extras.permissoesExtras).toEqual(expect.arrayContaining(['vendas:edit', 'produtos/campo:preco-venda', 'pedidos-venda/edit']))
    // Ida e volta: o que foi gravado reproduz o mesmo acesso.
    const deNovo = acessoComExtras(cargo, extras, true)
    expect(itemLiberado(deNovo, tela('produtos'), 'campo:preco-venda')).toBe(true)
    expect(itemLiberado(deNovo, tela('pedidos-venda'), 'edit')).toBe(true)
    expect(itemLiberado(deNovo, tela('pedidos-venda'), 'approve')).toBe(false)
    // vendas:edit entrou pelos extras, mas o orçamento (tela do cargo) não ganhou "Editar".
    expect(itemLiberado(deNovo, tela('orcamentos'), 'edit')).toBe(false)
    expect(itemLiberado(deNovo, tela('orcamentos'), 'create')).toBe(true)
  })
})

describe('servidor', () => {
  const base = { ehAdmin: false, paginas: ['orcamentos', 'pedidos-venda', 'produtos', 'salarios'], permissoes: ['vendas:edit', 'vendas:create', 'produtos:edit'] }

  it('bloqueio da ação na tela recusa só aquela tela', () => {
    const perfil = { ...base, bloqueios: ['pedidos-venda/edit'] }
    expect(autorizarRota(perfil, 'PATCH', ['orcamentos', 'o1'])).toBe('')
    expect(autorizarRota(perfil, 'PATCH', ['pedidos-venda', 'pv-1'])).toMatch(/Pedidos de venda: Editar/)
    expect(autorizarRota({ ...base, bloqueios: [] }, 'PATCH', ['pedidos-venda', 'pv-1'])).toBe('')
  })

  it('tela sem módulo com "Alterar" desligado fica só para consulta', () => {
    expect(autorizarRota({ ...base, bloqueios: ['salarios/edit'] }, 'POST', ['regras-salario'])).toMatch(/só para consulta/)
    expect(autorizarRota({ ...base, bloqueios: ['salarios/edit'] }, 'GET', ['regras-salario'])).toBe('')
    expect(autorizarRota({ ...base, bloqueios: [] }, 'POST', ['regras-salario'])).toBe('')
  })

  it('ações especiais: fechar pedido, enviar ao cliente, baixa', () => {
    const perfil = { ...base, permissoes: [...base.permissoes, 'financeiro:edit'], bloqueios: ['orcamentos/finalizar', 'orcamentos/enviar', 'contas-a-pagar/estornar'] }
    expect(autorizarRota(perfil, 'POST', ['orcamentos', 'o1', 'finalizar'])).toMatch(/Fechar pedido/)
    expect(autorizarRota(perfil, 'POST', ['orcamentos', 'o1', 'link-cliente'])).toMatch(/Enviar ao cliente/)
    expect(autorizarRota(perfil, 'POST', ['contas-a-pagar', 'baixas', 'b1', 'cancelar'])).toMatch(/estorno/)
    expect(autorizarRota(perfil, 'POST', ['contas-a-pagar', 'baixas'])).toBe('')
  })

  it('campo bloqueado: na edição fica o valor gravado; na criação o campo sai', () => {
    const bloqueios = ['produtos/campo:preco-venda']
    const corpo: Record<string, unknown> = { nomeVenda: 'Novo nome', precoVenda: 1, precoCusto: 5 }
    expect(preservarCamposBloqueados('produtos', corpo, { id: 'p1', precoVenda: 99 }, bloqueios)).toEqual(['Produtos: Preço de venda'])
    expect(corpo).toEqual({ nomeVenda: 'Novo nome', precoVenda: 99, precoCusto: 5 })
    const novo: Record<string, unknown> = { nomeVenda: 'X', precoVenda: 1 }
    preservarCamposBloqueados('produtos', novo, undefined, bloqueios)
    expect(novo).toEqual({ nomeVenda: 'X' })
    // Cliente: o bloqueio de endereço só vale para quem já está cadastrado.
    const cliente: Record<string, unknown> = { nome: 'A', cep: '1' }
    preservarCamposBloqueados('clientes', cliente, undefined, ['clientes/campo:endereco'])
    expect(cliente.cep).toBe('1')
    // Comissão e link de cartão valem também na criação: sem liberação, fica o padrão do sistema.
    const clienteNovo: Record<string, unknown> = { nome: 'B', calculaComissao: false, linkCartaoAutorizado: true, linkCartaoFinais: '1234' }
    preservarCamposBloqueados('clientes', clienteNovo, undefined, ['clientes/campo:comissao', 'clientes/campo:link-cartao'])
    expect(clienteNovo).toEqual({ nome: 'B' })
  })

  it('cliente: comissão e link de cartão dependem de Criar ou Editar e começam bloqueados', () => {
    const clientes = tela('clientes')
    const comissao = clientes.detalhes.find((d) => d.chave === 'campo:comissao')!
    const endereco = clientes.detalhes.find((d) => d.chave === 'campo:endereco')!
    let acesso = alternarTela(VAZIO, clientes, true)
    expect(itemLiberado(acesso, clientes, 'campo:comissao')).toBe(false)
    expect(itemLiberado(acesso, clientes, 'campo:link-cartao')).toBe(false)
    expect(dependenciaEmFalta(acesso, clientes, comissao)).toEqual(['create', 'edit'])
    // Só "Criar": a comissão já pode ser liberada (ou não); endereço continua pedindo "Editar".
    acesso = alternarItem(acesso, clientes, 'create', true)
    expect(dependenciaEmFalta(acesso, clientes, comissao)).toBeNull()
    expect(dependenciaEmFalta(acesso, clientes, endereco)).toEqual(['edit'])
  })

  it('tirar bloqueio do cargo é mudança de acesso (só o Administrador)', () => {
    const cargo = { id: 'c1', acesso: { administrador: false, paginas: ['produtos'], permissoes: ['produtos:view', 'produtos:edit'], bloqueios: ['produtos/edit'] } }
    expect(alteraAcesso('cargos', { acesso: { ...cargo.acesso, bloqueios: [] } }, cargo)).toBe(true)
    expect(alteraAcesso('cargos', { acesso: { ...cargo.acesso } }, cargo)).toBe(false)
  })
})
