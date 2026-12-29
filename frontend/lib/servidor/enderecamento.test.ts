/**
 * Endereçamento do estoque no modelo de locais, áreas prontas e picking único:
 * guarda (picking, pulmão automático, primeira guarda, troca pelo bipe), cadastro do picking e
 * a conversão dos dados do modelo antigo.
 */
import { describe, expect, it } from 'vitest'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { areaDoTipo, enderecosForaDeUso, lugaresDaExpedicao } from './caminho-wms'
import { saldosDoProduto } from './estoque'
import { alocarSeparacao, linhaDoProduto, pickingsDoProduto, pickingsParaGravar, saldoNoEndereco, talvezRepor } from './estoque-enderecos'
import { tratarRequisicoes } from './logistica'
import { alinharEnderecosDaCopia, migrarEnderecos, VERSAO_ENDERECOS } from './migracao-enderecos'
import { gerarGuarda, sugerirEnderecoGuarda } from './wms-operacoes'

const ana: Registro = { id: 'u1', nome: 'Ana Estoquista' }
const no = (id: string, nivel: string, codigo: string, parentId: string | null, extra: Record<string, unknown> = {}) => ({ id, nivel, codigo, nome: codigo, parentId, sequencia: 1, status: 'ativo', ...extra })
const posicao = (codigo: string, nivelId = 'n1', extra: Record<string, unknown> = {}) => ({ id: `e-${codigo}`, nivelId, codigo: codigo.split('-').at(-1), codigoCompleto: codigo, status: 'ativo', sequencia: Number(codigo.split('-').at(-1)), ...extra })
const area = (qual: string, sigla: string, extra: Record<string, unknown> = {}) => ({ id: `e-${sigla}`, localId: 'local-a', area: qual, codigo: sigla, codigoCompleto: `A-${sigla}`, status: 'ativo', ...extra })

/** Local A, rua 07, prédio 01, nível 1 com três posições; nível 2 (mais leve) com uma. */
function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    cargos: [],
    funcionarios: [],
    registrosPonto: [],
    pedidosVenda: [],
    devolucoesVenda: [],
    estruturaWms: [no('local-a', 'departamento', 'A', null), no('rua', 'rua', '07', 'local-a'), no('predio', 'predio', '01', 'rua'), no('n1', 'nivel', '01', 'predio'), no('n2', 'nivel', '02', 'predio', { sequencia: 2, capacidadePesoKg: 100 })],
    enderecosWms: [posicao('A-07-01-01-01'), posicao('A-07-01-01-02'), posicao('A-07-01-01-03'), posicao('A-07-01-02-01', 'n2'), area('recebimento', 'REC'), area('expedicao', 'EXP'), area('avaria', 'AVA')],
    produtos: [
      { id: 'cim', sku: 'CIM', codigoBarras: '7891', nomeVenda: 'Cimento', unidade: 'SC', estoque: 0, pesoKg: 50, enderecosEstoque: [{ endereco: 'A-07-01-01-01', minimo: 10, maximo: 40 }] },
      { id: 'par', sku: 'PAR', codigoBarras: '7892', nomeVenda: 'Parafuso', unidade: 'UN', estoque: 0, enderecosEstoque: [] },
    ],
    saldosEndereco: [],
    requisicoes: [],
    movimentosEndereco: [],
    ...extra,
  } as unknown as Banco
}
const produto = (b: Banco, id: string) => (b.produtos as Registro[]).find((p) => p.id === id)!
const saldo = (produtoId: string, endereco: string, quantidade: number) => ({ id: `s-${produtoId}-${endereco}`, produtoId, endereco, quantidade })
const chamar = (b: Banco, caminho: string[], corpo: Record<string, unknown> = {}) =>
  tratarRequisicoes(b, 'POST', ['requisicoes', ...caminho], new URLSearchParams(), corpo, ana).corpo as { requisicao: RequisicaoWms }
const conferir = (b: Banco, id: string, etapa: string, valor: string) => chamar(b, [id, 'conferir'], { etapa, valor }).requisicao

