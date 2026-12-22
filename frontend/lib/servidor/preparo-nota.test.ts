import { describe, expect, it, vi } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

vi.mock('@/lib/servidor/acessos', () => ({
  senhaConfere: () => true,
  montarPerfilPessoa: () => ({ ehAdmin: false, paginasPermitidas: [] }),
}))

import { tratarEntradaNotas } from './entrada-notas'

const usuario = { id: 'u1', nome: 'Ana' } as Registro
const CHAVE = '3526121234567800019555001000001234100001'

type Item = { cProd?: string; ean?: string; nome?: string; ncm?: string; un?: string; qtd?: number; preco?: number; cfop?: string }
type Dados = { numero?: string; cnpj?: string; nome?: string; itens?: Item[]; vencimento?: string | null; semPagamento?: boolean; emissao?: string; frete?: string }

function xml({ numero = '1234', cnpj = '12345678000195', nome = 'Cimentos &amp; Cia', itens = [{}], vencimento = '2099-01-10', semPagamento = false, emissao = '2026-12-01', frete }: Dados = {}) {
  const total = itens.reduce((s, i) => s + (i.qtd ?? 10) * (i.preco ?? 100), 0).toFixed(2)
  const dets = itens
    .map((i, n) => `<det nItem="${n + 1}"><prod><cProd>${i.cProd ?? 'F-1'}</cProd><cEAN>${i.ean ?? 'SEM GTIN'}</cEAN><xProd>${i.nome ?? 'CIMENTO CP II'}</xProd><NCM>${i.ncm ?? '25232910'}</NCM><CFOP>${i.cfop ?? '5102'}</CFOP><uCom>${i.un ?? 'SC'}</uCom><qCom>${i.qtd ?? 10}</qCom><vUnCom>${i.preco ?? 100}</vUnCom><vProd>${((i.qtd ?? 10) * (i.preco ?? 100)).toFixed(2)}</vProd></prod></det>`)
    .join('')
  const cobranca = semPagamento
    ? '<pag><detPag><tPag>90</tPag><vPag>0.00</vPag></detPag></pag>'
    : `<cobr><dup><nDup>001</nDup>${vencimento ? `<dVenc>${vencimento}</dVenc>` : ''}<vDup>${total}</vDup></dup></cobr>`
  return `<nfeProc><NFe><infNFe Id="NFe${CHAVE}${numero.padStart(4, '0')}"><ide><nNF>${numero}</nNF><serie>1</serie><dhEmi>${emissao}T10:00:00-03:00</dhEmi></ide>
<emit><CNPJ>${cnpj}</CNPJ><xNome>${nome}</xNome><xFant>Cimentos</xFant><enderEmit><xLgr>Rua A</xLgr><nro>10</nro><xBairro>Centro</xBairro><cMun>3550308</cMun><xMun>Sao Paulo</xMun><UF>SP</UF><CEP>01001000</CEP><fone>1133334444</fone></enderEmit><IE>110042490114</IE><CRT>3</CRT></emit>
${dets}<total><ICMSTot><vNF>${total}</vNF></ICMSTot></total><transp>${frete ? `<modFrete>${frete}</modFrete>` : ''}<transporta><xNome>Transportes X</xNome></transporta><vol><qVol>3</qVol></vol></transp>${cobranca}</infNFe></NFe></nfeProc>`
}

function banco(extra: Record<string, unknown> = {}): Banco {
  return {
    produtos: [{ id: 'p1', nomeVenda: 'CIMENTO 50KG', sku: '1', unidade: 'SC', codigoBarras: '7891000000011', estoque: 0, enderecosEstoque: [] }],
    fornecedores: [{ id: 'f1', nome: 'Cimentos', cnpj: '12345678000195' }],
    funcionarios: [], cargos: [], enderecosWms: [], saldosEndereco: [], requisicoes: [], movimentosEstoque: [], contasAPagar: [], planosFinanceiros: [], ncms: [],
    ...extra,
  } as unknown as Banco
}

