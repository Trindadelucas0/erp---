'use client'

import { useEffect, useRef, useState, type PointerEvent as EventoPonteiro } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ImagePlus, Loader2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import {
  LADO_MAXIMO_PRINCIPAL_PX,
  ZOOM_MAXIMO_RECORTE,
  ajustarRecorte,
  carregarImagemDeArquivo,
  comprimirFotoRecortada,
  formatarTamanho,
  recorteCentral,
  recorteComZoom,
  validarArquivoDeFoto,
  type RecorteQuadrado,
  type ResultadoCompressaoProduto,
} from '@/lib/comprimir-imagem-produto'
import { resolverUrlUpload } from '@/lib/resolver-url-upload'
import { cn } from '@/lib/utils'

type Props = {
  urlAtual?: string | null
  disabled?: boolean
  aoComprimir: (resultado: ResultadoCompressaoProduto) => void
  aoRemover?: () => void
  /** Avisa quando há um recorte aberto, ainda sem "Usar esta foto" (a tela não pode salvar nem trocar de aba). */
  aoMudarRecorte?: (aberto: boolean) => void
  /** Classes do bloco da miniatura com os botões (o componente rende dois blocos irmãos). */
  classeMiniatura?: string
  /** Classes do bloco de recorte, que só aparece depois de escolher um arquivo. */
  classeRecorte?: string
}

type EmRecorte = { img: HTMLImageElement; largura: number; altura: number; tamanho: number; recorte: RecorteQuadrado }

const LADO_TELA_PX = 480

/**
 * Foto do produto: ao escolher o arquivo abre o recorte quadrado (já centralizado), mostra quanto
 * a foto vai pesar e só então entrega a principal e a miniatura comprimidas.
 */
