/**
 * Dados da empresa que a nota fiscal (Focus NFe / SEFAZ) exige do emitente.
 * A mesma regra vale na tela (Cadastros › Empresas) e na API, para a empresa não ficar
 * salva pela metade e a nota só reclamar na hora de transmitir.
 */
export type CampoFiscalDaEmpresa = 'inscricaoEstadual' | 'cep' | 'logradouro' | 'numero' | 'bairro' | 'cidade' | 'estado' | 'codigoMunicipio'

export type FaltasFiscaisDaEmpresa = Partial<Record<CampoFiscalDaEmpresa, string>>

const texto = (v: unknown) => String(v ?? '').trim()
const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

/** Devolve, por campo, o que falta. Objeto vazio = pode emitir nota por esta empresa. */
export function faltasFiscaisDaEmpresa(e: Record<string, unknown>): FaltasFiscaisDaEmpresa {
  const faltas: FaltasFiscaisDaEmpresa = {}
  if (!texto(e.inscricaoEstadual)) faltas.inscricaoEstadual = 'Informe a inscrição estadual.'
  if (digitos(e.cep).length !== 8) faltas.cep = 'Informe o CEP com 8 números.'
  if (!texto(e.logradouro)) faltas.logradouro = 'Informe o logradouro.'
  if (!texto(e.numero)) faltas.numero = 'Informe o número (use S/N se não tiver).'
  if (!texto(e.bairro)) faltas.bairro = 'Informe o bairro.'
  if (!texto(e.cidade)) faltas.cidade = 'Informe a cidade.'
  if (!/^[A-Za-z]{2}$/.test(texto(e.estado))) faltas.estado = 'Escolha o estado.'
  if (digitos(e.codigoMunicipio).length !== 7) faltas.codigoMunicipio = 'Informe o código IBGE da cidade (7 números; o CEP preenche).'
  return faltas
}

const ROTULOS: Record<CampoFiscalDaEmpresa, string> = {
  inscricaoEstadual: 'inscrição estadual',
  cep: 'CEP',
  logradouro: 'logradouro',
  numero: 'número',
  bairro: 'bairro',
  cidade: 'cidade',
  estado: 'estado',
  codigoMunicipio: 'código IBGE da cidade',
}

/** Frase única para mostrar no topo do formulário ou devolver pela API; vazio se não falta nada. */
export function resumoDasFaltasFiscais(faltas: FaltasFiscaisDaEmpresa): string {
  const campos = (Object.keys(faltas) as CampoFiscalDaEmpresa[]).map((c) => ROTULOS[c])
  return campos.length ? `A nota fiscal exige estes dados da empresa: ${campos.join(', ')}.` : ''
}
