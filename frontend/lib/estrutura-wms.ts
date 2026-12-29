import {
  interpretarCodigosWms,
  interpretarListaWms,
  mascaraParteEnderecoWms,
  normalizarParteEnderecoWms,
  REGRAS_ENDERECO_WMS,
  validarParteEnderecoWms,
  type ListaInterpretadaWms,
  type ParteEnderecoWms,
} from './endereco-wms'

/**
 * Níveis da árvore. A posição é a folha (fica em /enderecos-wms). Nos dados o local se chama
 * `departamento` e a posição `apartamento`; na tela aparecem como Local e Posição.
 */
export const NIVEIS_ESTRUTURA_WMS = ['departamento', 'rua', 'predio', 'nivel'] as const
export type NivelEstruturaWms = (typeof NIVEIS_ESTRUTURA_WMS)[number]

export type ItemEstruturaWms = {
  id: string
  nivel: NivelEstruturaWms | string
  codigo: string
  nome: string
  parentId?: string | null
  sequencia?: number
  /** `ativo` (em uso) ou `bloqueado`. */
  status?: string
  /** Algo acima (local, rua, prédio) está bloqueado: este item fica bloqueado junto. */
  bloqueadoPorCima?: boolean
  qtdApartamentos?: number
  filhos?: ItemEstruturaWms[]
  /** Só no local: id do local vizinho cujas áreas ele usa (vazio = tem as próprias). */
  usaAreasDe?: string | null
  /** Só no local com áreas próprias: recebimento, expedição (e vagas) e avaria. */
  areas?: AreaWms[]
  /** Só no nível: quanto peso (kg) cada posição dele aguenta; vazio = sem limite. */
  capacidadePesoKg?: number | null
}

/** Área pronta do local, ou vaga da expedição. */
export type AreaWms = {
  id: string
  localId: string
  area: 'recebimento' | 'expedicao' | 'avaria'
  vaga?: string | null
  nome?: string | null
  codigoCompleto: string
  status: string
  bloqueadoPorCima?: boolean
}

/** Situação que vale na prática: bloqueado por si ou por algo acima. */
export function situacaoWms(item: { status?: string; bloqueadoPorCima?: boolean }): 'ativo' | 'bloqueado' {
  return item.status === 'bloqueado' || item.bloqueadoPorCima ? 'bloqueado' : 'ativo'
}

export const ROTULOS_NIVEL_ESTRUTURA_WMS: Record<NivelEstruturaWms, string> = {
  departamento: 'Local',
  rua: 'Rua',
  predio: 'Prédio',
  nivel: 'Nível',
}

export const FILHO_NIVEL: Record<NivelEstruturaWms, NivelEstruturaWms | 'apartamento' | null> = {
  departamento: 'rua',
  rua: 'predio',
  predio: 'nivel',
  nivel: 'apartamento',
}

export const ROTULO_NOVO_FILHO: Record<string, string> = {
  departamento: 'Nova rua',
  rua: 'Novo prédio',
  predio: 'Novo nível',
  nivel: 'Nova posição',
}

/** Aba do cadastro: montar por campos (lista/faixa) ou colar códigos prontos. */
export type AbaCadastroWms = 'campos' | 'colar'

/** Campos que aceitam lista e faixa ("1-5, 8"). */
export type CampoListaWms = 'ruas' | 'predios' | 'niveis' | 'apartamentos'

export const PARTE_DO_CAMPO_WMS: Record<CampoListaWms, ParteEnderecoWms> = {
  ruas: 'rua',
  predios: 'predio',
  niveis: 'nivel',
  apartamentos: 'apartamento',
}

export type FormGerarWms = {
  aba: AbaCadastroWms
  novoDepartamento: boolean
  departamentoId: string
  departamentoCodigo: string
  departamentoNome: string
  ruas: string
  predios: string
  niveis: string
  apartamentos: string
  codigos: string
}

export const FORM_GERAR_WMS_VAZIO: FormGerarWms = {
  aba: 'campos',
  novoDepartamento: false,
  departamentoId: '',
  departamentoCodigo: '',
  departamentoNome: '',
  ruas: '',
  predios: '',
  niveis: '01',
  apartamentos: '',
  codigos: '',
}

export type ResumoCadastroWms = {
  /** Valores interpretados por campo (aba campos). */
  listas: Record<CampoListaWms, ListaInterpretadaWms>
  /** Códigos válidos e erros por linha (aba colar). */
  colados: ReturnType<typeof interpretarCodigosWms>
  /** Endereços que serão montados. */
  total: number
  /** Primeiro problema que impede gerar, ou ''. */
  erro: string
}

/** Lê o formulário inteiro e diz quantos endereços sairão (sem chamar a API). */
export function resumirCadastroWms(form: FormGerarWms): ResumoCadastroWms {
  const listas = Object.fromEntries(
    (Object.keys(PARTE_DO_CAMPO_WMS) as CampoListaWms[]).map((campo) => [
      campo,
      interpretarListaWms(PARTE_DO_CAMPO_WMS[campo], form[campo]),
    ])
  ) as Record<CampoListaWms, ListaInterpretadaWms>
  const colados = interpretarCodigosWms(form.codigos)

  if (form.aba === 'colar') {
    const erro = colados.erros.length
      ? `${colados.erros.length} linha${colados.erros.length === 1 ? '' : 's'} com problema.`
      : colados.codigos.length
        ? ''
        : 'Cole pelo menos um código.'
    return { listas, colados, total: colados.codigos.length, erro }
  }

  let erro = ''
  if (form.novoDepartamento) {
    erro = validarParteEnderecoWms('departamento', form.departamentoCodigo)
  } else if (!form.departamentoId) {
    erro = 'Escolha o local.'
  }
  if (!erro) erro = Object.values(listas).find((l) => l.erro)?.erro ?? ''
  const total = Object.values(listas).reduce((produto, l) => produto * l.valores.length, 1)
  return { listas, colados, total: erro ? 0 : total, erro }
}

