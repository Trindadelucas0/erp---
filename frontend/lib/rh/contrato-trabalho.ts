/**
 * Contrato individual de trabalho (CLT), montado com os dados da contratação e enviado
 * para assinatura na ZapSign (markdown_text). Modelo padrão: deve ser revisado pelo
 * jurídico/contador da empresa antes de usar de verdade.
 */
import { interpretarContratoExperiencia } from '../funcionarios'
import { formatarMoeda } from './folha'

export type DadosContratoTrabalho = {
  empresa: { razao: string; cnpj: string; endereco: string; cidade: string; estado: string }
  colaborador: {
    nome: string
    cpf: string
    rg?: string
    pis?: string
    nacionalidade?: string
    estadoCivil?: string
    endereco: string
  }
  cargo: { nome: string; cbo?: string }
  /** Salário mensal. */
  salario: number | null
  /** Resumo da jornada (dias, horários, horas por dia e por semana). */
  /** compensacao: banco de horas ou hora extra (da jornada). */
  jornada: { nome: string; resumo: string; compensacao?: 'hora_extra' | 'banco_horas' | '' }
  dataAdmissao: string
  /** Ex.: "45/45". Vazio = prazo indeterminado desde o início. */
  contratoExperiencia: string
  /** Data da emissão (AAAA-MM-DD). */
  hoje: string
}

const ESTADO_CIVIL: Record<string, string> = {
  solteiro: 'solteiro(a)',
  casado: 'casado(a)',
  divorciado: 'divorciado(a)',
  separado: 'separado(a)',
  viuvo: 'viúvo(a)',
}

export function dataPorExtenso(iso: string): string {
  const meses = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro']
  const [a, m, d] = iso.slice(0, 10).split('-').map(Number)
  if (!a || !m || !d) return iso
  return `${d} de ${meses[m - 1]} de ${a}`
}

const dataBr = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')

function mascaraCpf(v: string) {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length === 11 ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : v
}

function mascaraCnpj(v: string) {
  const d = String(v ?? '').replace(/\D/g, '')
  return d.length === 14 ? `${d.slice(0, 2)}.${d.slice(2, 5)}.${d.slice(5, 8)}/${d.slice(8, 12)}-${d.slice(12)}` : v
}

/** O que falta para gerar o contrato. Vazio = pode gerar. */
export function pendenciasContrato(d: DadosContratoTrabalho): string[] {
  const p: string[] = []
  if (!d.empresa.razao.trim() || !d.empresa.cnpj.replace(/\D/g, '')) p.push('dados da empresa (razão social e CNPJ)')
  if (!d.colaborador.nome.trim() || d.colaborador.cpf.replace(/\D/g, '').length !== 11) p.push('nome e CPF do colaborador')
  if (!d.cargo.nome.trim()) p.push('cargo')
  if (!(Number(d.salario) > 0)) p.push('salário (defina na contratação ou numa regra de salário do cargo)')
  if (!d.jornada.resumo.trim()) p.push('jornada')
  if (!d.dataAdmissao) p.push('data de admissão')
  return p
}

