import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { registrarAuditoria } from '../../compartilhado/auditoria/registrar-auditoria.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'
import { controladorDeContas } from './controlador-contas.js'

const escolhaContaPix = z.object({
  contaId: z.string().uuid().nullable(),
  chavePix: z.string().trim().max(200).nullable(),
}).strict()

export async function rotasDeContas(aplicacao: FastifyInstance) {
  const auth = [middlewareDeAutenticacao, middlewareEmpresaAtiva]

  aplicacao.get('/conta-pix',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:view')] },
    async (requisicao, resposta) => {
      const registro = await clientePrisma.parametrizacaoCustoVenda.findUnique({
        where: { companyId: requisicao.empresaAtivaId! },
        select: { contaPixId: true, chavePix: true },
      })
      resposta.header('Cache-Control', 'private, no-store')
      return { contaPixId: registro?.contaPixId ?? null, chavePix: registro?.chavePix ?? null }
    },
  )

  aplicacao.put('/conta-pix',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:edit')], bodyLimit: 1024 },
    async (requisicao, resposta) => {
      const entrada = escolhaContaPix.safeParse(requisicao.body)
      if (!entrada.success) throw new ErroDaAplicacao('Informe uma conta e uma chave Pix válidas.', 400)
      const companyId = requisicao.empresaAtivaId!
      const { contaId, chavePix } = entrada.data
      const alteracao = await clientePrisma.$transaction(async (tx) => {
        const anterior = await tx.parametrizacaoCustoVenda.findUnique({
          where: { companyId }, select: { id: true, contaPixId: true, chavePix: true },
        })
        if (contaId) {
          const conta = await tx.contaEmpresa.findFirst({
            where: { id: contaId, companyId }, select: { tipo: true, ativo: true },
          })
          if (!conta || conta.tipo !== 'bancaria' || (!conta.ativo && anterior?.contaPixId !== contaId)) {
            throw new ErroDaAplicacao('Escolha uma conta bancária ativa desta empresa.', 400)
          }
        }
        const novo = await tx.parametrizacaoCustoVenda.upsert({
          where: { companyId },
          create: { companyId, contaPixId: contaId, chavePix },
          update: { contaPixId: contaId, chavePix },
          select: { id: true, contaPixId: true, chavePix: true },
        })
        return { anterior, novo }
      })
      await registrarAuditoria({
        usuarioId: requisicao.idDoUsuario!, acao: 'atualizar',
        entidade: 'ParametrizacaoCustoVenda', entidadeId: alteracao.novo.id,
        valoresAntes: { contaPixId: alteracao.anterior?.contaPixId ?? null, chavePixConfigurada: !!alteracao.anterior?.chavePix },
        valoresDepois: { contaPixId: alteracao.novo.contaPixId, chavePixConfigurada: !!alteracao.novo.chavePix },
      })
      resposta.header('Cache-Control', 'private, no-store')
      return { contaPixId: alteracao.novo.contaPixId, chavePix: alteracao.novo.chavePix }
    },
  )

  aplicacao.get(
    '/',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:view')] },
    controladorDeContas.listar
  )

  aplicacao.get(
    '/:id',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:view')] },
    controladorDeContas.obter
  )

  aplicacao.post(
    '/',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:create')] },
    controladorDeContas.criar
  )

  aplicacao.put(
    '/:id',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:edit')] },
    controladorDeContas.editar
  )

  aplicacao.patch(
    '/:id/ativo',
    { preHandler: [...auth, middlewareDeAutorizacao('financeiro:edit')] },
    controladorDeContas.alterarStatus
  )
}
