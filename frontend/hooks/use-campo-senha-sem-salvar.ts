'use client'

import { useSyncExternalStore, type ClipboardEvent, type CSSProperties, type DragEvent } from 'react'

const ESTILO_SENHA_ESCONDIDA = { WebkitTextSecurity: 'disc' } as CSSProperties

const semAssinatura = () => () => {}
const navegadorEscondeTexto = () => typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc')
const noServidor = () => false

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
  // Decide já na primeira vez que o campo aparece: se ele nascesse como type="password" e só
  // depois virasse texto, o navegador preencheria a senha salva nesse primeiro instante. Só no
  // HTML vindo do servidor (onde não dá para saber) ele começa como campo de senha comum.
  const escondeTexto = useSyncExternalStore(semAssinatura, navegadorEscondeTexto, noServidor)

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
