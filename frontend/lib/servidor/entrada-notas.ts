/**
 * Entrada de Notas, Contagens de entrada e Auditoria de entradas na API local.
 *
 * As três telas falam com o mesmo motor de compras (lib/servidor/recebimento-compras):
 * ler o XML, ligar itens a produtos, conferência às cegas, entrada no estoque, baixa do pedido
 * de compra, contas a pagar, custo médio e ordens de guarda. Aqui fica só a tradução entre o
 * que as telas pedem e o motor.
 *
 * Caminho da nota:
 *   em_analise ─(resolver o que falta: lib/servidor/preparo-nota.ts)→ registrar a chegada → entrada_contagem
 *   uso e consumo, equipamento e mercadoria já recebida antes → entrada_consolidada, só com as contas a pagar
 *   entrada_contagem: o sistema convoca quem conta (convocação ativa, como na separação de pedidos)
 *   contagem igual à nota → entrada_consolidada na hora (estoque, contas, custo, guarda)
 *   entrada_contagem_divergente → voltar para contagem, resolver com o fornecedor por contato
 *     (entra já e deixa pendência) ou nota de devolução (entra depois da foto assinada pelo motorista).
 *
 * Fica de fora nesta versão (as telas avisam por escrito): PDF (DANFE),
 * CT-e/frete, conferência fiscal, envio da manifestação à SEFAZ, notas de serviço e precificação.
 */
import { senhaConfere } from '@/lib/servidor/acessos'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import {
  AVISO_CANCELADA_NA_SEFAZ,
  ErroRecebimentoCompra,
  aceitarContagem,
  anexarComprovante,
  cancelar,
  confirmarPagamento,
  concluirConferencia,
  achadosDaNegociacao,
  definirDestino,
  definirParcelas,
  definirVencimentos,
  desistirDevolucao,
  divergencias,
  exigirVencimentos,
  faltaVencimento,
  desligarItem,
  entradaSemEstoque,
  esperado,
  exigirPagamentoConferido,
  gravarContagem,
  importarNota,
  lerTransporte,
  liberar,
  ligarFornecedor,
  ligarItem,
  ligarPedido,
  declaradaSemPagamento,
  notaSemPagamento,
  pagamentoParaConferir,
  avisoDasParcelas,
  parcelasDaNota,
  parcelasEditaveis,
  pedidosAbertosDoFornecedor,
  recontar,
  resolverPendencia,
  travasDaLiberacao,
  type ItemRecebimento,
} from '@/lib/servidor/recebimento-compras'
import { cteDaNota, exigirMotivoSemCte, faltaCte, freteNaNota } from '@/lib/servidor/frete-cte'
import { destinoDaNota, ehDestino } from '@/lib/servidor/destino-nota'
import { pagamentoPeloCfop } from '@/lib/servidor/pagamento-cfop'
import { cadastrarFornecedoresDasNotas, confirmarDestinos, criarProdutoDoItem, filaDaNota, guardasAbertas, painelDeNotas, pendenciasDaNota } from '@/lib/servidor/preparo-nota'
import { compararCodigoPlano, planoEhDespesa, planoEhSubgrupo, type PlanoCatalogo } from '@/lib/plano-financeiro'
import { numeroRecebido } from '@/lib/numero-brasileiro'
import { galpoes, nomeDoGalpao } from '@/lib/servidor/caminho-wms'

export type RespostaEntrada = {
  corpo?: unknown
  status?: number
  /** Resposta em texto puro (o XML da nota). */
  texto?: string
  /** Arquivo (foto da devolução assinada). */
  binario?: { base64: string; mimeType: string; nomeArquivo: string }
}

const agora = () => new Date().toISOString()
const arred = (v: number) => Math.round(v * 1000) / 1000
const notas = (banco: Banco) => colecao(banco, 'recebimentosCompra')
const sessoes = (banco: Banco) => colecao(banco, 'contagensEntrada')
const itensDe = (r: Registro) => (r.itens as ItemRecebimento[] | undefined) ?? []
const SESSAO_ABERTA = ['aberta', 'em_andamento']

const falha = (mensagem: string, status = 400) => new ErroRecebimentoCompra(mensagem, status)

/** O que as telas ainda não fazem nesta versão: a recusa vai escrita na tela. */
const INDISPONIVEL: Record<string, string> = {
  descancelar: 'Desfazer cancelamento não está disponível nesta versão.',
  'marcar-problema': 'Marcar a nota com problema não está disponível nesta versão.',
  'resolver-problema': 'Marcar a nota com problema não está disponível nesta versão.',
  tratativas: 'O registro de tratativas não está disponível nesta versão.',
  'vincular-cte': 'CT-e (frete) não está disponível nesta versão.',
  'vinculos-cte': 'CT-e (frete) não está disponível nesta versão.',
  'financeiro-frete': 'CT-e (frete) não está disponível nesta versão.',
  'definir-cfop-entrada': 'A conferência fiscal (CFOP de entrada) não está disponível nesta versão.',
  'definir-cfop-entrada-cte': 'A conferência fiscal (CFOP de entrada) não está disponível nesta versão.',
  'definir-cfop-entrada-nota': 'A conferência fiscal (CFOP de entrada) não está disponível nesta versão.',
  'importar-fiscal-produto': 'A conferência fiscal não está disponível nesta versão.',
  'finalidade-entrada': 'Escolha em “Para que é esta nota?”: revenda, uso e consumo ou equipamento da empresa.',
  'financeiro-documental': 'As contas a pagar saem das duplicatas da nota (ou da condição do pedido de compra) na entrada. O vencimento que faltar é informado no quadro “Vencimento das parcelas”; para mudar depois da entrada, edite o título em Contas a Pagar.',
  'definir-prazo': 'As contas a pagar saem das duplicatas da nota (ou da condição do pedido de compra) na entrada. O vencimento que faltar é informado no quadro “Vencimento das parcelas”; para mudar depois da entrada, edite o título em Contas a Pagar.',
  'liberar-criticas': 'Não há crítica para liberar com senha: a nota só anda com fornecedor cadastrado e itens ligados a produtos.',
  'cancelar-liberacao': 'Não há liberação de críticas nesta versão.',
  'contato-fornecedor': 'A observação de contato não está disponível nesta versão. A diferença de contagem é resolvida na aba Agora.',
  'aceitar-auditoria-chegada': 'A conferência de preço e nome na chegada não está disponível nesta versão.',
  'desbloquear-estoque': 'Não há estoque bloqueado: a diferença de contagem é resolvida com o fornecedor por contato ou com nota de devolução.',
  precificacao: 'A precificação pela nota de entrada não está disponível nesta versão. Ajuste o preço no cadastro do produto.',
}

// ─── Situação ────────────────────────────────────────────────────────────────

export function statusEntrada(r: Registro): string {
  switch (String(r.status)) {
    case 'vinculo':
      return r.aguardandoChegada ? 'aguardando_chegada' : 'em_analise'
    case 'conferencia':
      return r.contagemOk ? 'entrada_contagem_ok' : 'entrada_contagem'
    case 'divergente':
    case 'devolucao':
      return 'entrada_contagem_divergente'
    case 'concluido':
      return 'entrada_consolidada'
    default:
      return 'cancelada'
  }
}

const PAINEL_DO_STATUS: Record<string, string> = {
  em_analise: 'analise',
  aguardando_chegada: 'aguardando_chegada',
  entrada_contagem: 'contagem',
  entrada_contagem_ok: 'contagem',
  entrada_contagem_divergente: 'contagem',
  entrada_consolidada: 'consolidada',
  cancelada: 'cancelada',
}

