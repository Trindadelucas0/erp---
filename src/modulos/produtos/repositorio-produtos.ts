/**
 * Acesso ao banco de dados para produtos.
 */
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import type { Prisma } from '@prisma/client'
import type { DadosParaCriarProduto, DadosParaEditarProduto } from './esquema-produtos.js'
import { urlPublicaFoto } from './armazenamento-foto-produto.js'
import { normalizarSkuProduto, tokenExigeBuscaSemPonto } from './normalizar-sku.js'
import { proximoSkuNumerico } from './sku-sequencial.js'
import {
  calcularSkipProdutos,
  normalizarLimiteProdutos,
  normalizarOrdenacaoProdutos,
  normalizarPaginaProdutos,
  parseIdsProdutos,
  type CampoOrdenacaoProdutos,
  type DirecaoOrdenacaoProdutos,
} from './paginacao-produtos.js'
import {
  montarFiltroBuscaTextual,
  tokensBusca,
} from '../../compartilhado/utilitarios/filtro-busca-textual.js'
import {
  andWhereProduto,
  escaparCuringasLike,
  filtroMarcaProduto,
  orProdutoPorToken,
} from './filtro-busca-produto.js'

export type FiltrosListagemProdutos = {
  busca?: string
  marca?: string
  incluirInativos?: boolean
  resumo?: boolean
  pagina?: number
  limite?: number
  ids?: string | string[]
  ordenarPor?: string
  direcao?: string
}

export type ResultadoListagemProdutos = {
  produtos: unknown[]
  total: number
  pagina: number
  limite: number
}

const includeCompleto = {
  fotos: { orderBy: { ordem: 'asc' as const } },
  fornecedores: {
    orderBy: { ordem: 'asc' as const },
    include: { fornecedor: { select: { id: true, nome: true } } },
  },
  embalagensMaster: { orderBy: { ordem: 'asc' as const } },
  enderecosEstoque: { orderBy: { ordem: 'asc' as const } },
  similares: {
    include: {
      similarProduto: { select: { id: true, nomeVenda: true, sku: true } },
    },
  },
} as const

type ProdutoDb = Prisma.ProdutoGetPayload<{ include: typeof includeCompleto }>

export type ProdutoView = ReturnType<typeof mapearProduto>

function mapearFotos(produto: ProdutoDb, companyId: string) {
  const principal = produto.fotos.find((f) => f.tipo === 'principal')
  const miniatura = produto.fotos.find((f) => f.tipo === 'miniatura')
  return {
    urlFotoPrincipal: principal
      ? urlPublicaFoto(companyId, produto.id, principal.arquivo)
      : null,
    urlFotoMiniatura: miniatura
      ? urlPublicaFoto(companyId, produto.id, miniatura.arquivo)
      : null,
  }
}

