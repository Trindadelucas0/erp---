'use client'

/** Compras › Vida do fornecedor — tudo que o fornecedor já forneceu: pedidos de compra, entradas, itens e financeiro. */
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { TelaVida } from '@/components/vida/tela-vida'

export default function PaginaVidaDoFornecedor() {
  return (
    <ProtegerRota chaveDaPagina="vida-fornecedor">
      <TelaVida recurso="vida-fornecedor" quem="fornecedor" caminho="Compras > Vida do fornecedor" titulo="Vida do fornecedor" rotuloTotal="Em pedidos" rotuloMovimentos="pedido(s) e entrada(s)" />
    </ProtegerRota>
  )
}
