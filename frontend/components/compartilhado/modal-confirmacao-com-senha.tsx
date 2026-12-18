'use client'

/**
 * Janela de confirmação de ação irreversível: mostra o que vai acontecer e pede a senha
 * de quem está fazendo. `aoConfirmar` recebe o token de uso único para mandar na ação
 * (cabecalhoConfirmacao). Se a ação falhar, lance um Error com o motivo: ele aparece na janela.
 */
import { Modal } from '@/components/ui/modal'
import { ConfirmacaoComSenha } from '@/components/compartilhado/confirmacao-com-senha'

type Props = {
  aberto: boolean
  titulo: string
  /** O que vai acontecer, em texto (aparece em destaque acima da senha). */
  mensagem: string
  aoConfirmar: (tokenConfirmacao: string) => Promise<void>
  aoCancelar: () => void
  ocupado?: boolean
}

export function ModalConfirmacaoComSenha({ aberto, titulo, mensagem, aoConfirmar, aoCancelar, ocupado = false }: Props) {
  return (
    <Modal aberto={aberto} aoFechar={() => !ocupado && aoCancelar()} titulo={titulo} largura="lg">
      {aberto && (
        <ConfirmacaoComSenha mensagem={mensagem} onConfirmar={aoConfirmar} onCancelar={aoCancelar} carregandoExterno={ocupado} />
      )}
    </Modal>
  )
}