function mapearProduto(produto: ProdutoDb, companyId: string) {
  const fotos = mapearFotos(produto, companyId)
  return {
    id: produto.id,
    sku: produto.sku,
    ativo: produto.ativo,
    nomeVenda: produto.nomeVenda,
    marca: produto.marca,
    unidade: produto.unidade,
    caracteristicas: produto.caracteristicas,
    tipoEntrega: produto.tipoEntrega,
    diasParaEntrega: produto.diasParaEntrega,
    dataValidadePreco: produto.dataValidadePreco,
    entregaNoAto: produto.entregaNoAto,
    entregaARetirar: produto.entregaARetirar,
    entregar: produto.entregar,
    entregaPorEncomenda: produto.entregaPorEncomenda,
    flagDevolucao: produto.flagDevolucao,
    controlaEstoque: produto.controlaEstoque,
    flagComissao: produto.flagComissao,
    permiteEstoqueNegativo: produto.permiteEstoqueNegativo,
    bloqueadoCompra: produto.bloqueadoCompra,
    bloqueadoVenda: produto.bloqueadoVenda,
    desativarAoZerarEstoque: produto.desativarAoZerarEstoque,
    codigoBarras: produto.codigoBarras,
    pesoKg: produto.pesoKg ? Number(produto.pesoKg) : null,
    alturaCm: produto.alturaCm ? Number(produto.alturaCm) : null,
    larguraCm: produto.larguraCm ? Number(produto.larguraCm) : null,
    comprimentoCm: produto.comprimentoCm ? Number(produto.comprimentoCm) : null,
    capacidadeEmpilhamento: produto.capacidadeEmpilhamento,
    normaPalete: produto.normaPalete,
    multiploVenda: Number(produto.multiploVenda),
    permiteVendaFracionada: produto.permiteVendaFracionada,
    unidadeEntregaMultiploVenda: produto.unidadeEntregaMultiploVenda,
    nomeCompra: produto.nomeCompra,
    precoCusto: produto.precoCusto ? Number(produto.precoCusto) : null,
    estoqueMinimo: produto.estoqueMinimo == null ? null : Number(produto.estoqueMinimo),
    estoqueMaximo: produto.estoqueMaximo == null ? null : Number(produto.estoqueMaximo),
    prazoReposicaoDias: produto.prazoReposicaoDias,
    precoVenda: produto.precoVenda != null ? Number(produto.precoVenda) : null,
    agruparSimilaresRuptura: produto.agruparSimilaresRuptura,
    fornecedores: produto.fornecedores.map((f) => ({
      id: f.id,
      fornecedorPessoaId: f.fornecedorPessoaId,
      fornecedorNome: f.fornecedor.nome,
      codigoFornecedor: f.codigoFornecedor,
      multiploEntrada: f.multiploEntrada ? Number(f.multiploEntrada) : null,
      multiplicadorEntrada: f.multiplicadorEntrada ? Number(f.multiplicadorEntrada) : null,
      unidadeEntrada: f.unidadeEntrada,
      ordem: f.ordem,
    })),
    ncm: produto.ncm,
    codigoOrigem: produto.codigoOrigem,
    embalagensMaster: produto.embalagensMaster.map((e) => ({
      id: e.id,
      quantidade: Number(e.quantidade),
      codigoBarras: e.codigoBarras,
      alturaCm: e.alturaCm ? Number(e.alturaCm) : null,
      larguraCm: e.larguraCm ? Number(e.larguraCm) : null,
      comprimentoCm: e.comprimentoCm ? Number(e.comprimentoCm) : null,
      ordem: e.ordem,
    })),
    enderecosEstoque: produto.enderecosEstoque.map((e) => ({
      id: e.id,
      apelido: e.apelido,
      endereco: e.endereco,
      ordem: e.ordem,
    })),
    similares: produto.similares.map((s) => ({
      id: s.similarProduto.id,
      nomeVenda: s.similarProduto.nomeVenda,
      sku: s.similarProduto.sku,
    })),
    similaresIds: produto.similares.map((s) => s.similarProdutoId),
    ...fotos,
    createdAt: produto.createdAt,
    updatedAt: produto.updatedAt,
  }
}

function dadosEscalares(dados: DadosParaCriarProduto | DadosParaEditarProduto) {
  return {
    sku: normalizarSkuProduto(dados.sku) ?? null,
    ativo: dados.ativo ?? true,
    nomeVenda: dados.nomeVenda,
    marca: dados.marca,
    unidade: dados.unidade,
    caracteristicas: dados.caracteristicas || null,
    tipoEntrega: dados.tipoEntrega || null,
    diasParaEntrega:
      dados.tipoEntrega === 'sob_encomenda' ? (dados.diasParaEntrega ?? null) : null,
    dataValidadePreco:
      dados.tipoEntrega === 'sob_encomenda' ? (dados.dataValidadePreco ?? null) : null,
    entregaNoAto: dados.entregaNoAto ?? false,
    entregaARetirar: dados.entregaARetirar ?? false,
    entregar: dados.entregar ?? false,
    entregaPorEncomenda: dados.entregaPorEncomenda ?? false,
    flagDevolucao: dados.flagDevolucao ?? false,
    controlaEstoque: dados.controlaEstoque ?? true,
    flagComissao: dados.flagComissao ?? false,
    permiteEstoqueNegativo: dados.permiteEstoqueNegativo ?? false,
    bloqueadoCompra: dados.bloqueadoCompra ?? false,
    bloqueadoVenda: dados.bloqueadoVenda ?? false,
    desativarAoZerarEstoque: dados.desativarAoZerarEstoque ?? false,
    codigoBarras: dados.codigoBarras || null,
    pesoKg: dados.pesoKg ?? null,
    alturaCm: dados.alturaCm ?? null,
    larguraCm: dados.larguraCm ?? null,
    comprimentoCm: dados.comprimentoCm ?? null,
    capacidadeEmpilhamento: dados.capacidadeEmpilhamento ?? null,
    normaPalete: dados.normaPalete || null,
    multiploVenda: dados.multiploVenda,
    permiteVendaFracionada: dados.permiteVendaFracionada ?? false,
    unidadeEntregaMultiploVenda: dados.unidadeEntregaMultiploVenda || null,
    nomeCompra: dados.nomeCompra || null,
    precoCusto: dados.precoCusto ?? null,
    estoqueMinimo: dados.estoqueMinimo ?? null,
    estoqueMaximo: dados.estoqueMaximo ?? null,
    prazoReposicaoDias: dados.prazoReposicaoDias ?? null,
    precoVenda: dados.precoVenda ?? null,
    agruparSimilaresRuptura: dados.agruparSimilaresRuptura ?? false,
    ncm: dados.ncm || null,
    codigoOrigem: dados.codigoOrigem || null,
  }
}

