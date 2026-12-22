/**
 * Precificação na API local (regras em lib/precificacao.ts):
 *
 *   GET  /precificacao            → { linhas, notas, fornecedores, margemMinima, … } (só leitura)
 *   POST /precificacao/gravar     { itens: [{ produtoId, precoVenda }] } → grava o preço de venda
 *                                   dos produtos e guarda o histórico (quem, quando, de/para).
 *
 * O custo vem da nota de entrada mais recente do produto (qualquer nota não cancelada com o item
 * ligado ao produto, mesmo antes da contagem). Sem nota, vale o custo do cadastro.
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import { formatarNcm, somenteDigitos, type ParametrosFiscaisNcm } from '@/lib/ncm'
import { INICIO_REFORMA, cobraCbsIbsPorFora, normalizarParametrizacao, regraNaData, type ParametrizacaoCustos } from '@/lib/parametrizacao-custos'
import {
  custoDeAquisicao,
  dataDaPrecificacao,
  encargosDoProduto,
  margemDoPreco,
  type DadosPrecificacao,
  type LinhaPrecificacao,
  type NotaDaPrecificacao,
} from '@/lib/precificacao'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { destinoDaNota } from '@/lib/servidor/destino-nota'
import { parametrosPorNcm } from '@/lib/servidor/ncms'
import { configFiscal } from '@/lib/servidor/notas-fiscais'
import { esperado, type ItemRecebimento } from '@/lib/servidor/recebimento-compras'

export class ErroPrecificacao extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const MAXIMO_POR_GRAVACAO = 2000
const PRECO_MAXIMO = 9_999_999.99
const r2 = (v: number) => Math.round(v * 100) / 100
const r4 = (v: number) => Math.round(v * 10000) / 10000
const positivo = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null)

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

const dataCurta = (iso: unknown) => diaBrasilia(iso).split('-').reverse().join('/')

function situacaoDoNcm(p: ParametrosFiscaisNcm | null): string {
  if (!p) return 'NCM sem parametrização: tributado no padrão'
  const icms =
    p.cstIcms === '60'
      ? 'ICMS já pago por ST'
      : p.cstIcms === '40'
        ? 'ICMS isento'
        : p.cstIcms === '41'
          ? 'ICMS não tributado'
          : p.cstIcms === '20'
            ? `ICMS com redução de base de ${p.reducaoBaseIcms}%`
            : 'ICMS tributado'
  const pis =
    p.regimePisCofins === 'monofasico'
      ? 'PIS/COFINS monofásico'
      : p.regimePisCofins === 'aliquota_zero'
        ? 'PIS/COFINS alíquota zero'
        : p.regimePisCofins === 'isento'
          ? 'PIS/COFINS isento'
          : 'PIS/COFINS tributado'
  return `${icms} · ${pis}`
}

type UltimaNota = { rec: Registro; item: ItemRecebimento }

/** Para cada produto, o item da nota mais recente (não cancelada) em que ele aparece. */
function ultimasNotas(banco: Banco): { porProduto: Map<string, UltimaNota>; notas: NotaDaPrecificacao[] } {
  const quando = (r: Registro) => String(r.entradaEm ?? r.createdAt ?? '')
  const recebimentos = colecao(banco, 'recebimentosCompra')
    // Compra para uso da empresa não é custo de mercadoria.
    .filter((r) => r.status !== 'cancelado' && destinoDaNota(r).destino === 'revenda')
    .sort((a, b) => quando(b).localeCompare(quando(a)))
  const porProduto = new Map<string, UltimaNota>()
  const notas: NotaDaPrecificacao[] = []
  for (const rec of recebimentos) {
    const itens = ((rec.itens as ItemRecebimento[] | undefined) ?? []).filter((i) => i.produtoId && !i.conversaoPendente)
    if (!itens.length) continue
    for (const item of itens) if (!porProduto.has(item.produtoId as string)) porProduto.set(item.produtoId as string, { rec, item })
    if (notas.length < 60) {
      notas.push({
        id: rec.id,
        numero: String(rec.numero ?? ''),
        numeroNota: String(rec.numeroNota ?? ''),
        fornecedorNome: String(rec.fornecedorNome ?? ''),
        data: dataCurta(quando(rec)),
        produtoIds: [...new Set(itens.map((i) => i.produtoId as string))],
      })
    }
  }
  return { porProduto, notas }
}

