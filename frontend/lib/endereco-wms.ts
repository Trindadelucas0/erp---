/**
 * Endereçamento WMS: DEPARTAMENTO-RUA-PRÉDIO-NÍVEL-APARTAMENTO (ex.: 14-7-41-0-203).
 *
 * - Departamento: 2 dígitos (13, 05)
 * - Rua: até 2 dígitos (7, 16)
 * - Prédio: até 2 dígitos (4, 41)
 * - Nível: 1 dígito (0 a 9)
 * - Apartamento: 3 dígitos (203)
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
  /** Máximo de dígitos aceitos. */
  max: number
  /** Quantidade fixa (completa com zeros à esquerda). Ausente = sem zeros à esquerda. */
  fixo?: number
  dica: string
}

export const REGRAS_ENDERECO_WMS: Record<ParteEnderecoWms, RegraParte> = {
  departamento: { rotulo: 'Departamento', max: 2, fixo: 2, dica: '2 dígitos (ex.: 14)' },
  rua: { rotulo: 'Rua', max: 2, dica: 'até 2 dígitos (ex.: 7)' },
  predio: { rotulo: 'Prédio', max: 2, dica: 'até 2 dígitos (ex.: 41)' },
  nivel: { rotulo: 'Nível', max: 1, dica: '1 dígito (ex.: 0)' },
  apartamento: { rotulo: 'Apartamento', max: 3, fixo: 3, dica: '3 dígitos (ex.: 203)' },
}

export const FORMATO_ENDERECO_WMS = 'DEP-RUA-PRÉDIO-NÍVEL-APTO'
export const EXEMPLO_ENDERECO_WMS = '14-7-41-0-203'

/** Deixa só dígitos, no limite da parte (usar enquanto digita). */
export function mascaraParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  return String(valor ?? '').replace(/\D/g, '').slice(0, REGRAS_ENDERECO_WMS[parte].max)
}

/** Forma final da parte: completa zeros (dep/apto) ou tira zeros à esquerda (rua/prédio). */
export function normalizarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const digitos = mascaraParteEnderecoWms(parte, valor)
  if (!digitos) return ''
  const regra = REGRAS_ENDERECO_WMS[parte]
  if (regra.fixo) return digitos.padStart(regra.fixo, '0')
  return String(Number(digitos))
}

/** Mensagem de erro da parte, ou '' se estiver válida. */
export function validarParteEnderecoWms(parte: ParteEnderecoWms, valor: string): string {
  const regra = REGRAS_ENDERECO_WMS[parte]
  const bruto = String(valor ?? '').trim()
  if (!bruto) return `Informe ${regra.rotulo.toLowerCase()}.`
  if (!/^\d+$/.test(bruto)) return `${regra.rotulo} aceita só números.`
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
 * Lê vários códigos colados, um por linha. Aceita "14-7-41-0-203", "14 7 41 0 203"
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
          erro: `Precisa de 5 partes (dep, rua, prédio, nível, apto); veio ${partes.length}.`,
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

export function montarCodigoEnderecoWms(c: ComponentesEnderecoWms): string | null {
  const partes = PARTES_ENDERECO_WMS.map((p) => normalizarParteEnderecoWms(p, c[p]))
  if (partes.some((p) => !p)) return null
  return partes.join('-')
}

export function segmentosCodigoEnderecoWms(codigo: string): ComponentesEnderecoWms | null {
  const partes = String(codigo ?? '').trim().split('-')
  if (partes.length !== PARTES_ENDERECO_WMS.length) return null
  if (partes.some((p) => !/^\d+$/.test(p))) return null
  const [departamento, rua, predio, nivel, apartamento] = partes
  return { departamento, rua, predio, nivel, apartamento }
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
