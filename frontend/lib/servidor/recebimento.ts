/**
 * Recebimento no caixa: turno do caixa, cartões de pagamento e parâmetros de boleto.
 *
 * Turno do caixa
 *   GET  /turnos-caixa/atual         → turno aberto de quem está logado (ou null)
 *   GET  /turnos-caixa               → últimos turnos
 *   POST /turnos-caixa/abrir         → { valorAbertura }
 *   POST /turnos-caixa/:id/fechar    → { valorContado, observacao } — o dinheiro das vendas
 *                                      do turno entra na conta "Carteira".
 * Cartões de pagamento (Configurações › Financeiro › Cartões de pagamento)
 *   GET/POST /cartoes-pagamento, GET/PUT/DELETE /cartoes-pagamento/:id, PATCH /:id/ativo
 * Parâmetros de boleto (Configurações › Integrações › Bancos)
 *   GET/POST /parametros-boleto, GET/PUT /parametros-boleto/:id,
 *   PATCH /:id/ativo, PATCH /:id/padrao, POST /:id/testar-conexao
 *   O segredo e o certificado nunca voltam para a tela.
 *   Só o ambiente de Homologação gera boleto (números de teste, sem registro no banco).
 */
import { colecao, lerBanco, alterarBanco, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { ORIGEM_PIX_CAIXA, ehBaixaDoCaixa, registrarMovimento } from '@/lib/servidor/baixas'
import { normalizarParametrizacao } from '@/lib/parametrizacao-custos'
import {
  ErroRecebimento,
  cancelarContasAbertasDoCliente,
  contasParaBoleto,
  criarContasDoCliente,
  gerarRecebiveisCartao,
  hojeLocalFinanceiro,
} from '@/lib/servidor/financeiro-vendas'
import {
  calcularRecebiveisCartao,
  escolherCartao,
  rotuloCartao,
  tipoCartaoDaForma,
  type ConfigCartao,
  type RecebiveisCartao,
  type TaxaCartao,
} from '@/lib/financeiro/recebimento-cartao'
import { recusaFormaNaoAceita } from '@/lib/financeiro/condicoes-pagamento'
import { FORMA_CREDITO_CLIENTE, saldoDeCredito, usarCredito, type FiltroDeCredito } from '@/lib/servidor/credito-cliente'
import {
  creditoPodeSerUsado,
  pagamentoNegociado,
  recusaFormaMaisCara,
  recusaFormaNoCaixa,
  type CustoDaCondicao,
  type OrigemDoCredito,
  type PagamentoNegociado,
  type RegrasPagamento,
} from '@/lib/financeiro/regras-pagamento'
import { normalizarParametrosVendas } from '@/lib/entrega-agendada'
import type { DadosTef } from '@/lib/financeiro/tef'
import { custoDaCondicaoDe } from '@/lib/servidor/condicoes-pagamento'
import { CODIGO_BANCO, montarCodigoBoleto } from '@/lib/financeiro/boleto-codigo'
import { bancoBoleto, type SituacaoBoleto } from '@/lib/parametros-boleto'
import { conectorDoBanco, conectorExtratoDoBanco, conectorPixDoBanco, ehCertificadoPem, ehChavePem, faltasDaConexao, faltasDoExtrato, faltasDoParametro, faltasDoPix, pemDoArquivo } from '@/lib/servidor/boleto-bancos'
import { conferirParametroParaEmitir, marcarBoletoPendente, pedidoDeBoletoDaConta } from '@/lib/servidor/boletos'
import { modoHomologacao } from '@/lib/servidor/homologacao'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => {
  if (typeof v === 'number') return v
  const texto = String(v ?? '').trim()
  if (!texto) return NaN
  return Number(texto.includes(',') ? texto.replace(/\./g, '').replace(',', '.') : texto)
}
const moeda = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`

// ─── Turno do caixa ──────────────────────────────────────────────────────────

type EntradaTurno = {
  id: string
  em: string
  pedidoId: string
  pedidoNumero: number
  clienteNome: string
  valor: number
  contasReceberIds: string[]
}

export function turnoAbertoDe(banco: Banco, usuarioId: string): Registro | undefined {
  return colecao(banco, 'turnosCaixa').find((t) => t.status === 'aberto' && t.operadorId === usuarioId)
}

function resumoTurno(t: Registro) {
  const entradas = (t.entradas as EntradaTurno[] | undefined) ?? []
  const totalDinheiro = arred(entradas.reduce((s, e) => s + e.valor, 0))
  return {
    ...t,
    totalDinheiro,
    quantidadeVendas: entradas.length,
    valorEsperado: arred((Number(t.valorAbertura) || 0) + totalDinheiro),
  }
}

/** Conta "Carteira" (tipo caixa) onde entra o dinheiro dos turnos fechados. */
export function contaCarteira(banco: Banco, criar = false): Registro | undefined {
  const contas = colecao(banco, 'contas')
  const existente = contas.find((c) => /carteira/i.test(String(c.nome ?? '')) && c.ativo !== false)
  if (existente || !criar) return existente
  const agora = new Date().toISOString()
  const nova: Registro = {
    id: novoId(),
    nome: 'Carteira',
    tipo: 'caixa',
    banco: null,
    agencia: null,
    digitoAgencia: null,
    conta: null,
    digitoConta: null,
    limiteChequeEspecial: null,
    ativo: true,
    createdAt: agora,
    updatedAt: agora,
  }
  contas.push(nova)
  return nova
}

/** Venda em dinheiro: entra no turno aberto de quem recebeu. */
export function lancarDinheiroNoTurno(banco: Banco, turno: Registro, pedido: Registro, valor: number, somenteContas?: string[]) {
  const contas = colecao(banco, 'contasAReceber').filter(
    (c) =>
      c.origem === 'pedido_venda' &&
      c.origemId === pedido.id &&
      c.status === 'pago' &&
      !c.cartao &&
      (!somenteContas || somenteContas.includes(String(c.id)))
  )
  for (const c of contas) {
    c.turnoCaixaId = turno.id
    for (const b of (c.baixas as Record<string, unknown>[] | undefined) ?? []) {
      if (!b.conta && !b.turnoCaixaId) b.turnoCaixaId = turno.id
    }
  }
  const entrada: EntradaTurno = {
    id: novoId(),
    em: new Date().toISOString(),
    pedidoId: String(pedido.id),
    pedidoNumero: Number(pedido.numero),
    clienteNome: String(pedido.clienteNome ?? ''),
    valor: arred(valor),
    contasReceberIds: contas.map((c) => String(c.id)),
  }
  turno.entradas = [...((turno.entradas as EntradaTurno[] | undefined) ?? []), entrada]
  turno.updatedAt = entrada.em
}

/** Conta definida em Configurações › Integrações › Bancos (serviço Pix) para receber o Pix do caixa (ativa), ou nada. */
export function contaDoPix(banco: Banco): Registro | undefined {
  const id = normalizarParametrizacao(banco.parametrizacaoCustos).contaPixId
  if (!id) return undefined
  return colecao(banco, 'contas').find((c) => c.id === id && c.ativo !== false)
}

/**
 * Pix recebido no caixa: o dinheiro cai direto no banco, então entra na hora como
 * movimentação da conta definida em Configurações › Integrações › Bancos (serviço Pix)
 * ("Conta que recebe o Pix"). Sem conta definida, nada é lançado.
 */
export function lancarPixNaConta(banco: Banco, pedido: Registro, valor: number, somenteContas?: string[]): boolean {
  const conta = contaDoPix(banco)
  const total = arred(valor)
  if (!conta || total <= 0) return false
  registrarMovimento(banco, {
    tipo: 'entrada',
    contaId: String(conta.id),
    valor: total,
    data: hojeLocalFinanceiro(),
    descricao: `Pix da venda nº ${pedido.numero}${pedido.clienteNome ? ` (${pedido.clienteNome})` : ''}, recebido no caixa`,
    origem: ORIGEM_PIX_CAIXA,
    origemId: String(pedido.id),
  })
  // As baixas do Pix passam a apontar para a conta que recebeu.
  for (const c of colecao(banco, 'contasAReceber')) {
    if (c.origem !== 'pedido_venda' || c.origemId !== pedido.id || c.status !== 'pago' || c.cartao) continue
    if (somenteContas && !somenteContas.includes(String(c.id))) continue
    for (const b of (c.baixas as Record<string, unknown>[] | undefined) ?? []) {
      if (ehBaixaDoCaixa(b) && !b.conta && !b.turnoCaixaId) b.conta = { id: String(conta.id), nome: String(conta.nome) }
    }
  }
  return true
}

export async function tratarTurnosCaixa(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean
): Promise<Resposta | null> {
  if (segmentos[0] !== 'turnos-caixa') return null
  const [, id, acao] = segmentos
  const usuarioId = String(usuario.id)

  if (metodo === 'GET' && id === 'atual') {
    const banco = await lerBanco()
    const turno = turnoAbertoDe(banco, usuarioId)
    const carteira = contaCarteira(banco)
    return { corpo: { turno: turno ? resumoTurno(turno) : null, contaCarteira: carteira ? { id: carteira.id, nome: carteira.nome } : null } }
  }
  if (metodo === 'GET' && !id) {
    const banco = await lerBanco()
    const turnos = colecao(banco, 'turnosCaixa')
      .filter((t) => ehAdmin || t.operadorId === usuarioId)
      .sort((a, b) => String(b.abertoEm).localeCompare(String(a.abertoEm)))
      .slice(0, 30)
      .map(resumoTurno)
    return { corpo: { turnos } }
  }

  if (metodo === 'POST' && id === 'abrir') {
    const valorAbertura = corpo.valorAbertura === undefined || corpo.valorAbertura === '' ? 0 : num(corpo.valorAbertura)
    if (!Number.isFinite(valorAbertura) || valorAbertura < 0) return falha('Informe o valor de abertura (troco inicial) em reais, zero ou mais.')
    return alterarBanco((banco): Resposta => {
      const aberto = turnoAbertoDe(banco, usuarioId)
      if (aberto) return falha(`Você já tem o turno nº ${aberto.numero} aberto. Feche-o antes de abrir outro.`, 409)
      const turnos = colecao(banco, 'turnosCaixa')
      // Pela sequência guardada: excluir o último turno não faz o número se repetir.
      const numero = proximoNumero(banco, 'turnosCaixa', turnos)
      const agora = new Date().toISOString()
      const turno: Registro = {
        id: novoId(),
        numero,
        status: 'aberto',
        operadorId: usuarioId,
        operadorNome: String(usuario.nome ?? ''),
        abertoEm: agora,
        valorAbertura: arred(valorAbertura),
        entradas: [],
        createdAt: agora,
        updatedAt: agora,
      }
      turnos.push(turno)
      return { corpo: { turno: resumoTurno(turno) }, status: 201 }
    })
  }

  if (metodo === 'POST' && id && acao === 'fechar') {
    const valorContado = num(corpo.valorContado)
    if (!Number.isFinite(valorContado) || valorContado < 0) return falha('Informe o valor contado na gaveta, em reais.')
    return alterarBanco((banco): Resposta => {
      const turno = colecao(banco, 'turnosCaixa').find((t) => t.id === id)
      if (!turno) return falha('Turno não encontrado.', 404)
      if (turno.status !== 'aberto') return falha(`O turno nº ${turno.numero} já foi fechado.`, 409)
      if (turno.operadorId !== usuarioId && !ehAdmin) return falha('Só quem abriu o turno (ou o Administrador) pode fechá-lo.', 403)
      const resumo = resumoTurno(turno)
      const carteira = contaCarteira(banco, true)!
      const hoje = hojeLocalFinanceiro()
      if (resumo.totalDinheiro > 0) {
        registrarMovimento(banco, {
          tipo: 'entrada',
          contaId: String(carteira.id),
          valor: resumo.totalDinheiro,
          data: hoje,
          descricao: `Fechamento do turno do caixa nº ${turno.numero} (${turno.operadorNome}): ${resumo.quantidadeVendas} venda(s) em dinheiro`,
          origem: 'turno-caixa',
          origemId: String(turno.id),
        })
      }
      // As baixas das vendas em dinheiro passam a apontar para a Carteira.
      const ids = new Set(((turno.entradas as EntradaTurno[] | undefined) ?? []).flatMap((e) => e.contasReceberIds))
      for (const c of colecao(banco, 'contasAReceber')) {
        if (!ids.has(String(c.id))) continue
        for (const b of (c.baixas as Record<string, unknown>[] | undefined) ?? []) {
          if (b.turnoCaixaId === turno.id && !b.conta) b.conta = { id: String(carteira.id), nome: String(carteira.nome) }
        }
      }
      const agora = new Date().toISOString()
      turno.status = 'fechado'
      turno.fechadoEm = agora
      turno.fechadoPor = String(usuario.nome ?? '')
      turno.valorContado = arred(valorContado)
      turno.valorEsperado = resumo.valorEsperado
      turno.totalDinheiro = resumo.totalDinheiro
      turno.diferenca = arred(valorContado - resumo.valorEsperado)
      turno.contaId = carteira.id
      turno.contaNome = carteira.nome
      turno.observacao = String(corpo.observacao ?? '').trim() || null
      turno.updatedAt = agora
      const dif = Number(turno.diferenca)
      const textoDiferenca =
        Math.abs(dif) < 0.005 ? 'A gaveta bateu com o esperado.' : dif > 0 ? `Sobraram ${moeda(dif)} na gaveta.` : `Faltaram ${moeda(-dif)} na gaveta.`
      return {
        corpo: {
          turno: resumoTurno(turno),
          mensagem: `Turno nº ${turno.numero} fechado. ${moeda(resumo.totalDinheiro)} das vendas em dinheiro entraram na conta ${carteira.nome}. ${textoDiferenca}`,
        },
      }
    })
  }
  return falha('Rota do turno do caixa não encontrada.', 404)
}

// ─── Cartões de pagamento ────────────────────────────────────────────────────

function cartaoParaTela(banco: Banco, c: Registro): Registro & { nomeExibicao: string; bandeira: string; adquirente: { id: string; nome: string; ativo: boolean } | null; taxas: TaxaCartao[] } {
  const adquirente = colecao(banco, 'adquirentes').find((a) => a.id === c.adquirenteId)
  return {
    ...c,
    nomeExibicao: String(c.nomeExibicao ?? ''),
    bandeira: String(c.bandeira ?? ''),
    adquirente: adquirente ? { id: adquirente.id, nome: String(adquirente.nome ?? ''), ativo: adquirente.ativo !== false } : null,
    taxas: ((c.taxas as TaxaCartao[] | undefined) ?? []).slice().sort((a, b) => a.numeroParcelas - b.numeroParcelas),
  }
}

function validarCartao(banco: Banco, corpo: Record<string, unknown>, idAtual?: string): { erro: string } | { dados: Record<string, unknown> } {
  const bandeira = String(corpo.bandeira ?? '').trim()
  const tipo = String(corpo.tipo ?? '')
  const nomeExibicao = String(corpo.nomeExibicao ?? '').trim()
  const adquirenteId = String(corpo.adquirenteId ?? '')
  if (!bandeira) return { erro: 'Selecione a bandeira.' }
  if (tipo !== 'credito' && tipo !== 'debito') return { erro: 'O tipo do cartão é crédito ou débito.' }
  if (nomeExibicao.length < 2) return { erro: 'Informe o nome para exibição.' }
  const adquirente = colecao(banco, 'adquirentes').find((a) => a.id === adquirenteId)
  if (!adquirente) return { erro: 'Selecione a adquirente.' }
  // Mesma bandeira, tipo e adquirente duas vezes: no caixa apareceriam dois cartões iguais.
  const repetido = colecao(banco, 'cartoesPagamento').find(
    (c) => c.id !== idAtual && c.bandeira === bandeira && c.tipo === tipo && c.adquirenteId === adquirenteId
  )
  if (repetido) {
    return {
      erro: `Já existe o cartão "${String(repetido.nomeExibicao ?? '')}" com esta bandeira, tipo e adquirente (${String(adquirente.nome ?? '')})${repetido.ativo === false ? ', hoje inativo: reative-o em vez de cadastrar outro' : ''}.`,
    }
  }
  const taxasCorpo = Array.isArray(corpo.taxas) ? (corpo.taxas as Record<string, unknown>[]) : []
  if (!taxasCorpo.length) return { erro: 'Cadastre ao menos uma taxa.' }
  const taxas: TaxaCartao[] = []
  for (const t of taxasCorpo) {
    const numeroParcelas = tipo === 'debito' ? 1 : Math.floor(num(t.numeroParcelas))
    const taxaPercentual = num(t.taxaPercentual)
    const valorFixo = t.valorFixo === undefined || t.valorFixo === '' ? 0 : num(t.valorFixo)
    const prazoDias = num(t.prazoDias)
    if (!(numeroParcelas >= 1 && numeroParcelas <= 24)) return { erro: 'Parcelas de 1 a 24.' }
    if (!Number.isFinite(taxaPercentual) || taxaPercentual < 0 || taxaPercentual > 100) return { erro: `Taxa (%) inválida em ${numeroParcelas}x.` }
    if (!Number.isFinite(valorFixo) || valorFixo < 0) return { erro: `Valor fixo inválido em ${numeroParcelas}x.` }
    if (!Number.isInteger(prazoDias) || prazoDias < 0 || prazoDias > 365) return { erro: `Prazo em ${numeroParcelas}x: dias inteiros de 0 a 365.` }
    if (taxas.some((x) => x.numeroParcelas === numeroParcelas)) return { erro: `A taxa de ${numeroParcelas}x aparece duas vezes.` }
    taxas.push({ numeroParcelas, taxaPercentual, valorFixo: arred(valorFixo), prazoDias })
  }
  return {
    dados: {
      bandeira,
      tipo,
      nomeExibicao,
      adquirenteId,
      ativo: corpo.ativo !== false,
      permitirParcelamento: tipo === 'debito' ? false : corpo.permitirParcelamento !== false,
      taxas: taxas.sort((a, b) => a.numeroParcelas - b.numeroParcelas),
    },
  }
}

export async function tratarCartoesPagamento(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  if (segmentos[0] !== 'cartoes-pagamento') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET') {
    const banco = await lerBanco()
    const todos = colecao(banco, 'cartoesPagamento')
    if (id) {
      const c = todos.find((x) => x.id === id)
      return c ? { corpo: { cartao: cartaoParaTela(banco, c) } } : falha('Cartão não encontrado.', 404)
    }
    const termo = (params.get('q') ?? '').trim().toLowerCase()
    const tipo = params.get('tipo')
    const incluirInativos = params.get('incluirInativos') === 'true'
    const cartoes = todos
      .filter((c) => incluirInativos || c.ativo !== false)
      .filter((c) => !tipo || c.tipo === tipo)
      .map((c) => cartaoParaTela(banco, c))
      .filter((c) => !termo || `${c.nomeExibicao} ${c.bandeira} ${c.adquirente?.nome ?? ''}`.toLowerCase().includes(termo))
      .sort((a, b) => String(a.nomeExibicao).localeCompare(String(b.nomeExibicao)))
    return { corpo: { cartoes, total: cartoes.length } }
  }
  if (metodo === 'POST' && !id) {
    return alterarBanco((banco): Resposta => {
      const v = validarCartao(banco, corpo)
      if ('erro' in v) return falha(v.erro)
      const agora = new Date().toISOString()
      const novo: Registro = { id: novoId(), ...v.dados, createdAt: agora, updatedAt: agora }
      colecao(banco, 'cartoesPagamento').push(novo)
      const tela = cartaoParaTela(banco, novo)
      return { corpo: { ...tela, cartao: tela }, status: 201 }
    })
  }
  if (!id) return falha('Informe o cartão.', 400)
  if (metodo === 'DELETE') {
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, 'cartoesPagamento')
      const i = lista.findIndex((c) => c.id === id)
      if (i < 0) return falha('Cartão não encontrado.', 404)
      const usado = colecao(banco, 'contasAReceber').some((c) => (c.cartao as { cartaoId?: string } | undefined)?.cartaoId === id)
      if (usado) return falha('Este cartão já tem vendas recebidas. Desative-o em vez de excluir.', 409)
      lista.splice(i, 1)
      return { corpo: { ok: true } }
    })
  }
  if (metodo === 'PUT' || metodo === 'PATCH') {
    return alterarBanco((banco): Resposta => {
      const c = colecao(banco, 'cartoesPagamento').find((x) => x.id === id)
      if (!c) return falha('Cartão não encontrado.', 404)
      if (acao === 'ativo') {
        c.ativo = typeof corpo.ativo === 'boolean' ? corpo.ativo : c.ativo === false
      } else {
        const v = validarCartao(banco, { ...c, ...corpo }, String(c.id))
        if ('erro' in v) return falha(v.erro)
        Object.assign(c, v.dados)
      }
      c.updatedAt = new Date().toISOString()
      const tela = cartaoParaTela(banco, c)
      return { corpo: { ...tela, cartao: tela, ok: true } }
    })
  }
  return falha('Método não suportado.', 405)
}

/**
 * Cartão usado no recebimento: o escolhido na tela, ou (sem escolha) o primeiro
 * ativo do tipo, pelo nome, que aceite as parcelas (2x não cai num cartão cadastrado só para 1x).
 */
export function cartaoDoRecebimento(banco: Banco, forma: string, cartaoId: unknown, parcelas = 1): ConfigCartao {
  const tipo = tipoCartaoDaForma(forma)
  if (!tipo) throw new ErroRecebimento('Forma de pagamento não é cartão.', 400)
  const lista = colecao(banco, 'cartoesPagamento').map((c) => cartaoParaTela(banco, c) as unknown as ConfigCartao)
  if (cartaoId) {
    const c = lista.find((x) => x.id === cartaoId)
    if (!c) throw new ErroRecebimento('Cartão escolhido não encontrado. Recarregue a tela.', 404)
    if (c.tipo !== tipo) throw new ErroRecebimento(`O cartão ${c.nomeExibicao} é de ${c.tipo === 'debito' ? 'débito' : 'crédito'}.`, 400)
    return c
  }
  const ativos = lista.filter((c) => c.tipo === tipo && c.ativo !== false).sort((a, b) => a.nomeExibicao.localeCompare(b.nomeExibicao))
  const ativo = escolherCartao(ativos, '', parcelas)
  if (!ativo) {
    throw new ErroRecebimento(
      `Nenhum cartão de ${tipo === 'debito' ? 'débito' : 'crédito'} ativo. Cadastre em Configurações › Financeiro › Cartões de pagamento.`,
      409
    )
  }
  return ativo
}

// ─── Parâmetros de boleto ────────────────────────────────────────────────────

function mascarar(segredo: string): string {
  return segredo.length <= 4 ? '••••' : `••••${segredo.slice(-4)}`
}

/**
 * Conta do sistema do banco conectado. Enquanto ela não é gravada no cadastro do banco, vale a
 * que os serviços dele já usavam, se for uma só; se forem diferentes, a tela pede para escolher.
 */
function contaDaConexao(p: Registro, banco?: Banco): { contaId: string | null; conflito: string[] } {
  if ('contaId' in p) return { contaId: p.contaId ? String(p.contaId) : null, conflito: [] }
  const antigas = [p.contaRecebimentoId, p.extratoContaId, p.pixAtivo === true && banco ? normalizarParametrizacao(banco.parametrizacaoCustos).contaPixId : null]
  const distintas = [...new Set(antigas.filter(Boolean).map(String))]
  return distintas.length > 1 ? { contaId: null, conflito: distintas } : { contaId: distintas[0] ?? null, conflito: [] }
}

/**
 * Cada banco conectado é uma conta: a conta do sistema e a chave Pix são dele. Aqui os serviços
 * recebem esses dados (boleto, extrato e, para o banco do Pix, a chave e a conta do Pix da empresa).
 */
function sincronizarBancosConectados(banco: Banco) {
  const lista = colecao(banco, 'parametrosBoleto')
  for (const p of lista) {
    // Banco de antes desta regra: a conta que os serviços dele usavam passa a ser a dele.
    if (!('contaId' in p)) {
      const antiga = contaDaConexao(p, banco)
      if (antiga.contaId && !antiga.conflito.length) p.contaId = antiga.contaId
    }
    if (!('contaId' in p)) continue
    p.contaRecebimentoId = p.contaId ?? null
    p.extratoContaId = p.contaId ?? null
  }
  const doPix = lista.find((p) => p.pixAtivo === true)
  if (!doPix) return
  const atual = normalizarParametrizacao(banco.parametrizacaoCustos)
  banco.parametrizacaoCustos = {
    ...atual,
    chavePix: doPix.pixChave ? String(doPix.pixChave) : atual.chavePix,
    contaPixId: 'contaId' in doPix ? (doPix.contaId ? String(doPix.contaId) : null) : atual.contaPixId,
  }
}

/** Confere a conta do sistema escolhida para um banco conectado. Devolve a recusa, ou vazio. */
function recusaDaConta(banco: Banco, p: Registro, anterior: unknown): string {
  if (!p.contaId) return ''
  const conta = colecao(banco, 'contas').find((c) => c.id === p.contaId)
  if (!conta) return 'A conta do sistema escolhida não existe mais. Escolha outra.'
  if (conta.tipo === 'caixa') return `${conta.nome} é uma conta do tipo caixa. Escolha a conta bancária que este banco movimenta.`
  if (conta.ativo === false && p.contaId !== anterior) return `A conta ${conta.nome} está inativa. Escolha outra.`
  const outro = colecao(banco, 'parametrosBoleto').find((x) => x.id !== p.id && contaDaConexao(x, banco).contaId === p.contaId)
  if (outro) return `A conta ${conta.nome} já está ligada ao banco conectado "${outro.nome}". Cada banco conectado tem a sua conta.`
  return ''
}

function parametroParaTela(p: Registro, banco?: Banco): Registro & { nome: string; padrao: boolean } {
  const { clientSecret, certificadoBase64, certificadoMime, chaveBase64, avisoSegredo, ...resto } = p
  void certificadoBase64
  void certificadoMime
  void chaveBase64
  void avisoSegredo
  const segredo = typeof clientSecret === 'string' ? clientSecret : ''
  return {
    ...resto,
    nome: String(p.nome ?? ''),
    padrao: p.padrao === true,
    ativo: p.ativo !== false,
    clientSecretDefinido: !!segredo,
    clientSecretMascarado: segredo ? mascarar(segredo) : null,
    certificadoNome: p.certificadoNome ?? null,
    chaveNome: p.chaveNome ?? null,
    contaCorrente: p.contaCorrente ?? null,
    contaRecebimentoId: p.contaRecebimentoId ?? null,
    // Conta do sistema deste banco (uma só, usada por todos os serviços dele).
    contaId: contaDaConexao(p, banco).contaId,
    contaNome: banco ? (colecao(banco, 'contas').find((c) => c.id === contaDaConexao(p, banco).contaId)?.nome ?? null) : null,
    contasEmConflito: contaDaConexao(p, banco).conflito.map((id) => String(banco ? (colecao(banco, 'contas').find((c) => c.id === id)?.nome ?? id) : id)),
    // Chave gravada fora do banco (antes de ela morar aqui): a tela oferece para gravar.
    pixChaveSugerida: !p.pixChave && banco ? normalizarParametrizacao(banco.parametrizacaoCustos).chavePix : null,
    // Último teste das permissões, por serviço.
    testes: p.testes ?? null,
    testadoEm: p.testadoEm ?? null,
    integrado: bancoBoleto(String(p.banco ?? ''))?.integrado === true,
    faltas: faltasDoParametro(p),
    // Só as credenciais: é o que a lista de bancos conectados mostra.
    faltasConexao: faltasDaConexao(p),
    // Pix por QR Code no caixa: ligado nesta conexão, a chave que recebe e o que ainda falta.
    pixAtivo: p.pixAtivo === true,
    pixChave: p.pixChave ?? null,
    pixDisponivel: !!conectorPixDoBanco(p.banco),
    pixFaltas: conectorPixDoBanco(p.banco) ? faltasDoPix(p) : [],
    // Extrato e saldo: este é o banco escolhido e a conta do sistema que recebe os lançamentos.
    extratoAtivo: p.extratoAtivo === true,
    extratoContaId: p.extratoContaId ?? null,
    extratoDisponivel: !!conectorExtratoDoBanco(p.banco),
    extratoFaltas: conectorExtratoDoBanco(p.banco) ? faltasDoExtrato(p) : [],
    avisoAtivoEm: p.avisoAtivoEm ?? null,
    avisoEndereco: p.avisoEndereco ?? null,
    ultimoTesteEm: p.ultimoTesteEm ?? null,
    ultimoTesteSucesso: p.ultimoTesteSucesso ?? null,
    ultimoTesteMensagem: p.ultimoTesteMensagem ?? null,
  }
}

const CAMPOS_NUMERICOS_BOLETO = [
  'valorMinimo',
  'valorMaximo',
  'prazoMedioMaximoDias',
  'quantidadeMaximaParcelas',
  'multaAtrasoPercentual',
  'jurosAtrasoPercentualDia',
  'diasMaximosAposVencimento',
  'diasParaNegativar',
]

/** O que a linha "Boleto" da tela Bancos pode gravar no banco conectado escolhido. */
const CAMPOS_DO_SERVICO_BOLETO = [
  ...CAMPOS_NUMERICOS_BOLETO,
  'permitirParcelamento',
  'permitirPagamentoAposVencimento',
  'negativarAutomaticamente',
]

function aplicarParametro(p: Registro, corpo: Record<string, unknown>): string {
  const nome = String(corpo.nome ?? p.nome ?? '').trim()
  if (nome.length < 2) return 'Informe o nome do parâmetro.'
  p.nome = nome
  for (const campo of CAMPOS_NUMERICOS_BOLETO) {
    if (!(campo in corpo)) continue
    const v = corpo[campo]
    if (v === null || v === '') {
      p[campo] = null
      continue
    }
    const n = num(v)
    if (!Number.isFinite(n) || n < 0) return `Valor inválido em ${campo}.`
    p[campo] = n
  }
  if (p.valorMinimo != null && p.valorMaximo != null && Number(p.valorMinimo) > Number(p.valorMaximo)) {
    return 'O valor mínimo do boleto passa do máximo.'
  }
  for (const campo of ['permitirParcelamento', 'permitirPagamentoAposVencimento', 'negativarAutomaticamente', 'ativo']) {
    if (campo in corpo) p[campo] = corpo[campo] === true
  }
  if ('banco' in corpo) {
    const banco = corpo.banco ? String(corpo.banco) : null
    if (banco && !CODIGO_BANCO[banco]) return 'Banco não suportado.'
    p.banco = banco
  }
  if ('ambiente' in corpo) {
    const ambiente = String(corpo.ambiente ?? 'homologacao')
    if (ambiente !== 'producao' && ambiente !== 'homologacao') return 'Ambiente inválido.'
    p.ambiente = ambiente
  }
  p.tipoIntegracao = 'api'
  if ('urlApi' in corpo) p.urlApi = corpo.urlApi ? String(corpo.urlApi).trim() : null
  if ('clientId' in corpo) p.clientId = corpo.clientId ? String(corpo.clientId).trim() : null
  // Segredo vazio mantém o salvo (a tela nunca recebe o segredo de volta).
  if (typeof corpo.clientSecret === 'string' && corpo.clientSecret.trim()) p.clientSecret = corpo.clientSecret.trim()
  if (corpo.removerCertificado === true) {
    p.certificadoBase64 = null
    p.certificadoMime = null
    p.certificadoNome = null
  }
  if (typeof corpo.certificadoBase64 === 'string' && corpo.certificadoBase64) {
    p.certificadoBase64 = corpo.certificadoBase64
    p.certificadoMime = corpo.certificadoMime ? String(corpo.certificadoMime) : null
    p.certificadoNome = corpo.certificadoNomeArquivo ? String(corpo.certificadoNomeArquivo) : 'certificado'
  }
  if (corpo.removerChave === true) {
    p.chaveBase64 = null
    p.chaveNome = null
  }
  if (typeof corpo.chaveBase64 === 'string' && corpo.chaveBase64) {
    p.chaveBase64 = corpo.chaveBase64
    p.chaveNome = corpo.chaveNomeArquivo ? String(corpo.chaveNomeArquivo) : 'chave'
  }
  if ('contaCorrente' in corpo) p.contaCorrente = String(corpo.contaCorrente ?? '').replace(/\D/g, '') || null
  if ('contaRecebimentoId' in corpo) p.contaRecebimentoId = corpo.contaRecebimentoId ? String(corpo.contaRecebimentoId) : null
  if ('contaId' in corpo) p.contaId = corpo.contaId ? String(corpo.contaId) : null
  if ('pixChave' in corpo) {
    const chave = String(corpo.pixChave ?? '').trim()
    if (chave.length > 77) return 'A chave Pix tem no máximo 77 caracteres.'
    p.pixChave = chave || null
  }
  if ('pixAtivo' in corpo) p.pixAtivo = corpo.pixAtivo === true
  if (p.pixAtivo === true && !p.pixChave) return 'Este banco não tem chave Pix. Cadastre a chave nele (botão Editar) antes de usá-lo no Pix.'
  // Banco integrado: os arquivos têm de ser os que o banco entrega (texto PEM), senão a conexão nunca abre.
  if (bancoBoleto(String(p.banco ?? ''))?.integrado) {
    if (p.certificadoBase64 && !ehCertificadoPem(pemDoArquivo(p.certificadoBase64))) {
      return 'O arquivo do certificado não é um certificado válido. Envie o arquivo .crt que o banco entregou (não o .key nem um .pfx).'
    }
    if (p.chaveBase64 && !ehChavePem(pemDoArquivo(p.chaveBase64))) {
      return 'O arquivo da chave não é uma chave privada válida. Envie o arquivo .key que o banco entregou.'
    }
  }
  return ''
}

function marcarPadrao(banco: Banco, p: Registro) {
  for (const outro of colecao(banco, 'parametrosBoleto')) outro.padrao = outro.id === p.id
}

export async function tratarParametrosBoleto(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  if (segmentos[0] !== 'parametros-boleto') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET') {
    const banco = await lerBanco()
    const todos = colecao(banco, 'parametrosBoleto')
    if (id) {
      const p = todos.find((x) => x.id === id)
      return p ? { corpo: { parametro: parametroParaTela(p, banco) } } : falha('Parâmetro não encontrado.', 404)
    }
    const termo = (params.get('q') ?? '').trim().toLowerCase()
    const incluirInativos = params.get('incluirInativos') === 'true'
    const parametros = todos
      .filter((p) => incluirInativos || p.ativo !== false)
      .filter((p) => !termo || String(p.nome ?? '').toLowerCase().includes(termo))
      .map((p) => parametroParaTela(p, banco))
      .sort((a, b) => Number(b.padrao) - Number(a.padrao) || String(a.nome).localeCompare(String(b.nome)))
    return { corpo: { parametros, total: parametros.length } }
  }
  if (metodo === 'POST' && !id) {
    return alterarBanco((banco): Resposta => {
      const agora = new Date().toISOString()
      const novo: Registro = { id: novoId(), ativo: true, padrao: false, ambiente: 'homologacao', createdAt: agora, updatedAt: agora }
      const problema = aplicarParametro(novo, corpo)
      if (problema) return falha(problema)
      const recusa = recusaDaConta(banco, novo, null)
      if (recusa) return falha(recusa)
      const lista = colecao(banco, 'parametrosBoleto')
      // "Usar este banco em…": o que foi marcado passa a sair por este banco (a tela só deixa marcado
      // de início o que está sem banco). Sem a lista, vale a regra antiga: o primeiro fica com o boleto.
      const usarEm = Array.isArray(corpo.usarEm) ? (corpo.usarEm as unknown[]).map(String) : null
      // Com credenciais incompletas, o banco novo não tira o Pix nem o boleto de quem já funciona.
      const completo = !faltasDaConexao(novo).length
      novo.pixAtivo = !!usarEm?.includes('pix') && !!conectorPixDoBanco(novo.banco) && !faltasDoPix(novo).length
      novo.extratoAtivo = !!usarEm?.includes('extrato') && !!novo.contaId && !!conectorExtratoDoBanco(novo.banco)
      if (novo.pixAtivo) for (const outro of lista) outro.pixAtivo = false
      lista.push(novo)
      const boletoLivre = !lista.some((p) => p.padrao === true && p.id !== novo.id)
      if (corpo.padrao === true || (usarEm ? usarEm.includes('boleto') && (completo || boletoLivre) : boletoLivre)) marcarPadrao(banco, novo)
      sincronizarBancosConectados(banco)
      const tela = parametroParaTela(novo, banco)
      return { corpo: { ...tela, parametro: tela }, status: 201 }
    })
  }
  if (!id) return falha('Informe o parâmetro.', 400)
  // Qual banco conectado cuida de cada serviço (boleto, Pix por QR Code) e as regras do serviço.
  if (id === 'servicos' && (metodo === 'PUT' || metodo === 'PATCH')) {
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, 'parametrosBoleto')
      const servico = String(corpo.servico ?? '')
      if (servico !== 'boleto' && servico !== 'pix' && servico !== 'extrato') return falha('Serviço desconhecido.')
      const alvoId = corpo.parametroId ? String(corpo.parametroId) : ''
      if (!alvoId) {
        if (servico === 'extrato') return falha('Informe o banco conectado do extrato.')
        // Pix sem banco: não há cadastro de banco para guardar a chave, então ela fica na empresa
        // junto com a conta que recebe o Pix do caixa.
        if (servico === 'pix' && ('pixChave' in corpo || 'contaPixId' in corpo)) {
          const atual = normalizarParametrizacao(banco.parametrizacaoCustos)
          const chavePix = 'pixChave' in corpo ? String(corpo.pixChave ?? '').trim() : String(atual.chavePix ?? '')
          const contaPixId = 'contaPixId' in corpo ? (corpo.contaPixId ? String(corpo.contaPixId) : null) : atual.contaPixId
          if (chavePix.length > 77) return falha('A chave Pix tem no máximo 77 caracteres.')
          if (contaPixId) {
            const conta = colecao(banco, 'contas').find((c) => c.id === contaPixId)
            if (!conta) return falha('A conta escolhida para o Pix não existe mais. Escolha outra.')
            if (contaPixId !== atual.contaPixId && (conta.ativo === false || conta.tipo === 'caixa')) return falha('Escolha uma conta bancária ativa para receber o Pix.')
          }
          banco.parametrizacaoCustos = { ...atual, chavePix, contaPixId }
        }
        for (const outro of lista) {
          if (servico === 'boleto') outro.padrao = false
          else if (servico === 'pix') outro.pixAtivo = false
          else outro.extratoAtivo = false
        }
        return { corpo: { ok: true, parametro: null } }
      }
      const p = lista.find((x) => x.id === alvoId)
      if (!p) return falha('Banco conectado não encontrado.', 404)
      if (p.ativo === false) return falha('Este banco conectado está desativado. Ative-o antes de escolhê-lo.', 409)
      const copia: Registro = { ...p }
      if (servico === 'boleto') {
        const regras: Record<string, unknown> = {}
        for (const campo of CAMPOS_DO_SERVICO_BOLETO) if (campo in corpo) regras[campo] = corpo[campo]
        const problema = aplicarParametro(copia, regras)
        if (problema) return falha(problema)
        Object.assign(p, copia)
        marcarPadrao(banco, p)
      } else if (servico === 'extrato') {
        // Extrato é por conta: cada banco conectado liga o seu, sem desligar o dos outros.
        if (corpo.ativo === false) {
          p.extratoAtivo = false
        } else {
          if (!conectorExtratoDoBanco(p.banco)) return falha('Este banco ainda não tem extrato e saldo no sistema.')
          if (!contaDaConexao(p, banco).contaId) return falha('Este banco não tem conta do sistema. Escolha a conta nele (botão Editar) antes de ligar o extrato.')
          p.extratoAtivo = true
        }
      } else {
        // O Pix usa a chave e a conta cadastradas no banco escolhido.
        if (!conectorPixDoBanco(p.banco)) return falha('Este banco ainda não tem Pix por QR Code no sistema.')
        const problema = aplicarParametro(copia, { pixAtivo: true })
        if (problema) return falha(problema)
        Object.assign(p, copia)
        for (const outro of lista) if (outro.id !== p.id) outro.pixAtivo = false
      }
      sincronizarBancosConectados(banco)
      p.updatedAt = new Date().toISOString()
      return { corpo: { ok: true, parametro: parametroParaTela(p, banco) } }
    })
  }
  if (metodo === 'POST' && acao === 'testar-conexao') {
    return alterarBanco((banco): Resposta => {
      const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === id)
      if (!p) return falha('Parâmetro não encontrado.', 404)
      let sucesso = false
      let mensagem = ''
      if (!p.banco) mensagem = 'Escolha o banco do parâmetro.'
      else if (p.ambiente !== 'homologacao') {
        mensagem = 'Produção ainda está bloqueada: o sistema não chama a API real do banco. Use o ambiente Homologação para testar.'
      } else {
        sucesso = true
        mensagem = 'Homologação: geração de boleto de teste pronta. Nenhum banco foi chamado e nenhum boleto é registrado.'
      }
      p.ultimoTesteEm = new Date().toISOString()
      p.ultimoTesteSucesso = sucesso
      p.ultimoTesteMensagem = mensagem
      return { corpo: { sucesso, mensagem, ultimoTesteEm: p.ultimoTesteEm } }
    })
  }
  if (metodo === 'DELETE') {
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, 'parametrosBoleto')
      const i = lista.findIndex((p) => p.id === id)
      if (i < 0) return falha('Parâmetro não encontrado.', 404)
      const usado = colecao(banco, 'contasAReceber').some((c) => (c.boleto as { parametroId?: string } | undefined)?.parametroId === id)
      if (usado) return falha('Este parâmetro já gerou boletos. Desative-o em vez de excluir.', 409)
      lista.splice(i, 1)
      return { corpo: { ok: true } }
    })
  }
  if (metodo === 'PUT' || metodo === 'PATCH') {
    return alterarBanco((banco): Resposta => {
      const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === id)
      if (!p) return falha('Parâmetro não encontrado.', 404)
      if (acao === 'padrao') {
        if (p.ativo === false) return falha('Ative o parâmetro antes de torná-lo padrão.', 409)
        marcarPadrao(banco, p)
      } else if (acao === 'ativo') {
        p.ativo = typeof corpo.ativo === 'boolean' ? corpo.ativo : p.ativo === false
      } else {
        // Aplica numa cópia: se algo for recusado, nada do parâmetro muda.
        const copia: Registro = { ...p }
        const problema = aplicarParametro(copia, corpo)
        if (problema) return falha(problema)
        const recusa = recusaDaConta(banco, copia, contaDaConexao(p, banco).contaId)
        if (recusa) return falha(recusa)
        if (copia.banco !== p.banco || copia.ambiente !== p.ambiente) {
          const vivos = colecao(banco, 'contasAReceber').some((c) => {
            const b = c.boleto as { parametroId?: string; real?: boolean; status?: string } | undefined
            return b?.parametroId === p.id && b.real === true && ['pendente', 'processando', 'emitido'].includes(String(b.status))
          })
          if (vivos) {
            return falha('Este parâmetro tem boletos em aberto no banco: não troque o banco nem o ambiente dele. Para usar outro banco, crie outro parâmetro e marque-o como padrão.', 409)
          }
        }
        Object.assign(p, copia)
        // O Pix por QR Code sai por um banco só.
        if (p.pixAtivo === true) for (const outro of colecao(banco, 'parametrosBoleto')) if (outro.id !== p.id) outro.pixAtivo = false
        if (corpo.padrao === true && p.ativo !== false) marcarPadrao(banco, p)
        else if (corpo.padrao === false) p.padrao = false
      }
      sincronizarBancosConectados(banco)
      p.updatedAt = new Date().toISOString()
      const tela = parametroParaTela(p, banco)
      return { corpo: { ...tela, parametro: tela, ok: true } }
    })
  }
  return falha('Método não suportado.', 405)
}

export type BoletoGerado = {
  contaReceberId: string
  codigo: string
  vencimento: string
  valor: number
  nossoNumero: string
  linhaDigitavel: string
  /** pendente = ainda vai ao banco (banco integrado); emitido = pronto. */
  situacao: SituacaoBoleto
  banco: string | null
  simulado: boolean
  erro?: string
}

/**
 * Venda no boleto: gera um boleto por conta do cliente em aberto no pedido, com o
 * parâmetro padrão. Só em Homologação (números de teste). Falha → nada é gravado.
 */
export function emitirBoletosDaVenda(banco: Banco, pedido: Registro): BoletoGerado[] {
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.padrao === true && x.ativo !== false)
  if (!p) {
    throw new ErroRecebimento('Nenhum parâmetro de boleto padrão ativo. Cadastre e marque um padrão em Configurações › Integrações › Bancos.')
  }
  const nome = String(p.nome)
  const codigoBanco = CODIGO_BANCO[String(p.banco ?? '')]
  if (!codigoBanco) throw new ErroRecebimento(`Escolha o banco do parâmetro de boleto ${nome}.`)
  // Banco integrado (ex.: Inter) emite de verdade, em Produção ou no sandbox. Os outros só geram
  // boleto de teste em Homologação (números que não existem em banco nenhum).
  // Modo homologação do sistema: nunca vai ao banco — sai boleto de teste, qualquer que seja o parâmetro.
  const emTeste = modoHomologacao(banco)
  const conector = emTeste ? null : conectorDoBanco(p.banco)
  if (conector) conferirParametroParaEmitir(p)
  else if (!emTeste && p.ambiente !== 'homologacao') {
    throw new ErroRecebimento(
      `O parâmetro de boleto padrão (${nome}) está em Produção, mas o banco dele ainda não tem integração para emitir de verdade. Use um banco integrado (Banco Inter) ou um parâmetro em Homologação.`
    )
  }
  const contas = contasParaBoleto(banco, pedido)
  if (!contas.length) throw new ErroRecebimento(`O pedido nº ${pedido.numero} não tem parcelas em aberto para gerar boleto.`)
  if (contas.length > 1) {
    if (p.permitirParcelamento !== true) throw new ErroRecebimento(`O parâmetro de boleto ${nome} não permite parcelar (${contas.length} parcelas).`)
    const max = Number(p.quantidadeMaximaParcelas) || 0
    if (max && contas.length > max) throw new ErroRecebimento(`O parâmetro de boleto ${nome} aceita até ${max} parcelas; a venda tem ${contas.length}.`)
  }
  const hoje = hojeLocalFinanceiro()
  for (const c of contas) {
    const valor = Number(c.saldoDevedor) || 0
    if (p.valorMinimo != null && valor + 0.005 < Number(p.valorMinimo)) {
      throw new ErroRecebimento(`A parcela ${c.numeroDocumento} (${moeda(valor)}) fica abaixo do valor mínimo do boleto (${moeda(Number(p.valorMinimo))}).`)
    }
    if (p.valorMaximo != null && valor - 0.005 > Number(p.valorMaximo)) {
      throw new ErroRecebimento(`A parcela ${c.numeroDocumento} (${moeda(valor)}) passa do valor máximo do boleto (${moeda(Number(p.valorMaximo))}).`)
    }
  }
  const prazoMax = Number(p.prazoMedioMaximoDias) || 0
  if (prazoMax) {
    const dias = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00`) - Date.parse(`${hoje}T00:00:00`)) / 86400000)
    const medio = contas.reduce((s, c) => s + dias(String(c.vencimento)), 0) / contas.length
    if (medio > prazoMax + 0.001) {
      throw new ErroRecebimento(`O prazo médio dos boletos (${Math.round(medio)} dias) passa do máximo do parâmetro ${nome} (${prazoMax} dias).`)
    }
  }
  if (conector) {
    // Confere todos antes de marcar qualquer um: ou a venda inteira tem boleto, ou nenhum título muda.
    // O envio ao banco acontece logo depois da venda gravada (emitirBoletosPendentes).
    for (const c of contas) pedidoDeBoletoDaConta(banco, p, c, conector, String(c.codigo ?? c.id))
    return contas.map((c) => {
      const b = marcarBoletoPendente(banco, p, c, conector)
      return {
        contaReceberId: String(c.id),
        codigo: String(c.codigo),
        vencimento: String(b.vencimento),
        valor: Number(b.valor),
        nossoNumero: '',
        linhaDigitavel: '',
        situacao: 'pendente' as const,
        banco: String(p.banco),
        simulado: false,
      }
    })
  }
  const contadores = (banco.contadores as Record<string, number> | undefined) ?? {}
  const chave = `boleto:${p.id}`
  const gerados: BoletoGerado[] = []
  for (const c of contas) {
    const sequencia = (Number(contadores[chave]) || 0) + 1
    contadores[chave] = sequencia
    const nossoNumero = String(sequencia).padStart(10, '0')
    const valor = Number(c.saldoDevedor) || 0
    const vencimento = String(c.vencimento)
    const codigo = montarCodigoBoleto({ codigoBanco, vencimento, valor, nossoNumero })
    c.boleto = {
      id: novoId(),
      parametroId: p.id,
      parametroNome: nome,
      banco: p.banco,
      codigoBanco,
      ambiente: 'homologacao',
      nossoNumero,
      linhaDigitavel: codigo.linhaDigitavel,
      codigoBarras: codigo.codigoBarras,
      vencimento,
      valor,
      multaPercentual: p.multaAtrasoPercentual ?? null,
      jurosPercentual: p.jurosAtrasoPercentualDia ?? null,
      status: 'emitido',
      emitidoEm: new Date().toISOString(),
    }
    c.observacao = `${c.observacao ?? ''} Boleto de teste (homologação, ${nome}) nosso número ${nossoNumero}, linha digitável ${codigo.linhaDigitavel}.`.trim()
    c.updatedAt = new Date().toISOString()
    gerados.push({ contaReceberId: String(c.id), codigo: String(c.codigo), vencimento, valor, nossoNumero, linhaDigitavel: codigo.linhaDigitavel, situacao: 'emitido', banco: p.banco ? String(p.banco) : null, simulado: true })
  }
  banco.contadores = contadores
  return gerados
}

