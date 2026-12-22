'use client'

import { useState } from 'react'
import { ConteudoVisualizacaoNota, type VisualizacaoNota } from '@/components/entrada-notas/conteudo-visualizacao-nota'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { dispararDownloadArquivo } from '@/lib/disparar-download-arquivo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

/** Botões "Ver nota" e "Baixar XML", com a janela da nota. */
export function DocumentoDaNota({ id, chave, aoFalhar }: { id: string; chave: string; aoFalhar: (mensagem: string) => void }) {
  const [ocupado, setOcupado] = useState<'ver' | 'xml' | null>(null)
  const [visualizacao, setVisualizacao] = useState<VisualizacaoNota | null>(null)

  async function executar(qual: 'ver' | 'xml', acao: () => Promise<void>, falha: string) {
    setOcupado(qual)
    aoFalhar('')
    try {
      await acao()
    } catch (e) {
      aoFalhar(extrairMensagemApi(e, falha))
    } finally {
      setOcupado(null)
    }
  }

  const ver = () =>
    executar(
      'ver',
      async () => {
        const { data } = await clienteHttp.get<{ visualizacao: VisualizacaoNota }>(`/focus-nfe/nfe-recebidas/${id}/xml`, { params: { modo: 'visualizar' } })
        setVisualizacao(data.visualizacao)
      },
      'Não foi possível abrir a nota.'
    )

  const baixar = () =>
    executar(
      'xml',
      async () => {
        const { data } = await clienteHttp.get<string>(`/focus-nfe/nfe-recebidas/${id}/xml`, { responseType: 'text', transformResponse: [(d) => d] })
        dispararDownloadArquivo(new Blob([data], { type: 'application/xml' }), `${chave || id}.xml`)
      },
      'Não foi possível baixar o XML.'
    )

  const botaoXml = (
    <Button type="button" variant="outline" size="lg" disabled={ocupado !== null} onClick={() => void baixar()}>
      {ocupado === 'xml' ? 'Baixando…' : 'Baixar XML'}
    </Button>
  )

  return (
    <>
      <Button type="button" variant="outline" size="lg" name="ver-nota" disabled={ocupado !== null} onClick={() => void ver()}>
        {ocupado === 'ver' ? 'Abrindo…' : 'Ver nota'}
      </Button>
      {botaoXml}
      <Modal
        aberto={!!visualizacao}
        aoFechar={() => setVisualizacao(null)}
        titulo="Nota do fornecedor"
        largura="5xl"
        alturaMinimaConteudo="md"
        rodape={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="lg" onClick={() => setVisualizacao(null)}>
              Fechar
            </Button>
            {botaoXml}
          </div>
        }
      >
        {visualizacao && <ConteudoVisualizacaoNota visualizacao={visualizacao} />}
      </Modal>
    </>
  )
}
