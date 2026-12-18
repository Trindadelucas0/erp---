import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AnaliseJson } from './tipos-analise.js'

vi.mock('./repositorio-entrada-notas.js', () => ({
  repositorioEntradaNotas: {
    buscarNotaCompleta: vi.fn(),
    buscarNotaPorId: vi.fn(),
    contarItens: vi.fn(),
    substituirItensDoXml: vi.fn(),
    backfillUnidadeItensDoXml: vi.fn(),
    atualizarNota: vi.fn(),
    atualizarItem: vi.fn(),
    buscarFornecedorPorCnpj: vi.fn(),
    buscarFlagsFornecedorEntrada: vi.fn().mockResolvedValue(null),
    buscarPedidoComItens: vi.fn(),
    buscarTipoCompraPedido: vi.fn(),
    somarConsolidadoPorProduto: vi.fn().mockResolvedValue(new Map()),
    buscarUltimoPrecoConsolidadoPorProduto: vi.fn().mockResolvedValue(new Map()),
    atualizarStatusPedidoCompra: vi.fn(),
    mapaSugestaoCfopEntradaPorCodigo: vi.fn().mockResolvedValue(new Map()),
    mapaCodigoOriginalPorProduto: vi.fn().mockResolvedValue(new Map()),
    listarPedidosAbertosFornecedor: vi.fn().mockResolvedValue([]),
    buscarCfopEntradaAtivo: vi.fn(),
  },
}))

vi.mock('../contagens/repositorio-contagens.js', () => ({
  repositorioContagens: {
    buscarSessaoFinalizadaDaNota: vi.fn().mockResolvedValue(null),
    marcarSessaoBaixada: vi.fn(),
    reabrirSessaoAposBaixa: vi.fn(),
    mapaBaixadaPorNota: vi.fn().mockResolvedValue(new Map()),
    listarNomesUnidades: vi.fn().mockResolvedValue(new Map()),
  },
}))

vi.mock('../requisicoes-wms/os-contagem-entrada.js', () => ({
  obterResumoOsContagemDaNota: vi.fn().mockResolvedValue(null),
  gravarLiberacaoContagemComOs: vi.fn(),
  reabrirOsContagemDaNota: vi.fn(),
  cancelarOsContagemDasNotas: vi.fn(),
}))

vi.mock('../requisicoes-wms/os-armazenagem-entrada.js', () => ({
  gerarOsArmazenagemAposConsolidar: vi.fn().mockResolvedValue([]),
}))

vi.mock('../autenticacao/servico-autenticacao.js', () => ({
  servicoDeAutenticacao: {
    verificarSenhaDoUsuario: vi.fn().mockResolvedValue(true),
  },
}))

vi.mock('../estoque/servico-estoque.js', () => ({
  servicoDeEstoque: {
    obterResumoEntradaNotaFiscal: vi.fn(),
    aplicarEntradaNotaFiscal: vi.fn(),
    registrarMovimentoEstoque: vi.fn(),
    obterItensBloqueadosDivergencia: vi.fn().mockResolvedValue({
      itens: [],
      totais: { itens: 0, aindaBloqueados: 0, desbloqueados: 0 },
    }),
  },
}))

vi.mock('../contas-a-pagar/gerar-titulos-entrada.js', () => ({
  gerarTitulosContasPagarDaEntrada: vi.fn().mockResolvedValue({ gerados: 0, contas: [] }),
}))

vi.mock('../fornecedores/vinculos-fornecedor.js', () => ({
  obterPessoaIdsRedePorPessoaId: vi.fn(async (pessoaId: string) => [pessoaId]),
}))

vi.mock('./analise-cadastro/analisar-cadastro.js', () => ({
  analisarCadastro: vi.fn(),
}))

vi.mock('./analise-fiscal/analisar-fiscal-itens.js', () => ({
  analisarFiscalItens: vi.fn(),
}))

vi.mock('./analise-negociacao/analisar-negociacao.js', () => ({
  analisarNegociacao: vi.fn(),
}))

vi.mock('../focus-nfe/repositorio-focus-nfe.js', () => ({
  repositorioFocusNfe: {
    buscarConfigPorEmpresa: vi.fn().mockResolvedValue(null),
    buscarEmpresaCnpj: vi.fn().mockResolvedValue(null),
  },
}))

