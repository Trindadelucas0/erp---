import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { criptografarSenha } from '../../compartilhado/utilitarios/criptografia-senha.js'
import { normalizarCpf, validarCpf } from '../../compartilhado/validacoes/documentos.js'
import { criarFuncionarioNoBanco } from '../funcionarios/criar-funcionario-no-banco.js'
import { esquemaArquivoAdmissao, gravarAnexo, removerAnexo, validarBytesAnexo } from './arquivos-admissao.js'

const diaMs = 86400000
const chave = z.string().uuid()
const cpf = z.string().max(20).transform(normalizarCpf).refine(validarCpf, 'CPF inválido.')
const texto = (maximo: number) => z.string().trim().min(1).max(maximo)
const data = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((valor) => {
  const normal = new Date(valor + 'T00:00:00Z')
  return !isNaN(normal.getTime()) && normal.toISOString().slice(0, 10) === valor
}).transform((valor) => new Date(valor + 'T00:00:00Z'))
const motivo = z.string().trim().min(3).max(500)
export const conviteSchema = z.object({ cpf, cargoId: chave, jornadaId: chave.nullable(), dataAdmissao: data }).strict()
export const envioSchema = z.object({
  cpf, nome: texto(200), rg: texto(40), email: z.string().trim().max(254).email().toLowerCase(),
  senha: z.string().min(8).max(72).refine((s) => Buffer.byteLength(s, 'utf8') <= 72),
  telefone: z.string().trim().max(20).regex(/^[\d()+ -]+$/).transform((v) => v.replace(/\D/g, '')).refine((v) => /^\d{10,11}$/.test(v)),
  dataNascimento: data, sexo: z.enum(['F', 'M']), nacionalidade: texto(80),
  estadoCivil: z.enum(['solteiro', 'casado', 'divorciado', 'separado', 'viuvo']),
  grauInstrucao: z.string().regex(/^(0[1-9]|1[0-2])$/),
  pis: z.string().regex(/^\d{11}$/).nullable(),
  cep: z.string().max(9).transform((v) => v.replace(/\D/g, '')).refine((v) => v.length === 8),
  logradouro: texto(160), numero: texto(24), bairro: texto(120), cidade: texto(120),
  uf: z.enum(['AC','AL','AP','AM','BA','CE','DF','ES','GO','MA','MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN','RS','RO','RR','SC','SP','SE','TO']),
  filhosMenores14: z.number().int().min(0).max(40),
  dependentesIrrf: z.number().int().min(0).max(40),
}).strict()
export const acaoRhSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('renovar') }).strict(),
  z.object({ acao: z.literal('devolver'), motivo }).strict(),
  z.object({ acao: z.literal('cancelar'), motivo }).strict(),
  z.object({ acao: z.literal('aprovar') }).strict(),
])
export const acessoSchema = z.discriminatedUnion('acao', [
  z.object({ acao: z.literal('liberar'), roleId: chave }).strict(),
  z.object({ acao: z.literal('recusar'), motivo }).strict(),
])

type Db = Prisma.TransactionClient
type Identidade = { companyId: string; id: string; usuarioId: string }
const hash = (token: string) => createHash('sha256').update(token).digest('hex')
const novoToken = () => randomBytes(32).toString('base64url')
const invalido = () => new ErroDaAplicacao('Link indisponível. Solicite um novo link ao RH.', 404)
const conflito = (mensagem: string) => new ErroDaAplicacao(mensagem, 409)
const resumo = {
  id: true, nome: true, status: true, statusAcesso: true, dataAdmissao: true, tokenExpiraEm: true,
  cargo: { select: { nome: true } }, jornada: { select: { nome: true } },
} satisfies Prisma.AdmissaoRhSelect
const dadosPrivados = {
  ...resumo, cpf: true, rg: true, email: true, telefone: true, dataNascimento: true, sexo: true, nacionalidade: true,
  estadoCivil: true, grauInstrucao: true, pis: true, cep: true, logradouro: true, numero: true,
  bairro: true, cidade: true, uf: true, filhosMenores14: true, dependentesIrrf: true, motivoRevisao: true,
  arquivos: { select: { id: true, tipoDocumento: true, nomeOriginal: true, tamanhoBytes: true }, orderBy: { criadoEm: 'asc' } },
  eventos: { select: { id: true, acao: true, motivo: true, criadoEm: true }, orderBy: { criadoEm: 'desc' } },
} satisfies Prisma.AdmissaoRhSelect

function validade(token: string) {
  return { tokenHash: hash(token), tokenExpiraEm: new Date(Date.now() + 15 * diaMs) }
}

