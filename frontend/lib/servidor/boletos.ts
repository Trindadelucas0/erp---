/**
 * Boletos registrados no banco (por enquanto: Banco Inter). O banco é o do parâmetro de boleto;
 * tudo aqui fala com o conector (lib/servidor/boleto-bancos), nunca com um banco específico.
 *
 *   GET  /boletos                        → boletos dos títulos a receber
 *   POST /boletos/sincronizar            → envia os pendentes e confere os emitidos no banco
 *   POST /boletos/:contaId/emitir        → emite (ou tenta de novo) o boleto de um título
 *   POST /boletos/:contaId/atualizar     → consulta o banco; pago = baixa automática
 *   POST /boletos/:contaId/cancelar      → { motivo } cancela no banco
 *   GET  /boletos/:contaId/pdf           → { nome, base64 }
 *   POST /parametros-boleto/:id/testar-conexao   (bancos integrados)
 *   POST /parametros-boleto/:id/aviso-banco      → cadastra no banco o endereço do aviso de pagamento
 *   POST /webhooks/boleto/:parametroId/:segredo  → o banco avisa (sem login; o sistema confere no banco)
 *
 * A venda não espera o banco: o título sai com o boleto "pendente" e o envio acontece logo depois,
 * fora da gravação da venda. Se o banco falhar, a venda fica de pé e o boleto pode ser tentado de novo.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { baixarTituloPorBoleto } from '@/lib/servidor/baixas'
import { modoHomologacao } from '@/lib/servidor/homologacao'
import { ErroRecebimento, hojeLocalFinanceiro } from '@/lib/servidor/financeiro-vendas'
import { CODIGO_BANCO } from '@/lib/financeiro/boleto-codigo'
import { rotuloBancoParametro, type BoletoDaLista, type SituacaoBoleto } from '@/lib/parametros-boleto'
import { conectorDoBanco, conectorExtratoDoBanco, conectorPixDoBanco, credenciaisDoParametro, faltasDoParametro } from '@/lib/servidor/boleto-bancos'
import { testarPixDoParametro } from '@/lib/servidor/pix-cobranca'
import { testarExtratoDoParametro } from '@/lib/servidor/extrato-banco'
import type { BoletoNoBanco, ConectorBoleto, CredenciaisBoleto, PagadorBoleto, PedidoDeBoleto } from '@/lib/servidor/boleto-bancos/tipos'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const moeda = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
const agora = () => new Date().toISOString()
const mensagemDe = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado ao falar com o banco.')

type Boleto = Record<string, unknown> & { id: string; status: SituacaoBoleto }

const boletoDe = (c: Registro) => (c.boleto as Boleto | undefined) ?? null
const tituloAberto = (c: Registro) => c.status === 'aberto' || c.status === 'parcial'
const ehReal = (b: Boleto | null): b is Boleto => !!b && b.real === true

/** O boleto está no banco com um valor que não é mais o saldo do título (devolução, baixa parcial, estorno). */
function boletoComValorAntigo(c: Registro): boolean {
  const b = boletoDe(c)
  if (!ehReal(b) || !tituloAberto(c) || b.status !== 'emitido' || !b.idNoBanco || typeof b.valor !== 'number') return false
  return Math.abs(b.valor - (Number(c.saldoDevedor) || 0)) > 0.009
}

/** Esperas da consulta logo depois de emitir (o banco processa em segundos). Os testes zeram. */
export const configuracaoBoletos = { esperaMs: 1200, consultas: 5 }

export function parametroPadraoDeBoleto(banco: Banco): Registro | null {
  return colecao(banco, 'parametrosBoleto').find((x) => x.padrao === true && x.ativo !== false) ?? null
}

/** Dados do cliente que o banco exige no boleto. Devolve o pagador ou a frase do que falta. */
export function pagadorDaConta(banco: Banco, c: Registro): PagadorBoleto | string {
  const pessoa = (c.pessoa as { id?: string; nome?: string; documento?: string } | null) ?? null
  const id = String(c.pessoaId ?? pessoa?.id ?? '')
  const cliente = colecao(banco, 'clientes').find((x) => x.id === id)
  const nome = String(cliente?.nome ?? pessoa?.nome ?? '').trim()
  if (!cliente) return `O cliente ${nome || 'deste título'} não está no cadastro de clientes: o boleto precisa de CPF/CNPJ e endereço.`
  const documento = soDigitos(cliente.tipo === 'PF' ? cliente.cpf ?? cliente.cnpj : cliente.cnpj ?? cliente.cpf) || soDigitos(pessoa?.documento)
  const faltas: string[] = []
  if (documento.length !== 11 && documento.length !== 14) faltas.push('CPF/CNPJ')
  if (!nome) faltas.push('nome')
  if (!String(cliente.logradouro ?? '').trim()) faltas.push('logradouro')
  if (!String(cliente.cidade ?? '').trim()) faltas.push('cidade')
  if (!/^[A-Za-z]{2}$/.test(String(cliente.estado ?? '').trim())) faltas.push('UF')
  if (soDigitos(cliente.cep).length !== 8) faltas.push('CEP')
  if (faltas.length) return `Cliente ${nome || id} sem dados para o boleto: falta ${faltas.join(', ')}. Complete em Cadastros › Clientes.`
  const email = String(cliente.email ?? '').trim()
  return {
    cpfCnpj: documento,
    tipoPessoa: documento.length === 14 ? 'JURIDICA' : 'FISICA',
    nome,
    endereco: String(cliente.logradouro).trim(),
    numero: String(cliente.numero ?? '').trim(),
    complemento: String(cliente.complemento ?? '').trim(),
    bairro: String(cliente.bairro ?? '').trim(),
    cidade: String(cliente.cidade).trim(),
    uf: String(cliente.estado).trim().toUpperCase(),
    cep: soDigitos(cliente.cep),
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
  }
}