vi.mock('../focus-nfe/cliente-focus-nfe.js', () => ({
  clienteFocusNfe: {},
}))

vi.mock('./servico-vinculo-cte.js', () => ({
  servicoVinculoCte: {
    tentarVincularCteAutomatico: vi.fn(),
  },
}))

vi.mock('../recorrencias-financeiras/repositorio-recorrencias-financeiras.js', () => ({
  repositorioDeRecorrenciasFinanceiras: {
    listarAtivasPorFornecedor: vi.fn().mockResolvedValue([]),
  },
}))

vi.mock('../contas-a-pagar/resolver-parcelas-recorrencia.js', () => ({
  resolverParcelasRecorrencia: vi.fn().mockResolvedValue({
    ok: true,
    parcelas: [{ vencimento: '2026-09-15', valor: 100 }],
  }),
}))

vi.mock('../contas-a-pagar/resolver-plano-financeiro-entrada.js', () => ({
  resolverPlanoFinanceiroEntrada: vi.fn().mockResolvedValue(null),
  parUnicoPlanoCfopFornecedor: vi.fn().mockResolvedValue(null),
  cfopEntradaPrevalenteDosItens: vi.fn(),
}))

vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({
  clientePrisma: {
    produto: { findFirst: vi.fn() },
    planoFinanceiro: {
      findFirst: vi.fn().mockResolvedValue({ id: 'plano-1', codigo: '2.1', nome: 'Despesa' }),
    },
    despesaEntradaDocumento: { upsert: vi.fn() },
    contaPagar: { findMany: vi.fn().mockResolvedValue([]) },
    requisicaoWms: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
  },
}))

import { repositorioEntradaNotas } from './repositorio-entrada-notas.js'
import { analisarCadastro } from './analise-cadastro/analisar-cadastro.js'
import { analisarFiscalItens } from './analise-fiscal/analisar-fiscal-itens.js'
import { analisarNegociacao } from './analise-negociacao/analisar-negociacao.js'
import { servicoEntradaNotas } from './servico-pipeline-entrada.js'
import { gravarLiberacaoContagemComOs } from '../requisicoes-wms/os-contagem-entrada.js'
import { gerarOsArmazenagemAposConsolidar } from '../requisicoes-wms/os-armazenagem-entrada.js'
import { gerarTitulosContasPagarDaEntrada } from '../contas-a-pagar/gerar-titulos-entrada.js'
import { parUnicoPlanoCfopFornecedor } from '../contas-a-pagar/resolver-plano-financeiro-entrada.js'
import { servicoDeEstoque } from '../estoque/servico-estoque.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { repositorioDeRecorrenciasFinanceiras } from '../recorrencias-financeiras/repositorio-recorrencias-financeiras.js'

function itemComProduto(produtoId: string, quantidade: number, overrides: Record<string, unknown> = {}) {
  return {
    id: `item-${produtoId}`,
    nItem: 1,
    produtoId,
    quantidade,
    valorUnitario: 10,
    descricao: 'Item',
    cfop: '5102',
    cfopEntradaId: 'cfop-ent',
    criticaFiscal: false,
    criticaNegociacao: false,
    vinculoModo: 'barras',
    produto: {
      nomeVenda: `Produto ${produtoId}`,
      ncm: '123',
      codigoOrigem: '0',
      sku: 'SKU',
      codigoBarras: null,
      marca: null,
      unidade: 'UN',
      pesoKg: null,
      controlaEstoque: true,
      fornecedores: [],
    },
    ...overrides,
  }
}

const xmlComDet = `<NFe><infNFe><det nItem="1"><prod><cProd>1</cProd></prod></det></infNFe></NFe>`

