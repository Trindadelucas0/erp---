import { describe, expect, it } from 'vitest'
import * as pagar from './contas-a-pagar'
import * as receber from './contas-a-receber'

const base = { id: 'x', codigo: 'C1', tipo: 'duplicata', status: 'aberto', pessoaId: 'p', planoFinanceiroId: 'pf', vencimento: '2026-12-18' }

// Abrir uma conta e gravar sem mexer não pode mudar valor nenhum.
describe('editar conta com centavos', () => {
  it.each([150.75, 150.5, 0.05, 1234.5, 100])('valor %s volta igual', (valor) => {
    const campos = { valorTotal: valor, valorDesconto: 1.5, valorJuros: 0.25, valorMulta: 2.1 }
    expect(pagar.formParaPayload(pagar.contaParaForm({ ...base, ...campos, valorImpostoRetido: 3.75 } as unknown as pagar.ContaPagarLista))).toMatchObject({ ...campos, valorImpostoRetido: 3.75 })
    expect(receber.formParaPayload(receber.contaParaForm({ ...base, ...campos, valorComissao: 3.75 } as unknown as receber.ContaReceberLista))).toMatchObject({ ...campos, valorComissao: 3.75 })
  })
})