/** Monta o pedido de boleto de um título. Lança ErroRecebimento com a frase do que impede. */
export function pedidoDeBoletoDaConta(banco: Banco, p: Registro, c: Registro, conector: ConectorBoleto, seuNumero: string): PedidoDeBoleto {
  const valor = Math.round((Number(c.saldoDevedor) || 0) * 100) / 100
  if (valor + 0.001 < conector.valorMinimo) {
    throw new ErroRecebimento(`O título ${c.codigo} (${moeda(valor)}) fica abaixo do menor boleto que o ${conector.nome} aceita (${moeda(conector.valorMinimo)}).`)
  }
  const vencimento = String(c.vencimento ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vencimento)) throw new ErroRecebimento(`O título ${c.codigo} está sem vencimento.`)
  if (vencimento < hojeLocalFinanceiro()) {
    throw new ErroRecebimento(`O título ${c.codigo} venceu em ${vencimento.split('-').reverse().join('/')}: o banco não emite boleto com vencimento passado. Ajuste o vencimento do título.`)
  }
  const pagador = pagadorDaConta(banco, c)
  if (typeof pagador === 'string') throw new ErroRecebimento(pagador)
  return {
    seuNumero,
    valor,
    vencimento,
    diasAposVencimento: p.permitirPagamentoAposVencimento === true ? Math.min(60, Number(p.diasMaximosAposVencimento) || 60) : 0,
    multaPercentual: Number(p.multaAtrasoPercentual) || 0,
    jurosPercentualMes: Number(p.jurosAtrasoPercentualDia) || 0,
    pagador,
  }
}

/** O parâmetro tem tudo para emitir? Lança ErroRecebimento dizendo o que falta. */
export function conferirParametroParaEmitir(p: Registro) {
  const faltas = faltasDoParametro(p)
  if (faltas.length) {
    throw new ErroRecebimento(`O parâmetro de boleto ${p.nome} ainda não pode emitir: falta ${faltas.join(', ')}. Complete em Configurações › Integrações › Bancos.`)
  }
}

/**
 * Deixa o título com um boleto "pendente" (ainda não enviado ao banco). Confere antes tudo o que
 * o banco recusaria, para a venda não ser gravada com um boleto que não vai sair.
 */
export function marcarBoletoPendente(banco: Banco, p: Registro, c: Registro, conector: ConectorBoleto): Boleto {
  const anteriores = (c.boletosAnteriores as unknown[] | undefined) ?? []
  const seuNumero = `${String(c.codigo ?? c.id)}${anteriores.length ? `-${anteriores.length + 1}` : ''}`.slice(-15)
  const pedido = pedidoDeBoletoDaConta(banco, p, c, conector, seuNumero)
  const boleto: Boleto = {
    id: novoId(),
    real: true,
    parametroId: p.id,
    parametroNome: String(p.nome),
    banco: p.banco,
    codigoBanco: CODIGO_BANCO[String(p.banco ?? '')] ?? '',
    ambiente: p.ambiente === 'producao' ? 'producao' : 'homologacao',
    status: 'pendente',
    seuNumero,
    vencimento: pedido.vencimento,
    valor: pedido.valor,
    multaPercentual: p.multaAtrasoPercentual ?? null,
    jurosPercentual: p.jurosAtrasoPercentualDia ?? null,
    tentativas: 0,
    criadoEm: agora(),
  }
  c.boleto = boleto
  c.updatedAt = agora()
  return boleto
}

function darBaixaPeloBoleto(banco: Banco, c: Registro, b: Boleto) {
  if (b.baixaId) return
  if (!tituloAberto(c)) {
    b.aviso =
      c.status === 'pago'
        ? 'O banco recebeu este boleto, mas o título já estava baixado no sistema: confira se o cliente pagou duas vezes.'
        : 'O banco recebeu este boleto, mas o título está cancelado no sistema: confira com o financeiro.'
    return
  }
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === b.parametroId)
  const contaEmpresa = colecao(banco, 'contas').find((x) => x.id === p?.contaRecebimentoId)
  if (!contaEmpresa) {
    b.aviso = 'Pago no banco, mas o parâmetro de boleto está sem a conta que recebe os boletos. Escolha a conta no parâmetro e clique em Atualizar.'
    return
  }
  const id = baixarTituloPorBoleto(banco, c, {
    valorRecebido: typeof b.valorRecebido === 'number' ? b.valorRecebido : null,
    valorDoBoleto: typeof b.valor === 'number' ? b.valor : null,
    data: String(b.pagoEm ?? hojeLocalFinanceiro()).slice(0, 10),
    contaEmpresa,
    observacao: `Boleto ${b.nossoNumero ?? ''} pago no ${rotuloBancoParametro(String(b.banco ?? ''))} (baixa automática).`.replace('  ', ' '),
  })
  if (id) {
    b.baixaId = id
    b.aviso = ''
  }
}