export function corpoGerarEstruturaWms(form: FormGerarWms) {
  if (form.aba === 'colar') {
    return { codigos: form.codigos }
  }
  return {
    departamentoId: form.novoDepartamento ? undefined : form.departamentoId || undefined,
    departamentoCodigo: form.novoDepartamento ? form.departamentoCodigo || undefined : undefined,
    departamentoNome: form.novoDepartamento ? form.departamentoNome || undefined : undefined,
    ruas: form.ruas,
    predios: form.predios,
    niveis: form.niveis,
    apartamentos: form.apartamentos,
  }
}

export function cadastroWmsProntoParaPreview(form: FormGerarWms) {
  const resumo = resumirCadastroWms(form)
  return !resumo.erro && resumo.total > 0
}

/** Máscara de digitação do código de cada nível (inclui a posição). */
export function mascaraCodigoNivelWms(nivel: string, valor: string): string {
  return mascaraParteEnderecoWms(nivel as ParteEnderecoWms, valor)
}

/** Código final do nível: zeros à esquerda em rua, prédio, nível e posição (2 dígitos). */
export function completarCodigoNivelWms(nivel: string, valor: string): string {
  return normalizarParteEnderecoWms(nivel as ParteEnderecoWms, valor)
}

export function dicaCodigoNivelWms(nivel: string): string {
  return REGRAS_ENDERECO_WMS[nivel as ParteEnderecoWms]?.dica ?? ''
}

export function achatarArvoreWms(
  nos: ItemEstruturaWms[],
  expandidos: Set<string>,
  profundidade = 0
): (ItemEstruturaWms & { profundidade: number; temFilhos: boolean })[] {
  const linhas: (ItemEstruturaWms & { profundidade: number; temFilhos: boolean })[] = []
  for (const no of nos) {
    const filhos = no.filhos ?? []
    // O nível abre as posições; o local abre também as áreas dele.
    const temFilhos = filhos.length > 0 || no.nivel === 'nivel' || no.nivel === 'departamento'
    linhas.push({ ...no, profundidade, temFilhos })
    if (temFilhos && expandidos.has(no.id)) {
      linhas.push(...achatarArvoreWms(filhos, expandidos, profundidade + 1))
    }
  }
  return linhas
}

export function rotuloNivelEstruturaWms(nivel: string) {
  if (nivel === 'apartamento') return 'Posição'
  return ROTULOS_NIVEL_ESTRUTURA_WMS[nivel as NivelEstruturaWms] ?? nivel
}

export function cadeiaAteNo(nos: ItemEstruturaWms[], alvoId: string): ItemEstruturaWms[] {
  const ids = coletarIdsCaminho(nos, alvoId)
  if (!ids) return []
  const cadeia: ItemEstruturaWms[] = []
  let lista = nos
  for (const id of ids) {
    const item = lista.find((n) => n.id === id)
    if (!item) break
    cadeia.push(item)
    lista = item.filhos ?? []
  }
  return cadeia
}

export function formGerarAPartirDoNo(arvore: ItemEstruturaWms[], no: ItemEstruturaWms): FormGerarWms {
  const cadeia = cadeiaAteNo(arvore, no.id)
  const porNivel = new Map(cadeia.map((n) => [n.nivel, n]))
  const departamento = porNivel.get('departamento')
  const rua = porNivel.get('rua')
  const predio = porNivel.get('predio')
  const nivel = porNivel.get('nivel')
  return {
    ...FORM_GERAR_WMS_VAZIO,
    departamentoId: departamento?.id ?? '',
    ruas: rua?.codigo ?? '',
    predios: predio?.codigo ?? '',
    niveis: nivel?.codigo ?? FORM_GERAR_WMS_VAZIO.niveis,
  }
}

/** Campos travados quando o cadastro parte de um item da árvore (o item e acima dele). */
export function camposTravadosWms(origem: NivelEstruturaWms | null | undefined) {
  const ordem: NivelEstruturaWms[] = ['departamento', 'rua', 'predio', 'nivel']
  const ate = origem ? ordem.indexOf(origem) : -1
  return {
    departamento: ate >= 0,
    ruas: ate >= 1,
    predios: ate >= 2,
    niveis: ate >= 3,
  }
}

export function coletarIdsCaminho(nos: ItemEstruturaWms[], alvoId: string, prefixo: string[] = []): string[] | null {
  for (const no of nos) {
    const caminho = [...prefixo, no.id]
    if (no.id === alvoId) return caminho
    const filhos = no.filhos ?? []
    if (filhos.length) {
      const achou = coletarIdsCaminho(filhos, alvoId, caminho)
      if (achou) return achou
    }
  }
  return null
}

/** "01-05" ↔ os campos De e Até do cadastro. Sem Até, vale só o De. */
export function separarFaixaWms(texto: string): { de: string; ate: string } {
  const corte = texto.indexOf('-')
  return corte < 0 ? { de: texto, ate: '' } : { de: texto.slice(0, corte), ate: texto.slice(corte + 1) }
}
export function juntarFaixaWms(de: string, ate: string): string {
  return ate ? `${de}-${ate}` : de
}
