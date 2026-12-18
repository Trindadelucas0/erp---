import type { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { configuracaoComprasPadrao, esquemaConfiguracaoCompras, type ConfiguracaoCompras } from './esquema-configuracao-compras.js'

async function obter(companyId: string): Promise<ConfiguracaoCompras> {
  const row = await clientePrisma.configuracaoCompras.findUnique({ where: { companyId } })
  if (!row) return esquemaConfiguracaoCompras.parse(configuracaoComprasPadrao)
  return esquemaConfiguracaoCompras.parse({
    limiteMensalPadrao: row.limiteMensalPadrao == null ? null : Number(row.limiteMensalPadrao),
    limitesPorMes: row.limitesPorMes,
    limitesFornecedor: row.limitesFornecedor,
    limitesMarca: row.limitesMarca,
    politica: row.politica,
    alcadaAprovacao: row.alcadaAprovacao == null ? null : Number(row.alcadaAprovacao),
    alertaPercentual: row.alertaPercentual,
    metas: { ...configuracaoComprasPadrao.metas, ...(row.metas as object) },
    metasVolumeFornecedor: row.metasVolumeFornecedor,
  })
}

async function gravar(companyId: string, entrada: ConfiguracaoCompras, usuarioId: string) {
  const config = esquemaConfiguracaoCompras.parse(entrada)
  const ids = [...new Set([
    ...config.limitesFornecedor.map(f => f.fornecedorId),
    ...config.metasVolumeFornecedor.map(f => f.fornecedorId),
  ])]
  if (ids.length) {
    const fornecedores = await clientePrisma.pessoa.findMany({
      where: { companyId, id: { in: ids }, ativo: true, papeis: { some: { papel: 'fornecedor', ativo: true } } },
      select: { id: true, nome: true, nomeFantasia: true },
    })
    if (fornecedores.length !== ids.length) throw new ErroDaAplicacao('Fornecedor inválido para esta empresa', 400)
    const nomes = new Map(fornecedores.map(f => [f.id, f.nomeFantasia || f.nome]))
    config.limitesFornecedor = config.limitesFornecedor.map(f => ({ ...f, fornecedorNome: nomes.get(f.fornecedorId)! }))
    config.metasVolumeFornecedor = config.metasVolumeFornecedor.map(f => ({ ...f, fornecedorNome: nomes.get(f.fornecedorId)! }))
  }
  if (config.limitesMarca.length) {
    const marcas = await clientePrisma.produto.findMany({
      where: { companyId, ativo: true }, select: { marca: true }, distinct: ['marca'],
    })
    const nomes = new Map(marcas.map(p => [p.marca.toLocaleLowerCase('pt-BR'), p.marca]))
    if (config.limitesMarca.some(m => !nomes.has(m.marca.toLocaleLowerCase('pt-BR')))) {
      throw new ErroDaAplicacao('Marca inválida para esta empresa', 400)
    }
    config.limitesMarca = config.limitesMarca.map(m => ({ ...m, marca: nomes.get(m.marca.toLocaleLowerCase('pt-BR'))! }))
  }
  const antes = await clientePrisma.configuracaoCompras.findUnique({ where: { companyId } })
  const data = {
    limiteMensalPadrao: config.limiteMensalPadrao,
    limitesPorMes: config.limitesPorMes as Prisma.InputJsonValue,
    limitesFornecedor: config.limitesFornecedor as Prisma.InputJsonValue,
    limitesMarca: config.limitesMarca as Prisma.InputJsonValue,
    politica: config.politica,
    alcadaAprovacao: config.alcadaAprovacao,
    alertaPercentual: config.alertaPercentual,
    metas: config.metas as Prisma.InputJsonValue,
    metasVolumeFornecedor: config.metasVolumeFornecedor as Prisma.InputJsonValue,
  }
  const depois = await clientePrisma.configuracaoCompras.upsert({
    where: { companyId }, create: { companyId, ...data }, update: data,
  })
  await registrarAuditoria({ usuarioId, acao: antes ? 'atualizar' : 'criar', entidade: 'ConfiguracaoCompras', entidadeId: depois.id,
    valoresAntes: antes ? { ...antes } : null, valoresDepois: { companyId, ...config } })
  return config
}

export const servicoConfiguracaoCompras = { obter, gravar }
