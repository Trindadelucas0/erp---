'use client'

/**
 * A própria pessoa troca a senha dela (botão "Trocar senha" no menu lateral).
 * Pede a senha atual; depois da troca, os outros aparelhos em que ela estava logada saem.
 */
import { FormEvent, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const TAMANHO_MINIMO = 6

export function ModalTrocarSenha({ aberto, aoFechar }: { aberto: boolean; aoFechar: () => void }) {
  const [senhaAtual, setSenhaAtual] = useState('')
  const [senhaNova, setSenhaNova] = useState('')
  const [confirmacao, setConfirmacao] = useState('')
  const [mostrar, setMostrar] = useState(false)
  const [erros, setErros] = useState<{ atual?: string; nova?: string; confirmacao?: string; geral?: string }>({})
  const [salvando, setSalvando] = useState(false)
  const [trocada, setTrocada] = useState(false)

  // Toda vez que abre começa em branco: senha não fica guardada na tela.
  useEffect(() => {
    if (!aberto) return
    setSenhaAtual('')
    setSenhaNova('')
    setConfirmacao('')
    setMostrar(false)
    setErros({})
    setTrocada(false)
  }, [aberto])

  async function salvar(e: FormEvent) {
    e.preventDefault()
    const novos: typeof erros = {}
    if (!senhaAtual) novos.atual = 'Informe a senha atual.'
    if (senhaNova.length < TAMANHO_MINIMO) novos.nova = `A nova senha precisa ter pelo menos ${TAMANHO_MINIMO} caracteres.`
    else if (senhaNova === senhaAtual) novos.nova = 'A nova senha precisa ser diferente da atual.'
    if (confirmacao !== senhaNova) novos.confirmacao = 'A confirmação não é igual à nova senha.'
    setErros(novos)
    if (Object.keys(novos).length) return

    setSalvando(true)
    try {
      await clienteHttp.post('/auth/trocar-senha', { senhaAtual, senhaNova })
      setTrocada(true)
    } catch (falha) {
      const mensagem = extrairMensagemApi(falha, 'Não foi possível trocar a senha.')
      setErros(/senha atual/i.test(mensagem) && !/tentativas/i.test(mensagem) ? { atual: mensagem } : /nova senha|senha de exemplo/i.test(mensagem) ? { nova: mensagem } : { geral: mensagem })
    } finally {
      setSalvando(false)
    }
  }

  const tipo = mostrar ? 'text' : 'password'

  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo="Trocar senha" descricao="A senha é a que você usa para entrar no sistema." largura="md">
      {trocada ? (
        <div className="space-y-4">
          <p role="status" className="rounded-md border border-emerald-600/40 bg-emerald-600/10 p-3 text-sm">
            Senha trocada. Use a nova senha na próxima vez que entrar. Se você estava logado em outro computador ou celular, lá será preciso entrar de novo.
          </p>
          <div className="flex justify-end">
            <BotaoPrimario type="button" name="fechar-troca-senha" onClick={aoFechar} autoFocus>
              Fechar
            </BotaoPrimario>
          </div>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={(e) => void salvar(e)} noValidate>
          <InputPadrao
            rotulo="Senha atual"
            name="senhaAtual"
            id="troca-senha-atual"
            type={tipo}
            autoComplete="current-password"
            obrigatorio
            autoFocus
            value={senhaAtual}
            onChange={(e) => setSenhaAtual(e.target.value)}
            mensagemDeErro={erros.atual}
          />
          <InputPadrao
            rotulo="Nova senha"
            name="senhaNova"
            id="troca-senha-nova"
            type={tipo}
            autoComplete="new-password"
            obrigatorio
            value={senhaNova}
            onChange={(e) => setSenhaNova(e.target.value)}
            mensagemDeErro={erros.nova}
          />
          <InputPadrao
            rotulo="Repita a nova senha"
            name="senhaNovaConfirmacao"
            id="troca-senha-confirmacao"
            type={tipo}
            autoComplete="new-password"
            obrigatorio
            value={confirmacao}
            onChange={(e) => setConfirmacao(e.target.value)}
            mensagemDeErro={erros.confirmacao}
          />
          <p className="text-xs text-muted-foreground">Pelo menos {TAMANHO_MINIMO} caracteres. Não use uma senha que você usa em outro lugar.</p>
          <div className="flex items-center gap-2">
            <input id="troca-senha-mostrar" name="mostrarSenhas" type="checkbox" className="size-4" checked={mostrar} onChange={(e) => setMostrar(e.target.checked)} />
            <label htmlFor="troca-senha-mostrar" className="text-sm">
              Mostrar as senhas
            </label>
          </div>
          {erros.geral && (
            <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
              {erros.geral}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" name="cancelar-troca-senha" onClick={aoFechar} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" name="confirmar-troca-senha" disabled={salvando}>
              {salvando ? 'Trocando...' : 'Trocar senha'}
            </BotaoPrimario>
          </div>
        </form>
      )}
    </Modal>
  )
}
