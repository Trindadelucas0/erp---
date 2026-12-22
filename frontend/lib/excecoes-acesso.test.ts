import { describe, expect, it } from 'vitest'
import { acessoEfetivo } from './acessos'
import { aplicarExcecoes, quemPode, situacaoExcecao, validarExcecaoNova, type ExcecaoAcesso } from './excecoes-acesso'
import { converterExtrasEmExcecoes, linhasDaMudancaDoCargo, tratarExcecoes } from './servidor/excecoes-acesso'
import type { Banco } from './servidor/banco-json'

const HOJE = '2026-12-13'
const exc = (p: Partial<ExcecaoAcesso>): ExcecaoAcesso => ({
  id: 'e1',
  tipo: 'conceder',
  tela: 'receber-pagamento',
  itens: ['create'],
  motivo: 'cobrir férias do caixa',
  validaAte: null,
  criadaEm: '2026-12-01T10:00:00.000Z',
  criadaPor: 'Admin',
  ...p,
})
const vendedor = { id: 'c-v', nome: 'Vendedor', acesso: { administrador: false, permitidas: ['orcamentos/ver', 'orcamentos/create', 'orcamentos/finalizar'] } }

describe('exceções de acesso', () => {
  it('dar a mais liga a tela e o que a ação exige; tirar vale mais que dar', () => {
    expect(aplicarExcecoes(vendedor.acesso.permitidas, [exc({})], HOJE)).toEqual([
      'orcamentos/ver',
      'orcamentos/create',
      'orcamentos/finalizar',
      'receber-pagamento/ver',
      'receber-pagamento/create',
    ])
    const tira = exc({ id: 'e2', tipo: 'retirar', tela: 'orcamentos', itens: ['create'] })
    expect(aplicarExcecoes(vendedor.acesso.permitidas, [tira], HOJE)).toEqual(['orcamentos/ver'])
    const daETira = [exc({ tela: 'orcamentos', itens: ['delete'] }), exc({ id: 'e3', tipo: 'retirar', tela: 'orcamentos', itens: ['delete'] })]
    expect(aplicarExcecoes(vendedor.acesso.permitidas, daETira, HOJE)).not.toContain('orcamentos/delete')
  })

  it('vencida ou encerrada não vale mais (o dia de fim ainda vale)', () => {
    expect(situacaoExcecao(exc({ validaAte: HOJE }), HOJE)).toBe('vale')
    expect(situacaoExcecao(exc({ validaAte: '2026-12-12' }), HOJE)).toBe('vencida')
    expect(situacaoExcecao(exc({ encerradaEm: '2026-12-10T00:00:00Z' }), HOJE)).toBe('encerrada')
    expect(aplicarExcecoes(vendedor.acesso.permitidas, [exc({ validaAte: '2026-12-12' })], HOJE)).not.toContain('receber-pagamento/ver')
  })

  it('o acesso efetivo (o que o servidor confere) já sai com as exceções', () => {
    const efetivo = acessoEfetivo(vendedor, { acesso: { habilitado: true, paginasExtras: [], permissoesExtras: [], excecoes: [exc({})] } }, HOJE)
    expect(efetivo.paginas).toContain('receber-pagamento')
    expect(efetivo.permissoes).toContain('vendas:create')
    const semCriar = acessoEfetivo(vendedor, { acesso: { habilitado: true, paginasExtras: [], permissoesExtras: [], excecoes: [exc({ tipo: 'retirar', tela: 'orcamentos', itens: ['create'] })] } }, HOJE)
    expect(semCriar.permissoes).not.toContain('vendas:create')
    expect(semCriar.bloqueios).toContain('orcamentos/finalizar')
    // Administrador: exceções não se aplicam.
    const admin = acessoEfetivo({ acesso: { administrador: true } }, { acesso: { excecoes: [exc({ tipo: 'retirar', tela: 'orcamentos', itens: ['ver'] })] } }, HOJE)
    expect(admin.administrador).toBe(true)
  })

  it('exceção nova precisa de tela, item, motivo e data válida', () => {
    expect(validarExcecaoNova({ tipo: 'conceder', tela: 'orcamentos', itens: ['create'], motivo: 'abc' }, HOJE)).toEqual({ erro: expect.stringMatching(/motivo/) })
    expect(validarExcecaoNova({ tipo: 'conceder', tela: 'orcamentos', itens: ['inventado'], motivo: 'cobrir férias' }, HOJE)).toEqual({ erro: expect.stringMatching(/item/) })
    expect(validarExcecaoNova({ tipo: 'conceder', tela: 'orcamentos', itens: ['create'], motivo: 'cobrir férias', validaAte: '2026-12-01' }, HOJE)).toEqual({ erro: expect.stringMatching(/antes de hoje/) })
    expect(validarExcecaoNova({ tipo: 'retirar', tela: 'orcamentos', itens: ['finalizar', 'ver'], motivo: 'cobrir férias' }, HOJE)).toEqual({
      excecao: { tipo: 'retirar', tela: 'orcamentos', itens: ['ver', 'finalizar'], motivo: 'cobrir férias', validaAte: null },
    })
  })

  it('"Quem pode…?" mostra cargo, pessoa por exceção e quem perdeu por exceção', () => {
    const pessoas = [
      { id: 'p1', nome: 'Ana', cargoId: 'c-v', acesso: { habilitado: true, excecoes: [] } },
      { id: 'p2', nome: 'Bia', cargoId: 'c-v', acesso: { habilitado: true, excecoes: [exc({ validaAte: '2027-01-20' })] } },
      { id: 'p3', nome: 'Caio', cargoId: 'c-v', acesso: { habilitado: true, excecoes: [exc({ tipo: 'retirar', tela: 'orcamentos', itens: ['create'] })] } },
      { id: 'p4', nome: 'Davi', cargoId: 'c-v', acesso: { habilitado: false } },
    ]
    const caixa = quemPode('receber-pagamento/create', [vendedor], pessoas, HOJE)
    expect(caixa.cargos).toEqual([])
    expect(caixa.pessoas).toEqual([{ id: 'p2', nome: 'Bia', cargo: 'Vendedor', como: 'por exceção até 20/01/2027' }])
    const criar = quemPode('orcamentos/create', [vendedor], pessoas, HOJE)
    expect(criar.pessoas.map((p) => p.nome)).toEqual(['Ana', 'Bia'])
    expect(criar.semPorExcecao.map((p) => p.nome)).toEqual(['Caio'])
  })
})

