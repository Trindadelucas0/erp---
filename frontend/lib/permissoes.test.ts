import { describe, expect, it } from 'vitest'
import { autorizarRota, alteraAcesso, operaCaixa } from './autorizacao'
import { CATALOGO_TELAS, itemLiberado, itensDaTela, telaDoCatalogo } from './liberacoes'
import {
  acessoDetalhadoDoCargo,
  acessoParaGravar,
  aplicarAtalho,
  converterAcessoAntigo,
  dependentesDaAcao,
  desligarPermitida,
  detalhadoDasPermitidas,
  diferencaPermitidas,
  ligarPermitida,
  normalizarPermitidas,
  permitidasDoDetalhado,
  resumoPermitidas,
} from './permissoes'

const tela = (chave: string) => telaDoCatalogo(chave)!

describe('lista do que é permitido', () => {
  it('sem "ver" nada vale; detalhe só vale com a ação de que depende', () => {
    expect(normalizarPermitidas(['orcamentos/create'])).toEqual([])
    expect(normalizarPermitidas(['orcamentos/ver', 'orcamentos/finalizar'])).toEqual(['orcamentos/ver'])
    expect(normalizarPermitidas(['orcamentos/ver', 'orcamentos/create', 'orcamentos/finalizar'])).toEqual([
      'orcamentos/ver',
      'orcamentos/create',
      'orcamentos/finalizar',
    ])
    // Chave fora do catálogo some.
    expect(normalizarPermitidas(['orcamentos/ver', 'orcamentos/inventado'])).toEqual(['orcamentos/ver'])
  })

  it('o formato que as telas leem sai da lista: o que não está nela fica bloqueado', () => {
    const d = detalhadoDasPermitidas(['clientes/ver', 'clientes/create', 'orcamentos/ver'])
    expect(d.paginas).toEqual(['clientes', 'orcamentos'])
    expect(d.permissoes.sort()).toEqual(['clientes:create', 'clientes:view', 'vendas:view'])
    expect(itemLiberado(d, tela('clientes'), 'create')).toBe(true)
    expect(itemLiberado(d, tela('clientes'), 'edit')).toBe(false)
    expect(itemLiberado(d, tela('clientes'), 'campo:comissao')).toBe(false)
    expect(itemLiberado(d, tela('orcamentos'), 'enviar')).toBe(false)
  })

  it('ida e volta entre a lista e o formato das telas não perde nada', () => {
    const todas = CATALOGO_TELAS.flatMap((t) => ['ver', ...itensDaTela(t)].map((i) => `${t.chave}/${i}`))
    const cheia = normalizarPermitidas(todas)
    expect(cheia.length).toBe(todas.length)
    expect(permitidasDoDetalhado(detalhadoDasPermitidas(cheia))).toEqual(cheia)
    const parcial = normalizarPermitidas(['clientes/ver', 'clientes/edit', 'clientes/campo:endereco', 'produtos/ver', 'contas-a-pagar/ver', 'contas-a-pagar/edit', 'contas-a-pagar/baixar'])
    expect(permitidasDoDetalhado(detalhadoDasPermitidas(parcial))).toEqual(parcial)
  })

  it('cargo antigo convertido mantém o acesso que tinha (e "Aprovar" em Clientes vira editar cliente aprovado)', () => {
    const antigo = {
      paginas: ['clientes', 'orcamentos', 'produtos'],
      permissoes: ['clientes:view', 'clientes:create', 'clientes:edit', 'clientes:approve', 'vendas:view', 'vendas:create', 'produtos:view'],
      bloqueios: ['orcamentos/receber', 'clientes/campo:link-cartao'],
    }
    const lista = converterAcessoAntigo(antigo)
    expect(lista).toContain('clientes/editar-aprovado')
    expect(lista).toContain('clientes/campo:comissao') // não estava bloqueado: continua liberado
    expect(lista).not.toContain('clientes/campo:link-cartao')
    expect(lista).toContain('orcamentos/finalizar') // fechar pedido dependia só de Criar no servidor
    expect(lista).not.toContain('orcamentos/receber')
    expect(lista).not.toContain('orcamentos/edit')
    expect(lista).toContain('produtos/ver')
    expect(lista).not.toContain('produtos/edit')
  })

  it('gravar acesso de cargo guarda só o administrador e a lista normalizada', () => {
    expect(acessoParaGravar({ administrador: true, paginas: ['clientes'] })).toEqual({ administrador: true, permitidas: [] })
    expect(acessoParaGravar({ permitidas: ['clientes/create', 'clientes/ver'] })).toEqual({ administrador: false, permitidas: ['clientes/ver', 'clientes/create'] })
    // Corpo antigo (sem a lista) também é aceito: converte o que está marcado.
    expect(acessoParaGravar({ paginas: ['clientes'], permissoes: ['clientes:view'], bloqueios: [] }).permitidas).toContain('clientes/ver')
    // Leitura de um cargo novo e de um antigo dão o mesmo formato.
    expect(acessoDetalhadoDoCargo({ permitidas: ['clientes/ver'] }).paginas).toEqual(['clientes'])
    expect(acessoDetalhadoDoCargo({ paginas: ['clientes'], permissoes: [], bloqueios: [] }).paginas).toEqual(['clientes'])
  })

  it('mudar a lista do cargo é mudança de acesso (só o Administrador)', () => {
    const cargo = { id: 'c1', acesso: { administrador: false, permitidas: ['clientes/ver'] } }
    expect(alteraAcesso('cargos', { acesso: { administrador: false, permitidas: ['clientes/ver', 'clientes/create'] } }, cargo)).toBe(true)
    expect(alteraAcesso('cargos', { acesso: { administrador: false, permitidas: ['clientes/ver'] } }, cargo)).toBe(false)
  })
})

