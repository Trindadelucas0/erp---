import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { comparadorDoCaminho, enderecosNoCaminho } from './caminho-wms'
import { alocarSeparacao } from './estoque-enderecos'
import { saldosDoProduto } from './estoque'
import {
  ErroRecebimentoCompra,
  aceitarContagem,
  achadosDaNegociacao,
  anexarComprovante,
  avisoDasParcelas,
  definirVencimentos,
  faltaVencimento,
  concluirConferencia,
  custoMedio,
  desistirDevolucao,
  resolverPendencia,
  gravarContagem,
  importarNota,
  lerXmlNfe,
  liberar,
  ligarItem,
  ligarPedido,
  parcelasDaNota,
  recontar,
  cancelar,
  ligarFornecedor,
  type ItemRecebimento,
} from './recebimento-compras'
import { tratarEntradaNotas } from './entrada-notas'
import { devolucaoDeCompraCancelada, impedimentoDeCancelarDevolucao } from './devolucao-compra-cancelada'
import { montarNotaFocus } from '@/lib/focus-nfe-nota'
import type { NotaFiscal } from '@/lib/notas-fiscais'
import { sugerirEnderecoGuarda } from './wms-operacoes'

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
      {
        id: 'p1',
        nomeVenda: 'Cimento 50kg',
        sku: 'CIM',
        unidade: 'SC',
        codigoBarras: '7891000000011',
        estoque: 0,
        enderecosEstoque: [{ endereco: '01-01-01-1-001', minimo: 10, maximo: 30 }],
      },
      { id: 'p2', nomeVenda: 'Parafuso', sku: 'PAR', unidade: 'UN', estoque: 50, enderecosEstoque: [] },
    ],
    fornecedores: [{ id: 'f1', nomeFantasia: 'Cimentos', cnpj: '12.345.678/0001-95' }],
    enderecosWms: [
      { id: 'e1', codigoCompleto: '01-01-01-1-001', status: 'ativo' },
      { id: 'e2', codigoCompleto: '01-01-02-1-001', status: 'ativo' },
      // Recebimento: a área pronta do local 01.
      { id: 'e3', localId: 'local-01', area: 'recebimento', codigo: 'REC', codigoCompleto: '01-REC', status: 'ativo' },
    ],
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

const itens = (r: Registro) => r.itens as ItemRecebimento[]
const contar = (r: Registro, quantidades: number[]) =>
  gravarContagem(r, { itens: itens(r).map((i, n) => ({ itemId: i.id, quantidade: String(quantidades[n]) })) }, usuario)

/** Importa, liga o parafuso (caixa com 100) e libera. */
function ateConferencia(b: Banco): Registro {
  const r = importarNota(b, XML, usuario)
  ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
  definirVencimentos(b, r, { parcelas: [{ indice: 0, vencimento: '2026-12-31' }] }, usuario)
  liberar(r, usuario)
  return r
}

describe('XML da NF-e', () => {
  it('lê a nota, o fornecedor e os itens', () => {
    const nota = lerXmlNfe(XML)
    expect(nota).toMatchObject({ chaveAcesso: CHAVE, numeroNota: '1234', fornecedorNome: 'Cimentos & Cia', fornecedorCnpj: '12345678000195', valorTotal: 1300 })
    expect(nota.itens.map((i) => [i.codigoFornecedor, i.ean, i.unidade, i.quantidade])).toEqual([
      ['F-CIM', '7891000000011', 'SC', 40],
      ['F-PAR', null, 'CX', 2],
    ])
  })

  it('recusa arquivo que não é nota, com texto para a tela', () => {
    expect(() => lerXmlNfe('<html></html>')).toThrow(/não é o XML de uma NF-e/)
    expect(() => lerXmlNfe('')).toThrow(ErroRecebimentoCompra)
  })
})

