/**
 * Baixas de contas a pagar e a receber na API local.
 *
 *   GET  /contas-a-{pagar|receber}/para-baixar        → títulos em aberto/parcial
 *   POST /contas-a-{pagar|receber}/baixas              → { contaId, pagoEm, itens:[{ parcelaId, valorPrincipal, valorJuros, valorMulta, valorDesconto }] }
 *   GET  /contas-a-{pagar|receber}/historico-baixas    → todas as baixas
 *   POST /contas-a-{pagar|receber}/baixas/:id/cancelar → desfaz a baixa
 *
 * Cada título tem uma parcela (parcelaId = id do título). O principal reduz o saldo;
 * juros e multa entram no valor pago sem reduzir o saldo. Cada baixa vira um movimento
 * financeiro na conta (banco/caixa) escolhida.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { limiteValorDaPessoa } from '@/lib/servidor/regras-cargo'
import { mensagemLimite, passaDoLimiteValor } from '@/lib/regras-cargo'
import { formaDoTitulo } from '@/lib/contas-a-receber'
import { creditoPorBoletoAMais } from '@/lib/servidor/financeiro-vendas'
import { completarTituloNovo, filtrarBaixas } from '@/lib/servidor/titulos'
import { MAXIMO_DE_REPETICOES, contasDaRepeticao } from '@/lib/contas-a-pagar'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const arred = (v: number) => Math.round(v * 100) / 100
const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0

type Baixa = {
  id: string
  pagoEm: string
  valorPrincipal: number
  valorJuros: number
  valorMulta: number
  valorDesconto: number
  valorTotalPago: number
  /** Boleto pago acima do devido (título abatido depois da emissão): virou crédito do cliente. */
  valorCredito?: number
  creditoId?: string
  canceladaEm: string | null
  observacao: string | null
  createdAt: string
  usuario: { id: string; name: string } | null
  conta: { id: string; nome: string } | null
  parcelaId: string
  numeroParcela: number
}

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * Há dois formatos de baixa gravados: o desta tela (principal, juros, multa, conta) e o curto do
 * caixa e do crédito do cliente ({ id, data, valor, forma }). Quem lê baixas usa estas funções
 * para enxergar os dois do mesmo jeito.
 */
export const ehBaixaDoCaixa = (b: Record<string, unknown>) => typeof b.valorPrincipal !== 'number'
export const dataDaBaixa = (b: Record<string, unknown>) => String(b.pagoEm ?? b.data ?? '').slice(0, 10)
export const valorDaBaixa = (b: Record<string, unknown>) => num(b.valorTotalPago ?? b.valor)
export const baixaCancelada = (b: Record<string, unknown>) => !!b.canceladaEm || b.cancelada === true

function baixaCompleta(b: Record<string, unknown>, tituloId: string): Baixa & { forma: string | null; doCaixa: boolean } {
  const doCaixa = ehBaixaDoCaixa(b)
  return {
    ...(b as unknown as Baixa),
    pagoEm: dataDaBaixa(b),
    valorPrincipal: doCaixa ? num(b.valor) : num(b.valorPrincipal),
    valorJuros: num(b.valorJuros),
    valorMulta: num(b.valorMulta),
    valorDesconto: num(b.valorDesconto),
    valorTotalPago: valorDaBaixa(b),
    canceladaEm: (b.canceladaEm as string | null | undefined) ?? null,
    observacao: (b.observacao as string | null | undefined) ?? null,
    createdAt: String(b.createdAt ?? dataDaBaixa(b)),
    usuario: (b.usuario as Baixa['usuario'] | undefined) ?? null,
    conta: (b.conta as Baixa['conta'] | undefined) ?? null,
    parcelaId: String(b.parcelaId ?? tituloId),
    numeroParcela: Number(b.numeroParcela) || 1,
    forma: b.forma ? String(b.forma) : null,
    doCaixa,
  }
}

function statusPeloSaldo(t: Registro): string {
  const saldo = num(t.saldoDevedor)
  const pago = num(t.valorPagoPrincipal)
  if (saldo <= 0.004) return 'pago'
  return pago > 0 ? 'parcial' : 'aberto'
}