/** Nota "em análise" com XML, pronta para o auto-lançamento (via analisarNota()). */
function notaEmAnalise(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nota-1',
    companyId: 'c1',
    chaveNfe: '5'.repeat(44),
    tipoDocumento: 'nfe55',
    statusEntrada: 'em_analise',
    etapaAtual: 'negociacao',
    criticasLiberadas: false,
    pedidoCompraId: null,
    fornecedorPessoaId: 'pessoa-a',
    documentoEmitente: '123',
    prazoPagamentoXml: '30 dias',
    prazoPagamentoTexto: null,
    modFrete: '0',
    xmlConteudo: xmlComDet,
    nfeCompleta: true,
    analiseJson: null,
    itens: [itemComProduto('prod-b', 4)],
    finalidadeEntrada: 'revenda',
    fornecedorPessoa: {
      id: 'pessoa-a',
      nome: 'Fornecedor A',
      cnpj: '111',
      nomeFantasia: null,
      papeis: [
        {
          dadosFornecedor: {
            tipoRevenda: true,
            tipoConsumo: false,
            tipoPrestadorServico: false,
            exigirItensEntrada: false,
            permitirVinculoManual: false,
            regraRateioFrete: null,
          },
        },
      ],
    },
    vinculosComoNfe: [],
    vinculosComoCte: [],
    despesasEntrada: [],
    ...overrides,
  }
}

/** Nota documental (NFS-e) — sem itens de produto, liberação automática direto. */
function notaNfse(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nota-1',
    companyId: 'c1',
    chaveNfe: '6'.repeat(44),
    tipoDocumento: 'nfse',
    statusEntrada: 'em_analise',
    etapaAtual: 'servico',
    criticasLiberadas: false,
    pedidoCompraId: null,
    fornecedorPessoaId: 'pessoa-a',
    documentoEmitente: '123',
    xmlConteudo: null,
    itens: [],
    vinculosComoNfe: [],
    vinculosComoCte: [],
    despesasEntrada: [],
    analiseJson: null,
    ...overrides,
  }
}

/** Nota já lançada — usada nos testes de liberarParaContagem() (sem passar pelo pipeline). */
function notaLancada(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nota-1',
    companyId: 'c1',
    chaveNfe: '7'.repeat(44),
    statusEntrada: 'aguardando_chegada',
    tipoDocumento: 'nfe55',
    modFrete: '0',
    fornecedorPessoaId: 'pessoa-a',
    pedidoCompraId: 'pedido-1',
    criticasLiberadas: false,
    analiseJson: null,
    xmlConteudo: xmlComDet,
    finalidadeEntrada: 'revenda',
    fornecedorPessoa: { papeis: [] },
    itens: [itemComProduto('prod-a', 10, { descricao: 'Produto prod-a' })],
    tratativas: [],
    vinculosComoNfe: [],
    vinculosComoCte: [],
    despesasEntrada: [],
    ...overrides,
  }
}

function ligarRepositorioFake(estadoInicial: Record<string, unknown>) {
  let notaEstado = { ...estadoInicial }

  function snapshot() {
    const copia = JSON.parse(JSON.stringify(notaEstado)) as Record<string, unknown>
    if (typeof copia.dataEmissao === 'string') {
      copia.dataEmissao = new Date(copia.dataEmissao)
    }
    return copia as never
  }

  vi.mocked(repositorioEntradaNotas.buscarNotaCompleta).mockImplementation(async () => snapshot())
  vi.mocked(repositorioEntradaNotas.buscarNotaPorId).mockImplementation(async () => snapshot())
  vi.mocked(repositorioEntradaNotas.atualizarNota).mockImplementation(async (_id, dados) => {
    notaEstado = { ...notaEstado, ...dados } as typeof notaEstado
    return snapshot()
  })
  vi.mocked(repositorioEntradaNotas.atualizarItem).mockResolvedValue(undefined as never)
  vi.mocked(repositorioEntradaNotas.contarItens).mockResolvedValue(1)
  vi.mocked(repositorioEntradaNotas.backfillUnidadeItensDoXml).mockResolvedValue(0 as never)

  return { getEstado: () => notaEstado }
}

/** Cadastro/fiscal/negociação sempre "ok" — só o destino pós-lançamento é o que se testa aqui. */
function ligarAnaliseSempreOk() {
  vi.mocked(analisarCadastro).mockResolvedValue({
    resultado: { status: 'ok', avisos: [], bloqueios: [] },
    itensAtualizados: [],
    fornecedorPessoaId: 'pessoa-a',
  } as never)
  vi.mocked(analisarFiscalItens).mockReturnValue({
    resultado: { status: 'ok', avisos: [], bloqueios: [] },
    itensCritica: [],
  } as never)
  vi.mocked(analisarNegociacao).mockReturnValue({
    resultado: { status: 'ok', avisos: [], bloqueios: [] },
    itensCritica: [],
  } as never)
}

