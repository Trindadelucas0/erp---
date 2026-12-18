'use client'

/** Vendas › Vida do cliente — tudo que o cliente já comprou: pedidos, itens, financeiro, notas e devoluções. */
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { TelaVida } from '@/components/vida/tela-vida'

export default function PaginaVidaDoCliente() {
  return (
    <ProtegerRota chaveDaPagina="vida-cliente">
      <TelaVida recurso="vida-cliente" quem="cliente" caminho="Vendas > Vida do cliente" titulo="Vida do cliente" rotuloTotal="Comprou" rotuloMovimentos="pedido(s)" />
    </ProtegerRota>
  )
}
