/**
 * Pendências: o que cada setor tem a fazer agora, calculado do estado do banco (nada é
 * marcado como lido — o item some quando a ação é concluída).
 *
 * Cada item tem o setor e as telas a que pertence: quem não é administrador só vê os itens
 * das telas a que tem acesso. Filas grandes do depósito (guarda, picking, contagem) entram
 * como um item só, com a quantidade, para não virar uma lista de centenas de cartões.
 */
import { horasDeEsperaRestantes, normalizarParametrosVendas, retiradaVencida } from '@/lib/entrega-agendada'
import { etapaDoPedido, modalidadeDoPedido, normalizarCodigo } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { destinoDaNota } from '@/lib/servidor/destino-nota'
import { idDoPedidoDeVenda, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { ajustesInventarioPendentes, faltaDestino, pickingsDoProduto, saidasAvariaPendentes } from '@/lib/servidor/estoque-enderecos'
import { recebimentoParado } from '@/lib/servidor/painel-logistica'
import { planoCiclico } from '@/lib/servidor/wms-operacoes'
import { ctesParaResolver } from '@/lib/servidor/focus-ctes-recebidos'
import { notasServicoPendentes } from '@/lib/servidor/notas-servico'
import { agendaDoMes, competenciaDe } from '@/lib/servidor/recorrencias-financeiras'
import type { ItemPendencia, SetorPendencia } from '@/lib/pendencias'

export type PendenciaDoServidor = ItemPendencia & { setor: SetorPendencia; telas: string[] }

const HORA_MS = 3_600_000
const REQ_PARADAS = ['pendente', 'disponivel', 'atribuida']
const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const moeda = (v: unknown) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function dataLocal(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function financeiro(banco: Banco, hoje: string, em7Dias: string, itens: PendenciaDoServidor[]) {
  const blocos = [
    ['contasAPagar', 'conta_pagar', '/contas-a-pagar', 'contas-a-pagar'],
    ['contasAReceber', 'conta_receber', '/contas-a-receber', 'contas-a-receber'],
  ] as const
  for (const [nome, prefixo, href, tela] of blocos) {
    for (const conta of colecao(banco, nome)) {
      // Pago em parte também é pendência: falta o saldo.
      const parcial = conta.status === 'parcial'
      if ((conta.status !== 'aberto' && !parcial) || typeof conta.vencimento !== 'string') continue
      const venc = conta.vencimento.slice(0, 10)
      if (venc > em7Dias) continue
      const pessoa = (conta.pessoa as { nome?: string } | null)?.nome ?? ''
      const valor = parcial
        ? `Falta ${moeda(conta.saldoDevedor)} de ${moeda(conta.valorLiquido ?? conta.valorTotal)} (pago em parte)`
        : moeda(conta.valorLiquido ?? conta.valorTotal)
      itens.push({
        id: `${prefixo}-${conta.id}`,
        tipo: venc < hoje ? `${prefixo}_vencida` : `${prefixo}_a_vencer`,
        urgencia: venc < hoje ? 'vencido' : venc === hoje ? 'hoje' : 'semana',
        titulo: `${conta.codigo ?? ''} · ${pessoa}`.trim(),
        descricao: `${valor} — vencimento ${dataBr(venc)}`,
        href,
        setor: 'financeiro',
        telas: [tela],
      })
    }
  }
}

/** Notas de serviço que chegaram e esperam alguém conferir para virar conta a pagar. */
function servicos(banco: Banco, itens: PendenciaDoServidor[]) {
  const quantas = notasServicoPendentes(banco)
  if (!quantas) return
  itens.push({
    id: 'notas-servico',
    tipo: 'nota_servico',
    urgencia: 'hoje',
    titulo: `${quantas} nota(s) de serviço para conferir`,
    descricao: 'Confira o vencimento e o plano para criar a conta a pagar.',
    href: '/contas-a-pagar/notas-servico',
    setor: 'financeiro',
    telas: ['contas-a-pagar'],
  })
}

/** CT-e que o sistema não consegue lançar sozinho. Sem tela na lista: só o Administrador vê e resolve. */
function fretes(banco: Banco, itens: PendenciaDoServidor[]) {
  for (const cte of ctesParaResolver(banco)) {
    itens.push({
      id: `frete-${cte.faltaVencimento ? 'vencimento' : 'conferir'}-${cte.id}`,
      tipo: cte.faltaVencimento ? 'frete_vencimento' : 'frete_conferir',
      urgencia: 'hoje',
      titulo: `CT-e ${cte.numero} · ${cte.transportadoraNome}`,
      descricao: cte.faltaVencimento ? `Frete de ${moeda(cte.valor)}: informe o vencimento para criar a conta a pagar.` : `Frete de ${moeda(cte.valor)}. ${cte.explicacao}`,
      href: '/configuracoes?aba=integracoes&secao=buscador',
      setor: 'financeiro',
      telas: [],
    })
  }
}

/** Despesa recorrente do mês cujo dia de vencimento passou e a nota ainda não chegou. */
function recorrencias(banco: Banco, agora: Date, itens: PendenciaDoServidor[]) {
  const agenda = agendaDoMes(banco, competenciaDe(null, agora), agora)
  for (const item of agenda.itens) {
    if (item.situacao !== 'atrasada') continue
    itens.push({
      id: `recorrencia-${item.recorrenciaId}-${agenda.competencia}`,
      tipo: 'recorrencia_aguardando',
      urgencia: 'vencido',
      titulo: `${item.fornecedorNome}${item.descricao ? ` · ${item.descricao}` : ''}`,
      descricao: `${moeda(item.valor)} — venceria no dia ${item.diaVencimento} e a nota ainda não chegou. Importe a nota em Entrada de Notas.`,
      href: '/configuracoes?aba=financeiro&secao=recorrencia',
      setor: 'financeiro',
      telas: ['contas-a-pagar'],
    })
  }
}

function vendas(banco: Banco, hoje: string, agora: Date, itens: PendenciaDoServidor[]) {
  for (const cliente of colecao(banco, 'clientes')) {
    if (cliente.statusAprovacao !== 'pendente_aprovacao') continue
    itens.push({
      id: `cliente-${cliente.id}`,
      tipo: 'cliente_aprovacao',
      urgencia: 'fila',
      titulo: String(cliente.nome),
      descricao: 'Cliente aguardando aprovação',
      href: '/clientes/aprovacao',
      setor: 'vendas',
      telas: ['clientes-aprovacao'],
    })
  }
  // Com "Bloquear entrega e informar supervisor", o pedido vencido fica aqui até ser liberado.
  // (Com "Devolver e gerar crédito" ele já foi devolvido antes de chegar aqui.)
  for (const pedido of pedidosDaLogistica(banco)) {
    if (!retiradaVencida(pedido, hoje)) continue
    itens.push({
      id: `retirada-${pedido.id}`,
      tipo: 'retirada_vencida',
      urgencia: 'vencido',
      titulo: `Pedido nº ${pedido.numero ?? ''} · ${String(pedido.clienteNome ?? '').trim() || 'Cliente'}`,
      descricao: `Cliente não retirou a mercadoria até ${dataBr(String(pedido.retirarAte))}. Entrega bloqueada: supervisor precisa liberar no pedido.`,
      href: `/pedidos-venda/${idDoPedidoDeVenda(pedido)}`,
      setor: 'vendas',
      telas: ['pedidos-venda', 'entregas'],
    })
  }

  // Pedido fechado e não pago: avisa quando falta pouco para voltar a orçamento (Parâmetros de
  // vendas): nas últimas 24 horas, ou na metade final do prazo quando ele é menor que 2 dias.
  // Quem já recebeu algum valor não volta sozinho: fica aqui até alguém decidir.
  const horasEspera = normalizarParametrosVendas(banco.parametrosVendas).horasEsperaPagamento
  if (horasEspera) {
    const janelaDoAviso = Math.min(24, horasEspera / 2)
    for (const pedido of colecao(banco, 'pedidosVenda')) {
      if (etapaDoPedido(pedido) !== 'aguardando_pagamento') continue
      const restam = horasDeEsperaRestantes(pedido, horasEspera, agora)
      if (restam === null || restam > janelaDoAviso) continue
      const vencido = restam <= 0
      const quando = restam < 1 ? 'em menos de 1 hora' : `em cerca de ${Math.ceil(restam)} hora(s)`
      itens.push({
        id: `espera-pagamento-${pedido.id}`,
        tipo: 'pedido_sem_pagamento',
        urgencia: vencido ? 'vencido' : 'hoje',
        titulo: `Pedido nº ${pedido.numero ?? ''} · ${String(pedido.clienteNome ?? '').trim() || 'Cliente'}`,
        descricao: vencido
          ? `Passou do prazo de ${horasEspera} hora(s) sem quitar e já recebeu parte do valor: não volta a orçamento sozinho. Cobre o cliente ou decida no pedido.`
          : `Sem pagamento: volta a orçamento ${quando} (prazo de ${horasEspera} hora(s)). Avise o cliente.`,
        href: `/pedidos-venda/${pedido.id}`,
        setor: 'vendas',
        telas: ['pedidos-venda'],
      })
    }
  }
}

/** Admissão que o contratado já enviou pelo link e espera o RH conferir e aprovar. */
function rh(banco: Banco, itens: PendenciaDoServidor[]) {
  for (const a of colecao(banco, 'admissoes')) {
    if (a.status !== 'em_conferencia') continue
    itens.push({
      id: `admissao-${a.id}`,
      tipo: 'admissao_conferir',
      urgencia: 'hoje',
      titulo: `Admissão · ${String(a.nome ?? '').trim() || 'Contratado'}`,
      descricao: 'O contratado enviou os dados e os documentos pelo link: falta o RH conferir e aprovar.',
      href: '/pessoas/contratacao',
      setor: 'rh',
      telas: ['contratacao'],
    })
  }
}

function compras(banco: Banco, hoje: string, itens: PendenciaDoServidor[]) {
  for (const pedido of colecao(banco, 'pedidosCompra')) {
    if (pedido.status !== 'enviado') continue
    itens.push({
      id: `pedido-compra-${pedido.id}`,
      tipo: 'pedido_aprovar',
      urgencia: 'fila',
      titulo: `Pedido de compra nº ${pedido.numero ?? ''} · ${String(pedido.fornecedorNome ?? (pedido.fornecedor as { nome?: string } | null)?.nome ?? '').trim() || 'Fornecedor'}`,
      descricao: 'Enviado e ainda não aprovado.',
      href: `/pedidos-compra/${pedido.id}`,
      setor: 'compras',
      telas: ['pedidos-compra'],
    })
  }
  // Pedido aprovado (ou recebido em parte) com a previsão de entrega vencida: cobrar o fornecedor.
  for (const pedido of colecao(banco, 'pedidosCompra')) {
    if (pedido.status !== 'aprovado' && pedido.status !== 'parcial') continue
    const previsao = typeof pedido.previsaoEntrega === 'string' ? pedido.previsaoEntrega.slice(0, 10) : ''
    if (!/^\d{4}-\d{2}-\d{2}$/.test(previsao) || previsao >= hoje) continue
    itens.push({
      id: `pedido-compra-atrasado-${pedido.id}`,
      tipo: 'pedido_compra_atrasado',
      urgencia: 'vencido',
      titulo: `Pedido de compra nº ${pedido.numero ?? ''} · ${String(pedido.fornecedorNome ?? (pedido.fornecedor as { nome?: string } | null)?.nome ?? '').trim() || 'Fornecedor'}`,
      descricao: `Entrega prevista para ${dataBr(previsao)} e ${pedido.status === 'parcial' ? 'só chegou parte' : 'a mercadoria ainda não chegou'}: cobre o fornecedor ou mude a previsão.`,
      href: `/pedidos-compra/${pedido.id}`,
      setor: 'compras',
      telas: ['pedidos-compra'],
    })
  }
  for (const r of colecao(banco, 'recebimentosCompra')) {
    const pendencia = r.pendenciaFornecedor as { aberta?: boolean } | undefined
    if (!pendencia?.aberta) continue
    itens.push({
      id: `pendencia-fornecedor-${r.id}`,
      tipo: 'pendencia_fornecedor',
      urgencia: 'fila',
      titulo: `NF ${r.numeroNota ?? ''} · ${String(r.fornecedorNome ?? '')}`.trim(),
      descricao: 'Contagem aceita com diferença: falta resolver com o fornecedor e marcar a pendência como resolvida.',
      href: `/entrada-notas/${r.id}`,
      setor: 'compras',
      telas: ['entrada-notas', 'pedidos-compra'],
    })
  }
}

type RegraEntrada = { tipo: string; urgencia: ItemPendencia['urgencia']; descricao: string; setor: 'compras' | 'logistica' }
/** Nota de compra parada: a contagem é da logística (Contagens de entrada); o resto é de compras (Entrada de Notas). */
function regraDaEntrada(r: Registro): RegraEntrada | null {
  switch (String(r.status)) {
    case 'vinculo':
      if (r.canceladaNaSefazEm) return { tipo: 'recebimento_liberar', urgencia: 'fila', setor: 'compras', descricao: 'O fornecedor cancelou esta nota: recuse-a para tirá-la da lista.' }
      if (destinoDaNota(r).destino !== 'revenda') return { tipo: 'recebimento_liberar', urgencia: 'fila', setor: 'compras', descricao: 'Nota de compra para uso da empresa: resolva o que falta e confirme o recebimento.' }
      return r.aguardandoChegada
        ? { tipo: 'recebimento_liberar', urgencia: 'fila', setor: 'compras', descricao: 'Nota aguardando a chegada da mercadoria: quando chegar, libere para a contagem.' }
        : { tipo: 'recebimento_liberar', urgencia: 'fila', setor: 'compras', descricao: 'Nota importada: resolva o que falta e registre a chegada da mercadoria.' }
    case 'conferencia':
      return r.contagemOk
        ? { tipo: 'recebimento_baixar', urgencia: 'hoje', setor: 'compras', descricao: 'A contagem bateu com a nota: dê a baixa para a mercadoria entrar no estoque.' }
        : { tipo: 'recebimento_conferir', urgencia: 'hoje', setor: 'logistica', descricao: 'Mercadoria aguardando a contagem às cegas.' }
    case 'divergente':
      return { tipo: 'recebimento_divergente', urgencia: 'vencido', setor: 'compras', descricao: 'Contagem diferente da nota: recontar, resolver com o fornecedor ou gerar a nota de devolução.' }
    case 'devolucao':
      return { tipo: 'recebimento_foto_devolucao', urgencia: 'vencido', setor: 'compras', descricao: 'Falta anexar a foto da nota de devolução assinada pelo motorista para dar entrada.' }
    default:
      return null
  }
}

function logistica(banco: Banco, agora: Date, itens: PendenciaDoServidor[]) {
  for (const r of colecao(banco, 'recebimentosCompra')) {
    const regra = regraDaEntrada(r)
    if (!regra) continue
    const daLogistica = regra.setor === 'logistica'
    itens.push({
      id: `recebimento-${r.id}`,
      tipo: regra.tipo,
      urgencia: regra.urgencia,
      titulo: `NF ${r.numeroNota ?? ''} · ${String(r.fornecedorNome ?? '')}`.trim(),
      descricao: regra.descricao,
      href: daLogistica ? '/contagens' : `/entrada-notas/${r.id}`,
      setor: regra.setor,
      telas: [daLogistica ? 'contagens' : 'entrada-notas'],
    })
  }

  for (const d of colecao(banco, 'devolucoesVenda')) {
    if (d.status !== 'solicitada') continue
    itens.push({
      id: `devolucao-${d.id}`,
      tipo: 'devolucao_conferir',
      urgencia: 'hoje',
      titulo: `Devolução nº ${d.numero ?? ''} · ${String(d.clienteNome ?? '')}`.trim(),
      descricao: 'Aguardando o cliente entregar a mercadoria e a conferência na logística.',
      href: '/confirmar-devolucao',
      setor: 'logistica',
      telas: ['confirmar-devolucao'],
    })
  }

  const requisicoes = colecao(banco, 'requisicoes')
  const pedidos = pedidosDaLogistica(banco)

  // Item em falta na separação: o pedido não anda até o supervisor decidir.
  const faltasPorPedido = new Map<string, number>()
  for (const r of requisicoes) {
    if (r.tipoOperacao !== 'separacao' || r.status !== 'falta' || !r.pedidoVendaId) continue
    faltasPorPedido.set(String(r.pedidoVendaId), (faltasPorPedido.get(String(r.pedidoVendaId)) ?? 0) + 1)
  }
  for (const [pedidoId, quantidade] of faltasPorPedido) {
    const pedido = pedidos.find((p) => p.id === pedidoId)
    if (!pedido || pedido.status === 'cancelado') continue
    itens.push({
      id: `falta-separacao-${pedidoId}`,
      tipo: 'separacao_falta',
      urgencia: 'vencido',
      titulo: `Pedido nº ${pedido.numero ?? ''} · ${String(pedido.clienteNome ?? '').trim() || 'Cliente'}`,
      descricao: `${quantidade} item(ns) em falta na separação, aguardando a decisão do supervisor.`,
      href: '/painel-logistica#faltas',
      setor: 'logistica',
      telas: ['indicadores-separacao'],
    })
  }

  // Conferência da separação com divergência: recontar ou o supervisor liberar.
  for (const m of colecao(banco, 'missoesSeparacao')) {
    if ((m.conferencia as { status?: string } | null | undefined)?.status !== 'divergente') continue
    itens.push({
      id: `conferencia-divergente-${m.id}`,
      tipo: 'conferencia_divergente',
      urgencia: 'vencido',
      titulo: `Missão de separação nº ${m.numero ?? ''}`,
      descricao: 'A conferência encontrou divergência: recontar ou o supervisor liberar.',
      href: '/separacao/conferencia',
      setor: 'logistica',
      telas: ['separacao', 'indicadores-separacao'],
    })
  }

  // Entrega paga e sem data: a separação só sai no dia agendado, então sem data o pedido fica parado.
  for (const pedido of pedidos) {
    if (modalidadeDoPedido(pedido.prazoEntrega) !== 'entregar' || etapaDoPedido(pedido) !== 'aguardando_separacao') continue
    if ((pedido.agendamento as { data?: string } | undefined)?.data) continue
    itens.push({
      id: `entrega-sem-data-${pedido.id}`,
      tipo: 'entrega_sem_data',
      urgencia: 'hoje',
      titulo: `Pedido nº ${pedido.numero ?? ''} · ${String(pedido.clienteNome ?? '').trim() || 'Cliente'}`,
      descricao: 'Entrega paga e sem data agendada: agende para a separação sair.',
      href: '/entregas',
      setor: 'logistica',
      telas: ['entregas'],
    })
  }

  // Saída da avaria (fornecedor, perda ou volta para a venda) esperando o supervisor.
  const saidas = saidasAvariaPendentes(banco)
  if (saidas.length) {
    itens.push({
      id: 'saidas-avaria',
      tipo: 'saida_avaria',
      urgencia: 'hoje',
      titulo: `${saidas.length} saída(s) da avaria para decidir`,
      descricao: 'Alguém pediu para tirar mercadoria da avaria: aprove ou recuse em Estoque e endereços › Inventário.',
      href: '/saldos-endereco/inventario',
      setor: 'logistica',
      telas: ['saldos-endereco'],
    })
  }

  // Diferença de inventário esperando o supervisor aprovar o ajuste do estoque.
  const ajustes = ajustesInventarioPendentes(banco)
  if (ajustes.length) {
    itens.push({
      id: 'ajustes-inventario',
      tipo: 'ajuste_inventario',
      urgencia: 'hoje',
      titulo: `${ajustes.length} diferença(s) de inventário para decidir`,
      descricao: 'A contagem deu diferente do sistema: aprove o ajuste do estoque (perda ou sobra) em Estoque e endereços › Inventário.',
      href: '/saldos-endereco/inventario',
      setor: 'logistica',
      telas: ['saldos-endereco'],
    })
  }

  // Ordem sem destino não vai para o coletor: alguém precisa escolher o endereço.
  const semDestino = requisicoes.filter((r) => REQ_PARADAS.includes(String(r.status)) && !r.devolucaoId && faltaDestino(banco, r))
  if (semDestino.length) {
    itens.push({
      id: 'requisicao-sem-destino',
      tipo: 'guarda_parada',
      urgencia: 'hoje',
      titulo: `${semDestino.length} requisição(ões) sem endereço de destino`,
      descricao: `Ninguém consegue executar até o destino ser preenchido na ficha: nº ${semDestino.slice(0, 5).map((r) => r.numero).join(', nº ')}${semDestino.length > 5 ? ' e outras' : ''}.`,
      href: '/requisicoes',
      setor: 'logistica',
      telas: ['requisicoes'],
    })
  }

  // Guarda parada além do alerta de Configurações › Logística.
  const paradas = recebimentoParado(banco, agora).guardas
  if (paradas.length) {
    const maisAntiga = paradas.reduce((m, r) => (String(r.createdAt) < m ? String(r.createdAt) : m), String(paradas[0].createdAt))
    const horas = Math.floor((agora.getTime() - new Date(maisAntiga).getTime()) / HORA_MS)
    itens.push({
      id: 'guarda-parada',
      tipo: 'guarda_parada',
      urgencia: horas >= 48 ? 'vencido' : 'hoje',
      titulo: `${paradas.length} ordem(ns) de guarda parada(s)`,
      descricao: `Mercadoria recebida esperando ser guardada; a mais antiga há ${horas >= 48 ? `${Math.floor(horas / 24)} dias` : `${horas} horas`}.`,
      href: '/guardar-mercadorias',
      setor: 'logistica',
      telas: ['guardar-mercadorias', 'requisicoes'],
    })
  }

  // Picking abaixo do mínimo (só o que ainda não tem reposição a caminho).
  const saldo = new Map<string, number>()
  for (const s of colecao(banco, 'saldosEndereco')) saldo.set(`${s.produtoId}|${normalizarCodigo(s.endereco)}`, Number(s.quantidade) || 0)
  const emReposicao = new Set(
    requisicoes
      .filter((r) => r.tipoOperacao === 'reposicao' && [...REQ_PARADAS, 'em_execucao', 'pausada'].includes(String(r.status)))
      .map((r) => `${r.produtoId}|${normalizarCodigo(r.destinoCodigo)}`)
  )
  let abaixo = 0
  let semReposicao = 0
  for (const produto of colecao(banco, 'produtos')) {
    for (const c of pickingsDoProduto(produto)) {
      if (!c.minimo) continue
      const chave = `${produto.id}|${normalizarCodigo(c.endereco)}`
      // Produto que ainda não controla endereço não tem saldo lançado: não é pendência de picking.
      if (!saldo.has(chave) || (saldo.get(chave) ?? 0) >= c.minimo) continue
      abaixo++
      if (!emReposicao.has(chave)) semReposicao++
    }
  }
  if (abaixo) {
    itens.push({
      id: 'picking-abaixo-do-minimo',
      tipo: 'picking_minimo',
      urgencia: semReposicao ? 'hoje' : 'fila',
      titulo: `${abaixo} picking(s) abaixo do mínimo`,
      descricao: semReposicao
        ? `${semReposicao} sem reposição a caminho: gere as reposições em Estoque e endereços › Onde está.`
        : 'Todos já têm reposição a caminho: falta executar as ordens.',
      href: semReposicao ? '/saldos-endereco' : '/requisicoes',
      setor: 'logistica',
      telas: ['saldos-endereco', 'requisicoes'],
    })
  }

  const vencidas = planoCiclico(banco, agora).filter((l) => l.vencido && !l.contagemAberta).length
  if (vencidas) {
    itens.push({
      id: 'contagem-ciclica-vencida',
      tipo: 'contagem_ciclica',
      urgencia: 'semana',
      titulo: `${vencidas} endereço(s) com contagem cíclica vencida`,
      descricao: 'Gere as contagens às cegas em Estoque e endereços › Inventário.',
      href: '/saldos-endereco/inventario',
      setor: 'logistica',
      telas: ['saldos-endereco'],
    })
  }
}

function fiscal(banco: Banco, itens: PendenciaDoServidor[]) {
  for (const nota of colecao(banco, 'notasFiscais')) {
    const sefaz = nota.sefaz as { status?: string; mensagem?: string } | undefined
    if (nota.status !== 'gerada' || (sefaz?.status !== 'rejeitada' && sefaz?.status !== 'erro_envio')) continue
    itens.push({
      id: `nota-${nota.id}`,
      tipo: sefaz.status === 'rejeitada' ? 'nota_rejeitada' : 'nota_erro_envio',
      urgencia: 'vencido',
      titulo: `Nota nº ${nota.numero ?? ''} · ${String((nota.destinatario as { nome?: string } | undefined)?.nome ?? '')}`.trim(),
      descricao: String(sefaz.mensagem ?? '').slice(0, 200) || (sefaz.status === 'rejeitada' ? 'Rejeitada pela SEFAZ.' : 'Não foi enviada à SEFAZ.'),
      href: '/notas-fiscais/emissao',
      setor: 'fiscal',
      telas: ['emissao-nf'],
    })
  }
}

const ORDEM_URGENCIA = { vencido: 0, hoje: 1, semana: 2, fila: 3 } as const

export function calcularPendencias(banco: Banco, agora = new Date()): PendenciaDoServidor[] {
  const hoje = dataLocal(agora)
  const em7Dias = dataLocal(new Date(agora.getTime() + 7 * 24 * HORA_MS))
  const itens: PendenciaDoServidor[] = []
  financeiro(banco, hoje, em7Dias, itens)
  recorrencias(banco, agora, itens)
  fretes(banco, itens)
  servicos(banco, itens)
  vendas(banco, hoje, agora, itens)
  compras(banco, hoje, itens)
  rh(banco, itens)
  logistica(banco, agora, itens)
  fiscal(banco, itens)
  return itens.sort((a, b) => ORDEM_URGENCIA[a.urgencia] - ORDEM_URGENCIA[b.urgencia])
}

/** Só o que a pessoa pode tratar: administrador vê tudo; os demais, os itens das telas que têm. */
export function pendenciasDaPessoa(itens: PendenciaDoServidor[], perfil: { ehAdmin: boolean; paginas: string[] }, setor?: string | null): PendenciaDoServidor[] {
  return itens.filter((i) => (perfil.ehAdmin || i.telas.some((t) => perfil.paginas.includes(t))) && (!setor || i.setor === setor))
}

/** Resumo para o sino e para os filtros da tela: total, por tipo e por setor. */
export function resumirPendencias(itens: PendenciaDoServidor[]) {
  const porTipo: Record<string, number> = {}
  const porSetor: Record<string, number> = {}
  for (const p of itens) {
    porTipo[p.tipo] = (porTipo[p.tipo] ?? 0) + 1
    porSetor[p.setor] = (porSetor[p.setor] ?? 0) + 1
  }
  return { total: itens.length, porTipo, porSetor }
}
