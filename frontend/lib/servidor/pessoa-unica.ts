/**
 * Cadastro único da pessoa, por CPF/CNPJ.
 *
 * Cliente, fornecedor, transportadora e funcionário são papéis da mesma pessoa. Os dados
 * comuns (identificação, contato e endereço) ficam guardados uma vez em
 * banco.pessoas[<documento>]; cada cadastro guarda uma cópia sempre igual, para o resto do
 * sistema (pedidos, notas, financeiro) continuar lendo como antes.
 *
 *  - gravar um cadastro atualiza a pessoa e repassa os dados aos outros papéis dela;
 *  - o mesmo CPF/CNPJ não entra duas vezes no mesmo papel (funcionário tem regra própria:
 *    a recontratação cria um cadastro novo);
 *  - cadastro sem CPF/CNPJ fica fora: não há como saber de quem é.
 *
 * As contas bancárias e o Pix já são únicos por documento (lib/servidor/contas-pessoa.ts).
 */
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { documentoDaPessoa } from '@/lib/servidor/contas-pessoa'

export const COLECOES_DE_PESSOA = ['clientes', 'fornecedores', 'transportadoras', 'funcionarios'] as const
export type ColecaoDePessoa = (typeof COLECOES_DE_PESSOA)[number]

export const ROTULO_DO_PAPEL: Record<ColecaoDePessoa, string> = {
  clientes: 'cliente',
  fornecedores: 'fornecedor',
  transportadoras: 'transportadora',
  funcionarios: 'funcionário',
}

/** Dados que são da pessoa, e não do papel. */
const CAMPOS_COMUNS = [
  'tipo',
  'nome',
  'nomeFantasia',
  'rg',
  'dataNascimento',
  'dataFundacao',
  'ie',
  'im',
  'indicadorIe',
  'cnaes',
  'cnae',
  'simplesNacional',
  'email',
  'telefone',
  'celular',
  'celularWhatsapp',
  'contatos',
  'cep',
  'logradouro',
  'numero',
  'complemento',
  'bairro',
  'cidade',
  'estado',
  'codigoIbge',
  'enderecos',
] as const

/**
 * O que cada cadastro compartilha. No funcionário, só o nome e o e-mail: os outros campos
 * dele têm outro sentido (ex.: "tipo" é o tipo de contrato, não PF/PJ).
 */
const CAMPOS_DO_PAPEL: Record<ColecaoDePessoa, readonly string[]> = {
  clientes: CAMPOS_COMUNS,
  fornecedores: CAMPOS_COMUNS,
  transportadoras: CAMPOS_COMUNS,
  funcionarios: ['nome', 'email'],
}

export function ehColecaoDePessoa(nome: string): nome is ColecaoDePessoa {
  return (COLECOES_DE_PESSOA as readonly string[]).includes(nome)
}

type Pessoa = Record<string, unknown> & { documento: string; updatedAt?: string }

function vazio(valor: unknown): boolean {
  return valor === undefined || valor === null || valor === '' || (Array.isArray(valor) && valor.length === 0)
}

const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

function armazem(banco: Banco): Record<string, Pessoa> {
  const b = banco as Record<string, unknown>
  if (!b.pessoas || typeof b.pessoas !== 'object' || Array.isArray(b.pessoas)) b.pessoas = {}
  return b.pessoas as Record<string, Pessoa>
}

/** Cadastros (de todos os papéis) com este CPF/CNPJ. */
function registrosDoDocumento(banco: Banco, documento: string): Array<{ colecao: ColecaoDePessoa; registro: Registro }> {
  if (!documento) return []
  return COLECOES_DE_PESSOA.flatMap((nome) =>
    colecao(banco, nome)
      .filter((r) => documentoDaPessoa(r) === documento)
      .map((registro) => ({ colecao: nome, registro }))
  )
}

/** Papéis que a pessoa já tem, na ordem: cliente, fornecedor, transportadora, funcionário. */
export function papeisDaPessoa(banco: Banco, documento: string): string[] {
  const usados = new Set(registrosDoDocumento(banco, documento).map((r) => r.colecao))
  return COLECOES_DE_PESSOA.filter((c) => usados.has(c)).map((c) => ROTULO_DO_PAPEL[c])
}

/**
 * A pessoa do documento. Se ainda não está no cadastro único, é montada com o que os cadastros
 * dela já têm: em cada campo, vale o preenchido do cadastro alterado por último.
 */