async function sincronizarRelacoes(
  tx: Prisma.TransactionClient,
  produtoId: string,
  dados: DadosParaCriarProduto | DadosParaEditarProduto
) {
  await tx.produtoEmbalagemMaster.deleteMany({ where: { produtoId } })
  await tx.produtoEnderecoEstoque.deleteMany({ where: { produtoId } })
  await tx.produtoSimilar.deleteMany({ where: { produtoId } })
  await tx.produtoFornecedor.deleteMany({ where: { produtoId } })

  if (dados.embalagensMaster?.length) {
    await tx.produtoEmbalagemMaster.createMany({
      data: dados.embalagensMaster.map((e, ordem) => ({
        produtoId,
        quantidade: e.quantidade,
        codigoBarras: e.codigoBarras || null,
        alturaCm: e.alturaCm ?? null,
        larguraCm: e.larguraCm ?? null,
        comprimentoCm: e.comprimentoCm ?? null,
        ordem: e.ordem ?? ordem,
      })),
    })
  }

  if (dados.enderecosEstoque?.length) {
    await tx.produtoEnderecoEstoque.createMany({
      data: dados.enderecosEstoque.map((e, ordem) => ({
        produtoId,
        apelido: e.apelido || null,
        endereco: e.endereco,
        ordem: e.ordem ?? ordem,
      })),
    })
  }

  if (dados.fornecedores?.length) {
    await tx.produtoFornecedor.createMany({
      data: dados.fornecedores.map((f, ordem) => ({
        produtoId,
        fornecedorPessoaId: f.fornecedorPessoaId,
        codigoFornecedor: f.codigoFornecedor || null,
        multiploEntrada: f.multiploEntrada ?? null,
        multiplicadorEntrada: f.multiplicadorEntrada ?? null,
        unidadeEntrada: f.unidadeEntrada || null,
        ordem: f.ordem ?? ordem,
      })),
    })
  }

  const similaresIds = [...new Set(dados.similaresIds ?? [])].filter((id) => id !== produtoId)
  if (similaresIds.length) {
    await tx.produtoSimilar.createMany({
      data: similaresIds.map((similarProdutoId) => ({ produtoId, similarProdutoId })),
    })
  }
}

/** Include leve para listagem / combobox / pedido (evita similares e endereços). */
const includeLista = {
  fotos: { orderBy: { ordem: 'asc' as const } },
  fornecedores: {
    orderBy: { ordem: 'asc' as const },
    include: { fornecedor: { select: { id: true, nome: true } } },
  },
  embalagensMaster: {
    orderBy: { ordem: 'asc' as const },
    select: {
      id: true,
      quantidade: true,
      codigoBarras: true,
      alturaCm: true,
      larguraCm: true,
      comprimentoCm: true,
      ordem: true,
    },
  },
} as const

type ProdutoListaDb = Prisma.ProdutoGetPayload<{ include: typeof includeLista }>