type Corpo = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const chamar = (b: Banco, metodo: string, caminho: string, corpo: Record<string, unknown> = {}) => {
  const [rota, query = ''] = caminho.split('?')
  return tratarEntradaNotas(b, metodo, rota.split('/'), new URLSearchParams(query), corpo, usuario)?.corpo as Corpo
}
const importar = (b: Banco, dados?: Dados): string => chamar(b, 'POST', 'focus-nfe/nfe-recebidas/importar-xml', { xml: xml(dados) }).id
const painel = (b: Banco, query = '') => chamar(b, 'GET', `entrada-notas/painel?${query}`)
const nota = (b: Banco, id: string) => chamar(b, 'GET', `entrada-notas/${id}`).nota
const lista = (b: Banco, nome: string) => ((b as unknown as Record<string, Corpo[]>)[nome] ?? [])
const erro = (f: () => unknown) => {
  try {
    f()
  } catch (e) {
    return (e as Error).message
  }
  return ''
}

describe('fila da entrada de notas', () => {
  it('mostra o que falta e uma ação por nota; pronta, sai de Para resolver', () => {
    const b = banco()
    const id = importar(b, { vencimento: null })
    const p = painel(b)
    expect(p.contagens).toMatchObject({ resolver: 1, receber: 0 })
    expect(p.notas[0]).toMatchObject({ id, acao: 'Ligar itens' })
    expect(p.notas[0].pendencias.map((x: Corpo) => x.tipo)).toEqual(['itens', 'vencimento'])

    const item = nota(b, id).itens[0]
    chamar(b, 'POST', `entrada-notas/${id}/vincular-item`, { itemId: item.id, produtoId: 'p1' })
    chamar(b, 'POST', `entrada-notas/${id}/definir-vencimentos`, { parcelas: [{ indice: 0, vencimento: '2099-02-01' }] })
    expect(painel(b, 'fila=receber').notas).toMatchObject([{ id, acao: 'Registrar chegada', pendencias: [] }])

    chamar(b, 'POST', `entrada-notas/${id}/liberar-para-contagem`)
    expect(painel(b, 'fila=conferencia').notas).toMatchObject([{ id, situacao: 'Na fila da contagem' }])
  })

  it('avisa a parcela vencida antes da entrada e põe a nota na frente', () => {
    const b = banco()
    importar(b, { numero: '1', emissao: '2025-01-01' })
    const vencida = importar(b, { numero: '2', vencimento: '2026-01-10' })
    const p = painel(b)
    expect(p.parcelasVencendo).toMatchObject([{ notaId: vencida, vencimento: '2026-01-10', valor: 1000 }])
    expect(p.notas[0]).toMatchObject({ id: vencida, venceAteHoje: true })
    // Filtrar a lista não esconde o aviso.
    expect(painel(b, 'busca=nada-disso')).toMatchObject({ total: 0, parcelasVencendo: [{ notaId: vencida }] })
  })

  it('busca por fornecedor, item, número e CNPJ colado', () => {
    const b = banco()
    importar(b)
    for (const busca of ['cimentos', 'cp ii', '1234', '12.345.678/0001-95']) expect(painel(b, `busca=${encodeURIComponent(busca)}`).total).toBe(1)
    expect(painel(b, 'dataDe=2027-01-01').total).toBe(0)
  })
})

