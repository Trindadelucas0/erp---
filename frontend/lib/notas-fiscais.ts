/**
 * Notas fiscais geradas no sistema (transmitidas pela Focus NFe, em homologação) e
 * apuração mensal de impostos no Lucro Real.
 *
 * Impostos por item:
 *   ICMS   = valor × alíquota (interna da UF da empresa; interestadual 12% ou 7%
 *            conforme a região; 4% para produto importado — origem 1, 2, 3 ou 8)
 *   PIS    = (valor − ICMS) × 1,65%  (não cumulativo; ICMS fora da base — STF Tema 69)
 *   COFINS = (valor − ICMS) × 7,6%
 * O frete da venda é dividido entre os itens e segue a regra do NCM de cada um.
 *
 * Apuração (mês): débitos das notas de saída − créditos (notas de entrada geradas aqui
 * + créditos de compras informados) − saldo credor anterior de ICMS.
 * IRPJ/CSLL do Lucro Real dependem do lucro ajustado (LALUR), informado na tela:
 *   IRPJ = 15% × lucro + 10% × (lucro − 20.000 × meses), CSLL = 9% × lucro.
 */

import { PARAMETROS_NCM_PADRAO, regimePisCofins, type ParametrosFiscaisNcm } from '@/lib/ncm'

export const ALIQUOTA_PIS = 1.65
export const ALIQUOTA_COFINS = 7.6
export const ALIQUOTA_IRPJ = 15
export const ADICIONAL_IRPJ = 10
export const LIMITE_ADICIONAL_IRPJ_MES = 20000
export const ALIQUOTA_CSLL = 9

export type TipoNota = 'saida' | 'entrada'

export type NaturezaOperacao = {
  codigo: string
  rotulo: string
  tipo: TipoNota
  cfopInterno: string
  cfopInterestadual: string
  tributaIcms: boolean
  tributaPisCofins: boolean
}

export const NATUREZAS: readonly NaturezaOperacao[] = [
  { codigo: 'venda', rotulo: 'Venda de mercadoria', tipo: 'saida', cfopInterno: '5102', cfopInterestadual: '6102', tributaIcms: true, tributaPisCofins: true },
  { codigo: 'devolucao-compra', rotulo: 'Devolução de compra (ao fornecedor)', tipo: 'saida', cfopInterno: '5202', cfopInterestadual: '6202', tributaIcms: true, tributaPisCofins: true },
  { codigo: 'bonificacao', rotulo: 'Bonificação / brinde', tipo: 'saida', cfopInterno: '5910', cfopInterestadual: '6910', tributaIcms: true, tributaPisCofins: false },
  { codigo: 'remessa-conserto', rotulo: 'Remessa para conserto', tipo: 'saida', cfopInterno: '5915', cfopInterestadual: '6915', tributaIcms: false, tributaPisCofins: false },
  { codigo: 'outras-saidas', rotulo: 'Outra saída', tipo: 'saida', cfopInterno: '5949', cfopInterestadual: '6949', tributaIcms: true, tributaPisCofins: false },
  { codigo: 'devolucao-venda', rotulo: 'Devolução de venda', tipo: 'entrada', cfopInterno: '1202', cfopInterestadual: '2202', tributaIcms: true, tributaPisCofins: true },
  { codigo: 'outras-entradas', rotulo: 'Outra entrada', tipo: 'entrada', cfopInterno: '1949', cfopInterestadual: '2949', tributaIcms: false, tributaPisCofins: false },
]

export function naturezaPorCodigo(codigo: string): NaturezaOperacao | undefined {
  return NATUREZAS.find((n) => n.codigo === codigo)
}

/**
 * Quando a nota de venda sai:
 *  - entrega "no ato": quando o cliente paga (emitida e impressa no caixa);
 *  - "a retirar", "entregar", "por encomenda": quando a mercadoria sai do estoque.
 * (Devolução: a nota de entrada sai quando a devolução é registrada.)
 */
export type MomentoNota = 'pagamento' | 'saida_estoque'

export function momentoDaNota(prazoEntrega: string | null | undefined): MomentoNota {
  return !prazoEntrega || prazoEntrega === 'no_ato' ? 'pagamento' : 'saida_estoque'
}