describe('recebimento de compras', () => {
  it('importa, liga sozinho pelo código de barras e não aceita a mesma nota duas vezes', () => {
    const b = banco()
    const r = importarNota(b, XML, usuario)
    expect([r.status, r.fornecedorId]).toEqual(['vinculo', 'f1'])
    expect(itens(r).map((i) => i.produtoId)).toEqual(['p1', null])
    expect(() => importarNota(b, XML, usuario)).toThrow(/já foi importada/)
  })

  it('importa nota de fornecedor sem cadastro, mas a entrada só anda depois de cadastrar', () => {
    const b = banco({ fornecedores: [] })
    const r = importarNota(b, XML, usuario)
    expect([r.status, r.fornecedorId]).toEqual(['vinculo', null])
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    expect(() => liberar(r, usuario)).toThrow(/Cimentos & Cia, CNPJ 12345678000195\) não está cadastrado/)
    expect(r.status).toBe('vinculo')
    // Cadastrou o fornecedor: o recebimento passa a enxergá-lo sem importar de novo.
    ;(b.fornecedores as Registro[]).push({ id: 'f9', nomeFantasia: 'Cimentos', cnpj: '12.345.678/0001-95' })
    ligarFornecedor(b, r)
    liberar(r, usuario)
    expect([r.status, r.fornecedorId]).toEqual(['conferencia', 'f9'])
  })

  it('só libera com todos os itens ligados e lembra a ligação do fornecedor', () => {
    const b = banco()
    const r = importarNota(b, XML, usuario)
    expect(() => liberar(r, usuario)).toThrow(/Falta ligar 1 item/)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    liberar(r, usuario)
    expect(r.status).toBe('conferencia')
    // Outra nota do mesmo fornecedor (chave diferente) já vem ligada, com a conversão.
    const outra = importarNota(b, XML.replace(CHAVE, CHAVE.replace(/5$/, '6')), usuario)
    expect(itens(outra)[1]).toMatchObject({ produtoId: 'p2', fator: 100 })
  })

  it('a visão de quem confere não leva a quantidade da nota', () => {
    const b = banco({ recebimentosCompra: [] })
    const r = ateConferencia(b)
    const params = new URLSearchParams()
    const sessao = tratarEntradaNotas(b, 'POST', ['contagens'], params, { nfeRecebidaIds: [r.id] }, usuario)?.corpo as { id: string }
    const resposta = tratarEntradaNotas(b, 'GET', ['contagens', sessao.id], params, {}, usuario)
    const texto = JSON.stringify(resposta?.corpo)
    expect(texto).not.toMatch(/"quantidade"|"esperado"|qtdEsperada|valorUnitario|valorTotal/)
    expect(texto).toMatch(/Cimento 50kg/)
  })

  it('contagem que bate dá entrada, põe na área de recebimento e cria a guarda', () => {
    const b = banco()
    const r = ateConferencia(b)
    expect(() => concluirConferencia(b, r, usuario)).toThrow(/Falta contar 2 item/)
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)
    expect(r.status).toBe('concluido')
    const [cimento, parafuso] = b.produtos as Registro[]
    expect([cimento.estoque, parafuso.estoque]).toEqual([40, 250])
    expect((b.movimentosEstoque as Registro[]).map((m) => [m.tipoMovimento, m.quantidade, m.parceiroNome])).toEqual([
      ['compra', 40, 'Cimentos & Cia'],
      ['compra', 200, 'Cimentos & Cia'],
    ])
    // Cimento estava zerado: vai para a área de recebimento e ganha guarda (picking cabe 30, resto em endereço livre).
    expect((b.saldosEndereco as Registro[]).map((s) => [s.produtoId, s.endereco, s.quantidade])).toEqual([['p1', '01-REC', 40]])
    expect((b.requisicoes as Registro[]).map((q) => [q.tipoOperacao, q.origemCodigo, q.destinoCodigo, q.quantidade])).toEqual([
      ['armazenagem', '01-REC', '01-01-01-1-001', 30],
      ['armazenagem', '01-REC', '01-01-02-1-001', 10],
    ])
    // Parafuso tinha estoque antigo sem endereço: entra, mas fica sem guarda (e avisa).
    expect(r.semGuarda).toEqual(['Parafuso'])
  })

  it('produto repetido em duas linhas da nota ganha guarda nas duas, mesmo sem área de recebimento', () => {
    const b = banco({ enderecosWms: [{ id: 'e1', codigoCompleto: '01-01-01-1-001', status: 'ativo' }] })
    const r = importarNota(b, XML, usuario)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p1', fator: '5' }, usuario)
    definirVencimentos(b, r, { parcelas: [{ indice: 0, vencimento: '2026-12-31' }] }, usuario)
    liberar(r, usuario)
    contar(r, [40, 10])
    concluirConferencia(b, r, usuario)
    expect(r.semGuarda).toEqual([])
    expect((b.requisicoes as Registro[]).reduce((t, q) => t + Number(q.quantidade), 0)).toBe(50)
  })

  it('contagem diferente não entra no estoque: reconta ou aceita com motivo', () => {
    const b = banco()
    const r = ateConferencia(b)
    contar(r, [38, 200])
    concluirConferencia(b, r, usuario)
    expect(r.status).toBe('divergente')
    expect((b.produtos as Registro[])[0].estoque).toBe(0)

    recontar(r, usuario)
    // Só o item diferente volta a zero.
    expect([r.status, itens(r).map((i) => i.qtdContada)]).toEqual(['conferencia', [null, 200]])
    contar(r, [38, 200])
    concluirConferencia(b, r, usuario)
    expect(() => aceitarContagem(b, r, { motivo: '' }, usuario)).toThrow(/motivo/)
    // Aceitar exige dizer como fica a diferença.
    expect(() => aceitarContagem(b, r, { motivo: 'Dois sacos rasgados' }, usuario)).toThrow(/como fica a diferença/)
    aceitarContagem(b, r, { motivo: 'Dois sacos rasgados, falar com o vendedor', resolucao: 'contato' }, usuario)
    expect([r.status, (b.produtos as Registro[])[0].estoque]).toEqual(['concluido', 38])
    // Fica a pendência aberta até alguém dizer como resolveu.
    expect(r.pendenciaFornecedor).toMatchObject({ aberta: true })
    expect(() => resolverPendencia(r, { texto: '' }, usuario)).toThrow(/como a diferença foi resolvida/)
    resolverPendencia(r, { texto: 'Fornecedor mandou crédito na próxima nota' }, usuario)
    expect(r.pendenciaFornecedor).toMatchObject({ aberta: false, resolvidaPor: 'Ana' })
  })
})