export function CampoFotoProduto({ urlAtual, disabled, aoComprimir, aoRemover, aoMudarRecorte, classeMiniatura, classeRecorte }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const arrasto = useRef<{ x: number; y: number } | null>(null)
  const [carregando, setCarregando] = useState(false)
  const [emRecorte, setEmRecorte] = useState<EmRecorte | null>(null)
  const [previa, setPrevia] = useState<ResultadoCompressaoProduto | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [feedback, setFeedback] = useState('')
  const [erro, setErro] = useState('')

  const imagemExibida = preview ?? resolverUrlUpload(urlAtual)
  const zoom = emRecorte ? Math.min(emRecorte.largura, emRecorte.altura) / emRecorte.recorte.lado : 1

  const recorteAberto = emRecorte !== null
  const avisarRecorte = useRef(aoMudarRecorte)
  avisarRecorte.current = aoMudarRecorte
  useEffect(() => {
    avisarRecorte.current?.(recorteAberto)
    return () => avisarRecorte.current?.(false)
  }, [recorteAberto])

  // Desenha o recorte na tela e, depois de uma pausa, calcula quanto a foto vai pesar.
  useEffect(() => {
    if (!emRecorte) return
    const ctx = canvasRef.current?.getContext('2d')
    if (ctx) {
      const { img, recorte } = emRecorte
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, LADO_TELA_PX, LADO_TELA_PX)
      ctx.drawImage(img, recorte.x, recorte.y, recorte.lado, recorte.lado, 0, 0, LADO_TELA_PX, LADO_TELA_PX)
    }
    setPrevia(null)
    const espera = setTimeout(() => {
      try {
        setPrevia(comprimirFotoRecortada(emRecorte.img, emRecorte.recorte, emRecorte.tamanho))
      } catch (e) {
        setErro(e instanceof Error ? e.message : 'Erro ao preparar a foto.')
      }
    }, 400)
    return () => clearTimeout(espera)
  }, [emRecorte])

  async function aoSelecionarArquivo(file: File | undefined) {
    if (inputRef.current) inputRef.current.value = ''
    if (!file || disabled) return
    setErro('')
    const problema = validarArquivoDeFoto(file)
    if (problema) return setErro(problema)
    setCarregando(true)
    try {
      const img = await carregarImagemDeArquivo(file)
      const largura = img.naturalWidth
      const altura = img.naturalHeight
      if (!largura || !altura) throw new Error('Não foi possível ler a imagem. Escolha um arquivo JPEG, PNG ou WebP.')
      setEmRecorte({ img, largura, altura, tamanho: file.size, recorte: recorteCentral(largura, altura) })
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao abrir a imagem.')
    } finally {
      setCarregando(false)
    }
  }

  function mudarRecorte(calcular: (atual: EmRecorte) => RecorteQuadrado) {
    setEmRecorte((atual) => (atual ? { ...atual, recorte: ajustarRecorte(calcular(atual), atual.largura, atual.altura) } : atual))
  }

  /** Move o quadrado em frações do próprio lado (botões de seta). */
  function mover(dx: number, dy: number) {
    mudarRecorte((a) => ({ ...a.recorte, x: a.recorte.x + dx * a.recorte.lado * 0.1, y: a.recorte.y + dy * a.recorte.lado * 0.1 }))
  }

  function aoPressionar(evento: EventoPonteiro<HTMLCanvasElement>) {
    arrasto.current = { x: evento.clientX, y: evento.clientY }
    evento.currentTarget.setPointerCapture(evento.pointerId)
  }

  function aoArrastar(evento: EventoPonteiro<HTMLCanvasElement>) {
    const inicio = arrasto.current
    if (!inicio) return
    const largura = evento.currentTarget.getBoundingClientRect().width || 1
    const dx = evento.clientX - inicio.x
    const dy = evento.clientY - inicio.y
    arrasto.current = { x: evento.clientX, y: evento.clientY }
    // Arrastar a foto para a direita mostra o que está à esquerda: o quadrado anda ao contrário.
    mudarRecorte((a) => ({ ...a.recorte, x: a.recorte.x - (dx * a.recorte.lado) / largura, y: a.recorte.y - (dy * a.recorte.lado) / largura }))
  }

  function usarFoto() {
    if (!emRecorte) return
    try {
      const resultado = previa ?? comprimirFotoRecortada(emRecorte.img, emRecorte.recorte, emRecorte.tamanho)
      setPreview(resultado.principal.dataUrl)
      setFeedback(resultado.feedback)
      setEmRecorte(null)
      setPrevia(null)
      aoComprimir(resultado)
    } catch (e) {
      setErro(e instanceof Error ? e.message : 'Erro ao preparar a foto.')
    }
  }

  function remover() {
    setPreview(null)
    setFeedback('')
    setErro('')
    setEmRecorte(null)
    aoRemover?.()
  }

  return (
    <>
      <div className={cn('space-y-2', classeMiniatura)}>
        <label htmlFor="produto-foto-arquivo" className="block text-sm font-medium">
          Foto do produto
        </label>
        <div className="flex size-32 items-center justify-center overflow-hidden rounded-lg border border-border bg-muted/30">
          {imagemExibida ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={imagemExibida} alt="Foto do produto" className="size-full object-cover" />
          ) : (
            <ImagePlus className="size-8 text-muted-foreground" aria-hidden />
          )}
        </div>
        <input
          ref={inputRef}
          id="produto-foto-arquivo"
          name="produto-foto-arquivo"
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          disabled={disabled || carregando}
          onChange={(e) => void aoSelecionarArquivo(e.target.files?.[0])}
        />
        <div className="flex flex-col items-start gap-1">
          <Button
            type="button"
            id="produto-foto-botao"
            name="selecionar-foto-produto"
            variant="outline"
            size="sm"
            disabled={disabled || carregando}
            onClick={() => inputRef.current?.click()}
          >
            {carregando ? (
              <>
                <Loader2 className="mr-1 size-4 animate-spin" aria-hidden />
                Abrindo...
              </>
            ) : imagemExibida ? (
              'Trocar foto'
            ) : (
              'Selecionar foto'
            )}
          </Button>
          {imagemExibida && !disabled && aoRemover && (
            <Button type="button" name="remover-foto-produto" variant="ghost" size="sm" onClick={remover}>
              <Trash2 className="mr-1 size-4" aria-hidden />
              Remover foto
            </Button>
          )}
        </div>
        {feedback && !emRecorte && (
          <p id="produto-foto-resultado" className="text-xs text-muted-foreground" role="status">
            {feedback}
          </p>
        )}
        {erro && (
          <p className="text-xs text-destructive" role="alert">
            {erro}
          </p>
        )}
      </div>

      {emRecorte && (
        <div className={cn('space-y-3 rounded-lg border border-primary/40 bg-muted/20 p-4', classeRecorte)} role="group" aria-label="Recorte da foto" data-recorte-foto>
          <div>
            <p className="text-sm font-medium">Ajuste o recorte da foto (formato quadrado)</p>
            <p className="text-xs text-muted-foreground">
              Já vem centralizado. Arraste a foto, use as setas ou aproxime; depois clique em “Usar esta foto”.
            </p>
          </div>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
            <canvas
              ref={canvasRef}
              width={LADO_TELA_PX}
              height={LADO_TELA_PX}
              className="size-60 shrink-0 cursor-grab touch-none rounded-md border-2 border-primary active:cursor-grabbing"
              aria-label="Prévia do recorte: arraste para escolher a parte da foto"
              onPointerDown={aoPressionar}
              onPointerMove={aoArrastar}
              onPointerUp={() => (arrasto.current = null)}
              onPointerCancel={() => (arrasto.current = null)}
            />
            <div className="min-w-0 flex-1 space-y-3">
              <div>
                <label htmlFor="produto-foto-zoom" className="block text-sm font-medium">
                  Aproximar ({Math.round(zoom * 100)}%)
                </label>
                <input
                  id="produto-foto-zoom"
                  name="produto-foto-zoom"
                  type="range"
                  min={100}
                  max={ZOOM_MAXIMO_RECORTE * 100}
                  step={5}
                  value={Math.round(zoom * 100)}
                  onChange={(e) => {
                    const novoZoom = Number(e.target.value) / 100
                    mudarRecorte((a) => recorteComZoom(a.recorte, novoZoom, a.largura, a.altura))
                  }}
                  className="w-full"
                />
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-xs text-muted-foreground">Mover:</span>
                <Button type="button" variant="outline" size="sm" aria-label="Mover o recorte para a esquerda" onClick={() => mover(-1, 0)}>
                  <ArrowLeft className="size-4" aria-hidden />
                </Button>
                <Button type="button" variant="outline" size="sm" aria-label="Mover o recorte para cima" onClick={() => mover(0, -1)}>
                  <ArrowUp className="size-4" aria-hidden />
                </Button>
                <Button type="button" variant="outline" size="sm" aria-label="Mover o recorte para baixo" onClick={() => mover(0, 1)}>
                  <ArrowDown className="size-4" aria-hidden />
                </Button>
                <Button type="button" variant="outline" size="sm" aria-label="Mover o recorte para a direita" onClick={() => mover(1, 0)}>
                  <ArrowRight className="size-4" aria-hidden />
                </Button>
              </div>
              <dl className="space-y-1 text-sm">
                <div>
                  <dt className="text-xs text-muted-foreground">Foto original</dt>
                  <dd id="produto-foto-original">
                    {emRecorte.largura} × {emRecorte.altura} px · {formatarTamanho(emRecorte.tamanho)}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Vai para o sistema</dt>
                  <dd id="produto-foto-saida" className="font-medium" aria-live="polite">
                    {previa
                      ? `${previa.principal.largura} × ${previa.principal.altura} px · ${formatarTamanho(previa.principal.bytes)} (${
                          emRecorte.recorte.lado > LADO_MAXIMO_PRINCIPAL_PX + 0.5 ? `limitada a ${LADO_MAXIMO_PRINCIPAL_PX} px` : 'resolução mantida'
                        })`
                      : 'Calculando...'}
                  </dd>
                </div>
              </dl>
              <div className="flex flex-wrap gap-2">
                <BotaoPrimario type="button" name="usar-foto-recortada" onClick={usarFoto}>
                  Usar esta foto
                </BotaoPrimario>
                <Button type="button" name="cancelar-recorte-foto" variant="outline" onClick={() => setEmRecorte(null)}>
                  Cancelar
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
