/**
 * Registra todas as rotas da API 
 */
import { FastifyInstance } from 'fastify'
import { rotasDeAutenticacao } from '../../modulos/autenticacao/rotas-autenticacao.js'
import { rotasDeUsuarios } from '../../modulos/usuarios/rotas-usuarios.js'
import { rotasDePapeis } from '../../modulos/papeis/rotas-papeis.js'
import { rotasDePermissoes } from '../../modulos/permissoes/rotas-permissoes.js'
import { rotasDeEmpresas } from '../../modulos/empresas/rotas-empresas.js'
import { rotasDePaginas } from '../../modulos/paginas/rotas-paginas.js'
import { rotasDeAuditoria } from '../../modulos/auditoria/rotas-auditoria.js'
import { rotasDeClientes } from '../../modulos/clientes/rotas-clientes.js'
import { rotasDeFornecedores } from '../../modulos/fornecedores/rotas-fornecedores.js'
import { rotasDeTransportadoras } from '../../modulos/transportadoras/rotas-transportadoras.js'
import { rotasDeConfiguracoes } from '../../modulos/configuracoes/rotas-configuracoes.js'
import { rotasConfiguracaoCompras } from '../../modulos/configuracoes/rotas-configuracao-compras.js'
import { rotasDeCatalogos } from '../../modulos/catalogos/rotas-catalogos.js'
import { rotasDePlanosFinanceiros } from '../../modulos/planos-financeiros/rotas-planos-financeiros.js'
import { rotasDeRecorrenciasFinanceiras } from '../../modulos/recorrencias-financeiras/rotas-recorrencias-financeiras.js'
import { rotasDeAdquirentes } from '../../modulos/adquirentes/rotas-adquirentes.js'
import { rotasDeCartoesPagamento } from '../../modulos/cartoes-pagamento/rotas-cartoes-pagamento.js'
import { rotasParametrosBoleto } from '../../modulos/parametros-boleto/rotas-parametros-boleto.js'
import { rotasDeTiposVeiculo } from '../../modulos/tipos-veiculo/rotas-tipos-veiculo.js'
import { rotasDeCfops } from '../../modulos/cfops/rotas-cfops.js'
import { rotasDeAssinaturaZapsign } from '../../modulos/assinatura-zapsign/rotas-assinatura-zapsign.js'
import { rotasFocusNfe } from '../../modulos/focus-nfe/rotas-focus-nfe.js'
import { rotasEntradaNotas } from '../../modulos/entrada-notas/rotas-entrada-notas.js'
import { rotasContagens } from '../../modulos/contagens/rotas-contagens.js'
import { rotasDeIntegracoes } from '../../modulos/integracoes/rotas-integracoes.js'
import { rotasDeProdutos } from '../../modulos/produtos/rotas-produtos.js'
import { rotasDePedidosCompra } from '../../modulos/pedidos-compra/rotas-pedidos-compra.js'
import { rotasDeOrcamentos } from '../../modulos/orcamentos/rotas-orcamentos.js'
import { rotasPedidosVenda } from '../../modulos/pedidos-venda/rotas-pedidos-venda.js'
import { rotasDeTurnoCaixaDaOrigem, rotasDeVendasCaixa } from '../../modulos/vendas-caixa/rotas-vendas-caixa.js'
import { rotasLinhasTransporteDaOrigem } from '../../modulos/beneficios-rh/rotas-linhas-transporte-origem.js'
import { rotasValeTransporteOrigem } from '../../modulos/beneficios-rh/rotas-vale-transporte-origem.js'
import { rotasDeEstoque } from '../../modulos/estoque/rotas-estoque.js'
import { rotasEstoqueEnderecos } from '../../modulos/estoque-enderecos/rotas-estoque-enderecos.js'
import { rotasExpedicaoVendas } from '../../modulos/expedicao-vendas/rotas-expedicao-vendas.js'
import { rotasMissoesVenda } from '../../modulos/missoes-venda/rotas-missoes-venda.js'
import { rotasAdmissaoRh } from '../../modulos/admissao-rh/rotas-admissao-rh.js'
import { rotasPonto } from '../../modulos/ponto/rotas-ponto.js'
import { rotasMeuPontoOrigem } from '../../modulos/ponto/rotas-meu-ponto-origem.js'
import { rotasAprovacoesPendentesOrigem } from '../../modulos/admissao-rh/rotas-aprovacoes-pendentes-origem.js'
import { rotasMissoesSeparacaoOrigem } from '../../modulos/missoes-venda/rotas-missoes-separacao-origem.js'
import { rotasBeneficiosRh } from '../../modulos/beneficios-rh/rotas-beneficios-rh.js'
import { rotasNotasFiscais } from '../../modulos/notas-fiscais/rotas-notas-fiscais.js'
import { rotasDevolucoesVenda } from '../../modulos/devolucoes-venda/rotas-devolucoes-venda.js'
import { rotasRelatoriosVendas } from '../../modulos/relatorios-vendas/rotas-relatorios-vendas.js'
import { rotasFolhaRh } from '../../modulos/folha-rh/rotas-folha-rh.js'
import { rotasDeContasAPagar } from '../../modulos/contas-a-pagar/rotas-contas-a-pagar.js'
import { rotasDeContasAReceber } from '../../modulos/contas-a-receber/rotas-contas-a-receber.js'
import { rotasDeContas } from '../../modulos/contas/rotas-contas.js'
import { rotasDePendencias } from '../../modulos/pendencias/rotas-pendencias.js'
import { rotasDeEnderecosWms } from '../../modulos/enderecos-wms/rotas-enderecos-wms.js'
import { rotasDeEstruturaWms } from '../../modulos/estrutura-wms/rotas-estrutura-wms.js'
import { rotasDeRequisicoesWms } from '../../modulos/requisicoes-wms/rotas-requisicoes-wms.js'
import { rotasJobs } from '../../modulos/jobs/rotas-jobs.js'
import { rotasDeUploads } from './rotas-uploads.js'
import { rotasDoPortalFornecedor } from '../../modulos/portal-fornecedor/rotas-portal-fornecedor.js'
import { rotasConciliacaoBancaria } from '../../modulos/conciliacao-bancaria/rotas-conciliacao-bancaria.js'
import { rotasRelatorioEstoque } from '../../modulos/relatorios-estoque/rotas-relatorio-estoque.js'
import { rotasRelatorioDre } from '../../modulos/relatorio-dre/rotas-relatorio-dre.js'
import { rotasJornadas } from '../../modulos/jornadas/rotas-jornadas.js'
import { rotasParidadeInterface } from '../../modulos/paridade-interface/rotas-paridade-interface.js'
import { rotasSugestaoCompras } from '../../modulos/sugestao-compras/rotas-sugestao-compras.js'
import { rotasCargos } from '../../modulos/cargos/rotas-cargos.js'
import { rotasFuncionarios } from '../../modulos/funcionarios/rotas-funcionarios.js'
import { rotasDesempenho } from '../../modulos/desempenho/rotas-desempenho.js'
import { rotasFeriados } from '../../modulos/feriados/rotas-feriados.js'
import { rotasAgentesMcp } from '../../modulos/agentes-mcp/rotas-agentes-mcp.js'
import { rotasCondicoesPagamento } from '../../modulos/condicoes-pagamento/rotas-condicoes-pagamento.js'
import { rotasConfiguracaoTef } from '../../modulos/configuracoes/rotas-configuracao-tef.js'
import { rotasVida } from '../../modulos/vida/rotas-vida.js'
import { rotasFuncoesLogistica, rotasRegrasConvocacao } from '../../modulos/logistica/rotas-configuracao-logistica.js'

