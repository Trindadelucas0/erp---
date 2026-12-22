/**
 * Contratação: dados e documentos de admissão. Ao concluir, gera o funcionário.
 * Os dados pessoais seguem o que o eSocial exige no evento S-2200 (admissão), que
 * deve ser enviado até o dia anterior ao início do trabalho.
 */
import { normalizarCpf, validarCpf } from '../documentos'
import { interpretarContratoExperiencia } from '../funcionarios'
import type { TrechoVT } from './vale-transporte'

/** Arquivo anexado pelo contratado (fica em dados/admissoes/<id>/, fora do banco). */
export type ArquivoDocumento = { id: string; nome: string; tipo: string; tamanho: number; enviadoEm: string }

export type DocumentoAdmissao = {
  chave: string
  nome: string
  obrigatorio: boolean
  entregue: boolean
  observacao?: string
  arquivos?: ArquivoDocumento[]
}

/**
 * Documentos que a empresa providencia (o contratado não precisa anexar para enviar).
 * Vazio hoje: o exame admissional (ASO) também é anexado pelo contratado.
 */
export const DOCUMENTOS_DA_EMPRESA = new Set<string>()

/** Os documentos vão em foto ou PDF. As fotos são reduzidas e comprimidas no aparelho antes do envio. */
export const TIPOS_ARQUIVO_ACEITOS = ['application/pdf', 'image/jpeg', 'image/png'] as const
/** Limite da foto já comprimida (ao chegar no servidor). */
export const TAMANHO_MAXIMO_IMAGEM = 3 * 1024 * 1024
/** PDF não é comprimido: limite menor que o de antes para não pesar no armazenamento. */
export const TAMANHO_MAXIMO_PDF = 5 * 1024 * 1024
/** Foto original escolhida no celular (antes de comprimir). */
export const TAMANHO_MAXIMO_FOTO_ORIGINAL = 30 * 1024 * 1024
export const DIAS_VALIDADE_LINK = 15

/**
 * Quando o documento é exigido:
 *   maior18     → só a partir de 18 anos (título de eleitor)
 *   divorciado  → só se o estado civil for divorciado(a)
 *   filhos      → só se tiver filhos com menos de 14 anos (certidão, escolaridade e vacinação deles)
 *   dependentes → se tiver filhos menores de 14 ou dependentes para o IR
 */
export type CondicaoDocumento = 'maior18' | 'divorciado' | 'filhos' | 'dependentes'

export type DefinicaoDocumento = {
  chave: string
  nome: string
  obrigatorio: boolean
  condicao?: CondicaoDocumento
  /** Orientação mostrada ao contratado. */
  dica?: string
}

export const DOCUMENTOS_ADMISSAO: readonly DefinicaoDocumento[] = [
  { chave: 'rg', nome: 'RG', obrigatorio: true, dica: 'Frente e verso (pode ser a CNH, se preferir).' },
  { chave: 'cpf', nome: 'CPF', obrigatorio: true, dica: 'Se o número do CPF já aparece no RG ou na CNH, envie a mesma foto.' },
  { chave: 'ctps', nome: 'Carteira de Trabalho (CTPS)', obrigatorio: true, dica: 'De preferência a digital: print ou PDF da tela de dados pessoais do app Carteira de Trabalho Digital.' },
  { chave: 'titulo', nome: 'Título de eleitor', obrigatorio: false, condicao: 'maior18', dica: 'Obrigatório a partir de 18 anos. Vale o print do e-Título.' },
  { chave: 'certidao', nome: 'Certidão de nascimento ou casamento', obrigatorio: false },
  { chave: 'divorcio', nome: 'Certidão de divórcio', obrigatorio: false, condicao: 'divorciado', dica: 'Só para quem é divorciado(a).' },
  { chave: 'certidao_filhos', nome: 'Certidão de nascimento dos filhos', obrigatorio: false, condicao: 'filhos', dica: 'Dos filhos com menos de 14 anos.' },
  { chave: 'cpf_dependentes', nome: 'CPF dos dependentes', obrigatorio: false, condicao: 'dependentes', dica: 'Dos filhos e de quem for dependente no Imposto de Renda.' },
  { chave: 'escolaridade_filhos', nome: 'Comprovante de escolaridade dos filhos (salário-família)', obrigatorio: false, condicao: 'filhos', dica: 'Declaração de matrícula ou frequência escolar dos filhos com menos de 14 anos.' },
  { chave: 'vacinacao_filhos', nome: 'Cartão de vacinação dos filhos', obrigatorio: false, condicao: 'filhos', dica: 'Dos filhos com menos de 14 anos (salário-família).' },
  { chave: 'residencia', nome: 'Comprovante de residência atualizado', obrigatorio: true, dica: 'Conta de água, luz, telefone ou internet dos últimos 3 meses.' },
  { chave: 'escolaridade', nome: 'Comprovante de escolaridade', obrigatorio: true, dica: 'Diploma, certificado ou histórico escolar.' },
  { chave: 'aso', nome: 'Exame admissional (ASO)', obrigatorio: true, dica: 'Faça o exame na Clínica Brasil Central, no centro de Taguatinga, e anexe o atestado (ASO – Atestado de Saúde Ocupacional) que a clínica entrega.' },
  { chave: 'foto', nome: 'Foto 3x4', obrigatorio: true, dica: 'Foto do rosto, de frente, com fundo claro.' },
]