export const ROTULO_MOMENTO_NOTA: Record<MomentoNota, string> = {
  pagamento: 'No pagamento (entrega no ato)',
  saida_estoque: 'Na saída do estoque',
}

export type ConfigFiscal = {
  /** Alíquota de ICMS nas operações dentro da UF da empresa (%). */
  aliquotaIcmsInterna: number
  serie: string
}

export const CONFIG_FISCAL_PADRAO: ConfigFiscal = { aliquotaIcmsInterna: 18, serie: '1' }

const UFS_SUL_SUDESTE_SEM_ES = new Set(['SP', 'RJ', 'MG', 'PR', 'SC', 'RS'])
const ORIGENS_IMPORTADAS = new Set(['1', '2', '3', '8'])

/** Alíquota de ICMS (%) da operação entre UF de origem e UF de destino. */
export function aliquotaIcms(ufOrigem: string, ufDestino: string, origemProduto: string | null | undefined, aliquotaInterna: number): number {
  const o = (ufOrigem || '').toUpperCase()
  const d = (ufDestino || '').toUpperCase()
  if (!d || o === d) return aliquotaInterna
  if (ORIGENS_IMPORTADAS.has(String(origemProduto ?? ''))) return 4
  if (UFS_SUL_SUDESTE_SEM_ES.has(o) && !UFS_SUL_SUDESTE_SEM_ES.has(d)) return 7
  return 12
}

export type ParticipanteNota = {
  nome: string
  documento: string
  ie?: string
  uf: string
  cidade?: string
  endereco?: string
  /** Endereço em partes (a NF-e transmitida exige cada campo). Notas antigas não têm. */
  logradouro?: string
  numero?: string
  complemento?: string
  bairro?: string
  cep?: string
  /** Código IBGE do município (7 dígitos). */
  codigoMunicipio?: string
  /** 1 contribuinte de ICMS, 2 isento, 9 não contribuinte. */
  indicadorIe?: string
  email?: string
  telefone?: string
}

/** Situação da nota na SEFAZ (transmitida pela Focus NFe). */
export type StatusSefaz = 'pendente' | 'processando' | 'autorizada' | 'rejeitada' | 'cancelada' | 'erro_envio'

export type SituacaoSefaz = {
  ambiente: 'homologacao' | 'producao'
  status: StatusSefaz
  /** Referência da nota na Focus (muda a cada nova tentativa depois de rejeição). */
  ref?: string
  tentativas?: number
  mensagem: string
  codigoSefaz?: string | null
  chave?: string | null
  danfeUrl?: string | null
  xmlUrl?: string | null
  xmlCancelamentoUrl?: string | null
  /** O envio desta referência foi recusado com certeza (a nota não existe na SEFAZ). */
  recusada?: boolean
  atualizadaEm: string
}

/**
 * Envio sem resposta: não dá para saber se a nota chegou à SEFAZ (pode estar autorizada lá).
 * Antes de reenviar, cancelar ou gerar outra é preciso consultar. Vale também para os registros
 * antigos, que não guardavam se a recusa era certa.
 */
export function envioIncerto(s: Partial<SituacaoSefaz> | null | undefined): boolean {
  return s?.status === 'erro_envio' && !!s.ref && !s.recusada
}

export const ROTULO_STATUS_SEFAZ: Record<StatusSefaz, string> = {
  pendente: 'Aguardando envio',
  processando: 'Em processamento na SEFAZ',
  autorizada: 'Autorizada',
  rejeitada: 'Rejeitada pela SEFAZ',
  cancelada: 'Cancelada na SEFAZ',
  erro_envio: 'Não enviada (erro)',
}

/** Situação na SEFAZ por escrito, para telas e impressão. */
export function rotuloSefaz(s: SituacaoSefaz): string {
  return envioIncerto(s) ? 'Envio sem confirmação' : ROTULO_STATUS_SEFAZ[s.status]
}

