// @vitest-environment node
/**
 * Correções da revisão (RH, conciliação bancária, WMS, pendências e compras), conferidas pelo
 * mesmo caminho que a tela usa, num banco de teste em pasta temporária.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const agora = new Date().toISOString()
const hoje = agora.slice(0, 10)
const CPF_EX = '52998224725'
const CPF_ATIVO = '11144477735'

function bancoDeTeste() {
  return {
    usuarios: [],
    papeis: [],
    contasBancariasPessoas: {},
    ncms: [],
    empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
    clientes: [{ id: 'cli-pend', nome: 'Cliente Pendente', statusAprovacao: 'pendente' }],
    cargos: [
      { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
      { id: 'cg-aux', nome: 'Auxiliar', acesso: { administrador: false, paginas: [], permissoes: [] } },
    ],
    funcionarios: [
      { id: 'adm', nome: 'Admin', cargoId: 'cg-admin', ativo: true, acesso: { habilitado: true } },
      { id: 'func1', nome: 'Ana Ativa', cpf: CPF_ATIVO, cargoId: 'cg-aux', ativo: true, dataAdmissao: '2026-01-05' },
      { id: 'ex1', nome: 'Edu Ex', cpf: CPF_EX, cargoId: 'cg-aux', ativo: true, dataAdmissao: '2024-01-02', dataDesligamento: '2025-06-30' },
      { id: 'ext1', nome: 'Paulo Prestador', cargoId: 'cg-aux', ativo: true, externo: true, dataAdmissao: '2026-01-05' },
      { id: 'sem1', nome: 'Sara Sem Data', cargoId: 'cg-aux', ativo: true },
    ],
    sessoes: { 'tk-adm': { pessoaId: 'adm', criadaEm: agora } },
    jornadas: [],
    regrasSalario: [],
    registrosPonto: [],
    ferias: [],
    admissoes: [],
    contracheques: [
      { id: 'cc-fechado', competencia: '2026-10', funcionarioId: 'func1', funcionarioNome: 'Ana Ativa', status: 'fechado', liquido: 1000, avisos: [], proventos: [], descontos: [] },
    ],
    contas: [{ id: 'banco1', nome: 'Banco teste', tipo: 'bancaria' }],
    planosFinanceiros: [{ id: 'pl-desp', codigo: '2', nome: 'Despesas', tipo: 'despesa' }],
    contasAReceber: [],
    contasAPagar: [
      {
        id: 'cp-conc',
        codigo: 'CP00001',
        status: 'pago',
        valorTotal: 80,
        valorLiquido: 80,
        saldoDevedor: 0,
        valorPagoPrincipal: 80,
        vencimento: hoje,
        baixas: [{ id: 'bx1', pagoEm: hoje, valorPrincipal: 80, valorJuros: 0, valorMulta: 0, valorDesconto: 0, valorTotalPago: 80, canceladaEm: null, conta: { id: 'banco1', nome: 'Banco teste' }, createdAt: agora }],
      },
    ],
    movimentacoesFinanceiras: [{ id: 'mv1', tipo: 'saida', contaId: 'banco1', valor: 80, data: hoje, descricao: 'Baixa CP00001', origem: 'contas-a-pagar', origemId: 'bx1', conciliacaoId: 'cc1', conciliada: true }],
    conciliacoesBancarias: [{ id: 'cc1', contaEmpresaId: 'banco1', linhaIds: ['l1'], movimentoIds: ['mv1'], valor: -80 }],
    extratosBancarios: [
      { id: 'ex-conc', contaEmpresaId: 'banco1', arquivo: 'conciliado.csv', origem: 'csv', linhas: 1, importadoEm: agora },
      { id: 'ex-tarifa', contaEmpresaId: 'banco1', arquivo: 'tarifa.csv', origem: 'csv', linhas: 1, importadoEm: agora },
      { id: 'ex-errado', contaEmpresaId: 'banco1', arquivo: 'conta-errada.csv', origem: 'csv', linhas: 1, importadoEm: agora },
    ],
    linhasExtrato: [
      { id: 'l1', extratoId: 'ex-conc', contaEmpresaId: 'banco1', data: hoje, historico: 'PAGTO', valor: -80, conciliacaoId: 'cc1', chave: 'a#1' },
      { id: 'l2', extratoId: 'ex-tarifa', contaEmpresaId: 'banco1', data: hoje, historico: 'TARIFA', valor: -12.5, conciliacaoId: null, chave: 'b#1' },
      { id: 'l3', extratoId: 'ex-errado', contaEmpresaId: 'banco1', data: hoje, historico: 'OUTRA', valor: 30, conciliacaoId: null, chave: 'c#1' },
    ],
  }
}

async function chamar(metodo: string, caminho: string, corpo?: unknown) {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: 'Bearer tk-adm', 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('/').filter(Boolean) }) })
  const json = (await resposta.json().catch(() => null)) as Record<string, unknown> | null
  return { status: resposta.status, json: json ?? {} }
}

const lerColecao = (colecao: string) => (JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8'))[colecao] ?? []) as Record<string, unknown>[]
const noBanco = (colecao: string, id: string) => lerColecao(colecao).find((r) => r.id === id)

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-revisao-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('aprovação de cadastro', () => {
  it('aprova com os dados corrigidos, mas o id enviado no corpo é ignorado', async () => {
    const r = await chamar('PATCH', '/clientes/cli-pend/aprovacao', { id: 'outro-id', nome: 'Cliente Corrigido' })
    expect(r.status).toBe(200)
    expect(noBanco('clientes', 'cli-pend')).toMatchObject({ id: 'cli-pend', nome: 'Cliente Corrigido', statusAprovacao: 'ativo' })
    expect(noBanco('clientes', 'outro-id')).toBeUndefined()
  })
})

describe('RH — contracheque fechado', () => {
  it('não se altera nem se exclui, e a situação não muda pelo cadastro genérico', async () => {
    const alterar = await chamar('PUT', '/contracheques/cc-fechado', { liquido: 9999 })
    expect(alterar.status).toBe(409)
    expect(String(alterar.json.mensagem)).toMatch(/fechado não pode ser alterado/i)
    expect((await chamar('DELETE', '/contracheques/cc-fechado')).status).toBe(409)
    expect((await chamar('PUT', '/contracheques/cc-fechado', { status: 'rascunho' })).status).toBe(400)
    expect(noBanco('contracheques', 'cc-fechado')).toMatchObject({ status: 'fechado', liquido: 1000 })
  })

  it('o ponto do mês fechado não é ajustado', async () => {
    const r = await chamar('POST', '/registros-ponto/ajustar', { funcionarioId: 'func1', data: '2026-10-15', batidas: ['08:00'], motivo: 'esqueceu' })
    expect(r.status).toBe(409)
    expect(String(r.json.mensagem)).toMatch(/contracheque de 10\/2026.*fechado/)
    expect(lerColecao('registrosPonto')).toHaveLength(0)
  })

  it('reabrir exige motivo e registra quem reabriu; fechar de novo registra quem fechou', async () => {
    expect((await chamar('POST', '/contracheques/cc-fechado/reabrir', {})).status).toBe(400)
    expect((await chamar('POST', '/contracheques/cc-fechado/reabrir', { motivo: 'faltou a comissão' })).status).toBe(200)
    const reaberto = noBanco('contracheques', 'cc-fechado')!
    expect(reaberto.status).toBe('rascunho')
    expect(reaberto.reaberturas).toMatchObject([{ motivo: 'faltou a comissão', por: 'Admin' }])
    expect((await chamar('POST', '/contracheques/cc-fechado/reabrir', { motivo: 'de novo' })).status).toBe(409)
    expect((await chamar('POST', '/contracheques/cc-fechado/fechar', {})).status).toBe(200)
    expect(noBanco('contracheques', 'cc-fechado')).toMatchObject({ status: 'fechado', fechadoPor: 'Admin' })
  })
})

describe('RH — geração da folha, férias e recontratação', () => {
  it('externo não entra na folha e quem está sem data de admissão é avisado', async () => {
    const r = await chamar('POST', '/contracheques/gerar', { competencia: '2026-11' })
    expect(r.status).toBe(200)
    expect(r.json.semAdmissao).toEqual(['Admin', 'Sara Sem Data'])
    const gerados = lerColecao('contracheques').filter((c) => c.competencia === '2026-11').map((c) => c.funcionarioId)
    expect(gerados).toEqual(['func1'])
  })

  it('férias: o servidor recusa menos de 5 dias e períodos sobrepostos', async () => {
    const base = { funcionarioId: 'func1', periodoAquisitivoInicio: '2026-01-05', abonoDias: 0 }
    const curta = await chamar('POST', '/ferias', { ...base, inicio: '2027-02-01', dias: 3 })
    expect(curta.status).toBe(400)
    expect(String(curta.json.mensagem)).toMatch(/pelo menos 5 dias/)
    expect((await chamar('POST', '/ferias', { ...base, inicio: '2027-02-01', dias: 14 })).status).toBeLessThan(300)
    const sobreposta = await chamar('POST', '/ferias', { ...base, inicio: '2027-02-08', dias: 10 })
    expect(sobreposta.status).toBe(400)
    expect(String(sobreposta.json.mensagem)).toMatch(/Conflita com as férias/)
    expect(lerColecao('ferias')).toHaveLength(1)
  })

  it('ex-funcionário pode ser recontratado; quem está em vigor, não', async () => {
    const ativo = await chamar('POST', '/admissoes/gerar-link', { cpf: CPF_ATIVO, cargoId: 'cg-aux' })
    expect(ativo.status).toBeGreaterThanOrEqual(400)
    expect(String(ativo.json.mensagem)).toMatch(/vínculo em vigor/)
    expect((await chamar('POST', '/admissoes/gerar-link', { cpf: CPF_EX, cargoId: 'cg-aux' })).status).toBeLessThan(300)
    expect(lerColecao('admissoes')).toHaveLength(1)
  })
})

describe('conciliação bancária', () => {
  it('baixa conciliada não é estornada sem desvincular', async () => {
    const { emitirConfirmacao } = await import('@/lib/servidor/confirmacao-senha')
    const req = new NextRequest('http://localhost/api/contas-a-pagar/baixas/bx1/cancelar', {
      method: 'POST',
      headers: { authorization: 'Bearer tk-adm', 'content-type': 'application/json', 'x-confirmacao-senha': emitirConfirmacao('adm').token },
      body: '{}',
    })
    const resposta = await tratar(req, { params: Promise.resolve({ rota: ['contas-a-pagar', 'baixas', 'bx1', 'cancelar'] }) })
    expect(resposta.status).toBe(409)
    expect(String(((await resposta.json()) as { mensagem: string }).mensagem)).toMatch(/já foi conciliada/)
    expect(noBanco('contasAPagar', 'cp-conc')!.status).toBe('pago')
  })

  it('lançamento nascido de uma linha do extrato já sai conciliado (e confere o valor)', async () => {
    const corpo = { direcao: 'saida', planoFinanceiroId: 'pl-desp', data: hoje, historico: 'Tarifa', contaEmpresaId: 'banco1', linhaId: 'l2' }
    const errado = await chamar('POST', '/conciliacao-bancaria/lancamentos', { ...corpo, valor: 10 })
    expect(errado.status).toBe(409)
    expect(lerColecao('contasAPagar')).toHaveLength(1)
    const certo = await chamar('POST', '/conciliacao-bancaria/lancamentos', { ...corpo, valor: 12.5 })
    expect(certo.status).toBe(201)
    expect(noBanco('linhasExtrato', 'l2')!.conciliacaoId).toBe(certo.json.conciliacaoId)
    expect(certo.json.conciliacaoId).toBeTruthy()
  })

  it('extrato só é excluído enquanto nenhuma linha dele está conciliada', async () => {
    const preso = await chamar('DELETE', '/conciliacao-bancaria/extratos/ex-conc')
    expect(preso.status).toBe(409)
    expect(String(preso.json.mensagem)).toMatch(/1 linha\(s\) conciliada/)
    expect((await chamar('DELETE', '/conciliacao-bancaria/extratos/ex-errado')).status).toBe(200)
    expect(noBanco('extratosBancarios', 'ex-errado')).toBeUndefined()
    expect(noBanco('linhasExtrato', 'l3')).toBeUndefined()
    expect(noBanco('linhasExtrato', 'l1')).toBeDefined()
  })
})

describe('WMS por endereço', () => {
  const usuario = { id: 'u1', nome: 'Conferente' } as Registro
  const banco = (): Banco =>
    ({
      produtos: [{ id: 'pa', nomeVenda: 'Tinta', sku: 'TIN-1', unidade: 'UN', estoque: 100 }],
      saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'A-01', quantidade: 10 }],
      requisicoes: [],
      movimentosEndereco: [],
      movimentosEstoque: [],
      enderecosWms: [],
      pedidosVenda: [],
    }) as unknown as Banco

  it('a diferença da contagem espera o supervisor e só então ajusta o estoque total', async () => {
    const { aoConcluirRequisicaoEndereco, tratarEstoqueEnderecos, ErroEndereco } = await import('./estoque-enderecos')
    const b = banco()
    aoConcluirRequisicaoEndereco(b, { id: 'r1', numero: 5, tipoOperacao: 'inventario', produtoId: 'pa', origemCodigo: 'A-01', qtdExecutada: 7 }, usuario)
    const [ajuste] = b.ajustesInventario as Registro[]
    expect(ajuste).toMatchObject({ produtoId: 'pa', endereco: 'A-01', diferenca: -3, status: 'pendente', requisicoes: [5] })
    expect((b.saldosEndereco as Registro[])[0].quantidade).toBe(7)
    expect((b.produtos as Registro[])[0].estoque).toBe(100)
    const rota = ['estoque-enderecos', 'ajustes-inventario', String(ajuste.id), 'aprovar']
    expect(() => tratarEstoqueEnderecos(b, 'POST', rota, new URLSearchParams(), {}, usuario)).toThrow(ErroEndereco)
    tratarEstoqueEnderecos(b, 'POST', rota, new URLSearchParams(), {}, usuario, { supervisor: true })
    expect((b.produtos as Registro[])[0].estoque).toBe(97)
    expect(ajuste).toMatchObject({ status: 'aprovado', decididoPor: 'Conferente' })
    expect((b.movimentosEstoque as Registro[])[0]).toMatchObject({ tipoMovimento: 'ajuste', quantidade: -3, origem: 'inventario' })
  })

  it('dispensar pede motivo e não mexe no estoque; recontagem que volta ao saldo some com a pendência', async () => {
    const { aoConcluirRequisicaoEndereco, tratarEstoqueEnderecos } = await import('./estoque-enderecos')
    const b = banco()
    const contar = (numero: number, qtd: number) =>
      aoConcluirRequisicaoEndereco(b, { id: `r${numero}`, numero, tipoOperacao: 'inventario', produtoId: 'pa', origemCodigo: 'A-01', qtdExecutada: qtd }, usuario)
    contar(1, 12)
    contar(2, 10)
    expect(b.ajustesInventario).toHaveLength(0)
    contar(3, 12)
    const [ajuste] = b.ajustesInventario as Registro[]
    const rota = ['estoque-enderecos', 'ajustes-inventario', String(ajuste.id), 'dispensar']
    expect(() => tratarEstoqueEnderecos(b, 'POST', rota, new URLSearchParams(), {}, usuario, { supervisor: true })).toThrow(/Informe por que/)
    tratarEstoqueEnderecos(b, 'POST', rota, new URLSearchParams(), { motivo: 'estava sem endereço' }, usuario, { supervisor: true })
    expect(ajuste).toMatchObject({ status: 'dispensado', motivo: 'estava sem endereço' })
    expect((b.produtos as Registro[])[0].estoque).toBe(100)
  })

  it('saída maior que o saldo zera o endereço e cria a contagem dele', async () => {
    const { moverSaldo } = await import('./estoque-enderecos')
    const b = banco()
    expect(moverSaldo(b, 'pa', 'A-01', -15, 'Saída para B-02', usuario)).toBe(0)
    expect(b.requisicoes as Registro[]).toMatchObject([{ tipoOperacao: 'inventario', produtoId: 'pa', origemCodigo: 'A-01', status: 'disponivel' }])
    // Outra saída a mais não cria uma segunda contagem do mesmo endereço.
    moverSaldo(b, 'pa', 'A-01', -1, 'Saída', usuario)
    expect(b.requisicoes).toHaveLength(1)
  })
})

describe('pendências novas', () => {
  it('título pago em parte, admissão, falta, conferência, entrega sem data, inventário e compra atrasada', async () => {
    const { calcularPendencias } = await import('./pendencias')
    const b = {
      parametrosVendas: { horasEsperaPagamento: 48 },
      contasAPagar: [{ id: 'cp1', codigo: 'CP00001', status: 'parcial', vencimento: '2026-12-01', valorTotal: 100, saldoDevedor: 40, pessoa: { nome: 'Fornecedor A' } }],
      contasAReceber: [],
      clientes: [],
      admissoes: [{ id: 'a1', nome: 'Novo Contratado', status: 'em_conferencia' }, { id: 'a2', nome: 'Outro', status: 'aguardando_contratado' }],
      pedidosVenda: [
        { id: 'pv1', numero: 1, clienteNome: 'Cliente A', status: 'em_separacao', prazoEntrega: 'no_ato' },
        { id: 'pv2', numero: 2, clienteNome: 'Cliente B', status: 'aguardando_separacao', prazoEntrega: 'entregar' },
        { id: 'pv3', numero: 3, clienteNome: 'Cliente C', status: 'aguardando_separacao', prazoEntrega: 'entregar', agendamento: { data: '2026-12-10' } },
        { id: 'pv4', numero: 4, clienteNome: 'Cliente D', status: 'aguardando_pagamento', data: '2026-12-05', createdAt: new Date('2026-12-05T20:00:00').toISOString() },
        { id: 'pv5', numero: 5, clienteNome: 'Cliente E', status: 'aguardando_pagamento', data: '2026-12-07', createdAt: new Date('2026-12-07T10:00:00').toISOString() },
      ],
      pedidosCompra: [
        { id: 'pc1', numero: 7, status: 'aprovado', fornecedorNome: 'Fornecedor A', previsaoEntrega: '2026-12-01' },
        { id: 'pc2', numero: 8, status: 'aprovado', fornecedorNome: 'Fornecedor B', previsaoEntrega: '2026-12-20' },
        { id: 'pc3', numero: 9, status: 'recebido', fornecedorNome: 'Fornecedor C', previsaoEntrega: '2026-12-01' },
      ],
      recebimentosCompra: [],
      devolucoesVenda: [],
      requisicoes: [{ id: 'q1', tipoOperacao: 'separacao', status: 'falta', pedidoVendaId: 'pv1', createdAt: agora }],
      missoesSeparacao: [{ id: 'm1', numero: 3, conferencia: { status: 'divergente' } }, { id: 'm2', numero: 4, conferencia: { status: 'pendente' } }],
      ajustesInventario: [{ id: 'aj1', produtoId: 'p1', endereco: 'A-01', diferenca: -2, status: 'pendente' }],
      produtos: [],
      saldosEndereco: [],
      enderecosWms: [],
      movimentosEstoque: [],
      notasFiscais: [],
    } as unknown as Banco
    const itens = calcularPendencias(b, new Date('2026-12-07T15:00:00'))
    const porId = Object.fromEntries(itens.map((i) => [i.id, i]))
    expect(porId['conta_pagar-cp1']).toMatchObject({ tipo: 'conta_pagar_vencida' })
    expect(porId['conta_pagar-cp1'].descricao).toMatch(/Falta R\$\s?40,00 de R\$\s?100,00/)
    expect(porId['admissao-a1']).toMatchObject({ setor: 'rh', telas: ['contratacao'] })
    expect(porId['admissao-a2']).toBeUndefined()
    expect(porId['falta-separacao-pv1'].descricao).toMatch(/1 item\(ns\) em falta/)
    expect(porId['conferencia-divergente-m1']).toBeDefined()
    expect(porId['conferencia-divergente-m2']).toBeUndefined()
    expect(porId['entrega-sem-data-pv2']).toBeDefined()
    expect(porId['entrega-sem-data-pv3']).toBeUndefined()
    // Prazo de 5 dias: o pedido de 03/12 volta a orçamento em 09/12 (avisa 2 dias antes); o de hoje ainda não.
    expect(porId['espera-pagamento-pv4'].descricao).toMatch(/volta a orçamento em cerca de 5 hora\(s\) \(prazo de 48 hora\(s\)\)/)
    expect(porId['espera-pagamento-pv5']).toBeUndefined()
    expect(porId['ajustes-inventario'].titulo).toMatch(/^1 diferença/)
    expect(porId['pedido-compra-atrasado-pc1']).toBeDefined()
    expect(porId['pedido-compra-atrasado-pc2']).toBeUndefined()
    expect(porId['pedido-compra-atrasado-pc3']).toBeUndefined()
  })
})

describe('compras', () => {
  const banco = (): Banco =>
    ({
      fornecedores: [{ id: 'f1', nome: 'Fornecedor A' }, { id: 'f2', nome: 'Fornecedor B' }],
      produtos: [{ id: 'pa', nomeVenda: 'Tinta', sku: 'TIN-1', precoCusto: 10, unidade: 'UN', fornecedores: [{ fornecedorPessoaId: 'f1' }] }],
      pedidosCompra: [
        { id: 'pc1', numero: 1, status: 'recebido', fornecedorPessoaId: 'f1', aprovadoEm: '2026-10-01', itens: [{ produtoId: 'pa', quantidade: 5, precoUnitario: '8.5' }] },
        { id: 'pc2', numero: 2, status: 'aprovado', fornecedorPessoaId: 'f1', aprovadoEm: '2026-11-01', itens: [{ produtoId: 'pa', quantidade: 5, precoUnitario: '9.2' }] },
        { id: 'pc3', numero: 3, status: 'enviado', fornecedorPessoaId: 'f1', createdAt: '2026-12-01', itens: [{ produtoId: 'pa', quantidade: 5, precoUnitario: '99' }] },
      ],
    }) as unknown as Banco

  it('a sugestão gera o pedido pelo último preço pago ao fornecedor; sem histórico, pelo custo médio', async () => {
    const { tratarSugestaoCompras, ultimoPrecoDoFornecedor } = await import('./sugestao-compras')
    const b = banco()
    // O pedido "enviado" (ainda não aprovado) não vale como preço pago.
    expect(ultimoPrecoDoFornecedor(b, 'f1', 'pa')).toBe(9.2)
    expect(ultimoPrecoDoFornecedor(b, 'f2', 'pa')).toBeNull()
    const gerar = (fornecedorId: string) =>
      tratarSugestaoCompras(b, 'POST', ['sugestao-compras', 'pedido'], { fornecedorId, itens: [{ produtoId: 'pa', quantidade: 2 }] }, { id: 'u', nome: 'Comprador' } as Registro)
        .corpo as { pedido: { id: string; total: number; itensComCustoMedio: number } }
    const comHistorico = gerar('f1').pedido
    expect([comHistorico.total, comHistorico.itensComCustoMedio]).toEqual([18.4, 0])
    const semHistorico = gerar('f2').pedido
    expect([semHistorico.total, semHistorico.itensComCustoMedio]).toEqual([20, 1])
  })

  it('pedido enviado (aguardando aprovação) não recebe nota nem conta como aprovado', async () => {
    const { pedidosAbertosDoFornecedor } = await import('./recebimento-compras')
    const { STATUS_COMPROMETIDO } = await import('./compras-gestao')
    expect(pedidosAbertosDoFornecedor(banco(), { id: 'r1', fornecedorId: 'f1' } as Registro).map((p) => p.id)).toEqual(['pc2'])
    expect([...STATUS_COMPROMETIDO].sort()).toEqual(['aprovado', 'parcial', 'recebido'])
  })
})
