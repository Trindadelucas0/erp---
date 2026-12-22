/**
 * Exclusão de cadastro em uso: produto, cliente, fornecedor, transportadora, conta bancária,
 * plano financeiro e cargo só saem do sistema quando nada mais aponta para eles. Com vínculo,
 * a saída é inativar (o histórico continua legível).
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Uso = { colecao: string; rotulo: string }

const USOS: Record<string, { usos: readonly Uso[]; saida: string }> = {
  produtos: {
    saida: 'Inative o produto em vez de excluir.',
    usos: [
      { colecao: 'orcamentos', rotulo: 'orçamentos' },
      { colecao: 'pedidosVenda', rotulo: 'pedidos de venda' },
      { colecao: 'devolucoesVenda', rotulo: 'devoluções' },
      { colecao: 'pedidosCompra', rotulo: 'pedidos de compra' },
      { colecao: 'recebimentosCompra', rotulo: 'notas de entrada' },
      { colecao: 'notasFiscais', rotulo: 'notas fiscais' },
      { colecao: 'requisicoes', rotulo: 'requisições' },
      { colecao: 'movimentosEstoque', rotulo: 'movimentos de estoque' },
      { colecao: 'saldosEndereco', rotulo: 'saldo em endereços' },
      { colecao: 'promocoes', rotulo: 'promoções' },
    ],
  },
  clientes: {
    saida: 'Inative o cliente em vez de excluir.',
    usos: [
      { colecao: 'orcamentos', rotulo: 'orçamentos' },
      { colecao: 'pedidosVenda', rotulo: 'pedidos de venda' },
      { colecao: 'devolucoesVenda', rotulo: 'devoluções' },
      { colecao: 'contasAReceber', rotulo: 'contas a receber' },
      { colecao: 'notasFiscais', rotulo: 'notas fiscais' },
    ],
  },
  fornecedores: {
    saida: 'Inative o fornecedor em vez de excluir.',
    usos: [
      { colecao: 'pedidosCompra', rotulo: 'pedidos de compra' },
      { colecao: 'recebimentosCompra', rotulo: 'notas de entrada' },
      { colecao: 'contasAPagar', rotulo: 'contas a pagar' },
      { colecao: 'recorrenciasFinanceiras', rotulo: 'recorrências' },
      { colecao: 'creditosFornecedor', rotulo: 'créditos do fornecedor' },
      { colecao: 'pendenciasFornecedor', rotulo: 'pendências do fornecedor' },
      { colecao: 'vinculosFornecedor', rotulo: 'produtos vinculados' },
      { colecao: 'produtos', rotulo: 'produtos' },
    ],
  },
  transportadoras: {
    saida: 'Inative a transportadora em vez de excluir.',
    usos: [
      { colecao: 'pedidosCompra', rotulo: 'pedidos de compra' },
      { colecao: 'recebimentosCompra', rotulo: 'notas de entrada' },
      { colecao: 'pedidosVenda', rotulo: 'pedidos de venda' },
      { colecao: 'notasFiscais', rotulo: 'notas fiscais' },
    ],
  },
  contas: {
    saida: 'Inative a conta em vez de excluir.',
    usos: [
      { colecao: 'contasAPagar', rotulo: 'contas a pagar' },
      { colecao: 'contasAReceber', rotulo: 'contas a receber' },
      { colecao: 'movimentacoesFinanceiras', rotulo: 'movimentações' },
      { colecao: 'extratosBancarios', rotulo: 'extratos importados' },
      { colecao: 'conciliacoesBancarias', rotulo: 'conciliações' },
      { colecao: 'parametrosBoleto', rotulo: 'integração com o banco' },
      { colecao: 'cartoesPagamento', rotulo: 'cartões' },
      { colecao: 'recorrenciasFinanceiras', rotulo: 'recorrências' },
      { colecao: 'turnosCaixa', rotulo: 'turnos do caixa' },
    ],
  },
  planosFinanceiros: {
    saida: 'Inative o plano em vez de excluir.',
    usos: [
      { colecao: 'planosFinanceiros', rotulo: 'planos abaixo dele' },
      { colecao: 'contasAPagar', rotulo: 'contas a pagar' },
      { colecao: 'contasAReceber', rotulo: 'contas a receber' },
      { colecao: 'movimentacoesFinanceiras', rotulo: 'movimentações' },
      { colecao: 'recorrenciasFinanceiras', rotulo: 'recorrências' },
      { colecao: 'fornecedores', rotulo: 'fornecedores' },
      { colecao: 'cfops', rotulo: 'CFOPs' },
    ],
  },
  cargos: {
    saida: 'Troque o cargo dessas pessoas (ou apague as regras) antes de excluir.',
    usos: [
      { colecao: 'funcionarios', rotulo: 'funcionários' },
      { colecao: 'admissoes', rotulo: 'contratações' },
      { colecao: 'regrasSalario', rotulo: 'regras de salário' },
    ],
  },
}

/** O id aparece em algum campo do registro (em qualquer nível, inclusive listas). */
function aponta(valor: unknown, id: string): boolean {
  if (typeof valor === 'string') return valor === id
  if (Array.isArray(valor)) return valor.some((v) => aponta(v, id))
  if (valor && typeof valor === 'object') return Object.values(valor).some((v) => aponta(v, id))
  return false
}

const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** Orçamento e pedido antigos guardam só o CPF/CNPJ do cliente. */
function temDocumento(r: Registro, documento: string): boolean {
  return [r.cnpj, r.cpf, r.clienteDocumento, r.clienteCodigo, r.documento].some((v) => digitos(v) === documento)
}

/** Motivo para não excluir o cadastro, ou '' quando nada aponta para ele. */
export function impedimentoDaExclusao(banco: Banco, nomeDaColecao: string, registro: Registro): string {
  const regra = USOS[nomeDaColecao]
  if (!regra) return ''
  const id = String(registro.id)
  const documento = nomeDaColecao === 'clientes' ? digitos(registro.cnpj || registro.cpf) : ''
  const encontrados = regra.usos.flatMap((uso) => {
    const quantos = colecao(banco, uso.colecao).filter(
      (r) => !(uso.colecao === nomeDaColecao && r.id === id) && (aponta(r, id) || (documento.length >= 11 && temDocumento(r, documento)))
    ).length
    return quantos ? [`${uso.rotulo} (${quantos})`] : []
  })
  if (nomeDaColecao === 'produtos' && Number(registro.estoque) > 0) encontrados.unshift(`estoque (${Number(registro.estoque).toLocaleString('pt-BR')})`)
  if (nomeDaColecao === 'contas' && (banco.parametrizacaoCustos as { contaPixId?: unknown } | undefined)?.contaPixId === id) encontrados.push('conta do Pix')
  if (!encontrados.length) return ''
  const nome = String(registro.nomeVenda ?? registro.nome ?? registro.razaoSocial ?? registro.descricao ?? 'Este cadastro')
  return `${nome} está em uso e não pode ser excluído: ${encontrados.join(', ')}. ${regra.saida}`
}