async function travar(tx: Db, companyId: string, id: string) {
  await tx.$queryRaw`SELECT id FROM "AdmissaoRh" WHERE "companyId" = ${companyId} AND id = ${id} FOR UPDATE`
}

async function evento(tx: Db, companyId: string, admissaoId: string, acao: string, usuarioId?: string, observacao?: string) {
  await tx.admissaoRhEvento.create({ data: { companyId, admissaoId, acao, usuarioId, motivo: observacao } })
}

async function conferirVinculos(tx: Db, companyId: string, cargoId: string, jornadaId: string | null) {
  const cargo = await tx.cargo.findFirst({ where: { companyId, id: cargoId, ativo: true }, select: { id: true } })
  if (!cargo) throw conflito('Selecione um cargo ativo da empresa.')
  if (jornadaId && !(await tx.jornada.findFirst({ where: { companyId, id: jornadaId, ativo: true }, select: { id: true } }))) {
    throw conflito('Selecione uma jornada ativa da empresa.')
  }
}

export async function opcoesContratacao(companyId: string) {
  const [cargos, jornadas] = await Promise.all([
    clientePrisma.cargo.findMany({ where: { companyId, ativo: true }, select: { id: true, nome: true }, orderBy: { nome: 'asc' } }),
    clientePrisma.jornada.findMany({ where: { companyId, ativo: true }, select: { id: true, nome: true }, orderBy: { nome: 'asc' } }),
  ])
  return { cargos, jornadas }
}

export async function listarAdmissoes(companyId: string, pagina: number, acessoPendente = false) {
  const where = { companyId, ...(acessoPendente ? { statusAcesso: 'pendente' } : {}) }
  const [lista, total] = await clientePrisma.$transaction([
    clientePrisma.admissaoRh.findMany({
      where, select: acessoPendente ? { ...resumo, email: true } : resumo,
      take: 30, skip: 30 * (pagina - 1), orderBy: [{ criadoEm: 'desc' }, { id: 'asc' }],
    }),
    clientePrisma.admissaoRh.count({ where }),
  ], { isolationLevel: 'RepeatableRead' })
  return { lista, total, porPagina: 30 }
}

export async function detalharAdmissao(companyId: string, id: string) {
  const dados = await clientePrisma.admissaoRh.findUnique({ where: { companyId_id: { companyId, id } }, select: dadosPrivados })
  if (!dados) throw new ErroDaAplicacao('Admissão não encontrada.', 404)
  return dados
}

