/**
 * Ponte com o aplicativo Android do coletor (pasta coletor-android/ do repositório).
 *
 * O app mostra as telas do sistema e entrega a leitura do leitor embutido direto à página,
 * sem passar pelo teclado: dispara o evento `leitura-coletor` na janela, com o código lido.
 *   - a tela que sabe tratar a leitura (ex.: Minha missão) escuta o evento e o marca como tratado;
 *   - se nenhuma tela tratar, a leitura é escrita no campo que estiver com o foco e o
 *     formulário dele é enviado — como se o leitor tivesse digitado e dado Enter.
 * No navegador comum (sem o app) nada disto acontece e as telas seguem como sempre.
 */

export const EVENTO_LEITURA_COLETOR = 'leitura-coletor'

export type DetalheLeituraColetor = { valor: string }

/** O que o app Android oferece à página (objeto `ColetorApp` na janela). */
type PonteColetor = {
  /** Bipe e vibração do próprio aparelho: certa (curto) ou errada (longo). */
  avisar?: (certa: boolean) => void
  versao?: () => string
  /** Identificação do aparelho, em JSON: { id, modelo, android, versao, codigo }. */
  aparelho?: () => string
  /** Convocação com a tela apagada ou o app em segundo plano: aviso do próprio Android. */
  convocar?: (titulo: string, texto: string) => void
  /** Operador disponível ou em missão: o app segue acordado mesmo fora da tela. */
  manterAtivo?: (ativo: boolean) => void
}

function ponte(): PonteColetor | null {
  if (typeof window === 'undefined') return null
  return (window as unknown as { ColetorApp?: PonteColetor }).ColetorApp ?? null
}

/** A página está aberta dentro do app do coletor? */
export function noAppDoColetor(): boolean {
  return !!ponte()
}

const CHAVE_MODO_COLETOR = 'modo-coletor'

/**
 * Modo coletor: o sistema mostra só a logística, com a casca feita para celular.
 * Vale dentro do app Android e também num navegador em que o modo foi ligado à mão
 * (endereço com ?coletor=1; ?coletor=0 desliga) — útil para ver no computador ou num celular comum.
 */