describe('diferença resolvida com nota de devolução', () => {
  const FOTO = { nomeArquivo: 'canhoto.jpg', mimeType: 'image/jpeg', base64: `data:image/jpeg;base64,${'A'.repeat(400)}` }
  const comFiscal = () => {
    const b = banco({
      contasAReceber: [],
      contasAPagar: [],
      notasFiscais: [],
      empresas: [{ id: 'e', name: 'Loja', cnpj: '11222333000181', estado: 'SP', cidade: 'São Paulo' }],
      ncms: [{ codigo: '25232910' }, { codigo: '73181500' }],
    })
    Object.assign((b.fornecedores as Registro[])[0], { razaoSocial: 'Cimentos e Cia Ltda', estado: 'SP', cidade: 'Campinas' })
    return b
  }
  /** Faltaram 2 sacos de cimento e 100 parafusos (1 caixa). */
  function divergente(b: Banco): Registro {
    const r = ateConferencia(b)
    contar(r, [38, 100])
    concluirConferencia(b, r, usuario)
    return r
  }

  it('gera a nota de devolução e a conta a receber, e só dá entrada depois da foto assinada', () => {
    const b = comFiscal()
    const r = divergente(b)
    aceitarContagem(b, r, { motivo: 'Mercadoria recusada na conferência', resolucao: 'devolucao' }, usuario)
    expect([r.status, (b.produtos as Registro[])[0].estoque]).toEqual(['devolucao', 0])

    const [nota] = b.notasFiscais as Registro[]
    expect(nota).toMatchObject({ natureza: 'devolucao-compra', tipo: 'saida', cfop: '5202', chaveReferenciada: CHAVE, destinatario: { nome: 'Cimentos e Cia Ltda' } })
    // Na unidade e no preço da nota de compra: 2 sacos a 30 e 1 caixa a 50.
    expect((nota.itens as Registro[]).map((i) => [i.descricao, i.unidade, i.quantidade, i.valorTotal])).toEqual([
      ['CIMENTO CP II 50KG', 'SC', 2, 60],
      ['PARAFUSO CX C/100', 'CX', 1, 50],
    ])
    const [conta] = b.contasAReceber as Registro[]
    expect(conta).toMatchObject({ codigo: 'CR00001', origem: 'devolucao_compra', origemId: r.id, valorTotal: 110, saldoDevedor: 110, status: 'aberto', pessoaId: 'f1' })
    expect(r.devolucao).toMatchObject({ notaNumero: nota.numero, contaCodigo: 'CR00001', valor: 110, comprovante: null })

    // Sem a foto não prossegue; e não dá para cancelar o recebimento com a nota de devolução emitida.
    expect(() => anexarComprovante(b, r, { mimeType: 'image/jpeg', base64: '' }, usuario)).toThrow(/Anexe a foto da nota de devolução assinada/)
    expect(() => anexarComprovante(b, r, { ...FOTO, mimeType: 'text/plain' }, usuario)).toThrow(/JPG, PNG, WEBP ou PDF/)
    expect(() => cancelar(r, { motivo: 'Desisti da compra' }, usuario)).toThrow(/Não dá para cancelar/)
    expect((b.produtos as Registro[])[0].estoque).toBe(0)

    const resposta = tratarEntradaNotas(b, 'POST', ['entrada-notas', r.id, 'comprovante-devolucao'], new URLSearchParams(), { anexo: { ...FOTO, base64Arquivo: FOTO.base64 } }, usuario)
    expect([r.status, (b.produtos as Registro[]).map((p) => p.estoque)]).toEqual(['concluido', [38, 150]])
    // A resposta da tela não carrega o arquivo; ele sai só na rota própria.
    expect(JSON.stringify(resposta?.corpo)).not.toMatch(/AAAAAAAAAA/)
    const arquivo = tratarEntradaNotas(b, 'GET', ['entrada-notas', r.id, 'anexo-divergencia', 'devolucao-assinada', 'download'], new URLSearchParams(), {}, usuario)
    expect(arquivo?.binario).toMatchObject({ nomeArquivo: 'canhoto.jpg', base64: 'A'.repeat(400) })
    // As contas a pagar saem pelo valor cheio da nota; a devolução fica na conta a receber.
    expect((b.contasAPagar as Registro[]).map((c) => c.valorTotal)).toEqual([1300])
  })

  it('a nota de devolução e a cobrança do fornecedor saem com o mesmo valor (item 52)', () => {
    const b = comFiscal()
    // Cimento: 40 sacos por 1.200 com desconto de 40, frete de 20, IPI de 60 e ST de 80.
    const comImpostos = XML.replace('<vProd>1200.00</vProd></prod>', '<vProd>1200.00</vProd><vDesc>40.00</vDesc><vFrete>20.00</vFrete></prod><imposto><ICMS><ICMS10><vICMSST>80.00</vICMSST></ICMS10></ICMS><IPI><IPITrib><vIPI>60.00</vIPI></IPITrib></IPI></imposto>')
    const r = importarNota(b, comImpostos, usuario)
    definirVencimentos(b, r, { parcelas: [{ indice: 0, vencimento: '2026-12-31' }] }, usuario)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    liberar(r, usuario)
    contar(r, [36, 200])
    concluirConferencia(b, r, usuario)
    aceitarContagem(b, r, { motivo: 'Mercadoria recusada na conferência', resolucao: 'devolucao' }, usuario)
    const nota = (b.notasFiscais as unknown as NotaFiscal[])[0]
    // Voltam 4 de 40 sacos: 10% de cada parcela. 120 − 4 + 2 + 8 + 6 = 132.
    expect(nota.totais).toMatchObject({ valorProdutos: 116, valorFrete: 2, valorOutrasDespesas: 8, valorIpiDevolvido: 6, valorNota: 132 })
    expect(nota.itens[0]).toMatchObject({ percentualDevolvido: 10 })
    expect((b.contasAReceber as Registro[])[0].valorTotal).toBe(132)
    expect(r.devolucao).toMatchObject({ valor: 132 })
    const naFocus = montarNotaFocus(nota, { homologacao: true, emitente: { cnpj: '11222333000181', nome: 'Loja', inscricaoEstadual: '1', regimeTributario: '3', uf: 'SP' } }) as Record<string, any>
    expect(naFocus).toMatchObject({ valor_produtos: 120, valor_desconto: 4, valor_frete: 2, valor_outras_despesas: 8, valor_ipi_devolvido: 6, valor_total: 132 })
  })

  it('nota de devolução cancelada em Notas Fiscais leva a cobrança junto (item 53)', () => {
    const preparar = () => {
      const b = comFiscal()
      const r = ateConferencia(b)
      contar(r, [36, 200])
      concluirConferencia(b, r, usuario)
      aceitarContagem(b, r, { motivo: 'Mercadoria recusada na conferência', resolucao: 'devolucao' }, usuario)
      const notaId = String((b.notasFiscais as Registro[])[0].id)
      return { b, r, notaId, conta: (b.contasAReceber as Registro[])[0] }
    }
    // Esperando a foto: a diferença volta a ser decidida.
    const antes = preparar()
    expect(impedimentoDeCancelarDevolucao(antes.b, antes.notaId)).toBe('')
    devolucaoDeCompraCancelada(antes.b, antes.notaId, 'Nota gerada com erro', 'Ana')
    expect(antes.conta).toMatchObject({ status: 'cancelado', saldoDevedor: 0 })
    expect([antes.r.status, antes.r.devolucao]).toEqual(['divergente', null])

    // Mercadoria já dentro: vira pendência com o fornecedor.
    const depois = preparar()
    anexarComprovante(depois.b, depois.r, { nomeArquivo: 'foto.jpg', mimeType: 'image/jpeg', base64: 'A'.repeat(200) }, usuario)
    devolucaoDeCompraCancelada(depois.b, depois.notaId, 'Nota gerada com erro', 'Ana')
    expect(depois.conta.status).toBe('cancelado')
    expect([depois.r.status, (depois.r.pendenciaFornecedor as { aberta: boolean }).aberta]).toEqual(['concluido', true])

    // Fornecedor já pagou: não cancela. Nota que não é de devolução de compra: nada muda.
    const paga = preparar()
    paga.conta.valorPagoPrincipal = 10
    expect(impedimentoDeCancelarDevolucao(paga.b, paga.notaId)).toMatch(/já pagou/)
    expect(impedimentoDeCancelarDevolucao(paga.b, 'outra')).toBe('')

    // Cancelada antes desta regra: a foto não dá entrada com uma nota morta.
    const antiga = preparar()
    ;(antiga.b.notasFiscais as Registro[])[0].status = 'cancelada'
    expect(() => anexarComprovante(antiga.b, antiga.r, { nomeArquivo: 'foto.jpg', mimeType: 'image/jpeg', base64: 'A'.repeat(200) }, usuario)).toThrow(/foi cancelada/)
  })

  it('desistir da devolução cancela a conta a receber e volta a decidir a diferença', () => {
    const b = comFiscal()
    const r = divergente(b)
    aceitarContagem(b, r, { motivo: 'Mercadoria recusada na conferência', resolucao: 'devolucao' }, usuario)
    expect(() => desistirDevolucao(b, r, { motivo: '' }, usuario)).toThrow(/motivo/)
    desistirDevolucao(b, r, { motivo: 'O motorista já tinha ido embora' }, usuario)
    expect([r.status, r.devolucao, (b.contasAReceber as Registro[])[0].status]).toEqual(['divergente', null, 'cancelado'])
    // A nota de devolução não fica viva: como não tinha ido para a SEFAZ, é cancelada junto.
    expect((b.notasFiscais as Registro[])[0]).toMatchObject({ status: 'cancelada', sefaz: null })
    expect(String((b.notasFiscais as Registro[])[0].motivoCancelamento)).toMatch(/motorista/)
    aceitarContagem(b, r, { motivo: 'Vai ser resolvido por telefone', resolucao: 'contato' }, usuario)
    expect(r.status).toBe('concluido')
  })

  it('nota de devolução já autorizada na SEFAZ: primeiro cancela lá, depois desiste', () => {
    const b = comFiscal()
    const r = divergente(b)
    aceitarContagem(b, r, { motivo: 'Mercadoria recusada na conferência', resolucao: 'devolucao' }, usuario)
    const [nota] = b.notasFiscais as Registro[]
    nota.sefaz = { status: 'autorizada' }
    expect(() => desistirDevolucao(b, r, { motivo: 'O motorista já tinha ido embora' }, usuario)).toThrow(/Cancele a nota em Notas Fiscais/)
    expect([r.status, nota.status === 'cancelada', (b.contasAReceber as Registro[])[0].status]).toEqual(['devolucao', false, 'aberto'])
    // Envio sem resposta: pode estar autorizada lá, então também não se desiste sem consultar.
    nota.sefaz = { status: 'erro_envio', ref: 'nf1-1-t1' }
    expect(() => desistirDevolucao(b, r, { motivo: 'O motorista já tinha ido embora' }, usuario)).toThrow(/sem resposta/)
    // Cancelada na SEFAZ pela tela de notas: aí a desistência anda.
    Object.assign(nota, { status: 'cancelada', sefaz: { status: 'cancelada' } })
    desistirDevolucao(b, r, { motivo: 'O motorista já tinha ido embora' }, usuario)
    expect([r.status, (b.contasAReceber as Registro[])[0].status]).toEqual(['divergente', 'cancelado'])
  })

  it('não gera devolução sem dados fiscais ou quando só veio a mais', () => {
    // Sem empresa emitente e sem NCM: a nota não sai, e nada fica pela metade.
    const semFiscal = banco({ contasAReceber: [], notasFiscais: [] })
    const r1 = divergente(semFiscal)
    expect(() => aceitarContagem(semFiscal, r1, { motivo: 'Mercadoria recusada', resolucao: 'devolucao' }, usuario)).toThrow(/Não deu para gerar a nota de devolução/)
    expect([r1.status, (semFiscal.contasAReceber as Registro[]).length, (semFiscal.notasFiscais as Registro[]).length]).toEqual(['divergente', 0, 0])

    const sobra = comFiscal()
    const r3 = ateConferencia(sobra)
    contar(r3, [42, 200])
    concluirConferencia(sobra, r3, usuario)
    expect(() => aceitarContagem(sobra, r3, { motivo: 'Vieram dois sacos a mais', resolucao: 'devolucao' }, usuario)).toThrow(/só cobre o que veio a menos/)
  })
})

