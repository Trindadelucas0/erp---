/**
 * Conciliação bancária na API local: o extrato do banco (CSV ou OFX) contra os movimentos
 * financeiros do sistema (baixas de contas a pagar/receber e recebimentos do caixa).
 *
 *   GET  /conciliacao-bancaria?contaEmpresaId=&dataDe=&dataAte=&tipo=&status=&extratoId=
 *        → { totais, extrato, sistema, sugestoes }
 *   GET  /conciliacao-bancaria/extratos                  → { extratos } (arquivos importados)
 *   GET  /conciliacao-bancaria/extratos/modelo.csv       → modelo do CSV (texto)
 *   POST /conciliacao-bancaria/extratos                  { contaEmpresaId, nomeArquivo, base64Arquivo }
 *        → { importadas, duplicadas, extratoId }
 *   DELETE /conciliacao-bancaria/extratos/:id            → exclui o extrato sem linha conciliada
 *   POST /conciliacao-bancaria/conciliacoes              { contaEmpresaId, linhaIds, baixas:[{ baixaId }] }
 *   POST /conciliacao-bancaria/conciliacoes/:id/desvincular
 *   POST /conciliacao-bancaria/lancamentos               { direcao, planoFinanceiroId, data, valor, historico, documento, contaEmpresaId }
 *        → cria o título já baixado (tarifa, rendimento...) e o movimento, para conciliar.
 *
 * Linha do extrato e movimento do sistema usam o mesmo sinal: entrada positiva, saída negativa.
 * A conciliação só fecha quando as somas dos dois lados são iguais.
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { movimentoDeRecebimento, registrarMovimento } from '@/lib/servidor/baixas'
import { proximoCodigo } from '@/lib/servidor/financeiro-vendas'

export class ErroConciliacao extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number; texto?: { conteudo: string; tipo: string; arquivo: string } }

const arred = (v: number) => Math.round(v * 100) / 100
const centavos = (v: unknown) => Math.round((Number(v) || 0) * 100)
const DIA_MS = 86_400_000
/** Movimento e linha com o mesmo valor e até este tanto de dias de diferença viram sugestão. */
const DIAS_DA_SUGESTAO = 3

export const MODELO_CSV = [
  'data;historico;documento;valor',
  '05/12/2026;PIX RECEBIDO CLIENTE EXEMPLO;123456;1500,00',
  '06/12/2026;PAGAMENTO BOLETO FORNECEDOR EXEMPLO;789;-320,50',
  '',
].join('\r\n')

export type LinhaLida = { data: string; historico: string; documento: string | null; valor: number; idBanco?: string }

function dataIso(texto: string): string | null {
  const t = texto.trim()
  let m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(t)
  if (m) return `${m[3]}-${m[2]}-${m[1]}`
  m = /^(\d{4})-(\d{2})-(\d{2})/.exec(t)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{4})(\d{2})(\d{2})/.exec(t)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

/** "1.500,00", "-320,50", "1500.00" → número; texto que não é valor → null. */
function valorDoTexto(texto: string): number | null {
  let t = texto.trim().replace(/R\$|\s/g, '')
  if (!t) return null
  // Com vírgula, ela é o decimal e o ponto é milhar (formato brasileiro).
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  // Sem vírgula, ponto que separa grupos de 3 algarismos também é milhar ("1.500" = 1500), como em lib/numero-brasileiro.
  else if (/^[+-]?[1-9]\d{0,2}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '')
  const n = Number(t)
  return Number.isFinite(n) ? arred(n) : null
}

/** Separa as colunas respeitando as aspas: "1.500,50" é um valor só, mesmo com a vírgula separando. */
function colunasDoCsv(linha: string, separador: string): string[] {
  const colunas: string[] = []
  let atual = ''
  let aspas = false
  for (let i = 0; i < linha.length; i++) {
    const c = linha[i]
    if (c === '"' && aspas && linha[i + 1] === '"') {
      atual += '"'
      i++
    } else if (c === '"' && (aspas || !atual.trim())) aspas = !aspas
    else if (c === separador && !aspas) {
      colunas.push(atual.trim())
      atual = ''
    } else atual += c
  }
  return [...colunas, atual.trim()]
}

