import { createHash } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { montarFiltroBuscaCamposEscalares } from '../../compartilhado/utilitarios/filtro-busca-textual.js'
import { datasDeFolga, feriadosDoAno, type CalendarioAno } from '../../../frontend/lib/rh/feriados.js'
import { minutosDaHora, minutosPrevistosNoDia, type Jornada } from '../../../frontend/lib/rh/jornadas.js'

const fuso = 'America/Sao_Paulo'
const milissegundosPorDia = 86400000
const dataLocal = (data: Date) => data.toLocaleDateString('en-CA', { timeZone: fuso })
const dia = (valor: string) => new Date(valor + 'T00:00:00Z')
const iso = (valor: Date) => valor.toISOString().slice(0, 10)
const chave = z.string().uuid()
const dataEsquema = z.string().regex(/^20\d{2}-\d{2}-\d{2}$/)
  .refine((valor) => Number.isFinite(dia(valor).getTime()) && iso(dia(valor)) === valor)
const horaEsquema = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
const motivo = z.string().trim().min(3).max(400)
export const marcacaoEsquema = z.object({ operacaoId: chave }).strict()
export const ajusteEsquema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('inclusao'), data: dataEsquema, hora: horaEsquema, motivo, operacaoId: chave }).strict(),
  z.object({ tipo: z.literal('desconsiderada'), marcacaoId: chave, motivo, operacaoId: chave }).strict(),
])
export const periodoEsquema = z.object({ inicio: dataEsquema, fim: dataEsquema }).refine(({ inicio, fim }) =>
  inicio <= fim && dia(fim).getTime() - dia(inicio).getTime() <= 61 * milissegundosPorDia)

type Db = Prisma.TransactionClient
type Identidade = { companyId: string; usuarioId: string }
const naoEncontrado = () => new ErroDaAplicacao('Registro de ponto não encontrado.', 404)
const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const camposMarcacao = {
  numero: true, instante: true, dia: true, hora: true, empregador: true, documentoEmpregador: true,
  empregado: true, documentoEmpregado: true, resumo: true, resumoAnterior: true,
} satisfies Prisma.PontoMarcacaoSelect
const camposVinculo = {
  funcionario: { select: {
    id: true, ativo: true, dataAdmissao: true, dataDesligamento: true,
    pessoa: { select: { nome: true, cpf: true } }, company: { select: { active: true, name: true, cnpj: true } },
  } },
} satisfies Prisma.FuncionarioAcessoSelect

async function meuVinculo(db: Db, { companyId, usuarioId }: Identidade) {
  const vinculo = await db.funcionarioAcesso.findUnique({
    where: { userId_companyId: { userId: usuarioId, companyId } }, select: camposVinculo,
  })
  if (!vinculo) throw new ErroDaAplicacao('Seu usuário ainda precisa ser vinculado ao cadastro de funcionário desta empresa.', 403)
  return vinculo.funcionario
}

function contratoAtivo(f: { ativo: boolean; dataAdmissao: string; dataDesligamento: string | null }, data: string) {
  return f.ativo && f.dataAdmissao <= data && (!f.dataDesligamento || f.dataDesligamento >= data)
}

export async function consultarTerminal(identidade: Identidade) {
  const f = await meuVinculo(clientePrisma, identidade)
  return { nome: f.pessoa.nome, empresa: f.company.name, fuso, habilitado: f.company.active && contratoAtivo(f, dataLocal(new Date())) }
}

async function garantirETravarSequencia(tx: Db, companyId: string) {
  await tx.$executeRaw`INSERT INTO "PontoSequencia" ("companyId", ultimo) VALUES (${companyId}, 0) ON CONFLICT ("companyId") DO NOTHING`
  const [linha] = await tx.$queryRaw<{ ultimo: number; ultimoResumo: string | null }[]>`
    SELECT ultimo, "ultimoResumo" FROM "PontoSequencia" WHERE "companyId" = ${companyId} FOR UPDATE
  `
  return linha
}

