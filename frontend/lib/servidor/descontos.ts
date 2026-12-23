/**
 * Trava de desconto no servidor: confere o desconto do orçamento contra o limite do cargo
 * e aceita a liberação (login + senha) de quem tem limite maior.
 */
import { acessoEfetivo, type AcessoCargo, type AcessoPessoa } from '@/lib/acessos'
import {
  CODIGO_DESCONTO_ACIMA,
  descontoDoOrcamento,
  formatarPercentual,
  liberacaoCobre,
  limiteDoCargo,
  passaDoLimite,
  textoDoLimite,
  valorDoDesconto,
  type DescontoLiberado,
  type OrcamentoComDesconto,
} from '@/lib/descontos'
import { encontrarParaLogin, motivoBloqueio, senhaConfere } from '@/lib/servidor/acessos'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { documentoDoOrcamento } from '@/lib/servidor/credito-cliente'

function hojeLocal() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Limite de desconto da pessoa em % (null = sem limite, só o Administrador; cargo em branco = 0). */
export function limiteDaPessoa(banco: Banco, pessoa: Registro | undefined): number | null {
  if (!pessoa) return null
  const cargo = colecao(banco, 'cargos').find((c) => c.id === pessoa.cargoId)
  const acesso = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, pessoa as { acesso?: Partial<AcessoPessoa> })
  if (acesso.administrador) return null
  // Cargo sem limite preenchido (ou pessoa sem cargo): não permite desconto.
  return limiteDoCargo(cargo?.descontoMaximo)
}

export type FalhaDesconto = {
  erro: string
  status: number
  codigo?: string
  percentual?: number
  limite?: number | null
}

/**
 * Confere o desconto. `limite` é o de quem responde pela venda.
 * Devolve a falha, ou a liberação a gravar no orçamento (null = não precisou).
 */
export function conferirDesconto(
  banco: Banco,
  orcamento: Registro,
  limite: number | null,
  liberacao: unknown
): FalhaDesconto | { liberado: DescontoLiberado | null } {
  const percentual = descontoDoOrcamento(orcamento as OrcamentoComDesconto)
  if (!passaDoLimite(percentual, limite)) return { liberado: null }
  // A liberação vale para o que foi mostrado a quem liberou: mesmo cliente, até aquele percentual e
  // até aquele valor em R$. Orçamento que cresceu ou mudou de cliente pede a senha de novo.
  const cliente = clienteDaLiberacao(orcamento)
  if (liberacaoCobre(orcamento.descontoLiberado as DescontoLiberado | undefined, orcamento as OrcamentoComDesconto, cliente)) return { liberado: null }

  const pedido = liberacao as { usuario?: unknown; senha?: unknown } | null | undefined
  const login = String(pedido?.usuario ?? '').trim()
  if (!login) {
    return {
      erro: `Desconto de ${formatarPercentual(percentual)} passa do limite (${textoDoLimite(limite)}). Peça a liberação a quem tem limite maior.`,
      status: 403,
      codigo: CODIGO_DESCONTO_ACIMA,
      percentual,
      limite,
    }
  }
  const pessoa = encontrarParaLogin(banco, login)
  if (!pessoa || !senhaConfere(pessoa, String(pedido?.senha ?? '')) || motivoBloqueio(pessoa, hojeLocal())) {
    return { erro: 'Liberação recusada: CPF/login ou senha de quem libera estão incorretos.', status: 403, codigo: CODIGO_DESCONTO_ACIMA, percentual, limite }
  }
  const limiteDeQuemLibera = limiteDaPessoa(banco, pessoa)
  if (passaDoLimite(percentual, limiteDeQuemLibera)) {
    return {
      erro: `${pessoa.nome} não pode liberar este desconto (limite: ${textoDoLimite(limiteDeQuemLibera)}); este orçamento tem ${formatarPercentual(percentual)}.`,
      status: 403,
      codigo: CODIGO_DESCONTO_ACIMA,
      percentual,
      limite,
    }
  }
  return {
    liberado: {
      pessoaId: String(pessoa.id),
      nome: String(pessoa.nome ?? ''),
      percentual,
      em: new Date().toISOString(),
      valor: valorDoDesconto(orcamento as OrcamentoComDesconto),
      cliente,
    },
  }
}

/** Quem é o cliente para a liberação: o CPF/CNPJ, ou o nome digitado quando não há cadastro. */
function clienteDaLiberacao(orcamento: Registro): string {
  return documentoDoOrcamento(orcamento) || String(orcamento.clienteNome ?? '').trim().toLowerCase()
}
