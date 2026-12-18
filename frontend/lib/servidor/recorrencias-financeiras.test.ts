import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { calcularPendencias } from '@/lib/servidor/pendencias'
import { importarNota, ligarFornecedor } from '@/lib/servidor/recebimento-compras'
import { agendaDoMes, tratarRecorrencias, valeNaCompetencia, vencimentoDaRecorrencia } from '@/lib/servidor/recorrencias-financeiras'

const usuario = { id: 'u1', nome: 'Ana' } as Registro
const semParams = new URLSearchParams()
const CHAVE = '35261212345678000195550010000012341000012345'

/** Nota de serviço/consumo: um item que não existe no cadastro de produtos. */
const xml = (o: { valor?: string; emissao?: string; chave?: string; numero?: string; duplicata?: string } = {}) => `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${o.chave ?? CHAVE}" versao="4.00">
<ide><nNF>${o.numero ?? '500'}</nNF><serie>1</serie><dhEmi>${o.emissao ?? '2026-12-03'}T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000195</CNPJ><xNome>Imobiliaria Centro</xNome></emit>
<det nItem="1"><prod><cProd>ALUG</cProd><cEAN>SEM GTIN</cEAN><xProd>LOCACAO DE GALPAO</xProd><NCM>00000000</NCM><uCom>UN</uCom><qCom>1</qCom><vUnCom>${o.valor ?? '2600.00'}</vUnCom><vProd>${o.valor ?? '2600.00'}</vProd></prod></det>
<total><ICMSTot><vNF>${o.valor ?? '2600.00'}</vNF></ICMSTot></total>
${o.duplicata ? `<cobr><dup><nDup>001</nDup><dVenc>${o.duplicata}</dVenc><vDup>${o.valor ?? '2600.00'}</vDup></dup></cobr>` : ''}
</infNFe></NFe></nfeProc>`

const regra = (extra: Record<string, unknown> = {}) => ({
  fornecedorPessoaId: 'f1',
  descricao: 'Aluguel do galpão',
  planoFinanceiroId: 'pl1',
  valor: 2600,
  toleranciaPercentual: 0,
  periodicidade: 'mensal',
  diaVencimento: 10,
  competenciaInicio: '2026-11',
  competenciaFim: null,
  ativo: true,
  ...extra,
})
const criar = (extra?: Record<string, unknown>) => tratarRecorrencias('POST', ['recorrencias-financeiras'], semParams, regra(extra))
const b = () => memoria.banco as Banco
const lista = (nome: string) => (memoria.banco[nome] ?? []) as Registro[]

beforeEach(() => {
  memoria.banco = {
    fornecedores: [{ id: 'f1', razaoSocial: 'Imobiliária Centro Ltda', nomeFantasia: 'Imobiliária Centro', cnpj: '12.345.678/0001-95' }],
    planosFinanceiros: [{ id: 'pl1', codigo: '3.2.1', nome: 'Aluguel', tipo: 'despesa' }],
    produtos: [{ id: 'p1', nomeVenda: 'Cimento', sku: 'CIM', codigoBarras: '7891000000011', estoque: 0 }],
    recorrenciasFinanceiras: [],
    recebimentosCompra: [],
    contasAPagar: [],
    pedidosCompra: [],
  }
})

describe('cadastro da recorrência', () => {
  it('grava, devolve o nome do fornecedor e o plano, e a busca acha pelo fornecedor', async () => {
    expect((await criar())?.status).toBe(201)
    const achou = (await tratarRecorrencias('GET', ['recorrencias-financeiras'], new URLSearchParams('q=imobili'), {}))?.corpo as { recorrencias: Registro[] }
    expect(achou.recorrencias).toHaveLength(1)
    expect(achou.recorrencias[0]).toMatchObject({ fornecedor: { nome: 'Imobiliária Centro Ltda' }, planoFinanceiro: { codigo: '3.2.1' }, descricao: 'Aluguel do galpão' })
    const nada = (await tratarRecorrencias('GET', ['recorrencias-financeiras'], new URLSearchParams('q=padaria'), {}))?.corpo as { recorrencias: Registro[] }
    expect(nada.recorrencias).toHaveLength(0)
  })

  it('recusa dado errado e regra repetida, com texto para a tela', async () => {
    const mensagem = async (extra: Record<string, unknown>) => JSON.stringify((await criar(extra))?.corpo)
    expect(await mensagem({ fornecedorPessoaId: 'nao-existe' })).toMatch(/fornecedor cadastrado/)
    expect(await mensagem({ valor: 0 })).toMatch(/maior que zero/)
    expect(await mensagem({ diaVencimento: 31 })).toMatch(/1 a 28/)
    expect(await mensagem({ toleranciaPercentual: 80 })).toMatch(/0 a 50/)
    expect(await mensagem({ competenciaFim: '2026-01' })).toMatch(/antes do início/)
    expect(lista('recorrenciasFinanceiras')).toHaveLength(0)
    await criar()
    expect(await mensagem({})).toMatch(/Já existe uma recorrência habilitada/)
    expect(lista('recorrenciasFinanceiras')).toHaveLength(1)
  })

  it('desabilita e habilita; não exclui a que já recebeu nota', async () => {
    await criar()
    const id = String(lista('recorrenciasFinanceiras')[0].id)
    await tratarRecorrencias('PATCH', ['recorrencias-financeiras', id, 'ativo'], semParams, { ativo: false })
    expect(lista('recorrenciasFinanceiras')[0].ativo).toBe(false)
    await tratarRecorrencias('PATCH', ['recorrencias-financeiras', id, 'ativo'], semParams, { ativo: true })
    importarNota(b(), xml(), usuario)
    expect((await tratarRecorrencias('DELETE', ['recorrencias-financeiras', id], semParams, {}))?.status).toBe(409)
  })
})

