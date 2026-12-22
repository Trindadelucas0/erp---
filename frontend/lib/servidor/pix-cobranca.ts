/**
 * Pix por QR Code no caixa (cobrança imediata no banco escolhido para o Pix na tela Bancos; hoje, Banco Inter).
 *
 *   GET  /receber-pagamento/pix          → se o caixa pode gerar QR Code (e por que não)
 *   POST /receber-pagamento/pix          → gera (ou reaproveita) o QR Code do orçamento
 *   GET  /receber-pagamento/pix/:id      → confere no banco se o cliente já pagou
 *   GET  /receber-pagamento/pix/aguardando → QR Codes que o vendedor gerou e ainda não viraram venda
 *   GET  /receber-pagamento/pix/orcamento/:id → o Pix em aberto do orçamento (trava a edição)
 *   POST /receber-pagamento/pix/:id/cancelar → cancela no banco (o copia e cola deixa de valer)
 *   POST /receber-pagamento/pix/:id/concluir → conclui a venda de um Pix já pago
 *   POST /receber-pagamento/pix/:id/baixar-sem-venda → Administrador: Pix devolvido ao cliente
 *
 * Quem confere o pagamento e conclui a venda do Pix do vendedor é o servidor (varrerPixEmAberto, de
 * tempos em tempos), não a tela: o cliente pode pagar com o sistema fechado.
 *
 * Orçamento com Pix em aberto não se altera: primeiro cancela-se o Pix no banco (travaDoPixNoOrcamento).
 *   POST /parametros-boleto/:id/testar-pix → prova que a conexão tem a permissão de Pix
 *
 * O valor vem sempre do orçamento, nunca da tela. Um QR Code pago vale para uma venda só:
 * o recebimento marca a cobrança como usada (conferirPixDoRecebimento + marcarPixUsado).
 */
import { randomBytes } from 'node:crypto'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { rotuloBancoParametro } from '@/lib/parametros-boleto'
import { conectorPixDoBanco, credenciaisDoParametro, faltasDoPix } from '@/lib/servidor/boleto-bancos'
import type { ConectorPix, PixNoBanco } from '@/lib/servidor/boleto-bancos/tipos'
import { modoHomologacao } from '@/lib/servidor/homologacao'
import { qrCodeEmSvg } from '@/lib/financeiro/qr-code'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const mensagemDe = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado ao falar com o banco.')
const centavos = (v: unknown) => Math.round((Number(v) || 0) * 100)

export type SituacaoPixCaixa = 'ativa' | 'paga' | 'cancelada' | 'expirada'

/** Validade do QR Code e o intervalo mínimo entre consultas ao banco. Os testes zeram o intervalo. */
export const configuracaoPix = {
  validadeSegundos: 30 * 60,
  /** QR Code gerado pelo vendedor: o cliente pode estar longe (WhatsApp) e pagar mais tarde. */
  validadeDoVendedorSegundos: 24 * 60 * 60,
  intervaloConsultaMs: 2500,
  /** "Pix aguardando" fica aberto o dia todo: cada QR Code é conferido no banco no máximo a cada tanto. */
  intervaloAguardandoMs: 20_000,
  /** Varredura do servidor: de quanto em quanto roda, e o espaço entre consultas de cada QR Code. */
  intervaloVarreduraMs: 30_000,
  consultaRecenteMs: 25_000,
  /** QR Code gerado há mais de uma hora é conferido mais devagar, para não cansar o banco. */
  consultaAntigaMs: 2 * 60_000,
  /** Pix pago que não virou venda: tenta de novo sozinho só depois deste tempo. */
  novaTentativaMs: 5 * 60_000,
  /** Recebimentos concluídos continuam na lista do vendedor por este tempo. */
  mostrarConcluidosMs: 12 * 60 * 60_000,
}

const ultimaConsulta = new Map<string, number>()

