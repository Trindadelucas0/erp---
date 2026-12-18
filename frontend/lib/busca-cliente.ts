/**
 * Busca de cliente do orçamento e do caixa: um campo só, que entende o que foi digitado.
 *
 *  - só números → o cliente com aquele CÓDIGO exato vem primeiro; depois os CNPJ/CPF que
 *    contêm os dígitos (a partir de 3) e os nomes que contêm o número;
 *  - texto → cada trecho digitado precisa aparecer na razão social ou no nome fantasia, em
 *    qualquer ordem, sem diferenciar acento nem maiúscula ("jos jun" acha "Jose da Silva Junior").
 *
 * Ordem: código exato, nome que começa com o primeiro trecho, trechos no começo das palavras,
 * demais nomes e, por último, quem entrou só pelo documento. Empate: ordem alfabética.
 */
import { normalizarComMapa, normalizarTermoBusca, somenteDigitos, tokensBusca, type SegmentoTextoBusca } from '@/lib/normalizar-busca'
import { mascaraDocumento } from '@/lib/documentos'

export type ClienteBuscavel = {
  id: string
  codigo?: number | null
  nome: string
  nomeFantasia?: string | null
  cpf?: string | null
  cnpj?: string | null
  cidade?: string | null
  estado?: string | null
}

export type MotivoBusca = 'codigo' | 'nome' | 'documento'

export type ResultadoBuscaCliente<T> = {
  cliente: T
  /** Por que entrou na lista (o primeiro que valeu, na ordem código → nome → documento). */
  motivo: MotivoBusca
}

const DIGITOS_MINIMOS_DOCUMENTO = 3

/** A busca é só um número (aceita a pontuação de CPF/CNPJ)? */
export function buscaEhNumero(busca: string): boolean {
  const texto = busca.trim()
  return texto !== '' && /^[\d.\-/\s]+$/.test(texto) && somenteDigitos(texto) !== ''
}

const documentoDo = (c: ClienteBuscavel) => String(c.cnpj || c.cpf || '')

/** "CNPJ 12.345.678/0001-95" ou "CPF 123.456.789-09"; '' sem documento. */
export function documentoComRotulo(c: ClienteBuscavel): string {
  const doc = documentoDo(c)
  if (!doc) return ''
  return `${c.cnpj ? 'CNPJ' : 'CPF'} ${mascaraDocumento(doc)}`
}

export function cidadeUf(c: ClienteBuscavel): string {
  return [c.cidade, c.estado].map((v) => String(v ?? '').trim()).filter(Boolean).join('/')
}

function nivelDoNome(c: ClienteBuscavel, tokens: string[]): number | null {
  const textos = [c.nome, c.nomeFantasia].map((t) => normalizarTermoBusca(String(t ?? ''))).filter(Boolean)
  if (!textos.length || !tokens.every((t) => textos.some((texto) => texto.includes(t)))) return null
  if (textos.some((texto) => texto.startsWith(tokens[0]))) return 1
  const palavras = textos.flatMap((texto) => texto.split(/[^a-z0-9]+/).filter(Boolean))
  return tokens.every((t) => palavras.some((p) => p.startsWith(t))) ? 2 : 3
}

export function buscarClientes<T extends ClienteBuscavel>(clientes: T[], busca: string): ResultadoBuscaCliente<T>[] {
  const tokens = tokensBusca(busca)
  if (!tokens.length) {
    return [...clientes].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')).map((cliente) => ({ cliente, motivo: 'nome' as const }))
  }
  const numero = buscaEhNumero(busca)
  const digitos = numero ? somenteDigitos(busca) : ''
  const codigoBuscado = numero ? Number(digitos) : NaN

  const achados: { cliente: T; motivo: MotivoBusca; nivel: number }[] = []
  for (const cliente of clientes) {
    // Cliente sem código (null) não pode casar com a busca "0".
    if (numero && cliente.codigo && Number(cliente.codigo) === codigoBuscado) {
      achados.push({ cliente, motivo: 'codigo', nivel: 0 })
      continue
    }
    const nivel = nivelDoNome(cliente, tokens)
    if (nivel !== null) {
      achados.push({ cliente, motivo: 'nome', nivel })
      continue
    }
    if (numero && digitos.length >= DIGITOS_MINIMOS_DOCUMENTO && somenteDigitos(documentoDo(cliente)).includes(digitos)) {
      achados.push({ cliente, motivo: 'documento', nivel: 4 })
    }
  }
  return achados
    .sort((a, b) => a.nivel - b.nivel || a.cliente.nome.localeCompare(b.cliente.nome, 'pt-BR'))
    .map(({ cliente, motivo }) => ({ cliente, motivo }))
}

function emSegmentos(texto: string, destacados: Set<number>): SegmentoTextoBusca[] {
  if (!destacados.size) return [{ texto, destaque: false }]
  const segmentos: SegmentoTextoBusca[] = []
  let inicio = 0
  while (inicio < texto.length) {
    const destaque = destacados.has(inicio)
    let fim = inicio + 1
    while (fim < texto.length && destacados.has(fim) === destaque) fim++
    segmentos.push({ texto: texto.slice(inicio, fim), destaque })
    inicio = fim
  }
  return segmentos
}

/** Parte o texto marcando cada trecho digitado (todas as ocorrências, sem acento nem caixa). */
export function destacarTrechos(texto: string, busca: string): SegmentoTextoBusca[] {
  const tokens = tokensBusca(busca)
  const { normalizado, indiceOriginalPorPosicao } = normalizarComMapa(texto)
  const destacados = new Set<number>()
  for (const token of tokens) {
    let de = 0
    for (;;) {
      const i = normalizado.indexOf(token, de)
      if (i === -1) break
      for (let p = i; p < i + token.length; p++) destacados.add(indiceOriginalPorPosicao[p])
      de = i + 1
    }
  }
  return emSegmentos(texto, destacados)
}

/** Marca, no documento com máscara, os dígitos buscados (a pontuação entre eles entra junto). */
export function destacarDigitos(textoComMascara: string, busca: string): SegmentoTextoBusca[] {
  const digitos = buscaEhNumero(busca) ? somenteDigitos(busca) : ''
  if (digitos.length < DIGITOS_MINIMOS_DOCUMENTO) return [{ texto: textoComMascara, destaque: false }]
  const posicoes: number[] = []
  let soDigitos = ''
  for (let i = 0; i < textoComMascara.length; i++) {
    if (/\d/.test(textoComMascara[i])) {
      soDigitos += textoComMascara[i]
      posicoes.push(i)
    }
  }
  const destacados = new Set<number>()
  const i = soDigitos.indexOf(digitos)
  if (i !== -1) for (let p = posicoes[i]; p <= posicoes[i + digitos.length - 1]; p++) destacados.add(p)
  return emSegmentos(textoComMascara, destacados)
}
