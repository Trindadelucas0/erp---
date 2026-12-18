'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { telefoneWhatsApp } from '@/lib/compartilhar-orcamento'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export function CompartilharLinkOrcamento({ id, telefone, desabilitarGeracao }: {
  id: string
  telefone: string
  desabilitarGeracao: boolean
}) {
  const [link, setLink] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  const numero = telefoneWhatsApp(telefone)
  const rota = `/orcamentos/${id}/link-cliente`

  async function atualizar(acao: 'gerar' | 'revogar') {
    const pergunta = acao === 'gerar'
      ? 'Gerar um link para o orçamento salvo? Isso invalida qualquer link anterior.'
      : 'Revogar o link de acesso do cliente?'
    if (!window.confirm(pergunta)) return
    setOcupado(true)
    setAviso('')
    try {
      if (acao === 'gerar') {
        const { data } = await clienteHttp.post<{ caminho: string }>(rota)
        setLink(new URL(data.caminho, window.location.origin).href)
        setAviso('Link gerado.')
      } else {
        await clienteHttp.delete(rota)
        setLink('')
        setAviso('Link revogado.')
      }
    } catch (erro) {
      setAviso(extrairMensagemApi(erro, 'Não foi possível atualizar o link.'))
    } finally {
      setOcupado(false)
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(link)
      setAviso('Link copiado.')
    } catch {
      setAviso('Selecione o endereço e copie manualmente.')
    }
  }

  return (
    <section className="space-y-3 rounded-md border p-4 print:hidden" aria-labelledby="link-publico-orcamento">
      <h2 id="link-publico-orcamento" className="font-medium">Link do cliente</h2>
      <p className="text-sm text-muted-foreground">O link abre o orçamento salvo e expira em até sete dias, ou antes se a proposta vencer.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={ocupado || desabilitarGeracao} onClick={() => void atualizar('gerar')}>Gerar link</Button>
        <Button type="button" variant="outline" disabled={ocupado} onClick={() => void atualizar('revogar')}>Revogar link</Button>
      </div>
      {link && (
        <div className="space-y-2">
          <label htmlFor="endereco-link-cliente" className="block text-sm">Endereço para compartilhar</label>
          <input id="endereco-link-cliente" className="w-full rounded border bg-background p-2 text-sm" value={link} readOnly
            onFocus={(evento) => evento.currentTarget.select()} />
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" disabled={ocupado} onClick={() => void copiar()}>Copiar link</Button>
            {numero && !ocupado && <Button asChild variant="outline">
              <a href={`https://wa.me/${numero}?text=${encodeURIComponent(`Segue o link do seu orçamento: ${link}`)}`}
                target="_blank" rel="noopener noreferrer">Abrir WhatsApp</a>
            </Button>}
          </div>
          {/^(?:http:\/\/)?(?:localhost|127\.0\.0\.1)(?::|\/)/.test(link) && (
            <p className="text-sm text-muted-foreground">Este endereço local só funciona neste computador.</p>
          )}
        </div>
      )}
      {aviso && <p role="status" className="text-sm">{aviso}</p>}
    </section>
  )
}