function ligarRecorrenciaCasada(valor = 100) {
  vi.mocked(repositorioDeRecorrenciasFinanceiras.listarAtivasPorFornecedor).mockResolvedValue([
    {
      id: 'rec-1',
      valor,
      periodicidade: 'mensal',
      competenciaInicio: '2026-01',
      competenciaFim: null,
      diaVencimento: 10,
    },
  ] as never)
}

describe('Status pós-lançamento — "Aguardando chegada" (NFe 55 com produto)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(parUnicoPlanoCfopFornecedor).mockResolvedValue(null)
  })

  it('NF de mercadoria com pedido tipoCompra="revenda" cai em aguardando_chegada ao lançar automaticamente', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaEmAnalise({ pedidoCompraId: 'pedido-1' }))
    vi.mocked(repositorioEntradaNotas.buscarPedidoComItens).mockResolvedValue({
      id: 'pedido-1',
      numero: 42,
      status: 'enviado',
      tipoCompra: 'revenda',
      condicaoPagamento: '30',
      prazosPagamento: null,
      itens: [
        { produtoId: 'prod-b', quantidade: 10, precoUnitario: 10, produto: { nomeVenda: 'Produto B' } },
      ],
      fornecedor: { id: 'pessoa-a', nome: 'Fornecedor A' },
    } as never)

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('aguardando_chegada')
    expect(detalhe.nota.statusEntrada).toBe('aguardando_chegada')
  })

  it('NF de mercadoria com pedido tipoCompra="bonificacao" cai em aguardando_chegada', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaEmAnalise({ pedidoCompraId: 'pedido-2' }))
    vi.mocked(repositorioEntradaNotas.buscarPedidoComItens).mockResolvedValue({
      id: 'pedido-2',
      numero: 43,
      status: 'enviado',
      tipoCompra: 'bonificacao',
      condicaoPagamento: '30',
      prazosPagamento: null,
      itens: [
        { produtoId: 'prod-b', quantidade: 10, precoUnitario: 10, produto: { nomeVenda: 'Produto B' } },
      ],
      fornecedor: { id: 'pessoa-a', nome: 'Fornecedor A' },
    } as never)

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('aguardando_chegada')
    expect(detalhe.nota.statusEntrada).toBe('aguardando_chegada')
    expect(repositorioEntradaNotas.buscarTipoCompraPedido).not.toHaveBeenCalled()
  })

  it('NF de mercadoria sem pedido vinculado cai em aguardando_chegada', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaEmAnalise({ pedidoCompraId: null }))

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('aguardando_chegada')
    expect(detalhe.nota.statusEntrada).toBe('aguardando_chegada')
    expect(repositorioEntradaNotas.buscarPedidoComItens).not.toHaveBeenCalled()
    expect(repositorioEntradaNotas.buscarTipoCompraPedido).not.toHaveBeenCalled()
    expect(gerarTitulosContasPagarDaEntrada).not.toHaveBeenCalled()
  })

  it('sem finalidade em NFe 55 com dois tipos: Cadastro bloqueia e não auto-lança', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: null,
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().finalidadeEntrada).toBe(null)
    expect(fake.getEstado().statusEntrada).toBe('em_analise')
    expect(detalhe.nota.statusEntrada).toBe('em_analise')
    const analise = detalhe.nota.analise as AnaliseJson | null
    expect(analise?.cadastro?.status).toBe('bloqueante')
    expect(String(analise?.cadastro?.bloqueios?.[0] ?? '')).toMatch(/finalidade/i)
  })

  it('só Revenda no cadastro sem finalidade → pré-marca revenda e segue o fluxo', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaEmAnalise({ finalidadeEntrada: null }))

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().finalidadeEntrada).toBe('revenda')
    expect(fake.getEstado().statusEntrada).toBe('aguardando_chegada')
    expect(detalhe.nota.statusEntrada).toBe('aguardando_chegada')
    const analise = detalhe.nota.analise as AnaliseJson | null
    expect(String(analise?.cadastro?.bloqueios?.[0] ?? '')).not.toMatch(/finalidade/i)
  })

  it('só Consumo no cadastro sem finalidade → pré-marca uso_consumo e entra no dossiê', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: null,
        cfopEntradaId: 'cfop-ent',
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: false,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().finalidadeEntrada).toBe('uso_consumo')
    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
    expect(analisarFiscalItens).not.toHaveBeenCalled()
    expect(analisarNegociacao).not.toHaveBeenCalled()
  })

  it('Revenda+Consumo no fornecedor sem finalidade → não assume documental nem lança', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: null,
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    await servicoEntradaNotas.analisarNota('c1', 'nota-1', { importarFocusSeAusente: false })
    expect(fake.getEstado().finalidadeEntrada).toBe(null)
    expect(fake.getEstado().statusEntrada).toBe('em_analise')
  })

  it('finalidade uso_consumo → pronta_para_consolidar mesmo com tipoRevenda=true', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'uso_consumo',
        cfopEntradaId: 'cfop-ent',
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
    expect(analisarFiscalItens).not.toHaveBeenCalled()
  })

  it('finalidade revenda inválida + só Consumo no cadastro → grava uso_consumo', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'revenda',
        cfopEntradaId: 'cfop-ent',
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: false,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().finalidadeEntrada).toBe('uso_consumo')
    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
    expect(analisarFiscalItens).not.toHaveBeenCalled()
  })

  it('exigirItensEntrada + uso_consumo → ainda documental (pronta_para_consolidar)', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'uso_consumo',
        cfopEntradaId: 'cfop-ent',
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: false,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: true,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
  })

  it('NFS-e (documental) com CFOP lança em pronta_para_consolidar — nunca aguardando_chegada nem entrada_contagem', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaNfse({ pedidoCompraId: 'pedido-1', cfopEntradaId: 'cfop-ent' })
    )
    vi.mocked(repositorioEntradaNotas.buscarPedidoComItens).mockResolvedValue({
      id: 'pedido-1',
      tipoCompra: 'revenda',
      itens: [],
    } as never)

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
  })

  it('NFS-e sem CFOP de entrada para em análise (fiscal bloqueante)', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaNfse({ cfopEntradaId: null }))

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('em_analise')
    expect(detalhe.nota.statusEntrada).toBe('em_analise')
  })

  it('NFS-e com recorrência casada sem CFOP permanece em análise (não pula para consolidadas)', async () => {
    ligarAnaliseSempreOk()
    ligarRecorrenciaCasada(150)
    const fake = ligarRepositorioFake(
      notaNfse({
        cfopEntradaId: null,
        valorTotal: 150,
        dataEmissao: new Date('2026-09-05T12:00:00-03:00'),
        fornecedorPessoaId: 'pessoa-a',
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('em_analise')
    expect(fake.getEstado().recorrenciaFinanceiraId).toBe('rec-1')
    expect(detalhe.nota.statusEntrada).toBe('em_analise')
    expect(gerarTitulosContasPagarDaEntrada).not.toHaveBeenCalled()
  })

  it('NFS-e com recorrência casada + CFOP auto-consolida', async () => {
    ligarAnaliseSempreOk()
    ligarRecorrenciaCasada(150)
    const fake = ligarRepositorioFake(
      notaNfse({
        cfopEntradaId: 'cfop-ent',
        valorTotal: 150,
        dataEmissao: new Date('2026-09-05T12:00:00-03:00'),
        fornecedorPessoaId: 'pessoa-a',
      })
    )

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().statusEntrada).toBe('entrada_consolidada')
    expect(fake.getEstado().recorrenciaFinanceiraId).toBe('rec-1')
    expect(detalhe.nota.statusEntrada).toBe('entrada_consolidada')
    expect(gerarTitulosContasPagarDaEntrada).toHaveBeenCalled()
    expect(gerarOsArmazenagemAposConsolidar).not.toHaveBeenCalled()
  })

  it('definirCfopEntradaNota após recorrência casada sem CFOP consolida a NFS-e', async () => {
    ligarAnaliseSempreOk()
    ligarRecorrenciaCasada(150)
    const fake = ligarRepositorioFake(
      notaNfse({
        cfopEntradaId: null,
        valorTotal: 150,
        dataEmissao: new Date('2026-09-05T12:00:00-03:00'),
        fornecedorPessoaId: 'pessoa-a',
      })
    )
    await servicoEntradaNotas.analisarNota('c1', 'nota-1', { importarFocusSeAusente: false })
    expect(fake.getEstado().statusEntrada).toBe('em_analise')

    vi.mocked(repositorioEntradaNotas.buscarCfopEntradaAtivo).mockResolvedValue({
      id: 'cfop-doc',
      codigo: '1933',
      nome: 'Aquisição de serviço',
      subtipoCfop: null,
    } as never)

    const detalhe = await servicoEntradaNotas.definirCfopEntradaNota('c1', 'nota-1', 'cfop-doc')

    expect(fake.getEstado().cfopEntradaId).toBe('cfop-doc')
    expect(fake.getEstado().statusEntrada).toBe('entrada_consolidada')
    expect(detalhe.nota.statusEntrada).toBe('entrada_consolidada')
  })

  it('definirCfopEntradaNota em NFe uso_consumo libera para pronta_para_consolidar (sem fiscal por item)', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'uso_consumo',
        cfopEntradaId: null,
        itens: [itemComProduto('prod-b', 4, { cfopEntradaId: null })],
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )
    vi.mocked(repositorioEntradaNotas.buscarCfopEntradaAtivo).mockResolvedValue({
      id: 'cfop-doc',
      codigo: '1556',
      nome: 'Compra para uso e consumo',
      subtipoCfop: null,
    } as never)

    const detalhe = await servicoEntradaNotas.definirCfopEntradaNota('c1', 'nota-1', 'cfop-doc')

    expect(fake.getEstado().cfopEntradaId).toBe('cfop-doc')
    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
    expect(analisarFiscalItens).not.toHaveBeenCalled()
  })

  it('NFS-e com um par padrão preenche CFOP e plano e sai do fiscal', async () => {
    ligarAnaliseSempreOk()
    vi.mocked(parUnicoPlanoCfopFornecedor).mockResolvedValue({
      cfopId: 'cfop-par',
      planoFinanceiroId: 'plano-par',
    })
    vi.mocked(repositorioEntradaNotas.buscarCfopEntradaAtivo).mockResolvedValue({
      id: 'cfop-par',
      codigo: '1933',
      nome: 'Aquisição de serviço',
      subtipoCfop: null,
    } as never)
    const fake = ligarRepositorioFake(notaNfse({ cfopEntradaId: null, planoFinanceiroId: null }))

    const detalhe = await servicoEntradaNotas.analisarNota('c1', 'nota-1', {
      importarFocusSeAusente: false,
    })

    expect(fake.getEstado().cfopEntradaId).toBe('cfop-par')
    expect(fake.getEstado().planoFinanceiroId).toBe('plano-par')
    expect(fake.getEstado().statusEntrada).toBe('pronta_para_consolidar')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
  })

  it('NFS-e com CFOP já gravado não troca pelo par do fornecedor', async () => {
    ligarAnaliseSempreOk()
    vi.mocked(parUnicoPlanoCfopFornecedor).mockResolvedValue({
      cfopId: 'cfop-par',
      planoFinanceiroId: 'plano-par',
    })
    const fake = ligarRepositorioFake(
      notaNfse({ cfopEntradaId: 'cfop-ent', planoFinanceiroId: 'plano-nota' })
    )

    await servicoEntradaNotas.analisarNota('c1', 'nota-1', { importarFocusSeAusente: false })

    expect(parUnicoPlanoCfopFornecedor).not.toHaveBeenCalled()
    expect(fake.getEstado().cfopEntradaId).toBe('cfop-ent')
    expect(fake.getEstado().planoFinanceiroId).toBe('plano-nota')
  })

  it('abrir detalhe de NFS-e sem CFOP aplica o par único e reanalisa', async () => {
    ligarAnaliseSempreOk()
    vi.mocked(parUnicoPlanoCfopFornecedor).mockResolvedValue({
      cfopId: 'cfop-par',
      planoFinanceiroId: 'plano-par',
    })
    vi.mocked(repositorioEntradaNotas.buscarCfopEntradaAtivo).mockResolvedValue({
      id: 'cfop-par',
      codigo: '1933',
      nome: 'Aquisição de serviço',
      subtipoCfop: null,
    } as never)
    const fake = ligarRepositorioFake(
      notaNfse({
        cfopEntradaId: null,
        planoFinanceiroId: null,
        analiseJson: {
          versao: 1,
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: { status: 'bloqueante', avisos: [], bloqueios: [] },
        },
      })
    )

    const detalhe = await servicoEntradaNotas.obterDetalhe('c1', 'nota-1')

    expect(fake.getEstado().cfopEntradaId).toBe('cfop-par')
    expect(fake.getEstado().planoFinanceiroId).toBe('plano-par')
    expect(detalhe.nota.statusEntrada).toBe('pronta_para_consolidar')
  })

  it('lancar consolidar NFe uso_consumo gera título e não mexe estoque', async () => {
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'uso_consumo',
        statusEntrada: 'pronta_para_consolidar',
        etapaAtual: 'lancamento',
        cfopEntradaId: 'cfop-ent',
        planoFinanceiroId: 'plano-1',
        valorTotal: 2431.5,
        parcelasFinanceiras: [{ numeroDocumento: null, vencimento: '2026-09-10', valor: 2431.5 }],
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )
    vi.mocked(gerarTitulosContasPagarDaEntrada).mockResolvedValue({
      gerados: 1,
      contas: [{ codigo: 'CAP-1', origem: 'nfe' }],
    } as never)

    const resultado = await servicoEntradaNotas.lancar(
      'c1',
      'nota-1',
      'user-1',
      'consolidar',
      'senha-ok'
    )

    expect(fake.getEstado().statusEntrada).toBe('entrada_consolidada')
    expect(resultado.nota.statusEntrada).toBe('entrada_consolidada')
    expect(gerarTitulosContasPagarDaEntrada).toHaveBeenCalledWith('c1', 'nota-1', {
      exigirVencimentoMercadoria: true,
    })
    expect(servicoDeEstoque.aplicarEntradaNotaFiscal).not.toHaveBeenCalled()
  })

  it('lancar() manual: NFe 55 com produto cai em aguardando_chegada (com ou sem pedido)', async () => {
    const fake = ligarRepositorioFake(
      notaLancada({
        statusEntrada: 'em_analise',
        analiseJson: {
          versao: 1,
          atualizadoEm: new Date().toISOString(),
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: { status: 'ok', avisos: [], bloqueios: [] },
          negociacao: { status: 'ok', avisos: [], bloqueios: [] },
          autoLancado: false,
          motivoParada: null,
        },
      })
    )

    await servicoEntradaNotas.lancar('c1', 'nota-1', 'user-1', 'contagem')

    expect(fake.getEstado().statusEntrada).toBe('aguardando_chegada')
    expect(repositorioEntradaNotas.buscarTipoCompraPedido).not.toHaveBeenCalled()
    expect(gerarTitulosContasPagarDaEntrada).not.toHaveBeenCalled()
  })

  it('lancar() bloqueia relançar "contagem" quando a nota já está aguardando_chegada', async () => {
    ligarRepositorioFake(notaLancada({ statusEntrada: 'aguardando_chegada' }))

    await expect(
      servicoEntradaNotas.lancar('c1', 'nota-1', 'user-1', 'contagem')
    ).rejects.toThrow(ErroDaAplicacao)
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })
})

