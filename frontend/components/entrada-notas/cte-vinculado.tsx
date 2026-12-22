'use client'

import { useState } from 'react'
import { Truck } from 'lucide-react'
import { ConteudoVisualizacaoNota, type VisualizacaoNota } from '@/components/entrada-notas/conteudo-visualizacao-nota'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { dispararDownloadArquivo } from '@/lib/disparar-download-arquivo'
import type { CteVinculado } from '@/lib/entrada-notas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

/** Selo "CT-e vinculado" da nota: ao clicar, abre o CT-e. */
export function SeloCteVinculado({ notaId, cte }: { notaId: string; cte: CteVinculado }) {
  const [abrindo, setAbrindo] = useState(false)
  const [erro, setErro] = useState('')
  const [aberto, setAberto] = useState<{ visualizacao: VisualizacaoNota; xml: string } | null>(null)

  async function abrir() {
    setAbrindo(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ visualizacao: VisualizacaoNota; xml: string }>(`/entrada-notas/${notaId}/ctes/${cte.id}`)
      setAberto(data)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível abrir o CT-e.'))
    } finally {
      setAbrindo(false)
    }
  }

  return (
    <>
      <button
        type="button"
        name={`abrir-cte-${cte.numero}`}
        disabled={abrindo}
        onClick={() => void abrir()}
        className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-md border border-emerald-600/50 bg-emerald-500/15 px-2.5 text-xs font-medium text-emerald-800 underline underline-offset-2 hover:bg-emerald-500/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring dark:text-emerald-300"
      >
        <Truck aria-hidden className="size-4 shrink-0" />
        {abrindo ? 'Abrindo CT-e…' : `CT-e ${cte.numero} vinculado`}
      </button>
      {erro && (
        <span role="alert" className="text-xs text-destructive">
          {erro}
        </span>
      )}
      <Modal
        aberto={!!aberto}
        aoFechar={() => setAberto(null)}
        titulo="CT-e do frete"
        largura="3xl"
        rodape={
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="lg" onClick={() => setAberto(null)}>
              Fechar
            </Button>
            <Button
              type="button"
              variant="outline"
              size="lg"
              name="baixar-xml-cte"
              onClick={() => aberto && dispararDownloadArquivo(new Blob([aberto.xml], { type: 'application/xml' }), `${aberto.visualizacao.chaveNfe ?? cte.numero}.xml`)}
            >
              Baixar XML do CT-e
            </Button>
          </div>
        }
      >
        {aberto && <ConteudoVisualizacaoNota visualizacao={aberto.visualizacao} />}
      </Modal>
    </>
  )
}