describe('pedido de compra, contas a pagar e custo', () => {
  const COM_DUPLICATAS = XML.replace(
    '<total>',
    '<cobr><dup><nDup>001</nDup><dVenc>2026-12-31</dVenc><vDup>700.00</vDup></dup><dup><nDup>002</nDup><dVenc>2027-01-30</dVenc><vDup>600.00</vDup></dup></cobr><total>'
  )
  const comPedido = () =>
    banco({
      contasAPagar: [{ id: 'c0', codigo: 'CP00007' }],
      planosFinanceiros: [{ id: 'pl', codigo: '2.1.1', nome: 'Compra de mercadorias' }],
      pedidosCompra: [
        {
          id: 'pc1',
          numero: 7,
          fornecedorPessoaId: 'f1',
          status: 'aprovado',
          condicaoPagamento: '30/60',
          itens: [
            { produtoId: 'p1', quantidade: '40' },
            { produtoId: 'p2', codigoOriginal: 'f-par', quantidade: '300' },
          ],
        },
        { id: 'pc2', numero: 8, fornecedorPessoaId: 'f1', status: 'rascunho', itens: [] },
      ],
    })
  const contas = (b: Banco) => (b.contasAPagar as Registro[]).filter((c) => c.origem === 'recebimento_compra')

  it('lê as duplicatas e soma frete e IPI no custo do item', () => {
    const nota = lerXmlNfe(
      COM_DUPLICATAS.replace('<vProd>1200.00</vProd></prod>', '<vProd>1200.00</vProd><vFrete>40.00</vFrete></prod><imposto><IPI><IPITrib><vIPI>60.00</vIPI></IPITrib></IPI></imposto>')
    )
    expect(nota.duplicatas).toEqual([
      { numero: '001', vencimento: '2026-12-31', valor: 700 },
      { numero: '002', vencimento: '2027-01-30', valor: 600 },
    ])
    expect(nota.itens.map((i) => i.custoTotal)).toEqual([1300, 100])
  })

  it('custo médio pondera o estoque de antes; sem estoque ou sem custo vale o da nota', () => {
    expect(custoMedio(50, 0.4, 200, 0.5)).toBe(0.48)
    expect(custoMedio(0, 9, 40, 30)).toBe(30)
    expect(custoMedio(10, 0, 40, 30)).toBe(30)
    expect(custoMedio(10, 7, 0, 30)).toBe(7)
  })

  it('liga o único pedido em aberto, dá baixa, cria as contas pela condição do pedido e atualiza o custo', () => {
    const b = comPedido()
    ;(b.produtos as Registro[])[1].precoCusto = 0.4
    const r = importarNota(b, XML, usuario)
    // O rascunho não conta: só o pedido aprovado. O parafuso foi ligado pelo código do fornecedor no pedido.
    expect([r.pedidoCompraId, itens(r)[1].produtoId]).toEqual(['pc1', 'p2'])
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    liberar(r, usuario)
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)

    const pedido = (b.pedidosCompra as Registro[])[0]
    expect([pedido.status, (pedido.itens as Registro[]).map((i) => i.qtdRecebida)]).toEqual(['parcial', [40, 200]])
    expect(contas(b).map((c) => [c.codigo, c.numeroDocumento, c.vencimento, c.valorTotal, c.saldoDevedor, c.status])).toEqual([
      ['CP00008', 'NF 1234 001/2', '2026-12-31', 650, 650, 'aberto'],
      ['CP00009', 'NF 1234 002/2', '2027-01-30', 650, 650, 'aberto'],
    ])
    expect(contas(b)[0]).toMatchObject({ pessoaId: 'f1', planoFinanceiro: { codigo: '2.1.1' }, origemId: r.id })
    expect([r.fonteParcelas, (r.contasAPagar as unknown[]).length]).toEqual(['pedido', 2])
    const [cimento, parafuso] = b.produtos as Registro[]
    expect([cimento.precoCusto, parafuso.precoCusto, parafuso.ultimoCustoCompra]).toEqual([30, 0.48, 0.5])
    expect(r.custosAtualizados).toEqual([
      { produtoNome: 'Cimento 50kg', de: null, para: 30 },
      { produtoNome: 'Parafuso', de: 0.4, para: 0.48 },
    ])

    // A segunda nota fecha o que faltava do pedido (que continua em aberto como parcial).
    const outra = importarNota(b, XML.replace(CHAVE, CHAVE.replace(/5$/, '6')), usuario)
    expect(outra.pedidoCompraId).toBe('pc1')
    liberar(outra, usuario)
    contar(outra, [40, 200])
    concluirConferencia(b, outra, usuario)
    expect([pedido.status, (pedido.recebimentos as unknown[]).length, contas(b).length]).toEqual(['recebido', 2, 4])
    // Pedido recebido não é mais oferecido para ligar.
    expect(() => ligarPedido(b, importarNota(b, XML.replace(CHAVE, CHAVE.replace(/5$/, '7')), usuario), { pedidoCompraId: 'pc1' }, usuario)).toThrow(/pedido de compra aprovado/)
  })

  it('compara o preço da nota com o do pedido e avisa a diferença, sem travar a entrada', () => {
    const b = comPedido()
    const [cimento, parafuso] = (b.pedidosCompra as Registro[])[0].itens as Registro[]
    // Nota: saco a 30,00 e caixa de 100 a 50,00 (0,50 por parafuso).
    Object.assign(cimento, { precoUnitario: 28 })
    Object.assign(parafuso, { precoUnitario: 0.5 })
    const r = importarNota(b, XML, usuario)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    const achados = achadosDaNegociacao(b, r)
    expect(achados.map((a) => [a.categoria, a.severidade, a.valorNf, a.valorPedido])).toEqual([['preco', 'aviso', 30, 28]])
    expect(achados[0].mensagem).toMatch(/a mais: R\$ 80,00/)
    // Desconto da linha entra na conta: 30 com 10% vira 27.
    Object.assign(cimento, { precoUnitario: 30, percentualDesconto: 10 })
    expect(achadosDaNegociacao(b, r).map((a) => a.valorPedido)).toEqual([27])
    // Preço igual: nada a avisar. E é só aviso: a entrada segue.
    Object.assign(cimento, { precoUnitario: 30, percentualDesconto: 0 })
    expect(achadosDaNegociacao(b, r)).toEqual([])
    Object.assign(cimento, { precoUnitario: 28 })
    liberar(r, usuario)
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)
    expect(r.status).toBe('concluido')
  })

  it('pedido de compra cancelado com nota ligada continua cancelado na entrada', () => {
    const b = comPedido()
    const r = importarNota(b, XML, usuario)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    const pedido = (b.pedidosCompra as Registro[])[0]
    pedido.status = 'cancelado'
    expect(achadosDaNegociacao(b, r).map((a) => a.categoria)).toContain('pedido')
    liberar(r, usuario)
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)
    expect([r.status, pedido.status, (pedido.recebimentosAposCancelamento as unknown[]).length]).toEqual(['concluido', 'cancelado', 1])
    expect((pedido.itens as Registro[]).map((i) => i.qtdRecebida ?? 0)).toEqual([0, 0])
  })

  it('parcelas que não fecham com o total da nota continuam avisadas', () => {
    const nota = (xml: string) => ({ duplicatas: lerXmlNfe(xml).duplicatas, valorTotal: 1300 })
    expect(avisoDasParcelas(nota(COM_DUPLICATAS))).toBe('')
    expect(avisoDasParcelas(nota(COM_DUPLICATAS.replace('600.00', '500.00')))).toContain('100,00')
  })

  it('parcela sem vencimento no XML: a nota só anda e só entra com a data preenchida (item 104)', () => {
    const b = comPedido()
    const r = importarNota(b, COM_DUPLICATAS.replace('<dVenc>2027-01-30</dVenc>', ''), usuario)
    // O valor aparece e a data fica vazia, mesmo com condição no pedido: nada de data inventada.
    expect(parcelasDaNota(b, r).parcelas).toEqual([
      { numero: '001', vencimento: '2026-12-31', valor: 700 },
      { numero: '002', vencimento: '', valor: 600, faltouNoXml: true },
    ])
    const abrir = () => (tratarEntradaNotas(b, 'GET', ['entrada-notas', r.id], new URLSearchParams(), {}, usuario)?.corpo as { nota: Record<string, any> }).nota // eslint-disable-line @typescript-eslint/no-explicit-any
    const acao = (nome: string, corpo = {}) => tratarEntradaNotas(b, 'POST', ['entrada-notas', r.id, nome], new URLSearchParams(), corpo, usuario)
    expect(abrir().parcelasEntrada[1]).toEqual({ indice: 1, numero: '002', valor: 600, vencimento: null, faltouNoXml: true })
    expect(abrir().faltaVencimento).toContain('parcela 002')
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    expect(() => acao('lancar', { modo: 'contagem' })).toThrow(/Falta o vencimento de 1 parcela/)

    // Mesmo que a nota chegue à contagem por outro caminho, a entrada não se conclui.
    const outro = structuredClone(b)
    const s = (outro.recebimentosCompra as Registro[])[0]
    liberar(s, usuario)
    contar(s, [40, 200])
    expect(() => concluirConferencia(outro, s, usuario)).toThrow(/Falta o vencimento/)
    expect([contas(outro).length, (outro.produtos as Registro[])[0].estoque]).toEqual([0, 0])

    const informar = (indice: number, vencimento: string) => acao('definir-vencimentos', { parcelas: [{ indice, vencimento }] })
    expect(() => informar(1, '')).toThrow(/preencha a data/)
    expect(() => informar(1, '2027-02-31')).toThrow(/preencha a data/)
    expect(() => informar(1, '2026-11-30')).toThrow(/antes da emissão/)
    expect(() => informar(0, '2027-03-01')).toThrow(/vieram sem data/)
    informar(1, '2027-02-10')
    // Errou? Dá para corrigir até a nota entrar.
    informar(1, '2027-02-15')
    expect(abrir().faltaVencimento).toBe('')
    acao('lancar', { modo: 'contagem' })
    acao('liberar-para-contagem')
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)
    expect(contas(b).map((c) => [c.vencimento, c.valorTotal])).toEqual([
      ['2026-12-31', 700],
      ['2027-02-15', 600],
    ])
    expect(() => informar(1, '2027-03-01')).toThrow()
  })

  it('as duplicatas da nota valem mais que a condição do pedido; sem nada, uma parcela com a data informada', () => {
    const b = comPedido()
    const r = importarNota(b, COM_DUPLICATAS, usuario)
    expect(parcelasDaNota(b, r)).toMatchObject({ fonte: 'nota', parcelas: [{ valor: 700 }, { valor: 600 }] })
    ligarPedido(b, r, { pedidoCompraId: '' }, usuario)
    ligarItem(b, r, itens(r)[1].id, { produtoId: 'p2', fator: '100' }, usuario)
    liberar(r, usuario)
    contar(r, [40, 200])
    concluirConferencia(b, r, usuario)
    expect(contas(b).map((c) => [c.vencimento, c.valorTotal])).toEqual([
      ['2026-12-31', 700],
      ['2027-01-30', 600],
    ])
    expect((b.pedidosCompra as Registro[])[0].status).toBe('aprovado')

    const semNada = banco()
    const s = ateConferencia(semNada)
    expect(parcelasDaNota(semNada, s)).toMatchObject({ fonte: 'sem_prazo', parcelas: [{ valor: 1300 }] })
    contar(s, [40, 200])
    concluirConferencia(semNada, s, usuario)
    expect(contas(semNada).map((c) => [c.valorTotal, c.vencimento, /vencimento informado na entrada por Ana/.test(String(c.observacao))])).toEqual([[1300, '2026-12-31', true]])
  })
})

