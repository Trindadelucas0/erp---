/** Ficha da requisição: desbloquear, disponibilizar e salvar sem perder o que não mudou. */
import { beforeEach, describe, expect, it } from 'vitest'
import { mudancasDaFicha, requisicaoParaForm } from '@/components/requisicoes-wms/formulario-campos-requisicao'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { convocarEquipe } from './convocacao'
import { tratarRequisicoes } from './logistica'
import { marcarPresenca, tirarPresenca, tratarMissoesSeparacao } from './missoes-separacao'

const chefe: Registro = { id: 's1', nome: 'Chefe' }
const ana: Registro = { id: 'f1', nome: 'Ana Separadora' }

const separacao = (id: string, numero: number, produtoId: string) => ({
  id,
  numero,
  tipoOperacao: 'separacao',
  status: 'disponivel',
  prioridade: 3,
  pedidoVendaId: 'p1',
  pedidoVendaNumero: 7,
  origemCodigo: null,
  produtoId,
  produtoNome: produtoId,
  quantidade: 1,
  qtdExecutada: 0,
  baixaEndereco: 0,
  responsavelId: null,
  eventos: [],
  createdAt: new Date().toISOString(),
})

function banco(requisicoes: Record<string, unknown>[]): Banco {
  return {
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [{ id: 'f1', nome: 'Ana Separadora', cargoId: 'c1', acesso: { habilitado: true } }],
    registrosPonto: [],
    produtos: [
      { id: 'pa', sku: 'TIN-1', codigoBarras: '7890001', nomeVenda: 'Tinta', estoque: 60 },
      { id: 'pb', sku: 'ROL-1', codigoBarras: '7890002', nomeVenda: 'Rolo', estoque: 60 },
    ],
    pedidosVenda: [{ id: 'p1', numero: 7, status: 'em_separacao', itens: [{ id: 'i1', produtoId: 'pa', quantidade: 1 }, { id: 'i2', produtoId: 'pb', quantidade: 1 }] }],
    enderecosWms: [{ id: 'e1', codigoCompleto: 'A-01', status: 'ativo' }, { id: 'e2', codigoCompleto: 'A-02', status: 'ativo' }],
    requisicoes,
  } as unknown as Banco
}
const chamar = (b: Banco, metodo: string, caminho: string[], corpo: Record<string, unknown> = {}) =>
  (tratarRequisicoes(b, metodo, ['requisicoes', ...caminho], new URLSearchParams(), corpo, chefe).corpo as { requisicao: RequisicaoWms }).requisicao
const missao = (b: Banco) => (b.missoesSeparacao as unknown as MissaoRegistro[])[0]
const naMissao = (b: Banco, acao: string, corpo: Record<string, unknown> = {}) =>
  tratarMissoesSeparacao(b, 'POST', ['missoes-separacao', missao(b).id, acao], new URLSearchParams(), corpo, ana, { supervisor: false, verEquipe: false })

beforeEach(() => tirarPresenca('f1'))

describe('desbloquear e disponibilizar (item 59)', () => {
  it('ordem avulsa volta para a fila, ou para quem estava com ela', () => {
    const b = banco([{ id: 'q1', numero: 1, tipoOperacao: 'limpeza', status: 'pendente', responsavelId: null, eventos: [] }])
    expect(chamar(b, 'POST', ['q1', 'disponibilizar']).status).toBe('disponivel')
    chamar(b, 'POST', ['q1', 'bloquear'], { motivo: 'piso molhado' })
    expect(chamar(b, 'POST', ['q1', 'desbloquear']).status).toBe('disponivel')
    ;(b.requisicoes as Registro[])[0].responsavelId = 'f1'
    chamar(b, 'POST', ['q1', 'bloquear'], { motivo: 'piso molhado' })
    expect(chamar(b, 'POST', ['q1', 'desbloquear']).status).toBe('atribuida')
    expect(() => chamar(b, 'POST', ['q1', 'desbloquear'])).toThrow(/não está bloqueada/)
  })

  it('item de missão em andamento volta em execução com a pessoa, e a missão conclui', () => {
    const b = banco([separacao('r1', 1, 'pa'), separacao('r2', 2, 'pb')])
    marcarPresenca('f1')
    convocarEquipe(b)
    chamar(b, 'POST', ['r2', 'bloquear'], { motivo: 'conferir' })
    naMissao(b, 'aceitar')
    expect(chamar(b, 'POST', ['r2', 'desbloquear'])).toMatchObject({ status: 'em_execucao', responsavelId: 'f1' })
    naMissao(b, 'bipar', { valor: '7890001' })
    naMissao(b, 'bipar', { valor: '7890002' })
    naMissao(b, 'concluir', { volumes: 1 })
    expect((b.pedidosVenda as Registro[])[0].status).toBe('separado')
  })
})

