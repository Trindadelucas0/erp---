import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../requisicoes-wms/os-armazenagem-entrada.js', () => ({
  gerarOsArmazenagemAposConsolidar: vi.fn().mockResolvedValue([]),
}))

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
    buscarFlagsFornecedorEntrada: vi.fn(),
    buscarProdutoPorGtin: vi.fn(),
    buscarProdutoPorCodigoOriginal: vi.fn(),
    listarPedidosAbertosFornecedor: vi.fn(),
    buscarPedidoComItens: vi.fn(),
    gravarCodigoOriginalVinculo: vi.fn(),
    mapaCodigoOriginalPorProduto: vi.fn(),
    buscarUltimoPrecoConsolidadoPorProduto: vi.fn().mockResolvedValue(new Map()),
    atualizarFiscalProduto: vi.fn(),
    mapaSugestaoCfopEntradaPorCodigo: vi.fn(),
    buscarCfopEntradaAtivo: vi.fn(),
    buscarCfopEntradaCteAtivo: vi.fn(),
    listarNotasPendentesPorDocumento: vi.fn(),
    listarNotasPendentesSemFornecedor: vi.fn(),
  },
}))

vi.mock('../contagens/repositorio-contagens.js', () => ({
  repositorioContagens: {
    buscarSessaoFinalizadaDaNota: vi.fn().mockResolvedValue(null),
    marcarSessaoBaixada: vi.fn(),
    reabrirSessaoAposBaixa: vi.fn(),
  },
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
    upsertNfeRecebida: vi.fn(),
    atualizarDanfe: vi.fn(),
  },
}))

vi.mock('../focus-nfe/cliente-focus-nfe.js', () => ({
  clienteFocusNfe: {
    manifestar: vi.fn(),
    baixarXml: vi.fn(),
    consultarNfeRecebida: vi.fn(),
  },
}))

vi.mock('../fornecedores/vinculos-fornecedor.js', () => ({
  obterPessoaIdsRedePorPessoaId: vi.fn(async (pessoaId: string) => [pessoaId]),
}))

vi.mock('../../compartilhado/banco-dados/cliente-prisma.js', () => ({
  clientePrisma: {
    produto: { findFirst: vi.fn() },
    despesaEntradaDocumento: { upsert: vi.fn() },
    contaPagar: { findMany: vi.fn().mockResolvedValue([]) },
    requisicaoWms: { findMany: vi.fn().mockResolvedValue([]), findFirst: vi.fn() },
  },
}))

vi.mock('../autenticacao/servico-autenticacao.js', () => ({
  servicoDeAutenticacao: {
    verificarSenhaDoUsuario: vi.fn(),
  },
}))

import { repositorioEntradaNotas } from './repositorio-entrada-notas.js'
import { servicoDeAutenticacao } from '../autenticacao/servico-autenticacao.js'
import { analisarCadastro } from './analise-cadastro/analisar-cadastro.js'
import { analisarFiscalItens } from './analise-fiscal/analisar-fiscal-itens.js'
import { analisarNegociacao } from './analise-negociacao/analisar-negociacao.js'
import { servicoEntradaNotas } from './servico-pipeline-entrada.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'

/**
 * Substitui analisarCadastro por uma versão sem I/O que preserva o que já veio
 * em cada item (não inventa auto-match) — usado nos testes de vincular/desvincular
 * que só querem verificar a orquestração do serviço, não a regra de auto-match
 * (essa é coberta em analise-cadastro/analisar-cadastro.test.ts).
 */
function mockAnalisarCadastroPassthrough() {
  vi.mocked(analisarCadastro).mockImplementation(async ({ itens, fornecedorPessoaId }) => {
    const itensAtualizados = itens.map((item) => ({
      id: item.id,
      produtoId: item.produtoId,
      vinculoModo: item.vinculoModo,
      criticaCadastro: !item.produtoId,
    }))
    const bloqueios = itensAtualizados
      .filter((item) => !item.produtoId)
      .map((item) => `Item ${item.id} sem vínculo de produto.`)
    return {
      resultado: {
        status: bloqueios.length > 0 ? 'bloqueante' : 'ok',
        avisos: [],
        bloqueios,
      },
      fornecedorPessoaId: fornecedorPessoaId ?? 'fornecedor-1',
      itensAtualizados,
    } as never
  })
}

