/**
 * Leitura por coletor (de dedo, de mão ou o embutido no aparelho) nas telas do app.
 *
 *  - `useOuvirLeitor`: recebe o código mesmo com o foco fora do campo de leitura. Se a rajada do
 *    leitor cair num campo de quantidade, o valor que estava lá volta e o código vale como leitura.
 *  - `useLeituraColetor`: põe as leituras em fila (nenhuma se perde enquanto o servidor responde),
 *    dá o retorno por som e guarda os erros até a pessoa tocar em "Entendi".
 *
 * Marcas usadas nos campos:
 *  - `data-leitura-principal`: o campo de leitura da tela (o formulário dele registra a leitura);
 *  - `data-recebe-leitura`: campo que recebe o código para si (ex.: a área de expedição).
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { EVENTO_LEITURA_COLETOR, type DetalheLeituraColetor } from '@/lib/coletor-app'
import { leituraFoiDigitada } from '@/lib/missoes-separacao'
import { avisarLeitura } from '@/lib/som-leitura'

export type OrigemDaLeitura = 'teclado' | 'app'

/** Teclas mais espaçadas que isto não são do mesmo código (o leitor manda em rajada). */
const PAUSA_ENTRE_TECLAS_MS = 300
/** O mesmo código em menos que isto, e pelo outro caminho (teclado e aviso do app), é a mesma leitura. */
const LEITURA_REPETIDA_MS = 350

const TIPOS_DE_TEXTO = ['text', 'search', 'tel', 'number', '']

/** A rajada num campo comum é um código? (Quantidade digitada depressa tem poucos números.) */
export function pareceCodigoLido(texto: string, intervalos: readonly number[]): boolean {
  if (leituraFoiDigitada(intervalos, false)) return false
  return texto.length >= 6 || (texto.length >= 4 && /[^\d.,]/.test(texto))
}

function campoComum(alvo: HTMLElement | null): HTMLInputElement | HTMLTextAreaElement | null {
  if (alvo instanceof HTMLTextAreaElement) return alvo
  return alvo instanceof HTMLInputElement && TIPOS_DE_TEXTO.includes(alvo.type) ? alvo : null
}

/** Escreve no campo pelo caminho original, para o React perceber. */
function devolverValor(campo: HTMLInputElement | HTMLTextAreaElement, valor: string) {
  const prototipo = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototipo, 'value')?.set?.call(campo, valor)
  campo.dispatchEvent(new Event('input', { bubbles: true }))
}

export function useOuvirLeitor(ativo: boolean, aoLer: (valor: string, digitado: boolean, origem: OrigemDaLeitura) => void) {
  const aoLerRef = useRef(aoLer)
  useEffect(() => {
    aoLerRef.current = aoLer
  })

  useEffect(() => {
    if (!ativo) return
    let lido = ''
    let marcas: number[] = []
    let campo: HTMLInputElement | HTMLTextAreaElement | null = null
    let valorAntes = ''
    /** O código começou no campo de leitura, que saiu da tela (ou perdeu o foco) no meio da rajada. */
    let cortado = false
    let noPrincipal = false
    const limpar = () => {
      lido = ''
      marcas = []
      campo = null
      cortado = false
      noPrincipal = false
    }

    const aoTeclar = (e: KeyboardEvent) => {
      const alvo = e.target instanceof HTMLElement ? e.target : null
      if (alvo?.closest('[data-recebe-leitura]') || alvo?.isContentEditable) return limpar()
      const principal = !!alvo?.closest('[data-leitura-principal]')
      const comum = campoComum(alvo)
      // Senha, data, arquivo: nada é lido por cima.
      if (alvo instanceof HTMLInputElement && !comum && !['checkbox', 'radio', 'button', 'submit'].includes(alvo.type)) return limpar()
      if (e.ctrlKey || e.altKey || e.metaKey) return
      const agora = performance.now()
      if ((marcas.length && agora - marcas[marcas.length - 1] > PAUSA_ENTRE_TECLAS_MS) || (lido && !noPrincipal && campo !== comum)) limpar()

      // O campo de leitura registra pelo próprio formulário: aqui só se acompanha, caso ele suma no meio do código.
      if (principal) {
        if (!noPrincipal) limpar()
        if (e.key.length !== 1) return limpar()
        noPrincipal = true
        lido += e.key
        marcas.push(agora)
        return
      }
      if (noPrincipal) {
        noPrincipal = false
        cortado = true
        campo = comum
        valorAntes = comum?.value ?? ''
      }

      if (e.key === 'Enter' || e.key === 'Tab') {
        const texto = lido
        const intervalos = marcas.slice(1).map((t, i) => t - marcas[i])
        const doCampo = campo
        const antes = valorAntes
        const ehCodigo = pareceCodigoLido(texto, intervalos) || (cortado && !leituraFoiDigitada(intervalos, false))
        limpar()
        if (doCampo ? !ehCodigo : texto.length < 3) return
        // O Enter do leitor não aperta o botão com o foco nem envia o formulário de outro campo.
        e.preventDefault()
        e.stopPropagation()
        if (doCampo) devolverValor(doCampo, antes)
        aoLerRef.current(texto.trim(), leituraFoiDigitada(intervalos, false), 'teclado')
        return
      }
      if (e.key.length !== 1) return
      if (!lido) {
        campo = comum
        valorAntes = comum?.value ?? ''
      } else if (!comum) {
        e.preventDefault()
      }
      lido += e.key
      marcas.push(agora)
    }

    // App do coletor: a leitura chega direto do leitor, sem teclado e sem depender de foco.
    const aoLerNoApp = (e: Event) => {
      const valor = String((e as CustomEvent<DetalheLeituraColetor>).detail?.valor ?? '').trim()
      if (!valor || document.activeElement?.closest('[data-recebe-leitura]')) return
      e.preventDefault()
      aoLerRef.current(valor, false, 'app')
    }

    document.addEventListener('keydown', aoTeclar, true)
    window.addEventListener(EVENTO_LEITURA_COLETOR, aoLerNoApp, { capture: true })
    return () => {
      document.removeEventListener('keydown', aoTeclar, true)
      window.removeEventListener(EVENTO_LEITURA_COLETOR, aoLerNoApp, { capture: true })
    }
  }, [ativo])
}