describe('vigência e vencimento', () => {
  it('mensal vale todo mês da vigência; anual só no mês em que começou', () => {
    const mensal: Registro = { id: 'r1', ...regra({ competenciaInicio: '2026-11', competenciaFim: '2027-02' }) }
    expect(['2026-10', '2026-11', '2027-02', '2027-03'].map((c) => valeNaCompetencia(mensal, c))).toEqual([false, true, true, false])
    const anual: Registro = { id: 'r2', ...regra({ periodicidade: 'anual', competenciaInicio: '2026-03' }) }
    expect(['2026-03', '2026-12', '2027-03'].map((c) => valeNaCompetencia(anual, c))).toEqual([true, false, true])
  })

  it('vence no dia da recorrência: no mês da emissão, ou no seguinte se o dia já passou', () => {
    expect(vencimentoDaRecorrencia('2026-12-03', 10)).toBe('2026-12-10')
    expect(vencimentoDaRecorrencia('2026-12-10', 10)).toBe('2026-12-10')
    expect(vencimentoDaRecorrencia('2026-12-15', 10)).toBe('2027-01-10')
  })
})

describe('entrada automática quando a nota chega', () => {
  it('nota do fornecedor com o valor da recorrência: consolida sozinha e cria a conta a pagar', async () => {
    await criar()
    const r = importarNota(b(), xml(), usuario)
    expect(r).toMatchObject({ status: 'concluido', entradaAutomatica: true, recorrenciaCompetencia: '2026-12' })
    const contas = lista('contasAPagar')
    expect(contas).toHaveLength(1)
    expect(contas[0]).toMatchObject({ valorTotal: 2600, vencimento: '2026-12-10', planoFinanceiroId: 'pl1', status: 'aberto', pessoaId: 'f1', origemId: r.id })
    expect(String(contas[0].observacao)).toMatch(/Despesa recorrente \(Aluguel do galpão\)/)
    // Nada entra no estoque.
    expect(lista('movimentosEstoque')).toHaveLength(0)
  })

  it('sem recorrência nada é lançado: a nota segue o caminho normal', () => {
    const r = importarNota(b(), xml(), usuario)
    expect(r.status).toBe('vinculo')
    expect(lista('contasAPagar')).toHaveLength(0)
  })

  it('valor diferente só casa dentro da tolerância', async () => {
    await criar({ toleranciaPercentual: 5 })
    const fora = importarNota(b(), xml({ valor: '2800.00' }), usuario)
    expect(fora.status).toBe('vinculo')
    const dentro = importarNota(b(), xml({ valor: '2700.00', chave: CHAVE.replace(/5$/, '6'), numero: '501' }), usuario)
    expect(dentro.status).toBe('concluido')
    expect(lista('contasAPagar')[0]).toMatchObject({ valorTotal: 2700 })
  })

  it('uma nota por competência: a segunda do mesmo mês não casa de novo', async () => {
    await criar()
    importarNota(b(), xml(), usuario)
    const segunda = importarNota(b(), xml({ chave: CHAVE.replace(/5$/, '6'), numero: '501' }), usuario)
    expect(segunda.status).toBe('vinculo')
    expect(lista('contasAPagar')).toHaveLength(1)
    // No mês seguinte casa outra vez.
    const janeiro = importarNota(b(), xml({ chave: CHAVE.replace(/5$/, '7'), numero: '502', emissao: '2027-01-04' }), usuario)
    expect(janeiro).toMatchObject({ status: 'concluido', recorrenciaCompetencia: '2027-01' })
  })

  it('fora da vigência, regra desabilitada ou item que é produto do cadastro: não casa', async () => {
    await criar({ competenciaInicio: '2027-01' })
    expect(importarNota(b(), xml(), usuario).status).toBe('vinculo')
    lista('recorrenciasFinanceiras')[0].competenciaInicio = '2026-11'
    lista('recorrenciasFinanceiras')[0].ativo = false
    expect(importarNota(b(), xml({ chave: CHAVE.replace(/5$/, '6') }), usuario).status).toBe('vinculo')
    lista('recorrenciasFinanceiras')[0].ativo = true
    // Mesmo valor, mas o item é mercadoria conhecida (código de barras do cadastro): vai para a contagem.
    const mercadoria = importarNota(b(), xml({ chave: CHAVE.replace(/5$/, '7') }).replace('SEM GTIN', '7891000000011'), usuario)
    expect(mercadoria.status).toBe('vinculo')
    expect(lista('contasAPagar')).toHaveLength(0)
  })

  it('fornecedor com pedido de compra em aberto: a recorrência casa antes de a nota ser ligada ao pedido', async () => {
    lista('pedidosCompra').push({ id: 'pc1', numero: 1, status: 'aprovado', fornecedorPessoaId: 'f1', itens: [] })
    await criar()
    const r = importarNota(b(), xml(), usuario)
    expect(r).toMatchObject({ status: 'concluido', pedidoCompraId: null })
    // Sem recorrência que case (valor diferente), a nota segue para o pedido como antes.
    const outra = importarNota(b(), xml({ valor: '900.00', chave: CHAVE.replace(/5$/, '6') }), usuario)
    expect(outra).toMatchObject({ status: 'vinculo', pedidoCompraId: 'pc1' })
  })

  it('a nota trouxe duplicata: vale o vencimento da nota', async () => {
    await criar()
    importarNota(b(), xml({ duplicata: '2026-12-20' }), usuario)
    expect(lista('contasAPagar')[0]).toMatchObject({ vencimento: '2026-12-20', planoFinanceiroId: 'pl1' })
  })

  it('fornecedor cadastrado depois da importação: casa quando o cadastro aparece', async () => {
    const fornecedores = lista('fornecedores').splice(0)
    const r = importarNota(b(), xml(), usuario)
    expect(r.status).toBe('vinculo')
    lista('fornecedores').push(...fornecedores)
    await criar()
    ligarFornecedor(b(), r, usuario)
    expect(r).toMatchObject({ status: 'concluido', fornecedorId: 'f1' })
    expect(lista('contasAPagar')).toHaveLength(1)
  })
})