function buildNotaFixture(overrides: Record<string, unknown> = {}) {
  return {
    id: 'nota-1',
    companyId: 'empresa-1',
    chaveNfe: '1'.repeat(44),
    tipoDocumento: 'nfe55',
    nomeEmitente: 'Fornecedor Teste',
    documentoEmitente: '11222333000181',
    valorTotal: 100,
    dataEmissao: null,
    statusEntrada: 'entrada_contagem',
    manifestacaoDestinatario: null as string | null,
    origem: 'xml',
    etapaAtual: 'lancamento',
    nfeCompleta: true,
    criticasLiberadas: true,
    observacaoContato: null,
    pedidoCompraId: null,
    origemLancamento: 'automatica',
    prazoPagamentoXml: null,
    prazoPagamentoTexto: null,
    modFrete: null,
    chaveNfeReferenciada: null,
    xmlConteudo: '<NFe></NFe>',
    finalidadeEntrada: 'revenda',
    fornecedorPessoaId: 'fornecedor-1',
    fornecedorPessoa: null,
    analiseJson: {
      versao: 1,
      atualizadoEm: new Date().toISOString(),
      cadastro: { status: 'ok', avisos: [], bloqueios: [] },
      fiscal: { status: 'ok', avisos: [], bloqueios: [] },
      negociacao: { status: 'ok', avisos: [], bloqueios: [] },
      frete: { status: 'ok', avisos: [], bloqueios: [] },
      autoLancado: true,
      motivoParada: null,
    },
    vinculosComoNfe: [],
    vinculosComoCte: [],
    despesasEntrada: [],
    itens: [
      {
        id: 'item-1',
        nItem: 1,
        descricao: 'Lâmpada Resvola',
        gtin: '7891234567890',
        codigoProduto: 'ABC',
        ncm: null,
        cfop: null,
        cst: null,
        origem: null,
        quantidade: 1,
        valorUnitario: 10,
        valorTotal: 10,
        pesoKg: null,
        custoFreteRateado: null,
        cfopEntradaId: null,
        produtoId: 'produto-errado',
        vinculoModo: 'barras',
        criticaCadastro: false,
        criticaFiscal: false,
        criticaNegociacao: false,
        produto: null,
      },
    ],
    ...overrides,
  }
}

/** Fake repositório em memória: atualizarNota/atualizarItem mutam o mesmo estado devolvido pelas buscas. */
function ligarRepositorioFake(estadoInicial: ReturnType<typeof buildNotaFixture>) {
  let notaEstado = estadoInicial

  vi.mocked(repositorioEntradaNotas.buscarNotaCompleta).mockImplementation(
    async () => JSON.parse(JSON.stringify(notaEstado)) as never
  )
  vi.mocked(repositorioEntradaNotas.buscarNotaPorId).mockImplementation(
    async () => JSON.parse(JSON.stringify(notaEstado)) as never
  )
  vi.mocked(repositorioEntradaNotas.atualizarNota).mockImplementation(async (_id, dados) => {
    notaEstado = { ...notaEstado, ...dados } as typeof notaEstado
    return JSON.parse(JSON.stringify(notaEstado)) as never
  })
  vi.mocked(repositorioEntradaNotas.atualizarItem).mockImplementation(async (id, dados) => {
    notaEstado = {
      ...notaEstado,
      itens: notaEstado.itens.map((item) =>
        item.id === id ? { ...item, ...dados } : item
      ) as typeof notaEstado.itens,
    }
    return notaEstado.itens.find((item) => item.id === id) as never
  })
  vi.mocked(repositorioEntradaNotas.contarItens).mockResolvedValue(1)
  vi.mocked(repositorioEntradaNotas.backfillUnidadeItensDoXml).mockResolvedValue(0 as never)
  vi.mocked(repositorioEntradaNotas.listarPedidosAbertosFornecedor).mockResolvedValue([])
  vi.mocked(repositorioEntradaNotas.mapaCodigoOriginalPorProduto).mockResolvedValue(new Map())
  vi.mocked(repositorioEntradaNotas.buscarFlagsFornecedorEntrada).mockResolvedValue({
    tipoRevenda: true,
    tipoConsumo: true,
  } as never)
  vi.mocked(repositorioEntradaNotas.buscarUltimoPrecoConsolidadoPorProduto).mockResolvedValue(
    new Map()
  )

  return {
    getEstado: () => notaEstado,
  }
}