const reais = (v: unknown) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const diaEHora = (iso: unknown) =>
  new Date(String(iso)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
/** O cliente ainda consegue pagar (um minuto de folga depois do vencimento). */
const aindaVale = (c: Registro, agora = Date.now()) => c.situacao === 'ativa' && new Date(String(c.expiraEm)).getTime() + 60_000 > agora
const pendenciaDe = (c: Registro) => String((c.pendencia as { mensagem?: unknown } | undefined)?.mensagem ?? '')

/** A conexão escolhida para o Pix por QR Code em Configurações › Integrações › Bancos. */
function parametroDoPix(banco: Banco): Registro | null {
  return colecao(banco, 'parametrosBoleto').find((x) => x.pixAtivo === true && x.ativo !== false) ?? null
}

// ─── Homologação: Pix de teste, sem banco ────────────────────────────────────

const ID_PIX_HOMOLOGACAO = 'pix-homologacao'
const NOME_PIX_HOMOLOGACAO = 'modo homologação (Pix de teste)'
/** "Conexão" do Pix em homologação: não tem credencial e não chama banco nenhum. */
const PARAMETRO_HOMOLOGACAO: Registro = { id: ID_PIX_HOMOLOGACAO, nome: 'Homologação', banco: 'homologacao', ambiente: 'homologacao', pixChave: 'homologacao', ativo: true }

const pixDeTeste = (txid: string, situacao: 'ativa' | 'cancelada'): PixNoBanco => ({
  txid,
  situacao,
  situacaoOriginal: situacao === 'ativa' ? 'ATIVA (HOMOLOGACAO)' : 'CANCELADA (HOMOLOGACAO)',
  copiaECola: `PIX-DE-TESTE-HOMOLOGACAO-SEM-VALOR-${txid}`,
  valorPago: null,
  pagoEm: null,
  endToEndId: '',
})

/** Quem "paga" o Pix de teste é o botão Confirmar Pix (homologação): aqui ele só nasce, espera e cancela. */
const CONECTOR_HOMOLOGACAO: ConectorPix = {
  banco: 'homologacao',
  nome: 'Homologação',
  testar: async () => 'Pix de teste: nenhum banco é chamado.',
  criar: async (_c, pedido) => pixDeTeste(pedido.txid, 'ativa'),
  consultar: async (_c, txid) => pixDeTeste(txid, 'ativa'),
  cancelar: async (_c, txid) => pixDeTeste(txid, 'cancelada'),
}

const ehPixDeTeste = (c: Registro) => c.parametroId === ID_PIX_HOMOLOGACAO

/** A conexão e o conector de uma cobrança já gerada (a de teste não está em Bancos). */
function conexaoDaCobranca(banco: Banco, c: Registro): { p: Registro; conector: ConectorPix } | null {
  if (ehPixDeTeste(c)) return { p: PARAMETRO_HOMOLOGACAO, conector: CONECTOR_HOMOLOGACAO }
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === c.parametroId)
  const conector = p ? conectorPixDoBanco(p.banco) : null
  return p && conector ? { p, conector } : null
}

/** O caixa pode gerar QR Code? Devolve também a frase do que falta, para a tela mostrar. */
export function situacaoDoPixNoCaixa(banco: Banco): { ativo: boolean; motivo: string; bancoNome: string; parametro: Registro | null } {
  // Em homologação o QR Code é de teste: não usa a conexão de Bancos nem chama banco nenhum.
  if (modoHomologacao(banco)) return { ativo: true, motivo: '', bancoNome: NOME_PIX_HOMOLOGACAO, parametro: PARAMETRO_HOMOLOGACAO }
  const p = parametroDoPix(banco)
  if (!p) return { ativo: false, motivo: '', bancoNome: '', parametro: null }
  const bancoNome = rotuloBancoParametro(String(p.banco ?? ''))
  const faltas = faltasDoPix(p)
  if (faltas.length) {
    return { ativo: false, motivo: `O QR Code do Pix está ligado, mas falta ${faltas.join(', ')} em Configurações › Integrações › Bancos.`, bancoNome, parametro: null }
  }
  return { ativo: true, motivo: '', bancoNome, parametro: p }
}

function paraTela(c: Registro, aviso = '') {
  const copiaECola = String(c.copiaECola ?? '')
  let qrCodeSvg = ''
  try {
    qrCodeSvg = copiaECola ? qrCodeEmSvg(copiaECola) : ''
  } catch {
    // Código longo demais para virar imagem: a tela mostra só o copia e cola.
  }
  return {
    id: String(c.id),
    orcamentoId: String(c.orcamentoId ?? ''),
    valor: Number(c.valor) || 0,
    situacao: String(c.situacao ?? 'ativa') as SituacaoPixCaixa,
    copiaECola,
    qrCodeSvg,
    expiraEm: String(c.expiraEm ?? ''),
    pagoEm: c.pagoEm ? String(c.pagoEm) : null,
    bancoNome: ehPixDeTeste(c) ? NOME_PIX_HOMOLOGACAO : rotuloBancoParametro(String(c.banco ?? '')),
    aviso,
    /** Pix de teste da homologação: a tela mostra o botão Confirmar Pix (homologação). */
    simulado: ehPixDeTeste(c),
  }
}

export type AlvoDoPix = {
  orcamentoId: string
  numero: string
  total: number
  clienteNome: string
  /** Pix de uma parte do pagamento dividido: o valor é o da parte, não o do orçamento. */
  parcial?: boolean
}

