import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { montarFiltroBuscaCamposEscalares } from '../../compartilhado/utilitarios/filtro-busca-textual.js'

const id = z.string().uuid()
const dinheiro = z.string().regex(/^\d{1,7}(?:[.,]\d{1,2})?$/)
  .transform((v) => new Prisma.Decimal(v.replace(',', '.'))).refine((v) => v.gt(0))
export const linhaEsquema = z.object({
  nome: z.string().trim().min(2).max(180), tipo: z.enum(['onibus', 'metro', 'brt', 'trem', 'outro']),
  tarifa: dinheiro.refine((v) => v.lte(100)), ativa: z.boolean(),
}).strict()
export const tetoEsquema = z.object({ tetoDia: dinheiro.nullable() }).strict()
export const trajetoEsquema = z.object({
  opta: z.boolean(),
  trechos: z.array(z.object({ linhaId: id, repeticoes: z.number().int().min(1).max(8) }).strict()).max(12),
  operacaoId: id,
  motivo: z.string().trim().max(300).optional(),
  declaracaoId: id.nullable().optional(),
}).strict().superRefine(({ opta, trechos }, contexto) => {
  if (opta !== (trechos.length > 0) || new Set(trechos.map((linha) => linha.linhaId)).size !== trechos.length) {
    contexto.addIssue({ code: 'custom', message: 'Confira as linhas e a opção pelo vale-transporte.' })
  }
})

const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const falta = () => new ErroDaAplicacao('Funcionário não encontrado na empresa ativa.', 404)
const incluirTrajeto = { trechos: { orderBy: { linhaId: 'asc' }, include: { linha: true } } } satisfies Prisma.ValeTransporteRegistroInclude
type RegistroVt = Prisma.ValeTransporteRegistroGetPayload<{ include: typeof incluirTrajeto }>
type Identidade = { companyId: string; usuarioId: string }

async function funcionarioDoUsuario({ usuarioId, companyId }: Identidade) {
  const registro = await clientePrisma.funcionarioAcesso.findUnique({
    where: { userId_companyId: { userId: usuarioId, companyId } }, select: { funcionarioId: true },
  })
  if (!registro) throw new ErroDaAplicacao('O usuário precisa estar vinculado a um funcionário nesta empresa.', 403)
  return registro.funcionarioId
}

export async function consultarLinhas(companyId: string, busca: string, todas: boolean) {
  return clientePrisma.linhaTransporteRh.findMany({
    where: { companyId, ...(todas ? {} : { ativa: true }), ...(montarFiltroBuscaCamposEscalares(busca, ['nome']) ?? {}) },
    orderBy: [{ ativa: 'desc' }, { nome: 'asc' }], take: 150,
  })
}

export async function consultarLinhasPessoais(identidade: Identidade, busca: string) {
  await funcionarioDoUsuario(identidade)
  return consultarLinhas(identidade.companyId, busca, false)
}

export async function salvarLinha(companyId: string, dados: z.output<typeof linhaEsquema>, id?: string) {
  try {
    if (!id) return await clientePrisma.linhaTransporteRh.create({ data: { companyId, ...dados } })
    const atualizado = await clientePrisma.linhaTransporteRh.updateMany({ where: { id, companyId }, data: dados })
    if (!atualizado.count) throw new ErroDaAplicacao('Linha não encontrada.', 404)
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw conflito('Já existe uma linha com este nome.')
    throw erro
  }
}

export async function salvarTeto(companyId: string, tetoDia: Prisma.Decimal | null) {
  await clientePrisma.valeTransporteConfig.upsert({
    where: { companyId }, create: { companyId, tetoDia }, update: { tetoDia },
  })
}

function representar(registro: RegistroVt | null) {
  if (!registro) return null
  const { usuarioId: _usuario, companyId: _empresa, operacaoId: _operacao, ...campos } = registro
  return { ...campos, custoAtual: registro.trechos.reduce(
    (total, { linha, repeticoes }) => total.plus(linha.tarifa.mul(repeticoes)), new Prisma.Decimal(0),
  ) }
}