describe('servicoEntradaNotas.voltarEtapa', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-errado', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
  })

  it('reabre nota já lançada, limpa fiscal/negociação e para em cadastro sem rodar as etapas seguintes', async () => {
    ligarRepositorioFake(buildNotaFixture())

    const resultado = await servicoEntradaNotas.voltarEtapa(
      'empresa-1',
      'nota-1',
      'usuario-1',
      'cadastro'
    )

    const nota = resultado.nota as Record<string, unknown>
    expect(nota.statusEntrada).toBe('em_analise')
    expect(nota.origemLancamento).toBeNull()
    expect(nota.etapaAtual).toBe('cadastro')
    expect(nota.criticasLiberadas).toBe(false)

    const analise = nota.analise as Record<string, { status: string }>
    expect(analise.fiscal.status).toBe('pendente')
    expect(analise.negociacao.status).toBe('pendente')

    expect(analisarFiscalItens).not.toHaveBeenCalled()
    expect(analisarNegociacao).not.toHaveBeenCalled()
  })

  it('permite voltar para frete (1ª etapa) e zera custoFreteRateado', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Item',
            gtin: null,
            codigoProduto: null,
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: 5.5,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
        ],
        analiseJson: {
          versao: 1,
          atualizadoEm: new Date().toISOString(),
          frete: { status: 'ok', avisos: [], bloqueios: [] },
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: { status: 'pendente', avisos: [], bloqueios: [] },
          negociacao: { status: 'pendente', avisos: [], bloqueios: [] },
          autoLancado: false,
          motivoParada: null,
        },
        vinculosComoNfe: [],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const resultado = await servicoEntradaNotas.voltarEtapa(
      'empresa-1',
      'nota-1',
      'usuario-1',
      'frete'
    )

    const nota = resultado.nota as {
      etapaAtual: string
      itens: Array<{ custoFreteRateado: number | null }>
      analise: { motivoParada: string | null; frete: { status: string } }
    }
    expect(nota.etapaAtual).toBe('frete')
    expect(nota.analise.motivoParada).toBe('frete')
    expect(nota.analise.frete.status).toBe('bloqueante')
    expect(nota.itens[0]?.custoFreteRateado).toBeNull()
    expect(analisarCadastro).not.toHaveBeenCalled()
  })

  it('voltar para frete com CT-e + regra deixa frete ok e para; analisar com pararEm cadastro para no cadastro', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Item',
            gtin: null,
            codigoProduto: null,
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: 5.5,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
        ],
        analiseJson: {
          versao: 1,
          atualizadoEm: new Date().toISOString(),
          frete: { status: 'ok', avisos: [], bloqueios: [] },
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: { status: 'pendente', avisos: [], bloqueios: [] },
          negociacao: { status: 'pendente', avisos: [], bloqueios: [] },
          autoLancado: false,
          motivoParada: null,
        },
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 12,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 12,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '1',
                  valor: 12,
                  parcelas: [
                    { numeroDocumento: '1', vencimento: '2026-09-01', valor: 12 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const aposVoltar = await servicoEntradaNotas.voltarEtapa(
      'empresa-1',
      'nota-1',
      'usuario-1',
      'frete'
    )

    const notaParada = aposVoltar.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string }; cadastro: { status: string } }
    }
    expect(notaParada.etapaAtual).toBe('frete')
    expect(notaParada.analise.frete.status).toBe('ok')
    expect(notaParada.analise.motivoParada).toBeNull()
    expect(notaParada.analise.cadastro.status).toBe('pendente')
    expect(analisarCadastro).not.toHaveBeenCalled()

    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)

    const aposAvancar = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1', {
      pararEm: 'cadastro',
    })
    expect(analisarCadastro).toHaveBeenCalled()
    expect(analisarFiscalItens).not.toHaveBeenCalled()
    expect(analisarNegociacao).not.toHaveBeenCalled()
    const notaAvancada = aposAvancar.nota as {
      etapaAtual: string
      analise: { frete: { status: string }; cadastro: { status: string }; motivoParada: string | null }
    }
    expect(notaAvancada.analise.frete.status).toBe('ok')
    expect(notaAvancada.etapaAtual).toBe('cadastro')
    expect(notaAvancada.analise.cadastro.status).toBe('ok')
    expect(notaAvancada.analise.motivoParada).toBeNull()
  })

  it('rejeita voltar etapa em nota cancelada', async () => {
    ligarRepositorioFake(buildNotaFixture({ statusEntrada: 'cancelada' }))

    await expect(
      servicoEntradaNotas.voltarEtapa('empresa-1', 'nota-1', 'usuario-1', 'cadastro')
    ).rejects.toBeInstanceOf(ErroDaAplicacao)
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })

  it('rejeita etapaDestino que não é anterior à etapa atual', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        analiseJson: {
          versao: 1,
          atualizadoEm: new Date().toISOString(),
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: { status: 'pendente', avisos: [], bloqueios: [] },
          negociacao: { status: 'pendente', avisos: [], bloqueios: [] },
          autoLancado: false,
          motivoParada: null,
        },
      })
    )

    await expect(
      servicoEntradaNotas.voltarEtapa('empresa-1', 'nota-1', 'usuario-1', 'fiscal')
    ).rejects.toMatchObject({ message: expect.stringContaining('não é anterior') })
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })

  it('NFe uso_consumo recusa voltar para frete — só cadastro', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        finalidadeEntrada: 'uso_consumo',
        statusEntrada: 'pronta_para_consolidar',
        etapaAtual: 'lancamento',
      })
    )

    await expect(
      servicoEntradaNotas.voltarEtapa('empresa-1', 'nota-1', 'usuario-1', 'frete')
    ).rejects.toMatchObject({
      message: expect.stringContaining('não existe para este tipo de documento'),
    })
    expect(repositorioEntradaNotas.atualizarNota).not.toHaveBeenCalled()
  })
})