/** Grava no título o que o banco respondeu. Pago = baixa automática na conta do parâmetro. */
export function aplicarSituacaoDoBanco(banco: Banco, c: Registro, info: BoletoNoBanco) {
  const b = boletoDe(c)
  if (!b) return
  b.idNoBanco = info.idNoBanco
  b.situacaoNoBanco = info.situacaoOriginal
  if (info.nossoNumero) b.nossoNumero = info.nossoNumero
  if (info.linhaDigitavel) b.linhaDigitavel = info.linhaDigitavel
  if (info.codigoBarras) b.codigoBarras = info.codigoBarras
  if (info.pixCopiaECola) b.pixCopiaECola = info.pixCopiaECola
  b.atualizadoEm = agora()
  if (info.situacao === 'processando') {
    if (b.status === 'pendente' || b.status === 'falha') b.status = 'processando'
    b.erro = ''
  } else if (info.situacao === 'emitido') {
    if (b.status !== 'emitido') {
      b.status = 'emitido'
      b.emitidoEm = b.emitidoEm ?? agora()
      c.observacao = `${c.observacao ?? ''} Boleto ${rotuloBancoParametro(String(b.banco ?? ''))} nosso número ${b.nossoNumero ?? ''}, linha digitável ${b.linhaDigitavel ?? ''}.`.trim()
    }
    b.erro = ''
  } else if (info.situacao === 'pago') {
    b.status = 'pago'
    b.emitidoEm = b.emitidoEm ?? agora()
    b.pagoEm = b.pagoEm ?? info.dataSituacao ?? hojeLocalFinanceiro()
    if (info.valorRecebido != null) b.valorRecebido = info.valorRecebido
    b.erro = ''
    darBaixaPeloBoleto(banco, c, b)
  } else if (info.situacao === 'cancelado') {
    if (b.status !== 'cancelado') {
      b.status = 'cancelado'
      b.canceladoEm = agora()
      b.motivoCancelamento = b.motivoCancelamento ?? (info.situacaoOriginal === 'EXPIRADO' ? 'Expirou no banco' : 'Cancelado no banco')
    }
  } else {
    b.status = 'falha'
    b.erro = 'O banco não conseguiu emitir este boleto. Confira os dados do cliente (CPF/CNPJ, endereço, CEP) e clique em Tentar de novo.'
    // O próximo envio pede um boleto novo: este não existe no banco.
    b.idNoBanco = ''
  }
  c.updatedAt = agora()
}

async function consultarAteSair(conector: ConectorBoleto, cred: CredenciaisBoleto, idNoBanco: string): Promise<BoletoNoBanco> {
  let info = await conector.consultar(cred, idNoBanco)
  for (let i = 1; i < configuracaoBoletos.consultas && info.situacao === 'processando'; i++) {
    await new Promise((r) => setTimeout(r, configuracaoBoletos.esperaMs))
    info = await conector.consultar(cred, idNoBanco)
  }
  return info
}

const emEnvio = new Set<string>()

/**
 * Envia ao banco os boletos pendentes (todos, ou só os dos títulos informados). Roda fora da
 * gravação da venda. Ao tentar de novo, primeiro procura no banco pelo "seu número": se o envio
 * anterior chegou e só a resposta se perdeu, o boleto é reaproveitado em vez de duplicado.
 */
