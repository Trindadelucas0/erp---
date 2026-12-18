import type { MetadataRoute } from 'next'

/**
 * Manifesto do site: é o que faz o Chrome e o Edge oferecerem "Instalar" e dá nome e ícone
 * ao atalho. Instalado, o ERP abre em janela própria, sem abas (no Windows o Chrome não tem
 * o modo com abas para aplicativo instalado).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: '/',
    name: 'ERP - Sistema de Gestão',
    short_name: 'ERP',
    description: 'Sistema de gestão: vendas, compras, estoque, financeiro e pessoas.',
    lang: 'pt-BR',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#C24F1E',
    icons: [
      { src: '/icones-app/icone-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icones-app/icone-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icones-app/icone-recortavel-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/icones-app/icone-recortavel-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