/** Faz a guarda inteira: inicia, bipa produto, quantidade e o endereço informado, e conclui. */
function guardar(b: Banco, r: Registro, codigoBarras: string, destinoBipado: string) {
  const id = String(r.id)
  chamar(b, [id, 'iniciar'])
  conferir(b, id, 'produto', codigoBarras)
  conferir(b, id, 'quantidade', String(r.quantidade))
  conferir(b, id, 'destino', destinoBipado)
  return chamar(b, [id, 'concluir']).requisicao
}

describe('guarda: picking até o máximo e pulmão automático', () => {
  it('enche o picking até o máximo e manda a sobra para uma posição livre da mesma rua, que vira o pulmão', () => {
    const b = banco()
    produto(b, 'cim').pesoKg = 0
    const ordens = gerarGuarda(b, produto(b, 'cim'), 100, 'teste', 'A-REC')
    expect(ordens.map((r) => [r.destinoCodigo, r.quantidade, r.destinoSugerido])).toEqual([
      ['A-07-01-01-01', 40, 'picking'],
      ['A-07-01-01-02', 60, 'livre'],
    ])
    // Nova entrada antes de guardar a primeira: segue para a mesma posição, sem espalhar.
    expect(gerarGuarda(b, produto(b, 'cim'), 30, 'teste', 'A-REC').map((r) => [r.destinoCodigo, r.destinoSugerido])).toEqual([['A-07-01-01-02', 'pulmao']])
  })

  it('o pulmão não tem cadastro: a reposição e a tela enxergam a posição onde o produto está', () => {
    const b = banco({ saldosEndereco: [saldo('cim', 'A-07-01-01-01', 4), saldo('cim', 'A-07-01-01-03', 50)] })
    produto(b, 'cim').estoque = 54
    const reposicao = talvezRepor(b, 'cim', 'A-07-01-01-01')!
    expect([reposicao.origemCodigo, reposicao.destinoCodigo, reposicao.quantidade]).toEqual(['A-07-01-01-03', 'A-07-01-01-01', 36])
    expect(linhaDoProduto(b, produto(b, 'cim')).enderecos.map((e) => [e.endereco, e.tipo, e.maximo])).toEqual([
      ['A-07-01-01-01', 'picking', 40],
      ['A-07-01-01-03', 'pulmao', 0],
    ])
  })

  it('não sugere posição bloqueada, área do local nem nível que não aguenta o peso', () => {
    const b = banco()
    const parafuso = produto(b, 'par')
    ;(b.enderecosWms as Registro[]).find((a) => a.codigoCompleto === 'A-07-01-01-02')!.status = 'bloqueado'
    expect(sugerirEnderecoGuarda(b, parafuso, 5).endereco).toBe('A-07-01-01-03')
    // Cimento de 50 kg: 3 sacos (150 kg) não cabem no nível 2 (limite de 100 kg por posição).
    // Bloqueando o nível 1 inteiro, sobra só a posição do nível 2.
    ;(b.estruturaWms as Registro[]).find((n) => n.id === 'n1')!.status = 'bloqueado'
    produto(b, 'cim').enderecosEstoque = []
    expect(sugerirEnderecoGuarda(b, produto(b, 'cim'), 2).endereco).toBe('A-07-01-02-01')
    expect(sugerirEnderecoGuarda(b, produto(b, 'cim'), 3)).toMatchObject({ endereco: null, regra: 'nenhum' })
  })
})

