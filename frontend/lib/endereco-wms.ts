/**
 * Endereço do estoque: LOCAL-RUA-PRÉDIO-NÍVEL-POSIÇÃO (ex.: A-07-12-02-03).
 *
 * - Local: o galpão, 1 ou 2 letras ou números (A, B, G1)
 * - Rua: 2 dígitos (07)
 * - Prédio: 2 dígitos (12)
 * - Nível: 2 dígitos (01 = chão)
 * - Posição: 2 dígitos (03)
 *
 * Cada local tem também três áreas prontas, com código próprio: A-REC (recebimento),
 * A-EXP (expedição, que pode ter vagas: A-EXP-01) e A-AVA (avaria).
 *
 * Os nomes internos das partes (`departamento` = local, `apartamento` = posição) são os que
 * já estão gravados nos dados; na tela aparecem só Local e Posição.
 *
 * Funções puras: usadas pela tela e pela API local (app/api).
 */

export type ParteEnderecoWms = 'departamento' | 'rua' | 'predio' | 'nivel' | 'apartamento'

export const PARTES_ENDERECO_WMS: readonly ParteEnderecoWms[] = [
  'departamento',
  'rua',
  'predio',
  'nivel',
  'apartamento',
]

type RegraParte = {
  rotulo: string
  /** Máximo de caracteres aceitos. */
  max: number
  /** Completa com zeros à esquerda até este tamanho. Ausente = fica como foi digitado. */
  fixo?: number
  /** Aceita letras além de números (só o local). */
  letras?: boolean
  dica: string
}

export const REGRAS_ENDERECO_WMS: Record<ParteEnderecoWms, RegraParte> = {
  departamento: { rotulo: 'Local', max: 2, letras: true, dica: '1 ou 2 letras ou números (ex.: A)' },
  rua: { rotulo: 'Rua', max: 2, fixo: 2, dica: '2 dígitos (ex.: 07)' },
  predio: { rotulo: 'Prédio', max: 2, fixo: 2, dica: '2 dígitos (ex.: 12)' },
  nivel: { rotulo: 'Nível', max: 2, fixo: 2, dica: '2 dígitos (01 = chão)' },
  // Aceita 3 dígitos para as posições que já existiam com número acima de 99.
  apartamento: { rotulo: 'Posição', max: 3, fixo: 2, dica: '2 dígitos (ex.: 03)' },
}

export const FORMATO_ENDERECO_WMS = 'LOCAL-RUA-PRÉDIO-NÍVEL-POSIÇÃO'
export const EXEMPLO_ENDERECO_WMS = 'A-07-12-02-03'

// ─── Áreas prontas de cada local ─────────────────────────────────────────────

export const AREAS_DO_LOCAL = ['recebimento', 'expedicao', 'avaria'] as const
export type AreaDoLocal = (typeof AREAS_DO_LOCAL)[number]

/** Sigla da área no código do endereço (sem acento, para a etiqueta e o leitor). */
export const SIGLA_AREA: Record<AreaDoLocal, string> = { recebimento: 'REC', expedicao: 'EXP', avaria: 'AVA' }

export const ROTULO_AREA: Record<AreaDoLocal, string> = { recebimento: 'Recebimento', expedicao: 'Expedição', avaria: 'Avaria' }

/** Código da área de um local (A-REC) ou de uma vaga da expedição (A-EXP-01). */
export function codigoDaArea(local: string, area: AreaDoLocal, vaga?: string | null): string {
  return [local, SIGLA_AREA[area], ...(vaga ? [vaga] : [])].join('-')
}

/** Número da vaga da expedição com 2 dígitos, ou '' se não for número de 1 a 99. */
export function normalizarVagaExpedicao(valor: unknown): string {
  const digitos = String(valor ?? '').trim()
  if (!/^\d{1,2}$/.test(digitos) || Number(digitos) < 1) return ''
  return digitos.padStart(2, '0')
}

// ─── Partes do código ────────────────────────────────────────────────────────

/** Deixa só o que a parte aceita, no limite dela (usar enquanto digita). */
export function mascaraParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const regra = REGRAS_ENDERECO_WMS[parte]
  const limpo = regra.letras ? String(valor ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '') : String(valor ?? '').replace(/\D/g, '')
  return limpo.slice(0, regra.max)
}

/** Forma final da parte: o local como foi digitado (maiúsculo); as outras com os zeros à esquerda. */
export function normalizarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const limpo = mascaraParteEnderecoWms(parte, valor)
  if (!limpo) return ''
  const regra = REGRAS_ENDERECO_WMS[parte]
  if (regra.letras) return limpo
  return String(Number(limpo)).padStart(regra.fixo ?? 1, '0')
}

/** Mensagem de erro da parte, ou '' se estiver válida. */
export function validarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const regra = REGRAS_ENDERECO_WMS[parte]
  const bruto = String(valor ?? '').trim()
  if (!bruto) return `Informe ${regra.rotulo.toLowerCase()}.`
  if (regra.letras ? !/^[A-Za-z0-9]+$/.test(bruto) : !/^\d+$/.test(bruto)) {
    return regra.letras ? `${regra.rotulo} aceita só letras e números.` : `${regra.rotulo} aceita só números.`
  }
  if (bruto.length > regra.max) return `${regra.rotulo}: ${regra.dica}.`
  return ''
}

export type ComponentesEnderecoWms = Record<ParteEnderecoWms, string>

// ─── Listas e faixas ("1-5, 8") ──────────────────────────────────────────────

export const MAX_VALORES_POR_CAMPO_WMS = 1000

export type ListaInterpretadaWms = { valores: string[]; erro: string }

function ordenarNumerico(valores: string[]): string[] {
  return [...valores].sort((a, b) => Number(a) - Number(b))
}

