import type { Metadata } from 'next'

export const metadata: Metadata = {
  title: 'Painel de pedidos',
  robots: { index: false, follow: false },
}

export default function LayoutPainelPedidos({ children }: { children: React.ReactNode }) {
  return children
}
