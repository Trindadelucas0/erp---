/**
 * Contato, endereço e indicador de IE de quem é cliente, fornecedor e/ou transportadora, na hora
 * de gravar: a lista e os campos simples ficam iguais, e um papel não apaga o que só o outro mostra.
 *
 * Mexe no `corpo` antes de ele entrar no registro. Chamar dentro da gravação (alterarBanco).
 */
import { contatoPrincipal, contatoSimplesDaLista, type ContatoDaLista } from '@/lib/contato-endereco-cadastro'
import { chaveDoEndereco, espelharEnderecoPrincipal, pontoSalvoDoCliente } from '@/lib/ponto-entrega'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { documentoDaPessoa } from '@/lib/servidor/contas-pessoa'
import { dadosDaPessoaParaGravar, type ColecaoDePessoa } from '@/lib/servidor/pessoa-unica'

type Dados = Record<string, unknown>

const CAMPOS_DO_ENDERECO = ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'codigoIbge'] as const

const texto = (v: unknown) => String(v ?? '').trim()
const digitos = (v: unknown) => texto(v).replace(/\D/g, '')
const objetos = (v: unknown): Dados[] => (Array.isArray(v) ? v.filter((x): x is Dados => !!x && typeof x === 'object') : [])

/** Troca (ou inclui, ou tira) na lista o contato que corresponde ao campo simples alterado. */
function trocarNaLista(lista: Dados[], alvo: Dados | undefined, tipo: 'email' | 'telefone', valor: unknown, extra: Dados = {}): Dados[] {
  if (!texto(valor)) return lista.filter((c) => c !== alvo)
  if (alvo) return lista.map((c) => (c === alvo ? { ...c, valor, ...extra } : c))
  const jaTemPrincipal = lista.some((c) => c.tipo === tipo && c.principal === true)
  return [...lista, { tipo, valor, descricao: '', whatsapp: false, principal: !jaTemPrincipal, ...extra }]
}

function igualarContatos(corpo: Dados, gravado: Dados): void {
  const enviados = objetos(corpo.contatos)
  if (enviados.length) {
    Object.assign(corpo, contatoSimplesDaLista(enviados as ContatoDaLista[]))
    return
  }
  const naLista = objetos(gravado.contatos)
  if ('contatos' in corpo || !naLista.length) {
    // Cadastro antigo só com `celular`: a tela mostra esse número no campo Telefone. Trocado ali,
    // o celular velho não pode continuar valendo (ele é lido antes do telefone).
    const antigo = digitos(gravado.celular)
    const eraOMesmo = antigo && (digitos(gravado.telefone) || antigo) === antigo
    if ('telefone' in corpo && !('celular' in corpo) && eraOMesmo && digitos(corpo.telefone) !== antigo) corpo.celular = null
    return
  }
  // Só os campos simples vieram, e o cadastro tem lista: o que mudou neles vai para a lista.
  let lista = naLista
  if ('email' in corpo && texto(corpo.email) !== texto(gravado.email)) {
    lista = trocarNaLista(lista, contatoPrincipal(lista as ContatoDaLista[], 'email') as Dados | undefined, 'email', corpo.email)
  }
  const whatsapp = 'celularWhatsapp' in corpo ? { whatsapp: corpo.celularWhatsapp === true } : {}
  if ('telefone' in corpo && digitos(corpo.telefone) !== digitos(gravado.telefone)) {
    const extra = 'celular' in corpo ? {} : whatsapp
    lista = trocarNaLista(lista, contatoPrincipal(lista as ContatoDaLista[], 'telefone') as Dados | undefined, 'telefone', corpo.telefone, extra)
  }
  if ('celular' in corpo && digitos(corpo.celular) !== digitos(gravado.celular)) {
    const antigo = digitos(gravado.celular)
    const alvo = antigo ? lista.find((c) => c.tipo === 'telefone' && digitos(c.valor) === antigo) : undefined
    lista = trocarNaLista(lista, alvo, 'telefone', corpo.celular, whatsapp)
  }
  if (lista !== naLista) corpo.contatos = lista
}

