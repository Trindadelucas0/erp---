/**
 * Contas bancárias no cadastro de fornecedor, transportadora e funcionário: a mesma regra nos três.
 */
type ContaDoForm = { banco: string; agencia: string; conta: string; digitoConta: string; pix: string }

/**
 * A linha tem dado de pagamento? Só apelido ou favorecido não conta: a linha nova já nasce com o
 * nome e o documento do cadastro.
 */
export function contaBancariaPreenchida(c: ContaDoForm): boolean {
  return [c.banco, c.agencia, c.conta, c.digitoConta, c.pix].some((v) => v.trim())
}

/** Conta preenchida pela metade: precisa de banco, agência, conta e dígito — ou só do Pix. */
export function erroDasContasBancarias(contas: readonly ContaDoForm[]): string | undefined {
  for (const c of contas) {
    const daConta = [c.banco, c.agencia, c.conta, c.digitoConta].filter((v) => v.trim()).length
    if (daConta > 0 && daConta < 4) {
      return 'conta preenchida pela metade: informe banco, agência, conta e dígito (ou só o PIX)'
    }
  }
  return undefined
}