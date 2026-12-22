/**
 * Contato e endereço no cadastro de cliente, fornecedor e transportadora (puro, sem banco).
 *
 * Cada cadastro tem duas formas de guardar o mesmo dado: a lista (vários contatos ou endereços)
 * e os campos simples (e-mail, telefone, rua…), que são os que nota, boleto e cobrança leem.
 * As duas precisam dizer sempre a mesma coisa: com lista, os campos simples seguem o principal.
 */
import type { ContatoForm } from '@/components/clientes/lista-contatos'
import type { EnderecoForm } from '@/components/clientes/lista-enderecos'

export type ContatoDaLista = { tipo?: unknown; valor?: unknown; whatsapp?: unknown; principal?: unknown }

export type ContatoSimples = {
  email: string | null
  telefone: string | null
  /** Outro número, só quando o WhatsApp não é o telefone principal. */
  celular: string | null
  celularWhatsapp: boolean
}

const texto = (v: unknown) => String(v ?? '').trim()

/** O principal do tipo (ou o primeiro preenchido, em lista sem marcação). */
export function contatoPrincipal<T extends ContatoDaLista>(contatos: readonly T[], tipo: 'email' | 'telefone'): T | undefined {
  const preenchidos = contatos.filter((c) => c.tipo === tipo && texto(c.valor))
  return preenchidos.find((c) => c.principal === true) ?? preenchidos[0]
}

/** Campos simples que correspondem à lista de contatos. */
export function contatoSimplesDaLista(contatos: readonly ContatoDaLista[]): ContatoSimples {
  const telefone = contatoPrincipal(contatos, 'telefone')
  const outroWhatsapp =
    telefone && telefone.whatsapp !== true
      ? contatos.find((c) => c !== telefone && c.tipo === 'telefone' && c.whatsapp === true && texto(c.valor))
      : undefined
  return {
    email: texto(contatoPrincipal(contatos, 'email')?.valor) || null,
    telefone: texto(telefone?.valor) || null,
    celular: texto(outroWhatsapp?.valor) || null,
    celularWhatsapp: telefone?.whatsapp === true || !!outroWhatsapp,
  }
}

/** "← Modo simples" dos contatos: os campos da tela recebem o que estava na lista. */
export function camposSimplesDosContatos(contatos: readonly ContatoForm[]) {
  const simples = contatoSimplesDaLista(contatos)
  return {
    email: simples.email ?? '',
    telefone: simples.telefone ?? '',
    celularWhatsapp: simples.celularWhatsapp,
    contatos: [] as ContatoForm[],
  }
}

/** Transportadora: a tela simples tem telefone e celular, então o segundo número também vai. */
export function camposSimplesDosContatosComCelular(contatos: readonly ContatoForm[]) {
  const telefone = contatoPrincipal(contatos, 'telefone')
  const outros = contatos.filter((c) => c !== telefone && c.tipo === 'telefone' && texto(c.valor))
  const celular = outros.find((c) => c.whatsapp) ?? outros[0]
  return {
    ...camposSimplesDosContatos(contatos),
    // O número principal fica sempre em Telefone, que é o que nota e boleto leem.
    celular: texto(celular?.valor),
    celularWhatsapp: (celular ?? telefone)?.whatsapp === true,
  }
}

/** "← Modo simples" dos endereços: os campos da tela recebem o endereço principal da lista. */
export function camposSimplesDosEnderecos(enderecos: readonly EnderecoForm[]) {
  const e = enderecos.find((x) => x.tipo === 'principal') ?? enderecos[0]
  return {
    cep: e?.cep ?? '',
    logradouro: e?.logradouro ?? '',
    numero: e?.numero ?? '',
    complemento: e?.complemento ?? '',
    bairro: e?.bairro ?? '',
    cidade: e?.cidade ?? '',
    estado: e?.estado ?? '',
    codigoIbge: e?.codigoIbge ?? '',
    enderecos: [] as EnderecoForm[],
  }
}

/**
 * Campo opcional no corpo da gravação. Na edição, campo esvaziado vai como `null` (apaga o que
 * estava gravado: chave ausente mantém o valor antigo). No cadastro novo fica de fora, para não
 * apagar o que a pessoa já tem em outro papel (cliente, fornecedor, transportadora).
 */
export function campoOpcional<T>(valor: T, edicao: boolean): T | null | undefined {
  return valor || (edicao ? null : undefined)
}

type FormContatoEndereco = {
  email: string
  telefone: string
  celular?: string
  celularWhatsapp: boolean
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  estado: string
  codigoIbge: string
  contatos: ContatoForm[]
  enderecos: EnderecoForm[]
}

/** Contato e endereço do corpo da gravação, iguais nos três cadastros. */
export function corpoContatoEndereco(form: FormContatoEndereco, inicial: Pick<FormContatoEndereco, 'contatos' | 'enderecos'>, edicao: boolean) {
  const opcional = (v: string) => campoOpcional(v, edicao)
  const listaDeContatos = form.contatos.filter((c) => c.valor.trim())
  const contatos = form.contatos.length
    ? { ...contatoSimplesDaLista(listaDeContatos), contatos: listaDeContatos }
    : {
        email: opcional(form.email),
        telefone: opcional(form.telefone),
        ...('celular' in form ? { celular: opcional(form.celular ?? '') } : {}),
        celularWhatsapp: form.celularWhatsapp,
        // Só apaga a lista quem a tinha aberta e voltou ao modo simples.
        ...(inicial.contatos.length ? { contatos: [] } : {}),
      }
  const enderecos = form.enderecos.length
    ? { enderecos: form.enderecos.map((e) => ({ ...e, cep: e.cep.replace(/\D/g, '') || undefined })) }
    : {
        cep: opcional(form.cep),
        logradouro: opcional(form.logradouro),
        numero: opcional(form.numero),
        complemento: opcional(form.complemento),
        bairro: opcional(form.bairro),
        cidade: opcional(form.cidade),
        estado: opcional(form.estado),
        codigoIbge: opcional(form.codigoIbge),
        ...(inicial.enderecos.length ? { enderecos: [] } : {}),
      }
  return { ...contatos, ...enderecos }
}

/** Endereço da API com o ponto do mapa: a tela não o mostra, só o devolve ao salvar. */
export function pontoDoEndereco(e: unknown): { ponto?: unknown } {
  const ponto = (e as { ponto?: unknown } | null)?.ponto
  return ponto ? { ponto } : {}
}