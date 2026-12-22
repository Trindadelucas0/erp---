/**
 * Dados que são da pessoa (CPF/CNPJ), e não do papel dela: iguais nos cadastros de cliente,
 * fornecedor e transportadora (lib/servidor/pessoa-unica.ts).
 */
export const CAMPOS_COMUNS = [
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

/** Corpo da gravação sem os dados da pessoa. O tipo (PF/PJ) continua: ele acompanha o documento. */
export function semDadosDaPessoa(corpo: Record<string, unknown>): Record<string, unknown> {
  const comuns = new Set<string>(CAMPOS_COMUNS)
  return Object.fromEntries(Object.entries(corpo).filter(([campo]) => campo === 'tipo' || !comuns.has(campo)))
}