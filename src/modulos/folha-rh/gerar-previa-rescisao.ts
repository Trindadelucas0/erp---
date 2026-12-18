import { Prisma } from '@prisma/client'
import { clientePrisma as db } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { inss2026, irrf2026 } from './gerar-previa-folha.js'

const zero = new Prisma.Decimal(0)
const arredondar = (valor: Prisma.Decimal) => valor.toDecimalPlaces(2)
const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)

export async function gerarPreviaRescisao(companyId: string, entrada: {
  funcionarioId: string; competencia: string; pagamentoEm: string; dependentes: number;
  motivo: 'dispensa' | 'pedido' | 'acordo' | 'justa_causa' | 'fim_contrato';
  aviso: 'trabalhado' | 'indenizado' | 'descontado' | 'dispensado' | 'inaplicavel';
  diasAviso: number; diasSaldo: number; diasFeriasAdquiridas: number; diasFeriasEmDobro: number;
  diasDireitoFerias: number; avosFerias: number; avosDecimo: number; mediaVariavel: Prisma.Decimal;
  valoresMes: Prisma.Decimal; descontosFolha: Prisma.Decimal; adiantamento13: Prisma.Decimal;
  adiantamentoMensal: Prisma.Decimal; baseMultaFgts: Prisma.Decimal; observacao: string;
}) {
  const { funcionarioId, competencia, pagamentoEm, dependentes, motivo, aviso, diasAviso, diasSaldo,
    diasFeriasAdquiridas, diasFeriasEmDobro, diasDireitoFerias, avosFerias, avosDecimo, mediaVariavel,
    valoresMes, descontosFolha, adiantamento13, adiantamentoMensal, baseMultaFgts, observacao } = entrada
  if (!competencia.startsWith('2026-') || !pagamentoEm.startsWith('2026-')) throw conflito('Use a tabela de rescisão vigente em 2026.')
  const funcionario = await db.funcionario.findFirst({
    where: { companyId, id: funcionarioId, pessoa: { companyId }, cargo: { companyId } },
    select: { cargoId: true, dataAdmissao: true, dataDesligamento: true, tipoDesligamento: true },
  })
  if (!funcionario) throw new ErroDaAplicacao('Funcionário não encontrado nesta empresa.', 404)
  const desligamento = funcionario.dataDesligamento
  if (!desligamento?.startsWith(competencia) || pagamentoEm < desligamento) throw conflito('Informe a competência do desligamento e a data do pagamento.')
  const inicioVinculoNoMes = funcionario.dataAdmissao.startsWith(competencia) ? Number(funcionario.dataAdmissao.slice(-2)) : 1
  if (diasSaldo > Math.min(30, Number(desligamento.slice(-2)) - inicioVinculoNoMes + 1)) throw conflito('Os dias de saldo excedem o vínculo no mês.')
  if ((aviso === 'trabalhado' || aviso === 'indenizado') && aviso !== funcionario.tipoDesligamento) {
    throw conflito('O aviso conferido diverge do tipo cadastrado no desligamento.')
  }
  const avisos = {
    dispensa: ['trabalhado', 'indenizado'], pedido: ['trabalhado', 'descontado', 'dispensado'],
    acordo: ['trabalhado', 'indenizado'], justa_causa: ['inaplicavel'], fim_contrato: ['inaplicavel'],
  }
  if (!avisos[motivo].includes(aviso) || (['indenizado', 'descontado', 'trabalhado'].includes(aviso) !== (diasAviso > 0)) ||
      (motivo === 'justa_causa' && (avosFerias > 0 || avosDecimo > 0))) {
    throw conflito('Revise os dados de aviso e as verbas proporcionais do motivo informado.')
  }
  const salario = await db.salarioCargoRh.findFirst({ where: { companyId, cargoId: funcionario.cargoId, vigencia: { lte: competencia } },
    orderBy: { vigencia: 'desc' } })
  if (!salario) throw conflito('Cadastre o salário de referência do cargo para esta competência.')
  const base = salario.valor.plus(mediaVariavel)
  const fracao = (dias: number) => arredondar(base.mul(dias).div(30))
  const saldo = arredondar(salario.valor.mul(diasSaldo).div(30))
  const avisoPago = aviso === 'indenizado' ? arredondar(fracao(diasAviso).div(motivo === 'acordo' ? 2 : 1)) : zero
  const avisoDescontado = aviso === 'descontado' ? fracao(Math.min(30, diasAviso)) : zero
  const feriasAdquiridas = fracao(diasFeriasAdquiridas)
  const feriasDobradas = fracao(diasFeriasEmDobro * 2)
  const feriasProporcionais = arredondar(base.mul(diasDireitoFerias).mul(avosFerias).div(360))
  const terco = arredondar(feriasAdquiridas.plus(feriasDobradas).plus(feriasProporcionais).div(3))
  const decimo = arredondar(base.mul(avosDecimo).div(12))
  if (adiantamento13.gt(decimo)) throw conflito('Revise o adiantamento do 13º com o RH antes de gerar a rescisão.')
  const baseMensal = Prisma.Decimal.max(0, saldo.plus(valoresMes).minus(descontosFolha))
  const inss = inss2026(baseMensal)
  const inss13 = inss2026(decimo)
  const multaFgts = arredondar(baseMultaFgts.mul(motivo === 'acordo' ? '0.20' : motivo === 'dispensa' ? '0.40' : '0'))
  const linhas: { tipo: 'provento' | 'desconto'; descricao: string; valor: Prisma.Decimal }[] = [
    { tipo: 'provento', descricao: 'Saldo de salário', valor: saldo },
    { tipo: 'provento', descricao: 'Verbas salariais do mês conferidas', valor: valoresMes },
    { tipo: 'provento', descricao: 'Aviso prévio indenizado', valor: avisoPago },
    { tipo: 'provento', descricao: 'Férias adquiridas indenizadas', valor: feriasAdquiridas },
    { tipo: 'provento', descricao: 'Férias indenizadas em dobro', valor: feriasDobradas },
    { tipo: 'provento', descricao: 'Férias proporcionais indenizadas', valor: feriasProporcionais },
    { tipo: 'provento', descricao: 'Terço de férias indenizadas', valor: terco },
    { tipo: 'provento', descricao: '13º proporcional da rescisão', valor: decimo },
    { tipo: 'desconto', descricao: 'Aviso prévio descontado', valor: avisoDescontado },
    { tipo: 'desconto', descricao: 'Adiantamento do 13º', valor: adiantamento13 },
    { tipo: 'desconto', descricao: 'Adiantamento salarial', valor: adiantamentoMensal },
    { tipo: 'desconto', descricao: 'Dedução salarial conferida', valor: descontosFolha },
    { tipo: 'desconto', descricao: 'INSS mensal', valor: inss },
    { tipo: 'desconto', descricao: 'INSS sobre 13º', valor: inss13 },
    { tipo: 'desconto', descricao: 'IRRF mensal', valor: irrf2026(baseMensal, inss, dependentes) },
    { tipo: 'desconto', descricao: 'IRRF sobre 13º', valor: irrf2026(decimo, inss13, dependentes) },
  ]
  return { linhas: linhas.filter((linha) => linha.valor.gt(0)), referencia: {
    competencia, pagamentoEm, dependentes, motivo, aviso, diasAviso, diasSaldo, desligamento,
    diasFeriasAdquiridas, diasFeriasEmDobro, diasDireitoFerias, avosFerias, avosDecimo, observacao,
    mediaVariavel: mediaVariavel.toString(), baseMensal: baseMensal.toString(),
    baseMultaFgts: baseMultaFgts.toString(), multaFgtsInformativa: multaFgts.toString(), vigenciaSalario: salario.vigencia,
    tabela: '2026',
  } }
}
