/**
 * Ajuste do estoque físico de um produto, pelo botão "Ajuste de inventário" do extrato:
 *
 *   POST /estoque/:produtoId/ajuste-inventario
 *        { quantidadeNova } ou { delta }, observacao, precoCusto?, fornecedorPessoaId?
 *
 * O custo informado fica só na linha do extrato; o custo do cadastro não muda.
 */
import { arredQtd } from '@/lib/missoes-separacao'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { movimentar } from '@/lib/servidor/estoque'
import { ErroEndereco, linhaDoProduto } from '@/lib/servidor/estoque-enderecos'

const nome = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const vazio = (v: unknown) => v == null || String(v).trim() === ''

function lerQuantidade(valor: unknown): number {
  const n = vazio(valor) ? NaN : Number(String(valor).replace(',', '.'))
  if (!Number.isFinite(n)) throw new ErroEndereco('Informe a quantidade do ajuste em número.')
  return n
}

export function ajustarEstoqueDoProduto(banco: Banco, produtoId: string, corpo: Record<string, unknown>, usuario: Registro) {
  const produto = colecao(banco, 'produtos').find((p) => p.id === produtoId)
  if (!produto) throw new ErroEndereco('Produto não encontrado.', 404)
  if (produto.controlaEstoque === false) throw new ErroEndereco('Este produto não controla estoque: não há saldo para ajustar.', 409)
  const observacao = String(corpo.observacao ?? '').trim().slice(0, 500)
  if (!observacao) throw new ErroEndereco('Informe o motivo do ajuste na observação.')
  if (vazio(corpo.quantidadeNova) === vazio(corpo.delta)) throw new ErroEndereco('Informe a quantidade final ou a diferença (só uma delas).')
  const precoCusto = vazio(corpo.precoCusto) ? null : Number(corpo.precoCusto)
  if (precoCusto != null && (!Number.isFinite(precoCusto) || precoCusto < 0)) throw new ErroEndereco('Preço de custo inválido.')

  const atual = Number(produto.estoque) || 0
  const novo = arredQtd(vazio(corpo.quantidadeNova) ? atual + lerQuantidade(corpo.delta) : lerQuantidade(corpo.quantidadeNova))
  const delta = arredQtd(novo - atual)
  if (!delta) throw new ErroEndereco(`O estoque já é ${nome(atual)}: não há o que ajustar.`)
  if (novo < 0 && produto.permiteEstoqueNegativo !== true) {
    throw new ErroEndereco(`O estoque ficaria negativo (${nome(novo)}). O físico atual é ${nome(atual)}.`, 409)
  }
  // Baixar o total para menos do que está nos endereços deixaria a separação buscar o que não existe.
  const linha = linhaDoProduto(banco, produto)
  const comLugar = arredQtd(linha.enderecado + linha.emExpedicao + linha.emTransito)
  if (delta < 0 && comLugar > 0 && novo < comLugar - 1e-9) {
    throw new ErroEndereco(
      `Há ${nome(comLugar)} deste produto nos endereços${linha.emExpedicao ? ', na expedição' : ''}${linha.emTransito ? ', em trânsito' : ''}, mais que ${nome(novo)}. Acerte antes a quantidade do endereço em Estoque e endereços › Onde está e depois faça este ajuste.`,
      409
    )
  }

  const fornecedor = vazio(corpo.fornecedorPessoaId) ? undefined : colecao(banco, 'fornecedores').find((f) => f.id === corpo.fornecedorPessoaId)
  const movimento = movimentar(banco, {
    item: { produtoId },
    quantidade: delta,
    tipoMovimento: 'ajuste',
    origem: 'Ajuste de inventário',
    parceiro: fornecedor
      ? { id: String(fornecedor.id), nome: String(fornecedor.nomeFantasia || fornecedor.razaoSocial || fornecedor.nome || ''), documento: (fornecedor.cnpj ?? fornecedor.cpf ?? null) as string | null }
      : undefined,
    motivo: observacao,
    usuario,
  })!
  movimento.precoCusto = precoCusto
  return { movimentoId: movimento.id, saldo: movimento.saldo, precoCustoGravado: precoCusto, avisoSemCusto: precoCusto == null }
}