export async function emitirBoletosPendentes(contaIds?: string[], opcoes: { incluirFalhas?: boolean } = {}): Promise<void> {
  const banco = await lerBanco()
  const parametros = colecao(banco, 'parametrosBoleto')
  const alvos = colecao(banco, 'contasAReceber').filter((c) => {
    const b = boletoDe(c)
    if (!ehReal(b) || !tituloAberto(c)) return false
    if (contaIds && !contaIds.includes(String(c.id))) return false
    return b.status === 'pendente' || (opcoes.incluirFalhas === true && b.status === 'falha')
  })
  for (const c of alvos) {
    const b = boletoDe(c)!
    if (emEnvio.has(b.id)) continue
    emEnvio.add(b.id)
    try {
      const resultado: { idNoBanco: string; info: BoletoNoBanco | null; erro: string; valorEnviado?: number } = { idNoBanco: String(b.idNoBanco ?? ''), info: null, erro: '' }
      try {
        const p = parametros.find((x) => x.id === b.parametroId)
        const conector = conectorDoBanco(p?.banco)
        if (!p || !conector || p.banco !== b.banco) throw new ErroRecebimento('O parâmetro de boleto deste título foi excluído ou mudou de banco. Use "Tentar de novo" para emitir com o parâmetro padrão atual.')
        conferirParametroParaEmitir(p)
        const cred = credenciaisDoParametro(p)
        const pedido = pedidoDeBoletoDaConta(banco, p, c, conector, String(b.seuNumero))
        // Só o primeiro envio, feito na hora, pula a procura: um pendente antigo pode ter chegado ao
        // banco num envio que o sistema não conseguiu registrar (queda no meio).
        const envioNaHora = Number(b.tentativas) === 0 && Date.now() - Date.parse(String(b.criadoEm ?? '')) < 60_000
        if (!resultado.idNoBanco && !envioNaHora) resultado.idNoBanco = (await conector.localizar(cred, pedido.seuNumero, pedido.vencimento)) ?? ''
        if (!resultado.idNoBanco) {
          resultado.idNoBanco = (await conector.emitir(cred, pedido)).idNoBanco
          resultado.valorEnviado = pedido.valor
        }
        resultado.info = await consultarAteSair(conector, cred, resultado.idNoBanco)
      } catch (e) {
        resultado.erro = mensagemDe(e)
      }
      await alterarBanco((atual) => {
        const conta = colecao(atual, 'contasAReceber').find((x) => x.id === c.id)
        const boleto = conta ? boletoDe(conta) : null
        if (!conta || !boleto || boleto.id !== b.id) return
        boleto.tentativas = (Number(boleto.tentativas) || 0) + 1
        // O saldo pode ter mudado entre marcar e enviar: fica gravado o valor que foi ao banco.
        if (resultado.valorEnviado != null) boleto.valor = resultado.valorEnviado
        if (resultado.info) {
          aplicarSituacaoDoBanco(atual, conta, resultado.info)
        } else if (resultado.idNoBanco) {
          // Emitiu, mas a consulta falhou: o boleto existe; "Atualizar" busca os números depois.
          boleto.idNoBanco = resultado.idNoBanco
          boleto.status = 'processando'
          boleto.erro = ''
        } else {
          boleto.status = 'falha'
          boleto.erro = resultado.erro
        }
        conta.updatedAt = agora()
      })
    } finally {
      emEnvio.delete(b.id)
    }
  }
}

function paraLista(c: Registro, b: Boleto): BoletoDaLista {
  const pessoa = (c.pessoa as { nome?: string; documento?: string } | null) ?? null
  return {
    contaId: String(c.id),
    codigo: String(c.codigoExibicao ?? c.codigo ?? ''),
    cliente: String(pessoa?.nome ?? ''),
    documento: String(c.numeroDocumento ?? ''),
    vencimento: String(b.vencimento ?? c.vencimento ?? ''),
    valor: Number(b.valor ?? c.valorTotal) || 0,
    statusConta: String(c.status ?? ''),
    situacao: (b.status as SituacaoBoleto) ?? 'emitido',
    banco: b.banco ? String(b.banco) : null,
    ambiente: b.ambiente ? String(b.ambiente) : null,
    parametroNome: String(b.parametroNome ?? ''),
    simulado: b.real !== true,
    nossoNumero: String(b.nossoNumero ?? ''),
    linhaDigitavel: String(b.linhaDigitavel ?? ''),
    pixCopiaECola: String(b.pixCopiaECola ?? ''),
    erro: String(b.erro ?? ''),
    aviso: String(b.aviso ?? ''),
    emitidoEm: b.emitidoEm ? String(b.emitidoEm) : null,
    pagoEm: b.pagoEm ? String(b.pagoEm) : null,
  }
}

export function boletosDasContas(banco: Banco, contaIds?: string[]): BoletoDaLista[] {
  return colecao(banco, 'contasAReceber')
    .filter((c) => !!boletoDe(c) && (!contaIds || contaIds.includes(String(c.id))))
    .map((c) => paraLista(c, boletoDe(c)!))
}

type Achado = { banco: Banco; conta: Registro; boleto: Boleto; parametro: Registro | null; conector: ConectorBoleto | null }

async function acharBoleto(contaId: string): Promise<Achado | Resposta> {
  const banco = await lerBanco()
  const conta = colecao(banco, 'contasAReceber').find((x) => x.id === contaId)
  if (!conta) return falha('Título não encontrado.', 404)
  const boleto = boletoDe(conta)
  if (!boleto) return falha(`O título ${conta.codigo} não tem boleto.`, 404)
  const parametro = colecao(banco, 'parametrosBoleto').find((x) => x.id === boleto.parametroId) ?? null
  return { banco, conta, boleto, parametro, conector: parametro && parametro.banco === boleto.banco ? conectorDoBanco(parametro.banco) : null }
}

const SEM_PARAMETRO = 'O parâmetro de boleto deste título foi excluído ou mudou de banco: não dá para falar com o banco por aqui. Resolva direto no Internet Banking.'