/**
 * Lê um campo que aceita número, lista e faixa: "7", "1, 3, 5", "1-5", "1-3, 8 10-12".
 * Devolve os valores normalizados, sem repetição e em ordem.
 */
export function interpretarListaWms(parte: ParteEnderecoWms, texto: string): ListaInterpretadaWms {
  const regra = REGRAS_ENDERECO_WMS[parte]
  const tokens = String(texto ?? '')
    .split(/[,;\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
  if (!tokens.length) return { valores: [], erro: `Informe ${regra.rotulo.toLowerCase()}.` }
  const valores = new Set<string>()
  for (const token of tokens) {
    const faixa = token.match(/^(\d+)\s*(?:-|a|até|\.\.)\s*(\d+)$/i)
    if (faixa) {
      const [, ini, fim] = faixa
      const erro = validarParteEnderecoWms(parte, ini) || validarParteEnderecoWms(parte, fim)
      if (erro) return { valores: [], erro }
      if (Number(fim) < Number(ini)) {
        return { valores: [], erro: `${regra.rotulo}: em “${token}” o final é menor que o início.` }
      }
      for (let v = Number(ini); v <= Number(fim); v++) {
        valores.add(normalizarParteEnderecoWms(parte, String(v)))
        if (valores.size > MAX_VALORES_POR_CAMPO_WMS) {
          return { valores: [], erro: `${regra.rotulo}: no máximo ${MAX_VALORES_POR_CAMPO_WMS} valores.` }
        }
      }
      continue
    }
    if (!/^\d+$/.test(token)) {
      return { valores: [], erro: `${regra.rotulo}: “${token}” não é número nem faixa (ex.: 1-5).` }
    }
    const erro = validarParteEnderecoWms(parte, token)
    if (erro) return { valores: [], erro }
    valores.add(normalizarParteEnderecoWms(parte, token))
  }
  return { valores: ordenarNumerico([...valores]), erro: '' }
}

/** Resumo curto de uma lista: "1, 2, 3 … 10". */
export function resumirListaWms(valores: string[], max = 6): string {
  if (valores.length <= max) return valores.join(', ')
  return `${valores.slice(0, max - 1).join(', ')} … ${valores[valores.length - 1]}`
}

export type ErroLinhaCodigoWms = { linha: number; texto: string; erro: string }

/**
 * Lê vários códigos colados, um por linha. Aceita "A-07-12-02-03", "A 07 12 2 03"
 * ou colunas copiadas de planilha (tab). Devolve códigos válidos e erros por linha.
 */
export function interpretarCodigosWms(texto: string): {
  codigos: string[]
  erros: ErroLinhaCodigoWms[]
} {
  const codigos = new Set<string>()
  const erros: ErroLinhaCodigoWms[] = []
  String(texto ?? '')
    .split(/\r?\n/)
    .forEach((bruto, indice) => {
      const linha = bruto.trim()
      if (!linha) return
      const partes = linha.split(/[\s\-./;,|]+/).filter(Boolean)
      if (partes.length !== PARTES_ENDERECO_WMS.length) {
        erros.push({
          linha: indice + 1,
          texto: linha,
          erro: `Precisa de 5 partes (local, rua, prédio, nível, posição); veio ${partes.length}.`,
        })
        return
      }
      const problema = PARTES_ENDERECO_WMS.map((p, i) => validarParteEnderecoWms(p, partes[i])).find(Boolean)
      if (problema) {
        erros.push({ linha: indice + 1, texto: linha, erro: problema })
        return
      }
      codigos.add(PARTES_ENDERECO_WMS.map((p, i) => normalizarParteEnderecoWms(p, partes[i])).join('-'))
    })
  return { codigos: [...codigos], erros }
}

export function segmentosCodigoEnderecoWms(codigo: string): ComponentesEnderecoWms | null {
  const partes = String(codigo ?? '').trim().split('-')
  if (partes.length !== PARTES_ENDERECO_WMS.length) return null
  if (PARTES_ENDERECO_WMS.some((p, i) => validarParteEnderecoWms(p, partes[i]))) return null
  const [departamento, rua, predio, nivel, apartamento] = partes
  return { departamento, rua, predio, nivel, apartamento }
}

/** Endereço de 5 partes com os zeros no lugar (A-7-12-2-3 = A-07-12-02-03). Outro código volta como veio. */
export function completarCodigoEnderecoWms(codigo: string): string {
  const partes = segmentosCodigoEnderecoWms(codigo)
  return partes ? PARTES_ENDERECO_WMS.map((p) => normalizarParteEnderecoWms(p, partes[p])).join('-') : codigo
}

export type DadosDetalheEnderecoWms = Partial<ComponentesEnderecoWms> & {
  codigoCompleto?: string
}

export type DetalheEnderecoWms = {
  codigo: string
  caminho: string
}

export function montarDetalheEnderecoWms(dados: DadosDetalheEnderecoWms): DetalheEnderecoWms | null {
  const doCodigo = dados.codigoCompleto ? segmentosCodigoEnderecoWms(dados.codigoCompleto) : null
  const partes = Object.fromEntries(
    PARTES_ENDERECO_WMS.map((p) => [p, String(dados[p] || doCodigo?.[p] || '').trim()])
  ) as ComponentesEnderecoWms
  const codigo =
    dados.codigoCompleto?.trim() ||
    (PARTES_ENDERECO_WMS.every((p) => partes[p]) ? PARTES_ENDERECO_WMS.map((p) => partes[p]).join('-') : '')
  if (!codigo) return null
  return {
    codigo,
    caminho: PARTES_ENDERECO_WMS.filter((p) => partes[p])
      .map((p) => `${REGRAS_ENDERECO_WMS[p].rotulo} ${partes[p]}`)
      .join(' · '),
  }
}
