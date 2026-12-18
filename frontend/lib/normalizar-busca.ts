export function normalizarTermoBusca(termo: string): string {
  return termo
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
}

export type MapaNormalizacao = {
  normalizado: string
  indiceOriginalPorPosicao: number[]
}

export function normalizarComMapa(texto: string): MapaNormalizacao {
  const indiceOriginalPorPosicao: number[] = []
  let normalizado = ''

  for (let i = 0; i < texto.length; i++) {
    const decomposto = texto[i].normalize('NFD')
    for (let j = 0; j < decomposto.length; j++) {
      const caractere = decomposto[j]
      if (/\p{M}/u.test(caractere)) continue
      normalizado += caractere.toLowerCase()
      indiceOriginalPorPosicao.push(i)
    }
  }

  return { normalizado, indiceOriginalPorPosicao }
}

export type SegmentoTextoBusca = {
  texto: string
  destaque: boolean
}

export function segmentarTextoPorTermo(
  texto: string,
  termo: string
): SegmentoTextoBusca[] {
  const termoNormalizado = normalizarTermoBusca(termo)
  if (!termoNormalizado) {
    return [{ texto, destaque: false }]
  }

  const { normalizado, indiceOriginalPorPosicao } = normalizarComMapa(texto)
  const destacados = new Set<number>()

  let buscaAPartirDe = 0
  while (buscaAPartirDe <= normalizado.length - termoNormalizado.length) {
    const indice = normalizado.indexOf(termoNormalizado, buscaAPartirDe)
    if (indice === -1) break
    for (let pos = indice; pos < indice + termoNormalizado.length; pos++) {
      destacados.add(indiceOriginalPorPosicao[pos])
    }
    buscaAPartirDe = indice + 1
  }

  if (destacados.size === 0) {
    return [{ texto, destaque: false }]
  }

  const segmentos: SegmentoTextoBusca[] = []
  let inicio = 0
  while (inicio < texto.length) {
    const destaque = destacados.has(inicio)
    let fim = inicio + 1
    while (fim < texto.length && destacados.has(fim) === destaque) {
      fim++
    }
    segmentos.push({ texto: texto.slice(inicio, fim), destaque })
    inicio = fim
  }

  return segmentos
}

export function somenteDigitos(valor: string): string {
  return valor.replace(/\D/g, '')
}

/** Palavras separadas por espaço (já normalizadas, sem vazios). */
export function tokensBusca(termo: string): string[] {
  return termo
    .trim()
    .split(/\s+/)
    .map((parte) => normalizarTermoBusca(parte))
    .filter(Boolean)
}

/** Um trecho/palavra: substring parcial, ignorando acento e caixa. */
export function textoContemTermo(texto: string, termo: string): boolean {
  const termoNormalizado = normalizarTermoBusca(termo)
  if (!termoNormalizado) return true
  return normalizarTermoBusca(texto).includes(termoNormalizado)
}

/** Como textoContemTermo, mas `9.325` casa `9325` e `6.500K` casa `6500`. */
export function textoContemTermoIgnorandoPontos(texto: string, termo: string): boolean {
  if (textoContemTermo(texto, termo)) return true
  const termoSemPonto = normalizarTermoBusca(termo).replace(/\./g, '')
  if (!termoSemPonto) return true
  return normalizarTermoBusca(texto).replace(/\./g, '').includes(termoSemPonto)
}

/**
 * Regra §7.11 — todas as palavras do termo devem aparecer no texto
 * (AND; ordem irrelevante; trecho parcial).
 */
export function textoContemTodosTermos(texto: string, termo: string): boolean {
  const tokens = tokensBusca(termo)
  if (!tokens.length) return true
  const textoNormalizado = normalizarTermoBusca(texto)
  return tokens.every((token) => textoNormalizado.includes(token))
}

/**
 * Todas as palavras devem bater em pelo menos um dos textos
 * (AND de tokens × OR de campos) — alinhado ao filtro Prisma de catálogo.
 */
export function textosContemTodosTermos(
  textos: Array<string | null | undefined>,
  termo: string
): boolean {
  const tokens = tokensBusca(termo)
  if (!tokens.length) return true
  const normalizados = textos
    .filter((t): t is string => Boolean(t?.trim()))
    .map((t) => normalizarTermoBusca(t))
  if (!normalizados.length) return false
  return tokens.every((token) => normalizados.some((texto) => texto.includes(token)))
}

export type CadastroPessoaFiltravel = {
  nome: string
  nomeFantasia?: string | null
  cpf?: string | null
  cnpj?: string | null
  email?: string | null
  estado?: string | null
  /** Código do cadastro (clientes): a busca só de números acha o código exato. */
  codigo?: number | null
}

export function filtrarCadastroPessoa<T extends CadastroPessoaFiltravel>(
  itens: T[],
  busca: string
): T[] {
  const tokens = tokensBusca(busca)
  if (!tokens.length) return itens

  const digitosBusca = somenteDigitos(busca)
  const soNumero = /^\d+$/.test(busca.trim())
  return itens.filter((item) => {
    if (soNumero && item.codigo && Number(item.codigo) === Number(digitosBusca)) return true
    const camposTexto = [item.nome, item.nomeFantasia, item.email, item.estado]
    if (textosContemTodosTermos(camposTexto, busca)) return true
    // CPF/CNPJ podem estar gravados com máscara (12.345.678/0001-95): compara só os dígitos.
    if (digitosBusca.length >= 3) {
      if (item.cpf && somenteDigitos(item.cpf).includes(digitosBusca)) return true
      if (item.cnpj && somenteDigitos(item.cnpj).includes(digitosBusca)) return true
    }
    return false
  })
}

