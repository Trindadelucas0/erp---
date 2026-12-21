'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { fraseDeChamada, type PedidoPainel } from '@/lib/painel-cliente'

/** Tempo que cada chamada fica em destaque na TV. */
const DURACAO_CHAMADA_MS = 9000

type JanelaComAudio = Window & { webkitAudioContext?: typeof AudioContext }

/** Três notas subindo (ding-dong-ding), geradas na hora: não depende de arquivo de som. */
function tocarAviso(contexto: AudioContext) {
  const inicio = contexto.currentTime + 0.05
  ;[659.25, 830.61, 987.77].forEach((frequencia, i) => {
    const quando = inicio + i * 0.32
    const oscilador = contexto.createOscillator()
    const volume = contexto.createGain()
    oscilador.type = 'sine'
    oscilador.frequency.value = frequencia
    volume.gain.setValueAtTime(0.0001, quando)
    volume.gain.exponentialRampToValueAtTime(0.6, quando + 0.03)
    volume.gain.exponentialRampToValueAtTime(0.0001, quando + 0.9)
    oscilador.connect(volume).connect(contexto.destination)
    oscilador.start(quando)
    oscilador.stop(quando + 1)
  })
}

function falar(frase: string) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return
  try {
    const fala = new SpeechSynthesisUtterance(frase)
    fala.lang = 'pt-BR'
    fala.rate = 0.9
    const voz = window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith('pt'))
    if (voz) fala.voice = voz
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(fala)
  } catch {
    // TV sem voz: fica só o aviso sonoro.
  }
}

/**
 * Chamada do pedido na TV: fila de pedidos a chamar, um por vez, com aviso sonoro e voz.
 * O navegador só deixa tocar som depois de um toque na tela: `ligarSom` precisa vir de um clique.
 */
export function useChamadaPainel() {
  const [somLigado, setSomLigado] = useState(false)
  const [chamando, setChamando] = useState<PedidoPainel | null>(null)
  const contexto = useRef<AudioContext | null>(null)
  const fila = useRef<PedidoPainel[]>([])
  const ocupado = useRef(false)
  const somRef = useRef(false)
  const relogio = useRef<ReturnType<typeof setTimeout> | null>(null)

  const proximo = useCallback(() => {
    const pedido = fila.current.shift()
    if (!pedido) {
      ocupado.current = false
      setChamando(null)
      return
    }
    ocupado.current = true
    setChamando(pedido)
    if (somRef.current && contexto.current) {
      try {
        void contexto.current.resume()
        tocarAviso(contexto.current)
      } catch {
        // Sem áudio nesta TV: a chamada continua na tela.
      }
      // A voz entra depois das três notas.
      setTimeout(() => falar(fraseDeChamada(pedido)), 1400)
    }
    relogio.current = setTimeout(proximo, DURACAO_CHAMADA_MS)
  }, [])

  const chamar = useCallback(
    (pedidos: readonly PedidoPainel[]) => {
      if (!pedidos.length) return
      fila.current.push(...pedidos)
      if (!ocupado.current) proximo()
    },
    [proximo]
  )

  /** Liga o som (tem de ser chamado num clique). Devolve false se a TV não tem áudio no navegador. */
  const ligarSom = useCallback((): boolean => {
    try {
      const Classe = window.AudioContext ?? (window as JanelaComAudio).webkitAudioContext
      if (!Classe) return false
      contexto.current ??= new Classe()
      void contexto.current.resume()
      tocarAviso(contexto.current)
      somRef.current = true
      setSomLigado(true)
      return true
    } catch {
      return false
    }
  }, [])

  const desligarSom = useCallback(() => {
    somRef.current = false
    setSomLigado(false)
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])

  useEffect(
    () => () => {
      if (relogio.current) clearTimeout(relogio.current)
      void contexto.current?.close().catch(() => undefined)
    },
    []
  )

  return { somLigado, ligarSom, desligarSom, chamando, chamar }
}