/** Gera o QR Code do orçamento, ou devolve o que já existe (ainda válido ou já pago e não usado). */
export async function gerarPixDoCaixa(
  alvo: AlvoDoPix,
  usuarioNome: string,
  /** Preenchido quando quem gera é o vendedor, na tela do orçamento: vale mais tempo e entra em "Pix aguardando". */
  doVendedor?: { usuarioId: string }
): Promise<Resposta> {
  const validadeSegundos = doVendedor ? configuracaoPix.validadeDoVendedorSegundos : configuracaoPix.validadeSegundos
  const banco = await lerBanco()
  const pix = situacaoDoPixNoCaixa(banco)
  if (!pix.ativo || !pix.parametro) {
    return falha(pix.motivo || 'O QR Code do Pix não está ligado. Escolha o banco do Pix em Configurações › Integrações › Bancos.', 409)
  }
  if (centavos(alvo.total) < 1) return falha('O orçamento não tem valor a receber.', 400)
  const p = pix.parametro
  const agora = Date.now()
  const aproveitavel = colecao(banco, 'pixCobrancas').find(
    (c) =>
      c.orcamentoId === alvo.orcamentoId &&
      c.parametroId === p.id &&
      !c.usadaEm &&
      centavos(c.valor) === centavos(alvo.total) &&
      (c.situacao === 'paga' || (c.situacao === 'ativa' && new Date(String(c.expiraEm)).getTime() > agora + 60_000))
  )
  if (aproveitavel) {
    // O vendedor assumiu um QR Code que o caixa tinha gerado: passa a acompanhar em "Pix aguardando".
    if (doVendedor && aproveitavel.origem !== 'vendedor') {
      await alterarBanco((b) => {
        const c = colecao(b, 'pixCobrancas').find((x) => x.id === aproveitavel.id)
        if (c) Object.assign(c, { origem: 'vendedor', criadoPorId: doVendedor.usuarioId, criadoPor: usuarioNome })
      })
    }
    return { corpo: { pix: paraTela(aproveitavel) } }
  }

  const conector = p.id === ID_PIX_HOMOLOGACAO ? CONECTOR_HOMOLOGACAO : conectorPixDoBanco(p.banco)
  if (!conector) return falha('O banco escolhido ainda não tem Pix por QR Code.', 409)
  const txid = randomBytes(16).toString('hex')
  let criado
  try {
    criado = await conector.criar(credenciaisDoParametro(p), {
      txid,
      valor: centavos(alvo.total) / 100,
      chave: String(p.pixChave ?? '').trim(),
      expiraEmSegundos: validadeSegundos,
      descricao: `Venda ${alvo.numero}`,
    })
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
  const registro: Registro = {
    id: novoId(),
    txid: criado.txid || txid,
    orcamentoId: alvo.orcamentoId,
    orcamentoNumero: alvo.numero,
    clienteNome: alvo.clienteNome,
    valor: centavos(alvo.total) / 100,
    copiaECola: criado.copiaECola,
    situacao: criado.situacao === 'paga' ? 'paga' : 'ativa',
    situacaoNoBanco: criado.situacaoOriginal,
    parametroId: p.id,
    banco: p.banco,
    ambiente: p.ambiente,
    criadoEm: new Date(agora).toISOString(),
    criadoPor: usuarioNome,
    criadoPorId: doVendedor?.usuarioId ?? null,
    origem: doVendedor ? 'vendedor' : 'caixa',
    expiraEm: new Date(agora + validadeSegundos * 1000).toISOString(),
    pagoEm: criado.pagoEm,
    valorPago: criado.valorPago,
    endToEndId: criado.endToEndId,
    usadaEm: null,
  }
  if (alvo.parcial) registro.parcial = true
  await alterarBanco((b) => {
    colecao(b, 'pixCobrancas').push(registro)
  })
  return { corpo: { pix: paraTela(registro) }, status: 201 }
}

/** Confere no banco se o QR Code foi pago e guarda o resultado. */
export async function consultarPixDoCaixa(id: string): Promise<Resposta> {
  const banco = await lerBanco()
  const c = colecao(banco, 'pixCobrancas').find((x) => x.id === id)
  if (!c) return falha('QR Code do Pix não encontrado.', 404)
  if (c.situacao !== 'ativa') return { corpo: { pix: paraTela(c) } }
  // Várias telas abertas no mesmo QR Code não multiplicam as chamadas ao banco.
  if (Date.now() - (ultimaConsulta.get(id) ?? 0) < configuracaoPix.intervaloConsultaMs) return { corpo: { pix: paraTela(c) } }
  ultimaConsulta.set(id, Date.now())
  if (ultimaConsulta.size > 500) for (const [k, quando] of ultimaConsulta) if (Date.now() - quando > 60_000) ultimaConsulta.delete(k)

  const conexao = conexaoDaCobranca(banco, c)
  if (!conexao) return { corpo: { pix: paraTela(c, 'A conexão com o banco deste QR Code foi excluída: confira o pagamento direto no banco.') } }
  const { p, conector } = conexao
  let noBanco
  try {
    noBanco = await conector.consultar(credenciaisDoParametro(p), String(c.txid))
  } catch (e) {
    return { corpo: { pix: paraTela(c, `Não deu para conferir no banco agora: ${mensagemDe(e)}`) } }
  }
  // Pago por menos que o valor da venda não libera (a cobrança é de valor fixo; é só uma trava).
  const pagoInteiro = noBanco.situacao === 'paga' && (noBanco.valorPago == null || centavos(noBanco.valorPago) >= centavos(c.valor))
  const vencido = Date.now() > new Date(String(c.expiraEm)).getTime() + 60_000
  const nova: SituacaoPixCaixa = pagoInteiro ? 'paga' : noBanco.situacao === 'cancelada' ? 'cancelada' : vencido ? 'expirada' : 'ativa'
  if (nova === 'ativa') return { corpo: { pix: paraTela(c) } }
  const atualizado = await alterarBanco((b) => {
    const alvo = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!alvo) return null
    if (alvo.situacao === 'ativa') {
      alvo.situacao = nova
      alvo.situacaoNoBanco = noBanco.situacaoOriginal
      if (nova === 'paga') {
        alvo.pagoEm = noBanco.pagoEm ?? new Date().toISOString()
        alvo.valorPago = noBanco.valorPago
        alvo.endToEndId = noBanco.endToEndId
      }
    }
    return { ...alvo }
  })
  return atualizado ? { corpo: { pix: paraTela(atualizado) } } : falha('QR Code do Pix não encontrado.', 404)
}

