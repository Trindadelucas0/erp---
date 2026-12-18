import { Prisma } from '@prisma/client'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'

export async function consultarIndicadoresEstoque(companyId: string) {
  const ha30Dias = new Date(Date.now() - 30 * 86_400_000)
  const ha90Dias = new Date(Date.now() - 90 * 86_400_000)
  const [saldos, ativos, posicoes, bloqueados, contagens, guardasAbertas, guardasConcluidas,
    reposicoesAbertas, contagensAbertas, entregas] = await Promise.all([
    clientePrisma.estoqueSaldo.findMany({ where: { companyId }, select: {
      produtoId: true, qtdFisica: true, posicoes: { where: { companyId, quantidade: { gt: 0 } }, select: { quantidade: true } },
    } }),
    clientePrisma.enderecoWms.count({ where: { companyId, ativo: true, status: 'ativo' } }),
    clientePrisma.estoquePosicao.findMany({ where: { companyId, quantidade: { gt: 0 } },
      select: { enderecoId: true, endereco: { select: { ativo: true, status: true } } } }),
    clientePrisma.enderecoWms.count({ where: { companyId, OR: [{ ativo: false }, { status: { not: 'ativo' } }] } }),
    clientePrisma.ajusteInventarioWms.findMany({ where: { companyId, createdAt: { gte: ha90Dias } },
      select: { quantidadeAntes: true, quantidadeContada: true } }),
    clientePrisma.requisicaoWms.count({ where: { companyId, tipoOperacao: 'armazenagem', status: { notIn: ['concluida', 'cancelada'] } } }),
    clientePrisma.requisicaoWms.findMany({ where: { companyId, tipoOperacao: 'armazenagem', status: 'concluida', concluidoEm: { gte: ha30Dias } },
      select: { createdAt: true, concluidoEm: true } }),
    clientePrisma.requisicaoWms.count({ where: { companyId, tipoOperacao: 'reposicao', status: { notIn: ['concluida', 'cancelada'] } } }),
    clientePrisma.requisicaoWms.count({ where: { companyId, tipoOperacao: 'inventario', status: { notIn: ['concluida', 'cancelada'] } } }),
    clientePrisma.expedicaoVenda.findMany({ where: { companyId, entregueEm: { gte: ha30Dias }, agendadaPara: { not: null } },
      select: { agendadaPara: true, entregueEm: true } }),
  ])
  const ocupado = new Set(posicoes.filter((p) => p.endereco.ativo && p.endereco.status === 'ativo').map((p) => p.enderecoId)).size
  let semEnderecoProdutos = 0
  let semEnderecoUnidades = new Prisma.Decimal(0)
  for (const saldo of saldos) {
    const alocado = saldo.posicoes.reduce((s, p) => s.plus(p.quantidade), new Prisma.Decimal(0))
    const faltante = Prisma.Decimal.max(saldo.qtdFisica.minus(alocado), 0)
    if (faltante.greaterThan(0)) {
      semEnderecoProdutos++
      semEnderecoUnidades = semEnderecoUnidades.plus(faltante)
    }
  }
  const certas = contagens.filter((c) => c.quantidadeAntes.equals(c.quantidadeContada)).length
  const tempos = guardasConcluidas.filter((g) => g.concluidoEm).map((g) =>
    (g.concluidoEm!.getTime() - g.createdAt.getTime()) / 3_600_000)
  const noPrazo = entregas.filter((e) => e.entregueEm && e.agendadaPara &&
    e.entregueEm.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) <= e.agendadaPara.toISOString().slice(0, 10)).length
  return { indicadores: {
    acuraciaInventario: { percentual: contagens.length ? (certas / contagens.length) * 100 : null,
      contagens: contagens.length, certas, periodoDias: 90 },
    ocupacao: { percentual: ativos ? (ocupado / ativos) * 100 : null, ocupados: ocupado, enderecosAtivos: ativos },
    semEndereco: { produtos: semEnderecoProdutos, unidades: semEnderecoUnidades.toNumber() },
    pickingsAbaixoDoMinimo: null, enderecosBloqueados: bloqueados,
    guarda: { abertas: guardasAbertas, concluidas30Dias: guardasConcluidas.length,
      tempoMedioHoras: tempos.length ? tempos.reduce((a, b) => a + b, 0) / tempos.length : null },
    reposicoesAbertas, contagensAbertas, contagensVencidas: null,
    enderecosPorClasse: { A: null, B: null, C: null },
    entregasNoPrazo: { percentual: entregas.length ? (noPrazo / entregas.length) * 100 : null,
      entregas: entregas.length, noPrazo, periodoDias: 30 },
  } }
}