/** Consulta o banco e grava a situação. Pendente ou com falha: tenta emitir. */
export async function atualizarBoleto(contaId: string): Promise<Resposta> {
  const achado = await acharBoleto(contaId)
  if (!('boleto' in achado)) return achado
  const { conta, boleto, parametro, conector } = achado
  if (!ehReal(boleto)) return falha('Este é um boleto de teste: não existe no banco.', 409)
  if (!boleto.idNoBanco) {
    if (boleto.status !== 'pendente' && boleto.status !== 'falha') return falha('Este boleto não chegou a ser emitido no banco.', 409)
    await emitirBoletosPendentes([contaId], { incluirFalhas: true })
  } else {
    if (!parametro || !conector) return falha(SEM_PARAMETRO, 409)
    let info: BoletoNoBanco
    try {
      info = await conector.consultar(credenciaisDoParametro(parametro), String(boleto.idNoBanco))
    } catch (e) {
      return falha(mensagemDe(e), 502)
    }
    await alterarBanco((atual) => {
      const c = colecao(atual, 'contasAReceber').find((x) => x.id === conta.id)
      if (c && boletoDe(c)?.id === boleto.id) aplicarSituacaoDoBanco(atual, c, info)
    })
  }
  const depois = await lerBanco()
  return { corpo: { boleto: boletosDasContas(depois, [contaId])[0] ?? null } }
}

/** Emite o boleto de um título em aberto, ou tenta de novo o que falhou ou foi cancelado. */
export async function emitirBoletoDoTitulo(contaId: string): Promise<Resposta> {
  const preparo = await alterarBanco((banco): Resposta | null => {
    // Em homologação nenhum boleto vai ao banco (o da venda sai de teste).
    if (modoHomologacao(banco)) return falha('O sistema está em modo homologação: boleto de verdade não é emitido. Na venda, o boleto sai de teste.', 409)
    const c = colecao(banco, 'contasAReceber').find((x) => x.id === contaId)
    if (!c) return falha('Título não encontrado.', 404)
    if (!tituloAberto(c)) return falha(`O título ${c.codigo} não está em aberto.`, 409)
    const b = boletoDe(c)
    if (b && (b.status === 'emitido' || b.status === 'processando')) return falha(`O título ${c.codigo} já tem um boleto no banco. Cancele o boleto antes de emitir outro.`, 409)
    if (b && b.status === 'pago') return falha(`O boleto do título ${c.codigo} já foi pago.`, 409)
    const p = parametroPadraoDeBoleto(banco)
    if (!p) return falha('Nenhum parâmetro de boleto padrão ativo. Cadastre e marque um padrão em Configurações › Integrações › Bancos.', 409)
    const conector = conectorDoBanco(p.banco)
    if (!conector) return falha(`O parâmetro padrão (${p.nome}) é de um banco ainda sem integração: só gera boleto de teste na venda.`, 409)
    try {
      conferirParametroParaEmitir(p)
      // Mesmo parâmetro e ainda não saiu: tenta de novo no lugar (reaproveita o que já chegou ao banco).
      if (b && ehReal(b) && (b.status === 'pendente' || b.status === 'falha') && b.parametroId === p.id) {
        pedidoDeBoletoDaConta(banco, p, c, conector, String(b.seuNumero))
        return null
      }
      if (b) c.boletosAnteriores = [...((c.boletosAnteriores as unknown[] | undefined) ?? []), b]
      marcarBoletoPendente(banco, p, c, conector)
      return null
    } catch (e) {
      if (e instanceof ErroRecebimento) return falha(e.message, e.status)
      throw e
    }
  })
  if (preparo) return preparo
  await emitirBoletosPendentes([contaId], { incluirFalhas: true })
  const depois = await lerBanco()
  return { corpo: { boleto: boletosDasContas(depois, [contaId])[0] ?? null }, status: 201 }
}

export async function cancelarBoleto(contaId: string, motivo: string): Promise<Resposta> {
  const achado = await acharBoleto(contaId)
  if (!('boleto' in achado)) return achado
  const { conta, boleto, parametro, conector } = achado
  if (boleto.status === 'pago') return falha('Este boleto já foi pago: não dá para cancelar.', 409)
  if (boleto.status === 'cancelado') return falha('Este boleto já está cancelado.', 409)
  const texto = motivo.trim()
  if (texto.length < 5) return falha('Escreva o motivo do cancelamento (pelo menos 5 letras).')
  if (ehReal(boleto) && boleto.idNoBanco) {
    if (!parametro || !conector) return falha(SEM_PARAMETRO, 409)
    try {
      await conector.cancelar(credenciaisDoParametro(parametro), String(boleto.idNoBanco), texto)
    } catch (e) {
      return falha(mensagemDe(e), 502)
    }
  }
  await alterarBanco((atual) => {
    const c = colecao(atual, 'contasAReceber').find((x) => x.id === conta.id)
    const b = c ? boletoDe(c) : null
    if (!c || !b || b.id !== boleto.id) return
    b.status = 'cancelado'
    b.canceladoEm = agora()
    b.motivoCancelamento = texto
    c.updatedAt = agora()
  })
  const depois = await lerBanco()
  return { corpo: { boleto: boletosDasContas(depois, [contaId])[0] ?? null } }
}