const sessaoAbertaDaNota = (banco: Banco, notaId: string) =>
  sessoes(banco).find((s) => SESSAO_ABERTA.includes(String(s.status)) && ((s.notaIds as string[]) ?? []).includes(notaId))

const etapaAtual = (r: Registro) => (r.status === 'vinculo' && travasDaLiberacao(r).length ? 'cadastro' : 'lancamento')

function paraLista(banco: Banco, r: Registro) {
  return {
    id: r.id,
    chaveNfe: String(r.chaveAcesso ?? ''),
    tipoDocumento: 'nfe55',
    nomeEmitente: (r.fornecedorNome as string) ?? null,
    documentoEmitente: (r.fornecedorCnpj as string) ?? null,
    tipoNfe: null,
    valorTotal: Number(r.valorTotal) || 0,
    dataEmissao: (r.emitidaEm as string) ?? null,
    situacao: r.canceladaNaSefazEm ? 'cancelada' : 'autorizada',
    statusEntrada: statusEntrada(r),
    origem: r.origem === 'focus' ? 'focus' : 'xml',
    etapaAtual: etapaAtual(r),
    nfeCompleta: true,
    temDanfe: false,
    danfeStatus: 'indisponivel',
    finalidadeEntrada: destinoDaNota(r).destino === 'revenda' ? 'revenda' : 'uso_consumo',
    contagemBaixada: false,
    contagemEmAndamento: !!sessaoAbertaDaNota(banco, r.id),
    contagemResponsavelNome: (r.contagemResponsavelNome as string) ?? null,
    requisicaoContagemId: null,
    requisicaoContagemNumero: null,
    divergenciaDesfecho: null,
    auditadaEm: (r.auditadaEm as string) ?? null,
    auditadaPorNome: (r.auditadaPorNome as string) ?? null,
  }
}