// ─── Pagamento em várias formas (até 3) ──────────────────────────────────────

export const MAXIMO_FORMAS_PAGAMENTO = 3
export const FORMAS_VALIDAS = ['dinheiro', 'pix', 'cartao_credito', 'cartao_debito', 'boleto', FORMA_CREDITO_CLIENTE]
const ROTULO_FORMA: Record<string, string> = {
  dinheiro: 'dinheiro',
  pix: 'Pix',
  cartao_credito: 'cartão de crédito',
  cartao_debito: 'cartão de débito',
  boleto: 'boleto',
  [FORMA_CREDITO_CLIENTE]: 'crédito do cliente',
}

export type ParteConferida = {
  forma: string
  valor: number
  valorRecebido: number
  troco: number
  numeroParcelas: number | null
  cartao: ConfigCartao | null
  recebiveis: RecebiveisCartao | null
  /** Crédito do cliente: CPF/CNPJ (só dígitos) de quem tem o crédito. */
  documentoCredito?: string
  /** Cartão da parte passado no TEF (pagamento dividido com uma transação por cartão). */
  tef?: DadosTef | null
}

/**
 * Regras de custo da forma para um orçamento: o que foi negociado e quais créditos do cliente
 * podem entrar (Configurações › Vendas › Parâmetros de vendas).
 */