/**
 * "Pix aguardando": QR Codes que o vendedor gerou (cliente no balcão ou à distância) e que ainda
 * não viraram venda. Confere no banco os que estão em aberto. `usuarioId` nulo = todos (Administrador).
 * Os vencidos sem pagamento ficam na lista por um dia, para o vendedor saber que precisa gerar outro.
 */
export async function pixAguardandoDoVendedor(usuarioId: string | null, souEu: string): Promise<Resposta> {
  const banco = await lerBanco()
  const agora = Date.now()
  const UM_DIA = 24 * 60 * 60 * 1000
  const meus = colecao(banco, 'pixCobrancas').filter((c) => {
    // Do caixa: só o Administrador vê, e só o que foi pago e não virou venda (senão o dinheiro fica esquecido).
    if (c.origem !== 'vendedor') return !usuarioId && !c.descartada && !c.usadaEm && c.situacao === 'paga'
    if (c.descartada) return false
    if (usuarioId && c.criadoPorId !== usuarioId) return false
    // Já virou venda: fica na lista por um tempo, para o vendedor ver que caiu.
    if (c.usadaEm) return agora - new Date(String(c.usadaEm)).getTime() < configuracaoPix.mostrarConcluidosMs
    if (c.situacao === 'ativa' || c.situacao === 'paga') return true
    // Cancelado ou vencido de um orçamento que já saiu das mãos do vendedor (virou pedido e foi ao
    // caixa, ou foi perdido): não há o que cobrar de novo por aqui, então some da lista.
    const situacaoDoOrcamento = colecao(banco, 'orcamentos').find((x) => x.id === c.orcamentoId)?.status
    if (situacaoDoOrcamento === 'convertido' || situacaoDoOrcamento === 'perdido') return false
    // Cancelado na tela: quem cancelou já sabe; fica só um par de horas na lista.
    if (c.situacao === 'cancelada' && c.canceladaEm) return agora - new Date(String(c.canceladaEm)).getTime() < 2 * 60 * 60_000
    return agora - new Date(String(c.expiraEm)).getTime() < UM_DIA
  })
  const lista = []
  for (const c of meus) {
    let tela = paraTela(c)
    const haPouco = Date.now() - (ultimaConsulta.get(String(c.id)) ?? 0) < configuracaoPix.intervaloAguardandoMs
    if (c.situacao === 'ativa' && !c.usadaEm && !haPouco) {
      const r = await consultarPixDoCaixa(String(c.id))
      const consultado = (r.corpo as { pix?: ReturnType<typeof paraTela> }).pix
      if (consultado) tela = consultado
    }
    const o = colecao(banco, 'orcamentos').find((x) => x.id === c.orcamentoId)
    const venda = c.usadaEm ? vendaDaCobranca(banco, c) : null
    lista.push({
      id: tela.id,
      orcamentoId: tela.orcamentoId,
      orcamentoNumero: String(c.orcamentoNumero ?? o?.numero ?? ''),
      clienteNome: String(c.clienteNome ?? o?.clienteNome ?? ''),
      valor: tela.valor,
      situacao: c.usadaEm ? ('concluida' as const) : tela.situacao,
      copiaECola: tela.copiaECola,
      expiraEm: tela.expiraEm,
      pagoEm: tela.pagoEm,
      bancoNome: tela.bancoNome,
      aviso: tela.aviso,
      // Pago no banco, mas a venda não pôde ser concluída: o motivo, para alguém resolver.
      pendencia: c.usadaEm ? '' : pendenciaDe(c) || (c.origem === 'vendedor' ? '' : 'Pix gerado no caixa, pago e ainda sem venda: conclua em Vendas › Receber pagamento ou, se devolveu o dinheiro, dê baixa.'),
      venda,
      concluidaPeloSistema: c.concluidaPeloSistema === true,
      criadoEm: String(c.criadoEm ?? ''),
      criadoPor: String(c.criadoPor ?? ''),
      // Gerado no caixa: conclui-se na tela do caixa, não por aqui.
      doCaixa: c.origem !== 'vendedor',
      // Só quem gerou conclui sozinho; o Administrador vê os dos outros e conclui pelo botão.
      meu: c.criadoPorId === souEu,
    })
  }
  lista.sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
  return { corpo: { pix: lista } }
}

