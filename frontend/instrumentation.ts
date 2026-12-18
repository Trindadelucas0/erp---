/**
 * Roda uma vez quando o servidor sobe. A ronda do Pix (lib/servidor/pix-cobranca) mora junto da
 * API e só começa quando a API é carregada pela primeira vez; esta chamada acorda a API logo no
 * início, para um Pix pago de madrugada, depois de uma atualização, não esperar alguém abrir o sistema.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return
  const porta = process.env.PORT || '3000'
  const acordar = () => {
    fetch(`http://127.0.0.1:${porta}/api/auth/me`).catch(() => undefined)
  }
  setTimeout(acordar, 5_000).unref?.()
  setTimeout(acordar, 60_000).unref?.()
}