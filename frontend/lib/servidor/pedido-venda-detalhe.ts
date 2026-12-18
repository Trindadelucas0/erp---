/**
 * Detalhe do pedido de venda para a tela (GET /pedidos-venda/:id/detalhe).
 *
 * Junta o que está espalhado (pagamento, nota, separação, entrega, devoluções) numa visão só e
 * devolve apenas os campos escolhidos aqui: custo, margem e comissão NÃO saem por este caminho.
 */
import { ROTULO_STATUS_DEVOLUCAO, statusDaDevolucao, type DevolucaoVenda } from '@/lib/devolucoes'
import { rotuloForma } from '@/lib/financeiro/condicoes-pagamento'
import { ROTULO_ETAPA, ROTULO_MODALIDADE, etapaDoPedido, modalidadeDoPedido, type EtapaLogistica, type ModalidadeEntrega } from '@/lib/logistica'
import { ROTULO_STATUS_MISSAO, type MissaoRegistro } from '@/lib/missoes-separacao'
import { ROTULO_STATUS_SEFAZ, type NotaFiscal } from '@/lib/notas-fiscais'
import { rotuloCondicaoPagamento } from '@/lib/receber-pagamento-orcamento'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { partesDoPedido } from '@/lib/servidor/partes-pedido'

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj | null => (v && typeof v === 'object' ? (v as Obj) : null)
const txt = (v: unknown): string | null => {
  const s = v === null || v === undefined ? '' : String(v).trim()
  return s || null
}
const num = (v: unknown) => Number(v) || 0
const arred = (v: number) => Math.round(v * 1000) / 1000

export type EtapaDoAndamento = { chave: 'pagamento' | 'nota' | 'separacao' | 'saida' | 'entregue'; rotulo: string; situacao: 'feita' | 'atual' | 'pendente'; em: string | null; detalhe: string }
export type EventoDoPedido = { em: string; texto: string }

export type DetalhePedidoVenda = {
  id: string
  numero: string
  data: string
  criadoEm: string | null
  etapa: EtapaLogistica
  etapaRotulo: string
  orcamentoNumero: string | null
  modalidade: ModalidadeEntrega
  modalidadeRotulo: string
  /** Onde está o material, em uma frase. */
  material: string
  avisoLogistica: string | null
  /** Pedido com mais de um tipo de entrega: uma linha por tipo. Vazio no pedido comum. */
  partes: {
    id: string
    rotulo: string
    etapa: EtapaLogistica
    etapaRotulo: string
    material: string
    quantidadeItens: number
    total: number
    notaNumero: number | null
    notaQuando: string
    agendadaPara: string | null
    retirarAte: string | null
    saidaEm: string | null
    entregueEm: string | null
    aviso: string | null
    paraNota: {
      id: string
      numero: string
      prazoEntrega: string | null
      status: string | null
      pagamento: { recebidoEm: string } | null
      saidaEstoque: { em: string; por?: string } | null
      notaFiscal: { id: string; numero: number } | null
      temSeparacao: boolean
      retirarAte: string | null
      estoqueBaixado: boolean
      retiradaSolicitadaEm: string | null
      retiradaLiberada: { em: string; por: string } | null
      devolvidoPorPrazo: { em: string; devolucaoNumero?: string | number; credito?: { codigo?: string; valor?: number } | null } | null
    }
  }[]
  observacoes: string | null
  cancelamento: { em: string | null; por: string | null; motivo: string | null } | null
  cliente: { nome: string; documento: string | null; telefone: string | null; email: string | null; cidade: string | null }
  vendedor: string | null
  condicao: { nome: string | null; formas: string[]; parcelasCredito: number | null; boleto: string | null }
  desconto: { liberadoPor: string | null; percentual: number | null } | null
  pagamento: {
    pago: boolean
    forma: string | null
    partes: { forma: string; valor: number }[]
    valorRecebido: number | null
    troco: number
    recebidoEm: string | null
    recebidoPor: string | null
    onde: string | null
    cartao: string | null
    numeroParcelas: number | null
    observacao: string | null
    parcelas: { numero: number; vencimento: string; valor: number }[]
  }
  nota: { numero: number; serie: string; situacao: string; cancelada: boolean; emitidaEm: string | null; chave: string | null; valor: number; ambiente: string | null } | null
  separacao: {
    concluidaEm: string | null
    concluidaPor: string | null
    missoes: {
      numero: number
      situacao: string
      responsavel: string | null
      aceitaEm: string | null
      concluidaEm: string | null
      volumes: number | null
      area: string | null
      caixa: string | null
      conferidoPor: string | null
      conferidoEm: string | null
      faltas: { produto: string; pedida: number; separada: number; motivo: string }[]
    }[]
  }
  entrega: {
    agendadaPara: string | null
    periodo: string | null
    retirarAte: string | null
    saidaEm: string | null
    saidaPor: string | null
    entregador: string | null
    saiuParaEntregaEm: string | null
    entregueEm: string | null
    confirmadoPor: string | null
    recebidoPor: string | null
  }
  itens: { id: string; codigo: string; descricao: string; marca: string | null; unidade: string; quantidade: number; separado: number | null; devolvido: number; precoUnitario: number; percentualDesconto: number; valorSt: number; total: number }[]
  totais: { produtos: number; frete: number; st: number; total: number }
  devolucoes: { id: string; numero: string; data: string; situacao: string; total: number; motivo: string | null }[]
  andamento: EtapaDoAndamento[]
  historico: EventoDoPedido[]
}