/** CSV do modelo: data;historico;documento;valor (cabeçalho opcional; aceita ; ou ,). */
export function lerExtratoCsv(texto: string): LinhaLida[] {
  const linhas = texto.replace(/^﻿/, '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  if (!linhas.length) throw new ErroConciliacao('O arquivo está vazio.')
  const separador = linhas[0].includes(';') ? ';' : ','
  const lidas: LinhaLida[] = []
  linhas.forEach((linha, i) => {
    const colunas = colunasDoCsv(linha, separador)
    const data = dataIso(colunas[0] ?? '')
    if (!data) {
      // A primeira linha sem data é o cabeçalho; qualquer outra é erro do arquivo.
      if (i === 0) return
      throw new ErroConciliacao(`Linha ${i + 1} do arquivo: a data "${colunas[0] ?? ''}" não está no formato dd/mm/aaaa.`)
    }
    if (colunas.length < 4) throw new ErroConciliacao(`Linha ${i + 1} do arquivo: esperado data, histórico, documento e valor (4 colunas). Baixe o modelo.`)
    const ultima = colunas[colunas.length - 1]
    // "-1500,50" sem aspas num arquivo separado por vírgula vira duas colunas: importar só os centavos seria pior que recusar.
    if (separador === ',' && colunas.length > 4 && /^\d{1,2}$/.test(ultima) && /^[-+]?(R\$)?\s*[-+]?[\d.]+$/.test(colunas[colunas.length - 2])) {
      throw new ErroConciliacao(`Linha ${i + 1} do arquivo: o valor "${colunas[colunas.length - 2]},${ultima}" usa vírgula, e a vírgula também separa as colunas. Salve o CSV separado por ponto e vírgula (;) ou com o valor entre aspas.`)
    }
    // No CSV, ponto seguido de três números é milhar ("1.500" = mil e quinhentos).
    const valor = valorDoTexto(/^\D*\d{1,3}(\.\d{3})+$/.test(ultima) ? ultima.replace(/\./g, '') : ultima)
    if (valor == null || valor === 0) throw new ErroConciliacao(`Linha ${i + 1} do arquivo: o valor "${colunas[colunas.length - 1]}" não é válido.`)
    lidas.push({ data, historico: colunas[1] || 'Sem histórico', documento: colunas[2] || null, valor })
  })
  if (!lidas.length) throw new ErroConciliacao('O arquivo não tem nenhuma linha de lançamento.')
  return lidas
}

/** OFX do banco: um lançamento por <STMTTRN>. */
export function lerExtratoOfx(texto: string): LinhaLida[] {
  const campo = (bloco: string, nome: string) => new RegExp(`<${nome}>([^<\\r\\n]*)`, 'i').exec(bloco)?.[1]?.trim() ?? ''
  const lidas: LinhaLida[] = []
  for (const bloco of texto.split(/<STMTTRN>/i).slice(1)) {
    const data = dataIso(campo(bloco, 'DTPOSTED'))
    const valor = valorDoTexto(campo(bloco, 'TRNAMT'))
    if (!data || valor == null || valor === 0) continue
    lidas.push({
      data,
      historico: campo(bloco, 'MEMO') || campo(bloco, 'NAME') || 'Sem histórico',
      documento: campo(bloco, 'CHECKNUM') || campo(bloco, 'REFNUM') || null,
      valor,
      idBanco: campo(bloco, 'FITID') || undefined,
    })
  }
  if (!lidas.length) throw new ErroConciliacao('Não achei lançamentos (<STMTTRN>) neste arquivo OFX.')
  return lidas
}

const linhasDoExtrato = (banco: Banco) => colecao(banco, 'linhasExtrato')
const movimentos = (banco: Banco) => colecao(banco, 'movimentacoesFinanceiras')
const valorDoMovimento = (m: Registro) => (m.tipo === 'entrada' ? 1 : -1) * arred(Number(m.valor) || 0)
const origemDoMovimento = (m: Registro): 'pagar' | 'receber' => (movimentoDeRecebimento(m) ? 'receber' : 'pagar')

function contaBancaria(banco: Banco, id: unknown): Registro {
  const conta = colecao(banco, 'contas').find((c) => c.id === id)
  if (!conta) throw new ErroConciliacao('Selecione a conta bancária.')
  return conta
}

/** Pares (linha do extrato, movimento) com o mesmo valor e data próxima, um a um. */
export function sugerirPares(linhas: Registro[], movs: Registro[]): { linhaId: string; baixaId: string; origem: 'pagar' | 'receber' }[] {
  const usados = new Set<string>()
  const pares: { linhaId: string; baixaId: string; origem: 'pagar' | 'receber' }[] = []
  const dia = (d: unknown) => new Date(`${String(d).slice(0, 10)}T12:00:00Z`).getTime()
  for (const linha of linhas) {
    if (linha.conciliacaoId) continue
    const candidato = movs
      .filter((m) => !m.conciliacaoId && !usados.has(String(m.id)) && centavos(valorDoMovimento(m)) === centavos(linha.valor))
      .map((m) => ({ m, distancia: Math.abs(dia(m.data) - dia(linha.data)) }))
      .filter((x) => x.distancia <= DIAS_DA_SUGESTAO * DIA_MS)
      .sort((a, b) => a.distancia - b.distancia)[0]
    if (!candidato) continue
    usados.add(String(candidato.m.id))
    pares.push({ linhaId: String(linha.id), baixaId: String(candidato.m.id), origem: origemDoMovimento(candidato.m) })
  }
  return pares
}

function consultar(banco: Banco, params: URLSearchParams) {
  const conta = contaBancaria(banco, params.get('contaEmpresaId'))
  const extrato = params.get('extratoId') ? colecao(banco, 'extratosBancarios').find((e) => e.id === params.get('extratoId')) : undefined
  // Vindo da tela Extratos, vale o período do próprio arquivo.
  const de = String(extrato?.periodoDe ?? params.get('dataDe') ?? '0000-01-01')
  const ate = String(extrato?.periodoAte ?? params.get('dataAte') ?? '9999-12-31')
  const noPeriodo = (r: Registro) => String(r.data).slice(0, 10) >= de && String(r.data).slice(0, 10) <= ate
  const porData = (a: Registro, b: Registro) => String(a.data).localeCompare(String(b.data)) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? ''))

  const linhas = linhasDoExtrato(banco)
    .filter((l) => l.contaEmpresaId === conta.id && noPeriodo(l) && (!extrato || l.extratoId === extrato.id))
    .sort(porData)
  const movs = movimentos(banco).filter((m) => m.contaId === conta.id && noPeriodo(m)).sort(porData)
  const sugestoes = sugerirPares(linhas, movs)
  const linhaSugerida = new Set(sugestoes.map((s) => s.linhaId))
  const movSugerido = new Set(sugestoes.map((s) => s.baixaId))

  const extratoTela = linhas.map((l) => ({
    id: String(l.id),
    data: String(l.data),
    historico: String(l.historico ?? ''),
    documento: (l.documento as string) ?? null,
    valor: arred(Number(l.valor) || 0),
    conciliacaoId: (l.conciliacaoId as string) ?? null,
    status: l.conciliacaoId ? ('conciliado' as const) : linhaSugerida.has(String(l.id)) ? ('pendente' as const) : ('nao_identificado' as const),
  }))
  const sistemaTela = movs.map((m) => ({
    id: String(m.id),
    origem: origemDoMovimento(m),
    data: String(m.data),
    documento: (m.documento as string) ?? null,
    descricao: String(m.descricao ?? ''),
    pessoa: null,
    valor: valorDoMovimento(m),
    conciliacaoId: (m.conciliacaoId as string) ?? null,
    status: m.conciliacaoId ? ('conciliado' as const) : movSugerido.has(String(m.id)) ? ('pendente' as const) : ('nao_encontrado' as const),
  }))

  // Totais em valor absoluto, para os três estados somarem o total do extrato.
  const soma = (status?: string) => arred(extratoTela.filter((l) => !status || l.status === status).reduce((s, l) => s + Math.abs(l.valor), 0))
  const conta_ = (status: string) => extratoTela.filter((l) => l.status === status).length
  const totais = {
    totalExtrato: soma(),
    conciliado: soma('conciliado'),
    pendente: soma('pendente'),
    naoIdentificado: soma('nao_identificado'),
    quantidadeExtrato: extratoTela.length,
    quantidadeConciliada: conta_('conciliado'),
    quantidadePendente: conta_('pendente'),
    quantidadeNaoIdentificada: conta_('nao_identificado'),
  }

  const tipo = params.get('tipo')
  const status = params.get('status')
  const passa = (l: { valor: number; status: string }) =>
    (!tipo || (tipo === 'credito' ? l.valor > 0 : l.valor < 0)) && (!status || l.status === status)
  const extratoFiltrado = extratoTela.filter(passa)
  const sistemaFiltrado = sistemaTela.filter(passa)
  return {
    totais,
    extrato: { linhas: extratoFiltrado, pagina: 1, total: extratoFiltrado.length },
    sistema: { linhas: sistemaFiltrado, pagina: 1, total: sistemaFiltrado.length },
    sugestoes,
  }
}