describe('nota FOB sem CT-e', () => {
  const comBusca = (ctes: object = { ligada: true, desde: '2026-12-01' }) => banco({ focusNfe: { ctes }, ctesFocusRecebidos: [] })
  /** Importa e deixa pronta para registrar a chegada. */
  const pronta = (b: Banco, dados: Dados = {}) => {
    const id = importar(b, { frete: '1', ...dados })
    chamar(b, 'POST', `entrada-notas/${id}/vincular-item`, { itemId: nota(b, id).itens[0].id, produtoId: 'p1' })
    return id
  }
  const chegada = (b: Banco, id: string, corpo = {}) => chamar(b, 'POST', `entrada-notas/${id}/liberar-para-contagem`, corpo)

  it('avisa e só segue com motivo, que fica no histórico', () => {
    const b = comBusca()
    const id = pronta(b)
    expect(nota(b, id).faltaCte).toBe(true)
    expect(erro(() => chegada(b, id))).toContain('CT-e ainda não chegou')
    expect(erro(() => chegada(b, id, { motivoSemCte: ' ok ' }))).toContain('Escreva o motivo')
    expect(nota(b, id).situacaoCompra).toBe('vinculo')
    chegada(b, id, { motivoSemCte: 'retirada com veículo próprio' })
    const depois = nota(b, id)
    expect(depois).toMatchObject({ situacaoCompra: 'conferencia', faltaCte: false })
    expect(depois.eventos.map((e: Corpo) => e.texto).join()).toContain('retirada com veículo próprio')
  })

  it('não pede nada quando o CT-e chegou, o frete é do fornecedor, a busca está desligada ou a nota é anterior a ela', () => {
    const comCte = comBusca()
    const id = pronta(comCte)
    lista(comCte, 'ctesFocusRecebidos').push({ id: 'c1', situacao: 'cancelado', lido: { chavesNfe: [nota(comCte, id).chaveNfe] } })
    expect(nota(comCte, id).faltaCte).toBe(true)
    lista(comCte, 'ctesFocusRecebidos').push({ id: 'c2', situacao: 'autorizado', lido: { chavesNfe: [nota(comCte, id).chaveNfe] } })
    const casos: [Banco, string][] = [[comCte, id]]
    for (const [b, dados] of [[comBusca(), { frete: '0' }], [comBusca({ ligada: false }), {}], [banco(), {}], [comBusca(), { emissao: '2026-11-30' }]] as [Banco, Dados][]) casos.push([b, pronta(b, dados)])
    for (const [b, x] of casos) {
      expect(nota(b, x).faltaCte).toBe(false)
      expect(erro(() => chegada(b, x))).toBe('')
    }
  })

  it('uso e consumo também pede o motivo ao confirmar o recebimento', () => {
    const b = comBusca()
    const id = pronta(b)
    chamar(b, 'POST', `entrada-notas/${id}/definir-destino`, { destino: 'consumo' })
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`))).toContain('CT-e ainda não chegou')
    chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`, { motivoSemCte: 'frete combinado à parte' })
    expect(nota(b, id).situacaoCompra).toBe('concluido')
  })
})

describe('fornecedores em lote', () => {
  it('cadastra com os dados da nota e liga todas as notas dele', () => {
    const b = banco({ fornecedores: [] })
    const a = importar(b, { numero: '1' })
    importar(b, { numero: '2' })
    expect(painel(b).fornecedoresNovos).toMatchObject([{ documento: '12345678000195', notas: 2, valor: 2000, cidade: 'Sao Paulo/SP' }])
    expect(chamar(b, 'POST', 'entrada-notas/cadastrar-fornecedores', { documentos: ['12345678000195'] })).toEqual({ cadastrados: 1, notasLigadas: 2 })
    expect(lista(b, 'fornecedores')).toHaveLength(1)
    expect(nota(b, a).fornecedor).toMatchObject({ nome: 'Cimentos & Cia' })
    expect(painel(b).fornecedoresNovos).toEqual([])
    // Repetir o clique não cria outro.
    expect(erro(() => chamar(b, 'POST', 'entrada-notas/cadastrar-fornecedores', { documentos: ['12345678000195'] }))).toContain('Atualize a tela')
    expect(lista(b, 'fornecedores')).toHaveLength(1)
  })

  it('quem já é cliente vira fornecedor sem perder os dados que tem', () => {
    const b = banco({ fornecedores: [], clientes: [{ id: 'c1', tipo: 'PJ', nome: 'Nome Do Cliente', cnpj: '12345678000195', telefone: '11999998888' }] })
    importar(b)
    expect(painel(b).fornecedoresNovos[0].jaCadastradoComo).not.toEqual([])
    chamar(b, 'POST', 'entrada-notas/cadastrar-fornecedores', { documentos: ['12345678000195'] })
    expect(lista(b, 'clientes')[0]).toMatchObject({ nome: 'Nome Do Cliente', telefone: '11999998888' })
    expect(lista(b, 'fornecedores')).toHaveLength(1)
  })

  it('escolha vazia é recusada', () => {
    expect(erro(() => chamar(banco(), 'POST', 'entrada-notas/cadastrar-fornecedores', { documentos: [] }))).toContain('Escolha ao menos um')
  })
})