/** O pedido de venda que nasceu deste Pix (para a tela mostrar e abrir). */
function vendaDaCobranca(banco: Banco, c: Registro): { id: string; numero: number; nota: { numero: string } | null } | null {
  if (c.descartada || c.pedidoNumero == null) return null
  const pedido = colecao(banco, 'pedidosVenda').find((p) => String(p.numero) === String(c.pedidoNumero))
  if (!pedido) return null
  const numeroDaNota = (pedido.notaFiscal as { numero?: unknown } | null | undefined)?.numero
  return { id: String(pedido.id), numero: Number(pedido.numero), nota: numeroDaNota != null ? { numero: String(numeroDaNota) } : null }
}

// ─── Trava do orçamento e cancelamento ───────────────────────────────────────

/** O Pix do orçamento que o cliente ainda pode pagar, ou que já pagou e ainda não virou venda. */
export function pixEmAbertoDoOrcamento(banco: Banco, orcamentoId: string): Registro | null {
  const doOrcamento = colecao(banco, 'pixCobrancas').filter((c) => c.orcamentoId === orcamentoId && !c.usadaEm)
  return doOrcamento.find((c) => c.situacao === 'paga') ?? doOrcamento.find((c) => aindaVale(c)) ?? null
}

/**
 * Orçamento com Pix em aberto não se altera: o cliente tem na mão um código com o valor de antes.
 * Devolve a frase da trava ('' = pode alterar). Para alterar, cancela-se o Pix no banco.
 */
export function travaDoPixNoOrcamento(banco: Banco, orcamento: Registro): string {
  const c = pixEmAbertoDoOrcamento(banco, String(orcamento.id))
  if (!c) return ''
  if (c.situacao === 'paga') {
    return `O cliente já pagou o Pix de ${reais(c.valor)} do orçamento nº ${orcamento.numero}: ele não pode mais ser alterado. Conclua o recebimento.`
  }
  return `Há um Pix de ${reais(c.valor)} enviado ao cliente no orçamento nº ${orcamento.numero} (vale até ${diaEHora(c.expiraEm)}). Para alterar o orçamento, cancele o Pix antes.`
}

/** O Pix em aberto do orçamento, para a tela do orçamento mostrar a trava e o botão de cancelar. */
export async function pixDoOrcamento(orcamentoId: string): Promise<Resposta> {
  const banco = await lerBanco()
  const o = colecao(banco, 'orcamentos').find((x) => x.id === orcamentoId)
  const c = o ? pixEmAbertoDoOrcamento(banco, orcamentoId) : null
  if (!o || !c) return { corpo: { pix: null, trava: '' } }
  const { qrCodeSvg: _semImagem, ...tela } = paraTela(c)
  void _semImagem
  return { corpo: { pix: { ...tela, pendencia: pendenciaDe(c), criadoPor: String(c.criadoPor ?? '') }, trava: travaDoPixNoOrcamento(banco, o) } }
}

async function guardarPago(id: string, noBanco: { situacaoOriginal: string; pagoEm: string | null; valorPago: number | null; endToEndId: string }) {
  await alterarBanco((b) => {
    const alvo = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!alvo || alvo.situacao !== 'ativa') return
    Object.assign(alvo, {
      situacao: 'paga',
      situacaoNoBanco: noBanco.situacaoOriginal,
      pagoEm: noBanco.pagoEm ?? new Date().toISOString(),
      valorPago: noBanco.valorPago,
      endToEndId: noBanco.endToEndId,
    })
  })
}

const JA_PAGO = 'O cliente já pagou este Pix: ele não pode mais ser cancelado. Conclua o recebimento.'

/**
 * Cancela o Pix no banco: o QR Code e o copia e cola deixam de valer. Só dá por cancelado quando o
 * banco confirma — se o banco não responder, o Pix continua valendo e o orçamento continua travado.
 */