describe('servicoEntradaNotas.descancelar', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Item sem vínculo'] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-errado', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
  })

  it('reverte nota cancelada para em_analise e limpa manifestacaoDestinatario', async () => {
    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'cancelada',
        manifestacaoDestinatario: 'desconhecimento_da_operacao',
        etapaAtual: 'lancamento',
        origemLancamento: null,
      })
    )

    const resultado = await servicoEntradaNotas.descancelar('empresa-1', 'nota-1')

    const nota = resultado.nota as Record<string, unknown>
    expect(nota.statusEntrada).toBe('em_analise')
    expect(fake.getEstado().manifestacaoDestinatario).toBeNull()
  })

  it('rejeita descancelar nota que não está cancelada', async () => {
    ligarRepositorioFake(buildNotaFixture({ statusEntrada: 'em_analise' }))

    await expect(
      servicoEntradaNotas.descancelar('empresa-1', 'nota-1')
    ).rejects.toMatchObject({ message: expect.stringContaining('não está cancelada') })
  })
})

describe('servicoEntradaNotas.desvincularItem', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAnalisarCadastroPassthrough()
  })

  it('rejeita desvincular item já vinculado (vínculo travado)', async () => {
    ligarRepositorioFake(buildNotaFixture())

    await expect(
      servicoEntradaNotas.desvincularItem('empresa-1', 'nota-1', 'item-1')
    ).rejects.toMatchObject({
      message: expect.stringContaining('Vínculo travado'),
      statusCode: 409,
    })
    expect(repositorioEntradaNotas.atualizarItem).not.toHaveBeenCalled()
  })

  it('rejeita desvincular item em nota cancelada', async () => {
    ligarRepositorioFake(buildNotaFixture({ statusEntrada: 'cancelada' }))

    await expect(
      servicoEntradaNotas.desvincularItem('empresa-1', 'nota-1', 'item-1')
    ).rejects.toBeInstanceOf(ErroDaAplicacao)
    expect(repositorioEntradaNotas.atualizarItem).not.toHaveBeenCalled()
  })

  it('rejeita desvincular item sem produto', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Sem vínculo',
            gtin: null,
            codigoProduto: null,
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: null,
            vinculoModo: null,
            criticaCadastro: true,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
        ],
      })
    )

    await expect(
      servicoEntradaNotas.desvincularItem('empresa-1', 'nota-1', 'item-1')
    ).rejects.toMatchObject({
      message: expect.stringContaining('sem vínculo'),
      statusCode: 400,
    })
    expect(repositorioEntradaNotas.atualizarItem).not.toHaveBeenCalled()
  })
})

describe('servicoEntradaNotas.vincularItem', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAnalisarCadastroPassthrough()
    vi.mocked(clientePrisma.produto.findFirst).mockResolvedValue({ id: 'produto-2' } as never)
  })

  it('vincular um item só atualiza aquele item e não religa item que estava desvinculado manualmente', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Item desvinculado manualmente',
            gtin: '7891234567890',
            codigoProduto: 'ABC',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: null,
            vinculoModo: 'desvinculado',
            criticaCadastro: true,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
          {
            id: 'item-2',
            nItem: 2,
            descricao: 'Item pendente de conciliação',
            gtin: '9999999999999',
            codigoProduto: 'XYZ',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 20,
            valorTotal: 20,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: null,
            vinculoModo: null,
            criticaCadastro: true,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
        ],
      })
    )

    const resultado = await servicoEntradaNotas.vincularItem('empresa-1', 'nota-1', 'item-2', 'produto-2')

    const itens = (
      resultado.nota as { itens: Array<{ id: string; produtoId: string | null; vinculoModo: string | null }> }
    ).itens
    const item1 = itens.find((i) => i.id === 'item-1')
    const item2 = itens.find((i) => i.id === 'item-2')

    expect(item2?.produtoId).toBe('produto-2')
    expect(item2?.vinculoModo).toBe('manual')
    expect(item1?.produtoId).toBeNull()
    expect(item1?.vinculoModo).toBe('desvinculado')

    const nota = resultado.nota as { etapaAtual: string; analise: { motivoParada: string | null } }
    expect(nota.etapaAtual).toBe('cadastro')
    expect(analisarFiscalItens).not.toHaveBeenCalled()
    expect(analisarNegociacao).not.toHaveBeenCalled()
  })

  it('rejeita trocar vínculo de item já vinculado', async () => {
    ligarRepositorioFake(buildNotaFixture({ statusEntrada: 'em_analise', etapaAtual: 'cadastro', origemLancamento: null }))

    await expect(
      servicoEntradaNotas.vincularItem('empresa-1', 'nota-1', 'item-1', 'produto-2')
    ).rejects.toMatchObject({
      message: expect.stringContaining('Vínculo travado'),
      statusCode: 409,
    })
    expect(repositorioEntradaNotas.atualizarItem).not.toHaveBeenCalled()
  })

  it('rejeita vincular produto inexistente', async () => {
    vi.mocked(clientePrisma.produto.findFirst).mockResolvedValue(null)
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Sem vínculo',
            gtin: null,
            codigoProduto: null,
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: null,
            vinculoModo: null,
            criticaCadastro: true,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: null,
          },
        ],
      })
    )

    await expect(
      servicoEntradaNotas.vincularItem('empresa-1', 'nota-1', 'item-1', 'produto-inexistente')
    ).rejects.toBeInstanceOf(ErroDaAplicacao)
    expect(repositorioEntradaNotas.atualizarItem).not.toHaveBeenCalled()
  })
})

