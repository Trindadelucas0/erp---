/**
 * Municípios do IBGE por UF, para preencher sozinho o código IBGE (7 dígitos) a partir da cidade.
 *
 * A lista vem da API pública do IBGE (uma consulta por UF, guardada na memória da página). Sem
 * internet ou com a API fora do ar a lista fica vazia e o código continua podendo ser digitado.
 */

export type Municipio = { codigo: string; nome: string }

/** Tira acentos, pontuação e diferença de caixa: "São João d'Aliança" = "SAO JOAO D ALIANCA". */
export function normalizarCidade(texto: string): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, ' ')
    .trim()
    .toUpperCase()
}

/** Código IBGE da cidade na lista da UF; null quando o nome não bate com nenhum município. */
export function codigoDaCidade(municipios: Municipio[], cidade: string): string | null {
  const alvo = normalizarCidade(cidade)
  if (!alvo) return null
  return municipios.find((m) => normalizarCidade(m.nome) === alvo)?.codigo ?? null
}

/** Converte a resposta do IBGE, descartando o que não tiver código de 7 dígitos e nome. */
export function lerMunicipios(resposta: unknown): Municipio[] {
  if (!Array.isArray(resposta)) return []
  const lista: Municipio[] = []
  for (const item of resposta as Record<string, unknown>[]) {
    const codigo = String(item?.id ?? '')
    const nome = String(item?.nome ?? '').trim()
    if (/^\d{7}$/.test(codigo) && nome) lista.push({ codigo, nome })
  }
  return lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

const porUf = new Map<string, Promise<Municipio[]>>()

/** Municípios da UF (sigla de 2 letras). Falha de rede devolve lista vazia e tenta de novo na próxima. */
export function municipiosDaUf(uf: string): Promise<Municipio[]> {
  const sigla = String(uf ?? '').trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(sigla)) return Promise.resolve([])
  const guardado = porUf.get(sigla)
  if (guardado) return guardado
  const consulta = fetch(`https://servicodados.ibge.gov.br/api/v1/localidades/estados/${sigla}/municipios`)
    .then((r) => (r.ok ? r.json() : []))
    .then(lerMunicipios)
    .catch(() => [] as Municipio[])
    .then((lista) => {
      if (!lista.length) porUf.delete(sigla)
      return lista
    })
  porUf.set(sigla, consulta)
  return consulta
}