describe('liberarParaContagem — sair de "Aguardando chegada"', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(gravarLiberacaoContagemComOs).mockImplementation(async (params) => {
      await repositorioEntradaNotas.atualizarNota(params.notaId, {
        statusEntrada: params.statusEntrada,
      })
      return { id: 'os-1' } as never
    })
  })

  it('libera nota aguardando_chegada para entrada_contagem', async () => {
    const fake = ligarRepositorioFake(notaLancada({ statusEntrada: 'aguardando_chegada' }))

    const detalhe = await servicoEntradaNotas.liberarParaContagem('c1', 'nota-1', 'user-1', 'op-1')

    expect(fake.getEstado().statusEntrada).toBe('entrada_contagem')
    expect(detalhe.nota.statusEntrada).toBe('entrada_contagem')
    expect(gravarLiberacaoContagemComOs).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'c1',
        notaId: 'nota-1',
        responsavelId: 'op-1',
        usuarioId: 'user-1',
        statusEntrada: 'entrada_contagem',
      })
    )
  })

  it('recusa liberar sem responsável (400) e não atualiza a NF', async () => {
    ligarRepositorioFake(notaLancada({ statusEntrada: 'aguardando_chegada' }))

    await expect(
      servicoEntradaNotas.liberarParaContagem('c1', 'nota-1', 'user-1', '')
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(gravarLiberacaoContagemComOs).not.toHaveBeenCalled()
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })

  it('recusa responsável de outra empresa (400)', async () => {
    ligarRepositorioFake(notaLancada({ statusEntrada: 'aguardando_chegada' }))
    vi.mocked(gravarLiberacaoContagemComOs).mockRejectedValue(
      new ErroDaAplicacao('Responsável não pertence a esta empresa', 400)
    )

    await expect(
      servicoEntradaNotas.liberarParaContagem('c1', 'nota-1', 'user-1', 'outro-tenant')
    ).rejects.toMatchObject({ statusCode: 400 })
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })

  it('bloqueia liberar quando há divergência de nome sem aceite (409)', async () => {
    ligarRepositorioFake(
      notaLancada({
        itens: [itemComProduto('prod-a', 10, { descricao: 'Martelo', produto: {
          nomeVenda: 'Foice',
          ncm: '123',
          codigoOrigem: '0',
          sku: 'SKU',
          codigoBarras: null,
          marca: null,
          unidade: 'UN',
          pesoKg: null,
          controlaEstoque: true,
          fornecedores: [],
        } })],
      })
    )

    await expect(
      servicoEntradaNotas.liberarParaContagem('c1', 'nota-1', 'user-1', 'op-1')
    ).rejects.toMatchObject({
      statusCode: 409,
    })
  })

  it('rejeita liberar nota que não está aguardando_chegada (409)', async () => {
    ligarRepositorioFake(notaLancada({ statusEntrada: 'em_analise' }))

    await expect(
      servicoEntradaNotas.liberarParaContagem('c1', 'nota-1', 'user-1', 'op-1')
    ).rejects.toThrow(ErroDaAplicacao)
    expect(gravarLiberacaoContagemComOs).not.toHaveBeenCalled()
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })

  it('rejeita nota inexistente (404)', async () => {
    vi.mocked(repositorioEntradaNotas.buscarNotaCompleta).mockResolvedValue(null as never)

    await expect(
      servicoEntradaNotas.liberarParaContagem('c1', 'nota-inexistente', 'user-1', 'op-1')
    ).rejects.toThrow(ErroDaAplicacao)
  })
})