describe('produto novo: a primeira guarda define o picking', () => {
  it('o lugar onde foi guardado vira o picking, e as próximas guardas voltam para ele', () => {
    const b = banco()
    const parafuso = produto(b, 'par')
    parafuso.estoque = 20
    const [ordem] = gerarGuarda(b, parafuso, 20, 'teste')
    expect([ordem.destinoCodigo, ordem.destinoSugerido]).toEqual(['A-07-01-01-02', 'livre'])
    const feita = guardar(b, ordem, '7892', 'A-07-01-01-02')
    expect(feita.observacao).toContain('passou a ser o picking')
    expect(pickingsDoProduto(parafuso)).toEqual([{ endereco: 'A-07-01-01-02', minimo: 0, maximo: 0 }])
    parafuso.estoque = 30
    expect(gerarGuarda(b, parafuso, 10, 'teste').map((r) => [r.destinoCodigo, r.destinoSugerido])).toEqual([['A-07-01-01-02', 'picking']])
  })

  it('guarda na avaria (mercadoria com problema) não vira picking', () => {
    const b = banco({
      requisicoes: [{ id: 'g1', numero: 1, tipoOperacao: 'armazenagem', status: 'disponivel', produtoId: 'par', quantidade: 2, qtdExecutada: 0, destinoCodigo: 'A-AVA', destinoSugerido: 'avaria', eventos: [] }],
    })
    produto(b, 'par').estoque = 2
    guardar(b, (b.requisicoes as Registro[])[0], '7892', 'A-AVA')
    expect(saldoNoEndereco(b, 'par', 'A-AVA')).toBe(2)
    expect(pickingsDoProduto(produto(b, 'par'))).toEqual([])
    expect(saldosDoProduto(b, 'par').qtdDisponivel).toBe(0)
  })
})

describe('guarda: trocar o lugar pelo bipe', () => {
  const comGuarda = (extra: Record<string, unknown> = {}) => {
    const b = banco(extra)
    produto(b, 'cim').pesoKg = 0
    produto(b, 'cim').estoque = 50
    const [, sobra] = gerarGuarda(b, produto(b, 'cim'), 50, 'teste')
    chamar(b, [String(sobra.id), 'iniciar'])
    conferir(b, String(sobra.id), 'produto', '7891')
    conferir(b, String(sobra.id), 'quantidade', '10')
    return { b, id: String(sobra.id) }
  }

  it('bipar outra posição que serve troca o destino, e o saldo entra no lugar bipado', () => {
    const { b, id } = comGuarda()
    const r = conferir(b, id, 'destino', 'a07010103')
    expect(r).toMatchObject({ destinoCodigo: 'A-07-01-01-03', destinoSugeridoCodigo: 'A-07-01-01-02' })
    expect(r.observacao).toContain('Destino trocado pelo bipe: de A-07-01-01-02 para A-07-01-01-03')
    chamar(b, [id, 'concluir'])
    expect([saldoNoEndereco(b, 'cim', 'A-07-01-01-03'), saldoNoEndereco(b, 'cim', 'A-07-01-01-02')]).toEqual([10, 0])
  })

  it('recusa, dizendo o motivo: código que não existe, área do local, posição bloqueada e picking de outro produto', () => {
    const { b, id } = comGuarda()
    expect(() => conferir(b, id, 'destino', 'X-99')).toThrow(/não existe em Endereços/)
    expect(() => conferir(b, id, 'destino', 'A-EXP')).toThrow(/área do local/)
    ;(b.enderecosWms as Registro[]).find((a) => a.codigoCompleto === 'A-07-01-01-03')!.status = 'bloqueado'
    expect(() => conferir(b, id, 'destino', 'A-07-01-01-03')).toThrow(/está bloqueado/)
    produto(b, 'par').enderecosEstoque = [{ endereco: 'A-07-01-02-01' }]
    expect(() => conferir(b, id, 'destino', 'A-07-01-02-01')).toThrow(/é o picking de Parafuso/)
    expect((b.requisicoes as Registro[]).find((r) => r.id === id)!.destinoCodigo).toBe('A-07-01-01-02')
  })

  it('guarda que o sistema mandou para uma área (avaria) não muda de lugar pelo bipe', () => {
    const b = banco({
      requisicoes: [{ id: 'g1', numero: 1, tipoOperacao: 'armazenagem', status: 'disponivel', produtoId: 'par', quantidade: 2, qtdExecutada: 0, destinoCodigo: 'A-AVA', destinoSugerido: 'avaria', eventos: [] }],
    })
    chamar(b, ['g1', 'iniciar'])
    expect(() => conferir(b, 'g1', 'destino', 'A-07-01-01-02')).toThrow(/ENDEREÇO INCORRETO: esperado A-AVA/)
  })
})

