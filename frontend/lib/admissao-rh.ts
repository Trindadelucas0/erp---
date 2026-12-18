export const documentosAdmissao: Record<string, string> = {
  rg: 'RG', cpf: 'CPF', ctps: 'Carteira de Trabalho (CTPS)', titulo: 'Título de eleitor',
  certidao: 'Certidão de nascimento ou casamento', divorcio: 'Certidão de divórcio',
  certidao_filhos: 'Certidão de nascimento dos filhos', cpf_dependentes: 'CPF dos dependentes',
  escolaridade_filhos: 'Comprovante de escolaridade dos filhos',
  vacinacao_filhos: 'Cartão de vacinação dos filhos',
  residencia: 'Comprovante de residência', escolaridade: 'Comprovante de escolaridade',
  aso: 'Exame admissional (ASO)', foto: 'Foto 3×4',
}

export const estadosCivis = [
  { value: 'solteiro', label: 'Solteiro(a)' }, { value: 'casado', label: 'Casado(a)' },
  { value: 'divorciado', label: 'Divorciado(a)' }, { value: 'separado', label: 'Separado(a)' },
  { value: 'viuvo', label: 'Viúvo(a)' },
]

export const escolaridades = [
  'Analfabeto', 'Até o 5º ano incompleto', '5º ano completo', 'Do 6º ao 9º ano incompleto', 'Fundamental completo',
  'Médio incompleto', 'Médio completo', 'Superior incompleto', 'Superior completo', 'Pós-graduação', 'Mestrado', 'Doutorado',
].map((label, i) => ({ value: String(i + 1).padStart(2, '0'), label }))

export function dataAdmissaoBr(iso: string | null | undefined) {
  return iso?.slice(0, 10).split('-').reverse().join('/') ?? '—'
}
