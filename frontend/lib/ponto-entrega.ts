/**
 * Endereços de entrega no cadastro do cliente e o ponto do mapa de cada um (puro, sem banco).
 *
 * O ponto que o vendedor marca no mapa pertence ao ENDEREÇO, não ao cliente: fica gravado
 * dentro do endereço do cadastro (`enderecos[].ponto`). Quando um pedido com entrega é pago:
 *  - endereço que já está no cadastro (principal ou de entrega) recebe o ponto marcado;
 *  - endereço novo, digitado no orçamento, entra no cadastro como endereço de entrega.
 * No próximo orçamento, o vendedor escolhe o endereço e o marcador já cai no lugar certo.
 *
 * O ponto guarda a "chave" do endereço em que foi marcado (CEP + logradouro + número): se o
 * endereço for editado depois no cadastro, o ponto antigo deixa de valer sozinho.
 */
import { pontoValido, type PontoMapa } from './frete'

export type EnderecoDoPonto = { cep?: unknown; logradouro?: unknown; numero?: unknown; cidade?: unknown }

export type PontoDoEndereco = PontoMapa & {
  /** CEP + logradouro + número do endereço quando o ponto foi marcado. */
  chave: string
  referencia?: string
  atualizadoEm: string
}

type EnderecoDoOrcamento = EnderecoDoPonto & {
  bairro?: unknown
  uf?: unknown
  latitude?: unknown
  longitude?: unknown
  referencia?: unknown
}

/** No máximo esta quantidade de endereços por cliente: acima disso, endereço novo não entra sozinho. */
export const MAXIMO_ENDERECOS_POR_CLIENTE = 30

const CAMPOS_DO_ENDERECO = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'codigoIbge'] as const