function listar(banco: Banco, params: URLSearchParams) {
  const painel = params.get('painel') ?? ''
  const de = params.get('dataDe') ?? ''
  const ate = params.get('dataAte') ?? ''
  const busca = (params.get('busca') ?? '').trim().toLowerCase()
  const lista = notas(banco)
    .filter((r) => !painel || PAINEL_DO_STATUS[statusEntrada(r)] === painel)
    .filter((r) => {
      const dia = String(r.emitidaEm ?? '').slice(0, 10)
      if (!dia) return true
      return (!de || dia >= de) && (!ate || dia <= ate)
    })
    .filter((r) => {
      if (!busca) return true
      const texto = `${r.fornecedorNome ?? ''} ${r.fornecedorCnpj ?? ''} ${r.chaveAcesso ?? ''} ${r.numeroNota ?? ''}`.toLowerCase()
      return texto.includes(busca) || (/\d/.test(busca) && texto.replace(/\D/g, '').includes(busca.replace(/\D/g, '') || '\u0000'))
    })
    .sort((a, b) => String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')))
  return { notas: lista.map((r) => paraLista(banco, r)), ctesForaDoFiltroData: 0 }
}

// ─── Detalhe ─────────────────────────────────────────────────────────────────

const produtoPorId = (banco: Banco, id: string | null) => (id ? colecao(banco, 'produtos').find((p) => p.id === id) : undefined)

function resultadoContagem(banco: Banco, r: Registro) {
  if (!['divergente', 'devolucao', 'concluido'].includes(String(r.status)) && !r.contagemOk) return null
  // Concluída sem passar pela contagem: não há resultado, e zero contado pareceria diferença.
  if (r.semEstoque || r.recorrenciaFinanceiraId) return null
  const porProduto = new Map<string, { esperada: number; contada: number; item: ItemRecebimento }>()
  for (const item of itensDe(r)) {
    const chave = item.produtoId ?? item.id
    const atual = porProduto.get(chave) ?? { esperada: 0, contada: 0, item }
    atual.esperada = arred(atual.esperada + esperado(item))
    atual.contada = arred(atual.contada + (Number(item.qtdContada) || 0))
    porProduto.set(chave, atual)
  }
  const itens = [...porProduto.entries()].map(([chave, v]) => {
    const produto = produtoPorId(banco, v.item.produtoId)
    const diferenca = arred(v.contada - v.esperada)
    return {
      id: chave,
      produtoId: v.item.produtoId ?? '',
      sku: (produto?.sku as string) ?? null,
      nomeExibicao: String(produto?.nomeVenda ?? v.item.descricao),
      unidade: (produto?.unidade as string) ?? null,
      qtdEsperada: v.esperada,
      qtdContada: v.contada,
      diferenca,
      statusItem: Math.abs(diferenca) > 1e-9 ? 'divergente' : 'ok',
    }
  })
  const divergente = itens.filter((i) => i.statusItem === 'divergente').length
  const sessao = sessoes(banco).find((s) => s.id === r.ultimaContagemId)
  return {
    sessaoId: String(r.ultimaContagemId ?? ''),
    status: divergente ? 'divergente' : 'ok',
    iniciadoEm: (sessao?.iniciadoEm as string) ?? null,
    finalizadoEm: (sessao?.finalizadoEm as string) ?? null,
    baixadaEm: (r.entradaEm as string) ?? null,
    observacao: (sessao?.observacao as string) ?? null,
    multiNota: ((sessao?.notaIds as string[]) ?? []).length > 1,
    qtdNotasSessao: ((sessao?.notaIds as string[]) ?? []).length || 1,
    totais: { itens: itens.length, ok: itens.length - divergente, divergente },
    itens,
  }
}

function analise(banco: Banco, r: Registro) {
  const travas = r.status === 'vinculo' ? travasDaLiberacao(r, banco) : []
  // Preço e itens da nota contra o pedido de compra: aviso, não trava a entrada.
  const achados = achadosDaNegociacao(banco, r)
  const dePreco = achados.filter((a) => a.categoria === 'preco')
  const semPagamento = notaSemPagamento(r) && !r.recorrenciaFinanceiraId ? [pagamentoPeloCfop(r).tipo === 'bonificacao' ? 'O CFOP da nota é de bonificação: a entrada não cria conta a pagar.' : 'O fornecedor marcou a nota como "sem pagamento": a entrada não cria conta a pagar. Se houver cobrança, lance em Contas a pagar.'] : []
  const encerrada = r.status === 'concluido' || r.status === 'cancelado'
  const canceladaNaSefaz = r.canceladaNaSefazEm && r.status !== 'vinculo'
    ? [r.status === 'concluido' ? 'O fornecedor cancelou esta nota na SEFAZ depois da entrada. Confira o estoque e as contas a pagar geradas por ela.' : AVISO_CANCELADA_NA_SEFAZ]
    : []
  const deParcelas = [encerrada ? '' : faltaVencimento(banco, r), avisoDasParcelas(r)].filter(Boolean)
  return {
    cadastro: { status: travas.length ? 'bloqueante' : canceladaNaSefaz.length ? 'aviso' : 'ok', avisos: canceladaNaSefaz, bloqueios: travas, bloqueiosNaoLiberaveis: travas },
    fiscal: { status: 'ok', avisos: ['A conferência fiscal (CFOP e impostos) não está disponível nesta versão.'], bloqueios: [] },
    negociacao: {
      status: achados.length || semPagamento.length || deParcelas.length ? 'aviso' : 'ok',
      avisos: [...semPagamento, ...deParcelas, ...(r.pedidoCompraId
        ? [
            ...(dePreco.length ? [`${dePreco.length} item(ns) com preço diferente do pedido de compra. Confira antes de lançar: a diferença vai para o contas a pagar.`] : []),
            ...achados.map((a) => a.mensagem),
          ]
        : ['Nota sem pedido de compra ligado. Se a compra teve pedido, escolha-o para dar a baixa na entrada.'])],
      bloqueios: [],
      detalhes: r.pedidoCompraId ? { pedidoCompraId: r.pedidoCompraId, numero: Number(r.pedidoCompraNumero) || undefined, achados } : {},
    },
    frete: { status: 'ok', avisos: ['CT-e (frete) não está disponível nesta versão.'], bloqueios: [] },
    autoLancado: false,
    motivoParada: travas.length ? 'cadastro' : null,
  }
}

/** Para a janela de ligação: o palpite pelo SKU e a conversão usada da última vez com este fornecedor. */
function ajudaParaLigar(banco: Banco, r: Registro, i: ItemRecebimento) {
  const sugerido = i.produtoId ? undefined : produtoPorId(banco, i.sugestaoProdutoId ?? null)
  const lembrado = colecao(banco, 'vinculosFornecedor').find((v) => v.fornecedorCnpj === r.fornecedorCnpj && v.codigoFornecedor === i.codigoFornecedor)
  return {
    sugestaoProduto: sugerido
      ? { id: sugerido.id, nomeVenda: String(sugerido.nomeVenda ?? ''), sku: (sugerido.sku as string) ?? null, marca: (sugerido.marca as string) ?? null, unidade: (sugerido.unidade as string) ?? null, fornecedores: sugerido.fornecedores ?? [] }
      : null,
    conversaoLembrada: lembrado && Number(lembrado.fator) > 0 ? { produtoId: String(lembrado.produtoId), fator: Number(lembrado.fator) } : null,
  }
}

function paraDetalhe(banco: Banco, r: Registro) {
  const status = statusEntrada(r)
  const destino = destinoDaNota(r)
  const fornecedor = colecao(banco, 'fornecedores').find((f) => f.id === r.fornecedorId)
  const mostrarContagem = ['divergente', 'devolucao', 'concluido'].includes(String(r.status)) || !!r.contagemOk
  const duplicatas = (r.duplicatas as { vencimento: string }[] | undefined) ?? []
  const devolucao = r.devolucao as (Record<string, unknown> & { comprovante?: Record<string, unknown> | null }) | null | undefined
  const comprovante = devolucao?.comprovante ?? null
  const anexo = comprovante ? { id: 'devolucao-assinada', nomeArquivo: String(comprovante.nomeArquivo ?? 'devolucao-assinada'), tipoAnexo: 'devolucao_assinada' } : null
  const concluida = r.status === 'concluido'
  const recorrencia = r.recorrenciaFinanceiraId ? colecao(banco, 'recorrenciasFinanceiras').find((x) => x.id === r.recorrenciaFinanceiraId) : undefined
  const entrados = itensDe(r).filter((i) => (Number(i.qtdContada) || 0) > 0 && i.produtoId)
  return {
    id: r.id,
    numero: r.numero,
    chaveNfe: String(r.chaveAcesso ?? ''),
    tipoDocumento: 'nfe55',
    nomeEmitente: (r.fornecedorNome as string) ?? null,
    documentoEmitente: (r.fornecedorCnpj as string) ?? null,
    valorTotal: Number(r.valorTotal) || 0,
    dataEmissao: (r.emitidaEm as string) ?? null,
    statusEntrada: status,
    manifestacaoDestinatario: (r.manifestacaoDestinatario as string) ?? null,
    origem: r.origem === 'focus' ? 'focus' : 'xml',
    etapaAtual: etapaAtual(r),
    criticasLiberadas: false,
    observacaoContato: null,
    pedidoCompraId: (r.pedidoCompraId as string) ?? null,
    origemLancamento: status === 'em_analise' ? null : r.entradaAutomatica ? 'automatica' : 'humana',
    // Despesa recorrente casada com a nota: entrada automática, sem contagem e sem estoque.
    recorrenciaFinanceiraId: (r.recorrenciaFinanceiraId as string) ?? null,
    recorrenciaFinanceira: recorrencia ? { valor: Number(recorrencia.valor) || 0, diaVencimento: Number(recorrencia.diaVencimento) || 1, descricao: String(recorrencia.descricao ?? '') } : null,
    finalidadeEntrada: destino.destino === 'revenda' ? 'revenda' : 'uso_consumo',
    // Preparo da nota (tela Entrada de Notas).
    numeroNota: String(r.numeroNota ?? ''),
    serie: String(r.serie ?? ''),
    fila: filaDaNota(banco, r),
    pendencias: pendenciasDaNota(banco, r),
    destino: destino.destino,
    destinoConfirmado: destino.confirmado,
    destinoMotivo: destino.motivo,
    canceladaNaSefaz: !!r.canceladaNaSefazEm,
    faltaCte: faltaCte(banco, r),
    frete: freteNaNota(banco, r),
    pagamentoParaConferir: r.status === 'vinculo' && pagamentoParaConferir(r),
    semPagamento: notaSemPagamento(r),
    declaradaSemPagamento: declaradaSemPagamento(r),
    avisoParcelas: avisoDasParcelas(r),
    pagamentoPeloCfop: pagamentoPeloCfop(r),
    parcelasEditaveis: parcelasEditaveis(banco, r),
    semEstoque: (r.semEstoque as string) ?? null,
    guardasAbertas: guardasAbertas(banco, r),
    pedidoCompraNumero: r.pedidoCompraNumero != null ? String(r.pedidoCompraNumero) : null,
    ...lerTransporte(r.xml),
    motivoCancelamento: r.status === 'cancelado' ? String(r.motivoCancelamento ?? '') : '',
    planosDespesa:
      r.status === 'vinculo' && destino.destino !== 'revenda'
        ? colecao(banco, 'planosFinanceiros')
            .filter((p) => p.ativo !== false && planoEhDespesa(p as unknown as PlanoCatalogo) && planoEhSubgrupo(p as unknown as PlanoCatalogo))
            .map((p) => ({ id: p.id, codigo: String(p.codigo ?? ''), nome: String(p.nome ?? '') }))
            .sort((a, b) => compararCodigoPlano(a.codigo, b.codigo))
        : [],
    prazoPagamentoXml: duplicatas.length ? `${duplicatas.length} parcela(s): ${duplicatas.map((d) => d.vencimento.split('-').reverse().join('/') || 'sem vencimento').join(', ')}` : null,
    prazoPagamentoTexto: null,
    divergenciaDesfecho: null,
    anexoDivergencia: anexo,
    anexos: anexo ? [{ ...anexo, createdAt: String(comprovante?.em ?? '') }] : [],
    auditoriaChegada: null,
    contagemBaixada: concluida,
    resultadoContagem: resultadoContagem(banco, r),
    contagemResponsavelNome: (r.contagemResponsavelNome as string) ?? null,
    requisicaoContagemId: null,
    requisicaoContagemNumero: null,
    tratativas: [],
    exigeCte: false,
    fornecedor: fornecedor
      ? {
          id: fornecedor.id,
          nome: String(fornecedor.razaoSocial ?? fornecedor.nome ?? r.fornecedorNome ?? ''),
          cnpj: (fornecedor.cnpj as string) ?? (fornecedor.cpf as string) ?? null,
          nomeFantasia: (fornecedor.nomeFantasia as string) ?? null,
          tipoRevenda: true,
          exigirItensEntrada: true,
          permitirVinculoManual: true,
          modoDocumental: false,
        }
      : null,
    analise: analise(banco, r),
    ctesVinculados: [],
    nfesVinculadas: [],
    despesasFrete: [],
    itens: itensDe(r).map((i) => {
      const produto = produtoPorId(banco, i.produtoId)
      const custoEntrada = esperado(i) > 0 ? Math.round(((Number(i.custoTotal) || Number(i.valorTotal) || 0) / esperado(i)) * 10000) / 10000 : null
      return {
        id: i.id,
        nItem: i.numeroItem,
        descricao: i.descricao,
        gtin: i.ean,
        codigoProduto: i.codigoFornecedor,
        unidade: i.unidade,
        ncm: i.ncm,
        cfop: null,
        cst: null,
        origem: null,
        quantidade: i.quantidade,
        valorUnitario: i.valorUnitario,
        valorTotal: i.valorTotal,
        custoEntrada,
        custoAnterior: null,
        variacaoPercentual: null,
        produtoId: i.produtoId,
        vinculoModo: i.produtoId ? 'manual' : null,
        criticaCadastro: !i.produtoId,
        criticaFiscal: false,
        criticaNegociacao: false,
        codigoOriginalGravado: !!i.produtoId,
        codigoFornecedorVinculo: i.produtoId ? i.codigoFornecedor : null,
        itensPorEmbalagem: i.fator || 1,
        conversaoPendente: !!i.produtoId && i.conversaoPendente === true,
        ...ajudaParaLigar(banco, r, i),
        qtdTotalUn: esperado(i),
        // A contagem é às cegas: o contado só aparece depois que a conferência termina.
        qtdContada: mostrarContagem ? i.qtdContada : null,
        cfopEntrada: null,
        produto: produto
          ? {
              id: produto.id,
              nomeVenda: String(produto.nomeVenda ?? ''),
              sku: (produto.sku as string) ?? null,
              codigoBarras: (produto.codigoBarras as string) ?? null,
              marca: (produto.marca as string) ?? null,
              unidade: (produto.unidade as string) ?? null,
              ncm: (produto.ncm as string) ?? null,
              codigoOrigem: (produto.codigoOrigem as string) ?? null,
            }
          : null,
      }
    }),
    estoqueLancado: concluida && entrados.length > 0,
    estoqueResumo: concluida
      ? {
          movimentou: entrados.length > 0,
          itensProcessados: entrados.length,
          itensIgnorados: itensDe(r).length - entrados.length,
          movimentosGravados: entrados.length,
          produtos: entrados.map((i) => ({ produtoId: String(i.produtoId), nomeVenda: String(produtoPorId(banco, i.produtoId)?.nomeVenda ?? i.descricao), quantidade: Number(i.qtdContada) || 0 })),
        }
      : null,
    itensBloqueados: null,
    contasPagar: colecao(banco, 'contasAPagar')
      .filter((c) => c.origem === 'recebimento_compra' && c.origemId === r.id)
      .map((c) => ({ id: c.id, codigo: String(c.codigo ?? ''), origem: 'mercadoria', status: String(c.status ?? ''), valorTotal: Number(c.valorTotal) || 0, nfeRecebidaId: r.id })),
    parcelasFinanceiras: concluida ? [] : parcelasDaNota(banco, r).parcelas.map((p) => ({ numeroDocumento: p.numero || null, vencimento: p.vencimento, valor: p.valor })),
    /** Parcelas que vão para Contas a Pagar; as que vieram sem data são preenchidas por quem dá a entrada. */
    parcelasEntrada:
      concluida || r.status === 'cancelado'
        ? []
        : parcelasDaNota(banco, r).parcelas.map((p, indice) => ({ indice, numero: p.numero || null, valor: p.valor, vencimento: p.vencimento || null, faltouNoXml: !!p.faltouNoXml })),
    faltaVencimento: concluida || r.status === 'cancelado' ? '' : faltaVencimento(banco, r),
    auditadaEm: (r.auditadaEm as string) ?? null,
    auditadaPorNome: (r.auditadaPorNome as string) ?? null,
    // Regras da diferença de contagem (motor de compras).
    situacaoCompra: String(r.status),
    podeDevolver: r.status === 'divergente' && divergencias(r).some((d) => d.diferenca < 0),
    divergenciaAceita: r.divergenciaAceita ?? null,
    devolucao: devolucao ? { ...devolucao, comprovante: comprovante ? { ...comprovante, base64: undefined } : null } : null,
    pendenciaFornecedor: r.pendenciaFornecedor ?? null,
    requisicoesGuarda: r.requisicoesGuarda ?? [],
    semGuarda: r.semGuarda ?? [],
    custosAtualizados: r.custosAtualizados ?? [],
    eventos: r.eventos ?? [],
  }
}

const pedidosDisponiveis = (banco: Banco, r: Registro) =>
  pedidosAbertosDoFornecedor(banco, r).map((p) => ({ id: p.id, numero: Number(p.numero) || 0, status: String(p.status ?? ''), fornecedorPessoaId: p.fornecedorPessoaId, fornecedorNome: (p.fornecedorNome as string) ?? null }))

const respostaDaNota = (banco: Banco, r: Registro, extra: Record<string, unknown> = {}): RespostaEntrada => ({
  corpo: { nota: paraDetalhe(banco, r), pedidosDisponiveis: pedidosDisponiveis(banco, r), ...extra },
})

function exigirSenha(usuario: Registro, corpo: Record<string, unknown>) {
  const senha = String(corpo.senha ?? '')
  if (!senha) throw falha('Informe a sua senha para confirmar.')
  // 403 e não 401: o 401 derruba a sessão na tela.
  if (!senhaConfere(usuario, senha)) throw falha('Senha incorreta.', 403)
}

function visualizacao(r: Registro) {
  return {
    tipoDocumento: 'nfe55',
    chaveNfe: String(r.chaveAcesso ?? ''),
    numero: (r.numeroNota as string) ?? null,
    serie: (r.serie as string) ?? null,
    naturezaOperacao: null,
    dataEmissao: (r.emitidaEm as string) ?? null,
    emitente: { nome: (r.fornecedorNome as string) ?? null, documento: (r.fornecedorCnpj as string) ?? null, endereco: null },
    destinatario: { nome: null, documento: null },
    valorTotal: Number(r.valorTotal) || 0,
    prazoPagamento: null,
    descricaoServico: null,
    itens: itensDe(r).map((i) => ({ nItem: i.numeroItem, descricao: i.descricao, gtin: i.ean, codigoProduto: i.codigoFornecedor, ncm: i.ncm, cfop: null, quantidade: i.quantidade, valorUnitario: i.valorUnitario, valorTotal: i.valorTotal })),
  }
}

// ─── Contagem às cegas ───────────────────────────────────────────────────────

type ItemSessao = { id: string; produtoId: string; qtdContada: number; statusItem: string }
const itensDaSessao = (s: Registro) => (s.itens as ItemSessao[] | undefined) ?? []
const notasDaSessao = (banco: Banco, s: Registro) => ((s.notaIds as string[]) ?? []).map((id) => notas(banco).find((r) => r.id === id)).filter((r): r is Registro => !!r)

const entradaDaNota = (r: Registro) => ({
  id: r.id,
  chaveNfe: String(r.chaveAcesso ?? ''),
  nomeEmitente: (r.fornecedorNome as string) ?? null,
  documentoEmitente: (r.fornecedorCnpj as string) ?? null,
  dataEmissao: (r.emitidaEm as string) ?? null,
  serie: (r.serie as string) ?? null,
  numero: (r.numeroNota as string) ?? null,
  contagemResponsavelNome: (r.contagemResponsavelNome as string) ?? null,
})

function sessaoParaTela(banco: Banco, s: Registro) {
  const daSessao = notasDaSessao(banco, s)
  return {
    id: s.id,
    status: String(s.status),
    iniciadoEm: (s.iniciadoEm as string) ?? null,
    finalizadoEm: (s.finalizadoEm as string) ?? null,
    observacao: (s.observacao as string) ?? null,
    baixadaEm: null,
    versao: Number(s.versao) || 0,
    operadorNome: String(s.operadorNome ?? ''),
    // Com mais de um galpão, quem conta diz em qual a mercadoria chegou.
    galpoes: galpoes(banco).length > 1 ? galpoes(banco).map((g) => ({ id: g.id, nome: nomeDoGalpao(banco, g.id) })) : [],
    galpaoId: (s.galpaoId as string) ?? null,
    entradas: daSessao.map(entradaDaNota),
    // Sem a quantidade da nota: quem conta não vê o esperado.
    itens: itensDaSessao(s).map((i) => {
      const produto = produtoPorId(banco, i.produtoId)
      const daNota = daSessao.flatMap(itensDe).find((x) => x.produtoId === i.produtoId)
      return {
        id: i.id,
        produtoId: i.produtoId,
        sku: (produto?.sku as string) ?? null,
        nomeExibicao: String(produto?.nomeVenda ?? daNota?.descricao ?? ''),
        codigoBarras: (produto?.codigoBarras as string) ?? daNota?.ean ?? null,
        codigoOriginal: daNota?.codigoFornecedor ?? null,
        marca: (produto?.marca as string) ?? null,
        unidade: (produto?.unidade as string) ?? null,
        qtdEmbalagemPadrao: null,
        qtdContada: i.qtdContada,
        statusItem: i.statusItem,
      }
    }),
    revisoes: s.revisoes ?? [],
  }
}

const livreParaContar = (banco: Banco, r: Registro) => r.status === 'conferencia' && !r.contagemOk && !sessaoAbertaDaNota(banco, r.id)

function abrirSessao(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const ids = Array.isArray(corpo.nfeRecebidaIds) ? [...new Set((corpo.nfeRecebidaIds as unknown[]).map(String))] : []
  if (!ids.length) throw falha('Selecione ao menos uma entrada.')
  const escolhidas = ids.map((id) => notas(banco).find((r) => r.id === id))
  for (const r of escolhidas) {
    if (!r) throw falha('Entrada não encontrada.', 404)
    if (!livreParaContar(banco, r)) throw falha(`A NF ${r.numeroNota} não está liberada para contagem ou já está sendo contada.`, 409)
    if (r.contagemResponsavelId && r.contagemResponsavelId !== usuario.id) {
      throw falha(`A NF ${r.numeroNota} foi convocada para ${r.contagemResponsavelNome}. Só essa pessoa começa a contagem.`, 409)
    }
  }
  // Nota da fila que alguém começou a contar pela tela Contagens fica com essa pessoa.
  for (const r of escolhidas as Registro[]) {
    r.contagemResponsavelId = String(usuario.id ?? '')
    r.contagemResponsavelNome = String(usuario.nome ?? '')
  }
  const porProduto = new Map<string, number>()
  for (const r of escolhidas as Registro[]) {
    for (const item of itensDe(r)) {
      if (!item.produtoId) continue
      // Na recontagem, o que já bateu continua contado; só o que divergiu volta a zero.
      porProduto.set(item.produtoId, arred((porProduto.get(item.produtoId) ?? 0) + (Number(item.qtdContada) || 0)))
    }
  }
  const sessao: Registro = {
    id: novoId(),
    status: 'aberta',
    iniciadoEm: agora(),
    finalizadoEm: null,
    observacao: null,
    versao: 1,
    operadorId: String(usuario.id ?? ''),
    operadorNome: String(usuario.nome ?? ''),
    notaIds: ids,
    itens: [...porProduto.entries()].map(([produtoId, qtdContada]) => ({ id: novoId(), produtoId, qtdContada, statusItem: 'pendente' }) satisfies ItemSessao),
    revisoes: [],
    createdAt: agora(),
    updatedAt: agora(),
  }
  sessoes(banco).push(sessao)
  return sessao
}

function exigirSessaoEditavel(s: Registro, corpo: Record<string, unknown>) {
  if (!SESSAO_ABERTA.includes(String(s.status))) throw falha('Esta contagem já foi encerrada.', 409)
  if (corpo.versao != null && Number(corpo.versao) !== Number(s.versao)) throw falha('Outro operador alterou esta contagem. Recarregue.', 409)
}

function tocarSessao(s: Registro) {
  s.versao = (Number(s.versao) || 0) + 1
  s.status = 'em_andamento'
  s.updatedAt = agora()
}

function quantidadeValida(v: unknown): number {
  const n = String(v ?? '').trim() === '' ? 0 : numeroRecebido(v)
  if (!Number.isFinite(n) || n < 0) throw falha('A quantidade contada precisa ser um número (zero se não veio).')
  return arred(n)
}

function aplicarQuantidades(s: Registro, corpo: Record<string, unknown>) {
  const lista = Array.isArray(corpo.itensQtd) ? (corpo.itensQtd as Record<string, unknown>[]) : []
  for (const q of lista) {
    const item = itensDaSessao(s).find((i) => i.id === q.itemId)
    if (item) item.qtdContada = quantidadeValida(q.qtdContada)
  }
  if ('observacao' in corpo) s.observacao = corpo.observacao ? String(corpo.observacao).slice(0, 500) : null
}

function revisao(s: Registro, acao: string, usuario: Registro) {
  s.revisoes = [
    ...((s.revisoes as unknown[] | undefined) ?? []),
    { id: novoId(), acao, observacao: s.observacao ?? null, criadoEm: agora(), operadorNome: String(usuario.nome ?? ''), itens: [] },
  ]
}

/** Esperado e nome por produto, somando as notas da sessão. */
function esperadoPorProduto(banco: Banco, s: Registro) {
  const mapa = new Map<string, number>()
  for (const item of notasDaSessao(banco, s).flatMap(itensDe)) {
    if (item.produtoId) mapa.set(item.produtoId, arred((mapa.get(item.produtoId) ?? 0) + esperado(item)))
  }
  return mapa
}

function finalizarSessao(banco: Banco, s: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  exigirSessaoEditavel(s, corpo)
  aplicarQuantidades(s, corpo)
  // Com mais de um galpão, a mercadoria entra no recebimento do galpão que quem contou escolher.
  const lista = galpoes(banco)
  if (lista.length > 1) {
    const escolhido = lista.find((g) => g.id === (corpo.galpaoId ?? s.galpaoId))
    if (!escolhido) throw falha('Escolha o galpão onde a mercadoria chegou.', 400)
    s.galpaoId = escolhido.id
  }
  tocarSessao(s)
  const previsto = esperadoPorProduto(banco, s)
  const diferentes = itensDaSessao(s).filter((i) => Math.abs(i.qtdContada - (previsto.get(i.produtoId) ?? 0)) > 1e-9)
  const nomes = diferentes.map((i) => String(produtoPorId(banco, i.produtoId)?.nomeVenda ?? 'Produto'))
  if (diferentes.length && corpo.confirmarDivergencia !== true) {
    return { ok: false, divergentes: nomes, mensagem: `${diferentes.length} produto(s) com contagem diferente da nota. Reconte ou confirme para finalizar com divergência.`, sessao: sessaoParaTela(banco, s) }
  }
  // Reparte o contado de cada produto pelos itens das notas: cada item recebe até o esperado e a sobra vai no último.
  const daSessao = notasDaSessao(banco, s)
  const resta = new Map(itensDaSessao(s).map((i) => [i.produtoId, i.qtdContada]))
  const ultimoDoProduto = new Map<string, string>()
  for (const item of daSessao.flatMap(itensDe)) if (item.produtoId) ultimoDoProduto.set(item.produtoId, item.id)
  for (const r of daSessao) {
    const contados = itensDe(r).map((item) => {
      const sobra = resta.get(item.produtoId ?? '') ?? 0
      const parte = ultimoDoProduto.get(item.produtoId ?? '') === item.id ? sobra : Math.min(sobra, esperado(item))
      resta.set(item.produtoId ?? '', arred(sobra - parte))
      return { itemId: item.id, quantidade: arred(parte) }
    })
    gravarContagem(r, { itens: contados }, usuario)
    r.ultimaContagemId = s.id
    r.galpaoId = s.galpaoId ?? null
    // Bateu com a nota: entra no estoque na hora. Diferente: fica para Compras decidir.
    concluirConferencia(banco, r, usuario)
  }
  for (const item of itensDaSessao(s)) item.statusItem = diferentes.includes(item) ? 'divergente' : 'ok'
  s.status = diferentes.length ? 'divergente' : 'ok'
  s.finalizadoEm = agora()
  revisao(s, 'finalizar', usuario)
  return {
    ok: !diferentes.length,
    divergentes: nomes,
    mensagem: diferentes.length
      ? 'Contagem finalizada com divergência. Compras decide a diferença em Entrada de Notas.'
      : 'Contagem finalizada: bateu com a nota e a mercadoria já entrou no estoque.',
    sessao: sessaoParaTela(banco, s),
  }
}

function tratarContagens(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro): RespostaEntrada {
  const [, id, acao, itemId] = segmentos
  if (id === 'disponiveis' && metodo === 'GET') {
    convocarEquipe(banco)
    const resumoSessao = (s: Registro) => ({
      id: s.id,
      status: String(s.status),
      iniciadoEm: (s.iniciadoEm as string) ?? null,
      finalizadoEm: (s.finalizadoEm as string) ?? null,
      operadorNome: String(s.operadorNome ?? ''),
      entradas: notasDaSessao(banco, s).map(entradaDaNota),
    })
    const todas = sessoes(banco)
    return {
      corpo: {
        notas: notas(banco).filter((r) => livreParaContar(banco, r)).map(entradaDaNota),
        ignoradas: [],
        sessoesAtivas: todas.filter((s) => SESSAO_ABERTA.includes(String(s.status))).map(resumoSessao),
        historicoRecente: todas
          .filter((s) => !SESSAO_ABERTA.includes(String(s.status)))
          .sort((a, b) => String(b.finalizadoEm ?? b.updatedAt ?? '').localeCompare(String(a.finalizadoEm ?? a.updatedAt ?? '')))
          .slice(0, 10)
          .map(resumoSessao),
      },
    }
  }
  if (!id && metodo === 'POST') return { corpo: { id: abrirSessao(banco, corpo, usuario).id }, status: 201 }

  const s = sessoes(banco).find((x) => x.id === id)
  if (!s) throw falha('Contagem não encontrada.', 404)
  if (!acao && metodo === 'GET') return { corpo: sessaoParaTela(banco, s) }

  if (acao === 'bip' && metodo === 'POST') {
    exigirSessaoEditavel(s, corpo)
    const codigo = String(corpo.codigoBarras ?? '').trim()
    const digitos = codigo.replace(/\D/g, '')
    const daNota = notasDaSessao(banco, s).flatMap(itensDe)
    const item = itensDaSessao(s).find((i) => {
      const produto = produtoPorId(banco, i.produtoId)
      const eans = [String(produto?.codigoBarras ?? '').replace(/\D/g, ''), ...daNota.filter((x) => x.produtoId === i.produtoId).map((x) => x.ean ?? '')].filter(Boolean)
      return (digitos.length >= 8 && eans.includes(digitos)) || (!!produto?.sku && String(produto.sku).toUpperCase() === codigo.toUpperCase())
    })
    if (!item) throw falha('Código não reconhecido: este produto não está nas notas desta contagem.', 404)
    item.qtdContada = arred(item.qtdContada + 1)
    tocarSessao(s)
    const naTela = sessaoParaTela(banco, s).itens.find((i) => i.id === item.id)
    return { corpo: { item: naTela, incremento: 1, tipoBip: 'unidade', versao: s.versao } }
  }
  if (acao === 'itens' && itemId && metodo === 'PATCH') {
    exigirSessaoEditavel(s, corpo)
    const item = itensDaSessao(s).find((i) => i.id === itemId)
    if (!item) throw falha('Item não encontrado nesta contagem.', 404)
    item.qtdContada = quantidadeValida(corpo.qtdContada)
    tocarSessao(s)
    return { corpo: { item: sessaoParaTela(banco, s).itens.find((i) => i.id === item.id), versao: s.versao } }
  }
  if (acao === 'gravar' && metodo === 'POST') {
    exigirSessaoEditavel(s, corpo)
    aplicarQuantidades(s, corpo)
    tocarSessao(s)
    revisao(s, 'gravar', usuario)
    // Às cegas: gravar não diz o que está diferente da nota.
    return { corpo: { ok: true, divergentes: [], mensagem: 'Contagem gravada. Finalize quando terminar de contar.', sessao: sessaoParaTela(banco, s) } }
  }
  if (acao === 'finalizar' && metodo === 'POST') return { corpo: finalizarSessao(banco, s, corpo, usuario) }
  if (acao === 'cancelar' && metodo === 'POST') {
    exigirSessaoEditavel(s, corpo)
    tocarSessao(s)
    s.status = 'cancelada'
    s.finalizadoEm = agora()
    revisao(s, 'cancelar', usuario)
    // As notas voltam para a fila na hora (sem o nome de quem cancelou) e a convocação redistribui.
    for (const r of notasDaSessao(banco, s)) {
      if (r.status === 'conferencia' && !r.contagemOk && !sessaoAbertaDaNota(banco, r.id)) porNaFilaDaContagem(r)
    }
    convocarEquipe(banco)
    return { corpo: { ok: true } }
  }
  throw falha('Rota de contagem não encontrada.', 404)
}

// ─── Ações da nota ───────────────────────────────────────────────────────────

// ─── Convocação ativa da contagem ────────────────────────────────────────────

// Quem recebe cada nota é decidido pelo motor da convocação (lib/servidor/convocacao.ts), junto
// com a separação e as tarefas do depósito. Aqui fica só o que é da nota.

/** A nota volta para a fila da contagem (sem ninguém convocado). */
export function porNaFilaDaContagem(r: Registro) {
  r.contagemResponsavelId = null
  r.contagemResponsavelNome = null
  r.contagemConvocadaEm = null
  r.naFilaContagemDesde = agora()
}

/** Notas liberadas que ainda não começaram a ser contadas (na fila ou convocadas para alguém). */
export function notasAguardandoContagem(banco: Banco): Registro[] {
  return notas(banco).filter((r) => r.status === 'conferencia' && !r.contagemOk && !sessaoAbertaDaNota(banco, r.id))
}

export function convocarNotaPara(r: Registro, pessoa: { id: string; nome: string }, agoraEm = new Date()) {
  r.contagemResponsavelId = pessoa.id
  r.contagemResponsavelNome = pessoa.nome
  r.contagemConvocadaEm = agoraEm.toISOString()
}

/** A pessoa está com uma contagem aberta (começada e não finalizada)? */
export function contagemAbertaDe(banco: Banco, pessoaId: string): boolean {
  return sessoes(banco).some((s) => SESSAO_ABERTA.includes(String(s.status)) && s.operadorId === pessoaId)
}

/** O que a tela Minha missão mostra: a contagem convocada para a pessoa (ou a que ela já abriu). */
export function contagemConvocadaPara(banco: Banco, pessoaId: string) {
  const aberta = sessoes(banco).find((s) => SESSAO_ABERTA.includes(String(s.status)) && s.operadorId === pessoaId)
  const minhas = notas(banco).filter((r) => r.status === 'conferencia' && !r.contagemOk && r.contagemResponsavelId === pessoaId && !sessaoAbertaDaNota(banco, r.id))
  if (!aberta && !minhas.length) return null
  return { sessaoAbertaId: aberta ? String(aberta.id) : null, notas: (aberta ? notasDaSessao(banco, aberta) : minhas).map(entradaDaNota) }
}

function liberarParaContagem(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  if (r.status !== 'vinculo') throw falha('Esta nota já foi liberada para contagem.', 409)
  const travas = travasDaLiberacao(r, banco)
  if (travas.length) throw falha(travas[0])
  exigirPagamentoConferido(r)
  // Quem dá a entrada preenche o vencimento antes: na contagem, quem conta não tem como saber.
  exigirVencimentos(banco, r)
  // Depois daqui a entrada acontece sozinha, se a contagem bater.
  exigirMotivoSemCte(banco, r, corpo, usuario)
  liberar(r, usuario)
  r.aguardandoChegada = false
  porNaFilaDaContagem(r)
  convocarEquipe(banco)
}

/** Recusa da nota (manifestação do destinatário): fica registrada aqui e a nota sai do fluxo. */
function recusarNota(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  if (sessaoAbertaDaNota(banco, r.id)) throw falha('Há uma contagem em andamento desta nota. Cancele a contagem antes de recusar a nota.', 409)
  if (r.status === 'concluido') throw falha('Esta nota já entrou no estoque: não dá mais para recusar.', 409)
  if (r.status === 'devolucao') throw falha('Há uma nota de devolução gerada. Desista da devolução antes de recusar a nota.', 409)
  const naoRealizada = corpo.tipo === 'nao_realizada'
  const justificativa = String(corpo.justificativa ?? '').trim()
  if (naoRealizada && justificativa.length < 15) throw falha('Escreva a justificativa (pelo menos 15 letras) para recusar por operação não realizada.')
  const rotulo = naoRealizada ? 'operação não realizada' : 'desconhecimento da operação'
  cancelar(r, { motivo: `Nota recusada (${rotulo})${justificativa ? `: ${justificativa}` : ''}` }, usuario)
  r.manifestacaoDestinatario = naoRealizada ? 'operacao_nao_realizada' : 'desconhecimento_da_operacao'
  r.manifestacaoJustificativa = justificativa || null
  r.manifestacaoEm = agora()
  r.manifestacaoPorNome = String(usuario.nome ?? '')
  r.aguardandoChegada = false
}

function voltarParaContagem(banco: Banco, r: Registro, usuario: Registro) {
  if (r.status === 'divergente') {
    recontar(r, usuario)
    porNaFilaDaContagem(r)
    convocarEquipe(banco)
    return
  }
  if (r.status === 'conferencia' && r.contagemOk) {
    r.contagemOk = null
    r.updatedAt = agora()
    porNaFilaDaContagem(r)
    convocarEquipe(banco)
    return
  }
  if (r.status === 'devolucao') throw falha('Há uma nota de devolução gerada. Desista da devolução antes de voltar para contagem.', 409)
  throw falha('Esta nota não tem contagem finalizada para devolver à logística.', 409)
}

function baixarContagem(banco: Banco, r: Registro, corpo: Record<string, unknown>, usuario: Registro) {
  if (r.status === 'divergente' || r.status === 'devolucao') {
    throw falha('A contagem ficou diferente da nota. Abra a nota e, na aba Agora, escolha como fica a diferença: resolver com o fornecedor ou nota de devolução.', 409)
  }
  if (r.status !== 'conferencia' || !r.contagemOk) throw falha('A logística ainda não finalizou a contagem desta nota. A entrada só acontece depois da contagem.', 409)
  exigirSenha(usuario, corpo)
  concluirConferencia(banco, r, usuario)
}

function tratarNota(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>, usuario: Registro): RespostaEntrada {
  const [, id, acao, extra, extra2] = segmentos
  if (id === 'vincular-fornecedores-pendentes' && metodo === 'POST') {
    let vinculadas = 0
    for (const r of notas(banco).filter((x) => x.status === 'vinculo' && !x.fornecedorId)) {
      ligarFornecedor(banco, r, usuario)
      if (r.fornecedorId) vinculadas++
    }
    return { corpo: { vinculadas } }
  }
  if (id === 'vincular-ctes-pendentes' && metodo === 'POST') {
    return { corpo: { vinculados: 0, importadosFocus: 0, analisados: 0, pendentes: 0, vinculosReparados: 0, ctesCanceladosTomador: 0 } }
  }

  if (id === 'cadastrar-fornecedores' && metodo === 'POST') return { corpo: cadastrarFornecedoresDasNotas(banco, corpo, usuario) }
  if (id === 'destinos' && metodo === 'POST') return { corpo: confirmarDestinos(banco, corpo, usuario) }
  if (id === 'painel' && metodo === 'GET') {
    // Fornecedor cadastrado depois de a nota chegar: a lista já mostra a nota ligada a ele.
    for (const x of notas(banco)) ligarFornecedor(banco, x, usuario)
    return { corpo: painelDeNotas(banco, params) }
  }

  const r = notas(banco).find((x) => x.id === id)
  if (!r) throw falha('Nota não encontrada.', 404)
  ligarFornecedor(banco, r, usuario)

  if (!acao && metodo === 'GET') return respostaDaNota(banco, r)
  if (acao === 'ctes' && extra && metodo === 'GET') {
    const cte = cteDaNota(banco, r, extra)
    if (!cte) throw falha('Este CT-e não está mais vinculado à nota. Atualize a página.', 404)
    return { corpo: cte }
  }
  if (acao === 'anexo-divergencia' && extra2 === 'download' && metodo === 'GET') {
    const comprovante = (r.devolucao as { comprovante?: { base64: string; mimeType: string; nomeArquivo: string } | null } | null | undefined)?.comprovante
    if (!comprovante) throw falha('Esta nota não tem foto de devolução anexada.', 404)
    return { binario: { base64: comprovante.base64, mimeType: comprovante.mimeType, nomeArquivo: comprovante.nomeArquivo } }
  }
  if (acao && INDISPONIVEL[acao]) throw falha(INDISPONIVEL[acao])
  if (metodo !== 'POST') throw falha('Rota de entrada de notas não encontrada.', 404)

  /** Itens de outras notas do mesmo fornecedor resolvidos pela mesma resposta. */
  let itensRepetidos = 0
  switch (acao) {
    case 'analisar':
      break
    case 'definir-destino':
      if (!ehDestino(corpo.destino)) throw falha('Escolha revenda, uso e consumo ou equipamento da empresa.')
      definirDestino(r, corpo.destino, usuario)
      break
    case 'confirmar-pagamento':
      confirmarPagamento(r, corpo, usuario)
      break
    case 'confirmar-recebimento':
      exigirMotivoSemCte(banco, r, corpo, usuario)
      entradaSemEstoque(banco, r, 'destino', corpo, usuario)
      break
    case 'ja-recebida':
      entradaSemEstoque(banco, r, 'ja_recebida', corpo, usuario)
      break
    case 'criar-produto':
      itensRepetidos = criarProdutoDoItem(banco, r, corpo, usuario).repetidos
      break
    case 'vincular-item':
      itensRepetidos = ligarItem(banco, r, String(corpo.itemId ?? ''), { produtoId: corpo.produtoId, fator: corpo.itensPorEmbalagem ?? corpo.fator }, usuario)
      break
    case 'desvincular-item': {
      if (r.status !== 'vinculo') throw falha('Só dá para desvincular o produto enquanto a nota está em análise.', 409)
      itensRepetidos = desligarItem(banco, r, String(corpo.itemId ?? ''), usuario)
      r.aguardandoChegada = false
      break
    }
    case 'gravar-codigo-original':
      return { corpo: { sucesso: true, mensagem: 'O código do fornecedor já fica lembrado quando o item é vinculado ao produto.' } }
    case 'definir-pedido':
      ligarPedido(banco, r, corpo, usuario)
      break
    case 'lancar': {
      if (corpo.modo === 'consolidar') {
        if (r.status === 'vinculo') throw falha('A mercadoria precisa ser contada antes de entrar no estoque. Use Liberar para contagem.', 409)
        baixarContagem(banco, r, corpo, usuario)
        break
      }
      if (r.status !== 'vinculo') throw falha('Esta nota já saiu da análise.', 409)
      const travas = travasDaLiberacao(r, banco)
      if (travas.length) throw falha(travas[0])
      if (destinoDaNota(r).destino !== 'revenda') throw falha('Esta nota não é de mercadoria para revenda: não passa por contagem. Use Confirmar recebimento.', 409)
      exigirPagamentoConferido(r)
      exigirVencimentos(banco, r)
      r.aguardandoChegada = true
      r.updatedAt = agora()
      break
    }
    case 'definir-vencimentos':
      definirVencimentos(banco, r, corpo, usuario)
      break
    case 'definir-parcelas':
      definirParcelas(banco, r, corpo, usuario)
      break
    case 'voltar-etapa':
      if (r.status !== 'vinculo') throw falha('A nota já foi liberada para contagem: não dá mais para voltar à análise.', 409)
      r.aguardandoChegada = false
      break
    case 'liberar-para-contagem':
      liberarParaContagem(banco, r, corpo, usuario)
      break
    case 'manifestar':
      recusarNota(banco, r, corpo, usuario)
      break
    case 'baixar-contagem':
      baixarContagem(banco, r, corpo, usuario)
      break
    case 'voltar-para-contagem':
      voltarParaContagem(banco, r, usuario)
      break
    case 'resolver-divergencia':
      aceitarContagem(banco, r, corpo, usuario)
      break
    case 'comprovante-devolucao': {
      const anexo = (corpo.anexo ?? {}) as Record<string, unknown>
      anexarComprovante(banco, r, { nomeArquivo: anexo.nomeArquivo, mimeType: anexo.mimeType, base64: anexo.base64Arquivo ?? anexo.base64 }, usuario)
      break
    }
    case 'desistir-devolucao':
      desistirDevolucao(banco, r, corpo, usuario)
      break
    case 'resolver-pendencia':
      resolverPendencia(r, corpo, usuario)
      break
    case 'auditar':
      if (r.status !== 'concluido') throw falha('Só dá para auditar a nota depois da entrada no estoque.', 409)
      r.auditadaEm = agora()
      r.auditadaPorNome = String(usuario.nome ?? '')
      break
    default:
      throw falha('Ação não encontrada na entrada de notas.', 404)
  }
  void extra
  if (itensRepetidos) return respostaDaNota(banco, r, { itensRepetidos })
  const contas = r.status === 'concluido' ? paraDetalhe(banco, r).contasPagar : []
  return respostaDaNota(banco, r, acao === 'baixar-contagem' || acao === 'lancar' || acao === 'resolver-divergencia' || acao === 'comprovante-devolucao' ? { contasPagarResumo: { gerados: contas.length, contas } } : {})
}

function tratarNotasRecebidas(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>, usuario: Registro): RespostaEntrada | null {
  const [, recurso, id, acao] = segmentos
  if (recurso === 'recursos-documento' && metodo === 'GET') {
    return { corpo: { recursos: { verNota: true, baixarXml: true, baixarPdfFocus: false, danfeCacheIndisponivelHoras: 24, danfeRateLimitMinutos: 2 } } }
  }
  if (recurso !== 'nfe-recebidas') return null

  if (!id && metodo === 'GET') return { corpo: listar(banco, params) }
  if (id === 'reprocessar-xmls' && metodo === 'POST') return { corpo: { mensagem: '', processados: 0 } }
  if (id === 'importar-xml' && metodo === 'POST') {
    const xml = String(corpo.xml ?? '')
    const r = importarNota(banco, xml, usuario, { aceitarOutroDestinatario: corpo.aceitarOutroDestinatario === true })
    r.xml = xml
    const soltos = itensDe(r).filter((i) => !i.produtoId).length
    const contasDaRecorrencia = (r.contasAPagar as { codigo: string; vencimento: string }[] | undefined) ?? []
    return {
      corpo: {
        mensagem: r.entradaAutomatica
          ? `NF ${r.numeroNota} de ${r.fornecedorNome} importada e casada com a recorrência: entrada automática, sem contagem.` +
            (contasDaRecorrencia.length ? ` Conta a pagar criada: ${contasDaRecorrencia.map((c) => `${c.codigo} (vencimento ${c.vencimento.split('-').reverse().join('/')})`).join(', ')}.` : '')
          : `NF ${r.numeroNota} de ${r.fornecedorNome} importada.` +
            (r.fornecedorId ? '' : ' O fornecedor não está cadastrado: use Cadastrar fornecedores na lista de notas.') +
            (soltos ? ` ${soltos} item(ns) para ligar a um produto.` : ''),
        entradaAutomatica: !!r.entradaAutomatica,
        chaveNfe: r.chaveAcesso,
        id: r.id,
      },
      status: 201,
    }
  }
  const r = notas(banco).find((x) => x.id === id)
  if (!r) throw falha('Nota não encontrada.', 404)
  if (acao === 'xml' && metodo === 'GET') {
    if (params.get('modo') === 'visualizar') {
      return {
        corpo: {
          id: r.id,
          chaveNfe: r.chaveAcesso,
          tipoDocumento: 'nfe55',
          nomeEmitente: r.fornecedorNome ?? null,
          documentoEmitente: r.fornecedorCnpj ?? null,
          valorTotal: Number(r.valorTotal) || 0,
          dataEmissao: r.emitidaEm ?? null,
          origemXml: 'xml',
          visualizacao: visualizacao(r),
        },
      }
    }
    if (!r.xml) throw falha('O arquivo XML desta nota não foi guardado na importação.', 404)
    return { texto: String(r.xml) }
  }
  if (acao === 'danfe') throw falha('O PDF (DANFE) vem da SEFAZ e não está disponível nesta versão. Use Ver nota ou baixe o XML.')
  throw falha('Rota de notas recebidas não encontrada.', 404)
}

/** Rotas das telas Entrada de Notas, Contagens de entrada e Auditoria de entradas. null = não é daqui. */
export function tratarEntradaNotas(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro
): RespostaEntrada | null {
  if (segmentos[0] === 'focus-nfe') return tratarNotasRecebidas(banco, metodo, segmentos, params, corpo, usuario)
  if (segmentos[0] === 'contagens') return tratarContagens(banco, metodo, segmentos, corpo, usuario)
  if (segmentos[0] === 'entrada-notas') return tratarNota(banco, metodo, segmentos, params, corpo, usuario)
  return null
}