describe('servidor: exceções e histórico', () => {
  const autor = { id: 'adm', nome: 'Administrador' }

  it('criar e encerrar exceção grava quem fez e o histórico', () => {
    const banco = { funcionarios: [{ id: 'p1', nome: 'Ana', cargoId: 'c-v', acesso: { habilitado: true } }], cargos: [vendedor] } as unknown as Banco
    const r = tratarExcecoes(banco, 'POST', ['funcionarios', 'p1', 'excecoes'], { tipo: 'conceder', tela: 'receber-pagamento', itens: ['create'], motivo: 'cobrir férias do caixa' }, autor)
    expect(r.status).toBe(201)
    const id = (r.corpo as { excecao: ExcecaoAcesso }).excecao.id
    expect((r.corpo as { excecao: ExcecaoAcesso }).excecao.criadaPor).toBe('Administrador')
    const fim = tratarExcecoes(banco, 'DELETE', ['funcionarios', 'p1', 'excecoes', id], {}, autor)
    expect(fim.status).toBe(200)
    expect((fim.corpo as { excecao: ExcecaoAcesso }).excecao.encerradaPor).toBe('Administrador')
    const historico = (banco as unknown as { historicoAcessos: { linhas: string[]; cargoId: string }[] }).historicoAcessos
    expect(historico).toHaveLength(2)
    expect(historico[0].cargoId).toBe('c-v')
    expect(historico[0].linhas[0]).toMatch(/Receber pagamento.*Motivo: cobrir férias do caixa/)
    expect(tratarExcecoes(banco, 'POST', ['funcionarios', 'p1', 'excecoes'], { tipo: 'conceder', tela: 'x', itens: [], motivo: '' }, autor).status).toBe(400)
  })

  it('histórico do cargo escreve o que passou a poder e deixou de poder', () => {
    const linhas = linhasDaMudancaDoCargo(vendedor as never, { acesso: { administrador: false, permitidas: ['orcamentos/ver', 'clientes/ver'] }, descontoMaximo: 5 })
    expect(linhas).toEqual([
      'Passou a poder: Clientes: abrir a tela.',
      'Deixou de poder: Orçamentos: Criar; Orçamentos: Fechar pedido.',
      expect.stringMatching(/^Desconto máximo: de .* para .*5/),
    ])
    expect(linhasDaMudancaDoCargo(vendedor as never, { nome: 'Vendedor', acesso: vendedor.acesso })).toEqual([])
    expect(linhasDaMudancaDoCargo(vendedor as never, { telaInicial: null })).toEqual([])
    expect(linhasDaMudancaDoCargo(vendedor as never, { telaInicial: 'relatorio-vendas' })).toEqual(['Primeira tela ao entrar: de "Padrão do sistema" para "Relatório: Vendas".'])
  })

  it('acessos extras antigos viram exceções sem ganhar nem perder acesso', () => {
    const pessoa = { id: 'p1', nome: 'Ana', cargoId: 'c-v', acesso: { habilitado: true, paginasExtras: ['clientes'], permissoesExtras: ['clientes:view', 'clientes:create', 'clientes/create'], detalhado: true } }
    const antes = acessoEfetivo(vendedor, pessoa, HOJE)
    const banco = { funcionarios: [pessoa], cargos: [vendedor] } as unknown as Banco
    expect(converterExtrasEmExcecoes(banco)).toBe(true)
    const convertida = (banco.funcionarios as unknown as (typeof pessoa & { acesso: { excecoes: ExcecaoAcesso[] } })[])[0]
    expect(convertida.acesso.paginasExtras).toEqual([])
    expect(convertida.acesso.excecoes).toHaveLength(1)
    expect(convertida.acesso.excecoes[0]).toMatchObject({ tipo: 'conceder', tela: 'clientes', itens: ['ver', 'create'], validaAte: null })
    const depois = acessoEfetivo(vendedor, convertida, HOJE)
    expect(depois.paginas.sort()).toEqual(antes.paginas.sort())
    expect([...(depois.bloqueios ?? [])].sort()).toEqual([...(antes.bloqueios ?? [])].sort())
    expect(converterExtrasEmExcecoes(banco)).toBe(false)
  })
})