const ROTULO_PERIODO: Record<string, string> = { manha: 'manhã', tarde: 'tarde' }

function montarAndamento(d: Omit<DetalhePedidoVenda, 'andamento' | 'historico'>): EtapaDoAndamento[] {
  const retirada = d.modalidade !== 'entregar'
  const semSeparacao = !d.separacao.missoes.length && !d.separacao.concluidaEm
  const feitos = {
    pagamento: d.pagamento.pago,
    nota: !!d.nota && !d.nota.cancelada,
    separacao: !!d.separacao.concluidaEm || ['separado', 'saiu_para_entrega', 'entregue'].includes(d.etapa),
    saida: !!d.entrega.saidaEm,
    entregue: d.etapa === 'entregue',
  }
  const ultimaMissao = d.separacao.missoes[d.separacao.missoes.length - 1]
  const linhas: Omit<EtapaDoAndamento, 'situacao'>[] = [
    { chave: 'pagamento', rotulo: 'Pagamento', em: d.pagamento.recebidoEm, detalhe: d.pagamento.pago ? `Recebido${d.pagamento.recebidoPor ? ` por ${d.pagamento.recebidoPor}` : ''}${d.pagamento.onde ? ` (${d.pagamento.onde})` : ''}` : 'Aguardando o cliente pagar' },
    { chave: 'nota', rotulo: 'Nota fiscal', em: d.nota?.emitidaEm ?? null, detalhe: d.nota ? `NF-e nº ${d.nota.numero} · ${d.nota.situacao}` : (d.modalidade === 'no_ato' ? d.pagamento.pago : !!d.entrega.saidaEm) ? 'Ainda não emitida' : d.modalidade === 'no_ato' ? 'Sai no pagamento' : 'Sai na saída do estoque' },
    {
      chave: 'separacao',
      rotulo: 'Separação',
      em: d.separacao.concluidaEm ?? ultimaMissao?.concluidaEm ?? null,
      detalhe: feitos.separacao
        ? [d.separacao.concluidaPor ?? ultimaMissao?.responsavel, ultimaMissao?.volumes ? `${ultimaMissao.volumes} volume(s)` : null, ultimaMissao?.area].filter(Boolean).join(' · ') || 'Concluída'
        : semSeparacao
          ? 'Ainda não começou'
          : ultimaMissao
            ? `${ultimaMissao.situacao}${ultimaMissao.responsavel ? ` · ${ultimaMissao.responsavel}` : ''}`
            : 'Na fila',
    },
    {
      chave: 'saida',
      rotulo: retirada ? 'Saída do estoque' : 'Saiu para entrega',
      em: d.entrega.saiuParaEntregaEm ?? d.entrega.saidaEm,
      detalhe: feitos.saida ? (d.entrega.entregador ? `Com ${d.entrega.entregador}` : d.entrega.saidaPor ? `Registrada por ${d.entrega.saidaPor}` : 'Registrada') : 'Ainda no estoque',
    },
    {
      chave: 'entregue',
      rotulo: retirada ? 'Retirado pelo cliente' : 'Entregue',
      em: d.entrega.entregueEm,
      detalhe: feitos.entregue ? (d.entrega.recebidoPor ? `Recebido por ${d.entrega.recebidoPor}` : d.entrega.confirmadoPor ? `Confirmado por ${d.entrega.confirmadoPor}` : 'Confirmado') : 'Aguardando confirmação',
    },
  ]
  const parado = d.etapa === 'cancelado' || d.etapa === 'devolvido'
  const primeiraPendente = linhas.findIndex((l) => !feitos[l.chave])
  return linhas.map((l, i) => ({ ...l, situacao: feitos[l.chave] ? 'feita' : !parado && i === primeiraPendente ? 'atual' : 'pendente' }))
}

