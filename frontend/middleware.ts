/**
 * Middleware Next.js — proteção server-side de rotas.
 * Redireciona para /login se não houver cookie de autenticação.
 */
import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { origemVistaPeloNavegador } from '@/lib/origem-requisicao'

const ROTAS_PUBLICAS = ['/login', '/assinatura', '/portal-fornecedor', '/uploads', '/terminal-ponto', '/ponto-celular', '/admissao', '/orcamento-cliente', '/painel-pedidos','/pagar-link', '/coletor-app', '/manifest.webmanifest', '/icones-app', '/icon.svg']

/** Cookie corrompido (ex.: "%" solto) vale como "sem login", em vez de derrubar a página com erro 500. */
function decodificar(valor: string): string | undefined {
  try {
    return decodeURIComponent(valor)
  } catch {
    return undefined
  }
}

export function middleware(requisicao: NextRequest) {
  const { pathname } = requisicao.nextUrl

  if (ROTAS_PUBLICAS.some((rota) => pathname === rota || pathname.startsWith(`${rota}/`))) {
    return NextResponse.next()
  }

  const tokenBruto = requisicao.cookies.get('erp_token')?.value
  const token = tokenBruto ? decodificar(tokenBruto) : undefined

  if (!token) {
    return NextResponse.redirect(new URL('/login', origemVistaPeloNavegador(requisicao.headers, requisicao.url)))
  }

  return NextResponse.next()
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|api).*)'],
}
