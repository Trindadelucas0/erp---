/**
 * Retorno da leitura sem olhar a tela: bipe agudo e curto = certa; grave e vibração longa = errada.
 * No app do coletor o bipe e a vibração são do próprio aparelho.
 */
import { avisarPeloApp } from '@/lib/coletor-app'

let audio: AudioContext | null = null

/** O navegador só libera som depois de um gesto da pessoa: chamar no toque ou na tecla. */
export function prepararSomDaLeitura() {
  if (audio || typeof window === 'undefined') return
  try {
    audio = new AudioContext()
  } catch {
    audio = null
  }
}

export function avisarLeitura(certa: boolean) {
  if (avisarPeloApp(certa)) return
  try {
    navigator.vibrate?.(certa ? [60] : [500])
  } catch {
    /* sem vibração */
  }
  prepararSomDaLeitura()
  if (!audio) return
  try {
    void audio.resume()
    const osc = audio.createOscillator()
    const ganho = audio.createGain()
    osc.frequency.value = certa ? 1320 : 220
    ganho.gain.value = 0.2
    osc.connect(ganho).connect(audio.destination)
    osc.start()
    osc.stop(audio.currentTime + (certa ? 0.08 : 0.45))
  } catch {
    /* sem som */
  }
}