function materialEmUmaFrase(etapa: EtapaLogistica, modalidade: ModalidadeEntrega): string {
  switch (etapa) {
    case 'aguardando_pagamento':
      return 'Reservado no estoque, aguardando o pagamento'
    case 'aguardando_separacao':
      return 'No estoque, aguardando a separação'
    case 'em_separacao':
      return 'Sendo separado'
    case 'separado':
      return modalidade === 'entregar' ? 'Separado, aguardando sair para a entrega' : 'Separado, aguardando o cliente retirar'
    case 'saiu_para_entrega':
      return 'A caminho do cliente'
    case 'entregue':
      return modalidade === 'entregar' ? 'Entregue ao cliente' : 'Retirado pelo cliente'
    case 'devolvido':
      return 'Devolvido'
    case 'cancelado':
      return 'Pedido cancelado'
  }
}

export function detalheDoPedidoVenda(banco: Banco, pedido: Registro): DetalhePedidoVenda {
  const id = String(pedido.id)
  const etapa = etapaDoPedido(pedido)
  const modalidade = modalidadeDoPedido(pedido.prazoEntrega)
  const cliente = colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId)
  const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === pedido.orcamentoId)
  // Mesmo critério das vendas: o vendedor do pedido ou, sem ele, o dono do orçamento (funcionário ou usuário).
  const vendedorId = pedido.vendedorId || orcamento?.vendedorId || orcamento?.criadoPor
  const vendedor = vendedorId ? (colecao(banco, 'funcionarios').find((f) => f.id === vendedorId) ?? colecao(banco, 'usuarios').find((u) => u.id === vendedorId)) : undefined
  const liberado = obj(orcamento?.descontoLiberado)

  const pg = obj(pedido.pagamento)
  const partes = Array.isArray(pg?.partes) ? (pg.partes as Obj[]).map((p) => ({ forma: rotuloForma(String(p.forma ?? '')), valor: num(p.valor) })) : []
  const formaBruta = txt(pg?.forma)
  const origem = txt(pg?.origem)

  const notaRef = obj(pedido.notaFiscal)
  const nota = notaRef ? (colecao(banco, 'notasFiscais') as unknown as NotaFiscal[]).find((n) => n.id === notaRef.id) : undefined

  // Pedido com mais de um tipo de entrega: separação e saída acontecem nas partes.
  const partesDoPedidoVenda = partesDoPedido(banco, pedido)
  const idsLogistica = new Set([id, ...partesDoPedidoVenda.map((p) => String(p.id))])
  const missoes = (colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[])
    .filter((m) => m.status !== 'cancelada' && (idsLogistica.has(String(m.pedidoVendaId)) || (m.pedidos ?? []).some((p) => idsLogistica.has(String(p.id)))))
    .sort((a, b) => Number(a.numero) - Number(b.numero))
  const sep = obj(pedido.separacao)
  const requisicoes = colecao(banco, 'requisicoes').filter((r) => idsLogistica.has(String(r.pedidoVendaId)) && r.tipoOperacao === 'separacao' && r.status !== 'cancelada')
  const idsDoPedido = new Set(requisicoes.map((r) => String(r.id)))

  const devolucoes = (colecao(banco, 'devolucoesVenda') as unknown as DevolucaoVenda[]).filter((d) => d.pedidoId === id)
  const devolvidoPorItem = new Map<string, number>()
  for (const d of devolucoes) {
    if (statusDaDevolucao(d) === 'cancelada') continue
    for (const i of d.itens ?? []) devolvidoPorItem.set(String(i.itemId), arred((devolvidoPorItem.get(String(i.itemId)) ?? 0) + num(i.quantidade)))
  }

  const itensDoPedido = Array.isArray(pedido.itens) ? (pedido.itens as Obj[]) : []
  const itens = itensDoPedido.map((i) => {
    const doItem = requisicoes.filter((r) => i.produtoId && r.produtoId === i.produtoId)
    return {
      id: String(i.id ?? ''),
      codigo: String(i.codigo ?? ''),
      descricao: String(i.descricao ?? ''),
      marca: txt(i.marca),
      unidade: String(i.unidade ?? 'UN'),
      quantidade: num(i.quantidade),
      separado: doItem.length ? arred(doItem.reduce((s, r) => s + num(r.qtdExecutada), 0)) : null,
      devolvido: devolvidoPorItem.get(String(i.id ?? '')) ?? 0,
      precoUnitario: num(i.precoUnitario),
      percentualDesconto: num(i.percentualDesconto),
      valorSt: num(i.valorSt),
      total: num(i.total),
    }
  })

  const ent = obj(pedido.entrega)
  const saida = obj(pedido.saidaEstoque)
  const agenda = obj(pedido.agendamento)
  const cancel = obj(pedido.cancelamento)
  const frete = num(pedido.valorFrete)
  const total = num(pedido.total)
  const st = num(pedido.totalSt)

  const base: Omit<DetalhePedidoVenda, 'andamento' | 'historico'> = {
    id,
    numero: String(pedido.numero ?? ''),
    data: String(pedido.data ?? ''),
    criadoEm: txt(pedido.createdAt),
    etapa,
    etapaRotulo: ROTULO_ETAPA[etapa],
    orcamentoNumero: txt(pedido.orcamentoNumero),
    modalidade,
    modalidadeRotulo: partesDoPedidoVenda.length ? partesDoPedidoVenda.map((p) => String(p.parteRotulo ?? '')).join(' + ') : ROTULO_MODALIDADE[modalidade],
    material:
      partesDoPedidoVenda.length && !['aguardando_pagamento', 'cancelado', 'devolvido', 'entregue'].includes(etapa)
        ? 'Cada tipo de entrega no seu passo (veja "Tipos de entrega deste pedido")'
        : materialEmUmaFrase(etapa, modalidade),
    avisoLogistica: txt(pedido.avisoLogistica),
    partes: partesDoPedidoVenda.map((p) => {
      const etapaParte = etapaDoPedido(p)
      const modalidadeParte = modalidadeDoPedido(p.prazoEntrega)
      const notaParte = obj(p.notaFiscal)
      const entParte = obj(p.entrega)
      const agendaParte = obj(p.agendamento)
      return {
        id: String(p.id),
        rotulo: String(p.parteRotulo ?? ''),
        etapa: etapaParte,
        etapaRotulo: ROTULO_ETAPA[etapaParte],
        material: materialEmUmaFrase(etapaParte, modalidadeParte),
        quantidadeItens: Array.isArray(p.itens) ? p.itens.length : 0,
        total: num(p.total),
        notaNumero: notaParte?.numero != null ? num(notaParte.numero) : null,
        notaQuando: modalidadeParte === 'no_ato' ? 'no pagamento' : 'na saída do estoque',
        agendadaPara: txt(agendaParte?.data) ?? txt(p.dataEntrega),
        retirarAte: txt(p.retirarAte),
        saidaEm: txt(obj(p.saidaEstoque)?.em),
        entregueEm: txt(entParte?.entregueEm),
        aviso: txt(p.avisoLogistica),
        // O que o card "Nota fiscal" precisa para mostrar a nota e registrar a saída desta parte.
        paraNota: {
          id: String(p.id),
          numero: String(p.numero ?? ''),
          prazoEntrega: txt(p.prazoEntrega),
          status: txt(p.status),
          pagamento: obj(p.pagamento)?.recebidoEm ? { recebidoEm: String(obj(p.pagamento)!.recebidoEm) } : null,
          saidaEstoque: obj(p.saidaEstoque)?.em ? { em: String(obj(p.saidaEstoque)!.em), por: txt(obj(p.saidaEstoque)!.por) ?? undefined } : null,
          notaFiscal: notaParte?.id ? { id: String(notaParte.id), numero: num(notaParte.numero) } : null,
          temSeparacao: requisicoes.some((r) => r.pedidoVendaId === p.id),
          // Prazo de retirada (só a parte "A retirar" tem).
          retirarAte: txt(p.retirarAte),
          estoqueBaixado: !!p.estoqueBaixado,
          retiradaSolicitadaEm: txt(p.retiradaSolicitadaEm),
          retiradaLiberada: (obj(p.retiradaLiberada) as { em: string; por: string } | null) ?? null,
          devolvidoPorPrazo: (obj(p.devolvidoPorPrazo) as { em: string; devolucaoNumero?: string | number; credito?: { codigo?: string; valor?: number } | null } | null) ?? null,
        },
      }
    }),
    observacoes: txt(pedido.observacoes),
    cancelamento: cancel ? { em: txt(cancel.em), por: txt(cancel.por), motivo: txt(cancel.motivo) } : null,
    cliente: {
      nome: String(pedido.clienteNome ?? cliente?.nome ?? ''),
      documento: txt(cliente?.cnpj) ?? txt(cliente?.cpf) ?? txt(pedido.clienteDocumento),
      telefone: txt(cliente?.celular) ?? txt(cliente?.telefone),
      email: txt(cliente?.email),
      cidade: cliente?.cidade ? [cliente.cidade, cliente.estado].filter(Boolean).join('/') : null,
    },
    vendedor: txt(vendedor?.nome) ?? txt(vendedor?.name),
    condicao: {
      nome: txt(pedido.condicaoPagamentoNome) ?? (pedido.condicaoPagamento ? rotuloCondicaoPagamento(String(pedido.condicaoPagamento)) : null),
      formas: (Array.isArray(pedido.formasPagamento) ? (pedido.formasPagamento as unknown[]) : []).map((f) => rotuloForma(String(f))),
      parcelasCredito: pedido.parcelasCredito ? num(pedido.parcelasCredito) : null,
      boleto: pedido.parametroBoletoNome
        ? `${String(pedido.parametroBoletoNome)}${Array.isArray(pedido.prazosBoleto) && pedido.prazosBoleto.length ? ` · ${(pedido.prazosBoleto as unknown[]).join('/')} dias` : ''}`
        : null,
    },
    desconto: liberado ? { liberadoPor: txt(liberado.nome), percentual: liberado.percentual != null ? num(liberado.percentual) : null } : null,
    pagamento: {
      pago: !!pg && etapa !== 'aguardando_pagamento',
      forma: formaBruta ? formaBruta.split('+').map(rotuloForma).join(' + ') : null,
      partes,
      valorRecebido: pg && pg.valorRecebido != null ? num(pg.valorRecebido) : null,
      troco: num(pg?.troco),
      recebidoEm: txt(pg?.recebidoEm),
      recebidoPor: txt(pg?.recebidoPor),
      onde: origem === 'vendedor' ? 'com o vendedor' : origem === 'caixa' ? 'no caixa' : null,
      cartao: txt(pg?.cartaoNome),
      numeroParcelas: pg?.numeroParcelas ? num(pg.numeroParcelas) : null,
      observacao: txt(pg?.observacao),
      parcelas: (Array.isArray(pedido.parcelasPagamento) ? (pedido.parcelasPagamento as Obj[]) : []).map((p) => ({ numero: num(p.numero), vencimento: String(p.vencimento ?? ''), valor: num(p.valor) })),
    },
    nota: nota
      ? {
          numero: nota.numero,
          serie: String(nota.serie ?? ''),
          situacao: nota.status === 'cancelada' ? 'Cancelada' : nota.sefaz ? ROTULO_STATUS_SEFAZ[nota.sefaz.status] ?? 'Gerada' : 'Gerada (não enviada à SEFAZ)',
          cancelada: nota.status === 'cancelada',
          emitidaEm: txt(nota.createdAt),
          chave: txt(nota.sefaz?.chave),
          valor: num(nota.totais?.valorNota),
          ambiente: nota.sefaz?.ambiente === 'homologacao' ? 'Homologação (teste, sem valor fiscal)' : nota.sefaz?.ambiente === 'producao' ? 'Produção' : null,
        }
      : null,
    separacao: {
      concluidaEm: txt(sep?.concluidaEm),
      concluidaPor: txt(sep?.por),
      missoes: missoes.map((m) => ({
        numero: Number(m.numero),
        situacao: ROTULO_STATUS_MISSAO[m.status] ?? String(m.status),
        responsavel: txt(m.responsavelNome),
        aceitaEm: txt(m.aceitaEm),
        concluidaEm: txt(m.concluidaEm),
        volumes: sep?.missaoNumero === m.numero && sep?.volumes != null ? num(sep.volumes) : m.volumes ?? null,
        area: (sep?.missaoNumero === m.numero ? txt(sep?.areaExpedicao) : null) ?? txt(m.areaExpedicao),
        caixa: sep?.missaoNumero === m.numero ? txt(sep?.caixa) : null,
        conferidoPor: m.conferencia?.finalizadaEm ? txt(m.conferencia.conferenteNome) : null,
        conferidoEm: txt(m.conferencia?.finalizadaEm),
        // Missão em lote: só as faltas dos itens deste pedido.
        faltas: (m.faltas ?? [])
          .filter((f) => idsDoPedido.has(String(f.requisicaoId)))
          .map((f) => ({ produto: f.produtoNome, pedida: num(f.pedida), separada: num(f.separada), motivo: f.motivo })),
      })),
    },
    entrega: {
      agendadaPara: txt(agenda?.data) ?? txt(pedido.dataEntrega),
      periodo: ROTULO_PERIODO[String(agenda?.periodo ?? pedido.periodoEntrega ?? '')] ?? null,
      retirarAte: txt(pedido.retirarAte),
      saidaEm: txt(saida?.em),
      saidaPor: txt(saida?.por),
      entregador: txt(ent?.entregadorNome),
      saiuParaEntregaEm: txt(ent?.saiuEm),
      entregueEm: txt(ent?.entregueEm),
      confirmadoPor: txt(ent?.confirmadoPor),
      recebidoPor: txt(ent?.recebidoPor),
    },
    itens,
    totais: { produtos: Math.round((total - frete) * 100) / 100, frete, st, total },
    devolucoes: devolucoes.map((d) => ({
      id: String(d.id),
      numero: String(d.numero),
      data: String(d.data ?? ''),
      situacao: ROTULO_STATUS_DEVOLUCAO[statusDaDevolucao(d)],
      total: num(d.total),
      motivo: txt(d.motivo),
    })),
  }

  const historico: EventoDoPedido[] = []
  const evento = (em: string | null | undefined, texto: string) => {
    if (em) historico.push({ em, texto })
  }
  evento(base.criadoEm, `Pedido gerado${base.vendedor ? ` pela venda de ${base.vendedor}` : ''}${base.orcamentoNumero ? `, a partir do orçamento nº ${base.orcamentoNumero}` : ''}.`)
  evento(base.pagamento.recebidoEm, `Pagamento recebido${base.pagamento.onde ? ` ${base.pagamento.onde}` : ''}${base.pagamento.recebidoPor ? ` por ${base.pagamento.recebidoPor}` : ''}${base.pagamento.forma ? ` (${base.pagamento.forma})` : ''}.`)
  if (base.nota) evento(base.nota.emitidaEm, `Nota fiscal nº ${base.nota.numero} gerada${nota?.geradaPor ? ` por ${nota.geradaPor}` : ''}.`)
  if (nota?.sefaz && nota.sefaz.status !== 'pendente') evento(nota.sefaz.atualizadaEm, `SEFAZ: nota nº ${nota.numero} — ${ROTULO_STATUS_SEFAZ[nota.sefaz.status] ?? nota.sefaz.status}.`)
  for (const m of base.separacao.missoes) {
    evento(m.aceitaEm, `Separação iniciada${m.responsavel ? ` por ${m.responsavel}` : ''} (missão nº ${m.numero}).`)
    evento(m.concluidaEm, `Separação concluída${m.responsavel ? ` por ${m.responsavel}` : ''}${m.volumes ? `, ${m.volumes} volume(s)` : ''}${m.area ? `, ${m.area}` : ''}.`)
    evento(m.conferidoEm, `Conferência concluída${m.conferidoPor ? ` por ${m.conferidoPor}` : ''}.`)
  }
  if (!base.separacao.missoes.some((m) => m.concluidaEm)) evento(base.separacao.concluidaEm, `Separação concluída${base.separacao.concluidaPor ? ` por ${base.separacao.concluidaPor}` : ''}.`)
  if (agenda) evento(txt(agenda.em), `Entrega agendada para ${String(agenda.data ?? '').split('-').reverse().join('/')}${agenda.por ? ` — ${String(agenda.por)}` : ''}.`)
  if (base.entrega.saiuParaEntregaEm) evento(base.entrega.saiuParaEntregaEm, `Saiu para entrega${base.entrega.entregador ? ` com ${base.entrega.entregador}` : ''}${base.entrega.saidaPor ? ` — registrado por ${base.entrega.saidaPor}` : ''}.`)
  else evento(base.entrega.saidaEm, `Saída do estoque registrada${base.entrega.saidaPor ? ` por ${base.entrega.saidaPor}` : ''}.`)
  evento(base.entrega.entregueEm, `${modalidade === 'entregar' ? 'Entrega confirmada' : 'Retirada confirmada'}${base.entrega.confirmadoPor ? ` por ${base.entrega.confirmadoPor}` : ''}${base.entrega.recebidoPor ? `; recebido por ${base.entrega.recebidoPor}` : ''}.`)
  const liberada = obj(pedido.retiradaLiberada)
  if (liberada) evento(txt(liberada.em), `Retirada fora do prazo liberada${liberada.por ? ` por ${String(liberada.por)}` : ''}.`)
  const porPrazo = obj(pedido.devolvidoPorPrazo)
  if (porPrazo) evento(txt(porPrazo.em), 'Pedido devolvido automaticamente: o prazo de retirada venceu.')
  for (const d of devolucoes) evento(txt(d.createdAt) ?? (d.data ? `${d.data}T12:00:00` : null), `Devolução nº ${d.numero} registrada${d.registradoPor ? ` por ${d.registradoPor}` : ''} (${ROTULO_STATUS_DEVOLUCAO[statusDaDevolucao(d)]}).`)
  if (base.cancelamento) evento(base.cancelamento.em, `Pedido cancelado${base.cancelamento.por ? ` por ${base.cancelamento.por}` : ''}${base.cancelamento.motivo ? `: ${base.cancelamento.motivo}` : ''}.`)
  historico.sort((a, b) => b.em.localeCompare(a.em))

  return { ...base, andamento: montarAndamento(base), historico }
}

/**
 * Pedido de venda como sai para a tela: sem o custo dos itens (segredo do negócio).
 * O custo continua gravado no pedido; relatórios e comissão leem direto do banco, no servidor.
 */
export function pedidoSemCusto(pedido: Registro): Registro {
  if (!Array.isArray(pedido.itens)) return pedido
  return {
    ...pedido,
    itens: (pedido.itens as Obj[]).map((item) => {
      if (!item || typeof item !== 'object' || !('precoCusto' in item)) return item
      const copia = { ...item }
      delete copia.precoCusto
      return copia
    }),
  }
}