function mapearProdutoLista(produto: ProdutoListaDb, companyId: string) {
  const principal = produto.fotos.find((f) => f.tipo === 'principal')
  const miniatura = produto.fotos.find((f) => f.tipo === 'miniatura')
  return {
    id: produto.id,
    sku: produto.sku,
    ativo: produto.ativo,
    nomeVenda: produto.nomeVenda,
    marca: produto.marca,
    unidade: produto.unidade,
    codigoBarras: produto.codigoBarras,
    codigoOrigem: produto.codigoOrigem,
    precoCusto: produto.precoCusto ? Number(produto.precoCusto) : null,
    precoVenda: produto.precoVenda != null ? Number(produto.precoVenda) : null,
    bloqueadoCompra: produto.bloqueadoCompra,
    urlFotoPrincipal: principal
      ? urlPublicaFoto(companyId, produto.id, principal.arquivo)
      : null,
    urlFotoMiniatura: miniatura
      ? urlPublicaFoto(companyId, produto.id, miniatura.arquivo)
      : null,
    fornecedores: produto.fornecedores.map((f) => ({
      id: f.id,
      fornecedorPessoaId: f.fornecedorPessoaId,
      fornecedorNome: f.fornecedor.nome,
      codigoFornecedor: f.codigoFornecedor,
      multiploEntrada: f.multiploEntrada ? Number(f.multiploEntrada) : null,
      multiplicadorEntrada: f.multiplicadorEntrada
        ? Number(f.multiplicadorEntrada)
        : null,
      unidadeEntrada: f.unidadeEntrada,
      ordem: f.ordem,
    })),
    embalagensMaster: produto.embalagensMaster.map((e) => ({
      id: e.id,
      quantidade: Number(e.quantidade),
      codigoBarras: e.codigoBarras,
      alturaCm: e.alturaCm ? Number(e.alturaCm) : null,
      larguraCm: e.larguraCm ? Number(e.larguraCm) : null,
      comprimentoCm: e.comprimentoCm ? Number(e.comprimentoCm) : null,
      ordem: e.ordem,
    })),
  }
}

export async function idsProdutoCamposSemPonto(
  companyId: string,
  token: string
): Promise<string[]> {
  const semPonto = escaparCuringasLike(token.replace(/\./g, ''))
  if (!semPonto || !tokenExigeBuscaSemPonto(token)) return []
  const like = `%${semPonto}%`
  const linhas = await clientePrisma.$queryRaw<{ id: string }[]>`
    SELECT id FROM "Produto"
    WHERE "companyId" = ${companyId}
      AND (
        replace(coalesce("sku", ''), '.', '') ILIKE ${like}
        OR replace("nomeVenda", '.', '') ILIKE ${like}
      )
  `
  return linhas.map((linha) => linha.id)
}

async function montarWhereListagem(
  companyId: string,
  filtros: FiltrosListagemProdutos
): Promise<Prisma.ProdutoWhereInput> {
  const ids = parseIdsProdutos(filtros.ids)
  const tokens = tokensBusca(filtros.busca)
  const idsPorToken = await Promise.all(
    tokens.map((token) => idsProdutoCamposSemPonto(companyId, token))
  )
  let indiceToken = 0
  const filtroBusca = montarFiltroBuscaTextual(filtros.busca, (token) =>
    orProdutoPorToken(token, idsPorToken[indiceToken++] ?? [])
  )
  const filtroMarca = filtroMarcaProduto(filtros.marca)

  return {
    companyId,
    ...(ids.length ? { id: { in: ids } } : {}),
    ...(filtros.incluirInativos ? {} : { ativo: true }),
    ...andWhereProduto(filtroBusca, filtroMarca),
  }
}

function montarOrderBy(
  ordenarPor: CampoOrdenacaoProdutos,
  direcao: DirecaoOrdenacaoProdutos
): Prisma.ProdutoOrderByWithRelationInput {
  return { [ordenarPor]: direcao }
}

const selectResumo = {
  id: true,
  sku: true,
  ativo: true,
  nomeVenda: true,
  marca: true,
  unidade: true,
  caracteristicas: true,
  nomeCompra: true,
  fotos: {
    where: { tipo: 'miniatura' as const },
    take: 1,
    select: { arquivo: true },
  },
} as const

type ProdutoResumoDb = {
  id: string
  sku: string | null
  ativo: boolean
  nomeVenda: string
  marca: string
  unidade: string
  caracteristicas: string | null
  nomeCompra: string | null
  fotos: { arquivo: string }[]
}

function mapearProdutoResumo(produto: ProdutoResumoDb, companyId: string) {
  return {
    id: produto.id,
    sku: produto.sku,
    ativo: produto.ativo,
    nomeVenda: produto.nomeVenda,
    marca: produto.marca,
    unidade: produto.unidade,
    caracteristicas: produto.caracteristicas,
    nomeCompra: produto.nomeCompra,
    urlFotoMiniatura: produto.fotos[0]
      ? urlPublicaFoto(companyId, produto.id, produto.fotos[0].arquivo)
      : null,
  }
}