function importar(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const conta = contaBancaria(banco, corpo.contaEmpresaId)
  const nome = String(corpo.nomeArquivo ?? '').trim() || 'extrato'
  const extensao = nome.toLowerCase().split('.').pop() ?? ''
  if (extensao === 'xlsx' || extensao === 'xls') {
    throw new ErroConciliacao('Planilha do Excel não é aceita. Salve como CSV (use "Baixar modelo") ou importe o OFX do banco.')
  }
  const base64 = String(corpo.base64Arquivo ?? '')
  if (!base64) throw new ErroConciliacao('Arquivo do extrato não enviado.')
  if (base64.length > 4_000_000) throw new ErroConciliacao('Arquivo grande demais (limite de 3 MB).')
  const bytes = Buffer.from(base64, 'base64')
  // Extrato de banco costuma vir em Latin-1; se o UTF-8 tiver caractere inválido, lê como Latin-1.
  const utf8 = bytes.toString('utf8')
  const texto = utf8.includes('�') ? bytes.toString('latin1') : utf8
  const ehOfx = extensao === 'ofx' || /<OFX>/i.test(texto)
  const lidas = ehOfx ? lerExtratoOfx(texto) : lerExtratoCsv(texto)
  return gravarLinhasDoExtrato(banco, conta, lidas, { arquivo: nome, origem: ehOfx ? 'ofx' : 'csv', usuario: String(usuario.nome ?? usuario.name ?? '') })
}