export type ItemEntradaNota = {
  produtoId?: string | null
  codigo: string
  descricao: string
  ncm: string
  origem?: string | null
  unidade: string
  quantidade: number
  valorUnitario: number
  /** Valor total do item já com desconto (se ausente: quantidade × valor unitário). */
  valorTotal?: number
  /** Frete próprio do item (devolução: o que a nota de compra trouxe). Ausente = parte do frete da nota. */
  valorFrete?: number
  /** Outras despesas do item que somam na nota (devolução de compra: seguro, despesas e ST cobrado). */
  outrasDespesas?: number
  /** Devolução: IPI que o fornecedor cobrou, na proporção devolvida, e quanto do item volta (%). */
  ipiDevolvido?: number
  percentualDevolvido?: number
}

/** Parte do frete que cabe ao item, com os impostos dela (na regra do NCM do item). */
export type FreteDoItem = { valor: number; baseIcms: number; valorIcms: number; basePisCofins: number; valorPis: number; valorCofins: number }

export type ItemNota = ItemEntradaNota & {
  /** Notas antigas não têm: nelas o frete foi calculado de uma vez só, em `freteIcms`. */
  frete?: FreteDoItem
  numeroItem: number
  cfop: string
  valorTotal: number
  /** CST do ICMS e de PIS/COFINS vindos do cadastro do NCM (notas antigas não têm). */
  cstIcms?: string
  cstPisCofins?: string
  baseIcms?: number
  aliquotaIcms: number
  valorIcms: number
  basePisCofins: number
  valorPis: number
  valorCofins: number
}

export type TotaisNota = {
  valorProdutos: number
  valorFrete: number
  /** Só na devolução de compra. */
  valorOutrasDespesas?: number
  valorIpiDevolvido?: number
  valorNota: number
  baseIcms: number
  valorIcms: number
  basePisCofins: number
  valorPis: number
  valorCofins: number
}

export type NotaFiscal = {
  id: string
  numero: number
  serie: string
  tipo: TipoNota
  origem: 'pedido' | 'manual'
  pedidoId?: string | null
  pedidoNumero?: string | null
  /** Nota de entrada gerada por uma devolução de venda. */
  devolucaoId?: string | null
  /** Pedido com mais de um tipo de entrega: a parte (tipo de entrega) que esta nota cobre. */
  parteId?: string | null
  parteRotulo?: string | null
  dataEmissao: string
  natureza: string
  naturezaRotulo: string
  cfop: string
  emitente: ParticipanteNota
  destinatario: ParticipanteNota
  itens: ItemNota[]
  freteIcms: { aliquota: number; valorIcms: number; basePisCofins: number; valorPis: number; valorCofins: number }
  totais: TotaisNota
  informacoesComplementares: string
  status: 'gerada' | 'cancelada'
  motivoCancelamento?: string | null
  canceladaEm?: string | null
  geradaPor?: string
  createdAt?: string
  /** Chave (44 dígitos) da NF-e que esta nota devolve/referencia — devolução de compra. */
  chaveReferenciada?: string | null
  /** Transmissão à SEFAZ pela Focus NFe; ausente = nunca transmitida. */
  sefaz?: SituacaoSefaz | null
}

const arred = (v: number) => Math.round(v * 100) / 100

/** Reparte `total` (centavos) proporcionalmente aos pesos; a sobra de arredondamento vai no maior. */
export function ratear(total: number, pesos: number[]): number[] {
  const soma = pesos.reduce((s, p) => s + p, 0)
  if (!total || !soma) return pesos.map(() => 0)
  const partes = pesos.map((p) => Math.floor((total * p) / soma))
  let sobra = total - partes.reduce((s, p) => s + p, 0)
  const ordem = pesos.map((p, i) => [p, i] as const).sort((a, b) => b[0] - a[0])
  for (let k = 0; sobra > 0; k = (k + 1) % ordem.length, sobra--) partes[ordem[k][1]]++
  return partes
}

export type EntradaCalculoNota = {
  natureza: NaturezaOperacao
  emitente: ParticipanteNota
  destinatario: ParticipanteNota
  itens: ItemEntradaNota[]
  valorFrete?: number
  config: ConfigFiscal
  /** Parametrização fiscal por NCM (8 dígitos). NCM fora daqui = tributado no padrão. */
  ncms?: Record<string, ParametrosFiscaisNcm>
}

