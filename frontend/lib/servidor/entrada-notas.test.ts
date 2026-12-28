import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: (_: unknown, senha: string) => senha === 'certa',
  montarPerfilPessoa: (_: unknown, f: { telas?: string[] }) => ({ ehAdmin: false, paginasPermitidas: (f.telas ?? []).map((chave) => ({ chave })) }),
}))

import { convocarEquipe } from './convocacao'
import { contagemConvocadaPara, tratarEntradaNotas } from './entrada-notas'
import { marcarPresenca, tirarPresenca } from './missoes-separacao'

const CHAVE = '35261212345678000195550010000012341000012345'
const XML = `<?xml version="1.0" encoding="UTF-8"?>
<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe${CHAVE}" versao="4.00">
<ide><nNF>1234</nNF><serie>1</serie><dhEmi>2026-12-01T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>12345678000195</CNPJ><xNome>Cimentos &amp; Cia</xNome></emit>
<det nItem="1"><prod><cProd>F-CIM</cProd><cEAN>7891000000011</cEAN><xProd>CIMENTO CP II 50KG</xProd><NCM>25232910</NCM><uCom>SC</uCom><qCom>40.0000</qCom><vUnCom>30.00</vUnCom><vProd>1200.00</vProd></prod></det>
<det nItem="2"><prod><cProd>F-PAR</cProd><cEAN>SEM GTIN</cEAN><xProd>PARAFUSO CX C/100</xProd><NCM>73181500</NCM><uCom>CX</uCom><qCom>2</qCom><vUnCom>50.00</vUnCom><vProd>100.00</vProd></prod></det>
<total><ICMSTot><vNF>1300.00</vNF></ICMSTot></total>
</infNFe></NFe></nfeProc>`

const usuario = { id: 'u1', nome: 'Ana' } as Registro

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    produtos: [
      { id: 'p1', nomeVenda: 'Cimento 50kg', sku: 'CIM', unidade: 'SC', codigoBarras: '7891000000011', estoque: 0, enderecosEstoque: [] },
      { id: 'p2', nomeVenda: 'Parafuso', sku: 'PAR', unidade: 'UN', estoque: 0, enderecosEstoque: [] },
    ],
    fornecedores: [{ id: 'f1', nomeFantasia: 'Cimentos', cnpj: '12.345.678/0001-95' }],
    cargos: [{ id: 'c1', nome: 'Separador', funcoes: ['separacao'] }],
    funcionarios: [
      { id: 'op1', nome: 'Beto', cargoId: 'c1', acesso: { habilitado: true }, telas: ['contagens'] },
      { id: 'op2', nome: 'Caio', cargoId: 'c1', acesso: { habilitado: true }, telas: [] },
    ],
    enderecosWms: [{ id: 'e3', localId: 'local-01', area: 'recebimento', codigo: 'REC', codigoCompleto: '01-REC', status: 'ativo' }],
    estruturaWms: [{ id: 'local-01', nivel: 'departamento', codigo: '01', nome: '01', parentId: null, sequencia: 1, status: 'ativo' }],
    saldosEndereco: [],
    requisicoes: [],
    movimentosEstoque: [],
    movimentosEndereco: [],
    pedidosVenda: [],
    devolucoesVenda: [],
    ...extra,
  } as unknown as Banco
}

type Corpo = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const chamar = (b: Banco, metodo: string, caminho: string, corpo: Record<string, unknown> = {}) => {
  const [rota, query = ''] = caminho.split('?')
  return tratarEntradaNotas(b, metodo, rota.split('/'), new URLSearchParams(query), corpo, usuario)?.corpo as Corpo
}
const falha = (f: () => unknown) => {
  try {
    f()
  } catch (e) {
    return { mensagem: (e as Error).message, status: (e as { status?: number }).status }
  }
  return { mensagem: '', status: 0 }
}

/** Importa, vincula o parafuso (caixa com 100), lança e libera para contagem (sem ninguém no coletor: fica na fila). */
function ateContagem(b: Banco): string {
  const { id } = chamar(b, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: XML })
  const nota = chamar(b, 'GET', `entrada-notas/${id}`).nota
  const parafuso = nota.itens.find((i: Corpo) => !i.produtoId)
  chamar(b, 'POST', `entrada-notas/${id}/vincular-item`, { itemId: parafuso.id, produtoId: 'p2', itensPorEmbalagem: 100 })
  chamar(b, 'POST', `entrada-notas/${id}/definir-vencimentos`, { parcelas: [{ indice: 0, vencimento: '2026-12-31' }] })
  chamar(b, 'POST', `entrada-notas/${id}/lancar`, { modo: 'contagem' })
  chamar(b, 'POST', `entrada-notas/${id}/liberar-para-contagem`)
  return id
}