function linhaDoProduto(
  produto: Registro,
  ultima: UltimaNota | undefined,
  p: ParametrizacaoCustos,
  ncms: Record<string, ParametrosFiscaisNcm>,
  aliquotaIcmsInterna: number,
  hoje: string
): LinhaPrecificacao {
  const codigoNcm = somenteDigitos(produto.ncm)
  const ncm = ncms[codigoNcm] ?? null
  const encargos = encargosDoProduto(p, ncm, aliquotaIcmsInterna, hoje)
  const fornecedorIds = new Set<string>()
  for (const f of (produto.fornecedores as Record<string, unknown>[] | undefined) ?? []) if (f.fornecedorPessoaId) fornecedorIds.add(String(f.fornecedorPessoaId))

  let origemCusto: LinhaPrecificacao['origemCusto'] = 'sem-custo'
  let origemTexto = 'Sem nota de entrada e sem custo no cadastro do produto.'
  let detalhe: LinhaPrecificacao['detalhe'] = null
  let custo = 0
  const unidades = ultima ? esperado(ultima.item) : 0
  if (ultima && unidades > 0) {
    const { rec, item } = ultima
    if (rec.fornecedorId) fornecedorIds.add(String(rec.fornecedorId))
    const nota = `NF ${rec.numeroNota} · ${rec.fornecedorNome} · ${dataCurta(rec.entradaEm ?? rec.createdAt)}`
    const d = item.detalheCusto
    if (d) {
      detalhe = custoDeAquisicao(
        {
          precoTabela: (Number(item.valorTotal) || 0) / unidades,
          desconto: d.desconto / unidades,
          ipi: d.ipi / unidades,
          frete: d.frete / unidades,
          outras: d.outras / unidades,
          st: d.st / unidades,
          icms: d.icms / unidades,
          freteForaDaNota: Number(item.freteCtePorUnidade) || 0,
          // Só a CBS, e só de nota já na regra nova: a de 2026 é alíquota de teste e é calculada.
          cbsIbs: diaBrasilia(rec.entradaEm ?? rec.createdAt) >= INICIO_REFORMA ? (Number(d.cbs) || 0) / unidades : 0,
        },
        p,
        ncm,
        hoje,
        aliquotaIcmsInterna
      )
      custo = detalhe.custo
      origemCusto = 'nota'
      origemTexto = nota
    } else {
      custo = r4((Number(item.custoTotal) || Number(item.valorTotal) || 0) / unidades + (Number(item.freteCtePorUnidade) || 0))
      origemCusto = 'nota-sem-detalhe'
      origemTexto = `${nota} (nota importada antes desta tela: só o custo total, sem abrir tributos e créditos)`
    }
  }
  if (!(custo > 0)) {
    const doCadastro = positivo(produto.ultimoCustoCompra) ?? positivo(produto.precoCusto)
    detalhe = null
    if (doCadastro) {
      custo = r4(doCadastro)
      origemCusto = 'cadastro'
      origemTexto = 'Custo do cadastro do produto (não há nota de entrada com este produto).'
    } else {
      custo = 0
      origemCusto = 'sem-custo'
      origemTexto = 'Sem nota de entrada e sem custo no cadastro do produto.'
    }
  }

  const precoAtual = positivo(produto.precoVenda)
  const custoNoUltimoPreco = positivo(produto.custoNaPrecificacao)
  return {
    produtoId: produto.id,
    sku: String(produto.sku ?? ''),
    nome: String(produto.nomeVenda ?? produto.nomeCompra ?? ''),
    marca: String(produto.marca ?? ''),
    ncm: codigoNcm ? formatarNcm(codigoNcm) : '',
    ncmSituacao: situacaoDoNcm(ncm),
    fornecedorIds: [...fornecedorIds],
    origemCusto,
    origemTexto,
    recebimentoId: ultima?.rec.id ?? null,
    detalhe,
    custo,
    custoMedio: positivo(produto.precoCusto),
    encargos,
    precoAtual,
    margemAtual: precoAtual && custo > 0 ? margemDoPreco(custo, encargos, precoAtual) : null,
    custoNoUltimoPreco,
    custoMudou: custoNoUltimoPreco != null && custo > 0 && Math.abs(custo - custoNoUltimoPreco) > 0.005,
  }
}

function contexto(banco: Banco) {
  return {
    // Só a CBS entra no lugar de PIS/COFINS: o IBS ainda não é usado na formação de preço.
    p: { ...normalizarParametrizacao(banco.parametrizacaoCustos), aliquotaIbs: 0 },
    ncms: parametrosPorNcm(banco),
    aliquota: Number(configFiscal(banco).aliquotaIcmsInterna) || 0,
    // CBS/IBS no lugar de PIS/COFINS desde já (decisão da empresa), mesmo antes de 01/01/2027.
    hoje: dataDaPrecificacao(hojeLocal()),
  }
}