/** Dados que decidem quais documentos condicionais são exigidos. */
type BaseExigencia = Partial<Pick<Admissao, 'dataNascimento' | 'dataAdmissao' | 'estadoCivil' | 'filhosMenores14' | 'dependentesIrrf'>>

/** O documento é exigido para esta admissão? Documentos que saíram da lista não são mais exigidos. */
export function documentoExigido(chave: string, a: BaseExigencia, hoje = new Date().toISOString().slice(0, 10)): boolean {
  const def = DOCUMENTOS_ADMISSAO.find((d) => d.chave === chave)
  if (!def) return false
  switch (def.condicao) {
    case 'maior18':
      // Sem a data de nascimento ainda, pede (o contratado vê o aviso).
      return !a.dataNascimento || idadeEm(a.dataNascimento, a.dataAdmissao || hoje) >= 18
    case 'divorciado':
      return a.estadoCivil === 'divorciado'
    case 'filhos':
      return Number(a.filhosMenores14 ?? 0) > 0
    case 'dependentes':
      return Number(a.filhosMenores14 ?? 0) > 0 || Number(a.dependentesIrrf ?? 0) > 0
    default:
      return def.obrigatorio
  }
}

/**
 * Lista de documentos da admissão na ordem atual, mantendo o que já foi entregue.
 * Documentos de versões antigas da lista só continuam se tiverem arquivo anexado.
 */
export function normalizarDocumentos(atuais: DocumentoAdmissao[] | undefined): DocumentoAdmissao[] {
  const lista = atuais ?? []
  const novos = DOCUMENTOS_ADMISSAO.map((def) => {
    const atual = lista.find((d) => d.chave === def.chave)
    return { chave: def.chave, nome: def.nome, obrigatorio: def.obrigatorio, entregue: atual?.entregue ?? false, ...(atual?.observacao ? { observacao: atual.observacao } : {}), arquivos: atual?.arquivos ?? [] }
  })
  const antigos = lista.filter((d) => !DOCUMENTOS_ADMISSAO.some((def) => def.chave === d.chave) && d.arquivos?.length)
  return [...novos, ...antigos.map((d) => ({ ...d, obrigatorio: false }))]
}

export const PARENTESCOS = ['Mãe', 'Pai', 'Cônjuge / companheiro(a)', 'Filho(a)', 'Irmão(ã)', 'Avô / avó', 'Tio(a)', 'Amigo(a)', 'Outro'] as const

export const SEXOS = [
  { valor: 'F', rotulo: 'Feminino' },
  { valor: 'M', rotulo: 'Masculino' },
] as const

export const RACAS_COR = [
  { valor: 'branca', rotulo: 'Branca' },
  { valor: 'preta', rotulo: 'Preta' },
  { valor: 'parda', rotulo: 'Parda' },
  { valor: 'amarela', rotulo: 'Amarela' },
  { valor: 'indigena', rotulo: 'Indígena' },
  { valor: 'nao_informado', rotulo: 'Não informado' },
] as const

export const ESTADOS_CIVIS = [
  { valor: 'solteiro', rotulo: 'Solteiro(a)' },
  { valor: 'casado', rotulo: 'Casado(a)' },
  { valor: 'divorciado', rotulo: 'Divorciado(a)' },
  { valor: 'separado', rotulo: 'Separado(a)' },
  { valor: 'viuvo', rotulo: 'Viúvo(a)' },
] as const