/** CFOP pela natureza e pelas UFs envolvidas (empresa x outra parte). */
export function cfopDaOperacao(natureza: NaturezaOperacao, ufEmpresa: string, ufOutraParte: string): string {
  return !ufOutraParte || ufEmpresa.toUpperCase() === ufOutraParte.toUpperCase() ? natureza.cfopInterno : natureza.cfopInterestadual
}

/** Calcula itens, frete e totais da nota. Na entrada, a mercadoria vem da UF do destinatário (remetente). */
export function calcularNota(e: EntradaCalculoNota) {
  const { natureza, config } = e
  const ufEmpresa = e.emitente.uf
  const ufOutra = e.destinatario.uf
  const [ufDe, ufPara] = natureza.tipo === 'saida' ? [ufEmpresa, ufOutra] : [ufOutra, ufEmpresa]
  const cfop = cfopDaOperacao(natureza, ufEmpresa, ufOutra)

  const impostos = (valor: number, origemProduto?: string | null, p: ParametrosFiscaisNcm = PARAMETROS_NCM_PADRAO) => {
    // CST 40/41/60: sem ICMS destacado (isento, não tributado ou já pago por ST).
    const semIcms = p.cstIcms === '40' || p.cstIcms === '41' || p.cstIcms === '60'
    const interna = p.aliquotaIcmsInterna ?? config.aliquotaIcmsInterna
    const aliq = natureza.tributaIcms && !semIcms ? aliquotaIcms(ufDe, ufPara, origemProduto, interna) : 0
    const baseIcms = aliq > 0 ? arred(p.cstIcms === '20' ? valor * (1 - p.reducaoBaseIcms / 100) : valor) : 0
    const valorIcms = arred((baseIcms * aliq) / 100)
    const tributaPisCofins = natureza.tributaPisCofins && p.regimePisCofins === 'tributado'
    const basePisCofins = tributaPisCofins ? arred(valor - valorIcms) : 0
    return {
      aliquota: aliq,
      baseIcms,
      valorIcms,
      basePisCofins,
      valorPis: arred((basePisCofins * ALIQUOTA_PIS) / 100),
      valorCofins: arred((basePisCofins * ALIQUOTA_COFINS) / 100),
    }
  }

  // Frete: cada item leva a sua parte e paga os impostos dela na regra do próprio NCM. Assim a
  // apuração, que soma os totais, bate com a nota transmitida, que leva o frete dentro dos itens.
  const centavos = (v: unknown) => Math.round((Number(v) || 0) * 100)
  const valores = e.itens.map((item) => arred(item.valorTotal ?? item.quantidade * item.valorUnitario))
  const freteProprio = e.itens.some((i) => i.valorFrete !== undefined)
  const pesos = valores.map(centavos)
  const fretes = freteProprio
    ? e.itens.map((i) => Math.max(0, centavos(i.valorFrete)))
    : ratear(Math.max(0, centavos(e.valorFrete)), pesos.some((p) => p > 0) ? pesos : pesos.map(() => 1))
  const valorFrete = arred(fretes.reduce((s, f) => s + f, 0) / 100)

  const itens: ItemNota[] = e.itens.map((item, i) => {
    const valorTotal = valores[i]
    const parametros = e.ncms?.[item.ncm.replace(/\D/g, '')] ?? PARAMETROS_NCM_PADRAO
    const t = impostos(valorTotal, item.origem, parametros)
    const comFrete = impostos(valorTotal + fretes[i] / 100, item.origem, parametros)
    const frete: FreteDoItem = {
      valor: fretes[i] / 100,
      baseIcms: arred(comFrete.baseIcms - t.baseIcms),
      valorIcms: arred(comFrete.valorIcms - t.valorIcms),
      basePisCofins: arred(comFrete.basePisCofins - t.basePisCofins),
      valorPis: arred(comFrete.valorPis - t.valorPis),
      valorCofins: arred(comFrete.valorCofins - t.valorCofins),
    }
    return {
      ...item,
      ...(valorFrete > 0 ? { frete } : {}),
      numeroItem: i + 1,
      cfop,
      valorTotal,
      cstIcms: parametros.cstIcms,
      cstPisCofins: regimePisCofins(parametros.regimePisCofins).cst,
      baseIcms: t.baseIcms,
      aliquotaIcms: t.aliquota,
      valorIcms: t.valorIcms,
      basePisCofins: t.basePisCofins,
      valorPis: t.valorPis,
      valorCofins: t.valorCofins,
    }
  })

  const soma = (f: (i: ItemNota) => number) => arred(itens.reduce((s, i) => s + f(i), 0))
  const baseIcmsFrete = soma((i) => i.frete?.baseIcms ?? 0)
  const freteIcms = {
    aliquota: valorFrete > 0 ? itens.find((i) => i.aliquotaIcms > 0)?.aliquotaIcms ?? 0 : 0,
    valorIcms: soma((i) => i.frete?.valorIcms ?? 0),
    basePisCofins: soma((i) => i.frete?.basePisCofins ?? 0),
    valorPis: soma((i) => i.frete?.valorPis ?? 0),
    valorCofins: soma((i) => i.frete?.valorCofins ?? 0),
  }
  const valorOutrasDespesas = soma((i) => arred(i.outrasDespesas ?? 0))
  const valorIpiDevolvido = soma((i) => arred(i.ipiDevolvido ?? 0))
  const valorProdutos = soma((i) => i.valorTotal)
  const totais: TotaisNota = {
    valorProdutos,
    valorFrete,
    ...(valorOutrasDespesas ? { valorOutrasDespesas } : {}),
    ...(valorIpiDevolvido ? { valorIpiDevolvido } : {}),
    valorNota: arred(valorProdutos + valorFrete + valorOutrasDespesas + valorIpiDevolvido),
    baseIcms: arred(soma((i) => i.baseIcms ?? 0) + baseIcmsFrete),
    valorIcms: arred(soma((i) => i.valorIcms) + freteIcms.valorIcms),
    basePisCofins: arred(soma((i) => i.basePisCofins) + freteIcms.basePisCofins),
    valorPis: arred(soma((i) => i.valorPis) + freteIcms.valorPis),
    valorCofins: arred(soma((i) => i.valorCofins) + freteIcms.valorCofins),
  }
  return { cfop, itens, freteIcms, totais }
}