describe('áreas especiais e caminho', () => {
  it('recebimento só é separado em último caso; avaria nunca, e não conta como disponível; nenhuma das duas recebe guarda', () => {
    const b = banco({
      saldosEndereco: [
        { id: 's1', produtoId: 'p1', endereco: '01-01-01-1-001', quantidade: 5 },
        { id: 's2', produtoId: 'p1', endereco: '01-REC', quantidade: 20 },
        { id: 's3', produtoId: 'p1', endereco: '01-AVA', quantidade: 3 },
      ],
    })
    ;(b.enderecosWms as Registro[]).push({ id: 'e4', localId: 'local-01', area: 'avaria', codigo: 'AVA', codigoCompleto: '01-AVA', status: 'ativo' })
    ;(b.produtos as Registro[])[0].estoque = 28
    // Primeiro o picking; o que faltar sai do recebimento (ainda não guardado). A avaria fica de fora.
    expect(alocarSeparacao(b, (b.produtos as Registro[])[0], 8)).toEqual([
      { endereco: '01-01-01-1-001', quantidade: 5, semSaldo: false },
      { endereco: '01-REC', quantidade: 3, semSaldo: false },
    ])
    expect(alocarSeparacao(b, (b.produtos as Registro[])[0], 27)).toEqual([
      { endereco: '01-01-01-1-001', quantidade: 5, semSaldo: false },
      { endereco: '01-REC', quantidade: 20, semSaldo: false },
      { endereco: null, quantidade: 2, semSaldo: true },
    ])
    expect(saldosDoProduto(b, 'p1')).toMatchObject({ qtdBloqueada: 3, qtdDisponivel: 25 })
    // A guarda livre do parafuso não cai na área de recebimento nem na de avaria.
    expect(sugerirEnderecoGuarda(b, (b.produtos as Registro[])[1], 5).endereco).toBe('01-01-02-1-001')
  })

  it('a guarda respeita o limite de peso do nível onde a posição fica', () => {
    const b = banco()
    ;(b.enderecosWms as Registro[])[1].nivelId = 'nivel-leve'
    ;(b.estruturaWms as Registro[]).push({ id: 'nivel-leve', nivel: 'nivel', codigo: '1', parentId: null, sequencia: 1, status: 'ativo', capacidadePesoKg: 100 })
    ;(b.enderecosWms as Registro[]).push({ id: 'e5', codigoCompleto: '01-02-01-1-001', status: 'ativo' })
    const parafuso = { ...(b.produtos as Registro[])[1], pesoKg: 30 }
    expect(sugerirEnderecoGuarda(b, parafuso, 3).endereco).toBe('01-01-02-1-001')
    expect(sugerirEnderecoGuarda(b, parafuso, 4).endereco).toBe('01-02-01-1-001')
  })

  it('o caminho segue a sequência da árvore e a serpentina inverte as ruas alternadas', () => {
    const no = (id: string, nivel: string, codigo: string, parentId: string | null, sequencia: number) => ({ id, nivel, codigo, parentId, sequencia })
    const estruturaWms = [no('d', 'departamento', '01', null, 1)]
    const enderecosWms: Record<string, unknown>[] = []
    // Rua B vem antes da A no caminho (sequência), cada uma com os prédios 01 e 02.
    for (const [rua, seq] of [['A', 2], ['B', 1], ['C', 3]] as const) {
      estruturaWms.push(no(rua, 'rua', rua, 'd', seq))
      for (const predio of ['01', '02']) {
        estruturaWms.push(no(`${rua}${predio}`, 'predio', predio, rua, Number(predio)), no(`${rua}${predio}n`, 'nivel', '1', `${rua}${predio}`, 1))
        enderecosWms.push({ id: `${rua}${predio}a`, nivelId: `${rua}${predio}n`, codigo: '001', sequencia: 1, codigoCompleto: `01-${rua}-${predio}-1-001` })
      }
    }
    const b = banco({ estruturaWms, enderecosWms })
    const ruaPredio = (lista: string[]) => lista.map((c) => c.slice(3, 7))
    expect(ruaPredio(enderecosNoCaminho(b))).toEqual(['B-01', 'B-02', 'A-01', 'A-02', 'C-01', 'C-02'])
    b.caminhoWms = { serpentina: true }
    expect(ruaPredio(enderecosNoCaminho(b))).toEqual(['B-01', 'B-02', 'A-02', 'A-01', 'C-01', 'C-02'])
    const noCaminho = comparadorDoCaminho(b)
    expect(['01-A-01-1-001', 'FORA-DA-ARVORE', '01-B-02-1-001', '01-A-02-1-001'].sort(noCaminho)).toEqual([
      '01-B-02-1-001',
      '01-A-02-1-001',
      '01-A-01-1-001',
      'FORA-DA-ARVORE',
    ])
  })
})