/**
 * Conecta cada módulo às suas rotas HTTP.
 */
export async function registrarRotas(aplicacao: FastifyInstance): Promise<void> {
  await aplicacao.register(rotasDeAutenticacao, { prefix: '/auth' })
  await aplicacao.register(rotasDeUsuarios, { prefix: '/users' })
  await aplicacao.register(rotasDePapeis, { prefix: '/roles' })
  await aplicacao.register(rotasDePermissoes, { prefix: '/permissions' })
  await aplicacao.register(rotasDeEmpresas, { prefix: '/companies' })
  await aplicacao.register(rotasDeClientes, { prefix: '/clientes' })
  await aplicacao.register(rotasDeFornecedores, { prefix: '/fornecedores' })
  await aplicacao.register(rotasDeTransportadoras, { prefix: '/transportadoras' })
  await aplicacao.register(rotasDeProdutos, { prefix: '/produtos' })
  await aplicacao.register(rotasDePedidosCompra, { prefix: '/pedidos-compra' })
  await aplicacao.register(rotasDeOrcamentos, { prefix: '/orcamentos' })
  await aplicacao.register(rotasPedidosVenda, { prefix: '/pedidos-venda' })
  await aplicacao.register(rotasDeVendasCaixa, { prefix: '/receber-pagamento' })
  await aplicacao.register(rotasDeTurnoCaixaDaOrigem)
  await aplicacao.register(rotasLinhasTransporteDaOrigem, { prefix: '/linhas-transporte' })
  await aplicacao.register(rotasValeTransporteOrigem, { prefix: '/vale-transporte' })
  await aplicacao.register(rotasDeEstoque, { prefix: '/estoque' })
  await aplicacao.register(rotasEstoqueEnderecos, { prefix: '/estoque-enderecos' })
  await aplicacao.register(rotasExpedicaoVendas, { prefix: '/logistica' })
  await aplicacao.register(rotasMissoesVenda, { prefix: '/missoes-wms' })
  await aplicacao.register(rotasMissoesSeparacaoOrigem, { prefix: '/missoes-separacao' })
  await aplicacao.register(rotasAdmissaoRh, { prefix: '/admissoes-rh' })
  await aplicacao.register(rotasAprovacoesPendentesOrigem, { prefix: '/aprovacoes-pendentes' })
  await aplicacao.register(rotasPonto, { prefix: '/ponto' })
  await aplicacao.register(rotasMeuPontoOrigem, { prefix: '/meu-ponto' })
  await aplicacao.register(rotasBeneficiosRh, { prefix: '/beneficios-rh' })
  await aplicacao.register(rotasNotasFiscais, { prefix: '/notas-fiscais' })
  await aplicacao.register(rotasDevolucoesVenda, { prefix: '/devolucoes-venda' })
  await aplicacao.register(rotasRelatoriosVendas, { prefix: '/relatorios' })
  await aplicacao.register(rotasFolhaRh, { prefix: '/folha-rh' })
  await aplicacao.register(rotasDeContasAPagar, { prefix: '/contas-a-pagar' })
  await aplicacao.register(rotasDeContasAReceber, { prefix: '/contas-a-receber' })
  await aplicacao.register(rotasDeContas, { prefix: '/contas' })
  await aplicacao.register(rotasConciliacaoBancaria)
  await aplicacao.register(rotasRelatorioEstoque, { prefix: '/relatorios' })
  await aplicacao.register(rotasRelatorioDre, { prefix: '/relatorios' })
  await aplicacao.register(rotasJornadas, { prefix: '/jornadas' })
  await aplicacao.register(rotasCargos, { prefix: '/cargos' })
  await aplicacao.register(rotasFuncionarios, { prefix: '/funcionarios' })
  await aplicacao.register(rotasDesempenho, { prefix: '/desempenho-lancamentos' })
  await aplicacao.register(rotasFeriados, { prefix: '/feriados' })
  await aplicacao.register(rotasAgentesMcp, { prefix: '/agente-claude' })
  await aplicacao.register(rotasCondicoesPagamento, { prefix: '/condicoes-pagamento' })
  await aplicacao.register(rotasConfiguracaoTef, { prefix: '/configuracoes/tef' })
  await aplicacao.register((app) => rotasVida(app, { papel: 'cliente' }), { prefix: '/vida-cliente' })
  await aplicacao.register((app) => rotasVida(app, { papel: 'fornecedor' }), { prefix: '/vida-fornecedor' })
  await aplicacao.register(rotasFuncoesLogistica, { prefix: '/funcoes-logistica' })
  await aplicacao.register(rotasRegrasConvocacao, { prefix: '/regras-convocacao' })
  await aplicacao.register(async (mcp) => {
    mcp.post('/', async (req, reply) => {
      const resposta = await (aplicacao.inject as any)({
        method: 'POST',
        url: '/agente-claude/mcp-http',
        headers: {
          ...(req.headers.authorization ? { authorization: req.headers.authorization } : {}),
          ...(req.headers['x-api-key'] ? { 'x-api-key': req.headers['x-api-key'] } : {}),
          'content-type': 'application/json',
        },
        payload: JSON.stringify(req.body ?? {}),
      }) as { statusCode: number; headers: Record<string, string>; json: () => unknown }
      const tipoConteudo = resposta.headers['content-type']
      if (tipoConteudo) reply.header('content-type', tipoConteudo)
      return reply.status(resposta.statusCode).send(resposta.json())
    })
  }, { prefix: '/mcp' })
  await aplicacao.register(rotasSugestaoCompras, { prefix: '/sugestao-compras' })
  await aplicacao.register(rotasParidadeInterface)
  await aplicacao.register(rotasDePendencias, { prefix: '/pendencias' })
  await aplicacao.register(rotasDeEnderecosWms, { prefix: '/enderecos-wms' })
  await aplicacao.register(rotasDeEstruturaWms, { prefix: '/estrutura-wms' })
  await aplicacao.register(rotasDeRequisicoesWms, { prefix: '/requisicoes' })
  await aplicacao.register(rotasDePaginas, { prefix: '/paginas' })
  await aplicacao.register(rotasDeAuditoria, { prefix: '/auditoria' })
  await aplicacao.register(rotasDeConfiguracoes, { prefix: '/configuracoes' })
  await aplicacao.register(rotasConfiguracaoCompras, { prefix: '/configuracoes-compras' })
  await aplicacao.register(rotasDePlanosFinanceiros, { prefix: '/planos-financeiros' })
  await aplicacao.register(rotasDeRecorrenciasFinanceiras, { prefix: '/recorrencias-financeiras' })
  await aplicacao.register(rotasDeAdquirentes, { prefix: '/adquirentes' })
  await aplicacao.register(rotasDeCartoesPagamento, { prefix: '/cartoes-pagamento' })
  await aplicacao.register(rotasParametrosBoleto, { prefix: '/parametros-boleto' })
  await aplicacao.register(rotasDeTiposVeiculo, { prefix: '/tipos-veiculo' })
  await aplicacao.register(rotasDeCfops, { prefix: '/cfops' })
  await aplicacao.register(rotasDeCatalogos, { prefix: '' })
  await aplicacao.register(rotasDeAssinaturaZapsign, { prefix: '/zapsign' })
  await aplicacao.register(rotasFocusNfe, { prefix: '/focus-nfe' })
  await aplicacao.register(rotasEntradaNotas, { prefix: '/entrada-notas' })
  await aplicacao.register(rotasContagens, { prefix: '/contagens' })
  await aplicacao.register(rotasDeIntegracoes, { prefix: '/integracoes' })
  await aplicacao.register(rotasJobs, { prefix: '/jobs' })
  await aplicacao.register(rotasDeUploads, { prefix: '/uploads' })
  await aplicacao.register(rotasDoPortalFornecedor, { prefix: '/portal-fornecedor' })
}