/**
 * Baixa automática de um título a receber pago por boleto (o banco avisou ou a consulta mostrou).
 * O que vier acima do valor do boleto entra como juros; o dinheiro vai para a conta do parâmetro de
 * boleto. Título abatido depois da emissão (devolução, baixa parcial): a diferença entre o valor do
 * boleto e o saldo é do cliente e vira crédito.
 */
export function baixarTituloPorBoleto(
  banco: Banco,
  t: Registro,
  dados: { valorRecebido: number | null; valorDoBoleto?: number | null; data: string; contaEmpresa: Registro; observacao: string }
): string | null {
  if (t.status !== 'aberto' && t.status !== 'parcial') return null
  const saldo = arred(num(t.saldoDevedor))
  const recebido = dados.valorRecebido != null && dados.valorRecebido > 0 ? arred(dados.valorRecebido) : saldo
  const principal = Math.min(saldo, recebido)
  if (principal <= 0) return null
  const excedente = arred(Math.max(0, recebido - principal))
  const credito = arred(Math.min(excedente, Math.max(0, num(dados.valorDoBoleto) - saldo)))
  const juros = arred(excedente - credito)
  const id = novoId()
  const contaDeCredito = credito > 0 ? creditoPorBoletoAMais(banco, t, credito, id) : null
  const baixa: Baixa = {
    id,
    pagoEm: dados.data,
    valorPrincipal: principal,
    valorJuros: juros,
    valorMulta: 0,
    valorDesconto: 0,
    valorTotalPago: arred(principal + juros + credito),
    ...(contaDeCredito ? { valorCredito: credito, creditoId: String(contaDeCredito.id) } : {}),
    canceladaEm: null,
    observacao: dados.observacao,
    createdAt: new Date().toISOString(),
    usuario: { id: 'sistema', name: 'Baixa automática do boleto' },
    conta: { id: String(dados.contaEmpresa.id), nome: String(dados.contaEmpresa.nome ?? dados.contaEmpresa.descricao ?? '') },
    parcelaId: String(t.id),
    numeroParcela: 1,
  }
  t.baixas = [...((t.baixas as Baixa[] | undefined) ?? []), baixa]
  t.valorPagoPrincipal = arred(num(t.valorPagoPrincipal) + principal)
  t.saldoDevedor = arred(saldo - principal)
  t.totalJurosBaixas = arred(num(t.totalJurosBaixas) + juros)
  t.status = statusPeloSaldo(t)
  t.updatedAt = new Date().toISOString()
  registrarMovimento(banco, {
    tipo: 'entrada',
    contaId: String(dados.contaEmpresa.id),
    valor: baixa.valorTotalPago,
    data: dados.data,
    descricao: `Boleto ${t.codigo}${t.numeroDocumento ? ` (${t.numeroDocumento})` : ''} — ${(t.pessoa as { nome?: string } | null)?.nome ?? ''}`,
    origem: 'contas-a-receber',
    origemId: baixa.id,
  })
  return baixa.id
}