export async function cancelarPixDoCaixa(id: string, quem: string, motivo = ''): Promise<Resposta> {
  const banco = await lerBanco()
  const c = colecao(banco, 'pixCobrancas').find((x) => x.id === id)
  if (!c) return falha('QR Code do Pix não encontrado.', 404)
  if (c.usadaEm) return falha('Este Pix já virou venda: não há o que cancelar.', 409)
  if (c.situacao === 'paga') return falha(JA_PAGO, 409)
  if (c.situacao !== 'ativa') return { corpo: { pix: paraTela(c) } }
  const conexao = conexaoDaCobranca(banco, c)
  if (!conexao) {
    return falha(`A conexão com o banco deste Pix foi excluída: o sistema não consegue cancelá-lo. Ele vale até ${diaEHora(c.expiraEm)}.`, 409)
  }
  const { p, conector } = conexao
  const txid = String(c.txid)
  let noBanco
  try {
    noBanco = await conector.cancelar(credenciaisDoParametro(p), txid)
  } catch (e) {
    // O banco recusa cancelar o que já foi pago (ou já venceu): confere como a cobrança está de verdade.
    try {
      noBanco = await conector.consultar(credenciaisDoParametro(p), txid)
    } catch {
      noBanco = null
    }
    if (!noBanco || noBanco.situacao === 'ativa') {
      return falha(`O banco não confirmou o cancelamento do Pix, que continua valendo: ${mensagemDe(e)} Tente de novo em instantes.`, 502)
    }
  }
  if (noBanco.situacao === 'paga') {
    await guardarPago(id, noBanco)
    return falha(JA_PAGO, 409)
  }
  if (noBanco.situacao !== 'cancelada') {
    return falha('O banco não confirmou o cancelamento do Pix, que continua valendo. Tente de novo em instantes.', 502)
  }
  const situacaoOriginal = noBanco.situacaoOriginal
  const atualizado = await alterarBanco((b) => {
    const alvo = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!alvo) return null
    if (alvo.situacao === 'ativa') {
      Object.assign(alvo, { situacao: 'cancelada', situacaoNoBanco: situacaoOriginal, canceladaEm: new Date().toISOString(), canceladaPor: quem, motivoCancelamento: motivo })
    }
    return { ...alvo }
  })
  return atualizado ? { corpo: { pix: paraTela(atualizado) } } : falha('QR Code do Pix não encontrado.', 404)
}

/**
 * Homologação: dá o Pix de teste como pago, sem banco. Só vale com o modo ligado e só para o Pix
 * de teste — um QR Code de verdade nunca é confirmado por aqui.
 */
export async function confirmarPixDeHomologacao(id: string, quem: string): Promise<Resposta> {
  const atualizado = await alterarBanco((b): Registro | Resposta => {
    if (!modoHomologacao(b)) return falha('O modo homologação não está ligado: o Pix só é confirmado pelo banco.', 409)
    const alvo = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!alvo) return falha('QR Code do Pix não encontrado.', 404)
    if (!ehPixDeTeste(alvo)) return falha('Este QR Code é de verdade: só o banco confirma o pagamento.', 409)
    if (alvo.situacao === 'paga') return { ...alvo }
    if (alvo.situacao !== 'ativa') return falha('Este Pix de teste foi cancelado ou venceu. Gere outro.', 409)
    Object.assign(alvo, {
      situacao: 'paga',
      situacaoNoBanco: 'CONFIRMADO NA TELA (HOMOLOGACAO)',
      pagoEm: new Date().toISOString(),
      valorPago: alvo.valor,
      endToEndId: `HOMOLOGACAO-${String(alvo.txid).slice(0, 12)}`,
      confirmadoPor: quem,
    })
    return { ...alvo }
  })
  return 'corpo' in atualizado ? (atualizado as Resposta) : { corpo: { pix: paraTela(atualizado as Registro) } }
}

/** O orçamento foi recebido de outro jeito (ou perdido): os Pix ainda em aberto dele deixam de valer. */
export async function cancelarPixEmAbertoDoOrcamento(orcamentoId: string, motivo: string): Promise<void> {
  const banco = await lerBanco()
  const abertos = colecao(banco, 'pixCobrancas').filter((c) => c.orcamentoId === orcamentoId && !c.usadaEm && aindaVale(c))
  for (const c of abertos) await cancelarPixDoCaixa(String(c.id), 'Sistema', motivo).catch(() => undefined)
}

/**
 * Pix do orçamento que o cliente ainda pode ter pago e que não faz parte deste recebimento.
 * `soOsQueValem`: deixa de fora os vencidos (já conferidos no banco).
 */
export function pixNaoCitadosEmAberto(banco: Banco, orcamentoId: string, citados: string[], soOsQueValem = false): Registro[] {
  return colecao(banco, 'pixCobrancas').filter(
    (c) => c.orcamentoId === orcamentoId && !c.usadaEm && c.situacao === 'ativa' && !citados.includes(String(c.id)) && (!soOsQueValem || aindaVale(c))
  )
}

/**
 * Antes de receber o orçamento de outra forma: cancela no banco os Pix que ainda valem e confere os
 * vencidos. Devolve o motivo para não receber ('' = pode): o cliente já pagou ou o banco não confirmou.
 */
export async function encerrarPixNaoCitados(orcamentoId: string, citados: string[]): Promise<string> {
  for (const c of pixNaoCitadosEmAberto(await lerBanco(), orcamentoId, citados)) {
    const id = String(c.id)
    const valor = reais(c.valor)
    if (aindaVale(c)) {
      const r = await cancelarPixDoCaixa(id, 'Sistema', 'O orçamento foi recebido de outra forma.')
      if ((r.status ?? 200) < 400) continue
      const depois = colecao(await lerBanco(), 'pixCobrancas').find((x) => x.id === id)
      if (depois?.situacao === 'paga') return `O cliente já pagou o Pix de ${valor} deste orçamento. Feche o recebimento, abra de novo e receba em Pix, pelo QR Code já pago.`
      return `Este orçamento tem um Pix de ${valor} em aberto, que o cliente ainda pode pagar. Para não receber duas vezes, ele precisa ser cancelado antes: ${(r.corpo as { mensagem?: string }).mensagem ?? ''}`.trim()
    }
    ultimaConsulta.delete(id)
    const r = await consultarPixDoCaixa(id)
    if ((r.corpo as { pix?: { situacao?: string } }).pix?.situacao === 'paga') {
      return `O cliente já pagou o Pix de ${valor} deste orçamento. Feche o recebimento, abra de novo e receba em Pix, pelo QR Code já pago.`
    }
  }
  return ''
}