describe('servicoEntradaNotas.analisarNota — frete remetente', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Fornecedor sem vínculo.'] },
      fornecedorPessoaId: null,
      itensAtualizados: [
        { id: 'item-1', produtoId: null, vinculoModo: null, criticaCadastro: true },
      ],
    } as never)
    vi.mocked(repositorioEntradaNotas.buscarFornecedorPorCnpj).mockResolvedValue(null)
  })

  it('com modFrete=0 avança automaticamente ao cadastro (frete consultivo)', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '0',
        analiseJson: null,
        fornecedorPessoaId: null,
        fornecedorPessoa: null,
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: {
        motivoParada: string | null
        frete: { status: string; avisos: string[] }
        cadastro: { status: string }
      }
      itens: Array<{ custoFreteRateado: number | null }>
    }

    expect(analisarCadastro).toHaveBeenCalled()
    expect(nota.analise.frete.status).toBe('ok')
    expect(nota.analise.frete.avisos.some((a) => /consultiv|remetente/i.test(a))).toBe(true)
    expect(nota.etapaAtual).toBe('cadastro')
    expect(nota.analise.motivoParada).toBe('cadastro')
    expect(nota.analise.cadastro.status).toBe('bloqueante')
    expect(nota.itens[0]?.custoFreteRateado).toBeNull()
  })

  it('destinatário sem CT-e continua bloqueante em frete', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string } }
    }

    expect(nota.etapaAtual).toBe('frete')
    expect(nota.analise.motivoParada).toBe('frete')
    expect(nota.analise.frete.status).toBe('bloqueante')
    expect(analisarCadastro).not.toHaveBeenCalled()
  })

  it('destinatário com CT-e sem valor de frete para em frete', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        xmlConteudo: '<NFe><infNFe></infNFe></NFe>',
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 0,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 0,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-1',
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string; bloqueios: string[] } }
    }

    expect(nota.etapaAtual).toBe('frete')
    expect(nota.analise.motivoParada).toBe('frete')
    expect(nota.analise.frete.status).toBe('bloqueante')
    expect(nota.analise.frete.bloqueios.some((b) => /valor do frete/i.test(b))).toBe(true)
    expect(analisarCadastro).not.toHaveBeenCalled()
  })

  it('destinatário com CT-e sem CFOP de entrada para em frete', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 20,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 20,
              xmlConteudo: null,
              cfopEntradaId: null,
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )
    vi.mocked(repositorioEntradaNotas.mapaSugestaoCfopEntradaPorCodigo).mockResolvedValue(
      new Map()
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string; bloqueios: string[] } }
    }

    expect(nota.etapaAtual).toBe('frete')
    expect(nota.analise.motivoParada).toBe('frete')
    expect(nota.analise.frete.status).toBe('bloqueante')
    expect(nota.analise.frete.bloqueios.some((b) => /cfop de entrada/i.test(b))).toBe(true)
    expect(analisarCadastro).not.toHaveBeenCalled()
  })

  it('destinatário com CT-e + valor + CFOP + rateio sem financeiro para em frete', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 20,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 20,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string; bloqueios: string[] } }
    }

    expect(nota.etapaAtual).toBe('frete')
    expect(nota.analise.motivoParada).toBe('frete')
    expect(nota.analise.frete.status).toBe('bloqueante')
    expect(nota.analise.frete.bloqueios.some((b) => /Financeiro \(prévia\)|vencimento/i.test(b))).toBe(
      true
    )
    expect(analisarCadastro).not.toHaveBeenCalled()
  })

  it('destinatário com CT-e ok não rateia frete enquanto Cadastro está bloqueante', async () => {
    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 20,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 20,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 20,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 20 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string } }
      itens: Array<{ custoFreteRateado: number | null }>
    }

    expect(nota.analise.frete.status).toBe('ok')
    expect(analisarCadastro).toHaveBeenCalled()
    expect(nota.etapaAtual).toBe('cadastro')
    expect(nota.analise.motivoParada).toBe('cadastro')
    expect(fake.getEstado().itens[0]?.custoFreteRateado).toBeNull()
    expect(nota.itens[0]?.custoFreteRateado).toBeNull()
  })

  it('destinatário rateia frete só após todos os produtos vinculados (regra valor)', async () => {
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
    vi.mocked(analisarFiscalItens).mockReturnValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Fiscal pendente'] },
      itensCritica: [{ id: 'item-1', criticaFiscal: true }],
    } as never)

    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 20,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 20,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 20,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 20 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Produto',
            gtin: '7891234567890',
            codigoProduto: 'ABC',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: {
              id: 'produto-1',
              nomeVenda: 'Produto',
              pesoKg: 2,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
        ],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1', {
      pararEm: 'cadastro',
    })
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; frete: { status: string }; cadastro: { status: string } }
      itens: Array<{ custoFreteRateado: number | null }>
    }

    expect(nota.analise.frete.status).toBe('ok')
    expect(nota.analise.cadastro.status).toBe('ok')
    expect(nota.etapaAtual).toBe('cadastro')
    expect(fake.getEstado().itens[0]?.custoFreteRateado).toBe(20)
    expect(nota.itens[0]?.custoFreteRateado).toBe(20)
  })

  it('valorFrete=0 no vínculo usa valor do CT-e e rateia (não grava R$ 0,00)', async () => {
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
    vi.mocked(analisarFiscalItens).mockReturnValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Fiscal pendente'] },
      itensCritica: [{ id: 'item-1', criticaFiscal: true }],
    } as never)

    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 0,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 50,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 50,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 50 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'valor', tipoRevenda: true } }],
        },
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Produto',
            gtin: null,
            codigoProduto: 'X',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 1,
            valorUnitario: 10,
            valorTotal: 10,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: {
              id: 'produto-1',
              nomeVenda: 'Produto',
              pesoKg: 2,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
        ],
      })
    )

    await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1', { pararEm: 'cadastro' })
    expect(fake.getEstado().itens[0]?.custoFreteRateado).toBe(50)
  })

  it('regra peso com um item sem peso limpa frete de todos (não mix 0 e valor)', async () => {
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
        { id: 'item-2', produtoId: 'produto-2', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)

    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 100,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 100,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 100,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 100 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'peso', tipoRevenda: true } }],
        },
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Sem peso',
            gtin: null,
            codigoProduto: 'A',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 4,
            valorUnitario: 10,
            valorTotal: 40,
            pesoKg: null,
            custoFreteRateado: 5,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: {
              id: 'produto-1',
              nomeVenda: 'Sem peso',
              pesoKg: null,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
          {
            id: 'item-2',
            nItem: 2,
            descricao: 'Com peso',
            gtin: null,
            codigoProduto: 'B',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 11,
            valorUnitario: 10,
            valorTotal: 110,
            pesoKg: null,
            custoFreteRateado: 95,
            cfopEntradaId: null,
            produtoId: 'produto-2',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: {
              id: 'produto-2',
              nomeVenda: 'Com peso',
              pesoKg: 5,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
        ],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      analise: { cadastro: { status: string; bloqueios: string[] } }
    }
    expect(nota.analise.cadastro.status).toBe('bloqueante')
    expect(nota.analise.cadastro.bloqueios.some((b) => /peso/i.test(b))).toBe(true)
    expect(fake.getEstado().itens.every((i) => i.custoFreteRateado == null)).toBe(true)
  })

  it('regra peso bloqueia Cadastro se produto sem peso e não rateia', async () => {
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)

    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 100,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 100,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 100,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 100 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'peso', tipoRevenda: true } }],
        },
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'Sem peso',
            gtin: null,
            codigoProduto: 'X',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 10,
            valorUnitario: 5,
            valorTotal: 50,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            produto: {
              id: 'produto-1',
              nomeVenda: 'Sem peso',
              pesoKg: null,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
        ],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: {
        motivoParada: string | null
        cadastro: { status: string; bloqueios: string[] }
      }
      itens: Array<{ custoFreteRateado: number | null }>
    }

    expect(nota.etapaAtual).toBe('cadastro')
    expect(nota.analise.motivoParada).toBe('cadastro')
    expect(nota.analise.cadastro.status).toBe('bloqueante')
    expect(nota.analise.cadastro.bloqueios.some((b) => /peso/i.test(b))).toBe(true)
    expect(fake.getEstado().itens[0]?.custoFreteRateado).toBeNull()
  })

  it('regra peso rateia com peso unitário × qtd entrada', async () => {
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
        { id: 'item-2', produtoId: 'produto-2', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
    vi.mocked(analisarFiscalItens).mockReturnValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Fiscal pendente'] },
      itensCritica: [
        { id: 'item-1', criticaFiscal: true },
        { id: 'item-2', criticaFiscal: true },
      ],
    } as never)

    const fake = ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        modFrete: '1',
        analiseJson: null,
        vinculosComoNfe: [
          {
            id: 'vinculo-1',
            valorFrete: 1000,
            cteRecebida: {
              id: 'cte-1',
              valorTotal: 1000,
              xmlConteudo: null,
              cfopEntradaId: 'cfop-entrada-1',
              cfopEntrada: { id: 'cfop-entrada-1', codigo: '1.353', nome: 'Frete', subtipoCfop: '03' },
              chaveNfe: '2'.repeat(44),
              nomeEmitente: 'Transportadora',
              despesasEntrada: [
                {
                  id: 'desp-1',
                  origem: 'cte',
                  vencimento: new Date('2026-09-01T12:00:00'),
                  numeroDocumento: '5406',
                  valor: 1000,
                  parcelas: [
                    { numeroDocumento: '5406', vencimento: '2026-09-01', valor: 1000 },
                  ],
                },
              ],
            },
          },
        ],
        fornecedorPessoa: {
          papeis: [{ dadosFornecedor: { regraRateioFrete: 'peso', tipoRevenda: true } }],
        },
        itens: [
          {
            id: 'item-1',
            nItem: 1,
            descricao: 'A',
            gtin: null,
            codigoProduto: 'A',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 100,
            valorUnitario: 1,
            valorTotal: 100,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: 'produto-1',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            // peso unit 1.2 × qtd 100 = 120 kg
            produto: {
              id: 'produto-1',
              nomeVenda: 'A',
              pesoKg: 1.2,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
          {
            id: 'item-2',
            nItem: 2,
            descricao: 'B',
            gtin: null,
            codigoProduto: 'B',
            ncm: null,
            cfop: null,
            cst: null,
            origem: null,
            quantidade: 200,
            valorUnitario: 1,
            valorTotal: 200,
            pesoKg: null,
            custoFreteRateado: null,
            cfopEntradaId: null,
            produtoId: 'produto-2',
            vinculoModo: 'barras',
            criticaCadastro: false,
            criticaFiscal: false,
            criticaNegociacao: false,
            // peso unit 3 × qtd 200 = 600 kg
            produto: {
              id: 'produto-2',
              nomeVenda: 'B',
              pesoKg: 3,
              fornecedores: [{ fornecedorPessoaId: 'fornecedor-1', multiplicadorEntrada: 1 }],
            },
          },
        ],
      })
    )

    await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1', { pararEm: 'cadastro' })
    const estado = fake.getEstado()
    expect(estado.itens.find((i) => i.id === 'item-1')?.custoFreteRateado).toBe(166.67)
    expect(estado.itens.find((i) => i.id === 'item-2')?.custoFreteRateado).toBe(833.33)
  })
})