export const GRAUS_INSTRUCAO = [
  { valor: '01', rotulo: 'Analfabeto' },
  { valor: '02', rotulo: 'Até o 5º ano incompleto' },
  { valor: '03', rotulo: '5º ano completo' },
  { valor: '04', rotulo: 'Do 6º ao 9º ano incompleto' },
  { valor: '05', rotulo: 'Fundamental completo' },
  { valor: '06', rotulo: 'Médio incompleto' },
  { valor: '07', rotulo: 'Médio completo' },
  { valor: '08', rotulo: 'Superior incompleto' },
  { valor: '09', rotulo: 'Superior completo' },
  { valor: '10', rotulo: 'Pós-graduação' },
  { valor: '11', rotulo: 'Mestrado' },
  { valor: '12', rotulo: 'Doutorado' },
] as const

/** PIS/PASEP/NIS: 11 dígitos com dígito verificador. */
export function validarPis(texto: string): boolean {
  const d = String(texto ?? '').replace(/\D/g, '')
  if (d.length !== 11 || /^(\d)\1+$/.test(d)) return false
  const pesos = [3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
  const soma = pesos.reduce((s, p, i) => s + p * Number(d[i]), 0)
  const resto = 11 - (soma % 11)
  return (resto >= 10 ? 0 : resto) === Number(d[10])
}

/** Idade completa em anos numa data. */
export function idadeEm(nascimento: string, data: string): number {
  const [an, mn, dn] = nascimento.split('-').map(Number)
  const [a, m, d] = data.split('-').map(Number)
  return a - an - (m < mn || (m === mn && d < dn) ? 1 : 0)
}
/**
 * aguardando_contratado → link gerado, o contratado preenche e anexa.
 * em_conferencia        → o contratado enviou; o RH confere e aprova (ou devolve).
 * em_andamento          → preenchida pelo próprio RH (sem link).
 * concluida             → aprovada: o funcionário foi cadastrado.
 */
export type StatusAdmissao = 'aguardando_contratado' | 'em_conferencia' | 'em_andamento' | 'concluida' | 'cancelada'

export const ROTULO_STATUS_ADMISSAO: Record<StatusAdmissao, string> = {
  aguardando_contratado: 'Aguardando o contratado',
  em_conferencia: 'Para conferir',
  em_andamento: 'Em andamento',
  concluida: 'Aprovada',
  cancelada: 'Cancelada',
}

/** Campos que o contratado preenche pelo link (o resto é do RH). */
export const CAMPOS_DO_CONTRATADO = [
  'nome',
  'rg',
  'dataNascimento',
  'sexo',
  'racaCor',
  'estadoCivil',
  'grauInstrucao',
  'nacionalidade',
  'pis',
  'primeiroEmprego',
  'telefone',
  'email',
  'cep',
  'logradouro',
  'numero',
  'bairro',
  'cidade',
  'estado',
  'dependentesIrrf',
  'filhosMenores14',
  'optaValeTransporte',
  'vtTrajeto',
  'banco',
  'agencia',
  'conta',
  'digitoConta',
  'tipoConta',
  'chavePix',
  'emergenciaNome',
  'emergenciaTelefone',
  'emergenciaParentesco',
] as const

/**
 * Campos do contrato: só o RH altera, mesmo enquanto o contratado preenche. O salário não é da
 * admissão: vem da regra de salário do cargo (Pessoas › Salários).
 */
export const CAMPOS_DO_RH = ['cargoId', 'jornadaId', 'empresaIds', 'dataAdmissao', 'contratoExperiencia', 'observacoes'] as const

export type Admissao = {
  id: string
  status: StatusAdmissao
  cpf: string
  nome: string
  rg: string
  dataNascimento: string
  sexo: string
  racaCor: string
  estadoCivil: string
  grauInstrucao: string
  nacionalidade: string
  pis: string
  /** Primeiro emprego: ainda não tem PIS (a empresa cadastra pelo eSocial). */
  primeiroEmprego: boolean
  telefone: string
  email: string
  cep: string
  logradouro: string
  numero: string
  bairro: string
  cidade: string
  estado: string
  cargoId: string
  jornadaId: string
  empresaIds: string[]
  dataAdmissao: string
  contratoExperiencia: string
  salario: number | null
  /** Dependentes para o IRRF. */
  dependentesIrrf: number
  /** Optou pelo vale-transporte (desconto de até 6% do salário). */
  optaValeTransporte: boolean
  /**
   * Conduções que o contratado declarou (opcional; escolhidas da lista de linhas da empresa).
   * O RH confirma ou define o trajeto ao aprovar a contratação.
   */
  vtTrajeto: TrechoVT[]
  /** Trajeto que o RH aprovou junto com a contratação (o que vale no contracheque). */
  vtAprovado?: TrechoVT[] | null
  /** Por que o aprovado é diferente do declarado. */
  vtMotivoAjuste?: string
  /** Filhos com menos de 14 anos (salário-família e documentos dos filhos). */
  filhosMenores14: number
  /**
   * Conta para o pagamento do salário. Ao aprovar, vai para o cadastro único de contas
   * da pessoa (por CPF), o mesmo que cliente e fornecedor usam.
   */
  banco: string
  agencia: string
  conta: string
  digitoConta: string
  tipoConta: '' | 'corrente' | 'poupanca'
  chavePix: string
  /** Contato para emergência. */
  emergenciaNome: string
  emergenciaTelefone: string
  emergenciaParentesco: string
  documentos: DocumentoAdmissao[]
  observacoes: string
  funcionarioId?: string | null
  concluidaEm?: string | null
  /** Link do contratado (token) e validade. */
  linkToken?: string | null
  linkExpiraEm?: string | null
  linkGeradoPor?: string | null
  /** Quando o contratado enviou para conferência. */
  enviadaEm?: string | null
  /** O contratado já definiu a senha de acesso (a senha em si nunca sai da API). */
  temSenha?: boolean
  /** O RH devolveu ao contratado para corrigir. */
  devolucao?: { motivo: string; por: string; em: string } | null
}

/** O vínculo acabou: tem data de desligamento e ela já chegou. */
export function vinculoEncerrado(f: Record<string, unknown>, hoje: string): boolean {
  const data = String(f.dataDesligamento ?? '').slice(0, 10)
  return !!data && data <= hoje
}

/** Ainda trabalha hoje: sem desligamento, em aviso prévio (data futura) ou no último dia. */
export function aindaTrabalha(f: object, hoje: string): boolean {
  const data = String((f as { dataDesligamento?: string | null }).dataDesligamento ?? '').slice(0, 10)
  return !data || data >= hoje
}

/**
 * Cadastro de funcionário de um CPF. Quem foi recontratado tem mais de um:
 * vale o vínculo em vigor e, sem nenhum em vigor, o mais recente.
 */
export function funcionarioDoCpf<T extends Record<string, unknown>>(
  funcionarios: T[],
  cpf: string,
  hoje: string
): T | undefined {
  const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
  const doCpf = funcionarios.filter((f) => digitos(f.cpf) === digitos(cpf) && digitos(cpf).length === 11)
  return (
    doCpf.find((f) => !vinculoEncerrado(f, hoje)) ??
    [...doCpf].sort((a, b) => String(b.dataAdmissao ?? '').localeCompare(String(a.dataAdmissao ?? '')))[0]
  )
}

export function novaAdmissao(): Omit<Admissao, 'id'> {
  return {
    status: 'em_andamento',
    cpf: '',
    nome: '',
    rg: '',
    dataNascimento: '',
    sexo: '',
    racaCor: '',
    estadoCivil: '',
    grauInstrucao: '',
    nacionalidade: 'Brasileira',
    pis: '',
    primeiroEmprego: false,
    telefone: '',
    email: '',
    cep: '',
    logradouro: '',
    numero: '',
    bairro: '',
    cidade: '',
    estado: '',
    cargoId: '',
    jornadaId: '',
    empresaIds: [],
    dataAdmissao: '',
    contratoExperiencia: '45/45',
    salario: null,
    dependentesIrrf: 0,
    optaValeTransporte: false,
    vtTrajeto: [],
    filhosMenores14: 0,
    banco: '',
    agencia: '',
    conta: '',
    digitoConta: '',
    tipoConta: '',
    chavePix: '',
    emergenciaNome: '',
    emergenciaTelefone: '',
    emergenciaParentesco: '',
    documentos: normalizarDocumentos([]),
    observacoes: '',
  }
}

/** O que falta para concluir a admissão. Vazio = pode concluir. */
export function pendenciasDaAdmissao(a: Omit<Admissao, 'id'>): string[] {
  const p: string[] = []
  const cpf = normalizarCpf(a.cpf)
  if (!cpf || !validarCpf(cpf)) p.push('CPF válido')
  if (!a.nome.trim()) p.push('Nome')
  if (!a.dataNascimento) p.push('Data de nascimento')
  if (!a.sexo) p.push('Sexo')
  if (!a.racaCor) p.push('Raça/cor')
  if (!a.estadoCivil) p.push('Estado civil')
  if (!a.grauInstrucao) p.push('Grau de instrução')
  if (a.pis && !validarPis(a.pis)) p.push('PIS/NIS válido (confira os dígitos)')
  if (a.dataNascimento && a.dataAdmissao && idadeEm(a.dataNascimento, a.dataAdmissao) < 16) {
    p.push('Idade mínima de 16 anos na admissão (14 só como aprendiz) — CF art. 7º, XXXIII')
  }
  if (!Number.isInteger(Number(a.dependentesIrrf ?? 0)) || Number(a.dependentesIrrf ?? 0) < 0) p.push('Número de dependentes válido')
  if (!a.cargoId) p.push('Cargo')
  if (!a.jornadaId) p.push('Jornada')
  if (!a.empresaIds.length) p.push('Empresa')
  if (!a.dataAdmissao) p.push('Data de admissão')
  if (interpretarContratoExperiencia(a.contratoExperiencia).erro) p.push('Contrato de experiência válido')
  for (const d of normalizarDocumentos(a.documentos)) if (documentoExigido(d.chave, a) && !d.entregue) p.push(`Documento: ${d.nome}`)
  return p
}

/** O que falta para o contratado enviar pelo link. Vazio = pode enviar. */
export function pendenciasDoContratado(a: Omit<Admissao, 'id'>, temSenha: boolean): string[] {
  const p: string[] = []
  if (!a.nome.trim()) p.push('Nome completo')
  if (!a.dataNascimento) p.push('Data de nascimento')
  if (!a.sexo) p.push('Sexo')
  if (!a.racaCor) p.push('Raça/cor')
  if (!a.estadoCivil) p.push('Estado civil')
  if (!a.grauInstrucao) p.push('Grau de instrução')
  if (!a.telefone.trim()) p.push('Telefone')
  if (!a.email.trim()) p.push('E-mail')
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a.email.trim())) p.push('E-mail válido')
  if (!a.cep.trim() || !a.logradouro.trim() || !a.numero.trim() || !a.cidade.trim() || !a.estado.trim()) p.push('Endereço completo')
  if (!a.pis && !a.primeiroEmprego) p.push('Número do PIS/PASEP (ou marque “primeiro emprego”)')
  if (a.pis && !validarPis(a.pis)) p.push('PIS/PASEP válido (confira os dígitos)')
  if (!a.banco.trim() || !a.agencia.trim() || !a.conta.trim() || !a.digitoConta.trim()) p.push('Dados da conta (banco, agência, conta e dígito)')
  if (!a.chavePix.trim()) p.push('Chave PIX')
  if (!a.emergenciaNome.trim() || !a.emergenciaTelefone.trim() || !a.emergenciaParentesco.trim()) p.push('Contato para emergência (nome, telefone e parentesco)')
  if (a.dataNascimento && a.dataAdmissao && idadeEm(a.dataNascimento, a.dataAdmissao) < 16) p.push('Idade mínima de 16 anos')
  for (const d of normalizarDocumentos(a.documentos)) {
    if (documentoExigido(d.chave, a) && !DOCUMENTOS_DA_EMPRESA.has(d.chave) && !(d.arquivos?.length || d.entregue)) p.push(`Anexo: ${d.nome}`)
  }
  if (!temSenha) p.push('Senha de acesso ao sistema')
  return p
}

export function progressoDocumentos(a: Pick<Admissao, 'documentos'> & BaseExigencia) {
  const documentos = normalizarDocumentos(a.documentos)
  const obrigatorios = documentos.filter((d) => documentoExigido(d.chave, a))
  return {
    entregues: documentos.filter((d) => d.entregue).length,
    total: documentos.length,
    obrigatoriosEntregues: obrigatorios.filter((d) => d.entregue).length,
    obrigatorios: obrigatorios.length,
  }
}
