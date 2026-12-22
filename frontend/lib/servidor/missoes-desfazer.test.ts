import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { limparSessaoLocal } from '@/lib/sessao-local'
import { tratarRequisicoes } from '@/lib/servidor/logistica'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao, type MissaoTela } from '@/lib/servidor/missoes-separacao'

const T0 = new Date('2026-12-03T13:00:00.000Z')
const mais = (seg: number) => new Date(T0.getTime() + seg * 1000)
const ana: Registro = { id: 'f1', nome: 'Ana Separadora' }
const acesso = { supervisor: false, verEquipe: false }

function bancoBase(): Banco {
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [{ id: 'f1', nome: 'Ana Separadora', cargoId: 'c1', acesso: { habilitado: true } }],
    produtos: [{ id: 'pa', sku: 'TIN-1', codigoBarras: '789001', nomeVenda: 'Tinta', estoque: 20, urlFotoMiniatura: '/uploads/tinta.jpg', embalagensMaster: [{ codigoBarras: 'CX-TIN-6', quantidade: 6 }] }],
    saldosEndereco: [{ id: 's1', produtoId: 'pa', endereco: 'B-01-10', quantidade: 20 }],
    pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao' }],
    requisicoes: [
      {
        id: 'r1',
        numero: 1,
        tipoOperacao: 'separacao',
        status: 'disponivel',
        prioridade: 2,
        pedidoVendaId: 'p1',
        pedidoVendaNumero: 7,
        clienteNome: 'Mercado Bom',
        modalidade: 'no_ato',
        origemCodigo: 'B-01-10',
        produtoId: 'pa',
        produtoNome: 'Tinta',
        quantidade: 8,
        qtdExecutada: 0,
        responsavelId: null,
        eventos: [],
        createdAt: T0.toISOString(),
      },
    ],
    registrosPonto: [],
  } as unknown as Banco
}

const missoesDe = (b: Banco) => b.missoesSeparacao as unknown as MissaoRegistro[]
const acao = (b: Banco, id: string, nome: string, corpo: Record<string, unknown>, agora: Date) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', id, nome], new URLSearchParams(), corpo, ana, acesso, agora)
const tela = (r: { corpo: unknown }) => (r.corpo as { missao: MissaoTela }).missao
const saldo = (b: Banco) => Number((b.saldosEndereco as unknown as Registro[])[0].quantidade)
const feito = (b: Banco) => Number((b.requisicoes as unknown as Registro[])[0].qtdExecutada)

function missaoAceita() {
  const b = bancoBase()
  marcarPresenca('f1', T0.getTime())
  convocarEquipe(b, T0)
  const id = missoesDe(b)[0].id
  acao(b, id, 'aceitar', {}, mais(10))
  return { b, id }
}

describe('Minha missão: desfazer a última leitura', () => {
  beforeEach(() => tirarPresenca('f1'))

  it('a tela recebe a foto do produto', () => {
    const { b, id } = missaoAceita()
    const m = tela(acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(20)))
    expect(m.itens[0].fotoUrl).toBe('/uploads/tinta.jpg')
    expect(m.desfazer).toBeNull()
  })

  it('desfaz a caixa lida por engano: a conta do item e o saldo do endereço voltam', () => {
    const { b, id } = missaoAceita()
    acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(20))
    acao(b, id, 'bipar', { valor: '789001' }, mais(21))
    const depois = tela(acao(b, id, 'bipar', { valor: 'CX-TIN-6' }, mais(22)))
    expect(depois.desfazer).toEqual({ requisicaoId: 'r1', soma: 6 })
    expect(feito(b)).toBe(7)
    const saldoComCaixa = saldo(b)

    const desfeita = tela(acao(b, id, 'desfazer', {}, mais(23)))
    expect(feito(b)).toBe(1)
    expect(saldo(b)).toBe(saldoComCaixa + (saldoComCaixa < 20 ? 6 : 0))
    expect(desfeita.desfazer).toBeNull()
    expect(missoesDe(b)[0].estornos).toBe(1)
  })

  it('missão devolvida pelo supervisor: quem recebe não desfaz a leitura de quem saiu (item 113)', () => {
    const { b, id } = missaoAceita()
    acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(20))
    acao(b, id, 'bipar', { valor: '789001' }, mais(21))
    const chefe: Registro = { id: 's1', nome: 'Chefe' }
    tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', id, 'devolver'], new URLSearchParams(), { motivo: 'trocou o turno' }, chefe, { supervisor: true, verEquipe: true }, mais(22))
    expect(missoesDe(b)[0].ultimaSoma).toBeNull()
    expect(feito(b)).toBe(1)
  })

  it('sair do sistema desliga o "disponível" do aparelho (item 113)', () => {
    sessionStorage.setItem('separacao-disponivel', '1')
    // Este ambiente de teste não tem localStorage.
    vi.stubGlobal('localStorage', { removeItem: () => {} })
    limparSessaoLocal()
    vi.unstubAllGlobals()
    expect(sessionStorage.getItem('separacao-disponivel')).toBeNull()
  })

  it('falta cuja ordem foi cancelada sai da lista e do alerta do supervisor (item 67)', () => {
    const { b, id } = missaoAceita()
    const chefe: Registro = { id: 's1', nome: 'Chefe' }
    const painel = () =>
      tratarMissoesSeparacao(b, 'GET', ['missoes-separacao', 'indicadores'], new URLSearchParams(), {}, chefe, { supervisor: true, verEquipe: true }, mais(30)).corpo as { faltas: unknown[]; alertas: { tipo: string }[] }
    acao(b, id, 'falta', { requisicaoId: 'r1', motivo: 'nao_encontrado' }, mais(25))
    expect(painel().faltas).toHaveLength(1)
    tratarRequisicoes(b, 'POST', ['requisicoes', 'r1', 'cancelar'], new URLSearchParams(), { motivo: 'cliente desistiu' }, chefe)
    expect(painel().faltas).toHaveLength(0)
    expect(painel().alertas.some((a) => a.tipo === 'faltas')).toBe(false)
  })

  it('só desfaz uma vez, e não desfaz depois de informar falta', () => {
    const { b, id } = missaoAceita()
    acao(b, id, 'bipar', { valor: 'B-01-10' }, mais(20))
    acao(b, id, 'bipar', { valor: '789001' }, mais(21))
    acao(b, id, 'desfazer', {}, mais(22))
    expect(() => acao(b, id, 'desfazer', {}, mais(23))).toThrow(/Não há leitura para desfazer/)
    expect(feito(b)).toBe(0)

    acao(b, id, 'bipar', { valor: '789001' }, mais(24))
    acao(b, id, 'falta', { requisicaoId: 'r1', motivo: 'nao_encontrado' }, mais(25))
    expect(() => acao(b, id, 'desfazer', {}, mais(26))).toThrow(/Não há leitura para desfazer/)
  })
})