/** O que falta para gerar a nota (texto para a tela), ou lista vazia. */
export function validarNota(e: {
  natureza?: NaturezaOperacao
  destinatario: ParticipanteNota
  itens: ItemEntradaNota[]
  /** NCMs cadastrados e ativos (Configurações › Fiscal › NCM); ausente = não confere. */
  ncmsCadastrados?: ReadonlySet<string>
}): string[] {
  const erros: string[] = []
  if (!e.natureza) erros.push('Escolha a natureza da operação.')
  if (!e.destinatario.nome.trim()) erros.push('Informe o destinatário.')
  const doc = e.destinatario.documento.replace(/\D/g, '')
  if (doc.length !== 11 && doc.length !== 14) erros.push('CPF/CNPJ do destinatário inválido.')
  if (!/^[A-Za-z]{2}$/.test(e.destinatario.uf.trim())) erros.push('Informe a UF do destinatário.')
  if (!e.itens.length) erros.push('Inclua pelo menos um item.')
  e.itens.forEach((item, i) => {
    const n = i + 1
    if (!item.descricao.trim()) erros.push(`Item ${n}: informe a descrição.`)
    const ncm = item.ncm.replace(/\D/g, '')
    if (!/^\d{8}$/.test(ncm)) erros.push(`Item ${n} (${item.descricao || 'sem descrição'}): NCM deve ter 8 dígitos.`)
    else if (e.ncmsCadastrados && !e.ncmsCadastrados.has(ncm)) {
      erros.push(`Item ${n} (${item.descricao || 'sem descrição'}): NCM ${ncm} não está cadastrado em Configurações › Fiscal › NCM.`)
    }
    if (!(item.quantidade > 0)) erros.push(`Item ${n}: quantidade deve ser maior que zero.`)
    if (!(item.valorUnitario > 0)) erros.push(`Item ${n}: valor unitário deve ser maior que zero.`)
  })
  return erros
}

