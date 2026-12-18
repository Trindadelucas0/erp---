'use client'

/**
 * Liberação de desconto acima do limite do cargo: quem tem limite maior digita o
 * próprio CPF (ou login) e senha. Usado na janela de desconto e ao fechar o pedido.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { useCampoSenhaSemSalvar } from '@/hooks/use-campo-senha-sem-salvar'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CODIGO_DESCONTO_ACIMA, type LiberacaoDesconto } from '@/lib/descontos'

/** A API recusou porque o desconto passa do limite? Devolve a mensagem, ou null. */
export function descontoAcimaDoLimite(erro: unknown): string | null {
  const dados = (erro as { response?: { data?: { codigo?: string; mensagem?: string } } })?.response?.data
  return dados?.codigo === CODIGO_DESCONTO_ACIMA ? String(dados.mensagem ?? 'Desconto acima do limite.') : null
}

export function CamposLiberacaoDesconto({
  valor,
  aoMudar,
  desabilitado = false,
}: {
  valor: LiberacaoDesconto
  aoMudar: (v: LiberacaoDesconto) => void
  desabilitado?: boolean
}) {
  const campoSenha = useCampoSenhaSemSalvar()
  return (
    <fieldset className="space-y-3 rounded-md border border-amber-500/50 bg-amber-500/5 p-3">
      <legend className="px-1 text-sm font-medium">Liberação do desconto</legend>
      <p className="text-xs text-muted-foreground">
        Quem tem limite maior (ou o Administrador) digita o próprio CPF e senha para liberar.
      </p>
      <InputPadrao
        rotulo="CPF (ou login) de quem libera"
        name="liberacao-usuario"
        autoComplete="off"
        value={valor.usuario}
        disabled={desabilitado}
        onChange={(e) => aoMudar({ ...valor, usuario: e.target.value })}
      />
      <InputPadrao
        rotulo="Senha de quem libera"
        name="liberacao-senha"
        {...campoSenha}
        value={valor.senha}
        disabled={desabilitado}
        onChange={(e) => aoMudar({ ...valor, senha: e.target.value })}
      />
    </fieldset>
  )
}

/** Janela que pede a liberação e repete a ação (ex.: fechar o pedido) com ela. */
export function ModalLiberacaoDesconto({
  mensagem,
  textoAcao,
  aoLiberar,
  aoCancelar,
}: {
  /** Motivo vindo da API (ex.: "Desconto de 15% passa do limite (até 10%)…"); null = fechada. */
  mensagem: string | null
  textoAcao: string
  aoLiberar: (liberacao: LiberacaoDesconto) => Promise<void>
  aoCancelar: () => void
}) {
  const [valor, setValor] = useState<LiberacaoDesconto>({ usuario: '', senha: '' })
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)

  async function liberar() {
    if (!valor.usuario.trim() || !valor.senha) {
      setErro('Preencha o CPF e a senha de quem libera.')
      return
    }
    setOcupado(true)
    setErro('')
    try {
      await aoLiberar({ usuario: valor.usuario.trim(), senha: valor.senha })
      setValor({ usuario: '', senha: '' })
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível liberar o desconto.'))
    } finally {
      setOcupado(false)
    }
  }

  function cancelar() {
    if (ocupado) return
    setValor({ usuario: '', senha: '' })
    setErro('')
    aoCancelar()
  }

  return (
    <Modal
      aberto={mensagem !== null}
      aoFechar={cancelar}
      titulo="Desconto acima do seu limite"
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={cancelar} disabled={ocupado}>
            Cancelar
          </Button>
          <Button type="button" onClick={() => void liberar()} disabled={ocupado}>
            {ocupado ? 'Conferindo...' : textoAcao}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <p className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm">{mensagem}</p>
        {erro && (
          <p className="text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
        <CamposLiberacaoDesconto valor={valor} aoMudar={setValor} desabilitado={ocupado} />
      </div>
    </Modal>
  )
}
