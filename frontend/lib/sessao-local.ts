/** Salva o token JWT no localStorage e no cookie usado pelo middleware do Next.js. */
export function salvarTokenNaSessao(token: string) {
  localStorage.setItem('token', token)
  // Em HTTPS (sistema publicado) o cookie só viaja por conexão segura.
  const seguro = window.location.protocol === 'https:' ? '; Secure' : ''
  document.cookie = `erp_token=${encodeURIComponent(token)}; path=/; max-age=${8 * 3600}; SameSite=Strict${seguro}`
}

/** "Estou disponível" no coletor (Minha missão), guardado na aba do navegador. */
export const CHAVE_DISPONIVEL = 'separacao-disponivel'

/** Remove token, empresa ativa e o "disponível" do coletor: quem entrar depois não herda a fila. */
export function limparSessaoLocal() {
  sessionStorage.removeItem(CHAVE_DISPONIVEL)
  localStorage.removeItem('token')
  localStorage.removeItem('empresaAtivaId')
  document.cookie = 'erp_token=; Max-Age=0; path=/'
}
