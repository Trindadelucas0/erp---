import { telefoneWhatsApp } from '@/lib/compartilhar-orcamento'
import { mascaraTelefone } from '@/lib/documentos'
import type { DocumentoOrcamento, TelefoneEnvio } from '@/lib/orcamento-documento'
import {
  OPCOES_CONDICAO_PAGAMENTO,
  OPCOES_TIPO_ENTREGA,
  itemNaCondicao,
  itemOrcamentoVazio,
  resumirOrcamento,
  rotuloTipoEntrega,
  tipoEntregaDoItem,
  tiposDeEntregaDoOrcamento,
  totalLinha,
  type ItemOrcamentoLayout,
} from '@/lib/orcamento-layout'
import { exigeAgendamento, rotuloAgendamento } from '@/lib/entrega-agendada'
import { colecao, type Banco, type Registro } from './banco-json'
import { clientePorDocumento, documentoDoOrcamento } from './credito-cliente'

const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : typeof v === 'number' ? String(v) : '')
const numero = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

function juntar(partes: unknown[], separador = ', ') {
  return partes.map(texto).filter(Boolean).join(separador)
}

function itensDoOrcamento(orcamento: Registro): ItemOrcamentoLayout[] {
  const itens = Array.isArray(orcamento.itens) ? (orcamento.itens as Record<string, unknown>[]) : []
  return itens.map((i, indice) => ({
    ...itemOrcamentoVazio(texto(i.id) || String(indice)),
    codigo: texto(i.codigo),
    descricao: texto(i.descricao),
    marca: texto(i.marca),
    quantidade: numero(i.quantidade),
    unidade: texto(i.unidade) || 'UN',
    precoUnitario: numero(i.precoUnitario),
    percentualDesconto: numero(i.percentualDesconto),
    valorSt: numero(i.valorSt),
    tipoEntrega: texto(i.tipoEntrega) || undefined,
  }))
}

function rotuloCondicao(orcamento: Registro): string {
  const base =
    texto(orcamento.condicaoPagamentoNome) ||
    OPCOES_CONDICAO_PAGAMENTO.find((o) => o.value === orcamento.condicaoPagamento)?.label ||
    texto(orcamento.condicaoPagamento)
  const prazos = Array.isArray(orcamento.prazosBoleto) ? (orcamento.prazosBoleto as unknown[]).map(numero).filter((p) => p > 0) : []
  if (orcamento.condicaoPagamento === 'boleto' && prazos.length) return `${base || 'Boleto'} — ${prazos.join('/')} dias`
  const parcelas = numero(orcamento.parcelasEscolhidas ?? orcamento.parcelasCredito)
  if (orcamento.condicaoPagamento === 'cartao_credito' && parcelas > 0) return `${base || 'Cartão de Crédito'} — ${parcelas}x`
  return base || 'A combinar'
}