export async function registrarMarcacaoPonto(tx: Db, identidade: Identidade, operacaoId: string) {
  const { companyId, usuarioId } = identidade
  const sequencia = await garantirETravarSequencia(tx, companyId)
  const f = await meuVinculo(tx, identidade)
  const repetida = await tx.pontoMarcacao.findUnique({
    where: { companyId_funcionarioId_operacaoId: { companyId, funcionarioId: f.id, operacaoId } }, select: camposMarcacao,
  })
  if (repetida) return repetida
  const [{ instante }] = await tx.$queryRaw<{ instante: Date }[]>`SELECT clock_timestamp() AS instante`
  const data = dataLocal(instante)
  if (!f.company.active || !f.pessoa.cpf || !contratoAtivo(f, data)) throw conflito('O vínculo de trabalho não está ativo para registrar ponto.')
  const numero = sequencia.ultimo + 1
  const hora = instante.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' })
  const resumo = createHash('sha256').update(JSON.stringify([
    sequencia.ultimoResumo, companyId, f.id, numero, instante.toISOString(), f.pessoa.cpf, f.company.cnpj, usuarioId,
  ])).digest('hex')
  const marcacao = await tx.pontoMarcacao.create({
    data: {
      companyId, funcionarioId: f.id, numero, operacaoId, usuarioId, instante, dia: dia(data), hora,
      empregado: f.pessoa.nome, documentoEmpregado: f.pessoa.cpf,
      empregador: f.company.name, documentoEmpregador: f.company.cnpj,
      resumo, resumoAnterior: sequencia.ultimoResumo,
    },
    select: camposMarcacao,
  })
  await tx.pontoSequencia.update({ where: { companyId }, data: { ultimo: numero, ultimoResumo: resumo } })
  return marcacao
}

