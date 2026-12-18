import type { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { clienteFocusNfe, type RespostaFocus } from '../focus-nfe/cliente-focus-nfe.js'
import { comContextoEmpresaFocus } from '../focus-nfe/protecao-focus-nfe.js'
import { conflitoFiscal, notaAusente, type AutorFiscal } from './emissao.js'

const nomeTeste = 'NF-E EMITIDA EM AMBIENTE DE HOMOLOGACAO - SEM VALOR FISCAL'
const digitos = (valor: string | null | undefined) => (valor ?? '').replace(/\D/g, '')
const select = {
  itens: { orderBy: { ordem: 'asc' } },
  pagamentos: { orderBy: { ordem: 'asc' }, select: { forma: true, valor: true } },
  company: { select: {
    active: true, cnpj: true, name: true, estado: true, cidade: true, cep: true, logradouro: true, numero: true, bairro: true,
    configuracaoEmissaoFiscal: true, configuracaoFocusNfe: { select: { ativo: true, homologacao: true, apiToken: true } },
  } },
} satisfies Prisma.NotaFiscalEmissaoInclude
type Nota = Prisma.NotaFiscalEmissaoGetPayload<{ include: typeof select }>
type Config = NonNullable<Nota['company']['configuracaoEmissaoFiscal']>
type Operacao = 'enviar' | 'consultar'

export function montarCorpo(nota: Nota, config: Config, agora: Date) {
  const emissor = nota.company
  const cnpj = digitos(emissor.cnpj)
  const cep = digitos(emissor.cep)
  if (cnpj.length !== 14 || cep.length !== 8 || !emissor.estado || !emissor.cidade ||
      !emissor.logradouro || !emissor.numero || !emissor.bairro) throw conflitoFiscal('Complete o CNPJ e o endereço da empresa emitente.')
  const saida = nota.tipo === 'saida'
  const interestadual = emissor.estado !== nota.uf
  const notaReferenciada = !!nota.chaveReferenciada
  const itens = nota.itens.map((i) => ({
    numero_item: i.ordem, codigo_produto: i.codigo, descricao: i.descricao, codigo_ncm: i.ncm, cfop: i.cfop,
    unidade_comercial: i.unidade, unidade_tributavel: i.unidade, quantidade_comercial: i.quantidade.toFixed(4),
    quantidade_tributavel: i.quantidade.toFixed(4), valor_unitario_comercial: i.preco.toFixed(4), valor_unitario_tributavel: i.preco.toFixed(4),
    valor_bruto: i.bruto.toFixed(2), valor_desconto: i.desconto.toFixed(2), valor_frete: i.frete.toFixed(2), inclui_no_total: '1',
    icms_origem: i.origem, icms_situacao_tributaria: i.cstIcms,
    ...(i.cstIcms === '00' ? { icms_modalidade_base_calculo: '3', icms_base_calculo: i.baseIcms.toFixed(2), icms_aliquota: i.aliquotaIcms.toFixed(4), icms_valor: i.icms.toFixed(2) } : {}),
    pis_situacao_tributaria: i.cstPis,
    ...(i.cstPis === '01' ? { pis_base_calculo: i.basePis.toFixed(2), pis_aliquota_porcentual: i.aliquotaPis.toFixed(4), pis_valor: i.pis.toFixed(2) } : {}),
    cofins_situacao_tributaria: i.cstCofins,
    ...(i.cstCofins === '01' ? { cofins_base_calculo: i.baseCofins.toFixed(2), cofins_aliquota_porcentual: i.aliquotaCofins.toFixed(4), cofins_valor: i.cofins.toFixed(2) } : {}),
  }))
  function somar(campo: 'bruto' | 'desconto' | 'baseIcms' | 'icms' | 'pis' | 'cofins') {
    return nota.itens.reduce((soma, i) => soma.plus(i[campo]), nota.total.mul(0)).toFixed(2)
  }
  const pagamentos = nota.pagamentos.length ? nota.pagamentos : [{
    forma: nota.formaPagamento, valor: nota.formaPagamento === '90' ? nota.total.mul(0) : nota.total,
  }]
  if (nota.pagamentos.length && !pagamentos.reduce((soma, p) => soma.plus(p.valor), nota.total.mul(0)).minus(nota.troco).eq(nota.total)) {
    throw conflitoFiscal('Os meios de pagamento e o troco divergem do total da nota.')
  }
  return {
    natureza_operacao: nota.natureza, serie: config.serie, data_emissao: agora.toISOString(),
    tipo_documento: saida ? '1' : '0', local_destino: interestadual ? '2' : '1',
    finalidade_emissao: notaReferenciada ? '4' : '1', consumidor_final: nota.indicadorIe === '9' ? '1' : '0',
    presenca_comprador: '9',
    cnpj_emitente: cnpj, nome_emitente: emissor.name, logradouro_emitente: emissor.logradouro,
    numero_emitente: emissor.numero, bairro_emitente: emissor.bairro, municipio_emitente: emissor.cidade,
    uf_emitente: emissor.estado, cep_emitente: cep, codigo_municipio_emitente: config.codigoMunicipio,
    inscricao_estadual_emitente: config.inscricaoEstadual, regime_tributario_emitente: '3',
    nome_destinatario: nomeTeste,
    ...(nota.documento.length === 14 ? { cnpj_destinatario: nota.documento } : { cpf_destinatario: nota.documento }),
    indicador_inscricao_estadual_destinatario: nota.indicadorIe,
    ...(nota.ieDestinatario && nota.indicadorIe === '1' ? { inscricao_estadual_destinatario: nota.ieDestinatario } : {}),
    logradouro_destinatario: nota.logradouro, numero_destinatario: nota.numeroEndereco, bairro_destinatario: nota.bairro,
    municipio_destinatario: nota.municipio, codigo_municipio_destinatario: nota.codigoMunicipio,
    uf_destinatario: nota.uf, cep_destinatario: nota.cep, pais_destinatario: 'Brasil',
    modalidade_frete: nota.frete.gt(0) ? '0' : '9',
    valor_frete: nota.frete.toFixed(2), valor_produtos: somar('bruto'), valor_desconto: somar('desconto'),
    icms_base_calculo: somar('baseIcms'), icms_valor_total: somar('icms'),
    valor_pis: somar('pis'), valor_cofins: somar('cofins'), valor_total: nota.total.toFixed(2),
    formas_pagamento: pagamentos.map((p) => ({ forma_pagamento: p.forma, valor_pagamento: p.valor.toFixed(2),
      ...(['03', '04'].includes(p.forma) ? { tipo_integracao: '2' } : {}),
    })),
    ...(nota.troco.gt(0) ? { valor_troco: nota.troco.toFixed(2) } : {}),
    ...(nota.chaveReferenciada ? { notas_referenciadas: [{ chave_nfe: nota.chaveReferenciada }] } : {}),
    items: itens,
  }
}

function campo(valor: unknown, maximo: number) {
  return typeof valor === 'string' || typeof valor === 'number' ? String(valor).slice(0, maximo) : null
}

export function traduzirRetornoFocus(resposta: RespostaFocus<Record<string, unknown>>, operacao: Operacao) {
  if (!resposta.sucesso) {
    const codigo = campo(resposta.codigo, 40)
    const http = resposta.codigoHttp ?? null
    return { estado: operacao === 'consultar' && http === 404 ? 'rascunho' :
      operacao === 'enviar' && (http === 401 || http === 403) ? 'rascunho' :
      operacao === 'enviar' && http === 422 ? 'rejeitada' : 'erro_envio', http, codigo, chave: null, numero: null, serie: null }
  }
  const dados = resposta.dados
  const codigo = campo(dados.status_sefaz, 40)
  const chave = campo(dados.chave_nfe, 47)?.replace(/^NFe/i, '') ?? null
  const estado = dados.status === 'autorizado' && chave && /^\d{44}$/.test(chave) ? 'autorizada' :
    dados.status === 'processando_autorizacao' ? 'processando' : dados.status === 'cancelado' ? 'cancelada' :
    dados.status === 'erro_autorizacao' ? 'rejeitada' : 'erro_envio'
  return { estado, http: resposta.codigoHttp, codigo, chave: estado === 'autorizada' ? chave : null,
    numero: campo(dados.numero, 16), serie: campo(dados.serie, 4) }
}

export async function processarNotaFocus({ companyId, usuarioId }: AutorFiscal, notaId: string, operacao: Operacao) {
  const inicio = await clientePrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "NotaFiscalEmissao" WHERE id = ${notaId} AND "companyId" = ${companyId} FOR UPDATE`
    const nota = await tx.notaFiscalEmissao.findUnique({ where: { companyId_id: { companyId, id: notaId } }, include: select })
    if (!nota || nota.status === 'descartada') throw notaAusente()
    if (nota.ultimoPrazo && nota.ultimoPrazo > new Date()) throw conflitoFiscal('Já há uma operação em andamento para esta nota.')
    if (operacao === 'enviar' && nota.status !== 'rascunho') throw conflitoFiscal('Consulte a situação na Focus antes de repetir o envio.')
    if (operacao === 'consultar' && !['enviando', 'processando', 'erro_envio', 'autorizada'].includes(nota.status)) {
      throw conflitoFiscal('Esta nota ainda não tem transmissão para consultar.')
    }
    const focus = nota.company.configuracaoFocusNfe
    const config = nota.company.configuracaoEmissaoFiscal
    if (!nota.homologacao || !nota.company.active || !focus?.ativo || !focus.homologacao || !focus.apiToken.trim() || !config) {
      throw conflitoFiscal('Configure a empresa emitente e uma conta Focus ativa de homologação.')
    }
    const agora = new Date()
    const corpo = operacao === 'enviar' ? montarCorpo(nota, config, agora) : undefined
    const prazo = new Date(agora.getTime() + 120000)
    const tentativa = await tx.notaFiscalEmissaoTentativa.create({ data: { companyId, notaId, tipo: operacao, usuarioId } })
    await tx.notaFiscalEmissao.update({
      where: { companyId_id: { companyId, id: notaId } },
      data: { ultimoPrazo: prazo, ...(operacao === 'enviar' ? { status: 'enviando', emitidaEm: agora } : {}) },
    })
    return { anterior: nota.status, corpo, prazo, tentativaId: tentativa.id, token: focus.apiToken }
  })
  const referencia = 'erp-' + notaId
  const resposta = await comContextoEmpresaFocus(companyId, () => operacao === 'enviar'
    ? clienteFocusNfe.emitirNfeHomologacao(inicio.token, referencia, inicio.corpo)
    : clienteFocusNfe.consultarNfeHomologacao(inicio.token, referencia))
  const retorno = traduzirRetornoFocus(resposta, operacao)
  // Uma falha de consulta preserva uma autorização que já foi confirmada.
  const estado = inicio.anterior === 'autorizada' && retorno.estado !== 'cancelada' ? 'autorizada' : retorno.estado
  await clientePrisma.$transaction([
    clientePrisma.notaFiscalEmissaoTentativa.update({
      where: { id: inicio.tentativaId }, data: { encerradaEm: new Date(), codigoHttp: retorno.http, codigo: retorno.codigo, status: retorno.estado },
    }),
    clientePrisma.notaFiscalEmissao.updateMany({
      where: { companyId, id: notaId, ultimoPrazo: inicio.prazo },
      data: {
        status: estado, ultimoPrazo: null, ultimoCodigo: retorno.codigo,
        ...(retorno.chave ? { chaveAutorizada: retorno.chave, numeroAutorizado: retorno.numero, serieAutorizada: retorno.serie } : {}),
      },
    }),
  ])
  return { status: estado, codigo: retorno.codigo }
}