/** Motivo de cancelamento: mínimo de 15 caracteres (regra da SEFAZ). */
export function validarMotivoCancelamento(motivo: string): string {
  return motivo.trim().length >= 15 ? '' : 'Escreva o motivo do cancelamento com pelo menos 15 caracteres.'
}

// ─── Apuração (Lucro Real) ───────────────────────────────────────────────────

export type CreditosInformados = {
  /** ICMS destacado nas notas de compra do mês (crédito). */
  icmsCompras: number
  /** Base de crédito de PIS/COFINS das compras do mês (mercadorias para revenda, insumos). */
  baseCreditoPisCofinsCompras: number
  /** Saldo credor de ICMS vindo do mês anterior. */
  saldoCredorIcmsAnterior: number
  /** Lucro real do período (lucro contábil ajustado pelo LALUR). */
  lucroRealPeriodo: number
}

export const CREDITOS_VAZIOS: CreditosInformados = {
  icmsCompras: 0,
  baseCreditoPisCofinsCompras: 0,
  saldoCredorIcmsAnterior: 0,
  lucroRealPeriodo: 0,
}

export type LinhaApuracao = { imposto: string; debitos: number; creditos: number; aRecolher: number; saldoCredor: number }

export type Apuracao = {
  competencia: string
  notasSaida: number
  notasEntrada: number
  faturamento: number
  linhas: LinhaApuracao[]
  irpj: number
  adicionalIrpj: number
  csll: number
  totalARecolher: number
}

export function notasDaCompetencia(notas: NotaFiscal[], competencia: string): NotaFiscal[] {
  return notas.filter((n) => n.status === 'gerada' && n.dataEmissao.slice(0, 7) === competencia)
}

export function apurarLucroReal(notas: NotaFiscal[], competencia: string, cred: CreditosInformados, meses = 1): Apuracao {
  const doMes = notasDaCompetencia(notas, competencia)
  const saidas = doMes.filter((n) => n.tipo === 'saida')
  const entradas = doMes.filter((n) => n.tipo === 'entrada')
  const soma = (lista: NotaFiscal[], f: (t: TotaisNota) => number) => arred(lista.reduce((s, n) => s + f(n.totais), 0))

  const linha = (imposto: string, debitos: number, creditos: number): LinhaApuracao => {
    const saldo = arred(debitos - creditos)
    return { imposto, debitos, creditos, aRecolher: saldo > 0 ? saldo : 0, saldoCredor: saldo < 0 ? arred(-saldo) : 0 }
  }

  const base = Math.max(0, Number(cred.baseCreditoPisCofinsCompras) || 0)
  const icms = linha(
    'ICMS',
    soma(saidas, (t) => t.valorIcms),
    arred(soma(entradas, (t) => t.valorIcms) + Math.max(0, Number(cred.icmsCompras) || 0) + Math.max(0, Number(cred.saldoCredorIcmsAnterior) || 0))
  )
  const pis = linha('PIS', soma(saidas, (t) => t.valorPis), arred(soma(entradas, (t) => t.valorPis) + (base * ALIQUOTA_PIS) / 100))
  const cofins = linha('COFINS', soma(saidas, (t) => t.valorCofins), arred(soma(entradas, (t) => t.valorCofins) + (base * ALIQUOTA_COFINS) / 100))

  const lucro = Math.max(0, Number(cred.lucroRealPeriodo) || 0)
  const irpj = arred((lucro * ALIQUOTA_IRPJ) / 100)
  const adicionalIrpj = arred((Math.max(0, lucro - LIMITE_ADICIONAL_IRPJ_MES * meses) * ADICIONAL_IRPJ) / 100)
  const csll = arred((lucro * ALIQUOTA_CSLL) / 100)
  const linhas = [icms, pis, cofins]
  return {
    competencia,
    notasSaida: saidas.length,
    notasEntrada: entradas.length,
    faturamento: soma(saidas.filter((n) => n.natureza === 'venda'), (t) => t.valorNota),
    linhas,
    irpj,
    adicionalIrpj,
    csll,
    totalARecolher: arred(linhas.reduce((s, l) => s + l.aRecolher, 0) + irpj + adicionalIrpj + csll),
  }
}
