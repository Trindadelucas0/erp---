'use client'

import { useRef, useState } from 'react'
import { Lock } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { salvarTokenReauth } from '@/lib/reauth-assinatura'
import { InputPadrao } from '@/components/ui/input-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { useCampoSenhaSemSalvar } from '@/hooks/use-campo-senha-sem-salvar'

/** Cabeçalho que libera uma ação irreversível na API (token de uso único da senha conferida). */
export function cabecalhoConfirmacao(tokenConfirmacao: string) {
  return { headers: { 'X-Confirmacao-Senha': tokenConfirmacao } }
}

type Props = {
  mensagem: string
  /** Recebe o token de uso único para mandar na ação (ver cabecalhoConfirmacao). */
  onConfirmar: (tokenConfirmacao: string) => void | Promise<void>
  onCancelar: () => void
  carregandoExterno?: boolean
  /** Quando informado, a verificação emite token de reautenticação para o escopo especificado. */
  escopo?: 'assinatura-documentos'
}

export function ConfirmacaoComSenha({
  mensagem,
  onConfirmar,
  onCancelar,
  carregandoExterno = false,
  escopo,
}: Props) {
  const [senha, setSenha] = useState('')
  const [erro, setErro] = useState('')
  const [verificando, setVerificando] = useState(false)
  const campoSenha = useCampoSenhaSemSalvar()
  // Trava imediata: dois Enter seguidos chegam antes de "verificando" desligar o botão.
  const emAndamento = useRef(false)

  async function aoConfirmar() {
    if (emAndamento.current || carregandoExterno) return
    if (!senha) {
      setErro('Digite sua senha para confirmar')
      return
    }

    emAndamento.current = true
    setVerificando(true)
    setErro('')

    let data: { tokenConfirmacao?: string; token?: string; tokenReauth?: string; expiraEm?: string }
    try {
      data = (
        await clienteHttp.post('/auth/verificar-senha', {
          senha,
          ...(escopo ? { escopo } : {}),
        })
      ).data
    } catch (e: unknown) {
      const mensagemErro =
        (e as { response?: { data?: { mensagem?: string } } })?.response?.data
          ?.mensagem ?? 'Senha incorreta'
      setErro(mensagemErro)
      emAndamento.current = false
      setVerificando(false)
      return
    }
    try {
      if (escopo === 'assinatura-documentos' && data.tokenReauth) {
        salvarTokenReauth(data.tokenReauth, data.expiraEm ?? '')
      }
      await onConfirmar(String(data.tokenConfirmacao ?? data.token ?? ''))
    } catch (e: unknown) {
      // Senha certa, mas a ação falhou: mostra o motivo da ação, não "senha incorreta".
      const mensagemErro =
        (e as { response?: { data?: { mensagem?: string } } })?.response?.data
          ?.mensagem ?? (e instanceof Error && e.message ? e.message : 'Não foi possível concluir a ação.')
      setErro(mensagemErro)
    } finally {
      emAndamento.current = false
      setVerificando(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-start gap-3 rounded-md border border-destructive/30 bg-destructive/10 p-3">
        <Lock className="mt-0.5 size-4 shrink-0 text-destructive" />
        <p className="text-sm text-destructive">{mensagem}</p>
      </div>

      <InputPadrao
        rotulo="Confirme sua senha"
        name="confirmacao-senha"
        {...campoSenha}
        value={senha}
        onChange={(e) => setSenha(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && aoConfirmar()}
        placeholder="Digite sua senha atual"
        mensagemDeErro={erro}
        autoFocus
      />

      <div className="flex justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          onClick={onCancelar}
          disabled={verificando || carregandoExterno}
        >
          Cancelar
        </Button>
        <BotaoPrimario
          type="button"
          onClick={aoConfirmar}
          disabled={verificando || carregandoExterno}
          variant="destructive"
        >
          {verificando ? 'Verificando...' : 'Confirmar'}
        </BotaoPrimario>
      </div>
    </div>
  )
}