export function dadosDaPrecificacao(banco: Banco, podeGravar: boolean): DadosPrecificacao {
  const { p, ncms, aliquota, hoje } = contexto(banco)
  const { porProduto, notas } = ultimasNotas(banco)
  const linhas = colecao(banco, 'produtos')
    .filter((x) => x.ativo !== false)
    .map((x) => linhaDoProduto(x, porProduto.get(x.id), p, ncms, aliquota, hoje))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  const usados = new Set(linhas.flatMap((l) => l.fornecedorIds))
  const fornecedores = colecao(banco, 'fornecedores')
    .filter((f) => usados.has(f.id))
    .map((f) => ({ id: f.id, nome: String(f.nomeFantasia || f.nome || f.razaoSocial || '') }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
  return {
    linhas,
    notas,
    fornecedores,
    margemMinima: p.margemMinima,
    regra: regraNaData(hoje),
    parametrizacaoCadastrada: !!banco.parametrizacaoCustos,
    faltaAliquotaCbs: cobraCbsIbsPorFora(p.regimeTributario) && !(Number(p.aliquotaCbs) > 0),
    podeGravar,
  }
}

/** Grava os preços de venda. Tudo ou nada: um item inválido recusa a gravação inteira. */
export function gravarPrecos(banco: Banco, corpo: Record<string, unknown>, usuario: Registro, abaixoDaMargem = true) {
  const pedidos = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
  if (!pedidos.length) throw new ErroPrecificacao('Nenhum preço para gravar.')
  if (pedidos.length > MAXIMO_POR_GRAVACAO) throw new ErroPrecificacao(`Grave no máximo ${MAXIMO_POR_GRAVACAO} produtos de cada vez.`)
  const { p, ncms, aliquota, hoje } = contexto(banco)
  const { porProduto } = ultimasNotas(banco)
  const produtos = colecao(banco, 'produtos')
  const prontos: { produto: Registro; preco: number; linha: LinhaPrecificacao }[] = []
  const vistos = new Set<string>()
  for (const pedido of pedidos) {
    const id = String(pedido.produtoId ?? '')
    const produto = produtos.find((x) => x.id === id)
    if (!produto) throw new ErroPrecificacao('Um dos produtos não existe mais. Atualize a tela e tente de novo.', 404)
    const nome = String(produto.nomeVenda ?? produto.sku ?? '')
    if (vistos.has(id)) throw new ErroPrecificacao(`O produto ${nome} veio duas vezes na gravação.`)
    vistos.add(id)
    const preco = typeof pedido.precoVenda === 'number' ? r2(pedido.precoVenda) : NaN
    if (!Number.isFinite(preco) || preco <= 0) throw new ErroPrecificacao(`Preço de venda inválido em ${nome}: informe um valor maior que zero.`)
    if (preco > PRECO_MAXIMO) throw new ErroPrecificacao(`Preço de venda alto demais em ${nome}.`)
    const linha = linhaDoProduto(produto, porProduto.get(id), p, ncms, aliquota, hoje)
    const minima = Number(p.margemMinima)
    const margem = linha.custo > 0 ? margemDoPreco(linha.custo, linha.encargos, preco) : null
    if (!abaixoDaMargem && p.margemMinima != null && Number.isFinite(minima) && margem != null && margem < minima - 1e-9) {
      throw new ErroPrecificacao(
        `${nome}: a margem fica em ${margem.toFixed(2).replace('.', ',')}%, abaixo da mínima (${minima.toFixed(2).replace('.', ',')}%). Seu cargo não grava preço abaixo da margem mínima.`,
        403
      )
    }
    prontos.push({ produto, preco, linha })
  }
  const historico = colecao(banco, 'historicoPrecos')
  const agora = new Date().toISOString()
  let gravados = 0
  for (const { produto, preco, linha } of prontos) {
    const anterior = positivo(produto.precoVenda)
    // Mesmo preço: só anota o custo usado, para o aviso de "custo mudou" deixar de aparecer.
    if (linha.custo > 0) produto.custoNaPrecificacao = linha.custo
    if (anterior != null && Math.abs(anterior - preco) < 0.005) continue
    produto.precoVenda = preco
    produto.precoVendaAtualizadoEm = agora
    produto.updatedAt = agora
    historico.push({
      id: novoId(),
      produtoId: produto.id,
      sku: linha.sku,
      nome: linha.nome,
      precoAnterior: anterior,
      precoNovo: preco,
      custo: linha.custo,
      encargosPercentual: linha.encargos.total,
      margemPercentual: linha.custo > 0 ? margemDoPreco(linha.custo, linha.encargos, preco) : null,
      origemCusto: linha.origemTexto,
      usuarioId: usuario.id,
      usuarioNome: String(usuario.nome ?? ''),
      em: agora,
    })
    gravados++
  }
  return { gravados, semMudanca: prontos.length - gravados }
}

export function tratarPrecificacao(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  podeGravar: boolean,
  abaixoDaMargem = true
): Resposta {
  if (metodo === 'GET' && segmentos.length === 1) return { corpo: dadosDaPrecificacao(banco, podeGravar) }
  if (metodo === 'GET' && segmentos[1] === 'historico' && segmentos.length === 3) {
    const lista = colecao(banco, 'historicoPrecos')
      .filter((h) => h.produtoId === segmentos[2])
      .sort((a, b) => String(b.em).localeCompare(String(a.em)))
      .slice(0, 10)
    return { corpo: { historico: lista } }
  }
  if (metodo === 'POST' && segmentos[1] === 'gravar' && segmentos.length === 2) return { corpo: { ok: true, ...gravarPrecos(banco, corpo, usuario, abaixoDaMargem) } }
  throw new ErroPrecificacao('Rota da precificação não encontrada.', 404)
}