describe('gate fiscal — CFOP de entrada obrigatório', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(analisarCadastro).mockResolvedValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      fornecedorPessoaId: 'fornecedor-1',
      itensAtualizados: [
        { id: 'item-1', produtoId: 'produto-1', vinculoModo: 'barras', criticaCadastro: false },
      ],
    } as never)
    vi.mocked(analisarFiscalItens).mockReturnValue({
      resultado: { status: 'ok', avisos: [], bloqueios: [] },
      itensCritica: [{ id: 'item-1', criticaFiscal: false }],
    } as never)
    vi.mocked(analisarNegociacao).mockReturnValue({
      resultado: { status: 'bloqueante', avisos: [], bloqueios: ['Sem pedido'] },
      classificacao: 'sem_pedido',
      itensCritica: [{ id: 'item-1', criticaNegociacao: true }],
    } as never)
    vi.mocked(repositorioEntradaNotas.mapaSugestaoCfopEntradaPorCodigo).mockResolvedValue(
      new Map()
    )
  })

  function itemFiscal(overrides: Record<string, unknown> = {}) {
    return {
      id: 'item-1',
      nItem: 1,
      descricao: 'Produto',
      gtin: null,
      codigoProduto: 'X',
      ncm: '39174090',
      cfop: '6102',
      cst: '00',
      origem: '0',
      quantidade: 1,
      valorUnitario: 10,
      valorTotal: 10,
      pesoKg: null,
      custoFreteRateado: null,
      cfopEntradaId: null,
      produtoId: 'produto-1',
      vinculoModo: 'barras',
      criticaCadastro: false,
      criticaFiscal: false,
      criticaNegociacao: false,
      produto: { ncm: '39174090', codigoOrigem: '0' },
      ...overrides,
    }
  }

  it('para em fiscal quando item sem cfopEntradaId (sem sugestão)', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        criticasLiberadas: false,
        modFrete: '0',
        analiseJson: null,
        itens: [itemFiscal()],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: {
        motivoParada: string | null
        fiscal: { status: string; bloqueios: string[] }
      }
    }

    expect(analisarFiscalItens).toHaveBeenCalled()
    expect(nota.etapaAtual).toBe('fiscal')
    expect(nota.analise.motivoParada).toBe('fiscal')
    expect(nota.analise.fiscal.status).toBe('bloqueante')
    expect(nota.analise.fiscal.bloqueios.some((b) => /CFOP de entrada/i.test(b))).toBe(true)
    expect(analisarNegociacao).not.toHaveBeenCalled()
  })

  it('com cfopEntradaId preenchido avança além do fiscal', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        criticasLiberadas: false,
        modFrete: '0',
        analiseJson: null,
        itens: [itemFiscal({ cfopEntradaId: 'cfop-entrada-1' })],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: {
        motivoParada: string | null
        fiscal: { status: string; bloqueios: string[] }
      }
    }

    expect(nota.analise.fiscal.status).toBe('ok')
    expect(nota.analise.fiscal.bloqueios.some((b) => /CFOP de entrada/i.test(b))).toBe(false)
    expect(nota.etapaAtual).toBe('negociacao')
    expect(nota.analise.motivoParada).toBe('negociacao')
    expect(analisarNegociacao).toHaveBeenCalled()
  })

  it('criticasLiberadas não libera bloqueio de CFOP de entrada', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'cadastro',
        origemLancamento: null,
        criticasLiberadas: true,
        modFrete: '0',
        analiseJson: null,
        itens: [itemFiscal()],
      })
    )

    const resultado = await servicoEntradaNotas.analisarNota('empresa-1', 'nota-1')
    const nota = resultado.nota as {
      etapaAtual: string
      analise: { motivoParada: string | null; fiscal: { status: string } }
    }

    expect(nota.etapaAtual).toBe('fiscal')
    expect(nota.analise.motivoParada).toBe('fiscal')
    expect(nota.analise.fiscal.status).toBe('bloqueante')
    expect(analisarNegociacao).not.toHaveBeenCalled()
  })

  it('liberarCriticas recusa quando fiscal exige CFOP de entrada', async () => {
    ligarRepositorioFake(
      buildNotaFixture({
        statusEntrada: 'em_analise',
        etapaAtual: 'fiscal',
        origemLancamento: null,
        criticasLiberadas: false,
        modFrete: '0',
        itens: [itemFiscal()],
        analiseJson: {
          versao: 1,
          atualizadoEm: new Date().toISOString(),
          frete: { status: 'ok', avisos: [], bloqueios: [] },
          cadastro: { status: 'ok', avisos: [], bloqueios: [] },
          fiscal: {
            status: 'bloqueante',
            avisos: [],
            bloqueios: [
              'Informe o CFOP de entrada do(s) item(ns) (sugestão automática indisponível). Use Trocar na aba Fiscal.',
            ],
          },
          negociacao: { status: 'pendente', avisos: [], bloqueios: [] },
          autoLancado: false,
          motivoParada: 'fiscal',
        },
      })
    )
    vi.mocked(servicoDeAutenticacao.verificarSenhaDoUsuario).mockResolvedValue(true)

    await expect(
      servicoEntradaNotas.liberarCriticas('empresa-1', 'nota-1', 'usuario-1', 'senha')
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/CFOP de entrada/i),
    })
    expect(servicoDeAutenticacao.verificarSenhaDoUsuario).not.toHaveBeenCalled()
  })
})