describe('separação: picking, depois pulmão, e recebimento só em último caso', () => {
  it('segue a ordem e nunca tira da avaria, da expedição nem de posição bloqueada', () => {
    const b = banco({
      saldosEndereco: [saldo('cim', 'A-REC', 30), saldo('cim', 'A-07-01-01-03', 10), saldo('cim', 'A-07-01-01-01', 5), saldo('cim', 'A-AVA', 7), saldo('cim', 'A-EXP', 9), saldo('cim', 'A-07-01-02-01', 8)],
    })
    ;(b.estruturaWms as Registro[]).find((n) => n.id === 'n2')!.status = 'bloqueado'
    expect(alocarSeparacao(b, produto(b, 'cim'), 50)).toEqual([
      { endereco: 'A-07-01-01-01', quantidade: 5, semSaldo: false },
      { endereco: 'A-07-01-01-03', quantidade: 10, semSaldo: false },
      { endereco: 'A-REC', quantidade: 30, semSaldo: false },
      { endereco: null, quantidade: 5, semSaldo: true },
    ])
  })
})

describe('picking no cadastro do produto', () => {
  it('grava só endereço, mínimo e máximo, e recusa área, endereço que não existe e picking de outro produto', () => {
    const b = banco()
    const parafuso = produto(b, 'par')
    expect(pickingsParaGravar(b, parafuso, [{ endereco: ' a-07-01-01-02 ', minimo: '5', maximo: 20, tipo: 'pulmao', capacidade: 9 }])).toEqual([
      { endereco: 'A-07-01-01-02', ordem: 1, minimo: 5, maximo: 20 },
    ])
    expect(() => pickingsParaGravar(b, parafuso, [{ endereco: 'A-REC' }])).toThrow(/área do local/)
    expect(() => pickingsParaGravar(b, parafuso, [{ endereco: 'Z-01' }])).toThrow(/não existe em Endereços/)
    expect(() => pickingsParaGravar(b, parafuso, [{ endereco: 'A-07-01-01-01' }])).toThrow(/já é o picking de Cimento/)
    expect(() => pickingsParaGravar(b, parafuso, [{ endereco: 'A-07-01-01-02', minimo: 10, maximo: 5 }])).toThrow(/máximo não pode ser menor/)
    expect(() => pickingsParaGravar(b, parafuso, [{ endereco: 'A-07-01-01-02' }, { endereco: 'a-07-01-01-02' }])).toThrow(/repetido/)
  })

  it('o que o produto já tinha passa como está (endereço antigo fora de Endereços não trava a edição)', () => {
    const b = banco()
    const cimento = produto(b, 'cim')
    cimento.enderecosEstoque = [{ endereco: 'GALPAO-VELHO', minimo: 1 }]
    expect(pickingsParaGravar(b, cimento, [{ endereco: 'GALPAO-VELHO', minimo: 2 }])).toEqual([{ endereco: 'GALPAO-VELHO', ordem: 1, minimo: 2, maximo: null }])
  })
})

describe('áreas e expedição', () => {
  it('a área que vale é a do primeiro local com áreas próprias e em uso; a expedição aceita a área e as vagas', () => {
    const b = banco()
    ;(b.enderecosWms as Registro[]).push(area('expedicao', 'EXP-01', { vaga: '01' }), area('expedicao', 'EXP-02', { vaga: '02', status: 'bloqueado' }))
    expect([areaDoTipo(b, 'recebimento'), areaDoTipo(b, 'avaria')]).toEqual(['A-REC', 'A-AVA'])
    expect(lugaresDaExpedicao(b)).toEqual(['A-EXP', 'A-EXP-01'])
    ;(b.enderecosWms as Registro[]).find((a) => a.codigoCompleto === 'A-REC')!.status = 'bloqueado'
    expect(areaDoTipo(b, 'recebimento')).toBeNull()
  })
})

