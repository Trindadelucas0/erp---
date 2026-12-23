import { Banknote, CreditCard, FileText, QrCode, Split, Wallet, type LucideIcon } from 'lucide-react'

/** Ícone de cada forma de pagamento: o mesmo no popup do vendedor e na tela do caixa. */
export const ICONE_DA_FORMA: Record<string, LucideIcon> = {
  dinheiro: Banknote,
  pix: QrCode,
  cartao_credito: CreditCard,
  cartao_debito: CreditCard,
  boleto: FileText,
  credito_cliente: Wallet,
  dividir: Split,
}
