import { Prisma } from '@prisma/client'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { espelhoPonto } from '../ponto/ponto.js'
import { calcularComissaoVendas } from '../relatorios-vendas/relatorios-vendas.js'
import { calcularPremiacoesRh } from './premiacoes-rh.js'

const zero = new Prisma.Decimal(0)
const dataUtc = (s: string) => new Date(s + 'T00:00:00Z')
const iso = (d: Date) => d.toISOString().slice(0, 10)
const arredondar = (n: Prisma.Decimal) => n.toDecimalPlaces(2)
const indisponivel = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)

// Tabelas mensais de 2026, Portaria Interministerial MPS/MF 13/2026 e Receita Federal.
const faixasInss2026 = [['1621', '7.5'], ['2902.84', '9'], ['4354.27', '12'], ['8475.55', '14']]
const faixasIrrf2026 = [
  ['2428.80', '0', '0'], ['2826.65', '7.5', '182.16'], ['3751.05', '15', '394.16'],
  ['4664.68', '22.5', '675.49'], [null, '27.5', '908.73'],
]

export function inss2026(base: Prisma.Decimal) {
  let anterior = zero
  let resultado = zero
  for (const [teto, aliquota] of faixasInss2026) {
    const superior = Prisma.Decimal.min(base, teto)
    if (superior.lte(anterior)) break
    resultado = resultado.plus(superior.minus(anterior).mul(aliquota).div(100))
    anterior = superior
  }
  return arredondar(resultado)
}

export function irrf2026(rendimento: Prisma.Decimal, inss: Prisma.Decimal, dependentes: number) {
  const deducao = Prisma.Decimal.max(inss.plus(new Prisma.Decimal('189.59').mul(dependentes)), '607.20')
  const base = arredondar(Prisma.Decimal.max(0, rendimento.minus(deducao)))
  const faixa = faixasIrrf2026.find(([teto]) => teto === null || base.lte(teto))!
  const imposto = Prisma.Decimal.max(0, base.mul(faixa[1]!).div(100).minus(faixa[2]!))
  const reducao = rendimento.lte(5000) ? new Prisma.Decimal('312.89')
    : rendimento.lte(7350) ? Prisma.Decimal.max(0, new Prisma.Decimal('978.62').minus(rendimento.mul('0.133145'))) : zero
  return arredondar(Prisma.Decimal.max(0, imposto.minus(reducao)))
}