/** Administrador: o Pix foi pago, a venda não vai acontecer e o dinheiro foi devolvido ao cliente pelo banco. */
export async function baixarPixSemVenda(id: string, quem: string): Promise<Resposta> {
  return alterarBanco((b): Resposta => {
    const c = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!c) return falha('QR Code do Pix não encontrado.', 404)
    if (c.usadaEm) return falha('Este Pix já virou venda ou já teve baixa.', 409)
    if (c.situacao !== 'paga') return falha('Só se dá baixa sem venda em Pix que o cliente já pagou.', 409)
    Object.assign(c, { usadaEm: new Date().toISOString(), descartada: true, descartadaPor: quem, pedidoNumero: null })
    return { corpo: { ok: true } }
  })
}

// ─── Conclusão pelo servidor ─────────────────────────────────────────────────

/**
 * O que só a rota sabe fazer: receber o orçamento em nome de quem gerou o Pix e dizer se o orçamento
 * ainda espera pagamento. Fica no globalThis para valer mesmo quando o módulo é carregado duas vezes.
 */
export type ServicosDoPix = {
  concluir(cobranca: Registro, automatico: boolean): Promise<{ status: number; corpo: Record<string, unknown> }>
  aindaRecebe(banco: Banco, orcamentoId: string): boolean
}
const mundo = globalThis as { __erpPixServicos?: ServicosDoPix; __erpPixRelogio?: ReturnType<typeof setInterval>; __erpPixVarrer?: () => Promise<void> }

export function registrarServicosDoPix(servicos: ServicosDoPix) {
  mundo.__erpPixServicos = servicos
}

const concluindo = new Map<string, Promise<Resposta>>()

/** Conclui a venda de um Pix já pago. Chamadas ao mesmo tempo (tela e servidor) dão o mesmo resultado. */
export function concluirPixPago(id: string, automatico = false): Promise<Resposta> {
  const correndo = concluindo.get(id)
  if (correndo) return correndo
  const promessa = concluirDeVerdade(id, automatico).finally(() => concluindo.delete(id))
  concluindo.set(id, promessa)
  return promessa
}

async function concluirDeVerdade(id: string, automatico: boolean): Promise<Resposta> {
  const banco = await lerBanco()
  const c = colecao(banco, 'pixCobrancas').find((x) => x.id === id)
  if (!c) return falha('QR Code do Pix não encontrado.', 404)
  if (c.descartada) return falha('Este Pix teve baixa sem venda (devolvido ao cliente).', 409)
  if (c.usadaEm) return { corpo: { jaConcluido: true, venda: vendaDaCobranca(banco, c) } }
  if (c.situacao !== 'paga') return falha('O banco ainda não confirmou este Pix.', 409)
  if (!c.criadoPorId) return falha('Este Pix foi gerado no caixa: conclua em Vendas › Receber pagamento.', 409)
  // Parte de um pagamento dividido: sozinho não fecha a venda (faltam as outras formas).
  if (c.parcial) {
    return falha(`Este Pix de ${reais(c.valor)} é parte de um pagamento dividido. Abra o orçamento, clique em Receber, divida o pagamento com o Pix neste mesmo valor e receba as outras partes.`, 409)
  }
  const servicos = mundo.__erpPixServicos
  if (!servicos) return falha('O servidor ainda está iniciando. Tente de novo em instantes.', 503)
  let r: { status: number; corpo: Record<string, unknown> }
  try {
    r = await servicos.concluir(c, automatico)
  } catch (e) {
    r = { status: 500, corpo: { mensagem: e instanceof Error ? e.message : 'Erro inesperado ao concluir o recebimento.' } }
  }
  const deuCerto = r.status >= 200 && r.status < 300
  await alterarBanco((b) => {
    const alvo = colecao(b, 'pixCobrancas').find((x) => x.id === id)
    if (!alvo) return
    if (deuCerto) {
      delete alvo.pendencia
      if (automatico) alvo.concluidaPeloSistema = true
    } else {
      alvo.pendencia = { mensagem: String(r.corpo.mensagem ?? 'Não foi possível concluir o recebimento.'), em: new Date().toISOString() }
    }
  })
  return { corpo: r.corpo, status: r.status }
}

let varrendo = false

/**
 * A ronda do servidor: confere no banco os Pix em aberto, conclui a venda dos que foram pagos
 * (os do vendedor) e cancela os de orçamento que não espera mais pagamento. Não depende de tela aberta.
 */