export function regrasDoOrcamento(banco: Banco, orcamento: Registro): {
  regras: RegrasPagamento
  negociado: PagamentoNegociado | null
  /** Custos cadastrados na condição do orçamento (null: sem condição, nada é travado). */
  custos: CustoDaCondicao | null
  aceitaCredito: FiltroDeCredito
} {
  const regras = normalizarParametrosVendas(banco.parametrosVendas).regrasPagamento
  const custos = custoDaCondicaoDe(banco, orcamento)
  const negociado = pagamentoNegociado(orcamento as Parameters<typeof pagamentoNegociado>[0], custos)
  return {
    regras,
    negociado,
    custos,
    aceitaCredito: (conta) => creditoPodeSerUsado(regras, negociado, conta.origemPagamento as OrigemDoCredito | null | undefined),
  }
}

/**
 * Confere as partes antes de gravar: 2 a 3 formas, soma igual ao total, formas aceitas
 * pela condição, dinheiro com turno aberto e cartões com taxa para as parcelas.
 */
export function conferirPartes(
  banco: Banco,
  corpoPartes: Record<string, unknown>[],
  contexto: {
    total: number
    formasAceitas: string[]
    parcelasMaximas: number
    usuarioId: string
    hoje: string
    /** CPF/CNPJ (só dígitos) do cliente: para usar o crédito dele. */
    documentoCliente?: string
    /** Regras de custo da forma (regrasDoOrcamento); sem elas, nada é travado. */
    regras?: RegrasPagamento
    negociado?: PagamentoNegociado | null
    custos?: CustoDaCondicao | null
    aceitaCredito?: FiltroDeCredito
  }
): { erro: string } | { partes: ParteConferida[]; turno: Registro | undefined } {
  if (corpoPartes.length > MAXIMO_FORMAS_PAGAMENTO) return { erro: `Receba em no máximo ${MAXIMO_FORMAS_PAGAMENTO} formas de pagamento.` }
  const partes: ParteConferida[] = []
  for (const [i, p] of corpoPartes.entries()) {
    const n = i + 1
    const forma = String(p.forma ?? '')
    if (!FORMAS_VALIDAS.includes(forma)) return { erro: `Escolha a forma de pagamento da parte ${n}.` }
    const valor = arred(num(p.valor))
    if (!Number.isFinite(valor) || valor <= 0) return { erro: `Informe o valor da parte ${n} (${ROTULO_FORMA[forma]}).` }
    const numeroParcelas = forma === 'cartao_credito' ? Math.max(1, Math.floor(num(p.numeroParcelas) || 1)) : null
    // Crédito do cliente vale em qualquer condição: é dinheiro que já é dele. Outra forma que a da
    // condição: só se custar para a empresa igual ou menos que o negociado.
    const recusa =
      forma === FORMA_CREDITO_CLIENTE
        ? ''
        : contexto.regras
          ? recusaFormaNoCaixa(contexto.regras, contexto.formasAceitas, contexto.negociado ?? null, contexto.custos, forma, numeroParcelas)
          : recusaFormaNaoAceita(contexto.formasAceitas, forma)
    if (recusa) return { erro: `Parte ${n}: ${recusa}` }
    if (numeroParcelas && contexto.formasAceitas.length && contexto.parcelasMaximas && numeroParcelas > contexto.parcelasMaximas) {
      return { erro: `A condição deste orçamento aceita o crédito em até ${contexto.parcelasMaximas}x.` }
    }
    const maisCara = contexto.regras ? recusaFormaMaisCara(contexto.regras, contexto.negociado ?? null, contexto.custos, forma, numeroParcelas) : ''
    if (maisCara) return { erro: `Parte ${n}: ${maisCara}` }
    let cartao: ConfigCartao | null = null
    let recebiveis: RecebiveisCartao | null = null
    if (forma === 'cartao_credito' || forma === 'cartao_debito') {
      cartao = cartaoDoRecebimento(banco, forma, p.cartaoId, numeroParcelas ?? 1)
      const calculo = calcularRecebiveisCartao(cartao, valor, numeroParcelas ?? 1, contexto.hoje)
      if ('erro' in calculo) return { erro: `Parte ${n}: ${calculo.erro}` }
      recebiveis = calculo
    }
    let valorRecebido = valor
    if (forma === 'dinheiro') {
      valorRecebido = p.valorRecebido === undefined || p.valorRecebido === '' ? valor : arred(num(p.valorRecebido))
      if (!Number.isFinite(valorRecebido) || valorRecebido + 0.0001 < valor) {
        return { erro: `Parte ${n}: o dinheiro recebido é menor que o valor da parte.` }
      }
    }
    const documentoCredito = forma === FORMA_CREDITO_CLIENTE ? contexto.documentoCliente ?? '' : undefined
    partes.push({ forma, valor, valorRecebido, troco: arred(valorRecebido - valor), numeroParcelas, cartao, recebiveis, documentoCredito })
  }
  if (partes.filter((p) => p.forma === 'dinheiro').length > 1) return { erro: 'Use o dinheiro em uma parte só.' }
  if (partes.filter((p) => p.forma === FORMA_CREDITO_CLIENTE).length > 1) return { erro: 'Use o crédito do cliente em uma parte só.' }
  const parteCredito = partes.find((p) => p.forma === FORMA_CREDITO_CLIENTE)
  if (parteCredito) {
    if (!contexto.documentoCliente) return { erro: 'Crédito do cliente só para cliente do cadastro (com CPF/CNPJ).' }
    const saldo = saldoDeCredito(banco, contexto.documentoCliente, contexto.aceitaCredito)
    if (parteCredito.valor > saldo + 0.005) {
      const travado = arred(saldoDeCredito(banco, contexto.documentoCliente) - saldo)
      const motivo =
        travado > 0
          ? ` Outros ${moeda(travado)} de crédito vieram de venda paga em forma mais cara que a negociada neste orçamento${contexto.negociado ? ` (${contexto.negociado.rotulo})` : ''} e não podem ser usados aqui.`
          : ''
      return { erro: `O cliente tem ${moeda(saldo)} de crédito para usar; a parte em crédito (${moeda(parteCredito.valor)}) passa disso.${motivo}` }
    }
  }
  if (partes.filter((p) => p.forma === 'boleto').length > 1) return { erro: 'Use o boleto em uma parte só.' }
  if (partes.filter((p) => p.forma === 'pix').length > 1) return { erro: 'Use o Pix em uma parte só.' }
  const soma = arred(partes.reduce((s, p) => s + p.valor, 0))
  const total = arred(contexto.total)
  if (Math.abs(soma - total) > 0.005) {
    return {
      erro:
        soma < total
          ? `As formas somam ${moeda(soma)}; faltam ${moeda(arred(total - soma))} para o total de ${moeda(total)}.`
          : `As formas somam ${moeda(soma)}; passam ${moeda(arred(soma - total))} do total de ${moeda(total)}.`,
    }
  }
  const turno = partes.some((p) => p.forma === 'dinheiro') ? turnoAbertoDe(banco, contexto.usuarioId) : undefined
  if (partes.some((p) => p.forma === 'dinheiro') && !turno) {
    return { erro: 'Abra o turno do caixa (botão Abrir turno, no alto da tela) antes de receber em dinheiro.' }
  }
  return { partes, turno }
}