export async function criarConvite(companyId: string, usuarioId: string, dados: z.output<typeof conviteSchema>) {
  const token = novoToken()
  try {
    return await clientePrisma.$transaction(async (tx) => {
      await conferirVinculos(tx, companyId, dados.cargoId, dados.jornadaId)
      const empregado = await tx.funcionario.findFirst({ where: { companyId, pessoa: { companyId, cpf: dados.cpf } }, select: { id: true } })
      if (empregado) throw conflito('CPF já cadastrado como funcionário nesta empresa.')
      const registro = await tx.admissaoRh.create({ data: {
        companyId, ...dados, ...validade(token), status: 'aguardando_contratado',
      }, select: resumo })
      await evento(tx, companyId, registro.id, 'convite_criado', usuarioId)
      return { registro, token }
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') {
      throw conflito('Já existe uma admissão em andamento para este CPF.')
    }
    throw erro
  }
}

const filtroToken = (token: string) => ({
  tokenHash: hash(token), tokenExpiraEm: { gt: new Date() }, status: 'aguardando_contratado', company: { active: true },
})

export async function consultarConvite(token: string) {
  const registro = await clientePrisma.admissaoRh.findFirst({
    where: filtroToken(token), select: {
      cargo: { select: { nome: true } }, company: { select: { name: true } }, dataAdmissao: true,
      motivoRevisao: true, arquivos: { select: { id: true, tipoDocumento: true } },
    },
  })
  if (!registro) throw invalido()
  return registro
}

async function comConviteAberto<T>(token: string, executar: (db: Db, chave: { companyId: string; id: string }) => Promise<T>) {
  return clientePrisma.$transaction(async (tx) => {
    const identificador = await tx.admissaoRh.findFirst({ where: filtroToken(token), select: { companyId: true, id: true } })
    if (!identificador) throw invalido()
    await travar(tx, identificador.companyId, identificador.id)
    const valido = await tx.admissaoRh.findFirst({ where: { ...filtroToken(token), ...identificador }, select: { id: true } })
    if (!valido) throw invalido()
    return executar(tx, identificador)
  }, { timeout: 10000 })
}

export async function anexarAdmissao(token: string, entrada: z.output<typeof esquemaArquivoAdmissao>) {
  const bytes = validarBytesAnexo(entrada)
  let criado: { companyId: string; admissaoId: string; id: string } | undefined
  try {
    return await comConviteAberto(token, async (tx, { companyId, id: admissaoId }) => {
      const registros = await tx.admissaoRhArquivo.count({ where: { companyId, admissaoId, tipoDocumento: entrada.tipoDocumento } })
      if (registros >= 3) throw conflito('Remova um anexo antes de adicionar outro a este documento.')
      const arquivo = { companyId, admissaoId, id: randomUUID() }
      await gravarAnexo(arquivo, bytes)
      criado = arquivo
      return tx.admissaoRhArquivo.create({ data: {
        ...arquivo, nomeOriginal: entrada.nomeOriginal, tipoDocumento: entrada.tipoDocumento,
        mimeType: entrada.mimeType, tamanhoBytes: bytes.length,
      }, select: { id: true, tipoDocumento: true } })
    })
  } catch (erro) {
    if (criado) await removerAnexo(criado)
    throw erro
  }
}

export async function apagarAnexoAdmissao(token: string, arquivoId: string) {
  const arquivo = await comConviteAberto(token, async (tx, { companyId, id: admissaoId }) => {
    const { count } = await tx.admissaoRhArquivo.deleteMany({ where: { companyId, admissaoId, id: arquivoId } })
    if (!count) throw new ErroDaAplicacao('Anexo não encontrado.', 404)
    return { companyId, admissaoId, id: arquivoId }
  })
  await removerAnexo(arquivo)
}

export async function enviarAdmissao(token: string, entrada: z.output<typeof envioSchema>) {
  return comConviteAberto(token, async (tx, { companyId, id }) => {
    const where = { companyId_id: { companyId, id } }
    const convite = await tx.admissaoRh.findUniqueOrThrow({
      where, select: { cpf: true, dataAdmissao: true, arquivos: { select: { tipoDocumento: true } } },
    })
    if (convite.cpf !== entrada.cpf) throw invalido()
    const limite = new Date()
    if (entrada.dataNascimento >= limite || entrada.dataNascimento >= convite.dataAdmissao) {
      throw new ErroDaAplicacao('Confira a data de nascimento.', 400)
    }
    const exigidos = ['rg', 'cpf', 'ctps', 'residencia', 'escolaridade', 'aso', 'foto']
    const maioridade = new Date(entrada.dataNascimento)
    maioridade.setUTCFullYear(maioridade.getUTCFullYear() + 18)
    if (maioridade <= convite.dataAdmissao) exigidos.push('titulo')
    if (entrada.estadoCivil === 'divorciado') exigidos.push('divorcio')
    if (entrada.filhosMenores14 > 0) exigidos.push('certidao_filhos', 'escolaridade_filhos', 'vacinacao_filhos')
    if (entrada.filhosMenores14 > 0 || entrada.dependentesIrrf > 0) exigidos.push('cpf_dependentes')
    const presentes = new Set(convite.arquivos.map((a) => a.tipoDocumento))
    const pendencias = exigidos.filter((tipo) => !presentes.has(tipo))
    if (pendencias.length) throw new ErroDaAplicacao('Anexe os documentos obrigatórios indicados no formulário.', 400, {
      codigo: 'DOCUMENTOS_PENDENTES', detalhes: { pendencias },
    })
    const { senha, cpf: _cpf, ...ficha } = entrada
    const senhaHash = await criptografarSenha(senha)
    await tx.admissaoRh.update({ where, data: {
      ...ficha, senhaHash, status: 'em_conferencia', tokenHash: null, tokenExpiraEm: null, motivoRevisao: null,
    } })
    await evento(tx, companyId, id, 'ficha_enviada')
  })
}

export async function executarAcaoRh({ companyId, id, usuarioId }: Identidade, entrada: z.output<typeof acaoRhSchema>) {
  try {
    return await clientePrisma.$transaction(async (tx) => {
      await travar(tx, companyId, id)
      const where = { companyId_id: { companyId, id } }
      const atual = await tx.admissaoRh.findUnique({ where })
      if (!atual) throw new ErroDaAplicacao('Admissão não encontrada.', 404)
      if (entrada.acao === 'aprovar' && atual.status === 'concluida') return { funcionarioId: atual.funcionarioId }
      if (['concluida', 'cancelada'].includes(atual.status)) throw conflito('Esta admissão já foi encerrada.')
      if (entrada.acao === 'cancelar') {
        await tx.admissaoRh.update({ where, data: {
          status: 'cancelada', tokenHash: null, tokenExpiraEm: null, senhaHash: null, motivoRevisao: entrada.motivo,
        } })
        await evento(tx, companyId, id, 'admissao_cancelada', usuarioId, entrada.motivo)
        return {}
      }
      if (entrada.acao === 'aprovar') {
        if (atual.status !== 'em_conferencia' || !atual.nome || !atual.email || !atual.senhaHash) throw conflito('A ficha precisa estar em conferência.')
        await conferirVinculos(tx, companyId, atual.cargoId, atual.jornadaId)
        const funcionario = await criarFuncionarioNoBanco(tx, {
          companyId, cpf: atual.cpf, nome: atual.nome, cargoId: atual.cargoId,
          jornadaId: atual.jornadaId, dataAdmissao: atual.dataAdmissao.toISOString().slice(0, 10),
        })
        await tx.admissaoRh.update({ where, data: { status: 'concluida', statusAcesso: 'pendente', funcionarioId: funcionario.id } })
        await evento(tx, companyId, id, 'admissao_aprovada', usuarioId)
        return { funcionarioId: funcionario.id }
      }
      if (entrada.acao === 'renovar' && atual.status !== 'aguardando_contratado') throw conflito('Devolva a ficha para solicitar correções.')
      if (entrada.acao === 'devolver' && atual.status !== 'em_conferencia') throw conflito('Esta ficha ainda não foi enviada.')
      const token = novoToken()
      const observacao = entrada.acao === 'devolver' ? entrada.motivo : atual.motivoRevisao
      await tx.admissaoRh.update({ where, data: {
        ...validade(token), status: 'aguardando_contratado', senhaHash: null, motivoRevisao: observacao,
      } })
      await evento(tx, companyId, id, entrada.acao === 'devolver' ? 'ficha_devolvida' : 'convite_renovado', usuarioId, observacao ?? undefined)
      return { token }
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw conflito('O CPF já foi cadastrado nesta empresa.')
    throw erro
  }
}

export async function executarAcessoAdmissao({ companyId, id, usuarioId }: Identidade, entrada: z.output<typeof acessoSchema>) {
  try {
    return await clientePrisma.$transaction(async (tx) => {
      await travar(tx, companyId, id)
      const where = { companyId_id: { companyId, id } }
      const atual = await tx.admissaoRh.findUnique({ where })
      if (!atual) throw new ErroDaAplicacao('Admissão não encontrada.', 404)
      if (atual.status !== 'concluida' || atual.statusAcesso !== 'pendente' || !atual.funcionarioId) throw conflito('Acesso fora da fila de aprovação.')
      if (entrada.acao === 'recusar') {
        await tx.admissaoRh.update({ where, data: { statusAcesso: 'recusado', senhaHash: null } })
        await evento(tx, companyId, id, 'acesso_recusado', usuarioId, entrada.motivo)
        return
      }
      const papel = await tx.role.findFirst({ where: { id: entrada.roleId, name: { not: 'admin' } }, select: { id: true } })
      if (!papel) throw conflito('Selecione um papel operacional.')
      const funcionario = await tx.funcionario.findFirst({
        where: { companyId, id: atual.funcionarioId, ativo: true, dataDesligamento: null, acesso: null },
        select: { id: true },
      })
      if (!funcionario || !atual.email || !atual.nome || !atual.senhaHash) throw conflito('Confira o vínculo ativo e os dados de acesso.')
      if (await tx.user.findFirst({ where: { email: { equals: atual.email, mode: 'insensitive' } }, select: { id: true } })) {
        throw conflito('Este e-mail já pertence a outro acesso. Confira em Configurações → Usuários.')
      }
      const usuario = await tx.user.create({ data: {
        name: atual.nome, email: atual.email, password: atual.senhaHash,
        companies: { create: { companyId } }, roles: { create: { roleId: papel.id } },
      }, select: { id: true } })
      await tx.funcionarioAcesso.create({ data: { companyId, funcionarioId: funcionario.id, userId: usuario.id } })
      await tx.admissaoRh.update({ where, data: { statusAcesso: 'liberado', senhaHash: null } })
      await evento(tx, companyId, id, 'acesso_liberado', usuarioId)
    })
  } catch (erro) {
    if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw conflito('O acesso já foi criado ou o e-mail está em uso.')
    throw erro
  }
}