export async function meusComprovantes(identidade: Identidade, pagina: number) {
  const f = await meuVinculo(clientePrisma, identidade)
  const where = { companyId: identidade.companyId, funcionarioId: f.id }
  const [lista, total] = await clientePrisma.$transaction([
    clientePrisma.pontoMarcacao.findMany({
      where, orderBy: { numero: 'desc' }, skip: (pagina - 1) * 30, take: 30, select: camposMarcacao,
    }),
    clientePrisma.pontoMarcacao.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  return { lista, total, porPagina: 30 }
}

export async function comprovantePonto(identidade: Identidade, numero: number, gestao: boolean) {
  const vinculo = gestao ? null : await meuVinculo(clientePrisma, identidade)
  const comprovante = await clientePrisma.pontoMarcacao.findFirst({
    where: { companyId: identidade.companyId, numero, ...(vinculo ? { funcionarioId: vinculo.id } : {}) },
    select: camposMarcacao,
  })
  if (!comprovante) throw naoEncontrado()
  return comprovante
}

export async function listarFuncionariosPonto(companyId: string, busca: string) {
  const filtro = montarFiltroBuscaCamposEscalares(busca, ['nome'] as const)
  return clientePrisma.funcionario.findMany({
    where: { companyId, pessoa: { companyId, ...(filtro ?? {}) } }, take: 75,
    select: { id: true, ativo: true, pessoa: { select: { nome: true } }, acesso: { select: { userId: true } } },
    orderBy: [{ ativo: 'desc' }, { pessoa: { nome: 'asc' } }],
  })
}

export async function buscarUsuariosPonto(companyId: string, busca: string) {
  const filtro = montarFiltroBuscaCamposEscalares(busca, ['name', 'email'] as const)
  return clientePrisma.userCompany.findMany({
    where: { companyId, funcionarioAcesso: null, user: { active: true, ...(filtro ?? {}) } }, take: 50,
    select: { user: { select: { id: true, name: true, email: true } } }, orderBy: { user: { name: 'asc' } },
  })
}

export async function vincularAcessoPonto(identidade: Identidade, funcionarioId: string, usuarioVinculadoId: string) {
  const { companyId, usuarioId } = identidade
  try {
    await clientePrisma.$transaction(async (tx) => {
      const funcionario = await tx.funcionario.findUnique({
        where: { companyId_id: { companyId, id: funcionarioId } }, select: { ativo: true },
      })
      if (!funcionario?.ativo) throw naoEncontrado()
      const vinculo = await tx.userCompany.findFirst({ where: { companyId, userId: usuarioVinculadoId, user: { active: true } } })
      if (!vinculo) throw conflito('O usuário precisa estar ativo e vinculado a esta empresa.')
      await tx.funcionarioAcesso.create({ data: { companyId, funcionarioId, userId: usuarioVinculadoId } })
      await tx.logDeAuditoria.create({ data: {
        usuarioId, acao: 'vincular', entidade: 'FuncionarioAcesso', entidadeId: funcionarioId,
        valoresDepois: { companyId, userId: usuarioVinculadoId },
      } })
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw conflito('Funcionário ou usuário já possui vínculo nesta empresa.')
    throw erro
  }
}

export async function registrarAjustePonto(
  tx: Db, { companyId, usuarioId }: Identidade, funcionarioId: string, entrada: z.output<typeof ajusteEsquema>,
) {
  const [funcionario] = await tx.$queryRaw<{ id: string; dataAdmissao: string; dataDesligamento: string | null }[]>`
    SELECT id, "dataAdmissao", "dataDesligamento" FROM "Funcionario"
    WHERE id = ${funcionarioId} AND "companyId" = ${companyId} FOR UPDATE
  `
  if (!funcionario) throw naoEncontrado()
  const original = entrada.tipo === 'desconsiderada' ? await tx.pontoMarcacao.findUnique({
    where: { companyId_funcionarioId_id: { companyId, funcionarioId, id: entrada.marcacaoId } },
    select: { id: true, dia: true, hora: true },
  }) : null
  if (entrada.tipo === 'desconsiderada' && !original) throw naoEncontrado()
  const data = entrada.tipo === 'inclusao' ? entrada.data : iso(original!.dia)
  const hora = entrada.tipo === 'inclusao' ? entrada.hora : original!.hora
  const agora = new Date()
  const hoje = dataLocal(agora)
  const horaAtual = agora.toLocaleTimeString('pt-BR', { timeZone: fuso, hour: '2-digit', minute: '2-digit' })
  if (entrada.tipo === 'inclusao' && (
    data < funcionario.dataAdmissao || data > hoje || (data === hoje && hora > horaAtual) ||
    (funcionario.dataDesligamento && data > funcionario.dataDesligamento)
  )) throw conflito('Selecione uma data dentro do vínculo de trabalho.')
  const { operacaoId, tipo } = entrada
  const repetido = await tx.pontoAjuste.findUnique({ where: { companyId_funcionarioId_operacaoId: { companyId, funcionarioId, operacaoId } } })
  if (repetido) {
    if (repetido.marcacaoId !== (original?.id ?? null) || iso(repetido.dia) !== data ||
        repetido.hora !== hora || repetido.motivo !== entrada.motivo || repetido.usuarioId !== usuarioId || repetido.tipo !== tipo) {
      throw conflito('Este identificador já foi usado em outro ajuste.')
    }
    return repetido
  }
  if (original && await tx.pontoAjuste.count({ where: { companyId, funcionarioId, marcacaoId: original.id } })) {
    throw conflito('Esta marcação já foi desconsiderada.')
  }
  return tx.pontoAjuste.create({ data: {
    companyId, funcionarioId, operacaoId, tipo, motivo: entrada.motivo, usuarioId,
    marcacaoId: original?.id, dia: dia(data), hora,
  } })
}

export async function espelhoPonto(companyId: string, funcionarioId: string, { inicio, fim }: z.output<typeof periodoEsquema>) {
  return clientePrisma.$transaction(async (tx) => {
    const f = await tx.funcionario.findFirst({ where: { companyId, id: funcionarioId }, select: {
      dataAdmissao: true, dataDesligamento: true, pessoa: { select: { nome: true } },
      jornada: { select: { dias: true, periodos: true, nome: true, companyId: true } },
    } })
    if (!f) throw naoEncontrado()
    const intervalo = { gte: dia(inicio), lte: dia(fim) }
    const marcacoes = await tx.pontoMarcacao.findMany({
      where: { companyId, funcionarioId, dia: intervalo }, orderBy: { numero: 'asc' },
      select: { id: true, dia: true, numero: true, hora: true, exclusao: { select: { id: true } } },
    })
    const ajustes = await tx.pontoAjuste.findMany({
      where: { companyId, funcionarioId, dia: intervalo }, orderBy: { criadoEm: 'asc' },
      select: { id: true, dia: true, hora: true, tipo: true, motivo: true, usuarioId: true, criadoEm: true },
    })
    const usuarios = await tx.user.findMany({ where: { id: { in: [...new Set(ajustes.map((a) => a.usuarioId))] } }, select: { id: true, name: true } })
    const nomes = new Map(usuarios.map((item) => [item.id, item.name]))
    const anoInicio = Number(inicio.slice(0, 4))
    const anoFim = Number(fim.slice(0, 4))
    const calendarios = await tx.calendarioFeriados.findMany({ where: { companyId, ano: { gte: anoInicio, lte: anoFim } } })
    const feriados = new Set<string>()
    for (let ano = anoInicio; ano <= anoFim; ano++) {
      const registro = calendarios.find((c) => c.ano === ano)
      const calendario = registro ? { decisoes: registro.decisoes, locais: registro.locais } as CalendarioAno : undefined
      for (const data of datasDeFolga(feriadosDoAno(ano, calendario))) feriados.add(data)
    }
    const jornada = f.jornada?.companyId === companyId ? f.jornada : undefined
    const hoje = dataLocal(new Date())
    const dias = []
    for (let atual = dia(inicio); atual <= intervalo.lte; atual = new Date(atual.getTime() + milissegundosPorDia)) {
      const data = iso(atual)
      const originais = marcacoes.filter((m) => iso(m.dia) === data)
      const alteracoes = ajustes.filter((a) => iso(a.dia) === data)
      const horas = [...new Set([...originais.filter((m) => !m.exclusao).map((m) => m.hora),
        ...alteracoes.filter((a) => a.tipo === 'inclusao').map((a) => a.hora)])].sort()
      const feriado = feriados.has(data)
      const noVinculo = data >= f.dataAdmissao && (!f.dataDesligamento || data <= f.dataDesligamento)
      const previsto = jornada && noVinculo && data <= hoje
        ? feriado ? 0 : minutosPrevistosNoDia({ dias: jornada.dias, periodos: jornada.periodos } as Pick<Jornada, 'dias' | 'periodos'>, data)
        : null
      const incompleto = horas.length % 2 !== 0
      let trabalhado = 0
      for (let indice = 1; indice < horas.length; indice += 2) {
        trabalhado += minutosDaHora(horas[indice]) - minutosDaHora(horas[indice - 1])
      }
      dias.push({
        data, feriado, previsto, trabalhado, incompleto, horas,
        originais: originais.map(({ id, numero, hora, exclusao }) => ({ id, numero, hora, desconsiderada: !!exclusao })),
        ajustes: alteracoes.map(({ id, hora, tipo, motivo: observacao, usuarioId, criadoEm }) => ({
          id, hora, tipo, motivo: observacao, operador: nomes.get(usuarioId) ?? 'Operador removido', criadoEm,
        })),
      })
    }
    return { funcionario: f.pessoa.nome, jornada: jornada?.nome ?? null, dias }
  }, { isolationLevel: 'RepeatableRead' })
}
