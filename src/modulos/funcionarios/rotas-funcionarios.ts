import type { FastifyInstance, FastifyRequest } from 'fastify'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { normalizarCpf, validarCpf } from '../../compartilhado/validacoes/documentos.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { criarFuncionarioNoBanco } from './criar-funcionario-no-banco.js'

const dataIso = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((valor) => {
  const data = new Date(`${valor}T00:00:00Z`)
  return !Number.isNaN(data.getTime()) && data.toISOString().slice(0, 10) === valor
}, 'Data inválida')

export const esquemaFuncionario = z.object({
  cpf: z.string().transform(normalizarCpf).refine(validarCpf, 'CPF inválido'),
  nome: z.string().trim().min(2).max(200),
  cargoId: z.string().uuid(),
  jornadaId: z.string().uuid().nullable(),
  dataAdmissao: dataIso,
  contratoExperiencia: z.string().trim().regex(/^(?:[1-9]\d?|90)(?:\/(?:[1-9]\d?|90))?$/).nullable(),
  dataDesligamento: dataIso.nullable(),
  tipoDesligamento: z.enum(['indenizado', 'trabalhado']).nullable(),
  ativo: z.boolean(),
}).superRefine((dados, contexto) => {
  if (dados.contratoExperiencia && dados.contratoExperiencia.split('/').map(Number).reduce((a, b) => a + b, 0) > 90) {
    contexto.addIssue({ code: 'custom', path: ['contratoExperiencia'], message: 'A experiência não pode superar 90 dias.' })
  }
  if (dados.dataDesligamento && dados.dataDesligamento < dados.dataAdmissao) {
    contexto.addIssue({ code: 'custom', path: ['dataDesligamento'], message: 'Desligamento anterior à admissão.' })
  }
  if (Boolean(dados.dataDesligamento) !== Boolean(dados.tipoDesligamento)) {
    contexto.addIssue({ code: 'custom', path: ['tipoDesligamento'], message: 'Informe data e tipo de desligamento juntos.' })
  }
})

function empresa(requisicao: FastifyRequest) {
  if (!requisicao.empresaAtivaId) throw new ErroDaAplicacao('Empresa ativa obrigatória', 400)
  return requisicao.empresaAtivaId
}

function entrada(requisicao: FastifyRequest) {
  const resultado = esquemaFuncionario.safeParse(requisicao.body)
  if (!resultado.success) throw new ErroDaAplicacao(resultado.error.issues[0]?.message ?? 'Funcionário inválido', 400)
  return resultado.data
}

function idDaRota(requisicao: FastifyRequest) {
  const resultado = z.string().uuid().safeParse((requisicao.params as { id?: string }).id)
  if (!resultado.success) throw new ErroDaAplicacao('Funcionário não encontrado', 404)
  return resultado.data
}

async function conferirVinculos(companyId: string, cargoId: string, jornadaId: string | null, atuais?: { cargoId: string; jornadaId: string | null }) {
  const cargo = await clientePrisma.cargo.findFirst({ where: { companyId, id: cargoId, ...(cargoId === atuais?.cargoId ? {} : { ativo: true }) }, select: { id: true } })
  if (!cargo) throw new ErroDaAplicacao('Escolha um cargo ativo da empresa', 400)
  if (jornadaId) {
    const jornada = await clientePrisma.jornada.findFirst({ where: { companyId, id: jornadaId, ...(jornadaId === atuais?.jornadaId ? {} : { ativo: true }) }, select: { id: true } })
    if (!jornada) throw new ErroDaAplicacao('Escolha uma jornada ativa da empresa', 400)
  }
}

const incluir = { pessoa: { select: { cpf: true, nome: true } }, cargo: { select: { nome: true } }, jornada: { select: { nome: true } } } as const

export async function rotasFuncionarios(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]
  aplicacao.get('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => ({
    funcionarios: await clientePrisma.funcionario.findMany({ where: { companyId: empresa(requisicao) }, include: incluir, orderBy: { pessoa: { nome: 'asc' } } }),
  }))
  aplicacao.get('/por-documento', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:view')] }, async (requisicao) => {
    const cpf = normalizarCpf(String((requisicao.query as { cpf?: string }).cpf ?? ''))
    if (!validarCpf(cpf)) throw new ErroDaAplicacao('CPF inválido', 400)
    const pessoa = await clientePrisma.pessoa.findFirst({ where: { companyId: empresa(requisicao), cpf, tipo: 'PF' }, select: { id: true, nome: true, funcionario: { select: { id: true } } } })
    return { pessoa: pessoa ? { nome: pessoa.nome, funcionarioId: pessoa.funcionario?.id ?? null } : null }
  })
  aplicacao.post('/', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:create')] }, async (requisicao, resposta) => {
    const companyId = empresa(requisicao)
    const dados = entrada(requisicao)
    await conferirVinculos(companyId, dados.cargoId, dados.jornadaId)
    let funcionario
    try {
      funcionario = await clientePrisma.$transaction((tx) => criarFuncionarioNoBanco(tx, { companyId, ...dados }))
    } catch (erro) {
      if (erro instanceof Prisma.PrismaClientKnownRequestError && erro.code === 'P2002') throw new ErroDaAplicacao('CPF já cadastrado nesta empresa', 409)
      throw erro
    }
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'criar', entidade: 'Funcionario', entidadeId: funcionario.id, valoresDepois: { cargoId: funcionario.cargoId } })
    return resposta.code(201).send({ funcionario })
  })
  aplicacao.put('/:id', { preHandler: [...auth, middlewareDeAutorizacao('pessoas:edit')] }, async (requisicao) => {
    const companyId = empresa(requisicao)
    const id = idDaRota(requisicao)
    const dados = entrada(requisicao)
    const antes = await clientePrisma.funcionario.findFirst({ where: { companyId, id }, include: { pessoa: { select: { cpf: true } } } })
    if (!antes) throw new ErroDaAplicacao('Funcionário não encontrado', 404)
    if (antes.pessoa.cpf !== dados.cpf) throw new ErroDaAplicacao('CPF não pode ser alterado nesta ficha', 400)
    await conferirVinculos(companyId, dados.cargoId, dados.jornadaId, antes)
    const funcionario = await clientePrisma.funcionario.update({ where: { id }, data: {
      cargoId: dados.cargoId, jornadaId: dados.jornadaId, dataAdmissao: dados.dataAdmissao,
      contratoExperiencia: dados.contratoExperiencia, dataDesligamento: dados.dataDesligamento,
      tipoDesligamento: dados.tipoDesligamento, ativo: dados.ativo,
    }, include: incluir })
    await registrarAuditoria({ usuarioId: requisicao.idDoUsuario!, acao: 'editar', entidade: 'Funcionario', entidadeId: id,
      valoresAntes: { cargoId: antes.cargoId, jornadaId: antes.jornadaId, ativo: antes.ativo },
      valoresDepois: { cargoId: funcionario.cargoId, jornadaId: funcionario.jornadaId, ativo: funcionario.ativo } })
    return { funcionario }
  })
}