export async function pdfDoBoleto(contaId: string): Promise<Resposta> {
  const achado = await acharBoleto(contaId)
  if (!('boleto' in achado)) return achado
  const { conta, boleto, parametro, conector } = achado
  if (!ehReal(boleto)) return falha('Este é um boleto de teste: não tem PDF.', 409)
  if (!boleto.idNoBanco || boleto.status === 'pendente' || boleto.status === 'falha') return falha('Este boleto ainda não foi emitido no banco.', 409)
  if (!parametro || !conector) return falha(SEM_PARAMETRO, 409)
  try {
    const pdf = await conector.pdf(credenciaisDoParametro(parametro), String(boleto.idNoBanco))
    return { corpo: { nome: `boleto-${conta.codigo}.pdf`, base64: pdf.toString('base64') } }
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
}

const LIMITE_POR_CONFERENCIA = 200
/** Última tentativa por boleto, também a que deu erro: um boleto com problema não segura a vez dos outros. */
const tentativaDeConferencia = new Map<string, string>()
function ultimaConferencia(c: Registro): string {
  const b = boletoDe(c)!
  const gravada = String(b.atualizadoEm ?? '')
  const tentada = tentativaDeConferencia.get(String(b.id)) ?? ''
  return tentada > gravada ? tentada : gravada
}

export type ResumoDaSincronizacao = { conferidos: number; pagos: number; cancelados: number; enviados: number; erros: string[] }

/**
 * Passa pelos boletos vivos: envia os pendentes, consulta os emitidos (pago = baixa) e cancela
 * no banco os de títulos que foram baixados ou cancelados por outro caminho no sistema. Título
 * abatido em parte: cancela o boleto antigo e emite outro com o saldo que ficou.
 * `soAlterados`: só os que precisam de cancelamento ou troca (logo depois de devolução ou baixa).
 */
export async function sincronizarBoletos(opcoes: { soAlterados?: boolean } = {}): Promise<ResumoDaSincronizacao> {
  const resumo: ResumoDaSincronizacao = { conferidos: 0, pagos: 0, cancelados: 0, enviados: 0, erros: [] }
  const antes = await lerBanco()
  resumo.enviados = colecao(antes, 'contasAReceber').filter((c) => ehReal(boletoDe(c)) && boletoDe(c)!.status === 'pendente' && tituloAberto(c)).length
  await emitirBoletosPendentes()
  const banco = await lerBanco()
  const parametros = colecao(banco, 'parametrosBoleto')
  const vivos = colecao(banco, 'contasAReceber')
    .filter((c) => {
      const b = boletoDe(c)
      if (!ehReal(b) || !b.idNoBanco) return false
      if (opcoes.soAlterados) return boletoComValorAntigo(c) || (!tituloAberto(c) && (b.status === 'emitido' || b.status === 'processando'))
      return b.status === 'emitido' || b.status === 'processando' || (b.status === 'pago' && !b.baixaId && tituloAberto(c))
    })
    // Rodízio: primeiro os conferidos há mais tempo, para nenhum ficar sempre de fora do limite.
    .sort((x, y) => ultimaConferencia(x).localeCompare(ultimaConferencia(y)))
    .slice(0, LIMITE_POR_CONFERENCIA)
  // Em homologação nenhum boleto de verdade sai: a troca espera o fim do teste.
  const podeTrocar = !modoHomologacao(banco)
  const trocados: string[] = []
  for (const c of vivos) {
    const b = boletoDe(c)!
    const p = parametros.find((x) => x.id === b.parametroId)
    const conector = p && p.banco === b.banco ? conectorDoBanco(p.banco) : null
    tentativaDeConferencia.set(String(b.id), agora())
    if (!p || !conector) continue
    try {
      const cred = credenciaisDoParametro(p)
      const info = await conector.consultar(cred, String(b.idNoBanco))
      // Título encerrado por outro caminho (baixa manual, devolução): o boleto não pode ficar vivo no banco.
      const orfao = !tituloAberto(c) && (info.situacao === 'emitido' || info.situacao === 'processando')
      if (orfao) await conector.cancelar(cred, String(b.idNoBanco), 'Titulo encerrado no sistema')
      const trocar = podeTrocar && info.situacao === 'emitido' && boletoComValorAntigo(c)
      if (trocar) await conector.cancelar(cred, String(b.idNoBanco), 'Valor alterado no sistema')
      await alterarBanco((atual) => {
        const conta = colecao(atual, 'contasAReceber').find((x) => x.id === c.id)
        const boleto = conta ? boletoDe(conta) : null
        if (!conta || !boleto || boleto.id !== b.id) return
        if (orfao) {
          boleto.status = 'cancelado'
          boleto.canceladoEm = agora()
          boleto.motivoCancelamento = 'Título baixado ou cancelado no sistema'
          conta.updatedAt = agora()
        } else if (trocar) {
          if (trocarBoletoCancelado(atual, p, conta, boleto, conector)) trocados.push(String(conta.id))
        } else {
          aplicarSituacaoDoBanco(atual, conta, info)
        }
      })
      resumo.conferidos++
      if (orfao || trocar || info.situacao === 'cancelado') resumo.cancelados++
      else if (info.situacao === 'pago') resumo.pagos++
    } catch (e) {
      if (resumo.erros.length < 5) resumo.erros.push(`${c.codigo}: ${mensagemDe(e)}`)
    }
  }
  if (trocados.length) {
    await emitirBoletosPendentes(trocados)
    resumo.enviados += trocados.length
  }
  return resumo
}

/**
 * O boleto antigo já foi cancelado no banco: guarda-o no histórico do título e deixa um novo
 * pendente, com o saldo de agora. Se o banco não aceita o novo (vencido, valor mínimo, cadastro),
 * o título fica com o boleto cancelado e o motivo escrito, para o financeiro resolver.
 */
function trocarBoletoCancelado(banco: Banco, p: Registro, c: Registro, b: Boleto, conector: ConectorBoleto): boolean {
  const valorAntigo = Number(b.valor) || 0
  b.status = 'cancelado'
  b.canceladoEm = agora()
  b.motivoCancelamento = `O valor do título mudou de ${moeda(valorAntigo)} para ${moeda(Number(c.saldoDevedor) || 0)}`
  c.updatedAt = agora()
  if (!tituloAberto(c)) return false
  const anteriores = c.boletosAnteriores
  try {
    c.boletosAnteriores = [...((anteriores as unknown[] | undefined) ?? []), b]
    const novo = marcarBoletoPendente(banco, p, c, conector)
    novo.aviso = `Substitui o boleto de ${moeda(valorAntigo)}, cancelado porque o valor do título mudou. Envie este ao cliente.`
    return true
  } catch (e) {
    c.boletosAnteriores = anteriores
    b.aviso = `Boleto de ${moeda(valorAntigo)} cancelado porque o valor do título mudou, mas o novo não saiu: ${mensagemDe(e)}`
    return false
  }
}

const INTERVALO_SEGUNDO_PLANO_MS = 10 * 60 * 1000
let ultimaSincronizacao = 0
let sincronizando = false
let trocando = false

/** Depois de devolução ou baixa: troca logo os boletos cujo valor mudou, sem fazer a tela esperar. */
export function trocarBoletosAlteradosEmSegundoPlano() {
  if (trocando || sincronizando) return
  trocando = true
  void (async () => {
    const banco = await lerBanco()
    if (colecao(banco, 'contasAReceber').some(boletoComValorAntigo)) await sincronizarBoletos({ soAlterados: true })
  })()
    .catch(() => undefined)
    .finally(() => {
      trocando = false
    })
}

/** Conferência periódica sem agendador: pega carona nas requisições, no máximo a cada 10 minutos. */
export function sincronizarBoletosEmSegundoPlano() {
  if (sincronizando || trocando || Date.now() - ultimaSincronizacao < INTERVALO_SEGUNDO_PLANO_MS) return
  ultimaSincronizacao = Date.now()
  sincronizando = true
  void (async () => {
    const banco = await lerBanco()
    const temVivo = colecao(banco, 'contasAReceber').some((c) => {
      const b = boletoDe(c)
      return ehReal(b) && (b.status === 'pendente' || b.status === 'processando' || b.status === 'emitido')
    })
    if (temVivo) await sincronizarBoletos()
  })()
    .catch(() => undefined)
    .finally(() => {
      sincronizando = false
    })
}

const mesmoTexto = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

/**
 * Aviso do banco (webhook). Não confia no que veio: só usa o código do boleto para ir ao banco
 * conferir a situação. O segredo no endereço impede que qualquer um dispare consultas.
 */
export async function tratarAvisoDoBanco(segmentos: string[], texto: string): Promise<Resposta> {
  const [, , parametroId, segredo] = segmentos
  const banco = await lerBanco()
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === parametroId)
  const esperado = String(p?.avisoSegredo ?? '')
  if (!p || !esperado || !mesmoTexto(esperado, String(segredo ?? ''))) return falha('Não encontrado.', 404)
  let itens: unknown = []
  try {
    itens = JSON.parse(texto || '[]')
  } catch {
    return falha('Corpo inválido.', 400)
  }
  const codigos = (Array.isArray(itens) ? itens : [itens])
    .slice(0, 50)
    .map((i) => String((i as Record<string, unknown> | null)?.codigoSolicitacao ?? ''))
    .filter(Boolean)
  for (const codigo of codigos) {
    const conta = colecao(banco, 'contasAReceber').find((c) => {
      const b = boletoDe(c)
      return ehReal(b) && b.parametroId === p.id && b.idNoBanco === codigo
    })
    if (conta) await atualizarBoleto(String(conta.id)).catch(() => undefined)
  }
  return { corpo: { ok: true } }
}