/** Documento do orçamento que o cliente vê (impressão e link do WhatsApp). */
export function montarDocumentoOrcamento(banco: Banco, orcamento: Registro): DocumentoOrcamento {
  const empresa = colecao(banco, 'empresas').find((e) => e.active !== false) ?? ({} as Registro)
  // O vendedor é um funcionário; "usuarios" só tem os logins antigos.
  const vendedor =
    colecao(banco, 'funcionarios').find((f) => f.id === orcamento.vendedorId) ?? colecao(banco, 'usuarios').find((u) => u.id === orcamento.vendedorId)
  const ajuste = numero(orcamento.ajusteCondicaoPercentual)
  const itens = itensDoOrcamento(orcamento).filter((i) => i.codigo || i.descricao)
  const resumo = resumirOrcamento({
    itens,
    descontoTotal: numero(orcamento.descontoTotal),
    valorFrete: numero(orcamento.valorFrete),
    outrasDespesas: numero(orcamento.outrasDespesas),
    ajusteCondicaoPercentual: ajuste,
  })
  const padrao = texto(orcamento.prazoEntrega) || 'no_ato'
  const tipos = tiposDeEntregaDoOrcamento({ prazoEntrega: padrao, itens })
  const variosTipos = tipos.length > 1
  const endereco = (orcamento.endereco ?? {}) as Record<string, unknown>
  const enderecoEntrega = juntar([
    juntar([endereco.logradouro, endereco.numero]),
    endereco.bairro,
    juntar([endereco.cidade, endereco.uf], '/'),
    endereco.cep,
  ], ' · ')

  return {
    numero: texto(orcamento.numero),
    data: texto(orcamento.data),
    validade: texto(orcamento.validade),
    empresa: {
      nome: texto(empresa.name) || texto(empresa.nome),
      cnpj: texto(empresa.cnpj),
      telefone: texto(empresa.phone) || texto(empresa.telefone),
      email: texto(empresa.email),
      endereco: juntar([
        juntar([empresa.logradouro, empresa.numero, empresa.complemento]),
        empresa.bairro,
        juntar([empresa.cidade, empresa.estado], '/'),
        empresa.cep,
      ], ' · '),
    },
    cliente: {
      nome: texto(orcamento.clienteNome),
      documento: texto(orcamento.cnpj),
      telefone: texto(orcamento.telefone),
      email: texto(orcamento.email),
      contato: texto(orcamento.contato),
    },
    vendedor: texto(vendedor?.nome) || texto(vendedor?.name),
    condicaoPagamento: rotuloCondicao(orcamento),
    // Tipo de entrega por item: o documento lista todos os tipos e marca cada item com o seu.
    tipoEntrega: variosTipos
      ? tipos.map(rotuloTipoEntrega).join(' + ')
      : OPCOES_TIPO_ENTREGA.find((o) => o.value === orcamento.prazoEntrega)?.label ?? texto(orcamento.prazoEntrega),
    entregaAgendada: tipos.some(exigeAgendamento)
      ? rotuloAgendamento(orcamento.dataEntrega, orcamento.periodoEntrega)
      : '',
    enderecoEntrega,
    itens: itens.map((i) => {
      const naCondicao = itemNaCondicao(i, ajuste)
      return {
        codigo: i.codigo,
        descricao: variosTipos ? `${i.descricao} (${rotuloTipoEntrega(tipoEntregaDoItem(i, padrao))})` : i.descricao,
        marca: i.marca,
        quantidade: i.quantidade,
        unidade: i.unidade,
        precoUnitario: naCondicao.precoUnitario,
        percentualDesconto: i.percentualDesconto,
        total: totalLinha(naCondicao),
      }
    }),
    subtotal: resumo.subtotal,
    descontoTotal: resumo.descontoTotal,
    frete: resumo.frete,
    outrasDespesas: resumo.outrasDespesas,
    totalSt: resumo.totalSt,
    total: resumo.total,
    mensagem: texto(orcamento.mensagem),
  }
}

/**
 * Números para enviar o orçamento: primeiro os marcados como WhatsApp no cadastro do cliente,
 * depois o telefone digitado no orçamento (sem marcação). Sem repetir número.
 */
export function telefonesParaEnvio(banco: Banco, orcamento: Registro): TelefoneEnvio[] {
  // A tela grava o CPF/CNPJ do cliente, não o id do cadastro.
  const cliente = clientePorDocumento(banco, documentoDoOrcamento(orcamento)) ?? colecao(banco, 'clientes').find((c) => c.id === orcamento.clienteId)
  return telefonesDoCadastro(cliente, orcamento.telefone)
}

/** Telefones de um cadastro (cliente ou fornecedor), os marcados como WhatsApp primeiro. */
export function telefonesDoCadastro(cliente: Registro | undefined, telefoneDoOrcamento?: unknown): TelefoneEnvio[] {
  const lista: TelefoneEnvio[] = []
  const incluir = (valor: unknown, origem: string, marcado: boolean) => {
    const numeroWa = telefoneWhatsApp(texto(valor))
    if (!numeroWa) return
    const existente = lista.find((t) => t.numero === numeroWa)
    if (existente) {
      existente.marcado ||= marcado
      return
    }
    lista.push({ numero: numeroWa, exibicao: mascaraTelefone(numeroWa.slice(2)), origem, marcado })
  }
  if (cliente) {
    const contatos = Array.isArray(cliente.contatos) ? (cliente.contatos as Record<string, unknown>[]) : []
    for (const c of contatos) {
      if (c.tipo === 'email') continue
      incluir(c.valor, texto(c.descricao) || 'Contato do cadastro', c.whatsapp === true)
    }
    incluir(cliente.celular, 'Celular do cadastro', cliente.celularWhatsapp === true)
    incluir(cliente.telefone, 'Telefone do cadastro', cliente.celularWhatsapp === true)
  }
  incluir(telefoneDoOrcamento, 'Telefone do orçamento', false)
  return [...lista.filter((t) => t.marcado), ...lista.filter((t) => !t.marcado)]
}
