'use client'

import { FormEvent, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { clienteHttp, URL_DA_API } from '@/services/api'
import {
  buscarPerfilDoUsuario,
  resolverRotaAposLogin,
} from '@/services/autenticacao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { limparSessaoLocal, salvarTokenNaSessao } from '@/lib/sessao-local'
import { textoVersaoSistema } from '@/lib/versao-sistema'
import { mascaraCpf } from '@/lib/documentos'
import { CAMINHO_INICIO_COLETOR, modoColetor } from '@/lib/coletor-app'

function extrairMensagemDeErro(erro: unknown, padrao: string): string {
  const resposta = (erro as {
    response?: { data?: { mensagem?: string; message?: string } }
  })?.response?.data

  return resposta?.mensagem || resposta?.message || padrao
}

/** O navegador não guarda, não sugere e não corrige o que é digitado no login. */
const SEM_SUGESTAO = {
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'none',
  spellCheck: false,
  // Gerenciadores de senha mais comuns (1Password, LastPass, Bitwarden) também pulam o campo.
  'data-1p-ignore': 'true',
  'data-lpignore': 'true',
  'data-bwignore': 'true',
  'data-form-type': 'other',
} as const

const ESTILO_SENHA_ESCONDIDA = { WebkitTextSecurity: 'disc' } as React.CSSProperties

export default function PaginaDeLogin() {
  const roteador = useRouter()
  const { estaAutenticado, carregando, recarregarPerfil } = useSessaoDoUsuario()
  const [email, setEmail] = useState('')
  const [senha, setSenha] = useState('')
  const [mensagemDeErro, setMensagemDeErro] = useState('')
  const [enviando, setEnviando] = useState(false)

  // Começa como campo de senha comum (seguro); troca para o texto escondido se o navegador souber esconder.
  const [escondeTexto, setEscondeTexto] = useState(false)

  useEffect(() => {
    limparSessaoLocal()
    setEscondeTexto(typeof CSS !== 'undefined' && CSS.supports('-webkit-text-security', 'disc'))
  }, [])

  useEffect(() => {
    if (!carregando && estaAutenticado) {
      buscarPerfilDoUsuario()
        .then((perfil) => {
          roteador.replace(modoColetor() ? CAMINHO_INICIO_COLETOR : resolverRotaAposLogin(perfil))
        })
        // Sessão que já não vale (esta tela limpa o login ao abrir): mostra o formulário,
        // em vez de ficar parada em "Redirecionando...".
        .catch(() => void recarregarPerfil())
    }
  }, [carregando, estaAutenticado, roteador, recarregarPerfil])

  async function aoEnviarFormulario(evento: FormEvent) {
    evento.preventDefault()
    setMensagemDeErro('')
    setEnviando(true)

    try {
      const { data } = await clienteHttp.post('/auth/login', { email, senha })
      salvarTokenNaSessao(data.token)
      const perfil = await recarregarPerfil()
      if (!perfil) {
        throw new Error('Não foi possível carregar o perfil após o login')
      }
      roteador.push(modoColetor() ? CAMINHO_INICIO_COLETOR : resolverRotaAposLogin(perfil))
    } catch (erro: unknown) {
      const resposta = (erro as { response?: { status?: number } })?.response

      if (!resposta) {
        setMensagemDeErro(
          `Não foi possível conectar à API (${URL_DA_API}). Confira se o servidor Next está rodando.`
        )
        return
      }

      setMensagemDeErro(
        extrairMensagemDeErro(erro, 'CPF ou senha incorretos')
      )
    } finally {
      setEnviando(false)
    }
  }

  if (carregando || estaAutenticado) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        Redirecionando...
      </p>
    )
  }

  return (
    <div className="mx-auto flex min-w-0 w-full max-w-md flex-col items-center justify-center px-4 py-8">
      <div className="mb-8 text-center">
        <TituloPagina
          className="text-center"
          classNameTitulo="text-primary"
          centralizado
          subtitulo="Sistema de Gestão"
        >
          ERP
        </TituloPagina>
      </div>

      <CardPadrao className="w-full">
        <form onSubmit={aoEnviarFormulario} className="space-y-4" autoComplete="off">
          <div className="space-y-1">
            <InputPadrao
              rotulo="CPF"
              name="login-cpf"
              type="text"
              {...SEM_SUGESTAO}
              placeholder="000.000.000-00"
              value={email}
              onChange={(evento) => {
                const valor = evento.target.value
                // Só números → máscara de CPF; com letras é o login antigo (ex.: admin).
                setEmail(/[a-z@]/i.test(valor) ? valor : mascaraCpf(valor))
              }}
              required
            />
            <p className="text-xs text-muted-foreground">
              Quem ainda não tem CPF no cadastro entra com o login antigo (ex.: admin).
            </p>
          </div>

          {/*
            Campo de texto com os caracteres escondidos: sem type="password" o navegador não
            oferece salvar a senha nem preenche sozinho. Onde o navegador não sabe esconder o
            texto, volta ao campo de senha comum (a senha nunca aparece na tela).
          */}
          <InputPadrao
            rotulo="Senha"
            name="login-senha"
            type={escondeTexto ? 'text' : 'password'}
            {...SEM_SUGESTAO}
            autoComplete={escondeTexto ? 'off' : 'new-password'}
            style={escondeTexto ? ESTILO_SENHA_ESCONDIDA : undefined}
            placeholder="********"
            value={senha}
            onChange={(evento) => setSenha(evento.target.value)}
            onCopy={(evento) => evento.preventDefault()}
            onCut={(evento) => evento.preventDefault()}
            onDragStart={(evento) => evento.preventDefault()}
            required
          />

          {mensagemDeErro && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {mensagemDeErro}
            </p>
          )}

          <BotaoPrimario type="submit" className="w-full" disabled={enviando}>
            {enviando ? 'Entrando...' : 'Entrar'}
          </BotaoPrimario>

          <p className="text-center text-sm text-muted-foreground">
            Esqueci minha senha — contate o administrador
          </p>
        </form>
      </CardPadrao>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        {textoVersaoSistema()}
      </p>
    </div>
  )
}