async function testarConexao(parametroId: string): Promise<Resposta | null> {
  const banco = await lerBanco()
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === parametroId)
  const conector = conectorDoBanco(p?.banco)
  if (!p || !conector) return null
  let sucesso = false
  let mensagem = ''
  const faltas = faltasDoParametro(p).filter((f) => !f.startsWith('conta '))
  if (faltas.length) mensagem = `Falta preencher: ${faltas.join(', ')}. Salve o parâmetro e teste de novo.`
  else {
    try {
      mensagem = await conector.testar(credenciaisDoParametro(p))
      sucesso = true
    } catch (e) {
      mensagem = mensagemDe(e)
    }
  }
  const ultimoTesteEm = agora()
  await alterarBanco((atual) => {
    const x = colecao(atual, 'parametrosBoleto').find((y) => y.id === parametroId)
    if (x) Object.assign(x, { ultimoTesteEm, ultimoTesteSucesso: sucesso, ultimoTesteMensagem: mensagem })
  })
  return { corpo: { sucesso, mensagem, ultimoTesteEm } }
}

/** Botão "Testar" do banco conectado: uma resposta por serviço (boleto, Pix, extrato). */
async function testarServicos(parametroId: string): Promise<Resposta> {
  const p = colecao(await lerBanco(), 'parametrosBoleto').find((x) => x.id === parametroId)
  if (!p) return falha('Banco conectado não encontrado.', 404)
  type Teste = { servico: string; nome: string; sucesso: boolean; mensagem: string }
  const testes: Teste[] = []
  const guardar = (servico: string, nome: string, r: Resposta | null) => {
    const corpo = (r?.corpo ?? {}) as { sucesso?: boolean; mensagem?: string }
    testes.push({ servico, nome, sucesso: corpo.sucesso === true, mensagem: String(corpo.mensagem ?? 'O banco não respondeu.') })
  }
  // Um de cada vez: cada serviço pede ao banco a própria permissão.
  if (conectorDoBanco(p.banco)) guardar('boleto', 'Boleto', await testarConexao(parametroId))
  if (conectorPixDoBanco(p.banco)) guardar('pix', 'Pix', await testarPixDoParametro(parametroId))
  if (conectorExtratoDoBanco(p.banco)) guardar('extrato', 'Extrato e saldo', await testarExtratoDoParametro(parametroId))
  if (!testes.length) return falha('Este banco ainda não tem integração: não há o que testar.', 409)
  const testadoEm = agora()
  await alterarBanco((atual) => {
    const x = colecao(atual, 'parametrosBoleto').find((y) => y.id === parametroId)
    if (x) Object.assign(x, { testes, testadoEm })
  })
  return { corpo: { testes, testadoEm } }
}

