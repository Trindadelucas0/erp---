/**
 * Monta o JSON da NF-e (modelo 55) no formato da API v2 da Focus NFe a partir da nota
 * gerada no sistema. Função pura: não chama a Focus nem lê o banco.
 *
 * Regras usadas:
 *  - Frete: rateado entre os itens pelo valor (vFrete do item); o ICMS e o PIS/COFINS do
 *    frete seguem a regra de cada item, para os totais baterem com a soma dos itens.
 *  - Desconto: diferença entre quantidade × preço e o valor do item já com desconto.
 *  - Devolução (de venda ou de compra): finalidade 4, pagamento "90" e a chave da nota original.
 *  - Homologação: o nome do destinatário vai com o texto exigido pela SEFAZ.
 *  - Só CRT 3 (Regime Normal, Lucro Real) — é o cálculo de impostos que o sistema faz.
 *  - Venda interestadual a consumidor final não contribuinte precisa do DIFAL, que o
 *    sistema ainda não calcula: a nota não é montada e a tela explica.
 */
import { PARAMETROS_NCM_PADRAO, type ParametrosFiscaisNcm } from '@/lib/ncm'
import { ALIQUOTA_COFINS, ALIQUOTA_PIS, ratear, type NotaFiscal, type ParticipanteNota } from '@/lib/notas-fiscais'

export { ratear }

export const NOME_DESTINATARIO_HOMOLOGACAO = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'

export type EmitenteFocus = {
  cnpj: string
  nome: string
  inscricaoEstadual: string
  /** 1 Simples Nacional, 2 Simples excesso de sublimite, 3 Regime Normal. */
  regimeTributario: string
  logradouro?: string
  numero?: string
  complemento?: string
  bairro?: string
  cidade?: string
  uf: string
  cep?: string
  codigoMunicipio?: string
  telefone?: string
}

export type ContextoNotaFocus = {
  homologacao: boolean
  emitente: EmitenteFocus
  /** Forma de pagamento da venda (dinheiro, pix, cartao_credito...). */
  formaPagamento?: string | null
  /** Pagamento dividido em várias formas: uma linha de pagamento por forma na nota. */
  partesPagamento?: { forma: string; valor: number }[] | null
  /** Chave da NF-e referenciada (devolução). */
  chaveReferenciada?: string | null
  ncms?: Record<string, ParametrosFiscaisNcm>
  /** Data e hora de emissão (padrão: agora). */
  agora?: Date
}

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const centavos = (v: number) => Math.round((Number(v) || 0) * 100)
const reais = (c: number) => c / 100

/**
 * Linhas de pagamento da nota (em centavos → reais). Pagamento dividido: uma por forma,
 * na proporção das partes, somando exatamente o total da nota.
 */
export function formasDePagamentoDaNota(ctx: Pick<ContextoNotaFocus, 'formaPagamento' | 'partesPagamento'>, valorTotalCentavos: number) {
  const partes = (ctx.partesPagamento ?? []).filter((p) => (Number(p.valor) || 0) > 0)
  if (partes.length < 2) return [{ forma_pagamento: codigoFormaPagamento(ctx.formaPagamento), valor_pagamento: reais(valorTotalCentavos) }]
  const soma = partes.reduce((s, p) => s + centavos(p.valor), 0)
  let usado = 0
  return partes.map((p, i) => {
    const valor = i === partes.length - 1 ? valorTotalCentavos - usado : Math.round((centavos(p.valor) * valorTotalCentavos) / soma)
    usado += valor
    return { forma_pagamento: codigoFormaPagamento(p.forma), valor_pagamento: reais(valor) }
  })
}

/** Código tPag da NF-e para a forma de pagamento do sistema. */
export function codigoFormaPagamento(forma: string | null | undefined): string {
  switch (forma) {
    case 'dinheiro':
      return '01'
    case 'cheque':
      return '02'
    case 'cartao_credito':
      return '03'
    case 'cartao_debito':
      return '04'
    case 'boleto':
      return '15'
    case 'pix':
      return '17'
    // Crédito em loja (IT 2024.002): valor que o cliente já tinha, de devolução ou pagamento anterior.
    case 'credito_cliente':
      return '21'
    default:
      return '90'
  }
}