describe('conversão dos dados do modelo antigo', () => {
  function antigo(): Banco {
    return {
      estruturaWms: [
        { id: 'd14', nivel: 'departamento', codigo: '14', nome: 'Hidráulica', parentId: null, sequencia: 1, status: 'ativo', ativo: true },
        { id: 'd15', nivel: 'departamento', codigo: '15', nome: 'Elétrica', parentId: null, sequencia: 2, status: 'ativo', ativo: true },
        { id: 'r7', nivel: 'rua', codigo: '7', nome: '7', parentId: 'd14', sequencia: 1, status: 'inativo', ativo: false },
        { id: 'r8', nivel: 'rua', codigo: '8', nome: '8', parentId: 'd14', sequencia: 2, status: 'ativo', ativo: true },
        { id: 'p41', nivel: 'predio', codigo: '41', nome: '41', parentId: 'r7', sequencia: 1, status: 'ativo', ativo: true },
        { id: 'p1', nivel: 'predio', codigo: '1', nome: '1', parentId: 'r8', sequencia: 1, status: 'ativo', ativo: true },
        { id: 'n0', nivel: 'nivel', codigo: '0', nome: '0', parentId: 'p41', sequencia: 1, status: 'ativo', ativo: true },
        { id: 'n1', nivel: 'nivel', codigo: '1', nome: '1', parentId: 'p1', sequencia: 1, status: 'ativo', ativo: true },
      ],
      enderecosWms: [
        { id: 'a1', nivelId: 'n0', codigo: '203', codigoCompleto: '14-7-41-0-203', status: 'ativo', ativo: true, sequencia: 1 },
        { id: 'a2', nivelId: 'n1', codigo: '001', codigoCompleto: '14-8-1-1-001', status: 'ativo', ativo: true, sequencia: 1, zona: 'Pesados', capacidadePesoKg: 500 },
        { id: 'a3', nivelId: 'n1', codigo: '002', codigoCompleto: '14-8-1-1-002', status: 'bloqueado', ativo: true, sequencia: 2, capacidadePesoKg: 300 },
        { id: 'a4', nivelId: 'n1', codigo: '900', codigoCompleto: '14-8-1-1-900', status: 'ativo', ativo: true, sequencia: 3, tipoEndereco: 'recebimento' },
        { id: 'a5', nivelId: 'n1', codigo: '901', codigoCompleto: '14-8-1-1-901', status: 'ativo', ativo: true, sequencia: 4, tipoEndereco: 'avaria' },
        { id: 'a6', nivelId: 'n1', codigo: '902', codigoCompleto: '14-8-1-1-902', status: 'ativo', ativo: true, sequencia: 5, tipoEndereco: 'quarentena' },
        { id: 'a7', nivelId: 'n1', codigo: '903', codigoCompleto: '14-8-1-1-903', status: 'ativo', ativo: true, sequencia: 6, tipoEndereco: 'expedicao' },
      ],
      produtos: [
        {
          id: 'cim',
          nomeVenda: 'Cimento',
          estoque: 60,
          enderecosEstoque: [
            { endereco: '14-8-1-1-001', ordem: 0, tipo: null, minimo: 10, capacidade: 40 },
            { endereco: '14-7-41-0-203', ordem: 1, tipo: null, minimo: null, capacidade: null },
          ],
        },
        { id: 'par', nomeVenda: 'Parafuso', estoque: 5, enderecosEstoque: [{ endereco: '14-8-1-1-901', tipo: 'picking' }] },
      ],
      saldosEndereco: [saldo('cim', '14-8-1-1-001', 20), saldo('cim', '14-7-41-0-203', 30), saldo('cim', '14-8-1-1-901', 2), saldo('cim', '14-8-1-1-902', 3), saldo('cim', '14-8-1-1-900', 5)],
      requisicoes: [
        { id: 'q1', tipoOperacao: 'armazenagem', status: 'disponivel', produtoId: 'cim', origemCodigo: '14-8-1-1-900', destinoCodigo: '14-8-1-1-001', quantidade: 5 },
        { id: 'q2', tipoOperacao: 'armazenagem', status: 'concluida', produtoId: 'cim', origemCodigo: '14-8-1-1-900', destinoCodigo: '14-8-1-1-001', quantidade: 5 },
      ],
      metasSeparacao: { exigirConferencia: false, areasExpedicao: ['BALCAO', 'DOCA-1'] },
    } as unknown as Banco
  }

  it('leva tudo para o modelo novo sem perder saldo, e só converte uma vez', () => {
    const b = antigo()
    expect(migrarEnderecos(b)).toBe(true)
    expect(b.versaoEnderecos).toBe(VERSAO_ENDERECOS)
    const enderecos = b.enderecosWms as Registro[]
    const nos = b.estruturaWms as Registro[]

    // Código novo: rua e prédio com 2 dígitos, posição com 2 (ou 3 quando passa de 99).
    expect(enderecos.filter((a) => a.nivelId).map((a) => a.codigoCompleto)).toEqual(['14-07-41-00-203', '14-08-01-01-01', '14-08-01-01-02'])
    // Situação: inativo vira bloqueado; o campo ativo, o tipo e a zona somem; o limite de peso vai para o nível (o menor).
    expect(nos.find((n) => n.id === 'r7')).toMatchObject({ codigo: '07', status: 'bloqueado' })
    expect(nos.find((n) => n.id === 'n1')!.capacidadePesoKg).toBe(300)
    expect(enderecos.some((a) => 'ativo' in a || 'zona' in a || 'tipoEndereco' in a || 'capacidadePesoKg' in a)).toBe(false)
    expect(nos.some((n) => 'ativo' in n)).toBe(false)
    // A rua 07 era inativa: a posição dela fica bloqueada junto.
    expect([...enderecosForaDeUso(b)].sort()).toEqual(['14-07-41-00-203', '14-08-01-01-02'])

    // Áreas: o primeiro local ganha as três; o segundo usa as dele. As vagas vêm das metas da separação.
    expect(enderecos.filter((a) => a.area).map((a) => [a.codigoCompleto, a.nome ?? null])).toEqual([
      ['14-REC', null],
      ['14-EXP', null],
      ['14-AVA', null],
      ['14-EXP-01', 'BALCAO'],
      ['14-EXP-02', 'DOCA-1'],
    ])
    expect(nos.find((n) => n.id === 'd15')!.usaAreasDe).toBe('d14')
    expect((b.metasSeparacao as Registro).areasExpedicao).toBeUndefined()

    // Saldos: o que estava nos endereços especiais vai para a área (avaria e quarentena somam).
    const saldos = Object.fromEntries((b.saldosEndereco as Registro[]).map((s) => [s.endereco, s.quantidade]))
    expect(saldos).toEqual({ '14-08-01-01-01': 20, '14-07-41-00-203': 30, '14-AVA': 5, '14-REC': 5 })
    // Requisição aberta acompanha; a concluída fica como história.
    const [aberta, concluida] = b.requisicoes as Registro[]
    expect([aberta.origemCodigo, aberta.destinoCodigo]).toEqual(['14-REC', '14-08-01-01-01'])
    expect(concluida.destinoCodigo).toBe('14-8-1-1-001')

    // Produto: só o picking, com mínimo e máximo; o pulmão do cadastro sai (o saldo continua lá) e área não é picking.
    expect((b.produtos as Registro[]).map((p) => p.enderecosEstoque)).toEqual([[{ endereco: '14-08-01-01-01', ordem: 1, minimo: 10, maximo: 40 }], []])
    expect(linhaDoProduto(b, produto(b, 'cim')).enderecos.find((e) => e.endereco === '14-07-41-00-203')).toMatchObject({ tipo: 'pulmao', quantidade: 30, foraDeUso: true })
    // Disponível: 60 − 30 (rua bloqueada) − 5 (avaria) = 25.
    expect(saldosDoProduto(b, 'cim').qtdDisponivel).toBe(25)

    const foto = JSON.stringify(b)
    expect(migrarEnderecos(b)).toBe(false)
    expect(JSON.stringify(b)).toBe(foto)
  })

  /** Banco já na versão 1: nível com 1 dígito, e o local com um código escolhido depois. */
  function versao1(local = 'G1'): Banco {
    const no = (id: string, nivel: string, codigo: string, nome: string, parentId: string | null) => ({ id, nivel, codigo, nome, parentId, sequencia: 1, status: 'ativo' })
    const cod = (resto: string) => `${local}-${resto}`
    return {
      versaoEnderecos: 1,
      estruturaWms: [no('l', 'departamento', local, 'Galpão', null), no('r', 'rua', '07', '7', 'l'), no('p', 'predio', '12', 'Tintas', 'r'), no('n', 'nivel', '2', '2', 'p')],
      enderecosWms: [
        { id: 'e1', nivelId: 'n', codigo: '03', codigoCompleto: cod('07-12-2-03'), status: 'ativo' },
        { id: 'exp', localId: 'l', area: 'expedicao', codigo: 'EXP', codigoCompleto: cod('EXP'), status: 'ativo' },
      ],
      produtos: [{ id: 'cim', nomeVenda: 'Cimento', estoque: 13, enderecosEstoque: [{ endereco: cod('07-12-2-03'), minimo: 1, maximo: 9 }] }],
      saldosEndereco: [saldo('cim', cod('07-12-2-03'), 8), saldo('cim', cod('09-01-1-04'), 2), saldo('cim', cod('EXP'), 3)],
      requisicoes: [
        { id: 'q1', tipoOperacao: 'reposicao', status: 'disponivel', produtoId: 'cim', origemCodigo: cod('09-01-1-04'), destinoCodigo: cod('07-12-2-03') },
        { id: 'q2', tipoOperacao: 'armazenagem', status: 'concluida', produtoId: 'cim', origemCodigo: null, destinoCodigo: cod('07-12-2-03') },
      ],
      ajustesInventario: [{ id: 'j1', status: 'pendente', produtoId: 'cim', endereco: cod('07-12-2-03') }],
    } as unknown as Banco
  }

  it.each(['A', '01', 'G1'])('versão 2: o nível ganha 2 dígitos em qualquer local (%s), e tudo que guarda o código acompanha', (local) => {
    const b = versao1(local)
    expect(migrarEnderecos(b)).toBe(true)
    expect((b.enderecosWms as Registro[]).map((a) => a.codigoCompleto)).toEqual([`${local}-07-12-02-03`, `${local}-EXP`])
    // Nome que era só o número acompanha o código; nome próprio fica.
    expect((b.estruturaWms as Registro[]).map((n) => [n.codigo, n.nome])).toEqual([[local, 'Galpão'], ['07', '07'], ['12', 'Tintas'], ['02', '02']])
    expect((b.produtos as Registro[])[0].enderecosEstoque).toEqual([{ endereco: `${local}-07-12-02-03`, minimo: 1, maximo: 9 }])
    // O 09-01-1-04 não está mais no cadastro e muda também.
    expect((b.saldosEndereco as Registro[]).map((s) => [s.endereco, s.quantidade])).toEqual([[`${local}-07-12-02-03`, 8], [`${local}-09-01-01-04`, 2], [`${local}-EXP`, 3]])
    const [aberta, concluida] = b.requisicoes as Registro[]
    expect([aberta.origemCodigo, aberta.destinoCodigo]).toEqual([`${local}-09-01-01-04`, `${local}-07-12-02-03`])
    expect(concluida.destinoCodigo).toBe(`${local}-07-12-2-03`)
    expect((b.ajustesInventario as Registro[])[0].endereco).toBe(`${local}-07-12-02-03`)
    const foto = JSON.stringify(b)
    expect(migrarEnderecos(b)).toBe(false)
    expect(JSON.stringify(b)).toBe(foto)
  })

  it('cópia antiga (homologação) volta com o código que cada endereço tem hoje, mesmo com o local renomeado', () => {
    const copia = versao1('01')
    const atual = versao1('G1')
    migrarEnderecos(atual)
    alinharEnderecosDaCopia(copia, atual)
    expect((copia.saldosEndereco as Registro[]).map((s) => [s.endereco, s.quantidade])).toEqual([['G1-07-12-02-03', 8], ['01-09-01-01-04', 2], ['G1-EXP', 3]])
    expect((copia.requisicoes as Registro[])[0].destinoCodigo).toBe('G1-07-12-02-03')
  })

  it('banco sem endereços só marca a versão', () => {
    const b = { produtos: [{ id: 'p', enderecosEstoque: [] }] } as unknown as Banco
    expect(migrarEnderecos(b)).toBe(true)
    expect(b.enderecosWms ?? []).toEqual([])
  })
})