describe('nota que não é compra da empresa (item 54)', () => {
  const com = (ide: string, dest = '', pag = '') => XML.replace('</ide>', ide + '</ide>').replace('</emit>', '</emit>' + dest).replace('</total>', '</total>' + pag)
  const nossa = { empresas: [{ id: 'e1', cnpj: '11.222.333/0001-81' }, { id: 'e2', cnpj: '11.222.333/0002-62' }] }
  const para = (cnpj: string) => '<dest><CNPJ>' + cnpj + '</CNPJ><xNome>Destinatario Ficticio</xNome></dest>'

  it('aceita para qualquer empresa cadastrada; outro CNPJ só com confirmação', () => {
    expect(importarNota(banco(nossa), com('', para('11222333000262')), usuario).status).toBe('vinculo')
    const outra = com('', para('99888777000166'))
    expect(() => importarNota(banco(nossa), outra, usuario)).toThrow(/não é nenhuma empresa cadastrada/)
    expect(importarNota(banco(nossa), outra, usuario, { aceitarOutroDestinatario: true }).status).toBe('vinculo')
    // Sem empresa cadastrada não há com o que comparar.
    expect(importarNota(banco(), outra, usuario).status).toBe('vinculo')
  })

  it('recusa nota de teste (fora do modo homologação), de devolução e de entrada do emitente', () => {
    expect(() => importarNota(banco(), com('<tpAmb>2</tpAmb>'), usuario)).toThrow(/teste/)
    expect(importarNota(banco({ homologacao: { ativo: true } }), com('<tpAmb>2</tpAmb>'), usuario).status).toBe('vinculo')
    expect(() => importarNota(banco(), com('<finNFe>4</finNFe>'), usuario)).toThrow(/devolução/)
    expect(() => importarNota(banco(), com('<tpNF>0</tpNF>'), usuario)).toThrow(/entrada do próprio emitente/)
    expect(importarNota(banco(), com('<tpAmb>1</tpAmb><finNFe>1</finNFe><tpNF>1</tpNF>'), usuario).status).toBe('vinculo')
  })

  it('brinde (sem pagamento e sem duplicata) não vira conta a pagar', () => {
    const pag = (t: string) => '<pag><detPag><tPag>' + t + '</tPag><vPag>0.00</vPag></detPag></pag>'
    const b = banco()
    const brinde = importarNota(b, com('', '', pag('90')), usuario)
    expect(parcelasDaNota(b, brinde)).toEqual({ fonte: 'sem_pagamento', parcelas: [] })
    const c = banco()
    expect(parcelasDaNota(c, importarNota(c, com('', '', pag('15')), usuario))).toMatchObject({ fonte: 'sem_prazo', parcelas: [{ valor: 1300, vencimento: '' }] })
    expect([faltaVencimento(b, brinde), faltaVencimento(c, (c.recebimentosCompra as Registro[])[0])]).toEqual(['', expect.stringContaining('Falta informar as datas e os valores')])
  })
})