/** Texto do contrato em Markdown. */
export function montarContratoTrabalho(d: DadosContratoTrabalho): string {
  const exp = interpretarContratoExperiencia(d.contratoExperiencia || '')
  const periodos = exp.erro ? [] : exp.periodos
  const c = d.colaborador
  const qualificacao = [
    c.nacionalidade ? c.nacionalidade.toLowerCase() : 'brasileiro(a)',
    c.estadoCivil ? ESTADO_CIVIL[c.estadoCivil] ?? c.estadoCivil : '',
    `inscrito(a) no CPF sob o nº ${mascaraCpf(c.cpf)}`,
    c.rg ? `portador(a) do RG nº ${c.rg}` : '',
    c.pis ? `PIS/PASEP nº ${c.pis}` : '',
    c.endereco ? `residente em ${c.endereco}` : '',
  ]
    .filter(Boolean)
    .join(', ')

  const clausulaPrazo = periodos.length
    ? `O presente contrato é celebrado **a título de experiência**, pelo prazo de **${periodos[0]} dias**, com início em ${dataBr(d.dataAdmissao)}` +
      (periodos.length > 1
        ? `, podendo ser prorrogado uma única vez por mais **${periodos[1]} dias**, sem ultrapassar o total de 90 dias (arts. 445, parágrafo único, e 451 da CLT).`
        : `, sem ultrapassar o limite de 90 dias (art. 445, parágrafo único, da CLT).`) +
      ' Encerrado o período de experiência sem manifestação em contrário de qualquer das partes, o contrato passa a vigorar por **prazo indeterminado**.'
    : `O presente contrato vigora por **prazo indeterminado**, com início em ${dataBr(d.dataAdmissao)}.`

  const cbo = d.cargo.cbo ? ` (CBO ${d.cargo.cbo})` : ''
  const endEmpresa = [d.empresa.endereco, d.empresa.cidade && d.empresa.estado ? `${d.empresa.cidade}/${d.empresa.estado}` : d.empresa.cidade].filter(Boolean).join(', ')

  return [
    '# CONTRATO INDIVIDUAL DE TRABALHO',
    '',
    `**EMPREGADORA:** ${d.empresa.razao}, inscrita no CNPJ sob o nº ${mascaraCnpj(d.empresa.cnpj)}${endEmpresa ? `, com sede em ${endEmpresa}` : ''}.`,
    '',
    `**EMPREGADO(A):** ${c.nome}, ${qualificacao}.`,
    '',
    'As partes acima identificadas celebram o presente Contrato Individual de Trabalho, regido pela Consolidação das Leis do Trabalho (CLT) e pelas cláusulas a seguir.',
    '',
    '## Cláusula 1ª – Função',
    `O(A) EMPREGADO(A) é admitido(a) para exercer a função de **${d.cargo.nome}**${cbo}, comprometendo-se a executar as atividades inerentes ao cargo e outras compatíveis com a sua condição pessoal, conforme orientação da EMPREGADORA.`,
    '',
    '## Cláusula 2ª – Remuneração',
    `O(A) EMPREGADO(A) receberá o salário mensal de **${formatarMoeda(d.salario)}**, pago até o 5º (quinto) dia útil do mês seguinte ao trabalhado (art. 459, § 1º, da CLT), com os descontos previstos em lei.`,
    '',
    '## Cláusula 3ª – Jornada de trabalho',
    `A jornada de trabalho será a **${d.jornada.nome}**: ${d.jornada.resumo}, com intervalo para repouso e alimentação conforme a lei. ` +
      (d.jornada.compensacao === 'banco_horas'
        ? 'As horas trabalhadas além da jornada, e as não trabalhadas, serão lançadas em **banco de horas** e compensadas com folgas no prazo máximo de 6 (seis) meses, nos termos do art. 59, § 5º, da CLT; as horas não compensadas nesse prazo serão pagas como extras. '
        : 'As horas trabalhadas além da jornada serão pagas como **horas extras**, com o adicional mínimo de 50% (art. 7º, XVI, da Constituição Federal). ') +
      'O registro de ponto é obrigatório.',
    '',
    '## Cláusula 4ª – Prazo',
    clausulaPrazo,
    '',
    '## Cláusula 5ª – Local de trabalho',
    `O trabalho será prestado no estabelecimento da EMPREGADORA${endEmpresa ? ` (${endEmpresa})` : ''}, podendo haver transferência nos termos do art. 469 da CLT.`,
    '',
    '## Cláusula 6ª – Descontos',
    'Em caso de dano causado pelo(a) EMPREGADO(A), fica a EMPREGADORA autorizada a efetuar o desconto correspondente, nos termos do art. 462, § 1º, da CLT.',
    '',
    '## Cláusula 7ª – Normas internas',
    'O(A) EMPREGADO(A) obriga-se a cumprir o regulamento interno, as normas de segurança e saúde do trabalho e as orientações da EMPREGADORA.',
    '',
    '## Cláusula 8ª – Proteção de dados',
    'O(A) EMPREGADO(A) está ciente de que seus dados pessoais serão tratados pela EMPREGADORA para a execução deste contrato e o cumprimento de obrigações legais (Lei nº 13.709/2018 – LGPD), inclusive envio ao eSocial.',
    '',
    '## Cláusula 9ª – Foro',
    `Fica eleito o foro da Justiça do Trabalho${d.empresa.cidade ? ` de ${d.empresa.cidade}/${d.empresa.estado}` : ''} para dirimir questões oriundas deste contrato.`,
    '',
    'E, por estarem de acordo, as partes assinam eletronicamente o presente contrato.',
    '',
    `${d.empresa.cidade || 'Local'}, ${dataPorExtenso(d.hoje)}.`,
  ].join('\n')
}