function semAcento(texto: unknown): string {
  return String(texto ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

const texto = (v: unknown) => String(v ?? '').trim()
const caixaAlta = (v: unknown) => texto(v).toUpperCase()

/**
 * Identifica o endereço: CEP (só dígitos) + logradouro + número. Sem logradouro não há
 * endereço para reconhecer (devolve ''); sem CEP, a cidade entra para não confundir ruas iguais.
 */
export function chaveDoEndereco(e: EnderecoDoPonto | null | undefined): string {
  if (!e) return ''
  const logradouro = semAcento(e.logradouro)
  if (!logradouro) return ''
  const cep = String(e.cep ?? '').replace(/\D/g, '')
  const local = cep.length === 8 ? cep : semAcento(e.cidade)
  if (!local) return ''
  return [local, logradouro, semAcento(e.numero)].join('|')
}

function enderecosDoCadastro(cliente: Record<string, unknown> | null | undefined): Record<string, unknown>[] {
  const lista = cliente?.enderecos
  return Array.isArray(lista) ? (lista as Record<string, unknown>[]).filter((e) => e && typeof e === 'object') : []
}

/** Ponto gravado num endereço do cadastro, se ainda vale para o endereço como está escrito hoje. */
export function pontoDoEnderecoDoCadastro(endereco: Record<string, unknown> | null | undefined): PontoDoEndereco | null {
  const ponto = endereco?.ponto as PontoDoEndereco | null | undefined
  if (!ponto || !pontoValido(ponto)) return null
  return ponto.chave === chaveDoEndereco(endereco) ? ponto : null
}

/** Ponto guardado no cadastro para este endereço do cliente, ou null. */
export function pontoSalvoDoCliente(cliente: Record<string, unknown> | null | undefined, endereco: EnderecoDoPonto | null | undefined): PontoDoEndereco | null {
  const chave = chaveDoEndereco(endereco)
  if (!chave) return null
  for (const e of enderecosDoCadastro(cliente)) {
    const ponto = chaveDoEndereco(e) === chave ? pontoDoEnderecoDoCadastro(e) : null
    if (ponto) return ponto
  }
  // Pontos gravados antes de o ponto passar a ficar dentro do endereço (lista à parte no cliente).
  const antigos = cliente?.pontosEntrega
  if (!Array.isArray(antigos)) return null
  return (antigos as PontoDoEndereco[]).find((p) => p && p.chave === chave && pontoValido(p)) ?? null
}

/** Endereço principal montado a partir dos campos simples do cadastro (cliente com um endereço só). */
function principalDosCamposSimples(cliente: Record<string, unknown>): Record<string, unknown> {
  const principal: Record<string, unknown> = { tipo: 'principal', apelido: '' }
  for (const campo of CAMPOS_DO_ENDERECO) principal[campo] = cliente[campo] ?? ''
  return principal
}

/**
 * Pedido pago: leva o endereço de entrega para o cadastro do cliente.
 *  - 'ponto': o endereço já estava no cadastro e recebeu o ponto do mapa;
 *  - 'novo': endereço que não estava no cadastro entrou como endereço de entrega (só com `criarNovo`);
 *  - null: nada a gravar (sem endereço reconhecível, sem ponto para um endereço que já existe, ou cadastro cheio).
 */
export function guardarEnderecoDeEntregaNoCliente(
  cliente: Record<string, unknown>,
  endereco: EnderecoDoOrcamento | null | undefined,
  agoraIso: string,
  opcoes: { criarNovo: boolean }
): 'ponto' | 'novo' | null {
  const chave = chaveDoEndereco(endereco)
  if (!chave || !endereco) return null
  const marcado = endereco.latitude != null && endereco.longitude != null ? { latitude: Number(endereco.latitude), longitude: Number(endereco.longitude) } : null
  const referencia = texto(endereco.referencia)
  const ponto: PontoDoEndereco | null = marcado && pontoValido(marcado) ? { ...marcado, chave, ...(referencia ? { referencia } : {}), atualizadoEm: agoraIso } : null

  const lista = enderecosDoCadastro(cliente)
  const jaNoCadastro = lista.find((e) => chaveDoEndereco(e) === chave)
  if (jaNoCadastro) {
    if (!ponto) return null
    jaNoCadastro.ponto = ponto
    return 'ponto'
  }
  // Cadastro com um endereço só (campos simples): ele passa a ser o principal da lista.
  const simples = lista.length === 0 && chaveDoEndereco(cliente) !== '' ? principalDosCamposSimples(cliente) : null
  if (simples && chaveDoEndereco(simples) === chave) {
    if (!ponto) return null
    cliente.enderecos = [{ ...simples, ponto }]
    return 'ponto'
  }
  if (!opcoes.criarNovo || lista.length >= MAXIMO_ENDERECOS_POR_CLIENTE) return null
  const novo: Record<string, unknown> = {
    tipo: 'entrega',
    // Apelido para achar na lista: o bairro (ou a cidade). Dá para trocar no cadastro do cliente.
    apelido: caixaAlta(endereco.bairro) || caixaAlta(endereco.cidade),
    cep: String(endereco.cep ?? '').replace(/\D/g, ''),
    logradouro: caixaAlta(endereco.logradouro),
    numero: texto(endereco.numero),
    complemento: '',
    bairro: caixaAlta(endereco.bairro),
    cidade: caixaAlta(endereco.cidade),
    estado: caixaAlta(endereco.uf),
    codigoIbge: '',
    ...(ponto ? { ponto } : {}),
  }
  cliente.enderecos = [...(simples ? [simples] : lista), novo]
  return 'novo'
}

/** Cadastro com lista de endereços: os campos simples do cliente (nota, boleto) acompanham o principal. */
export function espelharEnderecoPrincipal(corpo: Record<string, unknown>): void {
  const principal = enderecosDoCadastro(corpo).find((e) => e.tipo === 'principal')
  if (!principal) return
  for (const campo of CAMPOS_DO_ENDERECO) corpo[campo] = principal[campo] ?? ''
}
