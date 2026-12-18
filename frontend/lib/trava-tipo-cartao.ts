export type TaxaParaTravaTipo = {
  numeroParcelas: number
  taxaPercentual: string
  prazoDias: number | ''
  valorFixo: string
}

export type EntradaTravaTipoCartao = {
  cartaoJaSalvo: boolean
  bandeira: string
  nomeExibicao: string
  adquirenteId: string
  taxas: TaxaParaTravaTipo[]
}

/**
 * O tipo (crédito/débito) só trava depois de salvo: vendas e condições de pagamento passam a
 * apontar para o cartão. No cadastro novo a troca é livre — o formulário guarda as taxas de cada
 * tipo, então ir e voltar não perde o que foi digitado.
 */
export function tipoCartaoTravado(entrada: EntradaTravaTipoCartao): boolean {
  return entrada.cartaoJaSalvo
}