describe('agenda do mês e pendência', () => {
  it('mostra aguardando, atrasada e chegou, com a nota e a conta', async () => {
    await criar()
    const antes = agendaDoMes(b(), '2026-12', new Date(2026, 11, 5))
    expect(antes).toMatchObject({ totalEsperado: 2600, quantidadeRegras: 1, quantidadeChegou: 0 })
    expect(antes.itens[0]).toMatchObject({ situacao: 'aguardando', fornecedorNome: 'Imobiliária Centro', notaId: null })
    expect(agendaDoMes(b(), '2026-12', new Date(2026, 11, 15)).itens[0].situacao).toBe('atrasada')
    const r = importarNota(b(), xml(), usuario)
    const depois = agendaDoMes(b(), '2026-12', new Date(2026, 11, 15))
    expect(depois.quantidadeChegou).toBe(1)
    expect(depois.itens[0]).toMatchObject({ situacao: 'chegou', notaId: r.id, numeroNota: '500', valorNota: 2600, contaCodigo: 'CP00001' })
    // Mês fora da vigência não entra na agenda.
    expect(agendaDoMes(b(), '2026-10', new Date(2026, 11, 15)).itens).toHaveLength(0)
  })

  it('o dia passou e a nota não chegou: vira pendência do financeiro, que some quando a nota chega', async () => {
    await criar()
    const tipos = (quando: Date) => calcularPendencias(b(), quando).filter((p) => p.tipo === 'recorrencia_aguardando')
    expect(tipos(new Date(2026, 11, 5))).toHaveLength(0)
    expect(tipos(new Date(2026, 11, 15))).toHaveLength(1)
    expect(tipos(new Date(2026, 11, 15))[0]).toMatchObject({ setor: 'financeiro', urgencia: 'vencido' })
    importarNota(b(), xml(), usuario)
    expect(tipos(new Date(2026, 11, 15))).toHaveLength(0)
  })
})