describe('destino da nota', () => {
  const computador = { itens: [{ nome: 'NOTEBOOK', ncm: '84713012', un: 'UN', qtd: 1, preco: 4000 }] }

  it('equipamento espera confirmação e gera só a conta a pagar, sem contagem nem estoque', () => {
    const b = banco()
    const id = importar(b, computador)
    expect(painel(b).notas[0]).toMatchObject({ acao: 'Confirmar destino', destino: 'imobilizado', destinoConfirmado: false })
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`))).toContain('Confirme antes')

    chamar(b, 'POST', 'entrada-notas/destinos', { destinos: [{ id, destino: 'imobilizado' }] })
    expect(painel(b, 'fila=receber').notas).toMatchObject([{ id, acao: 'Confirmar recebimento' }])
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/liberar-para-contagem`))).toContain('não passa por contagem')

    const depois = chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`).nota
    expect(depois).toMatchObject({ statusEntrada: 'entrada_consolidada', estoqueLancado: false, fila: 'concluidas', semEstoque: 'destino' })
    expect(lista(b, 'contasAPagar')).toMatchObject([{ valorTotal: 4000, vencimento: '2099-01-10' }])
    expect(lista(b, 'movimentosEstoque')).toEqual([])
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`))).not.toBe('')
    expect(lista(b, 'contasAPagar')).toHaveLength(1)
  })

  it('combustível e cupom são sugeridos como uso e consumo; trocar para revenda volta ao caminho da contagem', () => {
    const b = banco()
    const id = importar(b, { itens: [{ nome: 'GASOLINA', ncm: '27101259', cfop: '5656' }] })
    expect(nota(b, id)).toMatchObject({ destino: 'consumo', destinoMotivo: 'combustível ou gás' })
    chamar(b, 'POST', `entrada-notas/${id}/definir-destino`, { destino: 'revenda' })
    expect(nota(b, id).pendencias.map((p: Corpo) => p.tipo)).toEqual(['itens'])
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-recebimento`))).toContain('passa pela contagem')
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/definir-destino`, { destino: 'outro' }))).toContain('Escolha')
  })
})

describe('mercadoria já recebida e contada antes', () => {
  it('conclui só com as contas a pagar, mesmo com item sem produto', () => {
    const b = banco()
    const id = importar(b)
    const depois = chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`).nota
    expect(depois).toMatchObject({ fila: 'concluidas', semEstoque: 'ja_recebida', estoqueLancado: false })
    expect(lista(b, 'contasAPagar')).toHaveLength(1)
    expect(lista(b, 'produtos')[0].estoque).toBe(0)
    // Nunca foi contada: não pode aparecer como contagem com diferença.
    expect(depois.resultadoContagem).toBeNull()
  })

  it('só dá baixa no pedido de compra quando a pessoa confirma', () => {
    for (const baixarPedido of [false, true]) {
      const b = banco({ pedidosCompra: [{ id: 'pc1', numero: 7, status: 'aprovado', fornecedorPessoaId: 'f1', itens: [{ id: 'l1', produtoId: 'p1', quantidade: 10, unidade: 'UN' }] }] })
      const id = importar(b)
      chamar(b, 'POST', `entrada-notas/${id}/vincular-item`, { itemId: nota(b, id).itens[0].id, produtoId: 'p1', itensPorEmbalagem: 1 })
      chamar(b, 'POST', `entrada-notas/${id}/definir-pedido`, { pedidoCompraId: 'pc1' })
      chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`, { baixarPedido })
      expect(lista(b, 'pedidosCompra')[0].status).toBe(baixarPedido ? 'recebido' : 'aprovado')
    }
  })

  it('pede vencimento, fornecedor e pagamento antes', () => {
    const semData = banco()
    const a = importar(semData, { vencimento: null })
    expect(erro(() => chamar(semData, 'POST', `entrada-notas/${a}/ja-recebida`))).toContain('vencimento')
    const semFornecedor = banco({ fornecedores: [] })
    const c = importar(semFornecedor)
    expect(erro(() => chamar(semFornecedor, 'POST', `entrada-notas/${c}/ja-recebida`))).toContain('fornecedor')
    expect(lista(semFornecedor, 'contasAPagar')).toEqual([])
  })
})