/** Abre a sessão, digita as quantidades (cimento, parafuso) e finaliza. */
function contar(b: Banco, id: string, quantidades: [number, number], confirmarDivergencia = false) {
  const sessaoId = chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }).id
  const sessao = chamar(b, 'GET', `contagens/${sessaoId}`)
  const itensQtd = sessao.itens.map((i: Corpo) => ({ itemId: i.id, qtdContada: i.produtoId === 'p1' ? quantidades[0] : quantidades[1] }))
  return chamar(b, 'POST', `contagens/${sessaoId}/finalizar`, { versao: sessao.versao, itensQtd, confirmarDivergencia })
}

beforeEach(() => {
  tirarPresenca('op1')
  tirarPresenca('op2')
})

describe('entrada de notas ligada à logística', () => {
  it('a nota importada aparece em análise e só sai dela com fornecedor cadastrado e itens ligados', () => {
    const b = banco()
    const { id, mensagem } = chamar(b, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: XML })
    expect(mensagem).toContain('1 item(ns) para ligar')
    const lista = chamar(b, 'GET', 'focus-nfe/nfe-recebidas?painel=analise&dataDe=2026-12-01&dataAte=2026-12-31').notas
    expect(lista).toMatchObject([{ id, chaveNfe: CHAVE, statusEntrada: 'em_analise', etapaAtual: 'cadastro' }])
    expect(chamar(b, 'GET', 'focus-nfe/nfe-recebidas?painel=analise&dataDe=2027-01-01').notas).toEqual([])
    expect(falha(() => chamar(b, 'POST', `entrada-notas/${id}/lancar`, { modo: 'contagem' })).mensagem).toContain('Falta ligar 1 item')

    // Sem o fornecedor no cadastro a nota entra, mas não anda.
    const semFornecedor = banco({ fornecedores: [] })
    const outra = chamar(semFornecedor, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: XML })
    expect(outra.mensagem).toContain('não está cadastrado')
    expect(chamar(semFornecedor, 'GET', `entrada-notas/${outra.id}`).nota.analise.cadastro.status).toBe('bloqueante')
    expect(falha(() => chamar(semFornecedor, 'POST', `entrada-notas/${outra.id}/lancar`, { modo: 'contagem' })).mensagem).toContain('não está cadastrado')
  })

  it('contagem cancelada: a nota volta para a fila na hora, sem o nome de quem cancelou', () => {
    const b = banco()
    const id = ateContagem(b)
    const nota = (b.recebimentosCompra as Registro[]).find((r) => r.id === id)!
    // Como se a convocação tivesse entregado a nota a quem vai cancelar.
    Object.assign(nota, { contagemResponsavelId: 'u1', contagemResponsavelNome: 'Ana' })
    const sessaoId = chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }).id
    const sessao = chamar(b, 'GET', `contagens/${sessaoId}`)
    chamar(b, 'POST', `contagens/${sessaoId}/cancelar`, { versao: sessao.versao })
    expect([nota.contagemResponsavelId, nota.contagemResponsavelNome]).toEqual([null, null])
    expect(chamar(b, 'GET', 'contagens/disponiveis').notas).toMatchObject([{ id }])
  })

  it('contagem que bate: a logística conta às cegas e a mercadoria entra no estoque na hora', () => {
    const b = banco()
    const id = ateContagem(b)
    // Ninguém disponível no coletor: a nota espera na fila e quem tem a tela Contagens pode começar.
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota).toMatchObject({ statusEntrada: 'entrada_contagem', contagemResponsavelNome: null })
    expect(chamar(b, 'GET', 'contagens/disponiveis').notas).toMatchObject([{ id, numero: '1234' }])

    const sessaoId = chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }).id
    const sessao = chamar(b, 'GET', `contagens/${sessaoId}`)
    // Quem conta não vê a quantidade da nota.
    expect(Object.keys(sessao.itens[0])).not.toContain('qtdEsperada')
    expect(chamar(b, 'GET', 'contagens/disponiveis')).toMatchObject({ notas: [], sessoesAtivas: [{ id: sessaoId }] })
    const bip = chamar(b, 'POST', `contagens/${sessaoId}/bip`, { codigoBarras: '7891000000011', versao: sessao.versao })
    expect(bip).toMatchObject({ incremento: 1, item: { produtoId: 'p1', qtdContada: 1 } })
    expect(falha(() => chamar(b, 'POST', `contagens/${sessaoId}/bip`, { codigoBarras: '7891000000011', versao: sessao.versao })).mensagem).toContain('Outro operador')
    const itensQtd = sessao.itens.map((i: Corpo) => ({ itemId: i.id, qtdContada: i.produtoId === 'p1' ? 40 : 200 }))
    const fim = chamar(b, 'POST', `contagens/${sessaoId}/finalizar`, { versao: bip.versao, itensQtd })
    expect(fim).toMatchObject({ ok: true, divergentes: [], sessao: { status: 'ok' } })

    // Bateu com a nota: entra sozinha, sem baixa com senha.
    const nota = chamar(b, 'GET', `entrada-notas/${id}`).nota
    expect(nota).toMatchObject({ statusEntrada: 'entrada_consolidada', estoqueLancado: true, estoqueResumo: { itensProcessados: 2 }, contagemResponsavelNome: 'Ana' })
    expect(nota.contasPagar).toHaveLength(1)
    expect((b as unknown as { movimentosEstoque: unknown[] }).movimentosEstoque).toHaveLength(2)
    expect(chamar(b, 'GET', 'focus-nfe/nfe-recebidas?painel=consolidada').notas).toHaveLength(1)

    chamar(b, 'POST', `entrada-notas/${id}/auditar`)
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.auditadaPorNome).toBe('Ana')
  })

  it('contagem diferente: resolver com o fornecedor por contato dá entrada e deixa pendência', () => {
    const b = banco()
    const id = ateContagem(b)
    const previa = contar(b, id, [38, 200])
    expect(previa).toMatchObject({ ok: false, divergentes: ['Cimento 50kg'], sessao: { status: 'em_andamento' } })
    const fim = chamar(b, 'POST', `contagens/${previa.sessao.id}/finalizar`, { versao: previa.sessao.versao, confirmarDivergencia: true })
    expect(fim.sessao.status).toBe('divergente')

    const nota = chamar(b, 'GET', `entrada-notas/${id}`).nota
    expect(nota).toMatchObject({ statusEntrada: 'entrada_contagem_divergente', situacaoCompra: 'divergente', podeDevolver: true })
    expect(nota.resultadoContagem.itens.find((i: Corpo) => i.produtoId === 'p1')).toMatchObject({ qtdEsperada: 40, qtdContada: 38, diferenca: -2, statusItem: 'divergente' })
    expect(falha(() => chamar(b, 'POST', `entrada-notas/${id}/baixar-contagem`, { senha: 'certa' })).status).toBe(409)
    expect(falha(() => chamar(b, 'POST', `entrada-notas/${id}/resolver-divergencia`, { resolucao: 'contato', motivo: '' })).mensagem).toContain('motivo')

    const aceita = chamar(b, 'POST', `entrada-notas/${id}/resolver-divergencia`, { resolucao: 'contato', motivo: 'Fornecedor manda o resto na semana que vem' }).nota
    expect(aceita).toMatchObject({ statusEntrada: 'entrada_consolidada', pendenciaFornecedor: { aberta: true } })
    expect(chamar(b, 'POST', `entrada-notas/${id}/resolver-pendencia`, { texto: 'Chegaram os 2 sacos' }).nota.pendenciaFornecedor).toMatchObject({ aberta: false, resolvidaPor: 'Ana' })
  })

  it('voltar para contagem zera só o que divergiu e a nova sessão já traz o que bateu', () => {
    const b = banco()
    const id = ateContagem(b)
    contar(b, id, [38, 200], true)
    chamar(b, 'POST', `entrada-notas/${id}/voltar-para-contagem`)
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.statusEntrada).toBe('entrada_contagem')
    const sessaoId = chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }).id
    const itens = chamar(b, 'GET', `contagens/${sessaoId}`).itens
    expect(itens.map((i: Corpo) => [i.produtoId, i.qtdContada])).toEqual([['p1', 0], ['p2', 200]])
  })

  it('convocação ativa: a nota vai para quem está disponível no coletor e volta à fila se a pessoa sai', () => {
    const b = banco()
    // Caio está no coletor, mas o cargo dele não abre a tela Contagens: não é convocado.
    marcarPresenca('op2')
    const id = ateContagem(b)
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.contagemResponsavelNome).toBeNull()
    expect(contagemConvocadaPara(b, 'op2')).toBeNull()

    marcarPresenca('op1')
    expect(convocarEquipe(b).contagens).toBe(1)
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.contagemResponsavelNome).toBe('Beto')
    expect(contagemConvocadaPara(b, 'op1')).toMatchObject({ sessaoAbertaId: null, notas: [{ id, numero: '1234' }] })
    // Convocada para o Beto: outra pessoa não começa.
    expect(falha(() => chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }))).toMatchObject({ status: 409 })

    // Recebeu missão de separação antes de começar: a contagem volta para a fila.
    const solto = b as unknown as { missoesSeparacao: unknown[]; requisicoes: unknown[] }
    solto.requisicoes = [{ id: 'q1', tipoOperacao: 'separacao', status: 'em_execucao', missaoId: 'm1', responsavelId: 'op1' }]
    solto.missoesSeparacao = [{ id: 'm1', numero: 1, status: 'em_execucao', responsavelId: 'op1', requisicaoIds: ['q1'], recusas: [], pausas: [] }]
    expect(convocarEquipe(b).contagens).toBe(0)
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.contagemResponsavelNome).toBeNull()
    solto.missoesSeparacao = []
    solto.requisicoes = []
    expect(convocarEquipe(b).contagens).toBe(1)

    // Saiu do coletor sem começar: volta para a fila e quem abrir a tela Contagens pode contar.
    tirarPresenca('op1')
    expect(chamar(b, 'GET', 'contagens/disponiveis').notas).toMatchObject([{ id, contagemResponsavelNome: null }])
    expect(chamar(b, 'POST', 'contagens', { nfeRecebidaIds: [id] }).id).toBeTruthy()
    expect(chamar(b, 'GET', `entrada-notas/${id}`).nota.contagemResponsavelNome).toBe('Ana')
  })

  it('recusar a nota (manifestação) cancela a entrada e registra o motivo', () => {
    const b = banco()
    const { id } = chamar(b, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: XML })
    expect(falha(() => chamar(b, 'POST', `entrada-notas/${id}/manifestar`, { tipo: 'nao_realizada', justificativa: 'curta' })).mensagem).toContain('justificativa')
    const nota = chamar(b, 'POST', `entrada-notas/${id}/manifestar`, { tipo: 'desconhecimento' }).nota
    expect(nota).toMatchObject({ statusEntrada: 'cancelada', manifestacaoDestinatario: 'desconhecimento_da_operacao' })
    expect(chamar(b, 'GET', 'focus-nfe/nfe-recebidas?painel=cancelada').notas).toHaveLength(1)
    expect(chamar(b, 'GET', 'focus-nfe/nfe-recebidas?painel=analise').notas).toHaveLength(0)

    // Depois da entrada no estoque não dá mais para recusar.
    const outro = banco()
    const consolidada = ateContagem(outro)
    contar(outro, consolidada, [40, 200])
    expect(falha(() => chamar(outro, 'POST', `entrada-notas/${consolidada}/manifestar`, { tipo: 'desconhecimento' }))).toMatchObject({ status: 409 })
  })

  it('o que não existe nesta versão responde com aviso escrito', () => {
    const b = banco()
    const { id } = chamar(b, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: XML })
    expect(falha(() => chamar(b, 'GET', `focus-nfe/nfe-recebidas/${id}/danfe`)).mensagem).toContain('não está disponível')
    expect(falha(() => chamar(b, 'POST', `entrada-notas/${id}/vincular-cte`, { chaveCte: '1' })).mensagem).toContain('CT-e')
    expect(falha(() => chamar(b, 'GET', `entrada-notas/${id}/precificacao`)).mensagem).toContain('precificação')
    expect(tratarEntradaNotas(b, 'GET', ['focus-nfe', 'nfe-recebidas', id, 'xml'], new URLSearchParams(), {}, usuario)?.texto).toContain('<nfeProc')
    expect(chamar(b, 'GET', `focus-nfe/nfe-recebidas/${id}/xml?modo=visualizar`).visualizacao.itens).toHaveLength(2)
  })
})