/** Grava as linhas lidas (de arquivo ou direto do banco) na conta, pulando as que já existem. */
export function gravarLinhasDoExtrato(banco: Banco, conta: Registro, lidas: LinhaLida[], origem: { arquivo: string; origem: string; usuario: string }) {
  // O mesmo identificador do banco só é o mesmo lançamento com a mesma data e o mesmo valor: há banco
  // que recomeça a numeração. As linhas antigas têm o identificador só dentro da chave.
  const identidade = (idBanco: string, data: unknown, valor: unknown) => `id:${idBanco}|${String(data).slice(0, 10)}|${centavos(valor)}`
  const existentes = new Map<string, number>()
  for (const l of linhasDoExtrato(banco)) {
    if (l.contaEmpresaId !== conta.id) continue
    const semOrdem = String(l.chave).replace(/#\d+$/, '')
    const idBanco = l.idBanco ? String(l.idBanco) : semOrdem.startsWith('id:') ? semOrdem.slice(3) : ''
    const chave = idBanco ? identidade(idBanco, l.data, l.valor) : semOrdem
    existentes.set(chave, (existentes.get(chave) ?? 0) + 1)
  }
  const extratoId = novoId()
  const vezes = new Map<string, number>()
  let duplicadas = 0
  const novas: Registro[] = []
  for (const l of lidas) {
    const base = l.idBanco ? identidade(l.idBanco, l.data, l.valor) : `${l.data}|${centavos(l.valor)}|${l.historico.toLowerCase()}|${l.documento ?? ''}`
    // Dois lançamentos iguais no mesmo arquivo são dois lançamentos: a chave leva a ordem.
    const n = (vezes.get(base) ?? 0) + 1
    vezes.set(base, n)
    const chave = `${base}#${n}`
    if (n <= (existentes.get(base) ?? 0)) {
      duplicadas++
      continue
    }
    novas.push({
      id: novoId(),
      extratoId,
      contaEmpresaId: conta.id,
      data: l.data,
      historico: l.historico,
      documento: l.documento,
      valor: l.valor,
      conciliacaoId: null,
      chave,
      ...(l.idBanco ? { idBanco: l.idBanco } : {}),
      createdAt: new Date().toISOString(),
    })
  }
  if (novas.length) {
    linhasDoExtrato(banco).push(...novas)
    const datas = novas.map((l) => String(l.data)).sort()
    colecao(banco, 'extratosBancarios').push({
      id: extratoId,
      contaEmpresaId: conta.id,
      arquivo: origem.arquivo,
      origem: origem.origem,
      periodoDe: datas[0],
      periodoAte: datas[datas.length - 1],
      linhas: novas.length,
      usuario: origem.usuario,
      importadoEm: new Date().toISOString(),
    })
  }
  return { importadas: novas.length, duplicadas, extratoId: novas.length ? extratoId : null }
}

function conciliar(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const conta = contaBancaria(banco, corpo.contaEmpresaId)
  const linhaIds = Array.isArray(corpo.linhaIds) ? (corpo.linhaIds as unknown[]).map(String) : []
  const movIds = Array.isArray(corpo.baixas) ? (corpo.baixas as { baixaId?: unknown }[]).map((b) => String(b.baixaId)) : []
  if (!linhaIds.length || !movIds.length) throw new ErroConciliacao('Selecione ao menos uma linha do extrato e uma movimentação do sistema.')
  const linhas = linhaIds.map((id) => linhasDoExtrato(banco).find((l) => l.id === id && l.contaEmpresaId === conta.id))
  const movs = movIds.map((id) => movimentos(banco).find((m) => m.id === id && m.contaId === conta.id))
  if (linhas.some((l) => !l) || movs.some((m) => !m)) throw new ErroConciliacao('Linha ou movimentação não encontrada nesta conta. Busque de novo.', 404)
  const jaFeita = [...linhas, ...movs].find((r) => r!.conciliacaoId)
  if (jaFeita) throw new ErroConciliacao('Há item já conciliado na seleção. Desvincule antes de conciliar de novo.', 409)
  const somaExtrato = linhas.reduce((s, l) => s + centavos(l!.valor), 0)
  const somaSistema = movs.reduce((s, m) => s + centavos(valorDoMovimento(m!)), 0)
  if (somaExtrato !== somaSistema) {
    throw new ErroConciliacao(`Valor divergente: extrato ${(somaExtrato / 100).toFixed(2)} e sistema ${(somaSistema / 100).toFixed(2)}.`, 409)
  }
  const conciliacao = {
    id: novoId(),
    contaEmpresaId: conta.id,
    linhaIds,
    movimentoIds: movIds,
    valor: somaExtrato / 100,
    usuario: String(usuario.nome ?? usuario.name ?? ''),
    criadaEm: new Date().toISOString(),
  }
  colecao(banco, 'conciliacoesBancarias').push(conciliacao)
  for (const l of linhas) l!.conciliacaoId = conciliacao.id
  for (const m of movs) {
    m!.conciliacaoId = conciliacao.id
    m!.conciliada = true
  }
  return conciliacao
}

function desvincular(banco: Banco, id: string) {
  const lista = colecao(banco, 'conciliacoesBancarias')
  const indice = lista.findIndex((c) => c.id === id)
  if (indice < 0) throw new ErroConciliacao('Conciliação não encontrada.', 404)
  for (const l of linhasDoExtrato(banco)) if (l.conciliacaoId === id) l.conciliacaoId = null
  for (const m of movimentos(banco)) {
    if (m.conciliacaoId !== id) continue
    m.conciliacaoId = null
    m.conciliada = false
  }
  lista.splice(indice, 1)
}

/** Lançamento que só existe no banco (tarifa, rendimento): título já baixado + movimento na conta. */
function lancar(banco: Banco, corpo: Record<string, unknown>, usuario: Registro) {
  const conta = contaBancaria(banco, corpo.contaEmpresaId)
  const entrada = corpo.direcao === 'entrada'
  const valor = arred(Math.abs(Number(corpo.valor) || 0))
  if (!(valor > 0)) throw new ErroConciliacao('Informe o valor do lançamento.')
  const data = String(corpo.data ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) throw new ErroConciliacao('Informe a data do lançamento.')
  const historico = String(corpo.historico ?? '').trim()
  if (!historico) throw new ErroConciliacao('Informe o histórico do lançamento.')
  const plano = colecao(banco, 'planosFinanceiros').find((p) => p.id === corpo.planoFinanceiroId)
  if (!plano) throw new ErroConciliacao('Escolha o plano financeiro.')
  const titulos = colecao(banco, entrada ? 'contasAReceber' : 'contasAPagar')
  const codigo = proximoCodigo(banco, titulos, entrada ? 'CR' : 'CP')
  const agora = new Date().toISOString()
  const nomeConta = String(conta.nome ?? conta.descricao ?? '')
  const baixa = {
    id: novoId(),
    pagoEm: data,
    valorPrincipal: valor,
    valorJuros: 0,
    valorMulta: 0,
    valorDesconto: 0,
    valorTotalPago: valor,
    canceladaEm: null,
    observacao: 'Lançamento criado na conciliação bancária.',
    createdAt: agora,
    usuario: { id: String(usuario.id), name: String(usuario.nome ?? '') },
    conta: { id: String(conta.id), nome: nomeConta },
    parcelaId: '',
    numeroParcela: 1,
  }
  const titulo: Registro = {
    id: novoId(),
    codigo,
    codigoExibicao: codigo,
    tipo: 'outros',
    pessoaId: null,
    pessoa: { id: null, nome: nomeConta || 'Lançamento bancário', nomeFantasia: null, documento: null },
    planoFinanceiroId: plano.id,
    planoFinanceiro: { id: plano.id, codigo: plano.codigo, nome: plano.nome },
    origem: 'conciliacao',
    origemId: null,
    numeroDocumento: corpo.documento ? String(corpo.documento) : null,
    dataEmissao: data,
    dataCadastro: data,
    vencimento: data,
    status: 'pago',
    valorTotal: valor,
    valorDesconto: 0,
    valorJuros: 0,
    valorMulta: 0,
    valorLiquido: valor,
    saldoDevedor: 0,
    valorPagoPrincipal: valor,
    totalJurosBaixas: 0,
    totalMultaBaixas: 0,
    parcelaId: null,
    observacao: historico,
    parcelas: [],
    baixas: [baixa],
    createdAt: agora,
    updatedAt: agora,
  }
  // Lançamento nascido de uma linha do extrato: confere a linha antes de gravar qualquer coisa.
  const linhaId = corpo.linhaId ? String(corpo.linhaId) : ''
  if (linhaId) {
    const linha = linhasDoExtrato(banco).find((l) => l.id === linhaId && l.contaEmpresaId === conta.id)
    if (!linha) throw new ErroConciliacao('A linha do extrato não foi encontrada nesta conta. Busque de novo.', 404)
    if (linha.conciliacaoId) throw new ErroConciliacao('Esta linha do extrato já está conciliada.', 409)
    if (centavos(linha.valor) !== centavos(entrada ? valor : -valor)) {
      throw new ErroConciliacao(
        `O lançamento (${(entrada ? valor : -valor).toFixed(2)}) é diferente da linha do extrato (${Number(linha.valor).toFixed(2)}). Acerte o valor e o tipo, ou desmarque a linha.`,
        409
      )
    }
  }
  baixa.parcelaId = String(titulo.id)
  titulos.push(titulo)
  registrarMovimento(banco, {
    tipo: entrada ? 'entrada' : 'saida',
    contaId: String(conta.id),
    valor,
    data,
    descricao: `${historico} (${codigo})`,
    origem: entrada ? 'contas-a-receber' : 'contas-a-pagar',
    origemId: baixa.id,
  })
  // Com a linha marcada, já sai conciliado (mesmo valor, conferido acima).
  let conciliacaoId: string | null = null
  if (linhaId) {
    const movimento = movimentos(banco).find((m) => m.origemId === baixa.id)!
    conciliacaoId = conciliar(banco, { contaEmpresaId: conta.id, linhaIds: [linhaId], baixas: [{ baixaId: movimento.id }] }, usuario).id
  }
  return { titulo: { id: titulo.id, codigo }, baixaId: baixa.id, conciliacaoId }
}

/** Exclui um extrato importado (ex.: na conta errada), desde que nenhuma linha dele esteja conciliada. */
function excluirExtrato(banco: Banco, id: string) {
  const extratos = colecao(banco, 'extratosBancarios')
  const indice = extratos.findIndex((e) => e.id === id)
  if (indice < 0) throw new ErroConciliacao('Extrato não encontrado.', 404)
  const doExtrato = linhasDoExtrato(banco).filter((l) => l.extratoId === id)
  const conciliadas = doExtrato.filter((l) => l.conciliacaoId).length
  if (conciliadas) {
    throw new ErroConciliacao(
      `Este extrato tem ${conciliadas} linha(s) conciliada(s). Desvincule-as na Conciliação bancária antes de excluir.`,
      409
    )
  }
  banco.linhasExtrato = linhasDoExtrato(banco).filter((l) => l.extratoId !== id)
  extratos.splice(indice, 1)
  return { ok: true, linhasExcluidas: doExtrato.length }
}

export function tratarConciliacao(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>, usuario: Registro): Resposta {
  const [, recurso, id, acao] = segmentos

  if (metodo === 'GET' && !recurso) return { corpo: consultar(banco, params) }

  if (recurso === 'extratos') {
    if (metodo === 'GET' && id === 'modelo.csv') {
      return { corpo: null, texto: { conteudo: MODELO_CSV, tipo: 'text/csv; charset=utf-8', arquivo: 'modelo-extrato.csv' } }
    }
    if (metodo === 'GET' && !id) {
      const contas = colecao(banco, 'contas')
      const extratos = [...colecao(banco, 'extratosBancarios')]
        .sort((a, b) => String(b.importadoEm).localeCompare(String(a.importadoEm)))
        .map((e) => ({ ...e, conta: String(contas.find((c) => c.id === e.contaEmpresaId)?.nome ?? '—') }))
      return { corpo: { extratos } }
    }
    if (metodo === 'POST' && !id) return { corpo: importar(banco, corpo, usuario), status: 201 }
    if (metodo === 'DELETE' && id) return { corpo: excluirExtrato(banco, id) }
  }

  if (recurso === 'conciliacoes' && metodo === 'POST') {
    if (!id) return { corpo: { conciliacao: conciliar(banco, corpo, usuario) }, status: 201 }
    if (acao === 'desvincular') {
      desvincular(banco, id)
      return { corpo: { ok: true } }
    }
  }

  if (recurso === 'lancamentos' && metodo === 'POST' && !id) return { corpo: lancar(banco, corpo, usuario), status: 201 }

  throw new ErroConciliacao('Rota da conciliação bancária não encontrada.', 404)
}