describe('definirFinalidadeEntrada', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('troca em análise grava e reanalisa', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(notaEmAnalise({ finalidadeEntrada: null }))

    await servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', 'revenda')

    expect(fake.getEstado().finalidadeEntrada).toBe('revenda')
  })

  it('pós-lançamento recusa (409)', async () => {
    ligarRepositorioFake(notaLancada({ statusEntrada: 'aguardando_chegada' }))

    await expect(
      servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', 'revenda')
    ).rejects.toMatchObject({ statusCode: 409 })
  })

  it('sem fornecedor vinculado recusa (400)', async () => {
    ligarRepositorioFake(
      notaEmAnalise({ fornecedorPessoaId: null, fornecedorPessoa: null, finalidadeEntrada: null })
    )

    await expect(
      servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', 'revenda')
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('opção não habilitada no fornecedor recusa (400)', async () => {
    ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: null,
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: false,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    await expect(
      servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', 'revenda')
    ).rejects.toMatchObject({ statusCode: 400 })
  })

  it('desmarcar em análise com dois tipos grava null e reanalisa', async () => {
    ligarAnaliseSempreOk()
    const fake = ligarRepositorioFake(
      notaEmAnalise({
        finalidadeEntrada: 'revenda',
        fornecedorPessoa: {
          id: 'pessoa-a',
          nome: 'Fornecedor A',
          cnpj: '111',
          nomeFantasia: null,
          papeis: [
            {
              dadosFornecedor: {
                tipoRevenda: true,
                tipoConsumo: true,
                tipoPrestadorServico: false,
                exigirItensEntrada: false,
                permitirVinculoManual: false,
                regraRateioFrete: null,
              },
            },
          ],
        },
      })
    )

    await servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', null)

    expect(fake.getEstado().finalidadeEntrada).toBe(null)
  })

  it('desmarcar com único tipo no cadastro → recusa (400)', async () => {
    ligarRepositorioFake(notaEmAnalise({ finalidadeEntrada: 'revenda' }))

    await expect(
      servicoEntradaNotas.definirFinalidadeEntrada('c1', 'nota-1', null)
    ).rejects.toMatchObject({ statusCode: 400 })
  })
})