async function listarPorEmpresa(
  companyId: string,
  filtros: FiltrosListagemProdutos = {}
): Promise<ResultadoListagemProdutos> {
  const where = await montarWhereListagem(companyId, filtros)
  const ids = parseIdsProdutos(filtros.ids)
  const { ordenarPor, direcao } = normalizarOrdenacaoProdutos(
    filtros.ordenarPor,
    filtros.direcao
  )
  const orderBy = montarOrderBy(ordenarPor, direcao)

  // Hidratação por ids: retorna só esses produtos (até 200), sem paginar o catálogo.
  if (ids.length) {
    const [produtosDb, total] = await Promise.all([
      filtros.resumo
        ? clientePrisma.produto.findMany({
            where,
            select: selectResumo,
            orderBy,
          })
        : clientePrisma.produto.findMany({
            where,
            include: includeLista,
            orderBy,
          }),
      clientePrisma.produto.count({ where }),
    ])

    const produtos = filtros.resumo
      ? (produtosDb as ProdutoResumoDb[]).map((p) => mapearProdutoResumo(p, companyId))
      : (produtosDb as ProdutoListaDb[]).map((p) => mapearProdutoLista(p, companyId))

    return {
      produtos,
      total,
      pagina: 1,
      limite: total,
    }
  }

  const pagina = normalizarPaginaProdutos(filtros.pagina)
  const limite = normalizarLimiteProdutos(filtros.limite)
  const skip = calcularSkipProdutos(pagina, limite)

  const [produtosDb, total] = await Promise.all([
    filtros.resumo
      ? clientePrisma.produto.findMany({
          where,
          select: selectResumo,
          orderBy,
          take: limite,
          skip,
        })
      : clientePrisma.produto.findMany({
          where,
          include: includeLista,
          orderBy,
          take: limite,
          skip,
        }),
    clientePrisma.produto.count({ where }),
  ])

  const produtos = filtros.resumo
    ? (produtosDb as ProdutoResumoDb[]).map((p) => mapearProdutoResumo(p, companyId))
    : (produtosDb as ProdutoListaDb[]).map((p) => mapearProdutoLista(p, companyId))

  return { produtos, total, pagina, limite }
}

async function buscarPorId(id: string) {
  return clientePrisma.produto.findUnique({
    where: { id },
    include: includeCompleto,
  })
}

async function buscarPorSkuNaEmpresa(sku: string, companyId: string) {
  const skuNormalizado = normalizarSkuProduto(sku)
  if (!skuNormalizado) return null
  return clientePrisma.produto.findFirst({ where: { sku: skuNormalizado, companyId } })
}

export type ConflitoCodigoBarras = {
  codigoBarras: string
  produtoId: string
  nomeVenda: string
  origem: 'unidade' | 'master'
}

async function buscarConflitosCodigoBarras(
  codigos: string[],
  companyId: string,
  produtoIdExcluir?: string
): Promise<ConflitoCodigoBarras[]> {
  if (!codigos.length) return []

  const conflitos: ConflitoCodigoBarras[] = []

  const produtos = await clientePrisma.produto.findMany({
    where: {
      companyId,
      codigoBarras: { in: codigos },
      ...(produtoIdExcluir ? { id: { not: produtoIdExcluir } } : {}),
    },
    select: { id: true, nomeVenda: true, codigoBarras: true },
  })

  for (const produto of produtos) {
    if (!produto.codigoBarras) continue
    conflitos.push({
      codigoBarras: produto.codigoBarras,
      produtoId: produto.id,
      nomeVenda: produto.nomeVenda,
      origem: 'unidade',
    })
  }

  const embalagens = await clientePrisma.produtoEmbalagemMaster.findMany({
    where: {
      codigoBarras: { in: codigos },
      produto: {
        companyId,
        ...(produtoIdExcluir ? { id: { not: produtoIdExcluir } } : {}),
      },
    },
    select: {
      codigoBarras: true,
      produto: { select: { id: true, nomeVenda: true } },
    },
  })

  for (const embalagem of embalagens) {
    if (!embalagem.codigoBarras) continue
    conflitos.push({
      codigoBarras: embalagem.codigoBarras,
      produtoId: embalagem.produto.id,
      nomeVenda: embalagem.produto.nomeVenda,
      origem: 'master',
    })
  }

  return conflitos
}