/** Janela aberta por cima da tela (confirmação, menu, aviso): a pessoa precisa responder a ela antes de ler. */
const temJanelaAberta = () => !!document.querySelector('[role="dialog"],[role="alertdialog"],[data-janela]')

type Opcoes<T> = {
  /** A tela está esperando leitura. */
  ativo: boolean
  /** Na hora do bipe: guarda junto o que vale para esta leitura (ex.: a quantidade digitada). */
  preparar?: (valor: string) => T
  /** Manda ao servidor. Uma leitura por vez, na ordem. Se falhar, lança um Error com a mensagem para a pessoa. */
  enviar: (valor: string, preparado: T, digitado: boolean) => Promise<void>
}

export function useLeituraColetor<T = undefined>({ ativo, preparar, enviar }: Opcoes<T>) {
  const [pendentes, setPendentes] = useState(0)
  const [erros, setErros] = useState<string[]>([])
  const [certas, setCertas] = useState(0)
  const errosRef = useRef<string[]>([])
  const fila = useRef<{ valor: string; preparado: T; digitado: boolean }[]>([])
  const enviando = useRef(false)
  const montada = useRef(true)
  const ultima = useRef<{ valor: string; em: number; origem: OrigemDaLeitura }>({ valor: '', em: -LEITURA_REPETIDA_MS, origem: 'teclado' })
  const opcoes = useRef({ ativo, preparar, enviar })
  useEffect(() => {
    opcoes.current = { ativo, preparar, enviar }
  })
  useEffect(() => {
    montada.current = true
    return () => {
      montada.current = false
    }
  }, [])

  const mudarErros = useCallback((lista: string[]) => {
    errosRef.current = lista
    setErros(lista)
  }, [])

  const escoar = useCallback(async () => {
    if (enviando.current) return
    enviando.current = true
    try {
      while (fila.current.length) {
        const leitura = fila.current[0]
        try {
          await opcoes.current.enviar(leitura.valor, leitura.preparado, leitura.digitado)
          avisarLeitura(true)
          if (montada.current) setCertas((n) => n + 1)
        } catch (falha) {
          avisarLeitura(false)
          if (montada.current) mudarErros([...errosRef.current, falha instanceof Error ? falha.message : 'Leitura não aceita.'])
        }
        fila.current = fila.current.slice(1)
        if (montada.current) setPendentes(fila.current.length)
      }
    } finally {
      enviando.current = false
    }
  }, [mudarErros])

  const ler = useCallback(
    (bruto: string, digitado = false, origem: OrigemDaLeitura = 'teclado') => {
      const valor = bruto.trim()
      if (!valor || !opcoes.current.ativo) return
      const em = performance.now()
      const anterior = ultima.current
      ultima.current = { valor, em, origem }
      // Coletor que avisa o app E digita: a mesma leitura chega duas vezes seguidas; vale uma.
      if (anterior.valor === valor && anterior.origem !== origem && em - anterior.em < LEITURA_REPETIDA_MS) return
      if (errosRef.current.length || temJanelaAberta()) {
        avisarLeitura(false)
        return
      }
      fila.current = [...fila.current, { valor, preparado: opcoes.current.preparar?.(valor) as T, digitado }]
      setPendentes(fila.current.length)
      void escoar()
    },
    [escoar]
  )

  useOuvirLeitor(ativo, ler)
  const limparErros = useCallback(() => mudarErros([]), [mudarErros])

  return { ler, pendentes, erros, limparErros, certas }
}

/** Mensagem da falha de uma leitura. Sem resposta, a leitura pode ter entrado: a pessoa confere antes de repetir. */
export function erroDaLeitura(falha: unknown, mensagem: string): Error {
  const semResposta = !(falha as { response?: unknown } | null)?.response
  return new Error(semResposta ? 'Sem resposta do servidor. Confira na tela se esta leitura entrou antes de bipar de novo.' : mensagem)
}
