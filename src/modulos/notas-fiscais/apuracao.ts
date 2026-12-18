import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { servicoFocusNfe } from '../focus-nfe/servico-focus-nfe.js'
import { detectarDocumentoFiscalXml, extrairCamposResumoDoXml, normalizarXmlNfe } from '../focus-nfe/parser-xml-nfe.js'
import type { AutorFiscal } from './emissao.js'

export const competenciaFiscalEsquema = z.string().regex(/^20\d{2}-(0[1-9]|1[0-2])$/)
const dinheiro = z.string().regex(/^\d{1,12}(?:[.,]\d{1,2})?$/).transform((v) => new Prisma.Decimal(v.replace(',', '.')))
export const apuracaoEsquema = z.object({
  icmsDebito: dinheiro, icmsCredito: dinheiro, pisDebito: dinheiro, pisCredito: dinheiro,
  cofinsDebito: dinheiro, cofinsCredito: dinheiro, irpj: dinheiro, csll: dinheiro,
  fonte: z.string().trim().min(3).max(300),
}).strict()

export async function importarEntradaFiscal(companyId: string, xmlBruto: string) {
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(xmlBruto)) throw new ErroDaAplicacao('Envie o XML da NF-e sem declarações externas.', 400)
  const xml = normalizarXmlNfe(xmlBruto)
  if (detectarDocumentoFiscalXml(xml) !== 'nfe55') throw new ErroDaAplicacao('Selecione o XML de uma NF-e modelo 55.', 400)
  const empresa = await clientePrisma.company.findFirst({ where: { id: companyId, active: true }, select: { cnpj: true } })
  const proprio = empresa?.cnpj.replace(/\D/g, '')
  const campos = extrairCamposResumoDoXml(xml)
  const destino = campos.cnpjDestinatario?.replace(/\D/g, '')
  if (!proprio || proprio.length !== 14 || proprio !== destino) {
    throw new ErroDaAplicacao('A NF-e precisa ter o CNPJ da empresa ativa como destinatário.', 409)
  }
  const protocolo = /<(?:\w+:)?infProt\b[^>]*>([\s\S]*?)<\/(?:\w+:)?infProt>/i.exec(xml)?.[1] ?? ''
  const chave = /<(?:\w+:)?chNFe>\s*(\d{44})\s*<\/(?:\w+:)?chNFe>/i.exec(protocolo)?.[1]
  if (!chave || chave !== campos.chaveNfe ||
      !/<(?:\w+:)?cStat>\s*(100|150)\s*<\/(?:\w+:)?cStat>/i.test(protocolo)) {
    throw new ErroDaAplicacao('Selecione o XML processado com protocolo de autorização da NF-e.', 400)
  }
  return servicoFocusNfe.importarXml(companyId, xml)
}

export async function consultarApuracao(companyId: string, competencia: string) {
  const inicio = new Date(competencia + '-01T03:00:00Z')
  const fim = new Date(inicio)
  fim.setUTCMonth(fim.getUTCMonth() + 1)
  return clientePrisma.$transaction(async (tx) => {
    const salvo = await tx.apuracaoFiscalCompetencia.findUnique({ where: { companyId_competencia: { companyId, competencia } } })
    const entradas = await tx.nfeRecebida.aggregate({
      where: { companyId, tipoDocumento: 'nfe55', statusEntrada: 'entrada_consolidada', dataEmissao: { gte: inicio, lt: fim } },
      _sum: { valorTotal: true }, _count: true,
    })
    const testes = await tx.notaFiscalEmissao.count({
      where: { companyId, homologacao: true, emitidaEm: { gte: inicio, lt: fim }, status: 'autorizada' },
    })
    const saldos = salvo ? [
      { tributo: 'ICMS', debito: salvo.icmsDebito, credito: salvo.icmsCredito },
      { tributo: 'PIS', debito: salvo.pisDebito, credito: salvo.pisCredito },
      { tributo: 'COFINS', debito: salvo.cofinsDebito, credito: salvo.cofinsCredito },
    ].map((linha) => ({
      ...linha,
      aRecolher: Prisma.Decimal.max(0, linha.debito.minus(linha.credito)),
      saldoCredor: Prisma.Decimal.max(0, linha.credito.minus(linha.debito)),
    })) : []
    return { salvo, saldos, notasDeEntrada: entradas._count, valorDeEntrada: entradas._sum.valorTotal, notasDeTeste: testes }
  }, { isolationLevel: 'RepeatableRead' })
}

export async function salvarApuracao({ companyId, usuarioId }: AutorFiscal, competencia: string, dados: z.output<typeof apuracaoEsquema>) {
  await clientePrisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Company" WHERE id = ${companyId} FOR NO KEY UPDATE`
    const atual = await tx.apuracaoFiscalCompetencia.findUnique({ where: { companyId_competencia: { companyId, competencia } } })
    const salvo = await tx.apuracaoFiscalCompetencia.upsert({
      where: { companyId_competencia: { companyId, competencia } },
      create: { companyId, competencia, ...dados, atualizadoPor: usuarioId }, update: { ...dados, atualizadoPor: usuarioId },
    })
    const valores = (registro: typeof salvo) => {
      const { id: _id, companyId: _empresa, atualizadoPor: _autor, atualizadoEm: _data, ...campos } = registro
      return JSON.parse(JSON.stringify(campos)) as Prisma.InputJsonObject
    }
    await tx.logDeAuditoria.create({ data: {
      usuarioId, acao: 'salvar_apuracao', entidade: 'ApuracaoFiscalCompetencia', entidadeId: salvo.id,
      valoresAntes: atual ? valores(atual) : undefined, valoresDepois: valores(salvo),
    } })
  })
}