async function criar(dados: DadosParaCriarProduto, companyId: string) {
  return clientePrisma.$transaction(async (tx) => {
    const sku = normalizarSkuProduto(dados.sku) || (await proximoSkuNumerico(companyId, tx))
    const produto = await tx.produto.create({
      data: { ...dadosEscalares({ ...dados, sku }), companyId },
      include: includeCompleto,
    })
    await sincronizarRelacoes(tx, produto.id, dados)
    const completo = await tx.produto.findUniqueOrThrow({
      where: { id: produto.id },
      include: includeCompleto,
    })
    return mapearProduto(completo, companyId)
  })
}

async function atualizar(id: string, dados: DadosParaEditarProduto, companyId: string) {
  return clientePrisma.$transaction(async (tx) => {
    const escalares = { ...dadosEscalares(dados) } as Record<string, unknown>
    if (dados.precoCusto === undefined) {
      delete escalares.precoCusto
    }
    if (dados.estoqueMinimo === undefined) delete escalares.estoqueMinimo
    if (dados.estoqueMaximo === undefined) delete escalares.estoqueMaximo
    if (dados.prazoReposicaoDias === undefined) delete escalares.prazoReposicaoDias
    if (dados.precoVenda === undefined) {
      delete escalares.precoVenda
    }
    await tx.produto.update({ where: { id }, data: escalares })
    await sincronizarRelacoes(tx, id, dados)
    const completo = await tx.produto.findUniqueOrThrow({
      where: { id },
      include: includeCompleto,
    })
    return mapearProduto(completo, companyId)
  })
}

async function substituirEnderecosEstoque(
  id: string,
  companyId: string,
  linhas: { endereco: string; apelido?: string | null; ordem?: number }[]
) {
  return clientePrisma.$transaction(async (tx) => {
    const existente = await tx.produto.findFirst({
      where: { id, companyId },
      select: { id: true },
    })
    if (!existente) return null
    await tx.produtoEnderecoEstoque.deleteMany({ where: { produtoId: id } })
    if (linhas.length) {
      await tx.produtoEnderecoEstoque.createMany({
        data: linhas.map((e, ordem) => ({
          produtoId: id,
          apelido: e.apelido || null,
          endereco: e.endereco.trim(),
          ordem: e.ordem ?? ordem,
        })),
      })
    }
    const completo = await tx.produto.findUniqueOrThrow({
      where: { id },
      include: includeCompleto,
    })
    return mapearProduto(completo, companyId)
  })
}

async function alterarStatus(id: string, ativo: boolean) {
  return clientePrisma.produto.update({
    where: { id },
    data: { ativo },
    include: includeCompleto,
  })
}

async function sincronizarFotos(
  produtoId: string,
  arquivos: {
    principal: string
    miniatura: string
    tamanhoPrincipal: number
    tamanhoMiniatura: number
    larguraPrincipal?: number
    alturaPrincipal?: number
    larguraMiniatura?: number
    alturaMiniatura?: number
  }
) {
  await clientePrisma.$transaction([
    clientePrisma.produtoFoto.deleteMany({ where: { produtoId } }),
    clientePrisma.produtoFoto.create({
      data: {
        produtoId,
        tipo: 'principal',
        arquivo: arquivos.principal,
        tamanhoBytes: arquivos.tamanhoPrincipal,
        larguraPx: arquivos.larguraPrincipal ?? null,
        alturaPx: arquivos.alturaPrincipal ?? null,
      },
    }),
    clientePrisma.produtoFoto.create({
      data: {
        produtoId,
        tipo: 'miniatura',
        arquivo: arquivos.miniatura,
        tamanhoBytes: arquivos.tamanhoMiniatura,
        larguraPx: arquivos.larguraMiniatura ?? null,
        alturaPx: arquivos.alturaMiniatura ?? null,
      },
    }),
  ])
}

async function removerFotosDoBanco(produtoId: string) {
  await clientePrisma.produtoFoto.deleteMany({ where: { produtoId } })
}

export const repositorioDeProdutos = {
  listarPorEmpresa,
  buscarPorId,
  buscarPorSkuNaEmpresa,
  buscarConflitosCodigoBarras,
  criar,
  atualizar,
  substituirEnderecosEstoque,
  alterarStatus,
  sincronizarFotos,
  removerFotosDoBanco,
  mapearProduto,
  normalizarLimiteProdutos,
}

