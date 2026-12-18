import { beforeEach, describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import { lerCodigoProduto } from '@/lib/logistica'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao, type MissaoTela } from '@/lib/servidor/missoes-separacao'
import { aplicarLeituraLocal, codigosAceitosDoProduto, impressaoDoCodigo, projetarMissao, type LeituraPendente } from '@/lib/missao-offline'

const T0 = new Date('2026-12-03T13:00:00.000Z')
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const ana: Registro = { id: 'f1', nome: 'Ana Separadora' }
const acesso = { supervisor: false, verEquipe: false }

function bancoBase(): Banco {
  const req = (id: string, numero: number, produtoId: string, endereco: string, quantidade: number) => ({
    id,
    numero,
    tipoOperacao: 'separacao',
    status: 'disponivel',
    prioridade: 2,
    pedidoVendaId: 'p1',
    pedidoVendaNumero: 7,
    clienteNome: 'Mercado Bom',
    modalidade: 'no_ato',
    origemCodigo: endereco,
    produtoId,
    produtoNome: produtoId === 'pa' ? 'Tinta' : 'Rolo',
    quantidade,
    qtdExecutada: 0,
    responsavelId: null,
    eventos: [],
    createdAt: T0.toISOString(),
  })
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [{ id: 'f1', nome: 'Ana Separadora', cargoId: 'c1', acesso: { habilitado: true } }],
    produtos: [
      { id: 'pa', sku: 'TIN-1', codigoBarras: '789001', nomeVenda: 'Tinta', embalagensMaster: [{ codigoBarras: 'CX-TIN-6', quantidade: 6 }] },
      { id: 'pb', sku: 'ROL-1', codigoBarras: '789002', nomeVenda: 'Rolo' },
    ],
    pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao' }],
    requisicoes: [req('r1', 1, 'pa', 'B-01-10', 8), req('r2', 2, 'pb', 'A-01-02', 1)],
    registrosPonto: [],
  } as unknown as Banco
}

const missoesDe = (b: Banco) => b.missoesSeparacao as unknown as MissaoRegistro[]
const acao = (b: Banco, id: string, nome: string, corpo: Record<string, unknown>, agora: Date) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', id, nome], new URLSearchParams(), corpo, ana, acesso, agora)
const tela = (r: { corpo: unknown }) => (r.corpo as { missao: MissaoTela }).missao

/** Missão aceita, pronta para bipar. */
function missaoAceita() {
  const b = bancoBase()
  marcarPresenca('f1', T0.getTime())
  convocarEquipe(b, T0)
  const id = missoesDe(b)[0].id
  return { b, id, missao: tela(acao(b, id, 'aceitar', {}, mais(10))) }
}

let n = 0
const pendente = (missaoId: string, valor: string, extra: Partial<LeituraPendente> = {}): LeituraPendente => ({
  id: `l${++n}`,
  missaoId,
  valor,
  digitado: false,
  em: T0.toISOString(),
  esperado: 'ok',
  ...extra,
})