/** Data/hora no formato ISO com o fuso local (ex.: 2026-12-03T10:15:00-03:00). */
export function dataHoraComFuso(d: Date): string {
  const p = (n: number) => String(Math.trunc(Math.abs(n))).padStart(2, '0')
  const off = -d.getTimezoneOffset()
  const sinal = off >= 0 ? '+' : '-'
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}${sinal}${p(off / 60)}:${p(off % 60)}`
}

/** Indicador de IE do destinatário: o do cadastro, senão deduzido (IE preenchida = contribuinte). */
export function indicadorIeDestinatario(d: ParticipanteNota): string {
  const ind = String(d.indicadorIe ?? '').trim()
  if (ind === '1' || ind === '2' || ind === '9') return ind
  if (digitos(d.documento).length === 11) return '9'
  const ie = String(d.ie ?? '').trim().toUpperCase()
  if (ie === 'ISENTO') return '2'
  return ie ? '1' : '9'
}

const NATUREZAS_DEVOLUCAO = new Set(['devolucao-venda', 'devolucao-compra'])

/** O que falta para a nota ser aceita (texto para a tela), ou lista vazia. */
export function conferirNotaParaFocus(nota: NotaFiscal, ctx: ContextoNotaFocus): string[] {
  const erros: string[] = []
  const e = ctx.emitente
  if (digitos(e.cnpj).length !== 14) erros.push('Empresa emitente sem CNPJ válido (Cadastros › Empresas).')
  if (!String(e.inscricaoEstadual ?? '').trim()) erros.push('Informe a inscrição estadual da empresa (Cadastros › Empresas › Dados fiscais).')
  if (String(e.regimeTributario || '3') !== '3') {
    erros.push('A emissão pelo sistema calcula impostos do Regime Normal (Lucro Real). Empresa do Simples Nacional ainda não é suportada.')
  }
  const d = nota.destinatario
  const doc = digitos(d.documento)
  if (doc.length !== 11 && doc.length !== 14) erros.push('CPF/CNPJ do destinatário inválido.')
  const faltando = [
    ['logradouro', d.logradouro],
    ['bairro', d.bairro],
    ['cidade', d.cidade],
    ['UF', d.uf],
  ]
    .filter(([, v]) => !String(v ?? '').trim())
    .map(([n]) => n)
  if (digitos(d.cep).length !== 8) faltando.push('CEP')
  if (faltando.length) erros.push(`Endereço do destinatário incompleto: falta ${faltando.join(', ')}. Complete o cadastro de ${d.nome || 'destinatário'}.`)
  const ind = indicadorIeDestinatario(d)
  if (ind === '1' && !String(d.ie ?? '').trim()) erros.push(`${d.nome}: marcado como contribuinte de ICMS mas sem inscrição estadual.`)
  const interestadual = !!d.uf && d.uf.toUpperCase() !== e.uf.toUpperCase()
  if (nota.tipo === 'saida' && interestadual && ind === '9' && nota.natureza === 'venda') {
    erros.push(
      `Venda para consumidor final de outro estado (${d.uf.toUpperCase()}) precisa do DIFAL, que o sistema ainda não calcula. Emita esta nota direto no painel da Focus.`
    )
  }
  if (NATUREZAS_DEVOLUCAO.has(nota.natureza) && digitos(ctx.chaveReferenciada).length !== 44) {
    erros.push(
      nota.natureza === 'devolucao-venda'
        ? 'Devolução de venda precisa da chave da nota de venda autorizada na SEFAZ. Transmita a nota de venda primeiro.'
        : 'Devolução de compra precisa da chave (44 dígitos) da nota do fornecedor.'
    )
  }
  for (const item of nota.itens) {
    const cst = item.cstIcms ?? '00'
    if (!['00', '20', '40', '41', '60'].includes(cst)) erros.push(`Item ${item.numeroItem}: CST de ICMS ${cst} ainda não é suportado na emissão.`)
    if (digitos(item.ncm).length !== 8) erros.push(`Item ${item.numeroItem}: NCM inválido.`)
  }
  return erros
}

/** JSON da NF-e para POST /v2/nfe?ref=... da Focus. Confira antes com `conferirNotaParaFocus`. */
export function montarNotaFocus(nota: NotaFiscal, ctx: ContextoNotaFocus): Record<string, unknown> {
  const e = ctx.emitente
  const d = nota.destinatario
  const doc = digitos(d.documento)
  const ind = indicadorIeDestinatario(d)
  const devolucao = NATUREZAS_DEVOLUCAO.has(nota.natureza)
  const saida = nota.tipo === 'saida'
  const agora = dataHoraComFuso(ctx.agora ?? new Date())

  // Cada item já traz a sua parte do frete, com os impostos dela.
  const fretes = nota.itens.every((i) => i.frete) ? nota.itens.map((i) => i.frete!) : null
  // Notas antigas (frete calculado de uma vez só): rateado pelo valor; os impostos vão para os itens tributados.
  const pesos = nota.itens.map((i) => centavos(i.valorTotal))
  const freteItem = fretes ? fretes.map((f) => centavos(f.valor)) : ratear(centavos(nota.totais.valorFrete), pesos)
  const comIcms = nota.itens.map((i) => (i.aliquotaIcms > 0 ? centavos(i.valorTotal) : 0))
  const comPis = nota.itens.map((i) => (i.basePisCofins > 0 ? centavos(i.valorTotal) : 0))
  const frete = nota.freteIcms
  const valorFrete = centavos(nota.totais.valorFrete)
  const icmsFreteBase = ratear(frete.aliquota > 0 ? valorFrete : 0, comIcms)
  const icmsFreteValor = fretes ? fretes.map((f) => centavos(f.valorIcms)) : ratear(centavos(frete.valorIcms), comIcms)
  const pisFreteBase = fretes ? fretes.map((f) => centavos(f.basePisCofins)) : ratear(centavos(frete.basePisCofins), comPis)
  const pisFreteValor = fretes ? fretes.map((f) => centavos(f.valorPis)) : ratear(centavos(frete.valorPis), comPis)
  const cofinsFreteValor = fretes ? fretes.map((f) => centavos(f.valorCofins)) : ratear(centavos(frete.valorCofins), comPis)

  let totBruto = 0
  let totDesconto = 0
  let totOutras = 0
  let totIpiDevolvido = 0
  let totBaseIcms = 0
  let totIcms = 0
  let totPis = 0
  let totCofins = 0

  const items = nota.itens.map((item, k) => {
    const params = ctx.ncms?.[digitos(item.ncm)] ?? PARAMETROS_NCM_PADRAO
    const bruto = centavos(item.quantidade * item.valorUnitario)
    const desconto = Math.max(0, bruto - centavos(item.valorTotal))
    totBruto += bruto
    totDesconto += desconto
    const linha: Record<string, unknown> = {
      numero_item: item.numeroItem,
      codigo_produto: item.codigo || String(item.numeroItem),
      descricao: item.descricao,
      cfop: item.cfop,
      codigo_ncm: digitos(item.ncm),
      unidade_comercial: item.unidade || 'UN',
      quantidade_comercial: item.quantidade,
      valor_unitario_comercial: item.valorUnitario,
      valor_bruto: reais(bruto),
      unidade_tributavel: item.unidade || 'UN',
      quantidade_tributavel: item.quantidade,
      valor_unitario_tributavel: item.valorUnitario,
      inclui_no_total: 1,
      icms_origem: String(item.origem ?? '0') || '0',
    }
    if (params.cest) linha.cest = digitos(params.cest)
    if (desconto) linha.valor_desconto = reais(desconto)
    if (freteItem[k]) linha.valor_frete = reais(freteItem[k])
    // Devolução de compra: despesas e ST que o fornecedor cobrou, e o IPI devolvido.
    const outras = centavos(item.outrasDespesas ?? 0)
    if (outras) linha.valor_outras_despesas = reais(outras)
    const ipiDevolvido = centavos(item.ipiDevolvido ?? 0)
    if (ipiDevolvido) {
      linha.percentual_devolvido = item.percentualDevolvido ?? 100
      linha.valor_ipi_devolvido = reais(ipiDevolvido)
    }
    totOutras += outras
    totIpiDevolvido += ipiDevolvido

    // ICMS
    const cst = item.cstIcms ?? '00'
    if ((cst === '00' || cst === '20') && item.aliquotaIcms > 0) {
      const baseDoFrete = fretes ? centavos(fretes[k].baseIcms) : cst === '20' ? Math.round(icmsFreteBase[k] * (1 - params.reducaoBaseIcms / 100)) : icmsFreteBase[k]
      const base = centavos(item.baseIcms ?? item.valorTotal) + baseDoFrete
      const valor = centavos(item.valorIcms) + icmsFreteValor[k]
      totBaseIcms += base
      totIcms += valor
      linha.icms_situacao_tributaria = cst
      linha.icms_modalidade_base_calculo = 3
      linha.icms_base_calculo = reais(base)
      linha.icms_aliquota = item.aliquotaIcms
      linha.icms_valor = reais(valor)
      if (cst === '20') linha.icms_reducao_base_calculo = params.reducaoBaseIcms
    } else {
      // Sem ICMS destacado: isenta/não tributada/ST já recolhida, ou natureza que não tributa.
      linha.icms_situacao_tributaria = cst === '00' || cst === '20' ? '41' : cst
    }

    // PIS/COFINS
    const cstPis = item.cstPisCofins ?? '01'
    if (cstPis === '01' && item.basePisCofins > 0) {
      const base = centavos(item.basePisCofins) + pisFreteBase[k]
      const pis = centavos(item.valorPis) + pisFreteValor[k]
      const cofins = centavos(item.valorCofins) + cofinsFreteValor[k]
      totPis += pis
      totCofins += cofins
      Object.assign(linha, {
        pis_situacao_tributaria: '01',
        pis_base_calculo: reais(base),
        pis_aliquota_porcentual: ALIQUOTA_PIS,
        pis_valor: reais(pis),
        cofins_situacao_tributaria: '01',
        cofins_base_calculo: reais(base),
        cofins_aliquota_porcentual: ALIQUOTA_COFINS,
        cofins_valor: reais(cofins),
      })
    } else {
      // Natureza que não tributa PIS/COFINS: "outras operações" (49 saída / 98 entrada).
      const sem = cstPis === '01' ? (saida ? '49' : '98') : cstPis
      linha.pis_situacao_tributaria = sem
      linha.cofins_situacao_tributaria = sem
    }
    return linha
  })

  const valorTotal = totBruto - totDesconto + valorFrete + totOutras + totIpiDevolvido
  const consumidorFinal = ind === '9' || doc.length === 11 ? 1 : 0

  const corpo: Record<string, unknown> = {
    natureza_operacao: nota.naturezaRotulo,
    data_emissao: agora,
    data_entrada_saida: agora,
    tipo_documento: saida ? 1 : 0,
    finalidade_emissao: devolucao ? 4 : 1,
    local_destino: d.uf && d.uf.toUpperCase() !== e.uf.toUpperCase() ? 2 : 1,
    consumidor_final: consumidorFinal,
    presenca_comprador: nota.natureza === 'venda' ? 1 : 9,
    numero: nota.numero,
    serie: Number(nota.serie) || 1,

    cnpj_emitente: digitos(e.cnpj),
    nome_emitente: e.nome,
    inscricao_estadual_emitente: digitos(e.inscricaoEstadual) || String(e.inscricaoEstadual).trim(),
    regime_tributario_emitente: Number(e.regimeTributario || 3),
    logradouro_emitente: e.logradouro,
    numero_emitente: e.numero || 'S/N',
    complemento_emitente: e.complemento || undefined,
    bairro_emitente: e.bairro,
    municipio_emitente: e.cidade,
    codigo_municipio_emitente: digitos(e.codigoMunicipio) || undefined,
    uf_emitente: e.uf.toUpperCase(),
    cep_emitente: digitos(e.cep) || undefined,
    telefone_emitente: digitos(e.telefone) || undefined,

    nome_destinatario: ctx.homologacao ? NOME_DESTINATARIO_HOMOLOGACAO : d.nome,
    [doc.length === 11 ? 'cpf_destinatario' : 'cnpj_destinatario']: doc,
    indicador_inscricao_estadual_destinatario: Number(ind),
    inscricao_estadual_destinatario: ind === '1' ? digitos(d.ie) : undefined,
    logradouro_destinatario: d.logradouro,
    numero_destinatario: d.numero || 'S/N',
    complemento_destinatario: d.complemento || undefined,
    bairro_destinatario: d.bairro,
    municipio_destinatario: d.cidade,
    codigo_municipio_destinatario: digitos(d.codigoMunicipio).length === 7 ? digitos(d.codigoMunicipio) : undefined,
    uf_destinatario: d.uf.toUpperCase(),
    cep_destinatario: digitos(d.cep),
    pais_destinatario: 'Brasil',
    email_destinatario: d.email || undefined,
    telefone_destinatario: digitos(d.telefone) || undefined,

    modalidade_frete: valorFrete > 0 ? 0 : 9,
    valor_frete: reais(valorFrete),
    valor_produtos: reais(totBruto),
    valor_desconto: reais(totDesconto),
    valor_outras_despesas: totOutras ? reais(totOutras) : undefined,
    valor_ipi_devolvido: totIpiDevolvido ? reais(totIpiDevolvido) : undefined,
    valor_total: reais(valorTotal),
    icms_base_calculo: reais(totBaseIcms),
    icms_valor_total: reais(totIcms),
    valor_pis: reais(totPis),
    valor_cofins: reais(totCofins),

    informacoes_adicionais_contribuinte: nota.informacoesComplementares || undefined,
    items,
    formas_pagamento:
      devolucao || nota.natureza !== 'venda'
        ? [{ forma_pagamento: '90', valor_pagamento: 0 }]
        : formasDePagamentoDaNota(ctx, valorTotal),
  }
  if (devolucao && ctx.chaveReferenciada) corpo.notas_referenciadas = [{ chave_nfe: digitos(ctx.chaveReferenciada) }]
  // Tira os campos vazios: a Focus completa o emitente com o cadastro dela.
  return Object.fromEntries(Object.entries(corpo).filter(([, v]) => v !== undefined && v !== ''))
}