describe('busca, prioridade e páginas da lista (item 68)', () => {
  const lista = (b: Banco, params: Record<string, string>) =>
    tratarRequisicoes(b, 'GET', ['requisicoes'], new URLSearchParams(params), {}, chefe).corpo as { itens: RequisicaoWms[]; total: number; resumoPorStatus: Record<string, number> }
  const numeros = (b: Banco, params: Record<string, string>) => lista(b, params).itens.map((r) => r.numero)
  const varias = () =>
    banco([
      { id: 'q1', numero: 1, tipoOperacao: 'reposicao', status: 'disponivel', prioridade: 1, produtoId: 'pa', produtoNome: 'Tinta Acrílica', produtoSku: 'TIN-1', origemCodigo: 'B-07', eventos: [], createdAt: '1' },
      { id: 'q2', numero: 2, tipoOperacao: 'armazenagem', status: 'disponivel', prioridade: 3, produtoId: 'pb', destinoCodigo: 'A-02', eventos: [], createdAt: '2' },
      { id: 'q3', numero: 30, tipoOperacao: 'limpeza', status: 'concluida', prioridade: 3, clienteNome: 'Mercado Bom', eventos: [], createdAt: '3', updatedAt: '3' },
    ])

  it('acha por número, produto sem acento, código de barras, endereço e cliente', () => {
    const b = varias()
    expect(numeros(b, { q: 'req-00030' })).toEqual([30])
    expect(numeros(b, { q: 'acrilica tin' })).toEqual([1])
    expect(numeros(b, { q: '7890002' })).toEqual([2])
    expect(numeros(b, { q: 'a-02' })).toEqual([2])
    expect(numeros(b, { q: 'mercado' })).toEqual([30])
    expect(numeros(b, { q: 'nada disso' })).toEqual([])
  })

  it('filtra prioridade, conta todos os status e não some com a página que deixou de existir', () => {
    const b = varias()
    expect(numeros(b, { prioridade: '1' })).toEqual([1])
    expect(lista(b, { status: 'concluida' })).toMatchObject({ total: 1, resumoPorStatus: { _total: 3, disponivel: 2, concluida: 1 } })
    expect(numeros(b, { pagina: '2', limite: '2' })).toEqual([30])
    expect(numeros(b, { pagina: '9', limite: '2' })).toEqual([30])
  })
})

describe('salvar a ficha (item 66)', () => {
  const reposicao = () => ({ id: 'q1', numero: 1, tipoOperacao: 'reposicao', status: 'disponivel', prioridade: 3, produtoId: 'pa', quantidade: 10, origemCodigo: 'P-SEM-CADASTRO', destinoCodigo: 'A-01', responsavelId: null, eventos: [] })

  it('mudar só a prioridade não apaga origem nem destino, mesmo mandando a ficha inteira', () => {
    const b = banco([reposicao()])
    const item = chamar(b, 'GET', ['q1'])
    expect(item).toMatchObject({ origemEnderecoId: null, destinoEnderecoId: 'e1' })
    const r = chamar(b, 'PATCH', ['q1'], { prioridade: 1, origemEnderecoId: null, destinoEnderecoId: 'e1', produtoId: 'pa', quantidade: 10, responsavelId: null })
    expect(r).toMatchObject({ prioridade: 1, origemCodigo: 'P-SEM-CADASTRO', destinoCodigo: 'A-01', quantidade: 10 })
    expect(mudancasDaFicha({ ...requisicaoParaForm(item), prioridade: '1' }, item)).toEqual({ prioridade: 1 })
  })

  it('trocar o endereço vale; limpar o destino de uma reposição é recusado', () => {
    const b = banco([reposicao()])
    expect(chamar(b, 'PATCH', ['q1'], { destinoEnderecoId: 'e2' }).destinoCodigo).toBe('A-02')
    expect(() => chamar(b, 'PATCH', ['q1'], { destinoEnderecoId: null })).toThrow(/endereço de destino/)
    expect(chamar(b, 'PATCH', ['q1'], { origemEnderecoId: 'e1' }).origemCodigo).toBe('A-01')
    expect(chamar(b, 'PATCH', ['q1'], { origemEnderecoId: null }).origemCodigo).toBeNull()
    expect(() => chamar(b, 'PATCH', ['q1'], { destinoEnderecoId: 'nao-existe' })).toThrow(/não encontrado/)
  })

  it('ordem em missão: muda a prioridade (dela e da missão); trocar o responsável continua recusado', () => {
    const b = banco([separacao('r1', 1, 'pa'), separacao('r2', 2, 'pb')])
    convocarEquipe(b)
    expect(chamar(b, 'PATCH', ['r1'], { prioridade: 1, responsavelId: null }).prioridade).toBe(1)
    expect(missao(b).prioridade).toBe(1)
    expect(() => chamar(b, 'PATCH', ['r1'], { responsavelId: 'f1' })).toThrow(/faz parte da missão/)
  })
})
