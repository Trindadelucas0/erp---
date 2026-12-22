/**
 * Nota de devolução ao fornecedor cancelada em Notas Fiscais: a cobrança que nasceu com ela (conta a
 * receber do fornecedor) e o recebimento da compra andam juntos com o cancelamento.
 *
 *  - Ainda esperando a foto da nota assinada: a conta é cancelada e a diferença volta a ser decidida.
 *  - Mercadoria já entrou: a conta é cancelada e a diferença vira pendência com o fornecedor.
 */
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Devolucao = { notaId?: string; notaNumero?: number; contaId?: string; contaCodigo?: string }

const recebimentoDaNota = (banco: Banco, notaId: string): Registro | undefined =>
  colecao(banco, 'recebimentosCompra').find((r) => (r.devolucao as Devolucao | null | undefined)?.notaId === notaId)

function contaDaDevolucao(banco: Banco, r: Registro): Registro | undefined {
  const { contaId } = r.devolucao as Devolucao
  return colecao(banco, 'contasAReceber').find((c) => c.id === contaId)
}

const jaRecebeu = (conta: Registro | undefined) => (Number(conta?.valorPagoPrincipal) || 0) > 0

/** Por que a nota não pode ser cancelada agora ('' = pode). Conferir antes de cancelar na SEFAZ. */
export function impedimentoDeCancelarDevolucao(banco: Banco, notaId: string): string {
  const r = recebimentoDaNota(banco, notaId)
  const conta = r && contaDaDevolucao(banco, r)
  return jaRecebeu(conta)
    ? `O fornecedor já pagou a conta a receber ${conta!.codigo} desta devolução. Estorne o recebimento em Contas a receber antes de cancelar a nota.`
    : ''
}

/** A nota acabou de ser cancelada: cancela a cobrança e devolve a diferença para ser resolvida. */
export function devolucaoDeCompraCancelada(banco: Banco, notaId: string, motivo: string, quem: string) {
  const r = recebimentoDaNota(banco, notaId)
  if (!r) return
  const agora = new Date().toISOString()
  const devolucao = r.devolucao as Devolucao
  const conta = contaDaDevolucao(banco, r)
  // Pagamento que entrou enquanto a SEFAZ respondia: a conta fica como está, com o aviso no histórico.
  const mantida = jaRecebeu(conta)
  if (conta && !mantida) {
    Object.assign(conta, { status: 'cancelado', saldoDevedor: 0, observacao: `${conta.observacao ?? ''} Cancelada junto com a NF de devolução nº ${devolucao.notaNumero}. ${motivo}`.trim(), updatedAt: agora })
  }
  const textoConta = !conta ? '' : mantida ? ` A conta a receber ${conta.codigo} já tinha recebimento e não foi cancelada: confira com o financeiro.` : ` Conta a receber ${conta.codigo} cancelada.`
  let texto: string
  if (r.status === 'devolucao') {
    r.devolucoesDesistidas = [...((r.devolucoesDesistidas as unknown[] | undefined) ?? []), { ...devolucao, motivo, em: agora }]
    r.devolucao = null
    r.divergenciaAceita = null
    r.status = 'divergente'
    texto = 'Escolha de novo como fica a diferença.'
  } else {
    r.devolucao = { ...devolucao, canceladaEm: agora }
    r.pendenciaFornecedor = { aberta: true, abertaEm: agora, resolvidaEm: null, resolvidaPor: null, texto: null }
    texto = 'A mercadoria já entrou: a diferença ficou como pendência com o fornecedor.'
  }
  r.eventos = [
    ...((r.eventos as unknown[] | undefined) ?? []),
    { id: novoId(), acao: 'devolucao-cancelada', texto: `NF de devolução nº ${devolucao.notaNumero} cancelada em Notas Fiscais.${textoConta} ${texto} Motivo: ${motivo}`, usuarioId: '', usuarioNome: quem, em: agora },
  ]
  r.updatedAt = agora
}