describe('nota "sem pagamento"', () => {
  it('de valor alto pergunta; com pagamento combinado passa a exigir vencimento', () => {
    const b = banco()
    const id = importar(b, { semPagamento: true, itens: [{ cfop: '5949' }] })
    expect(nota(b, id).pendencias.map((p: Corpo) => p.tipo)).toContain('pagamento')
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`))).toContain('sem pagamento')
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-pagamento`, {}))).toContain('Diga se há')
    chamar(b, 'POST', `entrada-notas/${id}/confirmar-pagamento`, { haPagamento: true })
    expect(nota(b, id).pendencias.map((p: Corpo) => p.tipo)).toEqual(['itens', 'vencimento'])
    // Clicou errado: dá para corrigir enquanto a nota está em preparo.
    chamar(b, 'POST', `entrada-notas/${id}/confirmar-pagamento`, { haPagamento: false })
    expect(nota(b, id).pendencias.map((p: Corpo) => p.tipo)).toEqual(['itens'])
  })

  it('sem nada a pagar conclui sem conta; brinde barato nem pergunta', () => {
    const b = banco()
    const id = importar(b, { semPagamento: true, itens: [{ cfop: '5949' }] })
    chamar(b, 'POST', `entrada-notas/${id}/confirmar-pagamento`, { haPagamento: false })
    chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`)
    expect(lista(b, 'contasAPagar')).toEqual([])
    const brinde = importar(b, { numero: '9', semPagamento: true, itens: [{ qtd: 1, preco: 50, cfop: '5949' }] })
    expect(nota(b, brinde).pendencias.map((p: Corpo) => p.tipo)).toEqual(['itens'])
  })

  it('CFOP de venda sempre tem pagamento: pede datas e valores e cria uma conta por parcela', () => {
    const b = banco()
    for (const [i, cfop] of ['5929', '6102', '5401', '5656', '6101'].entries()) {
      const n = nota(b, importar(b, { numero: String(20 + i), semPagamento: true, itens: [{ qtd: 1, preco: 18, cfop }] }))
      expect([cfop, n.pagamentoParaConferir, n.semPagamento, n.parcelasEditaveis]).toEqual([cfop, false, false, true])
      expect(n.pendencias).toContainEqual({ tipo: 'vencimento', texto: 'Falta informar as parcelas', acao: 'Informar parcelas' })
    }
    const id = importar(b, { semPagamento: true })
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/confirmar-pagamento`, { haPagamento: false }))).toContain('sempre tem pagamento')
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`))).toContain('Falta informar as datas e os valores')
    const salvar = (parcelas: unknown) => chamar(b, 'POST', `entrada-notas/${id}/definir-parcelas`, { parcelas })
    const p = (vencimento: string, valor: unknown) => ({ vencimento, valor })
    expect(erro(() => salvar([]))).toContain('pelo menos uma')
    expect(erro(() => salvar([p('', 1000)]))).toContain('preencha a data')
    expect(erro(() => salvar([p('2026-11-30', 1000)]))).toContain('antes da emissão')
    expect(erro(() => salvar([p('2027-01-10', 0), p('2027-02-10', 1000)]))).toContain('maior que zero')
    expect(erro(() => salvar([p('2027-01-10', 400)]))).toContain('a menos que a nota')
    expect(erro(() => salvar([p('2027-01-10', 400), p('2027-02-10', 700)]))).toContain('a mais que a nota')
    salvar([p('2027-01-10', 1000)])
    // Errou? Muda e salva de novo, até a nota ser concluída.
    salvar([p('2027-01-10', '400,00'), p('2027-02-10', 600)])
    expect(nota(b, id).pendencias.map((x: Corpo) => x.tipo)).toEqual(['itens'])
    chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`)
    expect(lista(b, 'contasAPagar').map((c) => [c.vencimento, c.valorTotal])).toEqual([['2027-01-10', 400], ['2027-02-10', 600]])
  })

  it('bonificação nunca gera conta, nem com parcela escrita; venda com item bonificado pode somar menos', () => {
    const b = banco()
    const id = importar(b, { itens: [{ cfop: '5910' }] })
    expect(nota(b, id)).toMatchObject({ semPagamento: true, pagamentoParaConferir: false, parcelasEditaveis: false, parcelasEntrada: [], pagamentoPeloCfop: { tipo: 'bonificacao' } })
    expect(nota(b, id).avisoParcelas).toContain('Confira com o fornecedor')
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/definir-parcelas`, { parcelas: [{ vencimento: '2027-01-10', valor: 1000 }] }))).toContain('não mudam aqui')
    chamar(b, 'POST', `entrada-notas/${id}/ja-recebida`)
    expect(lista(b, 'contasAPagar')).toEqual([])

    const mista = importar(b, { numero: '9', semPagamento: true, itens: [{ cfop: '5102' }, { cfop: '5910' }] })
    expect(nota(b, mista).pagamentoPeloCfop).toEqual({ tipo: 'venda', comBonificacao: true })
    chamar(b, 'POST', `entrada-notas/${mista}/definir-parcelas`, { parcelas: [{ vencimento: '2027-01-10', valor: 1000 }] })
    expect(nota(b, mista).parcelasEntrada).toMatchObject([{ valor: 1000, vencimento: '2027-01-10' }])
  })
})

describe('ligar e criar produto', () => {
  it('a mesma resposta vale para as outras notas do fornecedor, mas não para outra unidade', () => {
    const b = banco()
    const a = importar(b, { numero: '1', itens: [{ un: 'CX' }] })
    const igual = importar(b, { numero: '2', itens: [{ un: 'CX' }] })
    const outraUnidade = importar(b, { numero: '3', itens: [{ un: 'PAL' }] })
    const r = chamar(b, 'POST', `entrada-notas/${a}/vincular-item`, { itemId: nota(b, a).itens[0].id, produtoId: 'p1', itensPorEmbalagem: 12 })
    expect(r.itensRepetidos).toBe(1)
    expect(nota(b, igual).itens[0]).toMatchObject({ produtoId: 'p1', itensPorEmbalagem: 12, conversaoPendente: false })
    expect(nota(b, outraUnidade).itens[0].produtoId).toBeNull()
  })

  it('correção e desligamento também valem onde a resposta foi repetida', () => {
    const b = banco()
    const a = importar(b, { numero: '1', itens: [{ un: 'CX' }] })
    const igual = importar(b, { numero: '2', itens: [{ un: 'CX' }] })
    const itemId = nota(b, a).itens[0].id
    chamar(b, 'POST', `entrada-notas/${a}/vincular-item`, { itemId, produtoId: 'p1', itensPorEmbalagem: 10 })
    expect(chamar(b, 'POST', `entrada-notas/${a}/vincular-item`, { itemId, produtoId: 'p1', itensPorEmbalagem: 100 }).itensRepetidos).toBe(1)
    expect(nota(b, igual).itens[0].itensPorEmbalagem).toBe(100)
    expect(chamar(b, 'POST', `entrada-notas/${a}/desvincular-item`, { itemId }).itensRepetidos).toBe(1)
    expect(nota(b, igual).itens[0].produtoId).toBeNull()
    expect(nota(b, igual).pendencias.map((p: Corpo) => p.tipo)).toEqual(['itens'])
  })

  it('cria o produto com os dados da nota, sem preço, e já liga o item', () => {
    const b = banco()
    const id = importar(b, { itens: [{ nome: 'ARGAMASSA AC3', un: 'CX', ean: '7899999999994' }] })
    const itemId = nota(b, id).itens[0].id
    const criar = (corpo: Corpo) => chamar(b, 'POST', `entrada-notas/${id}/criar-produto`, { itemId, nomeVenda: 'Argamassa AC3', unidade: 'UN', ...corpo })
    // Sem a conversão, não cria nada.
    expect(erro(() => criar({}))).toContain('quantos UN')
    expect(lista(b, 'produtos')).toHaveLength(1)
    criar({ itensPorEmbalagem: 6 })
    expect(lista(b, 'produtos')[1]).toMatchObject({ nomeVenda: 'ARGAMASSA AC3', unidade: 'UN', bloqueadoVenda: false, criadoPorId: 'u1' })
    expect(lista(b, 'produtos')[1].codigoBarras).toBeUndefined()
    expect(lista(b, 'produtos')[1].sku).toBeTruthy()
    expect(nota(b, id).itens[0]).toMatchObject({ itensPorEmbalagem: 6, qtdTotalUn: 60 })
  })

  it('não deixa criar produto repetido', () => {
    const b = banco()
    const id = importar(b)
    expect(erro(() => chamar(b, 'POST', `entrada-notas/${id}/criar-produto`, { itemId: nota(b, id).itens[0].id, nomeVenda: 'cimento 50kg', unidade: 'SC' }))).toContain('Já existe o produto')
    expect(lista(b, 'produtos')).toHaveLength(1)
  })
})

it('recusada mostra o motivo; dados de transporte vêm da nota', () => {
  const b = banco()
  const id = importar(b)
  expect(nota(b, id)).toMatchObject({ transportadora: 'Transportes X', volumes: 3 })
  chamar(b, 'POST', `entrada-notas/${id}/manifestar`, { tipo: 'desconhecimento' })
  expect(nota(b, id)).toMatchObject({ fila: 'recusadas', motivoCancelamento: expect.stringContaining('desconhecimento') })
})