export async function gerarPreviaFolha(companyId: string, entrada: {
  funcionarioId: string; competencia: string; pagamentoEm: string; dependentes: number; comissaoConferida: Prisma.Decimal
  adicionais?: {
    minutosFalta: number; reflexos: Prisma.Decimal; feriasAntecipadas: Prisma.Decimal; inssFeriasRetido: Prisma.Decimal;
    irrfFeriasRetido: Prisma.Decimal; baseFerias: Prisma.Decimal;
  }
}) {
  const { funcionarioId, competencia, pagamentoEm, dependentes, comissaoConferida } = entrada
  if (!competencia.startsWith('2026-') || !pagamentoEm.startsWith('2026-')) {
    throw indisponivel('A prévia automática está configurada para a tabela legal de 2026.')
  }
  const inicio = competencia + '-01'
  const proximoMes = dataUtc(inicio)
  proximoMes.setUTCMonth(proximoMes.getUTCMonth() + 1)
  const fim = iso(new Date(proximoMes.getTime() - 86400000))
  const hoje = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  if (fim >= hoje || pagamentoEm < fim) throw indisponivel('Use uma competência encerrada e uma data de pagamento a partir do último dia do mês.')
  const vinculo = await db.funcionario.findFirst({
    where: { id: funcionarioId, companyId, pessoa: { companyId }, cargo: { companyId } },
    select: { cargoId: true, dataAdmissao: true, dataDesligamento: true,
      cargo: { select: { insalubridade: true, periculosidade: true } }, acesso: { select: { userId: true } },
      jornada: { select: { companyId: true, compensacao: true } },
    },
  })
  if (!vinculo) throw new ErroDaAplicacao('Funcionário não encontrado nesta empresa.', 404)
  if (vinculo.dataAdmissao > fim || (vinculo.dataDesligamento && vinculo.dataDesligamento <= fim)) {
    throw indisponivel('Confira o vínculo nesta competência. Em mês de desligamento, use Gerar rascunho de rescisão.')
  }
  const [salario, ferias, ponto, transporte, comissoes, regra, premiacoes] = await Promise.all([
    db.salarioCargoRh.findFirst({ where: { companyId, cargoId: vinculo.cargoId, vigencia: { lte: competencia } },
      orderBy: { vigencia: 'desc' },
    }),
    db.feriasProgramacao.findMany({ where: { companyId, periodo: { companyId, funcionarioId },
      canceladoEm: null, inicio: { lte: dataUtc(fim) }, fim: { gte: dataUtc(inicio) },
    }, select: { id: true, inicio: true, fim: true, abonoDias: true } }),
    espelhoPonto(companyId, funcionarioId, { inicio, fim }),
    db.valeTransporteRegistro.findFirst({ where: { companyId, funcionarioId, tipo: 'aprovacao', criadoEm: { lt: proximoMes } },
      orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }], select: { opta: true, trechos: { select: { tarifaGravada: true, repeticoes: true } } },
    }),
    vinculo.acesso ? calcularComissaoVendas(companyId, competencia) : null,
    db.regraFolhaRh.findFirst({ where: { companyId, vigencia: { lte: competencia } }, orderBy: { vigencia: 'desc' } }),
    calcularPremiacoesRh(companyId, funcionarioId, vinculo.cargoId, competencia),
  ])
  if (!salario) throw indisponivel('Cadastre o salário de referência do cargo para esta competência.')
  if (!ponto.jornada || ponto.dias.some((d) => d.incompleto)) throw indisponivel('Configure a jornada e ajuste as marcações de ponto incompletas.')
  const diasVinculo = ponto.dias.filter((d) => d.data >= vinculo.dataAdmissao)
  const diasFerias = diasVinculo.filter((d) => ferias.some((f) => d.data >= iso(f.inicio) && d.data <= iso(f.fim)))
  if (diasFerias.some((d) => d.trabalhado > 0) || ferias.some((f) => f.abonoDias > 0)) {
    throw indisponivel('Confira férias com trabalho registrado ou abono pecuniário pelo lançamento revisado.')
  }
  const diasPonto = diasVinculo.filter((d) => !diasFerias.includes(d))
  const divergencia = diasPonto.some((d) => d.previsto !== d.trabalhado)
  const risco = vinculo.cargo.periculosidade || vinculo.cargo.insalubridade !== 'nao'
  const parcial = vinculo.dataAdmissao > inicio
  if ((divergencia || risco || parcial || diasFerias.length) && !regra) throw indisponivel('Cadastre uma regra de folha vigente em Salários.')
  const confirmado = entrada.adicionais
  if ((divergencia || diasFerias.length) && !confirmado) throw indisponivel('Confira o ponto e informe os dados complementares de férias e descontos.')
  const faltaMaxima = diasPonto.reduce((soma, d) => soma + Math.max(0, (d.previsto ?? 0) - d.trabalhado), 0)
  if (confirmado && confirmado.minutosFalta > faltaMaxima) throw indisponivel('Os minutos a descontar excedem as divergências do ponto.')
  if (risco && vinculo.cargo.periculosidade && vinculo.cargo.insalubridade !== 'nao') {
    throw indisponivel('Confira qual adicional de risco está vigente. O rascunho exige uma única rubrica de risco.')
  }
  if (vinculo.cargo.insalubridade !== 'nao' && !regra?.baseInsalubridade.gt(0)) throw indisponivel('Informe a base de insalubridade na regra vigente.')
  if (diasFerias.length && !confirmado?.baseFerias.gt(0)) throw indisponivel('Informe a base de férias conferida para os dias da competência.')
  if (!diasFerias.length && confirmado && [confirmado.baseFerias, confirmado.feriasAntecipadas, confirmado.inssFeriasRetido, confirmado.irrfFeriasRetido].some((v) => v.gt(0))) {
    throw indisponivel('A competência não tem férias aprovadas para esses lançamentos.')
  }
  const comissaoApurada = comissoes?.vendedores.find((v) => v.id === vinculo.acesso?.userId)
  if (comissaoApurada?.comissao === null) throw indisponivel('Cadastre a regra de comissão do vendedor antes de gerar a prévia.')
  if (comissaoApurada?.comissao?.gt(0) && comissaoConferida.lt(comissaoApurada.comissao)) {
    throw indisponivel('Informe o total variável conferido pelo RH, com a comissão apurada e os reflexos aplicáveis.')
  }
  const divisorDias = ponto.dias.length
  const diasSalario = diasVinculo.length - diasFerias.length
  const salarioPeriodo = arredondar(salario.valor.mul(diasSalario).div(divisorDias))
  const graus: Record<string, number> = { nao: 0, minimo: 10, medio: 20, maximo: 40 }
  const adicionalMensal = vinculo.cargo.periculosidade ? salario.valor.mul('0.30')
    : (regra?.baseInsalubridade ?? zero).mul(graus[vinculo.cargo.insalubridade] ?? 0).div(100)
  const adicional = arredondar(adicionalMensal.mul(diasSalario).div(divisorDias))
  const hora = regra ? salario.valor.plus(adicionalMensal).div(regra.divisorHoras) : zero
  const minutosExtras = diasPonto.reduce((soma, d) => soma + (d.previsto && vinculo.jornada?.compensacao !== 'banco_horas' ? Math.max(0, d.trabalhado - d.previsto) : 0), 0)
  const minutosDescanso = diasPonto.reduce((soma, d) => soma + (!d.previsto ? d.trabalhado : 0), 0)
  const extras = arredondar(hora.mul(minutosExtras).div(60).mul((regra?.extraUtil ?? zero).div(100).plus(1)))
  const extrasDescanso = arredondar(hora.mul(minutosDescanso).div(60).mul((regra?.extraDescanso ?? zero).div(100).plus(1)))
  const faltas = arredondar(hora.mul(confirmado?.minutosFalta ?? 0).div(60))
  const reflexos = confirmado?.reflexos ?? zero
  const valorFerias = arredondar((confirmado?.baseFerias ?? zero).mul(diasFerias.length).div(30))
  const terco = arredondar(valorFerias.div(3))
  const baseMensal = Prisma.Decimal.max(0, salarioPeriodo.plus(comissaoConferida).plus(adicional).plus(extras).plus(extrasDescanso).plus(reflexos).minus(faltas))
  const inssBaseMensal = inss2026(baseMensal)
  const inssApurado = inss2026(baseMensal.plus(valorFerias).plus(terco))
  if (confirmado && confirmado.inssFeriasRetido.gt(inssApurado)) throw indisponivel('O INSS de férias informado excede a contribuição apurada.')
  const inss = inssApurado.minus(confirmado?.inssFeriasRetido ?? zero)
  const irrf = irrf2026(baseMensal.plus(premiacoes.valor), inssBaseMensal, dependentes)
  const diasPresenciais = diasPonto.filter((d) => d.trabalhado > 0).length
  const custoVt = transporte?.opta ? transporte.trechos.reduce((soma, t) =>
    soma.plus(t.tarifaGravada.mul(t.repeticoes).mul(diasPresenciais)), zero) : zero
  const vt = arredondar(Prisma.Decimal.min(custoVt, salarioPeriodo.mul('0.06')))
  const linhas: { tipo: 'provento' | 'desconto'; descricao: string; valor: Prisma.Decimal }[] = [
    { tipo: 'provento', descricao: parcial ? 'Saldo de salário na admissão' : 'Salário mensal', valor: salarioPeriodo },
    { tipo: 'provento', descricao: 'Remuneração variável conferida', valor: comissaoConferida },
    { tipo: 'provento', descricao: 'Adicional de risco', valor: adicional },
    { tipo: 'provento', descricao: 'Horas extras em dia útil', valor: extras },
    { tipo: 'provento', descricao: 'Horas extras em descanso e feriado', valor: extrasDescanso },
    { tipo: 'provento', descricao: 'Reflexos conferidos da remuneração variável', valor: reflexos },
    { tipo: 'provento', descricao: 'Premiações do mês', valor: premiacoes.valor },
    { tipo: 'provento', descricao: 'Férias gozadas na competência', valor: valorFerias },
    { tipo: 'provento', descricao: 'Terço de férias', valor: terco },
    { tipo: 'desconto', descricao: 'Faltas e atrasos conferidos', valor: faltas },
    { tipo: 'desconto', descricao: 'Adiantamento líquido de férias', valor: confirmado?.feriasAntecipadas ?? zero },
    { tipo: 'desconto', descricao: 'INSS de férias já retido', valor: confirmado?.inssFeriasRetido ?? zero },
    { tipo: 'desconto', descricao: 'IRRF de férias já retido', valor: confirmado?.irrfFeriasRetido ?? zero },
    { tipo: 'desconto', descricao: 'INSS', valor: inss },
    { tipo: 'desconto', descricao: 'IRRF', valor: irrf },
    { tipo: 'desconto', descricao: 'Vale-transporte', valor: vt },
  ]
  return {
    linhas: linhas.filter((linha) => linha.valor.gt(0)),
    referencia: { competencia, pagamentoEm, dependentes, vigenciaSalario: salario.vigencia, vigenciaRegra: regra?.vigencia ?? null,
      diasPresenciais, diasSalario, ferias: ferias.map((f) => f.id), minutosExtras, minutosDescanso,
      minutosFalta: confirmado?.minutosFalta ?? 0, baseFerias: confirmado?.baseFerias.toString() ?? '0',
      baseMensal: baseMensal.toString(), premiacoes: premiacoes.regras, avisosPremiacao: premiacoes.avisos,
      inssApurado: inssApurado.toString(), tabela: '2026' },
  }
}
