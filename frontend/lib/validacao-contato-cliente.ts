type Contato = { tipo: string; valor: string }

export function emailValido(valor: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim())
}

export function errosContatoCliente(dados: {
  email: string
  telefone: string
  contatos: Contato[]
}): Partial<Record<'email' | 'telefone' | 'contatos', string>> {
  if (dados.contatos.length > 0) {
    const temTelefone = dados.contatos.some(
      (c) => c.tipo === 'telefone' && c.valor.replace(/\D/g, '').length >= 10
    )
    const emailInvalido = dados.contatos.some(
      (c) => c.tipo === 'email' && !!c.valor.trim() && !emailValido(c.valor)
    )
    if (!temTelefone) return { contatos: 'informe ao menos um telefone ou celular' }
    if (emailInvalido) return { contatos: 'há um e-mail inválido — corrija ou deixe em branco' }
    return {}
  }

  const erros: Partial<Record<'email' | 'telefone', string>> = {}
  if (dados.email.trim() && !emailValido(dados.email)) {
    erros.email = 'e-mail inválido — corrija ou deixe em branco'
  }
  if (dados.telefone.replace(/\D/g, '').length < 10) {
    erros.telefone = 'informe telefone fixo ou celular'
  }
  return erros
}