export async function consultarTrajeto(identidade: Identidade, id?: string) {
  const { companyId } = identidade
  const funcionarioId = id ?? await funcionarioDoUsuario(identidade)
  return clientePrisma.$transaction(async (tx) => {
    const funcionario = await tx.funcionario.findFirst({
      where: { id: funcionarioId, companyId }, select: { pessoa: { select: { nome: true } }, ativo: true },
    })
    if (!funcionario) throw falta()
    const buscar = (tipo: string) => tx.valeTransporteRegistro.findFirst({
      where: { companyId, funcionarioId, tipo }, orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }], include: incluirTrajeto,
    })
    const declaracao = await buscar('declaracao')
    const aprovado = await buscar('aprovacao')
    const config = await tx.valeTransporteConfig.findUnique({ where: { companyId } })
    const historico = await tx.valeTransporteRegistro.findMany({
      where: { companyId, funcionarioId }, take: 20, orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }],
      select: { id: true, tipo: true, opta: true, criadoEm: true, motivo: true },
    })
    return {
      nome: funcionario.pessoa.nome, ativo: funcionario.ativo, tetoDia: config?.tetoDia ?? null,
      declaracao: representar(declaracao), aprovado: representar(aprovado), historico,
      pendente: !!declaracao && aprovado?.declaracaoId !== declaracao.id && (!aprovado || declaracao.criadoEm > aprovado.criadoEm),
    }
  }, { isolationLevel: 'RepeatableRead' })
}

const assinaturaDosTrechos = (linhas: { linhaId: string; repeticoes: number }[]) =>
  linhas.map(({ linhaId, repeticoes }) => linhaId + ':' + repeticoes).sort().join('|')

export async function registrarTrajeto(identidade: Identidade, entrada: z.output<typeof trajetoEsquema>, id?: string) {
  const { companyId, usuarioId } = identidade
  const funcionarioId = id ?? await funcionarioDoUsuario(identidade)
  const tipo = id ? 'aprovacao' : 'declaracao'
  return clientePrisma.$transaction(async (tx) => {
    const [funcionario] = await tx.$queryRaw<{ ativo: boolean }[]>`
      SELECT ativo FROM "Funcionario" WHERE id = ${funcionarioId} AND "companyId" = ${companyId} FOR UPDATE
    `
    if (!funcionario?.ativo) throw falta()
    const { opta, trechos, operacaoId, motivo } = entrada
    const repetido = await tx.valeTransporteRegistro.findUnique({
      where: { companyId_funcionarioId_operacaoId: { companyId, funcionarioId, operacaoId } }, include: { trechos: true },
    })
    if (repetido) {
      if (repetido.opta !== opta || repetido.tipo !== tipo || repetido.usuarioId !== usuarioId ||
          repetido.motivo !== (motivo || null) || repetido.declaracaoId !== (entrada.declaracaoId ?? null) ||
          assinaturaDosTrechos(repetido.trechos) !== assinaturaDosTrechos(trechos)) throw conflito('Este identificador já foi utilizado.')
      return
    }
    const declaracao = tipo === 'aprovacao' ? await tx.valeTransporteRegistro.findFirst({
      where: { companyId, funcionarioId, tipo: 'declaracao' }, orderBy: [{ criadoEm: 'desc' }, { id: 'desc' }], include: { trechos: true },
    }) : null
    if ((entrada.declaracaoId ?? null) !== (declaracao?.id ?? null)) throw conflito('A declaração mudou. Consulte novamente antes de aprovar.')
    if (declaracao && (declaracao.opta !== opta || assinaturaDosTrechos(declaracao.trechos) !== assinaturaDosTrechos(trechos)) &&
        (!motivo || motivo.length < 3)) throw conflito('Informe o motivo para alterar o trajeto declarado.')
    const linhas = await tx.linhaTransporteRh.findMany({ where: { companyId, id: { in: trechos.map((t) => t.linhaId) }, ativa: true } })
    if (linhas.length !== trechos.length) throw conflito('Selecione apenas linhas ativas da empresa.')
    const tarifas = new Map(linhas.map((linha) => [linha.id, linha.tarifa]))
    const registro = await tx.valeTransporteRegistro.create({ data: {
      companyId, usuarioId, funcionarioId, opta, tipo, motivo: motivo || null, operacaoId, declaracaoId: declaracao?.id,
    } })
    await tx.valeTransporteTrecho.createMany({
      data: trechos.map((trecho) => ({ ...trecho, companyId, registroId: registro.id, tarifaGravada: tarifas.get(trecho.linhaId)! })),
    })
  })
}
