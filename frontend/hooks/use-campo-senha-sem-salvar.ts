'use client'

import { useEffect, useState, type ClipboardEvent, type CSSProperties, type DragEvent } from 'react'

const ESTILO_SENHA_ESCONDIDA = { WebkitTextSecurity: 'disc' } as CSSProperties

function naoDeixar(evento: ClipboardEvent<HTMLInputElement> | DragEvent<HTMLInputElement>) {
  evento.preventDefault()
}

/**
 * Propriedades para o campo de senha que confirma ou libera uma ação (janela de confirmação,
 * senha do gerente, liberação de desconto): o navegador não oferece salvar a senha, não a
 * preenche sozinho no próximo lançamento e não joga o CPF salvo no campo de texto ao lado.
 *
 * É um campo de texto com os caracteres escondidos: sem type="password" o navegador não o
 * trata como login. Onde o navegador não sabe esconder o texto, volta ao campo de senha comum
 * (a senha nunca aparece na tela). Mesma técnica da tela de login.
 *
 * Não use em campo que cadastra senha nova (funcionário, contratação).
 */
export function useCampoSenhaSemSalvar() {
  // Começa como campo de senha comum (seguro); troca para o texto escondido depois de montar.
  const [escondeTexto, setEscondeTexto] = useState(false)

  useEffect(() => {
    setEscondeTexto(typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc'))
  }, [])

  return {
    type: escondeTexto ? 'text' : 'password',
    autoComplete: escondeTexto ? 'off' : 'new-password',
    autoCorrect: 'off',
    autoCapitalize: 'none',
    spellCheck: false,
    style: escondeTexto ? ESTILO_SENHA_ESCONDIDA : undefined,
    // Gerenciadores de senha mais comuns (1Password, LastPass, Bitwarden) também pulam o campo.
    'data-1p-ignore': 'true',
    'data-lpignore': 'true',
    'data-bwignore': 'true',
    'data-form-type': 'other',
    onCopy: naoDeixar,
    onCut: naoDeixar,
    onDragStart: naoDeixar,
  } as const
}