function igualarEnderecos(corpo: Dados, gravado: Dados, fontes: Dados[], naoMostrados: Dados[]): void {
  const pontoDe = (e: Dados) => {
    for (const fonte of fontes) {
      const ponto = pontoSalvoDoCliente(fonte, e)
      if (ponto) return ponto
    }
    return null
  }
  const enviados = objetos(corpo.enderecos)
  if (enviados.length) {
    // Ponto do mapa marcado num pedido: quem salva sem conhecê-lo (outro papel, tela antiga) não o apaga.
    corpo.enderecos = enviados.map((e) => {
      const ponto = e.ponto ? null : pontoDe(e)
      return ponto ? { ...e, ponto } : e
    }).concat(naoMostrados.filter((n) => !enviados.some((e) => chaveDoEndereco(e) === chaveDoEndereco(n))))
    espelharEnderecoPrincipal(corpo)
    return
  }
  const naLista = objetos(gravado.enderecos)
  if (!naLista.length) return
  if ('enderecos' in corpo) {
    // Voltou para um endereço só: se é um endereço que já tinha ponto no mapa, o ponto continua.
    const simples: Dados = { tipo: 'principal', apelido: '' }
    for (const campo of CAMPOS_DO_ENDERECO) simples[campo] = (campo in corpo ? corpo[campo] : gravado[campo]) ?? ''
    const ponto = pontoDe(simples)
    corpo.enderecos = ponto ? [{ ...simples, ponto }] : []
    return
  }
  const comparar = (campo: string, v: unknown) => (campo === 'cep' ? digitos(v) : texto(v))
  const mudaram = CAMPOS_DO_ENDERECO.filter((c) => c in corpo && comparar(c, corpo[c]) !== comparar(c, gravado[c]))
  if (!mudaram.length) return
  corpo.enderecos = naLista.map((e) =>
    e.tipo === 'principal' ? { ...e, ...Object.fromEntries(mudaram.map((c) => [c, corpo[c] ?? ''])) } : e
  )
}

/**
 * Prepara o corpo do cadastro. `atual` é o registro em edição; no cadastro novo, o que já se sabe
 * da pessoa vem dos outros papéis dela.
 */
export function prepararContatoEEndereco(banco: Banco, nome: ColecaoDePessoa, atual: Registro | undefined, corpo: Dados): void {
  const documento = documentoDaPessoa({ ...(atual ?? {}), ...corpo })
  const { pessoa, clientes } = dadosDaPessoaParaGravar(banco, documento)
  if (nome === 'funcionarios') {
    // O funcionário só compartilha o e-mail: a lista de contatos do cadastro de cliente acompanha.
    const contato: Dados = 'email' in corpo ? { email: corpo.email } : {}
    if (pessoa) igualarContatos(contato, pessoa)
    if (pessoa && contato.contatos) pessoa.contatos = contato.contatos
    return
  }
  // Cadastros antigos: o endereço que veio de um pedido pago ficou só no cliente. Ele vale para a pessoa.
  const doCliente = clientes.map((c) => objetos(c.enderecos)).find((lista) => lista.length)
  if (pessoa && doCliente) pessoa.enderecos = doCliente
  const mesmaPessoa = !atual || documentoDaPessoa(atual) === documento
  const gravado: Dados = atual ?? pessoa ?? {}
  const gravadoComEnderecos: Dados = mesmaPessoa && doCliente ? { ...gravado, enderecos: doCliente } : gravado
  // Os que este cadastro ainda não mostrava não foram apagados por quem está salvando.
  const chaves = new Set(objetos(gravado.enderecos).map(chaveDoEndereco))
  const naoMostrados = atual && mesmaPessoa && doCliente ? doCliente.filter((e) => e.tipo !== 'principal' && !chaves.has(chaveDoEndereco(e))) : []
  // A tela de transportadora não mostra o indicador de IE e, em versões anteriores, enviava sempre
  // "9 — Não contribuinte": isso não muda o indicador que a pessoa já tem.
  const indicador = pessoa?.indicadorIe ?? atual?.indicadorIe
  if (nome === 'transportadoras' && corpo.indicadorIe === '9' && indicador) delete corpo.indicadorIe
  igualarContatos(corpo, gravado)
  igualarEnderecos(corpo, gravadoComEnderecos, [gravado, ...(pessoa ? [pessoa] : []), ...clientes], naoMostrados)
}