export function modoColetor(): boolean {
  if (typeof window === 'undefined') return false
  if (ponte()) return true
  if (/\bColetorApp\//.test(window.navigator.userAgent)) return true
  try {
    return window.localStorage.getItem(CHAVE_MODO_COLETOR) === '1'
  } catch {
    return false
  }
}

/** Lê ?coletor=1 / ?coletor=0 do endereço e guarda a escolha neste navegador. */
export function aplicarModoColetorDoEndereco() {
  if (typeof window === 'undefined') return
  const pedido = new URLSearchParams(window.location.search).get('coletor')
  if (pedido !== '1' && pedido !== '0') return
  try {
    if (pedido === '1') window.localStorage.setItem(CHAVE_MODO_COLETOR, '1')
    else window.localStorage.removeItem(CHAVE_MODO_COLETOR)
  } catch {
    // navegador sem armazenamento: o modo vale só dentro do app
  }
}

const CHAVE_TEMA_COLETOR = 'coletor-tema'

/** Tema do coletor: é do aparelho (não do cadastro da pessoa) e começa claro, que lê melhor no galpão. */
export function temaDoColetor(): 'claro' | 'escuro' {
  try {
    return window.localStorage.getItem(CHAVE_TEMA_COLETOR) === 'escuro' ? 'escuro' : 'claro'
  } catch {
    return 'claro'
  }
}

export function guardarTemaDoColetor(tema: 'claro' | 'escuro') {
  try {
    window.localStorage.setItem(CHAVE_TEMA_COLETOR, tema)
  } catch {
    // sem armazenamento: vale até recarregar
  }
}

const CHAVE_ATIVIDADE = 'coletor-ultima-atividade'
/** Aparelho parado por mais que isto: é outro turno, pede o login de novo. */
export const TURNO_PARADO_MS = 8 * 60 * 60 * 1000

export function marcarAtividadeDoColetor(agora = Date.now()) {
  try {
    window.localStorage.setItem(CHAVE_ATIVIDADE, String(agora))
  } catch {
    // sem armazenamento: a troca de turno não é conferida
  }
}

/** Passou um turno inteiro sem ninguém tocar no aparelho? (Sem registro anterior, não.) */
export function turnoVencido(agora = Date.now()): boolean {
  try {
    const ultima = Number(window.localStorage.getItem(CHAVE_ATIVIDADE))
    return Number.isFinite(ultima) && ultima > 0 && agora - ultima > TURNO_PARADO_MS
  } catch {
    return false
  }
}

/**
 * Campo de leitura da tela (código, bipe, leitura): recebe a leitura do app quando nada está com o foco,
 * para o operador não precisar tocar no campo antes de bipar.
 */
export function campoPrincipalDeLeitura(raiz: ParentNode = document): HTMLInputElement | null {
  const candidatos = raiz.querySelectorAll<HTMLInputElement>(
    'main input[data-leitura-principal], main input[id*="codigo" i], main input[name*="codigo" i], main input[id*="bip" i], main input[name*="bip" i], main input[name*="leitura" i]'
  )
  for (const campo of candidatos) {
    if (campoQueRecebeLeitura(campo) && campo.getClientRects().length > 0) return campo
  }
  return null
}

export const CAMINHO_INICIO_COLETOR = '/coletor'
export const CAMINHO_CONSULTA_COLETOR = '/coletor/consulta'

/** Telas que existem no modo coletor (a logística). Qualquer outra volta para o início do coletor. */
const PREFIXOS_DO_COLETOR = [
  CAMINHO_INICIO_COLETOR,
  '/separacao',
  '/requisicoes',
  '/guardar-mercadorias',
  '/contagens',
  '/estoque',
  '/enderecos-wms',
  '/estrutura-wms',
  '/saldos-endereco',
  '/entregas',
  '/minhas-entregas',
  '/painel-logistica',
  '/totem-retirada',
  '/confirmar-devolucao',
] as const

export function telaDoColetor(caminho: string): boolean {
  return PREFIXOS_DO_COLETOR.some((prefixo) => caminho === prefixo || caminho.startsWith(`${prefixo}/`))
}

/** Pede ao app o bipe/vibração da leitura. Devolve false fora do app (a tela usa o som do navegador). */
export function avisarPeloApp(certa: boolean): boolean {
  const p = ponte()
  if (!p?.avisar) return false
  try {
    p.avisar(certa)
    return true
  } catch {
    return false
  }
}

/** Identificação do aparelho, quando a página está no app (versões antigas do app não informam). */
export function aparelhoDoColetor(): Record<string, unknown> | null {
  const p = ponte()
  if (!p?.aparelho) return null
  try {
    const dados = JSON.parse(p.aparelho()) as unknown
    return dados && typeof dados === 'object' ? (dados as Record<string, unknown>) : null
  } catch {
    return null
  }
}

/** Aviso do Android para uma convocação (toca e acende a tela mesmo com o app fora da frente). */
export function convocarPeloApp(titulo: string, texto: string): boolean {
  const p = ponte()
  if (!p?.convocar) return false
  try {
    p.convocar(titulo, texto)
    return true
  } catch {
    return false
  }
}

/** Pede ao app para seguir acordado (operador disponível ou com missão) ou para descansar. */
export function manterAppAtivo(ativo: boolean) {
  try {
    ponte()?.manterAtivo?.(ativo)
  } catch {
    // app antigo, sem esta função
  }
}

/** Campo de texto que pode receber uma leitura. */
export function campoQueRecebeLeitura(el: Element | null): HTMLInputElement | HTMLTextAreaElement | null {
  if (!el) return null
  if (el instanceof HTMLTextAreaElement) return el.disabled || el.readOnly ? null : el
  if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return null
  return ['text', 'search', 'tel', 'number', ''].includes(el.type) ? el : null
}

/**
 * Escreve a leitura no campo e envia o formulário dele (ou manda um Enter, se não houver
 * formulário). Usa o "setter" original do campo para o React perceber a mudança.
 */
export function escreverLeituraNoCampo(campo: HTMLInputElement | HTMLTextAreaElement, valor: string) {
  const prototipo = campo instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  const setter = Object.getOwnPropertyDescriptor(prototipo, 'value')?.set
  if (setter) setter.call(campo, valor)
  else campo.value = valor
  campo.dispatchEvent(new Event('input', { bubbles: true }))
  // Dá tempo de a tela guardar o valor antes de enviar.
  setTimeout(() => {
    if (campo.form) campo.form.requestSubmit()
    else campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }))
  }, 0)
}