/**
 * Lança cada parte no financeiro: cartão → contas da adquirente; dinheiro/Pix → conta
 * paga (dinheiro no turno); boleto → parcelas em aberto com boleto. As contas do cliente
 * que o pedido já tinha (pedido fechado antes) são canceladas primeiro.
 */
export function lancarPartes(
  banco: Banco,
  pedido: Registro,
  partes: ParteConferida[],
  turno: Registro | undefined,
  aceitaCredito?: FiltroDeCredito
): BoletoGerado[] {
  const descricao = partes.map((p) => `${ROTULO_FORMA[p.forma]} ${moeda(p.valor)}`).join(' + ')
  cancelarContasAbertasDoCliente(banco, pedido, `Pago no caixa em ${partes.length} formas (${descricao}): substituída pelas contas de cada forma.`)
  partes.forEach((p, i) => {
    const rotuloParte = `Parte ${i + 1}/${partes.length} do pagamento (${descricao}).`
    if (p.cartao && p.recebiveis) {
      gerarRecebiveisCartao(banco, pedido, p.cartao, p.recebiveis, p.forma, { cancelarContasDoCliente: false })
      return
    }
    const criadas = criarContasDoCliente(banco, pedido, { pago: p.forma !== 'boleto', forma: p.forma, valor: p.valor, rotuloParte })
    // Crédito do cliente: baixa o valor das contas a pagar de crédito (total ou parcial).
    if (p.forma === FORMA_CREDITO_CLIENTE) {
      const falha = usarCredito(banco, p.documentoCredito ?? '', p.valor, `pedido de venda nº ${pedido.numero}`, aceitaCredito)
      if (falha) throw new ErroRecebimento(falha)
    }
    if (p.forma === 'dinheiro' && turno) lancarDinheiroNoTurno(banco, turno, pedido, p.valor, criadas.map((c) => String(c.id)))
    if (p.forma === 'pix') lancarPixNaConta(banco, pedido, p.valor, criadas.map((c) => String(c.id)))
  })
  return partes.some((p) => p.forma === 'boleto') ? emitirBoletosDaVenda(banco, pedido) : []
}

/** Como a parte fica registrada no pagamento do pedido. */
export function partesParaRegistro(partes: ParteConferida[]) {
  return partes.map((p) => ({
    forma: p.forma,
    valor: p.valor,
    valorRecebido: p.valorRecebido,
    troco: p.troco,
    numeroParcelas: p.numeroParcelas,
    cartaoId: p.cartao?.id ?? null,
    cartaoNome: p.cartao ? rotuloCartao(p.cartao) : null,
    tef: p.tef ?? null,
  }))
}