describe('servidor confere cada caixa', () => {
  const perfilDe = (permitidas: string[]) => {
    const d = detalhadoDasPermitidas(permitidas)
    return { ehAdmin: false, paginas: d.paginas, permissoes: d.permissoes, bloqueios: d.bloqueios }
  }

  it('rota sem regra: ler segue livre, gravar só o Administrador', () => {
    const p = perfilDe(['clientes/ver'])
    expect(autorizarRota(p, 'GET', ['rota-que-nao-existe'])).toBe('')
    expect(autorizarRota(p, 'POST', ['rota-que-nao-existe'])).toMatch(/só o Administrador/)
    expect(autorizarRota({ ...p, ehAdmin: true }, 'POST', ['rota-que-nao-existe'])).toBe('')
    // Rotas que conferem por conta própria continuam passando para o tratamento delas.
    expect(autorizarRota(p, 'POST', ['agente-claude'])).toBe('')
  })

  it('promoções e metas de vendas: gravar é de Configurações', () => {
    expect(autorizarRota(perfilDe(['orcamentos/ver', 'orcamentos/create']), 'POST', ['promocoes'])).toMatch(/configuracoes:create/)
    expect(autorizarRota(perfilDe(['configuracoes/ver', 'configuracoes/create', 'configuracoes/area-vendas']), 'POST', ['promocoes'])).toBe('')
    // Sem a aba Vendas, não grava promoção mesmo com "Criar" em Configurações.
    expect(autorizarRota(perfilDe(['configuracoes/ver', 'configuracoes/create']), 'POST', ['promocoes'])).toMatch(/Aba Vendas/)
    expect(autorizarRota(perfilDe(['orcamentos/ver']), 'GET', ['promocoes'])).toBe('')
  })

  it('caixa: com a tela, mas sem "Receber pagamento", não recebe como caixa', () => {
    expect(operaCaixa(perfilDe(['receber-pagamento/ver', 'receber-pagamento/create']))).toBe(true)
    // "Criar" em Orçamentos dá vendas:create, mas não liga o caixa.
    expect(operaCaixa(perfilDe(['receber-pagamento/ver', 'orcamentos/ver', 'orcamentos/create']))).toBe(false)
    expect(operaCaixa(perfilDe(['orcamentos/ver', 'orcamentos/create']))).toBe(false)
  })

  it('"Só consulta" vale em Confirmar devolução, Entregas e Sugestão de compras', () => {
    const consulta = perfilDe(['confirmar-devolucao/ver', 'entregas/ver', 'sugestao-compras/ver', 'pedidos-compra/ver', 'pedidos-compra/create'])
    expect(autorizarRota(consulta, 'POST', ['devolucoes-venda', 'd1', 'receber'])).toMatch(/Dar baixa na devolução/)
    expect(autorizarRota(consulta, 'POST', ['pedidos-venda', 'p1', 'saida-estoque'])).toMatch(/saída do estoque/)
    // Gerar pedido pela sugestão depende de "Alterar": sem ele, a caixa nem fica liberada.
    expect(autorizarRota(consulta, 'POST', ['sugestao-compras', 'pedido'])).toMatch(/Gerar pedido de compra pela sugestão/)
    const alterar = perfilDe([
      'confirmar-devolucao/ver',
      'confirmar-devolucao/edit',
      'confirmar-devolucao/baixa',
      'entregas/ver',
      'entregas/edit',
      'entregas/saida',
    ])
    expect(autorizarRota(alterar, 'POST', ['devolucoes-venda', 'd1', 'receber'])).toBe('')
    expect(autorizarRota(alterar, 'POST', ['pedidos-venda', 'p1', 'saida-estoque'])).toBe('')
  })

  it('aprovar cliente é só da tela Aprovação de clientes', () => {
    expect(autorizarRota(perfilDe(['clientes/ver', 'clientes/edit']), 'PATCH', ['clientes', 'c1', 'aprovacao'])).toMatch(/clientes:approve/)
    expect(autorizarRota(perfilDe(['clientes-aprovacao/ver', 'clientes-aprovacao/approve']), 'PATCH', ['clientes', 'c1', 'aprovacao'])).toBe('')
  })

  it('fechar pedido: Criar e a caixa "Fechar pedido"', () => {
    expect(autorizarRota(perfilDe(['orcamentos/ver', 'orcamentos/create']), 'POST', ['orcamentos', 'o1', 'finalizar'])).toMatch(/Fechar pedido/)
    expect(autorizarRota(perfilDe(['orcamentos/ver', 'orcamentos/create', 'orcamentos/finalizar']), 'POST', ['orcamentos', 'o1', 'finalizar'])).toBe('')
  })
})