function pessoaDoDocumento(banco: Banco, documento: string): Pessoa {
  const pessoas = armazem(banco)
  if (pessoas[documento]) return pessoas[documento]
  const pessoa: Pessoa = { documento }
  const doMaisNovo = registrosDoDocumento(banco, documento).sort((a, b) =>
    String(b.registro.updatedAt ?? b.registro.createdAt ?? '').localeCompare(String(a.registro.updatedAt ?? a.registro.createdAt ?? ''))
  )
  for (const { colecao: nome, registro } of doMaisNovo) {
    for (const campo of CAMPOS_DO_PAPEL[nome]) {
      if (vazio(pessoa[campo]) && !vazio(registro[campo])) pessoa[campo] = registro[campo]
    }
  }
  pessoas[documento] = pessoa
  return pessoa
}

/** Copia os dados da pessoa para todos os cadastros dela. Devolve quantos cadastros mudaram. */
function repassarAosPapeis(banco: Banco, pessoa: Pessoa, agora: string): number {
  let mudaram = 0
  for (const { colecao: nome, registro } of registrosDoDocumento(banco, pessoa.documento)) {
    let mudou = false
    for (const campo of CAMPOS_DO_PAPEL[nome]) {
      if (!(campo in pessoa) || igual(registro[campo], pessoa[campo])) continue
      registro[campo] = pessoa[campo]
      mudou = true
    }
    if (mudou) {
      registro.updatedAt = agora
      mudaram++
    }
  }
  return mudaram
}

/**
 * Depois de gravar um cadastro: os dados comuns que vieram da tela (`corpo`) passam a valer
 * para a pessoa, e os outros papéis dela recebem o mesmo. Cadastro novo de quem já existe
 * recebe o que a pessoa já tinha e a tela não enviou.
 */
export function gravarPessoaDoRegistro(banco: Banco, nome: ColecaoDePessoa, registro: Registro, corpo: Record<string, unknown>): void {
  const documento = documentoDaPessoa(registro)
  if (!documento) return
  const pessoa = pessoaDoDocumento(banco, documento)
  const agora = new Date().toISOString()
  for (const campo of CAMPOS_DO_PAPEL[nome]) {
    if (campo in corpo && !igual(pessoa[campo], registro[campo])) {
      pessoa[campo] = registro[campo]
      pessoa.updatedAt = agora
    }
  }
  repassarAosPapeis(banco, pessoa, agora)
}

/**
 * O que já se sabe da pessoa, antes de gravar um cadastro dela: os dados comuns e os cadastros de
 * cliente (neles ficam os pontos do mapa dos pedidos pagos). Só dentro de alterarBanco.
 */
export function dadosDaPessoaParaGravar(banco: Banco, documento: string): { pessoa: Record<string, unknown> | undefined; clientes: Registro[] } {
  const registros = registrosDoDocumento(banco, documento)
  if (!registros.length) return { pessoa: undefined, clientes: [] }
  return { pessoa: pessoaDoDocumento(banco, documento), clientes: registros.filter((r) => r.colecao === 'clientes').map((r) => r.registro) }
}

/** O documento deixou de ter cadastro (exclusão ou troca de CPF/CNPJ): a pessoa sai do cadastro único. */
export function removerPessoaSemPapel(banco: Banco, documento: string): void {
  if (!documento || registrosDoDocumento(banco, documento).length) return
  delete armazem(banco)[documento]
}

/**
 * Outro cadastro do mesmo papel com este CPF/CNPJ, ou null. Funcionário fica de fora (o
 * vínculo em vigor é conferido à parte).
 */
export function repetidoNoMesmoPapel(banco: Banco, nome: ColecaoDePessoa, documento: string, ignorarId?: string): Registro | null {
  if (!documento || nome === 'funcionarios') return null
  return colecao(banco, nome).find((r) => r.id !== ignorarId && documentoDaPessoa(r) === documento) ?? null
}

/** Mensagem para a tela quando o CPF/CNPJ já está no mesmo papel. */
export function mensagemDeRepetido(nome: ColecaoDePessoa, documento: string, existente: Registro): string {
  const rotulo = documento.length === 11 ? 'CPF' : 'CNPJ'
  return `${rotulo} já cadastrado como ${ROTULO_DO_PAPEL[nome]}: ${String(existente.nome ?? existente.razaoSocial ?? 'sem nome')}. Abra esse cadastro em vez de criar outro.`
}

/**
 * Uma vez: monta o cadastro único com os cadastros que já existem e iguala os dados de quem
 * está em mais de um papel. Devolve quantos cadastros foram alterados.
 */
export function migrarParaPessoaUnica(banco: Banco): number {
  armazem(banco)
  const documentos = new Set<string>()
  for (const nome of COLECOES_DE_PESSOA) for (const r of colecao(banco, nome)) documentos.add(documentoDaPessoa(r))
  documentos.delete('')
  const agora = new Date().toISOString()
  let alterados = 0
  for (const documento of documentos) alterados += repassarAosPapeis(banco, pessoaDoDocumento(banco, documento), agora)
  return alterados
}