export async function varrerPixEmAberto(): Promise<void> {
  if (varrendo) return
  varrendo = true
  try {
    const banco = await lerBanco()
    const servicos = mundo.__erpPixServicos
    const abertas = colecao(banco, 'pixCobrancas').filter((c) => !c.usadaEm && (c.situacao === 'ativa' || c.situacao === 'paga'))
    for (const c of abertas) {
      const id = String(c.id)
      let paga = c.situacao === 'paga'
      if (!paga) {
        const idade = Date.now() - new Date(String(c.criadoEm)).getTime()
        const espaco = idade < 60 * 60_000 ? configuracaoPix.consultaRecenteMs : configuracaoPix.consultaAntigaMs
        if (Date.now() - (ultimaConsulta.get(id) ?? 0) < espaco) continue
        if (servicos && aindaVale(c) && !servicos.aindaRecebe(banco, String(c.orcamentoId))) {
          ultimaConsulta.set(id, Date.now())
          await cancelarPixDoCaixa(id, 'Sistema', 'O orçamento não espera mais pagamento.').catch(() => undefined)
          continue
        }
        const r = await consultarPixDoCaixa(id).catch(() => null)
        paga = (r?.corpo as { pix?: { situacao?: string } } | undefined)?.pix?.situacao === 'paga'
      }
      if (!paga || c.origem !== 'vendedor' || !c.criadoPorId) continue
      const tentouEm = new Date(String((c.pendencia as { em?: unknown } | undefined)?.em ?? 0)).getTime()
      if (tentouEm && Date.now() - tentouEm < configuracaoPix.novaTentativaMs) continue
      await concluirPixPago(id, true).catch(() => undefined)
    }
  } finally {
    varrendo = false
  }
}

/** Liga a ronda (uma por processo). A rota chama ao ser carregada; os testes não ligam. */
export function ligarVarreduraDoPix() {
  mundo.__erpPixVarrer = varrerPixEmAberto
  if (mundo.__erpPixRelogio || process.env.VITEST) return
  mundo.__erpPixRelogio = setInterval(() => void mundo.__erpPixVarrer?.().catch(() => undefined), configuracaoPix.intervaloVarreduraMs)
  mundo.__erpPixRelogio.unref?.()
}

/**
 * Recebimento com QR Code: a cobrança tem de ser deste orçamento, do valor da venda, paga no
 * banco e ainda não usada. Devolve a cobrança (do próprio `banco`, para marcar como usada).
 */
export function conferirPixDoRecebimento(banco: Banco, id: unknown, orcamentoId: string, total: number): { erro: string } | { cobranca: Registro } {
  const c = colecao(banco, 'pixCobrancas').find((x) => x.id === String(id ?? ''))
  if (!c || c.orcamentoId !== orcamentoId) return { erro: 'O QR Code do Pix não é deste orçamento. Gere outro.' }
  if (c.usadaEm) return { erro: 'Este Pix já foi usado em outro recebimento.' }
  if (c.situacao !== 'paga') return { erro: 'O banco ainda não confirmou este Pix. Aguarde a confirmação na tela antes de receber.' }
  if (centavos(c.valor) !== centavos(total)) return { erro: 'O valor da venda mudou depois que o QR Code foi gerado. Gere outro QR Code.' }
  return { cobranca: c }
}

/** Marca a cobrança como usada e devolve o que fica guardado no pagamento da venda. */
export function marcarPixUsado(cobranca: Registro, pedidoNumero: unknown) {
  cobranca.usadaEm = new Date().toISOString()
  cobranca.pedidoNumero = pedidoNumero ?? null
  return {
    cobrancaId: String(cobranca.id),
    txid: String(cobranca.txid ?? ''),
    endToEndId: String(cobranca.endToEndId ?? ''),
    pagoEm: cobranca.pagoEm ? String(cobranca.pagoEm) : null,
    banco: String(cobranca.banco ?? ''),
  }
}

/** Botão "Testar Pix" da conexão: pede ao banco um token com a permissão de Pix. */
export async function testarPixDoParametro(parametroId: string): Promise<Resposta> {
  const banco = await lerBanco()
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === parametroId)
  if (!p) return falha('Conexão com o banco não encontrada.', 404)
  const conector = conectorPixDoBanco(p.banco)
  if (!conector) return { corpo: { sucesso: false, mensagem: 'Este banco ainda não tem Pix por QR Code no sistema.' } }
  const faltas = faltasDoPix(p).filter((f) => !f.startsWith('chave Pix'))
  if (faltas.length) return { corpo: { sucesso: false, mensagem: `Falta salvar: ${faltas.join(', ')}.` } }
  try {
    const mensagem = await conector.testar(credenciaisDoParametro(p))
    const semChave = !String(p.pixChave ?? '').trim()
    return { corpo: { sucesso: true, mensagem: semChave ? `${mensagem} Falta só informar a chave Pix.` : mensagem } }
  } catch (e) {
    return { corpo: { sucesso: false, mensagem: mensagemDe(e) } }
  }
}
