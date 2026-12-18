/**
 * Recebimento pelo vendedor, na tela do orçamento (sem passar pelo caixa).
 *
 * O vendedor só recebe o que se confirma sozinho, sem conferência de gaveta:
 *  - Pix pelo QR Code do banco (o banco confirma o pagamento);
 *  - cartão pelo TEF (o pinpad devolve NSU e autorização).
 * Dinheiro, boleto, crédito do cliente e cartão na maquininha avulsa (POS, com o TEF fora do ar)
 * ficam só no caixa. O valor é sempre o do orçamento.
 *
 * Pagamento dividido (2 a 3 formas): só entre estas mesmas formas, cada cartão com a sua transação
 * TEF e o Pix (um só) com QR Code do valor da parte. Na tela, os cartões passam primeiro e o Pix
 * fica por último: se algo falhar, o TEF é desfeito e o cliente não é cobrado.
 */

/** Liberação do cargo (Pessoas › Cargos › Orçamentos); começa desligada. */
export const LIBERACAO_RECEBER_VENDEDOR = 'orcamentos/receber'

export const FORMAS_DO_VENDEDOR = ['pix', 'cartao_debito', 'cartao_credito'] as const
export type FormaDoVendedor = (typeof FORMAS_DO_VENDEDOR)[number]

export const ROTULO_FORMA_DO_VENDEDOR: Record<FormaDoVendedor, string> = {
  pix: 'Pix (QR Code)',
  cartao_debito: 'Cartão de débito (TEF)',
  cartao_credito: 'Cartão de crédito (TEF)',
}

export function ehFormaDoVendedor(forma: string): forma is FormaDoVendedor {
  return (FORMAS_DO_VENDEDOR as readonly string[]).includes(forma)
}

export type MeiosDoVendedor = {
  /** Pix por QR Code ligado em Configurações › Integrações › Bancos. */
  pixAtivo: boolean
  /** TEF ligado em Configurações › Integrações › TEF. */
  tefAtivo: boolean
}

/** Por que o vendedor não pode usar esta forma agora (texto para a tela), ou ''. */
export function formaIndisponivelParaVendedor(forma: string, meios: MeiosDoVendedor): string {
  if (!ehFormaDoVendedor(forma)) return 'Esta forma só é recebida no caixa.'
  if (forma === 'pix') {
    return meios.pixAtivo ? '' : 'O Pix por QR Code do banco não está ligado ou está fora do ar. Encaminhe o cliente ao caixa.'
  }
  return meios.tefAtivo ? '' : 'O TEF não está ligado ou está fora do ar. Cartão na maquininha (POS) só no caixa: encaminhe o cliente ao caixa.'
}

export type PedidoDeRecebimentoDoVendedor = MeiosDoVendedor & {
  forma: string
  /** Pagamento em mais de uma forma ou com crédito do cliente. */
  dividido: boolean
  /** Dividido: o que a tela mandou em cada parte. Sem isso, o dividido é recusado. */
  partes?: { forma: string; temTef: boolean; temPixDoQrCode: boolean }[]
  /** A tela mandou a cobrança Pix (o servidor confere no banco se foi paga). */
  temPixDoQrCode: boolean
  /** A tela mandou os dados da transação TEF aprovada. */
  temTef: boolean
  /** O recebimento é de um link de cartão já pago (conferido pelo servidor). */
  temLinkCartao?: boolean
}

/** Recusa (texto) de um recebimento feito pelo vendedor, ou '' se pode seguir. */
export function recusaRecebimentoDoVendedor(p: PedidoDeRecebimentoDoVendedor): string {
  if (p.dividido) return recusaDivididoDoVendedor(p.partes ?? [], p)
  if (!ehFormaDoVendedor(p.forma)) {
    return 'O vendedor só recebe Pix (QR Code do banco) e cartão (TEF). Dinheiro e boleto são recebidos no caixa.'
  }
  // Link de cartão pago: não depende do TEF nem do pinpad.
  if (p.forma === 'cartao_credito' && p.temLinkCartao) return ''
  const indisponivel = formaIndisponivelParaVendedor(p.forma, p)
  if (indisponivel) return indisponivel
  if (p.forma === 'pix') {
    return p.temPixDoQrCode ? '' : 'O Pix do vendedor só vale pelo QR Code confirmado pelo banco. Gere o QR Code e aguarde a confirmação.'
  }
  return p.temTef ? '' : 'O cartão do vendedor só vale pelo TEF: passe o cartão no pinpad. Com o TEF fora do ar, a maquininha (POS) é só no caixa.'
}

/** Pagamento dividido pelo vendedor: só Pix do QR Code e cartão pelo TEF, cada parte confirmada. */
function recusaDivididoDoVendedor(partes: NonNullable<PedidoDeRecebimentoDoVendedor['partes']>, meios: MeiosDoVendedor): string {
  if (partes.length < 2 || partes.some((x) => !ehFormaDoVendedor(x.forma))) {
    return 'O vendedor só divide o pagamento entre Pix (QR Code do banco) e cartão (TEF). Dinheiro, boleto e crédito do cliente são recebidos no caixa: encaminhe o cliente ao caixa.'
  }
  for (const [i, parte] of partes.entries()) {
    const indisponivel = formaIndisponivelParaVendedor(parte.forma, meios)
    if (indisponivel) return `Parte ${i + 1}: ${indisponivel}`
    if (parte.forma === 'pix' && !parte.temPixDoQrCode) {
      return `Parte ${i + 1}: o Pix do vendedor só vale pelo QR Code confirmado pelo banco. Gere o QR Code e aguarde a confirmação.`
    }
    if (parte.forma !== 'pix' && !parte.temTef) {
      return `Parte ${i + 1}: o cartão do vendedor só vale pelo TEF: passe o cartão no pinpad. Com o TEF fora do ar, a maquininha (POS) é só no caixa.`
    }
  }
  return ''
}