describe('servicoEntradaNotas.gravarCodigoOriginal', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('recusa gravar sem fornecedor vinculado na nota', async () => {
    vi.mocked(repositorioEntradaNotas.buscarNotaCompleta).mockResolvedValue({
      ...buildNotaFixture(),
      fornecedorPessoaId: null,
      itens: [
        {
          id: 'item-1',
          produtoId: 'produto-1',
          codigoProduto: 'ABC',
        },
      ],
    } as never)

    await expect(
      servicoEntradaNotas.gravarCodigoOriginal('empresa-1', 'nota-1', 'item-1')
    ).rejects.toMatchObject({
      statusCode: 400,
      message: expect.stringMatching(/fornecedor da nota ainda não está vinculado/i),
    })

    expect(repositorioEntradaNotas.gravarCodigoOriginalVinculo).not.toHaveBeenCalled()
  })

  it('grava código original quando fornecedor e produto estão vinculados', async () => {
    vi.mocked(repositorioEntradaNotas.buscarNotaCompleta).mockResolvedValue({
      ...buildNotaFixture(),
      fornecedorPessoaId: 'fornecedor-1',
      itens: [
        {
          id: 'item-1',
          produtoId: 'produto-1',
          codigoProduto: 'ABC',
        },
      ],
    } as never)

    const resultado = await servicoEntradaNotas.gravarCodigoOriginal(
      'empresa-1',
      'nota-1',
      'item-1'
    )

    expect(resultado).toMatchObject({ sucesso: true })
    expect(repositorioEntradaNotas.gravarCodigoOriginalVinculo).toHaveBeenCalledWith(
      'produto-1',
      'fornecedor-1',
      'ABC'
    )
  })
})
