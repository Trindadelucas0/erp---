'use client'

/**
 * Link do painel do cliente (TV da loja). O link abre sem login: quem tem o endereço vê o
 * número e o nome curto dos pedidos de balcão. Gerar outro link derruba o anterior.
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { classesCampo } from '@/components/ui/classes-campo'
import { mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { linkDoPainel } from '@/lib/painel-cliente'

export function CardPainelCliente() {
  const [token, setToken] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [confirmando, setConfirmando] = useState(false)

  useEffect(() => {
    clienteHttp
      .get<{ token: string | null }>('/logistica/painel-cliente')
      .then(({ data }) => setToken(data.token))
      .catch((falha) => setErro(mensagemDeErroApi(falha, 'Não foi possível ler o link do painel.')))
      .finally(() => setCarregando(false))
  }, [])

  const link = token && typeof window !== 'undefined' ? linkDoPainel(window.location.origin, token) : ''

  async function gerar() {
    setConfirmando(false)
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ token: string }>('/logistica/painel-cliente', {})
      setMensagem(token ? 'Link novo gerado. O anterior parou de funcionar: abra o novo na TV.' : 'Link gerado. Abra este endereço no navegador da TV.')
      setToken(data.token)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível gerar o link do painel.'))
    } finally {
      setOcupado(false)
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link)
      setMensagem('Link copiado.')
    } catch {
      setMensagem('Não deu para copiar sozinho: selecione o endereço e copie.')
    }
  }

  return (
    <CardPadrao
      titulo="Painel do cliente (TV)"
      descricao="Tela para a televisão da loja: o cliente acompanha o pedido (Na fila, Em separação, Em conferência, Separado) e é chamado com som quando fica pronto. Abre sem login, pelo endereço abaixo."
    >
      {erro && (
        <p role="alert" className="mb-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      {mensagem && (
        <p role="status" className="mb-2 text-sm text-emerald-700 dark:text-emerald-400">
          {mensagem}
        </p>
      )}
      {carregando ? (
        <p className="text-sm text-muted-foreground">Carregando…</p>
      ) : token ? (
        <div className="space-y-2">
          <label htmlFor="link-painel-cliente" className="text-sm font-medium">
            Endereço do painel
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input id="link-painel-cliente" name="link-painel-cliente" readOnly value={link} onFocus={(e) => e.currentTarget.select()} className={`${classesCampo} min-w-0 flex-1 basis-80`} />
            <Button type="button" variant="outline" size="sm" onClick={() => void copiar()}>
              Copiar link
            </Button>
            <Button type="button" size="sm" onClick={() => window.open(link, '_blank', 'noopener')}>
              Abrir painel
            </Button>
            <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => setConfirmando(true)}>
              Gerar novo link
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Na TV, abra o endereço e escolha “Iniciar painel com som”. Quem tiver este endereço vê o número e o nome curto dos pedidos; se ele vazar, gere um novo.
          </p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">O painel ainda não tem link.</p>
          <Button type="button" size="sm" disabled={ocupado} onClick={() => void gerar()}>
            Gerar link do painel
          </Button>
        </div>
      )}

      <ModalConfirmacao
        aberto={confirmando}
        aoCancelar={() => setConfirmando(false)}
        aoConfirmar={() => void gerar()}
        titulo="Gerar um novo link do painel?"
        mensagem="O link atual para de funcionar na hora: a TV que estiver com ele aberto mostra um aviso e precisa abrir o link novo."
        textoConfirmar="Gerar novo link"
        textoCancelar="Cancelar"
      />
    </CardPadrao>
  )
}