describe('editar a lista na tela do cargo', () => {
  it('ligar um detalhe liga também "ver" e a ação de que depende', () => {
    expect(ligarPermitida([], tela('orcamentos'), 'finalizar')).toEqual(['orcamentos/ver', 'orcamentos/create', 'orcamentos/finalizar'])
    // Com lista de dependências (criar ou editar), liga a primeira só se nenhuma estiver ligada.
    expect(ligarPermitida(['clientes/ver', 'clientes/edit'], tela('clientes'), 'campo:comissao')).toEqual(['clientes/ver', 'clientes/edit', 'clientes/campo:comissao'])
    expect(ligarPermitida([], tela('clientes'), 'campo:comissao')).toEqual(['clientes/ver', 'clientes/create', 'clientes/campo:comissao'])
  })

  it('desligar a ação tira os detalhes que dependiam dela; desligar "ver" tira a tela inteira', () => {
    const lista = ['orcamentos/ver', 'orcamentos/create', 'orcamentos/finalizar', 'orcamentos/enviar']
    expect(dependentesDaAcao(lista, tela('orcamentos'), 'create')).toEqual(['Fechar pedido'])
    expect(desligarPermitida(lista, tela('orcamentos'), 'create')).toEqual(['orcamentos/ver', 'orcamentos/enviar'])
    expect(desligarPermitida([...lista, 'clientes/ver'], tela('orcamentos'), 'ver')).toEqual(['clientes/ver'])
  })

  it('atalhos valem só para as telas do grupo', () => {
    const grupo = [tela('contas-a-pagar'), tela('contas-a-receber')]
    const base = ['clientes/ver', 'contas-a-pagar/ver', 'contas-a-pagar/delete']
    expect(aplicarAtalho(base, grupo, 'nenhum')).toEqual(['clientes/ver'])
    expect(aplicarAtalho(base, grupo, 'consulta')).toEqual(['clientes/ver', 'contas-a-pagar/ver', 'contas-a-receber/ver'])
    const operador = aplicarAtalho(base, grupo, 'operador')
    expect(operador).toContain('contas-a-pagar/edit')
    expect(operador).not.toContain('contas-a-pagar/delete')
    expect(operador).not.toContain('contas-a-pagar/baixar')
    expect(aplicarAtalho(base, grupo, 'tudo')).toContain('contas-a-receber/estornar')
  })

  it('diferença e resumo escrevem o que muda e o que o cargo pode', () => {
    const d = diferencaPermitidas(['clientes/ver', 'clientes/create'], ['clientes/ver', 'produtos/ver'])
    expect(d.ganha).toEqual(['Produtos: abrir a tela'])
    expect(d.perde).toEqual(['Clientes: Criar'])
    const r = resumoPermitidas(['clientes/ver', 'clientes/create'])
    expect(r).toHaveLength(1)
    expect(r[0].pode).toEqual(['Criar'])
    expect(r[0].fora).toContain('Editar cliente já aprovado')
  })
})