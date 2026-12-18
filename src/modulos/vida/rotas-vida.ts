import type { FastifyInstance, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { clientePrisma } from '../../compartilhado/banco-dados/cliente-prisma.js'
import { ErroDaAplicacao } from '../../compartilhado/erros/ErroDaAplicacao.js'
import { montarFiltroBuscaCamposEscalares } from '../../compartilhado/utilitarios/filtro-busca-textual.js'
import { middlewareDeAutenticacao } from '../../infraestrutura/autenticacao/middleware-de-autenticacao.js'
import { middlewareDeAutorizacao } from '../../infraestrutura/autenticacao/middleware-de-autorizacao.js'
import { middlewareEmpresaAtiva } from '../../infraestrutura/autenticacao/middleware-empresa-ativa.js'

function empresa(req: FastifyRequest) {
  if (!req.empresaAtivaId) throw new ErroDaAplicacao('Selecione uma empresa ativa.', 400)
  return req.empresaAtivaId
}

const consulta = z.object({ busca: z.string().trim().max(120).default('') })
const identificador = z.object({ id: z.string().uuid() })

export async function rotasVida(app: FastifyInstance, opcoes: { papel: 'cliente' | 'fornecedor' }) {
  const permissao = opcoes.papel === 'cliente' ? 'vendas:view' : 'compras:view'
  const protegido = { preHandler: [middlewareDeAutenticacao, middlewareEmpresaAtiva, middlewareDeAutorizacao(permissao)] }

  app.get('/', protegido, async (req) => {
    const dados = consulta.safeParse(req.query)
    if (!dados.success) throw new ErroDaAplicacao('Busca inválida.', 400)
    const companyId = empresa(req)
    const busca = montarFiltroBuscaCamposEscalares(dados.data.busca, ['nome', 'nomeFantasia', 'cpf', 'cnpj'])
    const pessoas = await clientePrisma.pessoa.findMany({
      where: { companyId, ativo: true, papeis: { some: { papel: opcoes.papel, ativo: true } }, ...busca },
      take: 50,
      orderBy: [{ nome: 'asc' }, { id: 'asc' }],
      select: { id: true, nome: true, nomeFantasia: true, cpf: true, cnpj: true, contatos: { take: 2, select: { tipo: true, valor: true } } },
    })
    return { pessoas }
  })

  app.get('/:id', protegido, async (req) => {
    const id = identificador.safeParse(req.params)
    if (!id.success) throw new ErroDaAplicacao('Pessoa não encontrada.', 404)
    const companyId = empresa(req)
    const pessoa = await clientePrisma.pessoa.findFirst({
      where: { id: id.data.id, companyId, papeis: { some: { papel: opcoes.papel, ativo: true } } },
      select: { id: true, nome: true, nomeFantasia: true, cpf: true, cnpj: true, observacoes: true, contatos: true, enderecos: true },
    })
    if (!pessoa) throw new ErroDaAplicacao('Pessoa não encontrada nesta empresa.', 404)

    if (opcoes.papel === 'cliente') {
      const [titulos, pedidos] = await Promise.all([
        clientePrisma.contaReceber.findMany({ where: { companyId, pessoaId: pessoa.id }, take: 100, orderBy: { createdAt: 'desc' }, include: { parcelas: { orderBy: { numeroParcela: 'asc' } } } }),
        clientePrisma.pedidoVenda.findMany({ where: { companyId, orcamento: { clienteCodigo: pessoa.id } }, take: 100, orderBy: { createdAt: 'desc' }, select: { id: true, numero: true, data: true, total: true, condicaoPagamento: true } }),
      ])
      const comprado = pedidos.reduce((soma, pedido) => soma + Number(pedido.total), 0)
      const aberto = titulos.filter((titulo) => !['pago', 'cancelado'].includes(titulo.status)).reduce((soma, titulo) => soma + Number(titulo.valorTotal), 0)
      return { pessoa, resumo: { comprado, aberto, movimentos: pedidos.length }, movimentos: pedidos, financeiro: titulos }
    }

    const [pedidos, entradas, titulos] = await Promise.all([
      clientePrisma.pedidoCompra.findMany({ where: { companyId, fornecedorPessoaId: pessoa.id }, take: 100, orderBy: { createdAt: 'desc' }, select: { id: true, numero: true, status: true, createdAt: true, valorFrete: true, itens: { select: { quantidade: true, precoUnitario: true } } } }),
      clientePrisma.nfeRecebida.findMany({ where: { companyId, fornecedorPessoaId: pessoa.id }, take: 100, orderBy: { createdAt: 'desc' }, select: { id: true, chaveNfe: true, statusEntrada: true, valorTotal: true, dataEmissao: true } }),
      clientePrisma.contaPagar.findMany({ where: { companyId, pessoaId: pessoa.id }, take: 100, orderBy: { createdAt: 'desc' }, include: { parcelas: { orderBy: { numeroParcela: 'asc' } } } }),
    ])
    const fornecido = entradas.reduce((soma, nota) => soma + Number(nota.valorTotal ?? 0), 0)
    const aberto = titulos.filter((titulo) => !['pago', 'cancelado'].includes(titulo.status)).reduce((soma, titulo) => soma + Number(titulo.valorTotal), 0)
    return { pessoa, resumo: { comprado: fornecido, aberto, movimentos: pedidos.length + entradas.length }, movimentos: [...pedidos, ...entradas], financeiro: titulos }
  })
}
