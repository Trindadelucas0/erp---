// @vitest-environment node
/**
 * Anexos e envio do pedido de compra pela API de verdade, num banco de teste em pasta temporária
 * (itens 12 e 27): anexar, listar, baixar e excluir sem nunca apagar o registro.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

type Tratar = (req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) => Promise<Response>

const pastaOriginal = process.cwd()
let pasta = ''
let tratar: Tratar

const agora = new Date().toISOString()
const pessoa = (id: string, cargoId: string) => ({ id, nome: id, cargoId, ativo: true, acesso: { habilitado: true } })
const cargo = (id: string, nome: string, paginas: string[], permissoes: string[]) => ({ id, nome, acesso: { administrador: false, paginas, permissoes } })

const bancoDeTeste = () => ({
  empresas: [{ id: 'e1', name: 'Empresa teste', active: true }],
  cargos: [
    { id: 'cg-admin', nome: 'Administrador', acesso: { administrador: true, paginas: [], permissoes: [] } },
    cargo('cg-vend', 'Vendedor', ['orcamentos'], ['vendas:view', 'vendas:create', 'vendas:edit']),
    cargo('cg-fin', 'Financeiro', ['contas-a-pagar', 'contas-a-receber'], ['financeiro:view']),
  ],
  funcionarios: [pessoa('adm', 'cg-admin'), pessoa('vend', 'cg-vend'), pessoa('fin', 'cg-fin')],
  sessoes: Object.fromEntries(['adm', 'vend', 'fin'].map((p) => [`tk-${p}`, { pessoaId: p, criadaEm: agora }])),
  fornecedores: [
    { id: 'f1', razaoSocial: 'Cimentos Beta Ltda', cnpj: '99.888.777/0001-66', celular: '(11) 98888-7777', celularWhatsapp: true, ativo: true },
    { id: 'f2', razaoSocial: 'Sem Telefone Ltda', ativo: true },
  ],
  produtos: [{ id: 'p1', sku: '1', nomeVenda: 'Cimento', unidade: 'UN', ativo: true }],
  contasAPagar: [{ id: 'cp1', codigo: 'CP1', status: 'aberto', valorTotal: 80, saldoDevedor: 80, baixas: [] }],
  contasAReceber: [
    { id: 'cr1', codigo: 'CR1', status: 'aberto', valorTotal: 80, saldoDevedor: 80, baixas: [] },
    { id: 'cr2', codigo: 'CR2', status: 'cancelado', valorTotal: 80, saldoDevedor: 0, baixas: [] },
  ],
  orcamentos: [
    { id: 'o1', numero: '1', status: 'em_aberto', vendedorId: 'vend', itens: [] },
    { id: 'o2', numero: '2', status: 'em_aberto', vendedorId: 'adm', itens: [] },
  ],
  pedidosCompra: [
    {
      id: 'pc1',
      numero: 1,
      status: 'enviado',
      fornecedorPessoaId: 'f1',
      fornecedorNome: 'Cimentos Beta Ltda',
      creditoFornecedorId: 'c1',
      creditoAplicado: 5,
      aprovadoEm: '2026-01-01',
      prazosPagamento: [{ numero: 1, dias: '30', vencimento: '2026-01-31', valor: '100' }],
      itens: [{ id: 'l1', produtoId: 'p1', produtoNome: 'Cimento', quantidade: 2, unidade: 'CX', precoUnitario: 50, itensPorEmbalagem: 10, qtdRecebida: 1, totalLiquido: 100 }],
      totalLiquido: 95,
    },
    { id: 'pc2', numero: 2, status: 'enviado', fornecedorPessoaId: 'f2', itens: [] },
  ],
})

async function chamar(metodo: string, caminho: string, corpo?: unknown, token = 'tk-adm') {
  const req = new NextRequest(`http://localhost/api${caminho}`, {
    method: metodo,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  })
  const resposta = await tratar(req, { params: Promise.resolve({ rota: caminho.split('/').filter(Boolean) }) })
  const bruto = Buffer.from(await resposta.arrayBuffer())
  let json: Record<string, never> = {}
  try {
    json = JSON.parse(bruto.toString('utf8'))
  } catch {
    // Download: o corpo é o arquivo.
  }
  return { status: resposta.status, json: json as Record<string, any>, bruto, cabecalhos: resposta.headers } // eslint-disable-line @typescript-eslint/no-explicit-any
}

const banco = () => JSON.parse(readFileSync(path.join(pasta, 'dados', 'db.json'), 'utf8')) as Record<string, Record<string, unknown>[]>
const registro = (colecao: string, id: string) => banco()[colecao].find((r) => r.id === id)
const arquivos = () => (existsSync(path.join(pasta, 'dados', 'anexos')) ? readdirSync(path.join(pasta, 'dados', 'anexos')) : [])
const PDF = Buffer.from('%PDF-1.4\nconteudo de teste')
const pdf = (nomeArquivo = 'boleto.pdf') => ({ nomeArquivo, mimeType: 'application/pdf', base64Arquivo: `data:application/pdf;base64,${PDF.toString('base64')}` })

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-anexos-teste-'))
  mkdirSync(path.join(pasta, 'dados'))
  writeFileSync(path.join(pasta, 'dados', 'db.json'), JSON.stringify(bancoDeTeste()))
  process.chdir(pasta)
  tratar = (await import('@/app/api/[...rota]/route')).POST as unknown as Tratar
}, 120_000)

afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('anexos de conta a pagar, conta a receber e orçamento', () => {
  it.each([
    ['contas-a-pagar', 'contasAPagar', 'cp1'],
    ['contas-a-receber', 'contasAReceber', 'cr1'],
    ['orcamentos', 'orcamentos', 'o1'],
  ])('%s: anexa, lista, baixa e exclui só o anexo', async (recurso, colecao, id) => {
    const antes = registro(colecao, id)
    const enviado = await chamar('POST', `/${recurso}/${id}/anexos`, pdf('../../boleto do mês.pdf'))
    expect(enviado.status).toBe(201)
    expect(enviado.json.anexo).toMatchObject({ mimeType: 'application/pdf', tamanhoBytes: PDF.length, usuario: { name: 'adm' } })
    expect(enviado.json.anexo.nomeArquivo).not.toMatch(/[\\/]/)

    const lista = await chamar('GET', `/${recurso}/${id}/anexos`)
    expect(lista.json.anexos).toHaveLength(1)

    const anexoId = enviado.json.anexo.id
    const baixado = await chamar('GET', `/${recurso}/${id}/anexos/${anexoId}/download`)
    expect(baixado.bruto.equals(PDF)).toBe(true)
    expect(baixado.cabecalhos.get('content-disposition')).toMatch(/^attachment/)

    expect((await chamar('DELETE', `/${recurso}/${id}/anexos/nao-existe`)).status).toBe(404)
    expect((await chamar('DELETE', `/${recurso}/${id}/anexos/${anexoId}`)).status).toBe(200)
    // O registro continua lá, igual ao que era, e o arquivo saiu do disco.
    expect(registro(colecao, id)).toEqual(antes)
    expect(arquivos()).toEqual([])
  })

  it('recusa tipo errado, conteúdo trocado, arquivo grande e registro que não existe ou está cancelado', async () => {
    const enviar = (id: string, extra: object) => chamar('POST', `/contas-a-receber/${id}/anexos`, { ...pdf(), ...extra })
    expect((await enviar('cr1', { mimeType: 'text/html' })).json.mensagem).toMatch(/Tipo de arquivo/)
    expect((await enviar('cr1', { base64Arquivo: Buffer.from('<script>x</script>').toString('base64') })).json.mensagem).toMatch(/não confere/)
    expect((await enviar('cr1', { base64Arquivo: Buffer.concat([PDF, Buffer.alloc(2.2 * 1024 * 1024)]).toString('base64') })).status).toBe(413)
    expect((await enviar('cr1', { base64Arquivo: '' })).status).toBe(400)
    expect((await enviar('nao-existe', {})).status).toBe(404)
    expect((await enviar('cr2', {})).status).toBe(409)
    expect(arquivos()).toEqual([])
  })

  it('confere a permissão: sem a tela não lê, sem "Editar" não anexa, e o orçamento de outro vendedor não abre', async () => {
    const { json } = await chamar('POST', '/contas-a-pagar/cp1/anexos', pdf())
    expect((await chamar('GET', '/contas-a-pagar/cp1/anexos', undefined, 'tk-fin')).json.anexos).toHaveLength(1)
    expect((await chamar('GET', '/contas-a-pagar/cp1/anexos', undefined, 'tk-vend')).status).toBe(403)
    expect((await chamar('GET', `/contas-a-pagar/cp1/anexos/${json.anexo.id}/download`, undefined, 'tk-vend')).status).toBe(403)
    expect((await chamar('POST', '/contas-a-pagar/cp1/anexos', pdf(), 'tk-fin')).status).toBe(403)
    // Editar basta para excluir o anexo (a permissão "Excluir" é do registro).
    const meu = await chamar('POST', '/orcamentos/o1/anexos', pdf(), 'tk-vend')
    expect(meu.status).toBe(201)
    expect((await chamar('DELETE', `/orcamentos/o1/anexos/${meu.json.anexo.id}`, undefined, 'tk-vend')).status).toBe(200)
    expect((await chamar('POST', '/orcamentos/o2/anexos', pdf(), 'tk-vend')).status).toBe(404)
  })

  it('excluir o registro leva os anexos junto, e a auditoria não guarda o arquivo', async () => {
    await chamar('POST', '/orcamentos/o2/anexos', pdf())
    const antes = arquivos().length
    expect((await chamar('DELETE', '/orcamentos/o2')).status).toBe(200)
    expect(arquivos()).toHaveLength(antes - 1)
    expect(banco().anexos.some((a) => a.registroId === 'o2')).toBe(false)
    expect(readFileSync(path.join(pasta, 'dados', 'auditoria.jsonl'), 'utf8')).not.toContain(PDF.toString('base64'))
  })
})

describe('pedido de compra: documento do fornecedor, envio e cópia', () => {
  it('anexa, pede ajuste, aprova o documento e então aprova o pedido', async () => {
    const enviado = await chamar('POST', '/pedidos-compra/pc1/anexos-fornecedor', pdf('proposta.pdf'))
    expect(enviado.status).toBe(201)
    const doc = `/pedidos-compra/pc1/anexos-fornecedor/${enviado.json.anexo.id}`
    const noPedido = async () => (await chamar('GET', '/pedidos-compra/pc1')).json.pedido.anexosFornecedor
    expect(await noPedido()).toMatchObject([{ nomeArquivo: 'proposta.pdf', statusConferencia: 'pendente', tipoAnexo: 'documento_fornecedor' }])

    expect((await chamar('POST', `${doc}/solicitar-ajuste`, { motivo: '' })).status).toBe(400)
    const ajuste = await chamar('POST', `${doc}/solicitar-ajuste`, { motivo: 'Preço diferente' })
    expect(ajuste.json.textoWhatsapp).toContain('Preço diferente')
    expect(await noPedido()).toMatchObject([{ statusConferencia: 'ajuste_solicitado', motivoAjuste: 'Preço diferente' }])

    expect((await chamar('POST', `${doc}/aprovar`)).status).toBe(200)
    expect(await noPedido()).toMatchObject([{ statusConferencia: 'aprovado', motivoAjuste: null }])
    expect((await chamar('DELETE', doc)).status).toBe(409)

    // Voltar para rascunho: o documento aprovado era do pedido de antes.
    const voltou = await chamar('POST', '/pedidos-compra/pc1/voltar-para-rascunho')
    expect(voltou.json.pedido).toMatchObject({ status: 'rascunho', anexosFornecedor: [{ statusConferencia: 'pendente' }] })
    expect((await chamar('POST', '/pedidos-compra/pc1/voltar-para-rascunho')).status).toBe(409)
    expect(registro('pedidosCompra', 'pc1')).not.toHaveProperty('anexosFornecedor')
  })

  it('enviar ao fornecedor só monta a mensagem; sem telefone, diz o que falta e não marca como enviado', async () => {
    expect((await chamar('POST', '/pedidos-compra/pc1/enviar-fornecedor')).status).toBe(409)
    const mensagem = await chamar('GET', '/pedidos-compra/pc1/mensagem-fornecedor')
    expect(mensagem.json.telefonesWhatsapp).toMatchObject([{ valor: '5511988887777' }])
    expect(mensagem.json.textoWhatsapp).toMatch(/pedido de compra nº 1[\s\S]*2 CX Cimento/)
    const semTelefone = await chamar('POST', '/pedidos-compra/pc2/enviar-fornecedor')
    expect(semTelefone.json).toMatchObject({ avisoWhatsappDisponivel: false, enviadoFornecedorEm: null })
  })

  it('duplicar cria um rascunho novo sem recebimento, crédito, aprovação nem datas', async () => {
    const r = await chamar('POST', '/pedidos-compra/pc1/copiar')
    expect(r.status).toBe(201)
    const novo = registro('pedidosCompra', r.json.pedido.id)!
    expect(novo).toMatchObject({ numero: 3, status: 'rascunho', fornecedorPessoaId: 'f1', creditoAplicado: null, totalPedido: 100, prazosPagamento: [{ dias: '30', vencimento: '' }] })
    expect(novo.aprovadoEm).toBeUndefined()
    const [item] = novo.itens as Record<string, unknown>[]
    expect(item).toMatchObject({ quantidade: 2, unidade: 'CX', itensPorEmbalagem: 10 })
    expect(item.qtdRecebida).toBeUndefined()
    expect(item.id).not.toBe('l1')
  })
})