async function ativarAvisoDoBanco(parametroId: string, enderecoPublico: string): Promise<Resposta> {
  if (!/^https:\/\/[^/]+$/.test(enderecoPublico) || /\/\/(localhost|127\.|\[::1\])/.test(enderecoPublico)) {
    return falha('Para ativar a baixa automática, abra o sistema pelo endereço público (https) e clique de novo: o banco precisa conseguir chamar esse endereço.', 409)
  }
  const banco = await lerBanco()
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === parametroId)
  if (!p) return falha('Parâmetro não encontrado.', 404)
  const conector = conectorDoBanco(p.banco)
  if (!conector) return falha('Este banco ainda não tem integração.', 409)
  try {
    conferirParametroParaEmitir(p)
  } catch (e) {
    return falha(mensagemDe(e), 409)
  }
  const segredo = String(p.avisoSegredo ?? '') || randomBytes(24).toString('hex')
  // Grava o segredo antes de pedir ao banco: o primeiro aviso pode chegar na mesma hora.
  await alterarBanco((atual) => {
    const x = colecao(atual, 'parametrosBoleto').find((y) => y.id === parametroId)
    if (x) x.avisoSegredo = segredo
  })
  try {
    await conector.registrarAviso(credenciaisDoParametro(p), `${enderecoPublico}/api/webhooks/boleto/${parametroId}/${segredo}`)
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
  const avisoAtivoEm = agora()
  await alterarBanco((atual) => {
    const x = colecao(atual, 'parametrosBoleto').find((y) => y.id === parametroId)
    if (x) Object.assign(x, { avisoAtivoEm, avisoEndereco: enderecoPublico })
  })
  return { corpo: { ok: true, avisoAtivoEm, avisoEndereco: enderecoPublico } }
}

export async function tratarBoletos(metodo: string, segmentos: string[], corpo: Record<string, unknown>, enderecoPublico: string): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos
  if (recurso === 'parametros-boleto' && id && metodo === 'POST') {
    if (acao === 'testar') return testarServicos(id)
    if (acao === 'testar-conexao') return testarConexao(id)
    if (acao === 'aviso-banco') return ativarAvisoDoBanco(id, enderecoPublico)
    if (acao === 'testar-pix') return testarPixDoParametro(id)
    if (acao === 'testar-extrato') return testarExtratoDoParametro(id)
    return null
  }
  if (recurso !== 'boletos') return null
  if (metodo === 'GET' && !id) {
    const banco = await lerBanco()
    const boletos = boletosDasContas(banco)
      .sort((a, b) => b.vencimento.localeCompare(a.vencimento) || b.codigo.localeCompare(a.codigo))
      .slice(0, 300)
    return { corpo: { boletos } }
  }
  if (metodo === 'POST' && id === 'sincronizar' && !acao) return { corpo: await sincronizarBoletos() }
  if (metodo === 'GET' && id && acao === 'pdf') return pdfDoBoleto(id)
  if (metodo === 'POST' && id && acao === 'emitir') return emitirBoletoDoTitulo(id)
  if (metodo === 'POST' && id && acao === 'atualizar') return atualizarBoleto(id)
  if (metodo === 'POST' && id && acao === 'cancelar') return cancelarBoleto(id, String(corpo.motivo ?? ''))
  return falha('Rota de boleto não encontrada.', 404)
}