describe('Minha missão sem rede: conferência no coletor', () => {
  beforeEach(() => tirarPresenca('f1'))

  it('a tela não recebe o código de barras, só a impressão dele', () => {
    const { missao } = missaoAceita()
    const texto = JSON.stringify(missao)
    expect(texto).not.toContain('789001')
    expect(texto).not.toContain('789002')
    expect(texto).not.toContain('CX-TIN-6')
    const tinta = missao.itens.find((i) => i.requisicaoId === 'r1')!
    expect(tinta.codigos.map((c) => c.fator)).toEqual([1, 1, 6])
    expect(tinta.codigos[0].h).toBe(impressaoDoCodigo(missao.sal, ' 789001 '))
  })

  it('aceita os mesmos códigos que o servidor (unidade, SKU e caixa), em qualquer formato', () => {
    const produto = { sku: 'tin-1', codigoBarras: '789001', embalagensMaster: [{ codigoBarras: 'cx 6', quantidade: 6 }], codigosBarrasEmbalagem: ['CX12', { codigo: 'CX24', quantidade: 24 }] }
    const codigos = codigosAceitosDoProduto('sal', produto)
    for (const bipado of ['789001', 'TIN-1', ' tin-1 ', 'CX6', 'cx12', 'CX24', '999', '']) {
      const servidor = lerCodigoProduto(bipado, produto)
      const local = bipado.trim() ? codigos.find((c) => c.h === impressaoDoCodigo('sal', bipado)) : undefined
      expect(local ? { fator: local.fator, embalagem: local.embalagem } : null).toEqual(servidor)
    }
  })

  it('dá o mesmo resultado que o servidor, leitura por leitura (certas e erradas)', () => {
    const { b, id, missao } = missaoAceita()
    let local = missao
    // Caminho: A-01-02 (rolo, 1) e depois B-01-10 (tinta, 8).
    const leituras: { valor: string; quantidade?: string }[] = [
      { valor: 'B-01-10' }, // endereço errado
      { valor: 'a0102' }, // endereço certo, sem separadores
      { valor: '789001' }, // produto errado
      { valor: '789002' }, // rolo completo
      { valor: 'B-01-10' },
      { valor: 'CX-TIN-6' }, // caixa: +6
      { valor: 'CX-TIN-6' }, // a mais: faltam 2
      { valor: 'TIN-1', quantidade: '0' }, // quantidade inválida
      { valor: 'TIN-1', quantidade: '2' }, // completa
      { valor: '789001' }, // tudo separado
    ]
    for (const [i, l] of leituras.entries()) {
      const r = aplicarLeituraLocal(local, l)
      let mensagemServidor: string | null = null
      let doServidor: MissaoTela | null = null
      try {
        const resposta = acao(b, id, 'bipar', l, mais(20 + i))
        doServidor = tela(resposta)
        if (resposta.status === 409) mensagemServidor = (resposta.corpo as { mensagem: string }).mensagem
      } catch (e) {
        mensagemServidor = (e as Error).message
      }
      expect(r.resultado.ok ? null : r.resultado.mensagem, `leitura ${i + 1}: ${l.valor}`).toBe(mensagemServidor)
      local = r.missao
      if (doServidor) {
        expect(local.itens.map((x) => [x.separada, x.enderecoConferido, x.completo])).toEqual(doServidor.itens.map((x) => [x.separada, x.enderecoConferido, x.completo]))
        expect([local.itemAtualId, local.itensCompletos, local.unidadesSeparadas]).toEqual([doServidor.itemAtualId, doServidor.itensCompletos, doServidor.unidadesSeparadas])
      }
    }
    expect(local.itensCompletos).toBe(2)
  })

  it('reenvio da mesma leitura (resposta perdida na rede) não soma duas vezes', () => {
    const { b, id } = missaoAceita()
    acao(b, id, 'bipar', { leituraId: 'x1', valor: 'A-01-02' }, mais(20))
    acao(b, id, 'bipar', { leituraId: 'x2', valor: '789002' }, mais(21))
    acao(b, id, 'bipar', { leituraId: 'x3', valor: 'B-01-10' }, mais(22))
    const primeira = acao(b, id, 'bipar', { leituraId: 'x4', valor: '789001' }, mais(23))
    const repetida = acao(b, id, 'bipar', { leituraId: 'x4', valor: '789001' }, mais(24))
    expect(tela(primeira).itens.find((i) => i.requisicaoId === 'r1')!.separada).toBe(1)
    expect(tela(repetida).itens.find((i) => i.requisicaoId === 'r1')!.separada).toBe(1)
    expect(repetida.corpo).toMatchObject({ repetida: true, leitura: { tipo: 'produto', soma: 1 } })
    expect(missoesDe(b)[0].leiturasCertas).toBe(4)
    expect(tela(repetida).leiturasRecebidas).toEqual(['x1', 'x2', 'x3', 'x4'])
  })

  it('reenvio de uma leitura errada devolve o mesmo erro e conta um erro só', () => {
    const { b, id } = missaoAceita()
    const primeira = acao(b, id, 'bipar', { leituraId: 'e1', valor: 'Z-99' }, mais(20))
    const repetida = acao(b, id, 'bipar', { leituraId: 'e1', valor: 'Z-99' }, mais(21))
    expect(primeira.status).toBe(409)
    expect(repetida.status).toBe(409)
    expect((repetida.corpo as { mensagem: string }).mensagem).toBe((primeira.corpo as { mensagem: string }).mensagem)
    expect(missoesDe(b)[0].erros).toHaveLength(1)
  })

  it('a tela soma as leituras da fila ao que veio do servidor e não repete as já recebidas', () => {
    const { b, id, missao } = missaoAceita()
    const fila = [pendente(id, 'A-01-02'), pendente(id, '789002'), pendente(id, 'B-01-10'), pendente(id, '789001')]
    const projetada = projetarMissao(missao, fila)
    expect(projetada.itensCompletos).toBe(1)
    expect(projetada.itens.find((i) => i.requisicaoId === 'r1')).toMatchObject({ enderecoConferido: true, separada: 1 })
    expect(missao.itensCompletos).toBe(0)

    // O servidor recebeu as duas primeiras; elas continuam na fila até a resposta chegar.
    acao(b, id, 'bipar', { leituraId: fila[0].id, valor: fila[0].valor }, mais(20))
    const parcial = tela(acao(b, id, 'bipar', { leituraId: fila[1].id, valor: fila[1].valor }, mais(21)))
    const denovo = projetarMissao(parcial, fila)
    expect(denovo.itens.map((i) => i.separada)).toEqual(projetada.itens.map((i) => i.separada))
    expect(denovo.itensCompletos).toBe(1)

    // Leitura de outra missão não entra na conta.
    expect(projetarMissao(missao, [pendente('outra', 'A-01-02')]).itens[0].enderecoConferido).toBe(false)
  })

  it('missão pausada ou toda separada: recusa sem item (a tela não guarda a leitura)', () => {
    const { missao } = missaoAceita()
    const pausada = aplicarLeituraLocal({ ...missao, status: 'pausada' }, { valor: 'A-01-02' })
    expect(pausada.resultado).toEqual({ ok: false, mensagem: 'Missão pausada: retome para continuar.', requisicaoId: null })
    const feita = { ...missao, itens: missao.itens.map((i) => ({ ...i, completo: true })) }
    expect(aplicarLeituraLocal(feita, { valor: '789001' }).resultado).toMatchObject({ ok: false, requisicaoId: null })
  })
})