function somarDiasIso(iso: string, dias: number): string {
  const [a, m, d] = iso.split('-').map(Number)
  const data = new Date(a, m - 1, d + dias)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`
}

/**
 * Resumo da carteira (cartões do topo da tela): o que falta receber, o que já venceu, o que
 * vence nos próximos 30 dias (hoje incluído) e o que entrou no mês de `hoje`. Vale o saldo
 * (líquido da retenção do cartão); baixa cancelada não conta como recebida.
 */
export function resumoDosTitulos(titulos: Registro[], hoje: string) {
  const ate30 = somarDiasIso(hoje, 30)
  const mes = hoje.slice(0, 7)
  const r = {
    aReceber: { valor: 0, quantidade: 0 },
    vencido: { valor: 0, quantidade: 0 },
    venceEm30Dias: { valor: 0, quantidade: 0 },
    recebidoNoMes: { valor: 0, quantidade: 0 },
  }
  const somar = (alvo: { valor: number; quantidade: number }, valor: number) => {
    alvo.valor = arred(alvo.valor + valor)
    alvo.quantidade++
  }
  for (const t of titulos) {
    if (t.status === 'aberto' || t.status === 'parcial') {
      const saldo = num(t.saldoDevedor)
      const vencimento = String(t.vencimento ?? '').slice(0, 10)
      somar(r.aReceber, saldo)
      if (vencimento && vencimento < hoje) somar(r.vencido, saldo)
      else if (vencimento && vencimento <= ate30) somar(r.venceEm30Dias, saldo)
    }
    if (t.status === 'cancelado') continue
    for (const b of (t.baixas as Record<string, unknown>[] | undefined) ?? []) {
      if (!baixaCancelada(b) && dataDaBaixa(b).slice(0, 7) === mes) somar(r.recebidoNoMes, valorDaBaixa(b))
    }
  }
  return r
}

export async function tratarBaixas(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  params: URLSearchParams = new URLSearchParams()
): Promise<Resposta | null> {
  const [recurso, acao, id, sub] = segmentos
  if (recurso !== 'contas-a-pagar' && recurso !== 'contas-a-receber') return null
  const nomeColecao = recurso === 'contas-a-pagar' ? 'contasAPagar' : 'contasAReceber'
  const chaveId = recurso === 'contas-a-pagar' ? 'contaPagarId' : 'contaReceberId'

  // Conta parcelada ou que se repete todo mês: grava todas de uma vez (ou nenhuma).
  if (metodo === 'POST' && acao === 'lote' && !id) {
    const aPagar = recurso === 'contas-a-pagar'
    const repeticao = corpo.repeticao === 'mensal' ? 'mensal' : corpo.repeticao === 'parcelar' ? 'parcelar' : ''
    if (!repeticao) return falha('Escolha se a conta é parcelada ou se repete todo mês.')
    const quantidade = Math.floor(num(corpo.quantidade))
    if (quantidade < 2 || quantidade > MAXIMO_DE_REPETICOES) return falha(`A quantidade precisa ficar entre 2 e ${MAXIMO_DE_REPETICOES}.`)
    const valor = arred(num(corpo.valorTotal))
    if (valor <= 0) return falha('Informe o valor da conta.')
    const primeiro = String(corpo.vencimento ?? '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(primeiro) || Number.isNaN(Date.parse(primeiro))) return falha('Informe o primeiro vencimento.')
    const tipo = aPagar ? (corpo.tipo === 'tributos' ? 'tributos' : 'duplicata') : corpo.tipo === 'credito' ? 'credito' : 'duplicata'
    if (!corpo.pessoaId && tipo !== 'tributos') return falha(aPagar ? 'Escolha o fornecedor.' : 'Escolha o cliente.')
    // No contas a receber o plano só é cobrado pela tela, quando a empresa tem planos de receita.
    if (aPagar && !corpo.planoFinanceiroId) return falha('Escolha o plano financeiro.')
    const partes = contasDaRepeticao(valor, primeiro, repeticao, quantidade)
    if (partes.some((p) => p.valor <= 0)) return falha('O valor é pequeno demais para tantas parcelas.')
    const texto = (v: unknown) => (v == null || String(v).trim() === '' ? null : String(v).trim())
    return alterarBanco((banco): Resposta => {
      const lista = colecao(banco, nomeColecao)
      const agora = new Date().toISOString()
      const lancamentoEmLoteId = novoId()
      const criadas: Registro[] = []
      for (const parte of partes) {
        const novo: Registro = {
          id: novoId(),
          createdAt: agora,
          updatedAt: agora,
          ativo: true,
          tipo,
          tipoTributo: tipo === 'tributos' ? texto(corpo.tipoTributo) : null,
          codigoReceita: tipo === 'tributos' ? texto(corpo.codigoReceita) : null,
          numeroReferencia: tipo === 'tributos' ? texto(corpo.numeroReferencia) : null,
          pessoaId: texto(corpo.pessoaId),
          planoFinanceiroId: texto(corpo.planoFinanceiroId),
          numeroDocumento: [texto(corpo.numeroDocumento), parte.rotulo].filter(Boolean).join(' · ') || null,
          dataEmissao: texto(corpo.dataEmissao),
          vencimento: parte.vencimento,
          valorTotal: parte.valor,
          valorDesconto: 0,
          valorJuros: 0,
          valorMulta: 0,
          ...(aPagar ? { valorImpostoRetido: 0, meioPagamento: texto(corpo.meioPagamento), linhaDigitavel: null } : { valorComissao: 0 }),
          observacao: texto(corpo.observacao),
          lancamentoEmLoteId,
        }
        completarTituloNovo(banco, nomeColecao, novo)
        lista.push(novo)
        criadas.push(novo)
      }
      return { corpo: { contas: criadas }, status: 201 }
    })
  }

  // Cobrança: anota no título que o cliente foi procurado (quando, por onde e por quem).
  if (metodo === 'POST' && recurso === 'contas-a-receber' && acao === 'contatos' && !id) {
    const ids = Array.isArray(corpo.tituloIds) ? corpo.tituloIds.map(String) : []
    if (!ids.length) return falha('Escolha os títulos cobrados.')
    const meio = corpo.meio === 'whatsapp' ? 'whatsapp' : corpo.meio === 'telefone' ? 'telefone' : 'outro'
    const observacao = String(corpo.observacao ?? '').trim().slice(0, 500) || null
    return alterarBanco((banco): Resposta => {
      const titulos = colecao(banco, 'contasAReceber')
      const alvos = ids.map((tituloId) => titulos.find((t) => t.id === tituloId))
      if (alvos.some((t) => !t)) return falha('Título não encontrado.', 404)
      const fechado = alvos.find((t) => t!.status !== 'aberto' && t!.status !== 'parcial')
      if (fechado) return falha(`O título ${fechado.codigo} não está em aberto.`, 409)
      const agora = new Date().toISOString()
      for (const t of alvos) {
        const contato = { id: novoId(), data: hojeLocal(), meio, observacao, createdAt: agora, usuario: { id: String(usuario.id), name: String(usuario.nome ?? '') } }
        t!.contatosCobranca = [...((t!.contatosCobranca as unknown[] | undefined) ?? []), contato]
        t!.updatedAt = agora
      }
      return { corpo: { ok: true, titulos: alvos.length }, status: 201 }
    })
  }

  if (metodo === 'GET' && acao === 'para-baixar') {
    const banco = await lerBanco()
    const contas = colecao(banco, nomeColecao)
      .filter((t) => t.status === 'aberto' || t.status === 'parcial')
      .sort((a, b) => String(a.vencimento).localeCompare(String(b.vencimento)))
      .map((t) => ({ ...t, parcelaId: t.id, formaRecebimento: formaDoTitulo(t) }))
    return { corpo: { contas } }
  }

  if (metodo === 'GET' && acao === 'resumo' && !id) {
    const banco = await lerBanco()
    const pedido = (params.get('hoje') ?? '').slice(0, 10)
    const hoje = /^\d{4}-\d{2}-\d{2}$/.test(pedido) ? pedido : hojeLocal()
    return { corpo: { resumo: resumoDosTitulos(colecao(banco, nomeColecao), hoje), hoje } }
  }

  if (metodo === 'GET' && acao === 'historico-baixas') {
    const banco = await lerBanco()
    const todas = colecao(banco, nomeColecao)
      .flatMap((t) =>
        ((t.baixas as Record<string, unknown>[] | undefined) ?? []).map((b) => ({
          ...baixaCompleta(b, String(t.id)),
          [chaveId]: t.id,
          codigo: t.codigo,
          codigoExibicao: t.codigoExibicao ?? t.codigo,
          numeroDocumento: t.numeroDocumento ?? null,
          pessoa: t.pessoa ?? null,
          origem: t.origem ?? 'manual',
          statusConta: t.status,
          valorTotalTitulo: num(t.valorTotal),
          valorPagoPrincipalTitulo: num(t.valorPagoPrincipal),
          saldoDevedorTitulo: num(t.saldoDevedor),
          totalJurosBaixas: num(t.totalJurosBaixas),
          totalMultaBaixas: num(t.totalMultaBaixas),
          formaRecebimento: formaDoTitulo(t),
          cartao: t.cartao ?? null,
        }))
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    // Período do pagamento e busca vêm da tela (aba Recebimentos/Pagamentos).
    const baixas = filtrarBaixas(todas, params)
    return { corpo: { baixas } }
  }

  if (metodo === 'POST' && acao === 'baixas' && !id) {
    const itens = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
    if (!itens.length) return falha('Selecione ao menos um título.')
    const contaId = String(corpo.contaId ?? '')
    const pagoEm = String(corpo.pagoEm || hojeLocal()).slice(0, 10)
    return alterarBanco((banco): Resposta => {
      const contaEmpresa = colecao(banco, 'contas').find((c) => c.id === contaId)
      if (!contaEmpresa) return falha('Escolha a conta (banco/caixa) da baixa.')
      const titulos = colecao(banco, nomeColecao)
      // Confere tudo antes de gravar: ou baixa todos, ou nenhum.
      for (const item of itens) {
        const t = titulos.find((x) => x.id === item.parcelaId)
        if (!t) return falha('Título não encontrado.', 404)
        if (t.status !== 'aberto' && t.status !== 'parcial') return falha(`O título ${t.codigo} não está em aberto.`, 409)
        const principal = num(item.valorPrincipal)
        if (principal <= 0) return falha(`Informe o principal do título ${t.codigo}.`)
        if (principal > num(t.saldoDevedor) + 0.009) return falha(`O principal do título ${t.codigo} passa do saldo (${num(t.saldoDevedor).toFixed(2)}).`)
        if (num(item.valorJuros) < 0 || num(item.valorMulta) < 0) return falha('Juros e multa não podem ser negativos.')
        // Desconto: o principal quita o título, mas entra (ou sai) menos dinheiro na conta.
        const desconto = num(item.valorDesconto)
        if (desconto < 0) return falha('O desconto não pode ser negativo.')
        if (desconto > principal + num(item.valorJuros) + num(item.valorMulta) + 0.004) {
          return falha(`O desconto do título ${t.codigo} passa do valor da baixa.`)
        }
        // Limite do cargo: vale pelo valor total da conta (não dá para driblar com baixas parciais).
        if (recurso === 'contas-a-pagar') {
          const limite = limiteValorDaPessoa(banco, usuario, 'pagamento')
          const valorConta = num(t.valorTotal) || principal
          if (limite != null && passaDoLimiteValor(valorConta, limite)) return falha(`Conta ${t.codigo}: ${mensagemLimite('pagamento', valorConta, limite)}`, 403)
        }
      }
      const feitas: Baixa[] = []
      for (const item of itens) {
        const t = titulos.find((x) => x.id === item.parcelaId)!
        const principal = arred(num(item.valorPrincipal))
        const juros = arred(num(item.valorJuros))
        const multa = arred(num(item.valorMulta))
        const desconto = arred(num(item.valorDesconto))
        const baixa: Baixa = {
          id: novoId(),
          pagoEm,
          valorPrincipal: principal,
          valorJuros: juros,
          valorMulta: multa,
          valorDesconto: desconto,
          valorTotalPago: arred(principal + juros + multa - desconto),
          canceladaEm: null,
          observacao: corpo.observacao ? String(corpo.observacao) : null,
          createdAt: new Date().toISOString(),
          usuario: { id: String(usuario.id), name: String(usuario.nome ?? '') },
          conta: { id: String(contaEmpresa.id), nome: String(contaEmpresa.nome ?? contaEmpresa.descricao ?? '') },
          parcelaId: t.id,
          numeroParcela: 1,
        }
        t.baixas = [...((t.baixas as Baixa[] | undefined) ?? []), baixa]
        t.valorPagoPrincipal = arred(num(t.valorPagoPrincipal) + principal)
        t.saldoDevedor = arred(num(t.saldoDevedor) - principal)
        t.totalJurosBaixas = arred(num(t.totalJurosBaixas) + juros)
        t.totalMultaBaixas = arred(num(t.totalMultaBaixas) + multa)
        if (desconto > 0 || t.totalDescontoBaixas != null) t.totalDescontoBaixas = arred(num(t.totalDescontoBaixas) + desconto)
        t.status = statusPeloSaldo(t)
        t.updatedAt = new Date().toISOString()
        registrarMovimento(banco, {
          tipo: recurso === 'contas-a-receber' ? 'entrada' : 'saida',
          contaId: String(contaEmpresa.id),
          valor: baixa.valorTotalPago,
          data: pagoEm,
          descricao: `Baixa ${t.codigo}${t.numeroDocumento ? ` (${t.numeroDocumento})` : ''} — ${(t.pessoa as { nome?: string } | null)?.nome ?? ''}`,
          origem: recurso,
          origemId: baixa.id,
        })
        feitas.push(baixa)
      }
      return { corpo: { ok: true, baixas: feitas }, status: 201 }
    })
  }

  if (metodo === 'POST' && acao === 'baixas' && id && sub === 'cancelar') {
    return alterarBanco((banco): Resposta => {
      for (const t of colecao(banco, nomeColecao)) {
        const baixa = ((t.baixas as Baixa[] | undefined) ?? []).find((b) => b.id === id)
        if (!baixa) continue
        if (baixa.canceladaEm) return falha('Esta baixa já foi cancelada.', 409)
        const limiteEstorno = limiteValorDaPessoa(banco, usuario, 'estorno')
        if (limiteEstorno != null && passaDoLimiteValor(num(baixa.valorTotalPago), limiteEstorno)) {
          return falha(`Título ${t.codigo}: ${mensagemLimite('estorno', num(baixa.valorTotalPago), limiteEstorno)}`, 403)
        }
        // Baixa do caixa ou do crédito do cliente: o dinheiro entrou com a venda, não por esta tela.
        if (ehBaixaDoCaixa(baixa as unknown as Record<string, unknown>)) {
          return falha(
            `A baixa do título ${t.codigo} veio do caixa (venda ou crédito do cliente) e não pode ser estornada aqui. Para desfazer a venda, registre a devolução (Vendas › Devolução de vendas).`,
            409
          )
        }
        // Baixa já conciliada com o extrato: o estorno deixaria a linha do banco ligada a um
        // pagamento que não vale mais. Primeiro desvincula, depois estorna.
        if (colecao(banco, 'movimentacoesFinanceiras').some((m) => m.origemId === baixa.id && !!m.conciliacaoId)) {
          return falha(
            `A baixa do título ${t.codigo} já foi conciliada com o extrato do banco. Desvincule a conciliação (Financeiro › Conciliação bancária) antes de estornar.`,
            409
          )
        }
        // O que foi pago a mais virou crédito do cliente: o estorno tira o crédito, se ainda não foi usado.
        const credito = baixa.creditoId ? colecao(banco, 'contasAPagar').find((c) => c.id === baixa.creditoId) : undefined
        if (credito && credito.status !== 'cancelado') {
          if (credito.status !== 'aberto' || num(credito.saldoDevedor) + 0.004 < num(baixa.valorCredito)) {
            return falha(`O cliente já usou o crédito ${credito.codigo}, gerado por esta baixa. Não dá para estornar.`, 409)
          }
          credito.status = 'cancelado'
          credito.saldoDevedor = 0
          credito.observacao = `${credito.observacao ?? ''} Cancelado: a baixa do título ${t.codigo} foi estornada.`.trim()
          credito.updatedAt = new Date().toISOString()
        }
        baixa.canceladaEm = new Date().toISOString()
        t.valorPagoPrincipal = arred(num(t.valorPagoPrincipal) - baixa.valorPrincipal)
        t.saldoDevedor = arred(num(t.saldoDevedor) + baixa.valorPrincipal)
        t.totalJurosBaixas = arred(num(t.totalJurosBaixas) - baixa.valorJuros)
        t.totalMultaBaixas = arred(num(t.totalMultaBaixas) - baixa.valorMulta)
        if (t.totalDescontoBaixas != null) t.totalDescontoBaixas = arred(Math.max(0, num(t.totalDescontoBaixas) - num(baixa.valorDesconto)))
        t.status = statusPeloSaldo(t)
        t.updatedAt = new Date().toISOString()
        registrarMovimento(banco, {
          tipo: recurso === 'contas-a-receber' ? 'saida' : 'entrada',
          contaId: baixa.conta?.id ?? '',
          valor: baixa.valorTotalPago,
          data: hojeLocal(),
          descricao: `Estorno da baixa ${t.codigo}`,
          origem: recurso,
          origemId: baixa.id,
        })
        return { corpo: { ok: true, baixa } }
      }
      return falha('Baixa não encontrada.', 404)
    })
  }

  return null
}

/** Movimentações financeiras e fluxo de caixa (a partir das baixas). */
export async function tratarConsultasFinanceiras(metodo: string, caminho: string, params: URLSearchParams): Promise<Resposta | null> {
  if (metodo !== 'GET' || (caminho !== 'movimentacoes-financeiras' && caminho !== 'fluxo-de-caixa')) return null
  const banco = await lerBanco()
  const contaId = params.get('contaEmpresaId') || ''
  const de = params.get('dataDe') || '0000-01-01'
  const ate = params.get('dataAte') || '9999-12-31'
  const contas = colecao(banco, 'contas')
  const movimentos = colecao(banco, 'movimentacoesFinanceiras')
    .filter((m) => (!contaId || m.contaId === contaId) && String(m.data) >= de && String(m.data) <= ate)
    .sort((a, b) => String(a.data).localeCompare(String(b.data)) || String(a.createdAt).localeCompare(String(b.createdAt)))

  if (caminho === 'movimentacoes-financeiras') {
    const q = (params.get('q') ?? '').toLowerCase()
    const conciliada = params.get('conciliada')
    const lista = movimentos
      .filter((m) => !conciliada || (m.conciliada === true) === (conciliada === 'sim'))
      .map((m) => ({
        id: m.id,
        data: m.data,
        contaNome: String(contas.find((c) => c.id === m.contaId)?.nome ?? ''),
        origem: movimentoDeRecebimento(m) ? 'receber' : 'pagar',
        documento: null,
        descricao: String(m.descricao ?? ''),
        pessoa: null,
        valor: m.tipo === 'entrada' ? num(m.valor) : -num(m.valor),
        conciliada: m.conciliada === true,
      }))
      .filter((m) => !q || `${m.descricao} ${m.contaNome}`.toLowerCase().includes(q))
      .reverse()
    return { corpo: { movimentacoes: lista } }
  }

  const porDia = new Map<string, { entradas: number; saidas: number }>()
  for (const m of movimentos) {
    const d = porDia.get(String(m.data)) ?? { entradas: 0, saidas: 0 }
    if (m.tipo === 'entrada') d.entradas += num(m.valor)
    else d.saidas += num(m.valor)
    porDia.set(String(m.data), d)
  }
  let acumulado = 0
  const dias = [...porDia.entries()].map(([data, d]) => {
    const saldo = arred(d.entradas - d.saidas)
    acumulado = arred(acumulado + saldo)
    return { data, entradas: arred(d.entradas), saidas: arred(d.saidas), saldo, saldoAcumulado: acumulado }
  })
  return { corpo: { dias } }
}

/** Origem da movimentação do Pix recebido no caixa (entra direto na conta do banco). */
export const ORIGEM_PIX_CAIXA = 'pix-caixa'

/** Movimentação que veio de recebimento (e não de pagamento). */
export function movimentoDeRecebimento(m: Registro): boolean {
  return m.origem === 'contas-a-receber' || m.origem === 'turno-caixa' || m.origem === ORIGEM_PIX_CAIXA
}

export function registrarMovimento(
  banco: Banco,
  m: { tipo: 'entrada' | 'saida'; contaId: string; valor: number; data: string; descricao: string; origem: string; origemId: string }
) {
  colecao(banco, 'movimentacoesFinanceiras').push({ id: novoId(), ...m, createdAt: new Date().toISOString() })
}
