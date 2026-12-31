/**
 * API local do ERP — substitui o backend externo.
 * Todas as chamadas de `clienteHttp` (services/api.ts) chegam aqui e são
 * respondidas a partir de frontend/dados/db.json (ver lib/servidor/banco-json.ts).
 *
 * - Recursos conhecidos (RECURSOS) têm CRUD genérico:
 *     GET /x        → { [plural]: lista, total }
 *     GET /x/:id    → { [singular]: item }
 *     POST /x       → cria e devolve { [singular]: item, ...item }
 *     PUT|PATCH /x/:id[/acao] → mescla o corpo no registro
 *     DELETE /x/:id → remove
 * - Rotas especiais: autenticação, pendências, próximos números etc.
 * - Rotas não implementadas respondem vazio (200), para as telas abrirem sem erro.
 */
import { NextRequest, NextResponse } from 'next/server'
import {
  alterarBanco,
  colecao,
  comLeituraUnica,
  ErroBancoIndisponivel,
  hashAntigo,
  hashSenha,
  lerBanco,
  novoId,
  proximoNumero,
  type Banco,
  type Registro,
  type Sessao,
} from '@/lib/servidor/banco-json'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { normalizarTelaInicial } from '@/lib/tela-inicial'
import { avisoQuantidadeForaDoMultiplo, faltaEnderecoDeEntrega, entregaSemFrete, exigeObservacaoInterna, faltaObservacaoInterna, tipoEntregaDoItem } from '@/lib/orcamento-layout'
import { ehPedidoDividido } from '@/lib/pedido-dividido'
import { nomeDoGalpao } from '@/lib/servidor/caminho-wms'
import { formaDoTitulo } from '@/lib/contas-a-receber'
import { acharPedidoDaLogistica, dividirPedido, espelharNasPartes, nomeDoPedido, partesDoPedido, pedidoPaiDe, pedidosDaLogistica, renovarPrazoDeRetirada, tiposDoOrcamento } from '@/lib/servidor/partes-pedido'
import { montarDocumentoOrcamento, telefonesParaEnvio } from '@/lib/servidor/orcamento-documento'
import {
  erroAgendamentoEntrega,
  erroClienteSemCadastro,
  erroFobSemValor,
  erroFreteNaoPermitido,
  erroVendaPessoaFisica,
  ehPessoaFisica,
  exigeAgendamento,
  MENSAGEM_CADASTRO_PF_BLOQUEADO,
  normalizarParametrosVendas,
  prazoRetirada,
  retiradaVencida,
  validarParametrosVendas,
} from '@/lib/entrega-agendada'
import { codigosDosLocais, ErroWms, tratarWms } from '@/lib/servidor/wms'
import { garantirMigracaoEnderecos } from '@/lib/servidor/migracao-enderecos'
import { tratarPessoas } from '@/lib/servidor/pessoas'
import { tratarPontoRep, tratarTerminalPonto } from '@/lib/servidor/ponto-rep'
import { tratarCelularesPonto, tratarPontoCelular } from '@/lib/servidor/ponto-celular'
import { origemVistaPeloNavegador } from '@/lib/origem-requisicao'
import { tratarContratacao, tratarPortalContratado } from '@/lib/servidor/contratacao'
import { COLECOES_COM_CONTAS, comContas, documentoDaPessoa, gravarContasDaPessoa, migrarContasParaPessoa } from '@/lib/servidor/contas-pessoa'
import { prepararContatoEEndereco } from '@/lib/servidor/contato-endereco-pessoa'
import { ehColecaoDePessoa, gravarPessoaDoRegistro, mensagemDeRepetido, migrarParaPessoaUnica, removerPessoaSemPapel, repetidoNoMesmoPapel } from '@/lib/servidor/pessoa-unica'
import { clienteJaAprovado, editaClienteAprovado, ehClienteAprovado, ErroClienteAprovado, vigiarClienteAprovado } from '@/lib/servidor/trava-cliente-aprovado'
import { ehVendedorRestrito, tratarVendasGestao, vendedorDoPedido } from '@/lib/servidor/vendas-gestao'
import { aplicarCondicaoNoOrcamento, condicoesPagamento, tratarCondicoesPagamento } from '@/lib/servidor/condicoes-pagamento'
import { precoNaCondicao } from '@/lib/financeiro/condicoes-pagamento'
import { gerarNotaDoPedido, tratarNotasFiscais } from '@/lib/servidor/notas-fiscais'
import { detalheDoPedidoVenda, pedidoSemCusto } from '@/lib/servidor/pedido-venda-detalhe'
import { momentoDaNota } from '@/lib/notas-fiscais'
import { buscarProdutosParaVenda } from '@/lib/servidor/busca-produto-venda'
import { copiarItensDoPedido, erroItensForaDeVenda } from '@/lib/servidor/itens-orcamento'
import { baixarPedido, faltaDeEstoque, faltaDeEstoqueDoOrcamento, itensQueSaem, kardex, produtoDoItem, saldosDoProduto } from '@/lib/servidor/estoque'
import { contasDoRecebimentoDoPedidoFechado, ErroRecebimento, gerarContasDaVenda, gerarRecebiveisCartao, hojeLocalFinanceiro } from '@/lib/servidor/financeiro-vendas'
import { recusaFormaMaisCara, recusaFormaNoCaixa } from '@/lib/financeiro/regras-pagamento'
import { formaUsaTef, lerDadosTef, normalizarConfiguracaoTef, validarConfiguracaoTef, type DadosTef } from '@/lib/financeiro/tef'
import { LIBERACAO_RECEBER_VENDEDOR, recusaRecebimentoDoVendedor } from '@/lib/financeiro/recebimento-vendedor'
import {
  FORMA_CREDITO_CLIENTE,
  clientePorDocumento,
  documentoDoOrcamento,
  erroClienteInativo,
  erroClienteNaoAprovado,
  saldoDeCredito,
} from '@/lib/servidor/credito-cliente'
import {
  cartaoDoRecebimento,
  conferirPartes,
  emitirBoletosDaVenda,
  lancarDinheiroNoTurno,
  lancarPartes,
  lancarPixNaConta,
  partesParaRegistro,
  regrasDoOrcamento,
  type ParteConferida,
  tratarCartoesPagamento,
  tratarParametrosBoleto,
  tratarTurnosCaixa,
  turnoAbertoDe,
  FORMAS_VALIDAS,
  type BoletoGerado,
} from '@/lib/servidor/recebimento'
import { calcularRecebiveisCartao, rotuloCartao, type RecebiveisCartao } from '@/lib/financeiro/recebimento-cartao'
import { ErroLogistica, iniciarLogistica, separacaoPendente, tratarLogistica, tratarRequisicoes } from '@/lib/servidor/logistica'
import { tratarParametrosLogistica } from '@/lib/servidor/parametros-logistica'
import { tratarChamadas } from '@/lib/servidor/chamadas-logistica'
import { ligarRelogioDaLogistica } from '@/lib/servidor/relogio-logistica'
import { tratarTarefasLivres } from '@/lib/servidor/tarefas-livres'
import { tratarPainelPublico } from '@/lib/servidor/painel-cliente'
import { tratarMissoesSeparacao } from '@/lib/servidor/missoes-separacao'
import { consultaRapida } from '@/lib/servidor/consulta-coletor'
import { gravarPresenca, lerAparelho, listarColetores, marcarColetorVisto, presencaPrecisaGravar } from '@/lib/servidor/coletores'
import { versaoPublicadaDoColetor } from '@/lib/servidor/versao-coletor'
import { CHAVES_DA_LOGISTICA } from '@/lib/menu-grupos'
import { ErroFuncaoLogistica, tratarFuncoesLogistica } from '@/lib/servidor/funcoes-logistica'
import { definirGalpaoDosItens, ErroEndereco, prepararPickingsDoProduto, tratarEstoqueEnderecos } from '@/lib/servidor/estoque-enderecos'
import { ajustarEstoqueDoProduto } from '@/lib/servidor/ajuste-estoque'
import { ErroRecebimentoCompra } from '@/lib/servidor/recebimento-compras'
import { combinadoValido, conferirCombinado } from '@/lib/vendas/combinado-pagamento'
import { tratarEntradaNotas } from '@/lib/servidor/entrada-notas'
import { apagarAnexosDoRegistro, apagarFotoDaEntrega, comAnexosDoPedido, guardarFotoDaEntrega, lerFotoDaEntrega, tratarAnexos } from '@/lib/servidor/anexos'
import { tratarCargas, tratarVeiculos } from '@/lib/servidor/cargas'
import { atividadesDaPessoa } from '@/lib/servidor/funcoes-logistica'
import { painelDaLogistica, processoDaLogistica } from '@/lib/servidor/painel-logistica'
import { registrarSaida } from '@/lib/servidor/saida-estoque'
import { ehRotaDeEnvioPedidoCompra, tratarEnvioPedidoCompra } from '@/lib/servidor/pedido-compra-envio'
import { tratarRecorrencias } from '@/lib/servidor/recorrencias-financeiras'
import { tratarRegrasConvocacao } from '@/lib/servidor/convocacao'
import { etapaDoPedido, modalidadeDoPedido } from '@/lib/logistica'
import { vinculoEncerrado } from '@/lib/rh/admissao'
import { ErroVida, tratarVida } from '@/lib/servidor/vida'
import { configuracaoTefEfetiva, encerrarHomologacao, ligarHomologacao, modoHomologacao, situacaoDaHomologacao } from '@/lib/servidor/homologacao'
import { tratarBaixas, tratarConsultasFinanceiras } from '@/lib/servidor/baixas'
import {
  baixarPixSemVenda,
  cancelarPixDoCaixa,
  cancelarPixEmAbertoDoOrcamento,
  encerrarPixNaoCitados,
  concluirPixPago,
  conferirPixDoRecebimento,
  confirmarPixDeHomologacao,
  consultarPixDoCaixa,
  gerarPixDoCaixa,
  ligarVarreduraDoPix,
  marcarPixUsado,
  pixAguardandoDoVendedor,
  pixDoOrcamento,
  pixEmAbertoDoOrcamento,
  pixNaoCitadosEmAberto,
  registrarServicosDoPix,
  situacaoDoPixNoCaixa,
  travaDoPixNoOrcamento,
} from '@/lib/servidor/pix-cobranca'
import {
  cancelarLinkCartao,
  cancelarLinksEmAbertoDoOrcamento,
  encerrarLinksNaoCitados,
  linksNaoCitadosEmAberto,
  concluirLinkPago,
  conferirLinkDoRecebimento,
  estornarLinkSemVenda,
  gerarLinkCartao,
  ligarVarreduraDoLink,
  linkDoOrcamento,
  linkEmAbertoDoOrcamento,
  linksAguardando,
  marcarLinkUsado,
  registrarServicosDoLink,
  situacaoDoLinkCartao,
  tratarLinkCartaoPublico,
  travaDoLinkNoOrcamento,
} from '@/lib/servidor/link-cartao'
import { normalizarConfiguracaoLinkCartao, normalizarFinaisDeCartao, validarConfiguracaoLinkCartao } from '@/lib/financeiro/link-cartao'
import { boletosDasContas, emitirBoletosPendentes, sincronizarBoletosEmSegundoPlano, tratarAvisoDoBanco, trocarBoletosAlteradosEmSegundoPlano, tratarBoletos } from '@/lib/servidor/boletos'
import { completarCodigoDoPlano, tratarPlanosFinanceiros } from '@/lib/servidor/planos-financeiros'
import { ErroConciliacao, tratarConciliacao } from '@/lib/servidor/conciliacao-bancaria'
import { ErroPrecificacao, tratarPrecificacao } from '@/lib/servidor/precificacao'
import { tratarExtratoDoBanco } from '@/lib/servidor/extrato-banco'
import { calcularPendencias, pendenciasDaPessoa, resumirPendencias } from '@/lib/servidor/pendencias'
import { tratarIntegracoes } from '@/lib/servidor/integracoes'
import { tratarZapsign } from '@/lib/servidor/zapsign'
import { ehChaveDoAgente, marcarUsoDoAgente, recusaDoAgente, tratarAgenteClaude, usuarioDoAgente } from '@/lib/servidor/agente-claude'
import { tratarFocusNfe } from '@/lib/servidor/focus-nfe'
import { ligarBuscaDeNotas, tratarBuscaDeNotas } from '@/lib/servidor/focus-notas-recebidas'
import { ligarBuscaDeNfses, tratarNotasServico } from '@/lib/servidor/notas-servico'
import { ligarBuscaDeCtes, tratarBuscaDeCtes } from '@/lib/servidor/focus-ctes-recebidos'
import { haClienteSemCodigo, numerarClientesSemCodigo, proximoCodigoCliente } from '@/lib/servidor/codigo-cliente'
import { transmitirPendentes } from '@/lib/servidor/emissao-focus'
import { validarCnpj, validarCpf } from '@/lib/documentos'
import { consultarAuditoria, estadoAnterior, migrarAuditoriaDoBanco, registrarAuditoria } from '@/lib/servidor/auditoria'
import {
  encontrarParaLogin,
  garantirMigracaoAcessos,
  listarComoUsuarios,
  montarPerfilPessoa,
  motivoBloqueio,
  encerrarSessoesDaPessoa,
  prepararAcessoDoCorpo,
  protegerCargoFixo,
  recusaPorAdministrador,
  senhaConfere,
  trocarPropriaSenha,
} from '@/lib/servidor/acessos'
import { alteraAcesso, autorizarRota, exigeConfirmacaoSenha, operaCaixa, veCustoDoProduto, veFichaDeFuncionario, type PerfilAutorizacao } from '@/lib/autorizacao'
import { impedimentoDaExclusao } from '@/lib/servidor/vinculos'
import { marcarPrecoDeTabela, valorInvalidoDoOrcamento } from '@/lib/servidor/preco-orcamento'
import { faltasFiscaisDaEmpresa, resumoDasFaltasFiscais } from '@/lib/empresa-dados-fiscais'
import { pontoParaEntrarDaJornada } from '@/lib/rh/jornadas'
import { MENSAGEM_AVISO_SEM_PONTO, MENSAGEM_BLOQUEIO_SEM_PONTO } from '@/lib/rh/ponto-para-entrar'
import {
  cancelarLiberacaoSemPonto,
  liberacaoSemPontoDeHoje,
  liberarLoginSemPontoHoje,
  pontoParaEntrarDaPessoa,
} from '@/lib/servidor/ponto-para-entrar'
import { confirmacaoValida, emitirConfirmacao, gastarConfirmacao } from '@/lib/servidor/confirmacao-senha'
import { conferirDesconto, limiteDaPessoa, type FalhaDesconto } from '@/lib/servidor/descontos'
import { impedimentoDaDevolucao } from '@/lib/devolucoes'
import { ErroDevolucao, devolverPorPrazoDeRetirada, tratarDevolucoes } from '@/lib/servidor/devolucoes'
import { CAMPOS_POR_RECURSO, preservarCamposBloqueados } from '@/lib/liberacoes'
import { acessoParaGravar, type AcessoGravado } from '@/lib/permissoes'
import { limiteValorDaPessoa } from '@/lib/servidor/regras-cargo'
import { mensagemLimite, normalizarEscopo, normalizarLimites, passaDoLimiteValor } from '@/lib/regras-cargo'
import { consultarHistoricoAcessos, linhasDaMudancaDoCargo, registrarHistorico, tratarExcecoes } from '@/lib/servidor/excecoes-acesso'
import {
  MENSAGEM_SENHA_DE_EXEMPLO,
  bloqueiaSenhaDeExemplo,
  ehSenhaDeExemplo,
  enderecoDaRequisicao,
  minutosDeEspera,
  registrarFalhaDeLogin,
  registrarLoginCerto,
} from '@/lib/servidor/protecao-login'
import { limparRegraPremiacao, validarRegraPremiacao } from '@/lib/rh/premiacoes'
import { prepararCodigoNovo, prepararTrocaDeCodigo, proximoSku } from '@/lib/servidor/codigo-produto'
import { comSimilares } from '@/lib/servidor/produto-similares'
import { FILTROS_DE_PEDIDO_COMPRA, filtrarPedidosCompra } from '@/lib/servidor/filtros-pedido-compra'
import { ErroNcm, conferirNcmDoProduto, garantirNcmsDosProdutos, tratarNcms } from '@/lib/servidor/ncms'
import { ACOES_DE_LEITURA_DA_SUGESTAO, ErroSugestao, tratarSugestaoCompras } from '@/lib/servidor/sugestao-compras'
import { ErroCompras, STATUS_COMPROMETIDO, completarPedidoCompra, conferirAprovacaoPedido, tratarConfigCompras } from '@/lib/servidor/compras-gestao'
import { ErroApoioPedidoCompra, ehRotaDeApoioPedidoCompra, recusaDoCreditoNoPedido, tratarApoioPedidoCompra } from '@/lib/servidor/pedido-compra-apoio'
import { rotuloStatusUi } from '@/lib/status-pedido-compra'
import { pedidosComEsperaVencida, semValorParaReceber, voltarPedidosComEsperaVencida, voltouDoCaixaPorPrazo } from '@/lib/servidor/espera-pagamento'
import {
  COLECOES_DE_TITULO,
  FILTROS_DE_TITULO,
  filtrarTitulos,
  ajustarTituloEditado,
  completarTituloNovo,
  liquidoDoTitulo,
  tirarCamposDoSistema,
  travaDaEdicaoDoTitulo,
  travaDaExclusaoDoTitulo,
} from '@/lib/servidor/titulos'
import { montarDashboard } from '@/lib/servidor/dashboard'
import { ErroIa, interpretarPedido, type AnexoPedido } from '@/lib/servidor/ia-orcamento'
import { CONFIG_FRETE_PADRAO, validarConfigFrete, type ConfigFrete, type PontoMapa } from '@/lib/frete'
import { normalizarParametrizacao, validarParametrizacao } from '@/lib/parametrizacao-custos'
import { validadeAPartirDeHoje } from '@/lib/vendas/reabrir-orcamento'
import { espelharEnderecoPrincipal, guardarEnderecoDeEntregaNoCliente, pontoSalvoDoCliente } from '@/lib/ponto-entrega'
import { ErroMapa, buscarEndereco, calcularRota, localizarEndereco, type PartesEndereco } from '@/lib/servidor/mapas'

export const dynamic = 'force-dynamic'
export const runtime = 'nodejs'

type Recurso = { colecao: string; plural: string; singular: string }

/** Caminho da API → coleção no db.json e chaves usadas nas respostas. */
const RECURSOS: Record<string, Recurso> = {
  clientes: { colecao: 'clientes', plural: 'clientes', singular: 'cliente' },
  fornecedores: { colecao: 'fornecedores', plural: 'fornecedores', singular: 'fornecedor' },
  transportadoras: { colecao: 'transportadoras', plural: 'transportadoras', singular: 'transportadora' },
  'tipos-veiculo': { colecao: 'tiposVeiculo', plural: 'tiposVeiculo', singular: 'tipoVeiculo' },
  produtos: { colecao: 'produtos', plural: 'produtos', singular: 'produto' },
  'produtos/marcas': { colecao: 'marcas', plural: 'marcas', singular: 'marca' },
  'produtos/unidades-medida': { colecao: 'unidadesMedida', plural: 'unidades', singular: 'unidade' },
  orcamentos: { colecao: 'orcamentos', plural: 'orcamentos', singular: 'orcamento' },
  'pedidos-venda': { colecao: 'pedidosVenda', plural: 'pedidos', singular: 'pedido' },
  'pedidos-compra': { colecao: 'pedidosCompra', plural: 'pedidos', singular: 'pedido' },
  'devolucoes-venda': { colecao: 'devolucoesVenda', plural: 'devolucoes', singular: 'devolucao' },
  'contas-a-pagar': { colecao: 'contasAPagar', plural: 'contas', singular: 'conta' },
  'contas-a-receber': { colecao: 'contasAReceber', plural: 'contas', singular: 'conta' },
  contas: { colecao: 'contas', plural: 'contas', singular: 'conta' },
  'planos-financeiros': { colecao: 'planosFinanceiros', plural: 'planos', singular: 'plano' },
  cfops: { colecao: 'cfops', plural: 'cfops', singular: 'cfop' },
  companies: { colecao: 'empresas', plural: 'empresas', singular: 'empresa' },
  roles: { colecao: 'papeis', plural: 'papeis', singular: 'papel' },
  permissions: { colecao: 'permissoes', plural: 'permissoes', singular: 'permissao' },
  requisicoes: { colecao: 'requisicoes', plural: 'requisicoes', singular: 'requisicao' },
  funcionarios: { colecao: 'funcionarios', plural: 'funcionarios', singular: 'funcionario' },
  // Pessoas (RH)
  jornadas: { colecao: 'jornadas', plural: 'jornadas', singular: 'jornada' },
  cargos: { colecao: 'cargos', plural: 'cargos', singular: 'cargo' },
  'regras-salario': { colecao: 'regrasSalario', plural: 'regras', singular: 'regra' },
  'regras-comissao': { colecao: 'regrasComissao', plural: 'regras', singular: 'regra' },
  'regras-premiacao': { colecao: 'regrasPremiacao', plural: 'regras', singular: 'regra' },
  'registros-ponto': { colecao: 'registrosPonto', plural: 'registros', singular: 'registro' },
  ferias: { colecao: 'ferias', plural: 'ferias', singular: 'programacao' },
  admissoes: { colecao: 'admissoes', plural: 'admissoes', singular: 'admissao' },
  contracheques: { colecao: 'contracheques', plural: 'contracheques', singular: 'contracheque' },
  'desempenho-lancamentos': { colecao: 'lancamentosDesempenho', plural: 'lancamentos', singular: 'lancamento' },
  'recorrencias-financeiras': {
    colecao: 'recorrenciasFinanceiras',
    plural: 'recorrencias',
    singular: 'recorrencia',
  },
  // Recebimento: adquirentes (CRUD genérico); cartões, boletos e turnos têm rotas próprias (lib/servidor/recebimento.ts).
  adquirentes: { colecao: 'adquirentes', plural: 'adquirentes', singular: 'adquirente' },
  'cartoes-pagamento': { colecao: 'cartoesPagamento', plural: 'cartoes', singular: 'cartao' },
  'parametros-boleto': { colecao: 'parametrosBoleto', plural: 'parametros', singular: 'parametro' },
  'turnos-caixa': { colecao: 'turnosCaixa', plural: 'turnos', singular: 'turno' },
}

/** Coleções que recebem número sequencial ao criar. */
const COM_NUMERO = new Set(['orcamentos', 'pedidosVenda', 'pedidosCompra'])

/** Campos controlados pelo fluxo (pagamento, nota, saída): o CRUD genérico não grava. */
const CAMPOS_DE_FLUXO: Record<string, string[]> = {
  // Validade: o servidor dá a padrão ao criar e só "Reabrir negociação" renova (os preços são conferidos de novo).
  orcamentos: ['status', 'pedidoVenda', 'descontoLiberado', 'tokenCliente', 'numero', 'total', 'combinadoPagamento', 'validade'],
  pedidosVenda: ['status', 'pagamento', 'notaFiscal', 'saidaEstoque', 'orcamentoId'],
  notasFiscais: ['status', 'numero', 'totais', 'itens'],
  devolucoesVenda: ['itens', 'total', 'notaFiscal'],
}

/** Coleções com fluxo próprio: o "cancelar"/"aprovar" genérico (que só troca a situação) não vale. */
const SEM_ACAO_GENERICA = new Set(['pedidosVenda', 'orcamentos', 'devolucoesVenda', 'contasAPagar', 'contasAReceber', 'requisicoes', 'turnosCaixa'])

/** Palavra depois do id que o CRUD genérico conhece, e em quais coleções. Qualquer outra é recusada. */
function acaoConhecida(metodo: string, colecaoDoRecurso: string, acao: string): boolean {
  if (metodo === 'DELETE') return false
  if (acao === 'ativo') return !SEM_ACAO_GENERICA.has(colecaoDoRecurso)
  if (acao === 'aprovacao') return colecaoDoRecurso === 'clientes'
  // As de fluxo próprio seguem até travaDeFluxo, que explica por onde fazer.
  if (acao === 'cancelar' || acao === 'aprovar') return colecaoDoRecurso === 'pedidosCompra' || SEM_ACAO_GENERICA.has(colecaoDoRecurso)
  if (acao === 'enderecos-estoque') return colecaoDoRecurso === 'produtos' && metodo !== 'POST'
  return false
}

/** Registro que só nasce pelo fluxo próprio: não se cria pelo CRUD genérico. */
const CRIACAO_PELO_FLUXO: Record<string, string> = {
  pedidosVenda: 'Pedido de venda nasce do orçamento finalizado ou recebido no caixa. Nada foi gravado.',
  turnosCaixa: 'O turno do caixa se abre em Receber pagamento. Nada foi gravado.',
}

const NAO_IMPLEMENTADO ='Esta função ainda não está ligada no sistema (API local). Nada foi gravado.'

/** Campos que nunca saem da API. */
const CAMPOS_PRIVADOS = new Set(['senhaHash', 'login'])

// ─── Utilitários ─────────────────────────────────────────────────────────────

function json(corpo: unknown, status = 200) {
  return NextResponse.json(corpo, { status })
}

function erro(mensagem: string, status: number) {
  return json({ mensagem }, status)
}

/** Entrega "Entregar" sem data/período, ou fora do prazo de Parâmetros de vendas. */
function erroAgendamentoDoOrcamento(banco: Banco, orcamento: Registro): string | null {
  const { diasMaximoEntrega } = normalizarParametrosVendas(banco.parametrosVendas)
  return erroAgendamentoEntrega(
    // Basta um item "Entregar" para a data e o período serem obrigatórios.
    tiposDoOrcamento(orcamento).some(exigeAgendamento) ? 'entregar' : '',
    orcamento.dataEntrega,
    orcamento.periodoEntrega,
    hojeLocalFinanceiro(),
    diasMaximoEntrega
  )
}

/** Cliente do cadastro de um pedido ou orçamento: pelo id gravado ou pelo CPF/CNPJ. */
function clienteDoCadastro(banco: Banco, registro: Registro): Registro | undefined {
  const porId = registro.clienteId ? colecao(banco, 'clientes').find((c) => c.id === registro.clienteId) : undefined
  return porId ?? clientePorDocumento(banco, String(registro.clienteDocumento ?? '').replace(/\D/g, '') || documentoDoOrcamento(registro))
}

/**
 * Pedido pago: o endereço de entrega vai para o cadastro do cliente (lib/ponto-entrega).
 * Endereço que já está no cadastro recebe o ponto marcado no mapa, dentro do próprio endereço;
 * endereço novo, digitado no orçamento, entra como endereço de entrega do cliente (só em
 * pedido que usa endereço: Entregar ou Por encomenda). Cliente sem cadastro: nada a guardar.
 */
function guardarPontoDeEntregaNoCliente(banco: Banco, pedido: Registro): void {
  const endereco = pedido.endereco as Record<string, unknown> | null | undefined
  if (!endereco) return
  const cliente = clienteDoCadastro(banco, pedido)
  if (!cliente) return
  const usaEndereco = !tiposDoOrcamento(pedido).every(entregaSemFrete)
  if (guardarEnderecoDeEntregaNoCliente(cliente, endereco, new Date().toISOString(), { criarNovo: usaEndereco })) {
    cliente.updatedAt = new Date().toISOString()
    // O endereço (e o ponto do mapa) é da pessoa: os outros papéis dela recebem o mesmo.
    gravarPessoaDoRegistro(banco, 'clientes', cliente, { enderecos: cliente.enderecos })
  }
}

/** Frete (FOB/CIF) do orçamento fora dos tipos permitidos em Parâmetros de vendas, ou FOB sem valor quando não é permitido. */
function erroFreteDoOrcamento(banco: Banco, orcamento: Registro): string | null {
  const parametros = normalizarParametrosVendas(banco.parametrosVendas)
  const temFrete = !tiposDoOrcamento(orcamento).every(entregaSemFrete)
  return erroFreteNaoPermitido(parametros, orcamento.frete, temFrete) ?? erroFobSemValor(parametros, orcamento.frete, orcamento.valorFrete, temFrete)
}

/** Observação interna obrigatória quando algum item é para entregar ou por encomenda. */
function semObservacaoInterna(orcamento: Registro): string | null {
  return faltaObservacaoInterna(tiposDoOrcamento(orcamento).find(exigeObservacaoInterna) ?? '', orcamento.observacoes)
}

/** Desconto acima do limite: devolve o código e os percentuais para a tela pedir a liberação. */
function erroDesconto(falha: FalhaDesconto) {
  return json({ mensagem: falha.erro, codigo: falha.codigo, percentual: falha.percentual, limite: falha.limite }, falha.status)
}

function limpar<T>(valor: T): T {
  if (Array.isArray(valor)) return valor.map(limpar) as T
  if (valor && typeof valor === 'object') {
    const objeto = valor as Record<string, unknown>
    const limpo = Object.fromEntries(
      Object.entries(objeto)
        .filter(([chave]) => !CAMPOS_PRIVADOS.has(chave))
        .map(([chave, v]) => [chave, limpar(v)])
    )
    // O hash da senha nunca sai; a tela só precisa saber se já existe senha.
    if ('senhaHash' in objeto) limpo.temSenha = !!objeto.senhaHash
    return limpo as T
  }
  return valor
}

function normalizar(texto: string): string {
  return texto.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
}

function camelCase(texto: string): string {
  return texto.replace(/[-_.](\w)/g, (_, letra: string) => letra.toUpperCase())
}

/** Data de hoje no fuso do computador (UTC viraria o dia às 21h no Brasil). */
function hojeIso(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

async function lerCorpo(req: NextRequest): Promise<Record<string, unknown>> {
  if (req.method === 'GET' || req.method === 'DELETE') return {}
  const tipo = req.headers.get('content-type') ?? ''
  try {
    if (tipo.includes('application/json')) return (await req.json()) as Record<string, unknown>
    if (tipo.includes('multipart/form-data') || tipo.includes('urlencoded')) {
      const form = await req.formData()
      const corpo: Record<string, unknown> = {}
      form.forEach((valor, chave) => {
        if (typeof valor === 'string') corpo[chave] = valor
      })
      return corpo
    }
  } catch {
    /* corpo vazio ou inválido */
  }
  return {}
}

/**
 * Rotas sem implementação cujas telas esperam um campo com nome diferente
 * do último trecho do caminho. Sem isso a tela lê `undefined` e quebra.
 */
const CAMPOS_VAZIOS_POR_ROTA: Record<string, Record<string, unknown>> = {
  'movimentacoes-financeiras': { movimentacoes: [] },
  auditoria: { logs: [] },
  'fluxo-de-caixa': { dias: [] },
}

/** Resposta vazia genérica para rotas sem implementação. */
function vazio(segmentos: string[]) {
  const ultimo = segmentos.filter((s) => !/^[0-9a-f-]{8,}$/i.test(s)).pop() ?? 'itens'
  return {
    ...CAMPOS_VAZIOS_POR_ROTA[segmentos.join('/')],
    [camelCase(ultimo)]: [],
    itens: [],
    dados: [],
    lista: [],
    total: 0,
    pagina: 1,
    limite: 50,
  }
}

/**
 * Texto pesquisável do registro: valores de texto e número (até 3 níveis), sem os nomes dos
 * campos e sem textos longos (anexos em base64, imagens, XML), que pesavam em cada busca.
 */
function textoDeBusca(valor: unknown, partes: string[] = [], nivel = 0): string[] {
  if (typeof valor === 'string') {
    if (valor.length <= 300) partes.push(valor)
  } else if (typeof valor === 'number') {
    partes.push(String(valor))
  } else if (valor && typeof valor === 'object' && nivel < 3) {
    for (const v of Array.isArray(valor) ? valor : Object.values(valor)) textoDeBusca(v, partes, nivel + 1)
  }
  return partes
}

function listar(itens: Registro[], params: URLSearchParams) {
  let lista = [...itens]
  const termo = (params.get('q') ?? params.get('busca') ?? params.get('termo') ?? '').trim()
  if (termo) {
    const partes = normalizar(termo).split(/\s+/)
    lista = lista.filter((item) => {
      const texto = normalizar(textoDeBusca(item).join(' '))
      return partes.every((parte) => texto.includes(parte))
    })
  }
  // Filtro por igualdade para parâmetros que existem como campo (status, tipo...).
  params.forEach((valor, chave) => {
    if (!valor || ['q', 'busca', 'termo', 'pagina', 'limite'].includes(chave)) return
    if (!lista.some((item) => chave in item)) return
    lista = lista.filter((item) => String(item[chave]) === valor)
  })
  const total = lista.length
  const pagina = Number(params.get('pagina') ?? 0)
  const limite = Number(params.get('limite') ?? 0)
  if (pagina > 0 && limite > 0) lista = lista.slice((pagina - 1) * limite, pagina * limite)
  return { lista, total }
}

/** Cada item do orçamento com id próprio (a tela usa o id para saber qual linha alterar). */
function garantirIdsDosItens(o: Registro) {
  if (!Array.isArray(o.itens)) return
  o.itens = (o.itens as Registro[]).map((item) => (item && typeof item === 'object' && !item.id ? { ...item, id: novoId() } : item))
}

function totalOrcamento(corpo: Record<string, unknown>): number {
  const itens = Array.isArray(corpo.itens) ? (corpo.itens as Record<string, unknown>[]) : []
  const produtos = itens.reduce((soma, item) => {
    const qtd = Number(item.quantidade) || 0
    // Acréscimo/desconto da condição de pagamento embutido no preço unitário (Configurações › Financeiro).
    const preco = precoNaCondicao(item.precoUnitario, corpo.ajusteCondicaoPercentual)
    const desconto = Number(item.percentualDesconto) || 0
    // Cada linha arredondada ao centavo, igual ao total do item no pedido e na nota.
    return soma + Math.round(qtd * preco * (1 - desconto / 100) * 100) / 100
  }, 0)
  const st = itens.reduce((soma, item) => soma + (Number(item.valorSt) || 0), 0)
  return (
    Math.round(
      (produtos +
        st -
        (Number(corpo.descontoTotal) || 0) +
        (Number(corpo.valorFrete) || 0) +
        (Number(corpo.outrasDespesas) || 0)) *
        100
    ) / 100
  )
}

/**
 * Trava de preço: item vendido abaixo do custo do produto (preço líquido com desconto)
 * só passa se quem fecha é Administrador. Devolve o motivo da recusa ou ''.
 */
function vendaAbaixoDoCusto(banco: Banco, orcamento: Registro, usuario: Registro): string {
  if (montarPerfilPessoa(banco, usuario).ehAdmin) return ''
  const abaixo: string[] = []
  for (const item of (orcamento.itens as Record<string, unknown>[] | undefined) ?? []) {
    const produto = produtoDoItem(banco, item)
    const custo = Number(produto?.precoCusto) || 0
    // Preço que o cliente paga: com o acréscimo/desconto da condição de pagamento.
    const preco = precoNaCondicao(item.precoUnitario, orcamento.ajusteCondicaoPercentual)
    const liquido = preco * (1 - (Number(item.percentualDesconto) || 0) / 100)
    if (custo > 0 && liquido + 0.005 < custo) {
      abaixo.push(`${item.descricao ?? produto?.nomeVenda}: R$ ${liquido.toFixed(2).replace('.', ',')} (custo R$ ${custo.toFixed(2).replace('.', ',')})`)
    }
  }
  return abaixo.length ? `Venda abaixo do custo — só o Administrador pode fechar: ${abaixo.join('; ')}.` : ''
}

/** Quantidade fora do múltiplo de venda do produto (regra do cadastro do produto, a mesma da tela). */
function erroQuantidadeForaDoMultiplo(banco: Banco, orcamento: Registro): string | null {
  for (const item of (orcamento.itens as Record<string, unknown>[] | undefined) ?? []) {
    const produto = colecao(banco, 'produtos').find((p) => p.id === item.produtoId)
    if (!produto) continue
    const aviso = avisoQuantidadeForaDoMultiplo({
      permiteVendaFracionada: Boolean(produto.permiteVendaFracionada),
      multiploVenda: Number(produto.multiploVenda ?? 1),
      quantidade: Number(item.quantidade) || 0,
    })
    if (aviso) return `${item.descricao ?? produto.nomeVenda}: ${aviso.charAt(0).toLowerCase()}${aviso.slice(1)}.`
  }
  return null
}

/**
 * O que impede vender um orçamento em aberto (fora validade e estoque, conferidos à parte).
 * Roda no recebimento e também ANTES de gerar Pix ou link de cartão: o cliente não pode pagar
 * uma venda que seria recusada depois. `jaPago`: o cliente já pagou — o frete não barra mais.
 */
function recusaDaVendaEmAberto(banco: Banco, o: Registro, usuario: Registro, jaPago: boolean): { erro: string; status: number } | null {
  const parametros = normalizarParametrosVendas(banco.parametrosVendas)
  const doOrcamento =
    semObservacaoInterna(o) ??
    (jaPago ? null : erroItensForaDeVenda(banco, o)) ??
    (jaPago ? null : erroClienteInativo(banco, o)) ??
    (jaPago ? null : erroQuantidadeForaDoMultiplo(banco, o)) ??
    (jaPago ? null : faltaEnderecoDeEntrega(tiposDoOrcamento(o).includes('entregar'), o.endereco)) ??
    erroAgendamentoDoOrcamento(banco, o) ??
    (jaPago ? null : erroFreteDoOrcamento(banco, o)) ??
    erroClienteSemCadastro(parametros, o, true) ??
    erroClienteNaoAprovado(banco, o) ??
    erroVendaPessoaFisica(parametros, o, true)
  if (doOrcamento) return { erro: `Orçamento nº ${o.numero}: ${doOrcamento}`, status: 400 }
  // Desconto: o caixa não decide desconto — vale o limite do vendedor do orçamento
  // (ou de quem recebe, se não houver vendedor), salvo liberação já registrada.
  // Cliente que já pagou (Pix ou link): o desconto foi conferido ao gerar a cobrança; recusar agora deixaria dinheiro sem venda.
  if (!jaPago && !montarPerfilPessoa(banco, usuario).ehAdmin) {
    const vendedor = colecao(banco, 'funcionarios').find((f) => f.id === o.vendedorId) ?? usuario
    const conferido = conferirDesconto(banco, o, limiteDaPessoa(banco, vendedor), null)
    if ('erro' in conferido) {
      return { erro: `${conferido.erro.replace(/ Peça a liberação.*$/, '')} Libere o desconto no orçamento nº ${o.numero} antes de receber.`, status: 409 }
    }
  }
  const problemaPreco = vendaAbaixoDoCusto(banco, o, usuario)
  return problemaPreco ? { erro: problemaPreco, status: 409 } : null
}

/** Pedido do orçamento que o vendedor já fechou e o cliente ainda não pagou (ou undefined). */
function pedidoAguardandoPagamento(pedidos: Registro[], orcamento: Registro): Registro | undefined {
  if (orcamento.status !== 'convertido') return undefined
  const id = (orcamento.pedidoVenda as { id?: string } | undefined)?.id
  const pedido = pedidos.find((p) => p.id === id)
  return pedido && etapaDoPedido(pedido) === 'aguardando_pagamento' && !pedido.pagamento ? pedido : undefined
}

/** Cria o pedido de venda a partir de um orçamento finalizado. */
function gerarPedidoVenda(banco: Banco, orcamento: Registro) {
  const pedidos = colecao(banco, 'pedidosVenda')
  // Tipo de entrega por item: com mais de um tipo, o pedido é dividido em partes (uma por tipo).
  const tipos = tiposDoOrcamento(orcamento)
  const variosTipos = tipos.length > 1
  const agendar = tipos.some(exigeAgendamento)
  const itens = (Array.isArray(orcamento.itens) ? (orcamento.itens as Record<string, unknown>[]) : []).map(
    (item) => {
      const qtd = Number(item.quantidade) || 0
      // Preço já com o acréscimo/desconto da condição de pagamento: é o que o cliente paga,
      // e a nota fiscal, a comissão e os relatórios somam os itens.
      const precoTabela = Number(item.precoUnitario) || 0
      const preco = precoNaCondicao(precoTabela, orcamento.ajusteCondicaoPercentual)
      const desconto = Number(item.percentualDesconto) || 0
      const produto = produtoDoItem(banco, item)
      return {
        id: String(item.id ?? novoId()),
        // Produto e custo do dia da venda: base da comissão e do custo no DRE.
        produtoId: item.produtoId ?? produto?.id ?? null,
        precoCusto: Number(produto?.precoCusto) || 0,
        codigo: item.codigo,
        descricao: item.descricao,
        marca: item.marca,
        quantidade: qtd,
        unidade: item.unidade,
        precoUnitario: preco,
        precoTabela,
        percentualDesconto: desconto,
        valorSt: Number(item.valorSt) || 0,
        total: Math.round(qtd * preco * (1 - desconto / 100) * 100) / 100,
        ...(variosTipos ? { tipoEntrega: tipoEntregaDoItem(item as { tipoEntrega?: string }, String(orcamento.prazoEntrega ?? 'no_ato')) } : {}),
      }
    }
  )
  const pedido: Registro = {
    id: novoId(),
    numero: String(proximoNumero(banco, 'pedidosVenda', pedidos)),
    data: hojeIso(),
    clienteId: orcamento.clienteId ?? clientePorDocumento(banco, documentoDoOrcamento(orcamento))?.id ?? null,
    clienteNome: orcamento.clienteNome,
    // CPF/CNPJ (só dígitos): liga o pedido ao crédito do cliente e à devolução.
    clienteDocumento: documentoDoOrcamento(orcamento) || null,
    orcamentoId: orcamento.id,
    orcamentoNumero: orcamento.numero,
    vendedorId: orcamento.vendedorId || orcamento.criadoPor || null,
    orcamento: { numero: orcamento.numero },
    condicaoPagamento: orcamento.condicaoPagamento,
    condicaoPagamentoId: orcamento.condicaoPagamentoId ?? null,
    condicaoPagamentoNome: orcamento.condicaoPagamentoNome ?? null,
    formasPagamento: Array.isArray(orcamento.formasPagamento) ? orcamento.formasPagamento : [],
    parcelasEscolhidas: orcamento.parcelasEscolhidas ?? null,
    ajusteCondicaoPercentual: Number(orcamento.ajusteCondicaoPercentual) || 0,
    prazosBoleto: orcamento.prazosBoleto ?? [],
    parcelasCredito: orcamento.parcelasCredito ?? null,
    parcelasPagamento: null,
    total: Number(orcamento.total) || 0,
    totalSt: itens.reduce((soma, item) => soma + item.valorSt, 0),
    // Entrega: endereço com o ponto marcado no mapa, para o motorista usar de referência.
    prazoEntrega: orcamento.prazoEntrega ?? null,
    // Entrega agendada (só no tipo "Entregar"): data e período (manhã/tarde).
    dataEntrega: agendar ? orcamento.dataEntrega ?? null : null,
    periodoEntrega: agendar ? orcamento.periodoEntrega ?? null : null,
    // "A retirar": até quando o cliente pode retirar (dias de Parâmetros de vendas, no dia da venda).
    retirarAte: prazoRetirada(orcamento.prazoEntrega, hojeIso(), normalizarParametrosVendas(banco.parametrosVendas).diasRetirada),
    endereco: orcamento.endereco ?? null,
    calculoFrete: orcamento.calculoFrete ?? null,
    valorFrete: Number(orcamento.valorFrete) || 0,
    observacoes: orcamento.observacoes ?? '',
    // Vai para as informações complementares da nota do pedido.
    informacaoComplementarNf: String(orcamento.complementares ?? '').trim(),
    quantidadeItens: itens.length,
    itens,
    createdAt: new Date().toISOString(),
  }
  pedidos.push(pedido)
  // Com mais de um galpão, cada item sai do galpão onde está: itens de galpões diferentes viram partes.
  const variosGalpoes = definirGalpaoDosItens(banco, pedido, (item) => produtoDoItem(banco, item)).length > 1
  if (variosTipos || variosGalpoes) {
    dividirPedido(banco, pedido, { hoje: hojeIso(), diasRetirada: normalizarParametrosVendas(banco.parametrosVendas).diasRetirada, nomeDoGalpao: (id) => nomeDoGalpao(banco, id) })
  }
  return { id: pedido.id, numero: pedido.numero }
}

/**
 * Pagamento confirmado: gera a nota de quem sai no ato e põe a venda na logística. No pedido
 * dividido (mais de um tipo de entrega) faz isso em cada parte: cada uma segue o seu caminho.
 * `avisarNotaDepois`: diz na tela quando a nota só sai na saída do estoque.
 */
function notaELogisticaAposPagamento(banco: Banco, pedido: Registro, usuario: Registro, avisarNotaDepois: boolean) {
  guardarPontoDeEntregaNoCliente(banco, pedido)
  const dividido = ehPedidoDividido(pedido)
  if (dividido) {
    pedido.status = 'aguardando_separacao'
    espelharNasPartes(banco, pedido, { pagamento: pedido.pagamento, status: 'aguardando_separacao' })
  }
  const alvos = dividido ? partesDoPedido(banco, pedido) : [pedido]
  const separacoes: number[] = []
  const avisos: string[] = []
  let nota: unknown = null
  for (const alvo of alvos) {
    const prefixo = dividido ? `${alvo.parteRotulo}: ` : ''
    if (momentoDaNota(alvo.prazoEntrega as string | null) === 'pagamento') {
      if (!alvo.notaFiscal) {
        const r = gerarNotaDoPedido(banco, alvo, String(usuario.nome ?? ''))
        if ('nota' in r) nota = nota ?? r.nota
        else avisos.push(prefixo + r.aviso)
      }
    } else if (avisarNotaDepois) {
      const quando = alvo.prazoEntrega === 'entregar' ? 'entrega' : alvo.prazoEntrega === 'a_retirar' ? 'retirada' : 'encomenda'
      avisos.push(dividido ? `${prefixo}a nota fiscal sai na saída do estoque (${quando}).` : `A nota fiscal deste pedido sai na saída do estoque (${quando}).`)
    }
    const log = iniciarLogistica(banco, alvo, usuario)
    separacoes.push(...log.separacoes)
    if (log.aviso) avisos.push(prefixo + log.aviso)
  }
  return { separacoes, nota, avisoNota: avisos.join(' ') || null }
}

// ─── Autenticação ────────────────────────────────────────────────────────────

function tokenDaRequisicao(req: NextRequest): string | null {
  const cabecalho = req.headers.get('authorization') ?? ''
  return cabecalho.startsWith('Bearer ') ? cabecalho.slice(7).trim() : null
}

/** A pessoa logada (o funcionário é o usuário). Desligamento ou bloqueio encerram a sessão. */
/** Sessão vale 12 horas a partir do login (um turno de trabalho); depois, entrar de novo. */
const DURACAO_SESSAO_MS = 12 * 60 * 60 * 1000

function sessaoValida(s: string | Sessao | undefined): s is Sessao {
  return typeof s === 'object' && !!s && Date.now() - new Date(s.criadaEm).getTime() < DURACAO_SESSAO_MS
}

function usuarioDaSessao(banco: Banco, req: NextRequest): Registro | null {
  const token = tokenDaRequisicao(req)
  if (!token) return null
  const sessao = banco.sessoes?.[token]
  if (!sessaoValida(sessao)) return null
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === sessao.pessoaId)
  return pessoa && !motivoBloqueio(pessoa, hojeIso()) ? pessoa : null
}

/** Login pelo CPF (ou pelo login antigo, enquanto a pessoa não tem CPF cadastrado). */
async function login(corpo: Record<string, unknown>, endereco: string) {
  const identificador = String(corpo.cpf ?? corpo.email ?? corpo.login ?? corpo.usuario ?? '').trim()
  const senha = String(corpo.senha ?? corpo.password ?? '')
  // Muitas senhas erradas: espera, mesmo que a próxima esteja certa.
  const espera = minutosDeEspera(identificador, endereco)
  if (espera) return erro(`Muitas tentativas com senha errada. Aguarde ${espera} ${espera === 1 ? 'minuto' : 'minutos'} e tente de novo.`, 429)
  return alterarBanco((banco) => {
    const pessoa = encontrarParaLogin(banco, identificador)
    if (!pessoa || !senhaConfere(pessoa, senha)) {
      registrarFalhaDeLogin(identificador, endereco)
      return erro('CPF ou senha incorretos', 401)
    }
    registrarLoginCerto(identificador, endereco)
    // Publicado na internet: a senha de exemplo é conhecida de quem tem o código.
    if (bloqueiaSenhaDeExemplo() && ehSenhaDeExemplo(senha)) return erro(MENSAGEM_SENHA_DE_EXEMPLO, 403)
    const bloqueio = motivoBloqueio(pessoa, hojeIso())
    if (bloqueio) return erro(bloqueio, 401)
    // Jornada que exige o ponto do dia para entrar (Pessoas › Jornadas). "Só avisar" entra e vê o aviso.
    if (pontoParaEntrarDaPessoa(banco, pessoa) === 'bloquear') return erro(MENSAGEM_BLOQUEIO_SEM_PONTO, 403)
    // Senha no formato antigo (SHA-256 sem sal) é trocada pelo novo agora que sabemos a senha.
    const acesso = pessoa.acesso as { senhaHash?: string } | undefined
    if (acesso && hashAntigo(acesso.senhaHash)) acesso.senhaHash = hashSenha(senha)
    // Limpa sessões vencidas e abre a nova.
    const ativas = Object.fromEntries(Object.entries(banco.sessoes ?? {}).filter(([, s]) => sessaoValida(s)))
    const token = novoId()
    banco.sessoes = { ...ativas, [token]: { pessoaId: pessoa.id, criadaEm: new Date().toISOString() } }
    return json({ token })
  })
}

// ─── Pendências (calculadas a partir das contas) ─────────────────────────────

// ─── Cadastro compartilhado de pessoas (CPF/CNPJ) ───────────────────────────

/**
 * Entidades que compartilham a mesma pessoa. Ao digitar um CPF/CNPJ que já
 * existe em outra entidade, a tela importa os dados em vez de duplicar.
 */
const ENTIDADES_PESSOA = [
  { rota: 'clientes', colecao: 'clientes', papel: 'cliente', flag: 'temPapelCliente' },
  { rota: 'fornecedores', colecao: 'fornecedores', papel: 'fornecedor', flag: 'temPapelFornecedor' },
  { rota: 'transportadoras', colecao: 'transportadoras', papel: 'transportadora', flag: 'temPapelTransportadora' },
  { rota: 'funcionarios', colecao: 'funcionarios', papel: 'funcionário', flag: 'temPapelFuncionario' },
] as const

function somenteDocumento(valor: unknown): string {
  return String(valor ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '')
}

function documentoDoRegistro(r: Registro): string {
  return somenteDocumento(r.cpf) || somenteDocumento(r.cnpj)
}

/**
 * GET /<entidade>/por-documento/:doc — mesma resposta que o backend original. A ficha só vai para
 * quem abre a tela daquele cadastro; quem não abre recebe o nome e em quais cadastros a pessoa está.
 */
function consultarPorDocumento(banco: Banco, rotaAtual: string, documento: string, perfil: PerfilAutorizacao) {
  const podeVer = (rota: string) =>
    rota === 'funcionarios' ? veFichaDeFuncionario(perfil) : perfil.ehAdmin || perfil.paginas.includes(rota)
  const doc = somenteDocumento(documento)
  const resposta: Record<string, unknown> = { encontrado: false, pessoa: null, papeis: [] }
  if (!doc) return resposta
  const papeis: string[] = []
  let pessoa: Registro | undefined
  let pessoaDaPropriaEntidade: Registro | undefined
  let fichaVisivel: Registro | undefined
  let veTudo = true
  for (const entidade of ENTIDADES_PESSOA) {
    const achado = colecao(banco, entidade.colecao).find((r) => documentoDoRegistro(r) === doc)
    resposta[entidade.flag] = Boolean(achado)
    if (!achado) continue
    papeis.push(entidade.papel)
    pessoa ??= achado
    if (podeVer(entidade.rota)) fichaVisivel ??= achado
    else veTudo = false
    if (entidade.rota === rotaAtual) pessoaDaPropriaEntidade = achado
  }
  if (!pessoa) return resposta
  const ficha = pessoaDaPropriaEntidade && podeVer(rotaAtual) ? pessoaDaPropriaEntidade : fichaVisivel
  const resumo = pessoaDaPropriaEntidade ?? pessoa
  return {
    ...resposta,
    encontrado: true,
    papeis,
    // Também é cliente aprovado e o cargo não edita cliente aprovado: a tela trava os dados da pessoa.
    dadosTravados: COM_DADOS_DO_CLIENTE.has(rotaAtual) && !editaClienteAprovado(perfil) && ehClienteAprovado(banco, doc),
    // Já cadastrado nesta entidade → devolve o próprio registro (aviso de duplicidade).
    // As contas bancárias vêm do cadastro único da pessoa: só para quem vê todos os cadastros dela.
    pessoa: ficha
      ? limpar(veTudo ? comContas(banco, ficha) : ficha)
      : { id: resumo.id, nome: resumo.nome ?? resumo.razaoSocial ?? resumo.nomeFantasia ?? '' },
  }
}

/** Cadastros que repassam ao cliente nome, IE, contato e endereço (lib/servidor/trava-cliente-aprovado). */
const COM_DADOS_DO_CLIENTE = new Set(['fornecedores', 'transportadoras'])

const MENSAGEM_CPF_DE_FUNCIONARIO = 'CPF já cadastrado como funcionário, com o vínculo em vigor.'

/**
 * Impede dois funcionários com o mesmo CPF e o vínculo em vigor. Cadastro de vínculo
 * encerrado (ex-funcionário) não conta: a recontratação cria um cadastro novo.
 */
function cpfDeFuncionarioDuplicado(banco: Banco, cpf: unknown, ignorarId?: string, dataDesligamento?: unknown): boolean {
  const doc = somenteDocumento(cpf)
  const hoje = hojeIso()
  if (vinculoEncerrado({ dataDesligamento }, hoje)) return false
  return Boolean(
    doc && colecao(banco, 'funcionarios').some((f) => f.id !== ignorarId && documentoDoRegistro(f) === doc && !vinculoEncerrado(f, hoje))
  )
}

// ─── Prazo de retirada (pedido "A retirar") ──────────────────────────────────

const RECURSOS_QUE_DEVOLVEM_POR_PRAZO = new Set([
  'pedidos-venda',
  'pendencias',
  'logistica',
  'receber-pagamento',
  'devolucoes-venda',
  'contas-a-pagar',
  'contas-a-receber',
  'orcamentos',
  'credito-cliente',
])

/** Perfil da pessoa no formato que lib/autorizacao confere. */
function perfilParaAutorizar(perfil: ReturnType<typeof montarPerfilPessoa>): PerfilAutorizacao {
  return {
    ehAdmin: perfil.ehAdmin,
    paginas: perfil.paginasPermitidas.map((p) => p.chave),
    permissoes: perfil.permissoesEfetivas,
    bloqueios: perfil.bloqueiosEfetivos,
  }
}

const PRAZO_FOTO_DO_PRODUTO_NOVO_MS = 60 * 60 * 1000

/**
 * Quem cadastra produto mas não edita: põe a foto no produto que acabou de criar (até uma hora depois,
 * enquanto ele está sem foto). Trocar ou tirar a foto e mexer em outro produto continuam sendo editar.
 */
function fotoDoProdutoQueCriou(banco: Banco, usuario: Registro, perfil: PerfilAutorizacao, metodo: string, segmentos: string[]): boolean {
  const [recurso, id, oQue, copiar] = segmentos
  if (recurso !== 'produtos' || metodo !== 'POST' || oQue !== 'foto' || (copiar && copiar !== 'copiar-de')) return false
  if (autorizarRota(perfil, 'POST', ['produtos'])) return false
  const produto = colecao(banco, 'produtos').find((p) => p.id === id)
  const idade = Date.now() - Date.parse(String(produto?.createdAt ?? ''))
  return !!produto && produto.criadoPorId === String(usuario.id) && !produto.urlFotoPrincipal && idade >= 0 && idade <= PRAZO_FOTO_DO_PRODUTO_NOVO_MS
}

/** Quem pode gerar e cancelar Pix: o caixa (ou Administrador) e o vendedor com a liberação de receber no orçamento. */
function quemMexeNoPix(banco: Banco, usuario: Registro): { noCaixa: boolean; vendedorLiberado: boolean } {
  const perfil = montarPerfilPessoa(banco, usuario)
  const telas = perfil.paginasPermitidas.map((p) => p.chave)
  return {
    noCaixa: operaCaixa(perfilParaAutorizar(perfil)),
    vendedorLiberado: perfil.ehAdmin || (telas.includes('orcamentos') && !perfil.bloqueiosEfetivos.includes(LIBERACAO_RECEBER_VENDEDOR)),
  }
}

const SEM_ESTOQUE_PARA_COBRAR = 'Sem estoque disponível para cobrar agora (outro pedido ou pagamento em andamento reservou a mercadoria):'

/** Orçamento em aberto que passou da validade: a frase da recusa, ou ''. */
function orcamentoVencido(o: Registro, antesDe = 'receber'): string {
  const validade = typeof o.validade === 'string' ? o.validade.slice(0, 10) : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(validade) || validade >= hojeLocalFinanceiro()) return ''
  return `O orçamento nº ${o.numero} venceu em ${validade.split('-').reverse().join('/')}. Reabra-o com nova validade em Vendas › Orçamentos (os preços são conferidos de novo) antes de ${antesDe}.`
}

/** Pedidos "A retirar" vencidos ainda na loja (não saíram, não devolvidos, não liberados). */
function pedidosComRetiradaVencida(banco: Banco): Registro[] {
  const hoje = hojeIso()
  return pedidosDaLogistica(banco).filter((p) => retiradaVencida(p, hoje) && !impedimentoDaDevolucao(p))
}

/** Com a ação "Devolver automaticamente e gerar crédito", devolve os vencidos (grava só se houver). */
async function devolverRetiradasVencidas() {
  const banco = await lerBanco()
  if (normalizarParametrosVendas(banco.parametrosVendas).acaoRetiradaVencida !== 'devolver_credito') return
  if (!pedidosComRetiradaVencida(banco).length) return
  await alterarBanco((b) => {
    if (normalizarParametrosVendas(b.parametrosVendas).acaoRetiradaVencida !== 'devolver_credito') return
    for (const pedido of pedidosComRetiradaVencida(b)) devolverPorPrazoDeRetirada(b, pedido, hojeIso())
  })
}

/** Pedido fechado e não pago além do prazo de Parâmetros de vendas volta a orçamento (grava só se houver). */
async function voltarPedidosSemPagamento() {
  if (!pedidosComEsperaVencida(await lerBanco(), new Date()).length) return
  await alterarBanco((b) => {
    voltarPedidosComEsperaVencida(b, new Date())
  })
}

// ─── Rotas especiais ─────────────────────────────────────────────────────────

async function rotaEspecial(
  req: NextRequest,
  caminho: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<NextResponse | null> {
  const metodo = req.method
  const params = req.nextUrl.searchParams

  if (caminho === 'auth/me' && metodo === 'GET') {
    const banco = await lerBanco()
    // Aviso de ponto: "só avisar" na jornada; quem entrou antes de a regra virar "bloquear" também vê.
    const semPonto = pontoParaEntrarDaPessoa(banco, usuario) !== 'livre'
    return json({ ...montarPerfilPessoa(banco, usuario), avisoPonto: semPonto ? MENSAGEM_AVISO_SEM_PONTO : null, homologacao: modoHomologacao(banco) })
  }
  // Liberação de emergência: o Administrador libera hoje o acesso sem ponto (ex.: leitor parado).
  if (caminho === 'auth/liberacao-sem-ponto') {
    const banco = await lerBanco()
    if (metodo === 'GET') return json({ liberacao: liberacaoSemPontoDeHoje(banco) })
    if (!montarPerfilPessoa(banco, usuario).ehAdmin || ehChaveDoAgente(tokenDaRequisicao(req))) {
      return erro('Só o Administrador libera o acesso sem ponto. Faça pela tela Pessoas › Jornadas.', 403)
    }
    if (metodo === 'POST') {
      const falha = await alterarBanco((b) => liberarLoginSemPontoHoje(b, usuario, String(corpo.motivo ?? '')))
      if (falha) return erro(falha, 400)
      return json({ liberacao: liberacaoSemPontoDeHoje(await lerBanco()) }, 201)
    }
    if (metodo === 'DELETE') {
      await alterarBanco((b) => cancelarLiberacaoSemPonto(b))
      return json({ liberacao: null })
    }
    return erro('Método não aceito.', 405)
  }
  if (caminho === 'auth/me/tema') {
    await alterarBanco((banco) => {
      const f = colecao(banco, 'funcionarios').find((x) => x.id === usuario.id)
      if (f) f.tema = corpo.tema
    })
    return json({ ok: true, tema: corpo.tema })
  }
  if (caminho === 'auth/trocar-senha' && metodo === 'POST') {
    // Mesma trava do login: quem está com a sessão de outra pessoa não fica testando a senha atual.
    const identificador = `troca-de-senha:${usuario.id}`
    const endereco = enderecoDaRequisicao(req.headers)
    const espera = minutosDeEspera(identificador, endereco)
    if (espera) return erro(`Muitas tentativas com a senha atual errada. Aguarde ${espera} ${espera === 1 ? 'minuto' : 'minutos'} e tente de novo.`, 429)
    const resultado = await alterarBanco((banco) =>
      trocarPropriaSenha(banco, String(usuario.id), String(corpo.senhaAtual ?? ''), String(corpo.senhaNova ?? ''), tokenDaRequisicao(req))
    )
    if (!resultado.ok) {
      if (resultado.senhaAtualErrada) registrarFalhaDeLogin(identificador, endereco)
      return erro(resultado.mensagem, resultado.senhaAtualErrada ? 403 : 400)
    }
    registrarLoginCerto(identificador, endereco)
    return json({ ok: true })
  }
  if (caminho === 'auth/verificar-senha') {
    // Mesma trava do login: uma sessão aberta não serve para testar senhas sem limite.
    const identificador = `confirmacao-de-senha:${usuario.id}`
    const endereco = enderecoDaRequisicao(req.headers)
    const espera = minutosDeEspera(identificador, endereco)
    if (espera) return erro(`Muitas tentativas com a senha errada. Aguarde ${espera} ${espera === 1 ? 'minuto' : 'minutos'} e tente de novo.`, 429)
    if (!senhaConfere(usuario, String(corpo.senha ?? ''))) {
      registrarFalhaDeLogin(identificador, endereco)
      return erro('Senha incorreta', 401)
    }
    registrarLoginCerto(identificador, endereco)
    // Token de uso único para a próxima ação irreversível (cabeçalho X-Confirmacao-Senha).
    const confirmacao = emitirConfirmacao(String(usuario.id))
    return json({ ok: true, token: confirmacao.token, tokenConfirmacao: confirmacao.token, expiraEm: confirmacao.expiraEm, tokenReauth: novoId() })
  }

  // Usuários agora são os funcionários com acesso. Leitura mantida para telas que listam vendedores.
  if (segmentos[0] === 'users') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const lista = listarComoUsuarios(banco)
      if (segmentos[1]) {
        const u = lista.find((x) => x.id === segmentos[1])
        return u ? json({ usuario: u }) : erro('Usuário não encontrado', 404)
      }
      return json({ usuarios: lista, total: lista.length })
    }
    return erro('Usuários agora são cadastrados em Cadastros › Funcionários (seção Acesso ao sistema).', 410)
  }
  if (caminho === 'auth/logout') {
    const token = tokenDaRequisicao(req)
    await alterarBanco((banco) => {
      if (token && banco.sessoes) delete banco.sessoes[token]
    })
    return json({ ok: true })
  }

  if (caminho === 'pendencias' || caminho === 'pendencias/resumo') {
    const banco = await lerBanco()
    // Cada pessoa vê as pendências das telas a que tem acesso (o administrador vê todas).
    const perfil = montarPerfilPessoa(banco, usuario)
    const acesso = { ehAdmin: perfil.ehAdmin, paginas: perfil.paginasPermitidas.map((p) => p.chave) }
    const daPessoa = pendenciasDaPessoa(calcularPendencias(banco), acesso)
    if (caminho === 'pendencias/resumo') return json(resumirPendencias(daPessoa))
    const setor = params.get('setor')
    const todas = setor ? daPessoa.filter((p) => p.setor === setor) : daPessoa
    const pagina = Math.max(1, Number(params.get('pagina') ?? 1))
    const limite = Math.max(1, Number(params.get('limite') ?? 50))
    return json({
      itens: todas.slice((pagina - 1) * limite, pagina * limite),
      total: todas.length,
      pagina,
      limite,
      porSetor: resumirPendencias(daPessoa).porSetor,
    })
  }

  if (caminho === 'paginas/vinculaveis') {
    return json({ paginas: paginasPermitidas.map((p) => ({ ...p, pageKey: p.chave })) })
  }
  if (caminho === 'roles/catalogo-telas') {
    return json({ telas: paginasPermitidas, paginas: paginasPermitidas })
  }

  if (caminho === 'clientes/pendentes' || caminho === 'clientes/aguardando-assinatura') {
    const banco = await lerBanco()
    const status = caminho === 'clientes/pendentes' ? 'pendente_aprovacao' : 'aguardando_assinatura'
    return json({
      clientes: limpar(colecao(banco, 'clientes').filter((c) => c.statusAprovacao === status)),
    })
  }

  if (caminho === 'produtos/proximo-sku') {
    const banco = await lerBanco()
    return json({ sku: proximoSku(banco) })
  }

  // Busca de produto do orçamento: trechos do nome, SKU, marca ou código de barras, com estoque e preço.
  if (caminho === 'produtos/busca-venda' && metodo === 'GET') {
    const banco = await lerBanco()
    return json(
      buscarProdutosParaVenda(
        banco,
        { q: params.get('q') ?? '', marca: params.get('marca') ?? '', comEstoque: params.get('comEstoque') === 'true', limite: Number(params.get('limite')) || undefined },
        hojeIso()
      )
    )
  }

  // Foto do produto: guardada no próprio produto como data URL (já vem comprimida pela tela).
  if (segmentos[0] === 'produtos' && segmentos[1] && segmentos[2] === 'foto') {
    const id = segmentos[1]
    const ehImagem = (v: unknown, max: number) => typeof v === 'string' && v.startsWith('data:image/') && v.length <= max
    let falha: string | null = null
    await alterarBanco((banco) => {
      const produtos = colecao(banco, 'produtos')
      const produto = produtos.find((p) => p.id === id)
      if (!produto) return void (falha = 'Produto não encontrado.')
      if (metodo === 'DELETE') {
        produto.urlFotoPrincipal = null
        produto.urlFotoMiniatura = null
      } else if (metodo === 'POST' && segmentos[3] === 'copiar-de' && segmentos[4]) {
        const origem = produtos.find((p) => p.id === segmentos[4])
        if (!origem?.urlFotoPrincipal) return void (falha = 'O produto de origem não tem foto.')
        produto.urlFotoPrincipal = origem.urlFotoPrincipal
        produto.urlFotoMiniatura = origem.urlFotoMiniatura ?? null
      } else if (metodo === 'POST' && !segmentos[3]) {
        if (!ehImagem(corpo.principal, 3_000_000) || !ehImagem(corpo.miniatura, 500_000)) {
          return void (falha = 'Foto inválida ou grande demais.')
        }
        produto.urlFotoPrincipal = corpo.principal
        produto.urlFotoMiniatura = corpo.miniatura
      } else {
        return void (falha = 'Rota de foto desconhecida.')
      }
      produto.updatedAt = new Date().toISOString()
    })
    return falha ? erro(falha, falha === 'Produto não encontrado.' ? 404 : 400) : json({ ok: true })
  }

  if (caminho === 'orcamentos/proximo-numero') {
    const banco = await lerBanco()
    return json({
      numero: String(proximoNumero(banco, 'orcamentos', colecao(banco, 'orcamentos'), false)),
      validadeOrcamentoDias: normalizarParametrizacao(banco.parametrizacaoCustos).validadeOrcamentoDias,
    })
  }
  if (caminho === 'orcamentos/opcoes-pagamento') {
    return json({
      boletos: [{ id: 'boleto-padrao', nome: 'Boleto bancário (teste)' }],
      parcelasCredito: [1, 2, 3, 4, 5, 6, 10, 12],
    })
  }

  if (
    metodo === 'GET' &&
    segmentos.length === 3 &&
    segmentos[1] === 'por-documento' &&
    ENTIDADES_PESSOA.some((e) => e.rota === segmentos[0])
  ) {
    const banco = await lerBanco()
    return json(consultarPorDocumento(banco, segmentos[0], segmentos[2], perfilParaAutorizar(montarPerfilPessoa(banco, usuario))))
  }

  // Cadastro de pessoas: CPF/CNPJ com dígito verificador válido (a tela confere, o servidor garante).
  if (
    (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') &&
    segmentos.length <= 2 &&
    ENTIDADES_PESSOA.some((e) => e.rota === segmentos[0])
  ) {
    const cpf = typeof corpo.cpf === 'string' ? corpo.cpf.trim() : ''
    const cnpj = typeof corpo.cnpj === 'string' ? corpo.cnpj.trim() : ''
    // Só confere documento novo ou alterado: cadastros antigos continuam editáveis.
    const bancoDasPessoas = await lerBanco()
    const colecaoDaEntidade = ENTIDADES_PESSOA.find((e) => e.rota === segmentos[0])!.colecao
    const existente = segmentos[1] ? colecao(bancoDasPessoas, colecaoDaEntidade).find((r) => r.id === segmentos[1]) : undefined
    const mudou = (novo: string, antigo: unknown) => somenteDocumento(novo) !== somenteDocumento(antigo)
    if (cpf && mudou(cpf, existente?.cpf) && !validarCpf(cpf)) return erro('CPF inválido: confira os dígitos.', 400)
    if (cnpj && mudou(cnpj, existente?.cnpj) && !validarCnpj(cnpj)) return erro('CNPJ inválido: confira os dígitos.', 400)
    // O mesmo CPF/CNPJ não entra duas vezes no mesmo papel (lib/servidor/pessoa-unica.ts). Só confere
    // cadastro novo ou documento alterado; a edição de um registro inexistente segue para o 404.
    const documentoNovo = somenteDocumento(cpf) || somenteDocumento(cnpj)
    if (documentoNovo && (!segmentos[1] || (existente && documentoNovo !== documentoDaPessoa(existente)))) {
      const repetido = repetidoNoMesmoPapel(bancoDasPessoas, colecaoDaEntidade, documentoNovo, existente ? String(existente.id) : undefined)
      if (repetido) return erro(mensagemDeRepetido(colecaoDaEntidade, documentoNovo, repetido), 409)
    }
  }

  // Devolução de vendas: solicitação (vendedor), conferência e baixa (logística). Ver lib/servidor/devolucoes.ts.
  if (segmentos[0] === 'devolucoes-venda') {
    try {
      const resposta =
        metodo === 'GET'
          ? tratarDevolucoes(await lerBanco(), metodo, segmentos, corpo, usuario)
          : await alterarBanco((banco) => tratarDevolucoes(banco, metodo, segmentos, corpo, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroDevolucao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Pedido de compra: dados de apoio da tela (resumo do fornecedor, histórico do produto, estoque,
  // pendências e créditos do fornecedor). Ver lib/servidor/pedido-compra-apoio.ts.
  const apoioPedidoCompra = ehRotaDeApoioPedidoCompra(metodo, segmentos)
  if (apoioPedidoCompra) {
    try {
      const resposta =
        apoioPedidoCompra === 'leitura'
          ? tratarApoioPedidoCompra(await lerBanco(), metodo, segmentos, corpo, params, usuario)
          : await alterarBanco((banco) => tratarApoioPedidoCompra(banco, metodo, segmentos, corpo, params, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroApoioPedidoCompra) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Pedido de compra com crédito do fornecedor: o crédito tem de ser dele e caber no saldo.
  if (segmentos[0] === 'pedidos-compra' && !segmentos[2] && ['POST', 'PUT', 'PATCH'].includes(metodo) && (metodo === 'POST' ? !segmentos[1] : !!segmentos[1])) {
    // Vale o pedido como vai ficar: mudar só o valor usado (ou o fornecedor) de um pedido que já tem crédito também é conferido.
    const mexeNoCredito = ['creditoFornecedorId', 'creditoAplicado', 'fornecedorPessoaId'].some((campo) => campo in corpo)
    if (mexeNoCredito) {
      const banco = await lerBanco()
      const atual = segmentos[1] ? colecao(banco, 'pedidosCompra').find((p) => p.id === segmentos[1]) : undefined
      const comoFica: Record<string, unknown> & { id: string } = { ...(atual ?? {}), ...corpo, id: String(atual?.id ?? '') }
      if (comoFica.creditoFornecedorId) {
        const recusa = recusaDoCreditoNoPedido(banco, comoFica)
        if (recusa) return erro(recusa, 409)
      }
    }
  }

  // Pedido de compra: a aprovação confere o limite de compras do mês e a alçada.
  if (segmentos[0] === 'pedidos-compra' && segmentos[1] && !['pendencias-fornecedor', 'creditos-fornecedor'].includes(segmentos[1])) {
    // Aprovar por POST, PUT ou PATCH passa sempre pela mesma conferência (o "aprovar" genérico do CRUD pulava o limite).
    const aprovar = ['POST', 'PUT', 'PATCH'].includes(metodo) && segmentos[2] === 'aprovar'
    const edicao = (metodo === 'PUT' || metodo === 'PATCH') && !segmentos[2]
    const mudaStatus = edicao && typeof corpo.status === 'string'
    // Mudar itens ou totais de um pedido já aprovado confere o limite de novo com o valor novo.
    const mudaValor = edicao && ['itens', 'valorFrete', 'creditoAplicado', 'totalLiquido', 'totalPedido'].some((campo) => campo in corpo)
    // "Parcial" e "recebido" só a Entrada de Notas grava, junto com a entrada no estoque.
    if (edicao && ['parcial', 'recebido'].includes(String(corpo.status ?? ''))) {
      return erro('A situação "parcial" ou "recebido" só muda pela Entrada de Notas, com a entrada da mercadoria no estoque. Nada foi gravado.', 409)
    }
    if (aprovar || mudaStatus || mudaValor) {
      const resultado = await alterarBanco((banco) => {
        const pedido = colecao(banco, 'pedidosCompra').find((p) => p.id === segmentos[1])
        if (!pedido) return { erro: 'Pedido de compra não encontrado.', status: 404 }
        // Pedido cancelado ou que já recebeu mercadoria não volta para "aprovado" (conferido antes de tudo).
        if (aprovar && ['cancelado', 'recebido', 'parcial'].includes(String(pedido.status))) {
          return { erro: `O pedido de compra nº ${pedido.numero} está ${rotuloStatusUi(String(pedido.status)).toLowerCase()} e não pode ser aprovado de novo.`, status: 409 }
        }
        // "Enviado" só pede a aprovação: o limite e a alçada são conferidos quando o pedido é aprovado.
        const comprometia = STATUS_COMPROMETIDO.has(String(pedido.status))
        const statusFinal = typeof corpo.status === 'string' ? corpo.status : String(pedido.status)
        const passaAComprometer = aprovar || STATUS_COMPROMETIDO.has(statusFinal)
        if (!passaAComprometer) return { seguir: true }
        // Já comprometido e o valor não muda: nada novo a conferir.
        if (comprometia && !aprovar && !mudaValor) return { seguir: true }
        // Gravar o pedido já como aprovado é aprovar: pede a mesma permissão do botão Aprovar.
        if (!comprometia && !aprovar) {
          const recusa = autorizarRota(perfilParaAutorizar(montarPerfilPessoa(banco, usuario)), 'POST', ['pedidos-compra', String(pedido.id), 'aprovar'])
          if (recusa) return { erro: recusa, status: 403 }
        }
        // Confere com o valor que vai ficar, calculado aqui pelos itens (no PUT, o corpo pode trazer itens novos).
        const comoFica = aprovar ? pedido : { ...pedido, ...corpo }
        const valorAntes = comprometia && !aprovar ? Number(pedido.totalLiquido) || Number(pedido.totalPedido) || 0 : 0
        completarPedidoCompra(banco, comoFica)
        // Pedido já aprovado que não aumenta de valor: diminuir nunca é barrado pelo limite.
        if (comprometia && !aprovar && (Number(comoFica.totalLiquido) || Number(comoFica.totalPedido) || 0) <= valorAntes + 0.005) {
          return { seguir: true }
        }
        // Limite do cargo de quem aprova (Limites e funções do cargo).
        const limiteCompra = limiteValorDaPessoa(banco, usuario, 'pedidoCompra')
        // O limite olha o valor da compra, antes do crédito do fornecedor: usar crédito não deixa aprovar um pedido maior.
        const valorDoPedido = (Number(comoFica.totalLiquido) || Number(comoFica.totalPedido) || 0) + Math.max(0, Number(comoFica.creditoAplicado) || 0)
        if (limiteCompra != null && passaDoLimiteValor(valorDoPedido, limiteCompra)) {
          return { erro: `Pedido de compra nº ${pedido.numero}: ${mensagemLimite('pedidoCompra', valorDoPedido, limiteCompra)}`, status: 403 }
        }
        const conferencia = conferirAprovacaoPedido(banco, comoFica, montarPerfilPessoa(banco, usuario).ehAdmin)
        if (conferencia.erro) return { erro: conferencia.erro, status: conferencia.status ?? 409 }
        if (!aprovar) {
          if (!comprometia) {
            corpo.aprovadoEm = new Date().toISOString()
            corpo.aprovadoPor = String(usuario.nome ?? '')
          }
          return { seguir: true }
        }
        pedido.status = 'aprovado'
        pedido.aprovadoEm = new Date().toISOString()
        pedido.aprovadoPor = String(usuario.nome ?? '')
        pedido.updatedAt = pedido.aprovadoEm
        return { pedido: limpar(pedido), avisoLimite: conferencia.aviso ?? null }
      })
      if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
      if ('pedido' in resultado) return json({ ...resultado.pedido, pedido: resultado.pedido, avisoLimite: resultado.avisoLimite, ok: true })
    }
  }

  // Produto só aceita NCM cadastrado e ativo (quando o NCM é novo ou mudou).
  if (segmentos[0] === 'produtos' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && 'ncm' in corpo) {
    const banco = await lerBanco()
    const existente = segmentos[1] ? colecao(banco, 'produtos').find((p) => p.id === segmentos[1]) : undefined
    const digitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')
    if (!existente || digitos(corpo.ncm) !== digitos(existente.ncm)) {
      const problema = conferirNcmDoProduto(banco, corpo.ncm)
      if (problema) return erro(problema, 400)
    }
  }

  // Cargos fixos (Administrador e Vendedor): não se excluem nem se renomeiam.
  if (segmentos[0] === 'cargos' && metodo !== 'GET') {
    const banco = await lerBanco()
    const existente = segmentos[1] ? colecao(banco, 'cargos').find((c) => c.id === segmentos[1]) : undefined
    const problema = protegerCargoFixo(metodo, corpo, existente)
    if (problema) return erro(problema, 400)
    return null
  }

  // Funcionário: um CPF só pode ter um cadastro de funcionário.
  if (segmentos[0] === 'funcionarios' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH')) {
    const ignorarId = segmentos.length >= 2 ? segmentos[1] : undefined
    const banco = await lerBanco()
    const existente = ignorarId ? colecao(banco, 'funcionarios').find((f) => f.id === ignorarId) : undefined
    // Confere quando muda o CPF ou a data de desligamento (reativar um ex-funcionário já recontratado).
    if (
      (corpo.cpf !== undefined || 'dataDesligamento' in corpo) &&
      cpfDeFuncionarioDuplicado(
        banco,
        corpo.cpf ?? existente?.cpf,
        ignorarId,
        'dataDesligamento' in corpo ? corpo.dataDesligamento : existente?.dataDesligamento
      )
    ) {
      return erro(MENSAGEM_CPF_DE_FUNCIONARIO, 409)
    }
    // Acesso ao sistema: mescla com o salvo (a senha nunca volta da tela) e valida CPF/senha.
    const problema = prepararAcessoDoCorpo(corpo, existente)
    if (problema) return erro(problema, 400)
    if (existente && segmentos[2] === undefined && usuario.id === existente.id && corpo.acesso) {
      const novo = corpo.acesso as { habilitado?: boolean }
      if (!novo.habilitado) return erro('Você não pode tirar o seu próprio acesso.', 400)
    }
    return null
  }

  // Peso do pedido: soma peso do produto × quantidade (para escolher o veículo).
  if (caminho === 'frete/peso' && metodo === 'POST') {
    const banco = await lerBanco()
    const produtos = colecao(banco, 'produtos')
    const itens = Array.isArray(corpo.itens) ? (corpo.itens as { produtoId?: string | null; quantidade?: number; descricao?: string }[]) : []
    let pesoTotalKg = 0
    const itensSemPeso: string[] = []
    for (const item of itens) {
      const quantidade = Number(item.quantidade) || 0
      if (!item.produtoId || quantidade <= 0) continue
      const produto = produtos.find((p) => p.id === item.produtoId)
      const peso = Number(produto?.pesoKg)
      if (Number.isFinite(peso) && peso > 0) pesoTotalKg += peso * quantidade
      else itensSemPeso.push(String(item.descricao || produto?.descricao || produto?.nome || item.produtoId))
    }
    return json({ pesoTotalKg: Math.round(pesoTotalKg * 1000) / 1000, itensSemPeso })
  }

  // Mapa do frete: busca de endereço e rota (distância/tempo) a partir do ponto de saída.
  if ((caminho === 'frete/buscar-endereco' || caminho === 'frete/rota' || caminho === 'frete/localizar-endereco') && metodo === 'POST') {
    try {
      if (caminho === 'frete/buscar-endereco') {
        return json({ resultados: await buscarEndereco(String(corpo.texto ?? '')) })
      }
      if (caminho === 'frete/localizar-endereco') {
        // Cliente do cadastro que já recebeu neste endereço: vale o ponto guardado no pedido pago.
        const partes = (corpo.endereco ?? {}) as PartesEndereco
        const documento = String(corpo.clienteDocumento ?? '').replace(/\D/g, '')
        const salvo = documento ? pontoSalvoDoCliente(clientePorDocumento(await lerBanco(), documento), partes) : null
        if (salvo) {
          return json({
            resultado: { latitude: salvo.latitude, longitude: salvo.longitude, descricao: 'Ponto guardado no cadastro do cliente', precisao: 'salvo', referencia: salvo.referencia ?? '' },
          })
        }
        return json({ resultado: await localizarEndereco(partes) })
      }
      const banco = await lerBanco()
      const config = { ...CONFIG_FRETE_PADRAO, ...((banco.configFrete as Partial<ConfigFrete>) ?? {}) }
      if (!config.origem) return erro('Defina o ponto de saída dos veículos em Configurações › Logística › Veículos e frete.', 400)
      return json(await calcularRota(config.origem, corpo.destino as PontoMapa, config.velocidadeMediaKmH))
    } catch (falha) {
      if (falha instanceof ErroMapa) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Configurações › Logística › Veículos e frete: parâmetros de custo do frete (um único registro).
  if (caminho === 'configuracoes/frete') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return json({ config: { ...CONFIG_FRETE_PADRAO, ...((banco.configFrete as Partial<ConfigFrete>) ?? {}) } })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const nova = { ...CONFIG_FRETE_PADRAO, ...(corpo as Partial<ConfigFrete>) }
      const erros = validarConfigFrete(nova)
      if (Object.keys(erros).length) return erro(Object.values(erros)[0], 400)
      await alterarBanco((banco) => {
        banco.configFrete = nova
      })
      return json({ config: nova, ok: true })
    }
  }

  // Crédito do cliente (contas a pagar do tipo crédito): o orçamento mostra o botão "Usar crédito".
  if (caminho === 'credito-cliente' && metodo === 'GET') {
    const documento = String(params.get('documento') ?? '').replace(/\D/g, '')
    return json({ documento, saldo: saldoDeCredito(await lerBanco(), documento) })
  }

  // Configurações › Vendas › Parâmetros de vendas (um único registro). Ler: qualquer pessoa logada
  // (o orçamento usa o limite de dias da entrega); gravar: Configurações: editar.
  if (caminho === 'configuracoes/parametros-vendas') {
    // A validade do orçamento fica gravada em parametrizacaoCustos (é de lá que o orçamento lê).
    const parametrosDoBanco = (banco: Banco) =>
      normalizarParametrosVendas({
        ...(banco.parametrosVendas as Record<string, unknown> | undefined),
        validadeOrcamentoDias: normalizarParametrizacao(banco.parametrizacaoCustos).validadeOrcamentoDias,
      })
    if (metodo === 'GET') {
      return json({ parametros: parametrosDoBanco(await lerBanco()) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const salvo = parametrosDoBanco(await lerBanco())
      const proposta = { ...salvo, ...corpo }
      const problema = validarParametrosVendas(proposta)
      if (problema) return erro(problema, 400)
      const novo = normalizarParametrosVendas(proposta)
      await alterarBanco((banco) => {
        const { validadeOrcamentoDias, ...doBancoVendas } = novo
        banco.parametrosVendas = doBancoVendas
        banco.parametrizacaoCustos = { ...normalizarParametrizacao(banco.parametrizacaoCustos), validadeOrcamentoDias }
      })
      return json({ parametros: novo, ok: true })
    }
  }

  // Configurações › Integrações › TEF (um único registro). Ler: qualquer pessoa logada (o caixa
  // precisa saber se passa o cartão no pinpad); gravar: Configurações: editar.
  // Configurações › Homologação: ligar e encerrar é só do Administrador, com senha (lib/servidor/homologacao.ts).
  if (segmentos[0] === 'configuracoes' && segmentos[1] === 'homologacao') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    if (metodo === 'GET' && segmentos.length === 2) {
      const r = await situacaoDaHomologacao(ehAdmin)
      return json(r.corpo, r.status)
    }
    if (metodo === 'POST' && segmentos.length === 3 && (segmentos[2] === 'ligar' || segmentos[2] === 'encerrar')) {
      if (!ehAdmin) return erro('Só o Administrador liga ou encerra o modo homologação.', 403)
      const quem = String(usuario.nome ?? '')
      const r = segmentos[2] === 'ligar' ? await ligarHomologacao(quem) : await encerrarHomologacao(quem)
      return json(r.corpo, r.status)
    }
    return erro('Rota da homologação não encontrada.', 404)
  }

  if (caminho === 'configuracoes/tef') {
    if (metodo === 'GET') {
      return json({ tef: normalizarConfiguracaoTef((await lerBanco()).configuracaoTef) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const salvo = normalizarConfiguracaoTef((await lerBanco()).configuracaoTef)
      const nova = normalizarConfiguracaoTef({ ...salvo, ...corpo })
      const problema = validarConfiguracaoTef(nova)
      if (problema) return erro(problema, 400)
      await alterarBanco((banco) => {
        banco.configuracaoTef = nova
      })
      return json({ tef: nova, ok: true })
    }
  }

  // Configurações › Integrações › Link de cartão (um único registro). Ler: qualquer pessoa logada;
  // gravar: Configurações: editar.
  if (caminho === 'configuracoes/link-cartao') {
    if (metodo === 'GET') {
      return json({ linkCartao: normalizarConfiguracaoLinkCartao((await lerBanco()).configuracaoLinkCartao) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const bancoAtual = await lerBanco()
      const nova = normalizarConfiguracaoLinkCartao({ ...normalizarConfiguracaoLinkCartao(bancoAtual.configuracaoLinkCartao), ...corpo })
      const problema = validarConfiguracaoLinkCartao(nova)
      if (problema) return erro(problema, 400)
      if (nova.cartaoId) {
        const cartao = colecao(bancoAtual, 'cartoesPagamento').find((c) => c.id === nova.cartaoId)
        if (!cartao) return erro('O cartão escolhido não existe mais. Escolha outro.', 400)
        if (cartao.tipo !== 'credito') return erro('Escolha um cartão de crédito: o link só recebe no crédito.', 400)
      }
      await alterarBanco((banco) => {
        banco.configuracaoLinkCartao = nova
      })
      return json({ linkCartao: nova, ok: true })
    }
  }

  // Configurações › Vendas: parametrização de custos e tributos da venda (um único registro).
  if (caminho === 'configuracoes/parametrizacao-custos') {
    if (metodo === 'GET') {
      return json({ parametrizacao: normalizarParametrizacao((await lerBanco()).parametrizacaoCustos) })
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const atual = normalizarParametrizacao((await lerBanco()).parametrizacaoCustos)
      const salvo = metodo === 'PATCH' ? atual : {}
      // A validade do orçamento se altera em Parâmetros de vendas; aqui ela é mantida.
      // A conta que recebe o Pix e a Chave Pix se alteram em Configurações › Integrações › Bancos (serviço Pix); aqui são mantidas.
      const nova = normalizarParametrizacao({ ...salvo, ...corpo, validadeOrcamentoDias: atual.validadeOrcamentoDias, contaPixId: atual.contaPixId, chavePix: atual.chavePix })
      const erros = validarParametrizacao(nova)
      if (Object.keys(erros).length) return json({ mensagem: Object.values(erros)[0], erros }, 400)
      await alterarBanco((banco) => {
        // Relido na gravação: o Pix pode ter mudado enquanto esta tela estava aberta.
        const gravado = normalizarParametrizacao(banco.parametrizacaoCustos)
        nova.contaPixId = gravado.contaPixId
        nova.chavePix = gravado.chavePix
        banco.parametrizacaoCustos = nova
      })
      return json({ parametrizacao: nova, ok: true })
    }
  }

  // Conta bancária onde entra o Pix recebido no caixa e a chave Pix da empresa.
  // Quem grava é a tela Bancos (PUT /parametros-boleto/servicos, serviço Pix); o PUT daqui fica para quem já usa a rota.
  if (caminho === 'contas/conta-pix') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const { contaPixId, chavePix } = normalizarParametrizacao(banco.parametrizacaoCustos)
      const conta = contaPixId ? colecao(banco, 'contas').find((c) => c.id === contaPixId) : undefined
      return json({ contaPixId, chavePix, conta: conta ? { id: conta.id, nome: conta.nome, ativo: conta.ativo !== false } : null })
    }
    if (metodo === 'PUT') {
      const contaId = typeof corpo.contaId === 'string' && corpo.contaId.trim() ? corpo.contaId.trim() : null
      // A Chave Pix da empresa só muda quando vem no corpo.
      const mudaChave = 'chavePix' in corpo
      const chave = typeof corpo.chavePix === 'string' && corpo.chavePix.trim() ? corpo.chavePix.trim() : null
      if (mudaChave && chave && chave.length > 77) return json({ mensagem: 'A chave Pix tem no máximo 77 caracteres.' }, 400)
      return alterarBanco((banco) => {
        const conta = contaId ? colecao(banco, 'contas').find((c) => c.id === contaId) : undefined
        if (contaId && !conta) return json({ mensagem: 'A conta escolhida para o Pix não existe mais. Escolha outra.' }, 400)
        if (conta && conta.ativo === false) return json({ mensagem: `A conta ${conta.nome} está inativa. Escolha outra para o Pix.` }, 400)
        if (conta && conta.tipo === 'caixa') return json({ mensagem: `${conta.nome} é uma conta do tipo caixa. O Pix entra em conta bancária.` }, 400)
        const atual = normalizarParametrizacao(banco.parametrizacaoCustos)
        const chavePix = mudaChave ? chave : atual.chavePix
        banco.parametrizacaoCustos = { ...atual, contaPixId: contaId, chavePix }
        return json({ contaPixId: contaId, chavePix, conta: conta ? { id: conta.id, nome: conta.nome, ativo: true } : null, ok: true })
      })
    }
    return json({ mensagem: 'Use GET ou PUT nesta rota.' }, 405)
  }

  // Recorrências financeiras: cadastro com regras próprias e a agenda do mês (nota que chegou ou não).
  if (segmentos[0] === 'recorrencias-financeiras') {
    const recorrencias = await tratarRecorrencias(metodo, segmentos, params, corpo)
    if (recorrencias) return json(recorrencias.corpo, recorrencias.status ?? 200)
  }

  if (segmentos[0] === 'estoque' && segmentos[2] === 'saldos') {
    const banco = await lerBanco()
    const p = colecao(banco, 'produtos').find((x) => x.id === segmentos[1])
    if (!p) return erro('Produto não encontrado.', 404)
    return json({
      ...saldosDoProduto(banco, p.id),
      saldos: [],
      produto: { id: p.id, sku: p.sku ?? null, nomeVenda: p.nomeVenda ?? '', unidade: p.unidade ?? 'UN' },
    })
  }

  // Ajuste do estoque físico pelo botão "Ajuste de inventário" do extrato.
  if (segmentos[0] === 'estoque' && segmentos[2] === 'ajuste-inventario' && metodo === 'POST') {
    try {
      return json(await alterarBanco((banco) => ajustarEstoqueDoProduto(banco, segmentos[1], corpo, usuario)), 201)
    } catch (falha) {
      if (falha instanceof ErroEndereco) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Extrato do produto (entradas, saídas e saldo).
  if (caminho === 'estoque/kardex' && metodo === 'GET') {
    const banco = await lerBanco()
    const resposta = kardex(banco, params)
    return resposta ? json(resposta) : erro('Produto não encontrado.', 404)
  }

  // ─── Receber pagamento (caixa) ─────────────────────────────────────────────
  // Pagar gera o pedido de venda; entrega "no ato" emite a nota na hora (impressa no caixa).
  if (segmentos[0] === 'receber-pagamento') {
    // O caixa lê a configuração do TEF (sem precisar de acesso a Configurações).
    if (metodo === 'GET' && caminho === 'receber-pagamento/tef') {
      // Em modo homologação quem recebe usa sempre o simulador (a configuração gravada não muda).
      return json({ tef: configuracaoTefEfetiva(await lerBanco()) })
    }
    // Pix por QR Code (lib/servidor/pix-cobranca.ts): o valor vem do orçamento, nunca da tela.
    if (segmentos[1] === 'pix') {
      if (metodo === 'GET' && segmentos.length === 2) {
        const bancoDoPix = await lerBanco()
        const { ativo, motivo, bancoNome } = situacaoDoPixNoCaixa(bancoDoPix)
        return json({ ativo, motivo, bancoNome, simulado: modoHomologacao(bancoDoPix) })
      }
      // "Pix aguardando" do vendedor: os QR Codes que ele gerou e ainda não viraram venda.
      if (metodo === 'GET' && caminho === 'receber-pagamento/pix/aguardando') {
        const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
        const r = await pixAguardandoDoVendedor(ehAdmin ? null : String(usuario.id), String(usuario.id))
        return json(r.corpo, r.status)
      }
      if (metodo === 'GET' && segmentos.length === 3) {
        const r = await consultarPixDoCaixa(segmentos[2])
        return json(r.corpo, r.status)
      }
      // O Pix em aberto do orçamento: enquanto existir, o orçamento não se altera.
      if (metodo === 'GET' && segmentos.length === 4 && segmentos[2] === 'orcamento') {
        const r = await pixDoOrcamento(segmentos[3])
        return json(r.corpo, r.status)
      }
      if (metodo === 'POST' && segmentos.length === 4) {
        const [, , pixId, oQue] = segmentos
        const banco = await lerBanco()
        const cobranca = colecao(banco, 'pixCobrancas').find((c) => c.id === pixId)
        if (!cobranca) return erro('QR Code do Pix não encontrado.', 404)
        const ehAdmin = montarPerfilPessoa(banco, usuario).ehAdmin
        const perfilDoPix = quemMexeNoPix(banco, usuario)
        // Homologação: dá o Pix de teste como pago (quem recebe: caixa, Administrador ou o vendedor que gerou).
        if (oQue === 'confirmar-homologacao') {
          if (!perfilDoPix.noCaixa && !(perfilDoPix.vendedorLiberado && (cobranca.criadoPorId === usuario.id || !cobranca.criadoPorId))) {
            return erro('Só o caixa, o Administrador ou o vendedor que gerou este Pix pode confirmá-lo.', 403)
          }
          const r = await confirmarPixDeHomologacao(pixId, String(usuario.nome ?? ''))
          return json(r.corpo, r.status)
        }
        // Cancela no banco: o copia e cola deixa de valer e o orçamento volta a poder ser alterado.
        if (oQue === 'cancelar') {
          // Cancela quem recebe: o caixa, o Administrador ou o vendedor liberado (o vendedor, só o Pix que ele gerou).
          if (!perfilDoPix.noCaixa && !(perfilDoPix.vendedorLiberado && (cobranca.criadoPorId === usuario.id || !cobranca.criadoPorId))) {
            return erro('Só o caixa, o Administrador ou o vendedor que gerou este Pix pode cancelá-lo.', 403)
          }
          const r = await cancelarPixDoCaixa(pixId, String(usuario.nome ?? ''), 'Cancelado na tela.')
          return json(r.corpo, r.status)
        }
        // Conclui a venda de um Pix já pago, em nome de quem gerou (o servidor também faz isso sozinho).
        if (oQue === 'concluir') {
          if (!ehAdmin && cobranca.criadoPorId !== usuario.id) return erro('Só quem gerou este Pix ou o Administrador conclui o recebimento.', 403)
          const r = await concluirPixPago(pixId)
          transmitirPendentes()
          return json(r.corpo, r.status)
        }
        // Pix pago que não vai virar venda e foi devolvido ao cliente pelo banco: sai da lista e destrava o orçamento.
        if (oQue === 'baixar-sem-venda') {
          if (!ehAdmin) return erro('Só o Administrador dá baixa em Pix pago sem venda.', 403)
          const r = await baixarPixSemVenda(pixId, String(usuario.nome ?? ''))
          return json(r.corpo, r.status)
        }
        return erro('Rota do Pix não encontrada.', 404)
      }
      if (metodo === 'POST' && segmentos.length === 2) {
        const banco = await lerBanco()
        // Gera quem recebe: o caixa (ou Administrador) ou o vendedor com a liberação de receber no orçamento.
        const perfilDoPix = quemMexeNoPix(banco, usuario)
        const peloVendedorNoPix = corpo.origem === 'vendedor' || !perfilDoPix.noCaixa
        if (peloVendedorNoPix ? !perfilDoPix.vendedorLiberado : !perfilDoPix.noCaixa) {
          return erro('Seu cargo não tem liberação para receber Pix e cartão no orçamento. Encaminhe o cliente ao caixa.', 403)
        }
        const o = colecao(banco, 'orcamentos').find((x) => x.id === String(corpo.orcamentoId ?? ''))
        if (!o) return erro('Orçamento não encontrado.', 404)
        // Fora do caixa, o vendedor cobra só os próprios orçamentos.
        if (!perfilDoPix.noCaixa && ehVendedorRestrito(banco, usuario, 'orcamentos') && String(o.vendedorId || o.criadoPor || '') !== usuario.id) {
          return erro('Este orçamento é de outro vendedor.', 404)
        }
        const fechado = pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
        if ((o.status ?? 'em_aberto') !== 'em_aberto' && !fechado) return erro(`O orçamento nº ${o.numero} já foi recebido ou fechado.`, 409)
        // As mesmas recusas do recebimento, antes de o cliente pagar: Pix pago que o recebimento recusa deixa dinheiro sem venda.
        if (peloVendedorNoPix && (Number(o.creditoUsado) || 0) > 0) {
          return erro('Este orçamento usa crédito do cliente: o recebimento é só no caixa. Encaminhe o cliente ao caixa.', 409)
        }
        if (corpo.valor == null) {
          const doCaixa = regrasDoOrcamento(banco, o)
          const formasAceitas = Array.isArray(o.formasPagamento) ? (o.formasPagamento as string[]) : []
          const recusa = recusaFormaNoCaixa(doCaixa.regras, formasAceitas, doCaixa.negociado, doCaixa.custos, 'pix', null)
          if (recusa) return erro(recusa, 400)
          const maisCara = recusaFormaMaisCara(doCaixa.regras, doCaixa.negociado, doCaixa.custos, 'pix', null)
          if (maisCara) return erro(maisCara, 409)
        }
        if (!fechado) {
          const semValor = semValorParaReceber(o)
          if (semValor) return erro(semValor, 409)
          const vencido = orcamentoVencido(o)
          if (vencido) return erro(vencido, 409)
          // As regras da venda valem antes de o cliente pagar (depois de pago, a recusa deixaria o dinheiro sem venda).
          const recusaDaVenda = recusaDaVendaEmAberto(banco, o, usuario, false)
          if (recusaDaVenda) return erro(recusaDaVenda.erro, recusaDaVenda.status)
        }
        if (travaDoLinkNoOrcamento(banco, o)) return erro('Este orçamento já tem um link de cartão enviado ao cliente. Cancele o link antes de gerar o Pix.', 409)
        const totalDoPix = Number((fechado ?? o).total) || 0
        // Pagamento dividido (vendedor ou caixa): o Pix é só de uma parte (valor menor que o total).
        const valorDaParte = corpo.valor != null ? Math.round(Number(corpo.valor) * 100) / 100 : null
        if (valorDaParte != null && !(valorDaParte > 0 && valorDaParte < totalDoPix)) {
          return erro('O Pix de uma parte do pagamento tem de ser maior que zero e menor que o total do orçamento.', 400)
        }
        const valorDoPix = valorDaParte ?? totalDoPix
        // Um Pix por vez: outro em aberto, de valor diferente, deixaria dois códigos na mão do cliente.
        const outroPix = pixEmAbertoDoOrcamento(banco, String(o.id))
        if (outroPix && Math.round(Number(outroPix.valor) * 100) !== Math.round(valorDoPix * 100)) {
          return erro(`Este orçamento já tem um Pix de R$ ${(Number(outroPix.valor) || 0).toFixed(2).replace('.', ',')} ${outroPix.situacao === 'paga' ? 'pago pelo cliente' : 'em aberto'}. ${outroPix.situacao === 'paga' ? 'Use esse valor na parte em Pix.' : 'Cancele esse Pix antes de gerar outro.'}`, 409)
        }
        // O Pix na mão do cliente reserva o estoque: sem saldo, nem gera (pedido já fechado já tem a reserva dele).
        if (!fechado) {
          const faltas = faltaDeEstoqueDoOrcamento(banco, o)
          if (faltas.length) return erro(`${SEM_ESTOQUE_PARA_COBRAR} ${faltas.join('; ')}.`, 409)
        }
        const r = await gerarPixDoCaixa(
          { orcamentoId: String(o.id), numero: String(o.numero), total: valorDoPix, clienteNome: String(o.clienteNome ?? ''), parcial: valorDaParte != null },
          String(usuario.nome ?? ''),
          // Gerado na tela do orçamento: vale mais tempo e entra em "Pix aguardando" do vendedor.
          peloVendedorNoPix ? { usuarioId: String(usuario.id) } : undefined
        )
        // Dois gerando ao mesmo tempo para a última peça: confere de novo com o Pix já gravado; quem sobrar sem saldo cancela.
        const pixNovo = r.status === 201 ? (r.corpo as { pix?: { id?: string } }).pix?.id : undefined
        if (pixNovo && !fechado) {
          const faltas = faltaDeEstoqueDoOrcamento(await lerBanco(), o)
          if (faltas.length) {
            const cancelado = await cancelarPixDoCaixa(pixNovo, 'Sistema', 'Sem estoque: outro pagamento reservou a mercadoria no mesmo instante.').catch(() => null)
            const cancelou = !!cancelado && (cancelado.status ?? 200) < 400
            return erro(
              `${SEM_ESTOQUE_PARA_COBRAR} ${faltas.join('; ')}.${cancelou ? ' O Pix gerado foi cancelado: não o envie ao cliente.' : ' ATENÇÃO: o banco não confirmou o cancelamento do Pix gerado; cancele-o no aviso do alto do orçamento antes de qualquer coisa.'}`,
              409
            )
          }
        }
        return json(r.corpo, r.status)
      }
      return erro('Rota do Pix não encontrada.', 404)
    }
    // Link de cartão de crédito (lib/servidor/link-cartao.ts): o vendedor gera no orçamento e o cliente paga à distância.
    if (segmentos[1] === 'link-cartao') {
      const banco = await lerBanco()
      const perfilDoLink = montarPerfilPessoa(banco, usuario)
      const liberadoNoLink =
        perfilDoLink.ehAdmin ||
        (perfilDoLink.paginasPermitidas.some((p) => p.chave === 'orcamentos') && !perfilDoLink.bloqueiosEfetivos.includes(LIBERACAO_RECEBER_VENDEDOR))
      if (metodo === 'GET' && segmentos.length === 2) {
        const s = situacaoDoLinkCartao(banco)
        return json({ ativo: s.ativo, motivo: s.motivo, simulado: s.simulado, parcelasMaximas: s.config.parcelasMaximas, exigirCartaoCadastrado: s.config.exigirCartaoCadastrado })
      }
      if (metodo === 'GET' && caminho === 'receber-pagamento/link-cartao/aguardando') {
        const r = await linksAguardando(perfilDoLink.ehAdmin ? null : String(usuario.id), String(usuario.id))
        return json(r.corpo, r.status)
      }
      if (metodo === 'GET' && segmentos.length === 4 && segmentos[2] === 'orcamento') {
        const r = await linkDoOrcamento(segmentos[3])
        return json(r.corpo, r.status)
      }
      if (metodo === 'POST' && segmentos.length === 4) {
        const [, , linkId, oQue] = segmentos
        const link = colecao(banco, 'linksCartao').find((l) => l.id === linkId)
        if (!link) return erro('Link de cartão não encontrado.', 404)
        if (oQue === 'cancelar') {
          if (!liberadoNoLink) return erro('Seu cargo não tem liberação para receber Pix e cartão no orçamento.', 403)
          // Igual ao Pix: o vendedor cancela só o link que ele gerou.
          if (!quemMexeNoPix(banco, usuario).noCaixa && link.criadoPorId && link.criadoPorId !== usuario.id) {
            return erro('Só o caixa, o Administrador ou o vendedor que gerou este link pode cancelá-lo.', 403)
          }
          const r = await cancelarLinkCartao(linkId, String(usuario.nome ?? ''), 'Cancelado na tela.')
          return json(r.corpo, r.status)
        }
        if (oQue === 'concluir') {
          if (!perfilDoLink.ehAdmin && link.criadoPorId !== usuario.id) return erro('Só quem gerou este link ou o Administrador conclui o recebimento.', 403)
          const r = await concluirLinkPago(linkId)
          transmitirPendentes()
          return json(r.corpo, r.status)
        }
        if (oQue === 'estornar-sem-venda') {
          if (!perfilDoLink.ehAdmin) return erro('Só o Administrador estorna um link pago sem venda.', 403)
          const r = await estornarLinkSemVenda(linkId, String(usuario.nome ?? ''))
          return json(r.corpo, r.status)
        }
        return erro('Rota do link de cartão não encontrada.', 404)
      }
      if (metodo === 'POST' && segmentos.length === 2) {
        if (!liberadoNoLink) return erro('Seu cargo não tem liberação para receber Pix e cartão no orçamento.', 403)
        const o = colecao(banco, 'orcamentos').find((x) => x.id === String(corpo.orcamentoId ?? ''))
        if (!o) return erro('Orçamento não encontrado.', 404)
        // Fora do caixa, o vendedor cobra só os próprios orçamentos.
        if (!quemMexeNoPix(banco, usuario).noCaixa && ehVendedorRestrito(banco, usuario, 'orcamentos') && String(o.vendedorId || o.criadoPor || '') !== usuario.id) {
          return erro('Este orçamento é de outro vendedor.', 404)
        }
        const fechado = pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
        if ((o.status ?? 'em_aberto') !== 'em_aberto' && !fechado) return erro(`O orçamento nº ${o.numero} já foi recebido ou fechado.`, 409)
        if (!fechado && semValorParaReceber(o)) return erro(semValorParaReceber(o), 409)
        if (!fechado) {
          // Como no Pix: validade e regras da venda conferidas antes de o cliente pagar.
          const vencido = orcamentoVencido(o)
          if (vencido) return erro(vencido, 409)
          const recusaDaVenda = recusaDaVendaEmAberto(banco, o, usuario, false)
          if (recusaDaVenda) return erro(recusaDaVenda.erro, recusaDaVenda.status)
        }
        if ((Number(o.creditoUsado) || 0) > 0) return erro('Este orçamento usa crédito do cliente: o recebimento é só no caixa.', 409)
        if (travaDoPixNoOrcamento(banco, o)) return erro('Este orçamento já tem um Pix enviado ao cliente. Cancele o Pix antes de gerar o link de cartão.', 409)
        const configDoLink = situacaoDoLinkCartao(banco)
        if (!configDoLink.ativo) return erro(configDoLink.motivo, 409)
        // As mesmas regras do recebimento em cartão de crédito, conferidas antes de o cliente pagar.
        const parcelas = Math.round(Number(corpo.parcelas)) || 1
        const formasAceitas = Array.isArray(o.formasPagamento) ? (o.formasPagamento as string[]) : []
        const parcelasMax = Number(o.parcelasCredito) || 0
        const doCaixa = regrasDoOrcamento(banco, o)
        const recusa = recusaFormaNoCaixa(doCaixa.regras, formasAceitas, doCaixa.negociado, doCaixa.custos, 'cartao_credito', parcelas)
        if (recusa) return erro(recusa, 400)
        if (formasAceitas.length && parcelasMax && parcelas > parcelasMax) return erro(`A condição deste orçamento aceita o crédito em até ${parcelasMax}x.`, 400)
        const maisCara = recusaFormaMaisCara(doCaixa.regras, doCaixa.negociado, doCaixa.custos, 'cartao_credito', parcelas)
        if (maisCara) return erro(maisCara, 409)
        const total = Number((fechado ?? o).total) || 0
        try {
          const cartao = cartaoDoRecebimento(banco, 'cartao_credito', configDoLink.config.cartaoId, parcelas)
          const calculo = calcularRecebiveisCartao(cartao, total, parcelas, hojeLocalFinanceiro())
          if ('erro' in calculo) return erro(calculo.erro, 409)
        } catch (e) {
          return erro(e instanceof Error ? e.message : 'O cartão do link de pagamento não pôde ser usado.', 409)
        }
        // O link na mão do cliente reserva o estoque: sem saldo, nem gera.
        if (!fechado) {
          const faltas = faltaDeEstoqueDoOrcamento(banco, o)
          if (faltas.length) return erro(`${SEM_ESTOQUE_PARA_COBRAR} ${faltas.join('; ')}.`, 409)
        }
        const r = await gerarLinkCartao(
          // O orçamento guarda o CPF/CNPJ do cliente, não o id: o cadastro é achado por um ou por outro.
          { orcamentoId: String(o.id), numero: String(o.numero), total, clienteId: String(clienteDoCadastro(banco, o)?.id ?? ''), clienteNome: String(o.clienteNome ?? ''), parcelas },
          { id: String(usuario.id), nome: String(usuario.nome ?? '') }
        )
        // Dois gerando ao mesmo tempo para a última peça: confere de novo com o link já gravado; quem sobrar sem saldo cancela.
        const linkNovo = r.status === 201 ? (r.corpo as { link?: { id?: string } }).link?.id : undefined
        if (linkNovo && !fechado) {
          const faltas = faltaDeEstoqueDoOrcamento(await lerBanco(), o)
          if (faltas.length) {
            const cancelado = await cancelarLinkCartao(linkNovo, 'Sistema', 'Sem estoque: outro pagamento reservou a mercadoria no mesmo instante.').catch(() => null)
            const cancelou = !!cancelado && (cancelado.status ?? 200) < 400
            return erro(
              `${SEM_ESTOQUE_PARA_COBRAR} ${faltas.join('; ')}.${cancelou ? ' O link gerado foi cancelado: não o envie ao cliente.' : ' ATENÇÃO: a empresa de pagamento não confirmou o cancelamento do link gerado; cancele-o no aviso do alto do orçamento antes de qualquer coisa.'}`,
              409
            )
          }
        }
        return json(r.corpo, r.status)
      }
      return erro('Rota do link de cartão não encontrada.', 404)
    }
    if (metodo === 'GET' && caminho === 'receber-pagamento/a-receber') {
      const banco = await lerBanco()
      const pedidos = colecao(banco, 'pedidosVenda')
      // Código do cliente pelo CNPJ/CPF: o orçamento guarda o documento, não o código.
      const soDigitosDoc = (v: unknown) => String(v ?? '').replace(/\D/g, '')
      const codigoPorDocumento = new Map<string, number>()
      for (const c of colecao(banco, 'clientes')) {
        const doc = soDigitosDoc(c.cnpj || c.cpf)
        if (doc && Number(c.codigo)) codigoPorDocumento.set(doc, Number(c.codigo))
      }
      // Em aberto: orçamentos ainda não fechados e pedidos que o vendedor fechou e o cliente não pagou.
      // O que voltou a orçamento pelo prazo de pagamento é do vendedor até ele fechar de novo.
      const orcamentos = colecao(banco, 'orcamentos')
        // Rascunho sem itens ou zerado não tem o que receber: fica só com o vendedor.
        .filter((o) => ((o.status ?? 'em_aberto') === 'em_aberto' && !voltouDoCaixaPorPrazo(o) && !semValorParaReceber(o)) || pedidoAguardandoPagamento(pedidos, o))
        .sort((a, b) => Number(b.numero) - Number(a.numero))
        .map((o) => ({
          id: o.id,
          numero: String(o.numero),
          data: o.data,
          clienteNome: o.clienteNome,
          clienteDocumento: String(o.cnpj || o.clienteCodigo || '') || null,
          clienteNumero: codigoPorDocumento.get(soDigitosDoc(o.cnpj || o.clienteCodigo)) ?? null,
          vendedorId: o.vendedorId ?? '',
          condicaoPagamento: o.condicaoPagamento ?? '',
          condicaoPagamentoNome: o.condicaoPagamentoNome ?? null,
          total: Number(o.total) || 0,
          prazoEntrega: o.prazoEntrega ?? 'no_ato',
          // O que já está com o cliente: Pix ou link enviado (ou pago) pelo vendedor, e orçamento vencido.
          pixSituacao: pixEmAbertoDoOrcamento(banco, String(o.id))?.situacao ?? null,
          linkSituacao: linkEmAbertoDoOrcamento(banco, String(o.id))?.situacao ?? null,
          vencido: !pedidoAguardandoPagamento(pedidos, o) && !!orcamentoVencido(o),
          chamadoAtendente: false,
          vendaChamadoId: null,
        }))
      return json({ orcamentos })
    }
    if (metodo === 'GET' && caminho === 'receber-pagamento') {
      const banco = await lerBanco()
      const vendas = colecao(banco, 'pedidosVenda')
        .filter((p) => p.pagamento)
        .sort((a, b) => Number(b.numero) - Number(a.numero))
        .map((p) => ({
          id: p.id,
          numero: Number(p.numero),
          clienteNome: p.clienteNome,
          status: p.status ?? 'pago',
          formaPagamento: (p.pagamento as { forma?: string }).forma ?? null,
          separacoes: [],
          notaFiscal: p.notaFiscal ?? null,
        }))
      return json({ vendas })
    }
    // O orçamento como o caixa e o vendedor recebem: valores, o que já foi recebido e as regras da forma.
    const orcamentoParaReceber = (banco: Banco, o: Registro) => {
      // Regras de custo da forma: o negociado e o crédito do cliente que pode entrar aqui.
      const doCaixa = regrasDoOrcamento(banco, o)
      const creditoLiberado = saldoDeCredito(banco, documentoDoOrcamento(o), doCaixa.aceitaCredito)
      return {
            ...limpar(o),
            numero: String(o.numero),
            total: Number(o.total) || 0,
            descontoTotal: Number(o.descontoTotal) || 0,
            valorFrete: Number(o.valorFrete) || 0,
            outrasDespesas: Number(o.outrasDespesas) || 0,
            // Recebido = virou pedido e não está mais aguardando pagamento. Perdido ou expirado não é "recebido".
            jaRecebido: o.status === 'convertido' && !pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o),
            foraDeVenda: !['em_aberto', 'convertido'].includes(String(o.status ?? 'em_aberto')),
            // Crédito do cliente (devoluções) que pode entrar como forma de pagamento.
            creditoDisponivel: creditoLiberado,
            // Crédito que veio de venda paga em forma mais cara que a negociada: não entra aqui.
            creditoBloqueado: Math.round((saldoDeCredito(banco, documentoDoOrcamento(o)) - creditoLiberado) * 100) / 100,
            creditoUsado: Number(o.creditoUsado) || 0,
            // Itens sem estoque disponível agora (a tela confere antes de cobrar o cartão).
            semEstoque: (o.status ?? 'em_aberto') === 'em_aberto' ? faltaDeEstoqueDoOrcamento(banco, o) : [],
            pagamentoNegociado: doCaixa.negociado,
            regrasPagamento: doCaixa.regras,
            custoCondicao: doCaixa.custos,
            // Como o cliente disse ao vendedor que vai pagar: só com o pedido fechado, esperando o pagamento.
            combinadoPagamento: pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o) ? combinadoValido(o.combinadoPagamento, Number(o.total) || 0) : null,
      }
    }
    // Antes de passar o cartão no pinpad: o link enviado ao cliente deixa de valer, senão ele poderia pagar duas vezes.
    if (metodo === 'POST' && segmentos[1] === 'orcamentos' && segmentos[3] === 'encerrar-link' && segmentos.length === 4) {
      const banco = await lerBanco()
      const o = colecao(banco, 'orcamentos').find((x) => x.id === segmentos[2])
      if (!o) return erro('Orçamento não encontrado.', 404)
      const quem = quemMexeNoPix(banco, usuario)
      if (!quem.noCaixa) {
        if (!quem.vendedorLiberado) return erro('Seu cargo não tem liberação para receber Pix e cartão no orçamento. Encaminhe o cliente ao caixa.', 403)
        if (ehVendedorRestrito(banco, usuario, 'orcamentos') && String(o.vendedorId || o.criadoPor || '') !== usuario.id) return erro('Este orçamento é de outro vendedor.', 404)
      }
      const havia = linksNaoCitadosEmAberto(banco, String(o.id), '', true).length > 0
      const recusa = await encerrarLinksNaoCitados(String(o.id), '')
      if (recusa) return erro(recusa, 409)
      return json({ ok: true, cancelado: havia })
    }
    if (segmentos[1] === 'orcamentos' && segmentos[2] && segmentos.length === 3) {
      const id = segmentos[2]
      if (metodo === 'GET') {
        const banco = await lerBanco()
        const o = colecao(banco, 'orcamentos').find((x) => x.id === id)
        if (!o) return erro('Orçamento não encontrado.', 404)
        // Fora do caixa, o vendedor vê só os próprios orçamentos (a mesma regra da lista).
        if (
          !operaCaixa(perfilParaAutorizar(montarPerfilPessoa(banco, usuario))) &&
          ehVendedorRestrito(banco, usuario, 'orcamentos') &&
          String(o.vendedorId || o.criadoPor || '') !== usuario.id
        ) {
          return erro('Este orçamento é de outro vendedor.', 404)
        }
        return json({ orcamento: orcamentoParaReceber(banco, o) })
      }
      if (metodo === 'POST') {
        const pixCitados = [corpo.pixCobrancaId, ...(Array.isArray(corpo.pagamentos) ? (corpo.pagamentos as Record<string, unknown>[]) : []).map((p) => p.pixCobrancaId)].filter(Boolean).map(String)
        const linkCitado = String(corpo.linkCartaoId ?? '')
        // `vencidosConferidos`: os Pix e links vencidos já foram consultados; só um que ainda vale segura a venda.
        const receberVenda = (vencidosConferidos: boolean) => alterarBanco((banco) => {
          const o = colecao(banco, 'orcamentos').find((x) => x.id === id)
          if (!o) return { erro: 'Orçamento não encontrado.', status: 404 }
          // Sem itens ou zerado: não há o que receber (nem pedido a gerar).
          const semValor = (o.status ?? 'em_aberto') === 'em_aberto' ? semValorParaReceber(o) : ''
          if (semValor) return { erro: semValor, status: 409 }
          // Pagamento dividido (2 a 3 formas): cada parte é conferida em conferirPartes, sobre o
          // total geral do orçamento (sem o acréscimo de parcelas do crédito).
          const corpoPartes = Array.isArray(corpo.pagamentos) ? (corpo.pagamentos as Record<string, unknown>[]) : []
          // Crédito do cliente sempre vai pelas partes (pode cobrir o total sozinho).
          const dividido = corpoPartes.length > 1 || corpoPartes.some((p) => p.forma === FORMA_CREDITO_CLIENTE)
          const forma = dividido ? 'dividido' : String(corpoPartes[0]?.forma ?? corpo.formaPagamento ?? o.condicaoPagamento ?? '')
          // O cliente já pagou um Pix deste orçamento: receber de outra forma cobraria duas vezes.
          const pixJaPago = pixEmAbertoDoOrcamento(banco, id)
          const pixCitado = String(corpo.pixCobrancaId ?? '') === pixJaPago?.id || corpoPartes.some((p) => String(p.pixCobrancaId ?? '') === pixJaPago?.id)
          if (pixJaPago?.situacao === 'paga' && !pixCitado) {
            const valorPago = `R$ ${(Number(pixJaPago.valor) || 0).toFixed(2).replace('.', ',')}`
            return {
              erro: pixJaPago.parcial
                ? `O cliente já pagou um Pix de ${valorPago} deste orçamento (parte de um pagamento dividido). Divida o pagamento com o Pix nesse mesmo valor, pelo QR Code já pago.`
                : `O cliente já pagou o Pix deste orçamento (${valorPago}). Receba em Pix, pelo QR Code já pago.`,
              status: 409,
            }
          }
          // O cliente já pagou um link de cartão deste orçamento: receber de outra forma cobraria duas vezes.
          const linkJaPago = linkEmAbertoDoOrcamento(banco, id)
          if (linkJaPago?.situacao === 'paga' && String(corpo.linkCartaoId ?? '') !== linkJaPago.id) {
            return { erro: 'O cliente já pagou o link de cartão deste orçamento. Conclua o recebimento pelo link (Vendas › Orçamentos, quadro Links de cartão).', status: 409 }
          }
          // Quem recebe: o caixa (tela Receber pagamento) ou o vendedor, na tela do orçamento. O vendedor
          // só recebe Pix pelo QR Code do banco e cartão pelo TEF (lib/financeiro/recebimento-vendedor).
          // Quem não tem a tela do caixa é tratado como vendedor, diga a tela o que disser.
          const perfilDeQuemRecebe = montarPerfilPessoa(banco, usuario)
          const telasDeQuemRecebe = perfilDeQuemRecebe.paginasPermitidas.map((p) => p.chave)
          // Com a tela do caixa mas sem "Receber pagamento" ligado, também recebe como vendedor.
          const noCaixa = operaCaixa(perfilParaAutorizar(perfilDeQuemRecebe))
          const peloVendedor = corpo.origem === 'vendedor' || !noCaixa
          if (!peloVendedor && voltouDoCaixaPorPrazo(o)) {
            // O motivo gravado diz se foi o prazo de pagamento ou alguém que cancelou o recebimento.
            const voltou = o.voltouDoRecebimento as { pedidoNumero?: string; motivo?: string }
            const motivo = String(voltou.motivo ?? '').trim() || `o pedido nº ${voltou.pedidoNumero ?? ''} voltou a orçamento sem pagamento.`
            return {
              erro: `O orçamento nº ${o.numero} voltou ao vendedor: ${motivo} O vendedor precisa fechar de novo para o caixa receber.`,
              status: 409,
            }
          }
          if (peloVendedor) {
            const liberado =
              perfilDeQuemRecebe.ehAdmin ||
              (telasDeQuemRecebe.includes('orcamentos') && !perfilDeQuemRecebe.bloqueiosEfetivos.includes(LIBERACAO_RECEBER_VENDEDOR))
            if (!liberado) {
              return { erro: 'Seu cargo não tem liberação para receber Pix e cartão no orçamento. Encaminhe o cliente ao caixa.', status: 403 }
            }
            // Fora do caixa, o vendedor recebe só os próprios orçamentos (a mesma regra de abrir e de listar).
            // A conclusão de um Pix ou link já pago roda em nome de quem o gerou: não passa por aqui.
            if (!noCaixa && !corposDeConclusao.has(corpo) && ehVendedorRestrito(banco, usuario, 'orcamentos') && String(o.vendedorId || o.criadoPor || '') !== usuario.id) {
              return { erro: 'Este orçamento é de outro vendedor.', status: 404 }
            }
            const recusaDoVendedor = recusaRecebimentoDoVendedor({
              forma,
              dividido,
              pixAtivo: situacaoDoPixNoCaixa(banco).ativo,
              tefAtivo: configuracaoTefEfetiva(banco).ativo,
              temPixDoQrCode: !!corpo.pixCobrancaId,
              temTef: !!corpo.tef,
              temLinkCartao: !!corpo.linkCartaoId,
              partes: corpoPartes.map((p) => ({ forma: String(p.forma ?? ''), temTef: !!p.tef, temPixDoQrCode: !!p.pixCobrancaId })),
            })
            if (recusaDoVendedor) return { erro: recusaDoVendedor, status: 409 }
            if ((Number(o.creditoUsado) || 0) > 0) {
              return { erro: 'Este orçamento usa crédito do cliente: o recebimento é só no caixa. Encaminhe o cliente ao caixa.', status: 409 }
            }
          }
          // Forma única: só as formas que o sistema sabe lançar (o dividido confere cada parte).
          if (!dividido && !FORMAS_VALIDAS.includes(forma)) {
            return { erro: 'Escolha a forma de pagamento: dinheiro, Pix, cartão de crédito, cartão de débito ou boleto.', status: 400 }
          }
          // Crédito do cliente só entra pelas partes do pagamento, onde o saldo é conferido e baixado.
          if (!dividido && forma === FORMA_CREDITO_CLIENTE) {
            return { erro: 'Crédito do cliente: informe o valor usado nas partes do pagamento, para o saldo ser conferido e baixado.', status: 400 }
          }
          // Condição cadastrada: a forma dela ou outra de custo igual ou menor e, no crédito da
          // condição, até o máximo de parcelas.
          const formasAceitas = Array.isArray(o.formasPagamento) ? (o.formasPagamento as string[]) : []
          const parcelasMax = Number(o.parcelasCredito) || 0
          const parcelasPedidas =
            forma === 'cartao_credito' ? Number(corpo.numeroParcelas ?? corpo.parcelas) || Number(o.parcelasEscolhidas) || 1 : null
          const doCaixa = regrasDoOrcamento(banco, o)
          const recusa = dividido ? '' : recusaFormaNoCaixa(doCaixa.regras, formasAceitas, doCaixa.negociado, doCaixa.custos, forma, parcelasPedidas)
          if (recusa) return { erro: recusa, status: 400 }
          if (parcelasPedidas && formasAceitas.length && parcelasMax && parcelasPedidas > parcelasMax) {
            return { erro: `A condição deste orçamento aceita o crédito em até ${parcelasMax}x.`, status: 400 }
          }
          // Pagamento de custo maior para a empresa que o negociado (custos da condição de
          // pagamento; trava em Parâmetros de vendas). Ex.: negociado 10x, cliente quer 12x.
          const maisCara = dividido ? '' : recusaFormaMaisCara(doCaixa.regras, doCaixa.negociado, doCaixa.custos, forma, parcelasPedidas)
          if (maisCara) return { erro: maisCara, status: 409 }
          // O valor vem do orçamento (ou do pedido já fechado) e nunca muda no caixa, em qualquer forma.
          const fechadoAntes = pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
          const totalPagamento = Number((fechadoAntes ?? o).total) || 0
          // A tela diz quanto mostrou a quem recebe: se o orçamento mudou depois (outra aba, outra pessoa), não recebe.
          // (A tela mostra o total do orçamento; com pedido já fechado, vale também o do pedido.)
          const centavos = (v: unknown) => Math.round((Number(v) || 0) * 100)
          if (corpo.totalEsperado != null && centavos(corpo.totalEsperado) !== centavos(totalPagamento) && centavos(corpo.totalEsperado) !== centavos(o.total)) {
            const emReais = (v: number) => `R$ ${v.toFixed(2).replace('.', ',')}`
            return {
              erro: `O orçamento nº ${o.numero} foi alterado depois que o recebimento foi aberto (era ${emReais(Number(corpo.totalEsperado) || 0)}, agora ${emReais(totalPagamento)}). Feche o recebimento e abra de novo para receber o valor certo.`,
              status: 409,
            }
          }
          let partesConferidas: ParteConferida[] | null = null
          let turnoDasPartes: Registro | undefined
          if (dividido) {
            const conferido = conferirPartes(banco, corpoPartes, {
              total: totalPagamento,
              formasAceitas,
              parcelasMaximas: parcelasMax,
              usuarioId: String(usuario.id),
              hoje: hojeLocalFinanceiro(),
              documentoCliente: documentoDoOrcamento(o),
              ...doCaixa,
            })
            if ('erro' in conferido) return { erro: conferido.erro, status: 409 }
            partesConferidas = conferido.partes
            turnoDasPartes = conferido.turno
          }
          const valorRecebido = partesConferidas
            ? Math.round(partesConferidas.reduce((s, p) => s + p.valorRecebido, 0) * 100) / 100
            : Number(corpo.valorRecebido) || totalPagamento
          if (forma === 'dinheiro' && valorRecebido + 0.0001 < totalPagamento) return { erro: 'Valor recebido menor que o total.', status: 400 }
          // Pix sem o QR Code do banco (com o QR Code ligado): o caixa escreve o motivo, como a tela exige.
          {
            const temPix = forma === 'pix' || !!partesConferidas?.some((p) => p.forma === 'pix')
            const temQrCode = !!corpo.pixCobrancaId || corpoPartes.some((p) => !!p.pixCobrancaId)
            if (!peloVendedor && temPix && !temQrCode && situacaoDoPixNoCaixa(banco).ativo && String(corpo.pixSemQrMotivo ?? '').trim().length < 5) {
              return { erro: 'Escreva por que o Pix foi recebido sem o QR Code (ex.: cliente pagou pela chave e o valor entrou no extrato).', status: 400 }
            }
          }
          // Dinheiro entra no turno do caixa de quem recebe: precisa ter turno aberto.
          const turno = forma === 'dinheiro' ? turnoAbertoDe(banco, String(usuario.id)) : turnoDasPartes
          if (forma === 'dinheiro' && !turno) {
            return { erro: 'Abra o turno do caixa (botão Abrir turno, no alto da tela) antes de receber em dinheiro.', status: 409 }
          }
          // Cartão: recebíveis da adquirente com a retenção da configuração do cartão.
          let recebiveis: RecebiveisCartao | null = null
          const cartao = forma === 'cartao_credito' || forma === 'cartao_debito' ? cartaoDoRecebimento(banco, forma, corpo.cartaoId, parcelasPedidas ?? 1) : null
          if (cartao) {
            const calculo = calcularRecebiveisCartao(cartao, totalPagamento, parcelasPedidas ?? 1, hojeLocalFinanceiro())
            if ('erro' in calculo) return { erro: calculo.erro, status: 409 }
            recebiveis = calculo
          }
          // TEF ligado: o cartão passa no pinpad e a tela manda NSU/autorização. Sem TEF, só em
          // contingência (maquininha avulsa), se a configuração permitir.
          // Link de cartão: o servidor confere que o link é deste orçamento, do mesmo valor e já foi pago.
          let linkPago: Registro | null = null
          if (corpo.linkCartaoId) {
            if (partesConferidas || forma !== 'cartao_credito') return { erro: 'Link de cartão só vale para cartão de crédito em uma forma só.', status: 400 }
            const conferido = conferirLinkDoRecebimento(banco, corpo.linkCartaoId, String(o.id), totalPagamento, parcelasPedidas ?? 1)
            if ('erro' in conferido) return { erro: conferido.erro, status: 409 }
            linkPago = conferido.link
          }
          const configTef = configuracaoTefEfetiva(banco)
          const temCartao = partesConferidas ? partesConferidas.some((p) => formaUsaTef(p.forma)) : formaUsaTef(forma)
          let dadosTef: DadosTef | null = null
          let tefContingencia = false
          // Transação TEF já gravada em outra venda (inteira ou parte de um pagamento dividido).
          const tefJaUsado = (transacaoId: string) =>
            colecao(banco, 'pedidosVenda').some((p) => {
              const pago = p.pagamento as { tef?: { transacaoId?: string } | null; partes?: { tef?: { transacaoId?: string } | null }[] | null } | undefined
              return pago?.tef?.transacaoId === transacaoId || (pago?.partes ?? []).some((x) => x.tef?.transacaoId === transacaoId)
            })
          // Dividido com uma transação TEF por cartão (tela do orçamento): cada parte traz a sua.
          const cartoesDasPartes = partesConferidas ? partesConferidas.map((p, i) => ({ p, bruto: corpoPartes[i]?.tef })).filter((x) => formaUsaTef(x.p.forma)) : []
          const divididoComTef = cartoesDasPartes.length > 0 && cartoesDasPartes.every((x) => !!x.bruto)
          if (configTef.ativo && temCartao && !linkPago) {
            if (divididoComTef) {
              const vistas = new Set<string>()
              for (const { p, bruto } of cartoesDasPartes) {
                const lido = lerDadosTef(bruto, configTef.provedor)
                if ('erro' in lido) return { erro: lido.erro, status: 400 }
                if (vistas.has(lido.dados.transacaoId) || tefJaUsado(lido.dados.transacaoId)) {
                  return { erro: 'Esta transação TEF já foi usada em outra venda ou em outra parte.', status: 409 }
                }
                vistas.add(lido.dados.transacaoId)
                p.tef = lido.dados
              }
            } else if (!partesConferidas && corpo.tef) {
              const lido = lerDadosTef(corpo.tef, configTef.provedor)
              if ('erro' in lido) return { erro: lido.erro, status: 400 }
              if (tefJaUsado(lido.dados.transacaoId)) return { erro: 'Esta transação TEF já foi usada em outra venda.', status: 409 }
              dadosTef = lido.dados
            } else if (corpo.contingenciaTef === true && configTef.permitirContingencia && !peloVendedor) {
              tefContingencia = true
            } else {
              return {
                erro: partesConferidas
                  ? 'Pagamento dividido com cartão ainda não passa pelo TEF. Receba o cartão em uma forma só ou use a contingência (maquininha avulsa).'
                  : 'Este caixa usa TEF: passe o cartão no pinpad pelo botão Receber.',
                status: 409,
              }
            }
          }
          // Pix por QR Code: a tela manda a cobrança que o banco confirmou; ela vale para uma venda só.
          let cobrancaPix: Registro | null = null
          if (!partesConferidas && forma === 'pix' && corpo.pixCobrancaId) {
            const conferida = conferirPixDoRecebimento(banco, corpo.pixCobrancaId, String(o.id), totalPagamento)
            if ('erro' in conferida) return { erro: conferida.erro, status: 409 }
            cobrancaPix = conferida.cobranca
          }
          // Dividido: o Pix da parte tem QR Code do valor da parte (obrigatório para o vendedor).
          const indicePix = partesConferidas ? partesConferidas.findIndex((p) => p.forma === 'pix') : -1
          if (partesConferidas && indicePix >= 0 && corpoPartes[indicePix]?.pixCobrancaId) {
            const conferida = conferirPixDoRecebimento(banco, corpoPartes[indicePix].pixCobrancaId, String(o.id), partesConferidas[indicePix].valor)
            if ('erro' in conferida) return { erro: `Parte ${indicePix + 1}: ${conferida.erro}`, status: 409 }
            cobrancaPix = conferida.cobranca
          }
          let boletos: BoletoGerado[] = []
          const financeiroDaVenda = (pedidoAlvo: Registro) => {
            // Só aqui, com a venda já aceita, o QR Code fica marcado como usado.
            if (cobrancaPix) pagamento.pix = marcarPixUsado(cobrancaPix, pedidoAlvo.numero)
            if (linkPago) pagamento.linkCartao = marcarLinkUsado(linkPago, pedidoAlvo.numero)
            if (partesConferidas) {
              boletos = lancarPartes(banco, pedidoAlvo, partesConferidas, turno, doCaixa.aceitaCredito)
              return
            }
            if (cartao && recebiveis) gerarRecebiveisCartao(banco, pedidoAlvo, cartao, recebiveis, forma)
            if (forma === 'boleto') boletos = emitirBoletosDaVenda(banco, pedidoAlvo)
            if (turno) lancarDinheiroNoTurno(banco, turno, pedidoAlvo, totalPagamento)
            // Pix cai direto no banco: entra na conta definida em Configurações › Integrações › Bancos (serviço Pix).
            if (forma === 'pix') lancarPixNaConta(banco, pedidoAlvo, totalPagamento)
          }
          const resumoFinanceiro = () => ({
            turnoCaixa: turno ? { id: turno.id, numero: turno.numero } : null,
            cartoes: partesConferidas
              ? partesConferidas.filter((p) => p.cartao && p.recebiveis).map((p) => ({ id: p.cartao!.id, nome: rotuloCartao(p.cartao!), ...p.recebiveis! }))
              : cartao && recebiveis
                ? [{ id: cartao.id, nome: rotuloCartao(cartao), ...recebiveis }]
                : [],
            boletos,
          })
          const pagamento = {
            // Dividido: as formas juntas com "+" (ex.: dinheiro+cartao_credito) e o detalhe em `partes`.
            forma: partesConferidas ? partesConferidas.map((p) => p.forma).join('+') : forma,
            partes: partesConferidas ? partesParaRegistro(partesConferidas) : null,
            numeroParcelas: parcelasPedidas,
            valorRecebido,
            troco: partesConferidas
              ? Math.round(partesConferidas.reduce((s, p) => s + p.troco, 0) * 100) / 100
              : forma === 'dinheiro'
                ? Math.max(0, Math.round((valorRecebido - totalPagamento) * 100) / 100)
                : 0,
            observacao: String(corpo.observacao ?? ''),
            cartaoId: cartao?.id ?? null,
            cartaoNome: cartao ? rotuloCartao(cartao) : null,
            // TEF: NSU, autorização, bandeira e comprovantes; contingência = cartão na maquininha avulsa.
            tef: dadosTef,
            tefContingencia,
            // Pix por QR Code conferido no banco (txid e identificação do Pix); sem QR Code fica vazio.
            pix: null as ReturnType<typeof marcarPixUsado> | null,
            // Pix recebido sem o QR Code do banco (o caixa conferiu por conta própria): o motivo informado.
            pixSemQrCode: !cobrancaPix && (forma === 'pix' || !!partesConferidas?.some((p) => p.forma === 'pix')) ? { motivo: String(corpo.pixSemQrMotivo ?? '').trim().slice(0, 200) } : null,
            // Link de cartão pago pelo cliente à distância (final do cartão e autorização); senão fica vazio.
            linkCartao: null as ReturnType<typeof marcarLinkUsado> | null,
            turnoCaixaId: turno?.id ?? null,
            // 'vendedor' = recebido na tela do orçamento (Pix do QR Code ou TEF); senão, no caixa.
            origem: peloVendedor ? 'vendedor' : 'caixa',
            // O cliente pagou o Pix com o vendedor fora do sistema: o servidor concluiu a venda em nome dele.
            concluidoPeloSistema: corposDoServidor.has(corpo),
            recebidoEm: new Date().toISOString(),
            recebidoPor: String(usuario.nome ?? ''),
            recebidoPorId: String(usuario.id ?? ''),
          }

          // Pedido que o vendedor já fechou: o caixa recebe e a venda segue para a logística.
          const fechado = fechadoAntes
          // Outro Pix ou link de cartão em aberto deste orçamento: antes de receber de outra forma, ele é cancelado
          // no banco ou na empresa de pagamento (fora daqui), senão o cliente ainda poderia pagá-lo e pagaria duas vezes.
          const temOutraCobranca =
            pixNaoCitadosEmAberto(banco, id, pixCitados, vencidosConferidos).length > 0 || linksNaoCitadosEmAberto(banco, id, linkCitado, vencidosConferidos).length > 0
          if (fechado && temOutraCobranca) return { cobrancaEmAberto: true as const }
          if (fechado) {
            fechado.pagamento = pagamento
            fechado.status = 'aguardando_separacao'
            // "A retirar": o prazo conta de hoje, o dia em que o cliente pagou.
            renovarPrazoDeRetirada(banco, fechado, hojeIso(), normalizarParametrosVendas(banco.parametrosVendas).diasRetirada)
            if (!cartao && !partesConferidas) contasDoRecebimentoDoPedidoFechado(banco, fechado, forma)
            financeiroDaVenda(fechado)
            const depois = notaELogisticaAposPagamento(banco, fechado, usuario, false)
            return { venda: { id: fechado.id, numero: Number(fechado.numero), ...depois, financeiro: resumoFinanceiro() } }
          }

          if ((o.status ?? 'em_aberto') !== 'em_aberto') return { erro: `O orçamento nº ${o.numero} já foi recebido ou fechado.`, status: 409 }
          // Vencido: os preços podem ter mudado. Quem já pagou (Pix ou link conferido) recebe assim mesmo.
          const vencido = cobrancaPix || linkPago ? '' : orcamentoVencido(o)
          if (vencido) return { erro: vencido, status: 409 }
          // Vender reserva o disponível (físico − reservado por outros pedidos); encomenda não precisa de saldo.
          {
            const faltas = faltaDeEstoqueDoOrcamento(banco, o)
            if (faltas.length) return { erro: `Sem estoque disponível: ${faltas.join('; ')}.`, status: 409 }
          }
          // Frete fora do permitido: o vendedor corrige. Quem já pagou (Pix ou link) recebe assim mesmo.
          const recusaDaVenda = recusaDaVendaEmAberto(banco, o, usuario, !!(cobrancaPix || linkPago))
          if (recusaDaVenda) return recusaDaVenda
          if (temOutraCobranca) return { cobrancaEmAberto: true as const }
          // Voltou do caixa por prazo e foi recebido direto no orçamento: o marcador antigo sai, como ao fechar.
          delete o.voltouDoRecebimento
          o.status = 'convertido'
          o.pedidoVenda = gerarPedidoVenda(banco, o)
          const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === (o.pedidoVenda as { id: string }).id)!
          pedido.pagamento = pagamento
          // Financeiro: venda recebida no caixa = conta a receber já paga (boleto: parcelas em aberto).
          if (!cartao && !partesConferidas) gerarContasDaVenda(banco, pedido, { pago: forma !== 'boleto', forma })
          financeiroDaVenda(pedido)
          // No ato: a nota sai no pagamento; o estoque físico só sai quando o cliente leva (após a separação).
          const depois = notaELogisticaAposPagamento(banco, pedido, usuario, true)
          return { venda: { id: pedido.id, numero: Number(pedido.numero), ...depois, financeiro: resumoFinanceiro() } }
        }).catch((falha: unknown) => {
          // Falha no boleto/cartão depois de começar: nada foi gravado.
          if (falha instanceof ErroRecebimento) return { erro: falha.message, status: falha.status }
          throw falha
        })
        let resultado = await receberVenda(false)
        if ('cobrancaEmAberto' in resultado) {
          const recusa = (await encerrarPixNaoCitados(id, pixCitados)) || (await encerrarLinksNaoCitados(id, linkCitado))
          if (recusa) return erro(recusa, 409)
          resultado = await receberVenda(true)
        }
        if ('cobrancaEmAberto' in resultado) return erro('Outro Pix ou link de cartão deste orçamento foi gerado agora mesmo. Confira com quem gerou e receba de novo.', 409)
        if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
        // Boleto em banco integrado: a venda já está gravada; agora o boleto vai ao banco (fora da
        // gravação). Se o banco falhar, a venda fica de pé e o boleto pode ser tentado de novo.
        const financeiro = resultado.venda.financeiro
        const pendentes = financeiro.boletos.filter((b) => b.situacao === 'pendente').map((b) => b.contaReceberId)
        if (pendentes.length) {
          await emitirBoletosPendentes(pendentes).catch(() => undefined)
          const depois = boletosDasContas(await lerBanco(), pendentes)
          financeiro.boletos = financeiro.boletos.map((b) => {
            const d = depois.find((x) => x.contaId === b.contaReceberId)
            return d ? { ...b, situacao: d.situacao, nossoNumero: d.nossoNumero, linhaDigitavel: d.linhaDigitavel, erro: d.erro } : b
          })
        }
        // Já foram cancelados antes de receber; isto pega só o que tenha sido gerado no mesmo instante.
        void cancelarPixEmAbertoDoOrcamento(id, 'O orçamento foi recebido de outra forma.').catch(() => undefined)
        void cancelarLinksEmAbertoDoOrcamento(id, 'O orçamento foi recebido de outra forma.').catch(() => undefined)
        return json(resultado, 201)
      }
    }
  }

  // Saída do estoque: a mercadoria sai de verdade — entregue ao cliente no balcão (no ato,
  // retirada, encomenda) ou saiu para entrega. Baixa o físico e emite a nota (se ainda não saiu).
  if (segmentos[0] === 'pedidos-venda' && segmentos[2] === 'saida-estoque' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      // Pedido simples, ou uma parte do pedido com mais de um tipo de entrega (cada parte sai sozinha).
      const pedido = acharPedidoDaLogistica(banco, segmentos[1])
      if (!pedido) {
        const dividido = colecao(banco, 'pedidosVenda').find((p) => p.id === segmentos[1])
        return dividido
          ? { erro: `O pedido nº ${dividido.numero} sai em partes: registre a saída de cada parte separadamente.`, status: 409 }
          : { erro: 'Pedido de venda não encontrado.', status: 404 }
      }
      const r = registrarSaida(banco, pedido, usuario, corpo)
      return 'erro' in r ? r : { pedido: limpar(pedidoSemCusto(pedido)), ...r }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Supervisor libera a retirada de um pedido "A retirar" com o prazo vencido (permissão vendas:approve).
  if (segmentos[0] === 'pedidos-venda' && segmentos.length === 3 && segmentos[2] === 'liberar-retirada' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      const doPedido = colecao(banco, 'pedidosVenda').find((p) => p.id === segmentos[1])
      // No pedido com mais de um tipo de entrega, o prazo de retirada é da parte "A retirar".
      const pedido = doPedido && ehPedidoDividido(doPedido)
        ? partesDoPedido(banco, doPedido).find((p) => p.prazoEntrega === 'a_retirar' && retiradaVencida(p, hojeIso())) ?? partesDoPedido(banco, doPedido).find((p) => p.prazoEntrega === 'a_retirar') ?? doPedido
        : doPedido ?? acharPedidoDaLogistica(banco, segmentos[1])
      if (!pedido) return { erro: 'Pedido de venda não encontrado.', status: 404 }
      if (pedido.devolvidoPorPrazo) {
        return { erro: `O pedido nº ${pedido.numero} já foi devolvido porque o prazo de retirada venceu.`, status: 409 }
      }
      if (!retiradaVencida(pedido, hojeIso())) {
        return { erro: `O pedido nº ${pedido.numero} não está com a retirada vencida e bloqueada.`, status: 409 }
      }
      pedido.retiradaLiberada = { em: new Date().toISOString(), por: String(usuario.nome ?? '') }
      return { pedido: limpar(pedidoSemCusto(pedidoPaiDe(banco, pedido))) }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Detalhe do pedido para a tela: tudo junto (pagamento, nota, separação, entrega), sem custo nem margem.
  if (segmentos[0] === 'pedidos-venda' && segmentos.length === 3 && segmentos[2] === 'detalhe' && metodo === 'GET') {
    const banco = await lerBanco()
    const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === segmentos[1])
    if (!pedido) return erro('Pedido de venda não encontrado.', 404)
    // Vendedor vê só os próprios pedidos (a mesma regra da lista e do GET do pedido).
    if (ehVendedorRestrito(banco, usuario, 'pedidos-venda') && vendedorDoPedido(banco, pedido) !== usuario.id) return erro('Este pedido é de outro vendedor.', 404)
    return json({ detalhe: detalheDoPedidoVenda(banco, pedido) })
  }

  // Documento do orçamento para imprimir (o mesmo que o cliente vê pelo link).
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && segmentos[2] === 'documento' && metodo === 'GET') {
    const banco = await lerBanco()
    const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === segmentos[1])
    if (!orcamento) return erro('Orçamento não encontrado', 404)
    return json({ documento: montarDocumentoOrcamento(banco, orcamento) })
  }

  // Link do orçamento para o cliente + números para enviar pelo WhatsApp.
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && segmentos[2] === 'link-cliente' && metodo === 'POST') {
    const resultado = await alterarBanco((banco) => {
      const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === segmentos[1])
      if (!orcamento) return { erro: 'Orçamento não encontrado', status: 404 }
      if (typeof orcamento.tokenCliente !== 'string' || !orcamento.tokenCliente) orcamento.tokenCliente = novoId()
      return {
        token: orcamento.tokenCliente as string,
        numero: String(orcamento.numero ?? ''),
        telefones: telefonesParaEnvio(banco, orcamento),
      }
    })
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json(resultado)
  }

  // Ações de orçamento
  if (segmentos[0] === 'orcamentos' && segmentos.length === 3 && metodo === 'POST') {
    const [, id, acao] = segmentos
    // Ação que não existe não pode responder "ok": a tela acharia que funcionou.
    if (!['desconto', 'finalizar', 'copiar-pedido'].includes(acao)) return erro('Ação de orçamento não reconhecida. Nada foi alterado.', 404)
    const resultado = await alterarBanco((banco) => {
      const orcamento = colecao(banco, 'orcamentos').find((o) => o.id === id)
      if (!orcamento) return { erro: 'Orçamento não encontrado', status: 404 }
      if ((acao === 'finalizar' || acao === 'desconto') && orcamento.status === 'convertido') {
        return { erro: `O orçamento nº ${orcamento.numero} já virou pedido de venda.`, status: 409 }
      }
      let avisoNota: string | null = null
      let avisoCopia: string | null = null
      if (acao === 'copiar-pedido') {
        if ((orcamento.status ?? 'em_aberto') !== 'em_aberto') return { erro: `O orçamento nº ${orcamento.numero} não está em aberto: não dá para incluir itens.`, status: 409 }
        const trava = travaDoPixNoOrcamento(banco, orcamento) || travaDoLinkNoOrcamento(banco, orcamento)
        if (trava) return { erro: trava, status: 409 }
        const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === String(corpo.pedidoVendaId ?? ''))
        // Quem só vê os próprios pedidos só copia dos próprios.
        if (!pedido || (ehVendedorRestrito(banco, usuario, 'pedidos-venda') && vendedorDoPedido(banco, pedido) !== usuario.id)) {
          return { erro: 'Pedido de venda não encontrado.', status: 404 }
        }
        const copia = copiarItensDoPedido(banco, orcamento, pedido)
        if ('erro' in copia) return { erro: copia.erro, status: 409 }
        avisoCopia = copia.aviso
        orcamento.total = totalOrcamento(orcamento)
        orcamento.updatedAt = new Date().toISOString()
      }
      if (acao === 'desconto') {
        // Pix em aberto: o cliente tem na mão um código com o valor de antes.
        const travaDoPix = travaDoPixNoOrcamento(banco, orcamento) || travaDoLinkNoOrcamento(banco, orcamento)
        if (travaDoPix) return { erro: travaDoPix, status: 409 }
        // Aplica o percentual nos itens escolhidos (ou em todos) — confere o limite antes de gravar.
        const percentual = Number(corpo.percentual)
        if (!Number.isFinite(percentual) || percentual < 0 || percentual > 100) {
          return { erro: 'Informe um percentual de desconto entre 0 e 100.', status: 400 }
        }
        const alvos = Array.isArray(corpo.itemIds) ? (corpo.itemIds as unknown[]).map(String) : null
        const itens = ((orcamento.itens as Record<string, unknown>[] | undefined) ?? []).map((item) =>
          !alvos || alvos.includes(String(item.id)) ? { ...item, percentualDesconto: percentual } : item
        )
        const proposta = { ...orcamento, itens }
        const conferido = conferirDesconto(banco, proposta, limiteDaPessoa(banco, usuario), corpo.liberacao)
        if ('erro' in conferido) return { falhaDesconto: conferido }
        orcamento.itens = itens
        if (conferido.liberado) orcamento.descontoLiberado = conferido.liberado
        orcamento.total = totalOrcamento(orcamento)
        orcamento.updatedAt = new Date().toISOString()
      }
      if (acao === 'finalizar' && !orcamento.pedidoVenda) {
        const semValor = semValorParaReceber(orcamento)
        if (semValor) return { erro: semValor, status: 409 }
        const vencido = orcamentoVencido(orcamento, 'fechar o pedido')
        if (vencido) return { erro: vencido, status: 409 }
        const foraDeVenda = erroItensForaDeVenda(banco, orcamento) ?? erroClienteInativo(banco, orcamento)
        if (foraDeVenda) return { erro: foraDeVenda, status: 409 }
        // Condição de pagamento desativada depois de o orçamento ser gravado: o acréscimo/desconto dela não vale mais.
        const condicaoDesativada = orcamento.condicaoPagamentoId
          ? condicoesPagamento(banco).find((c) => c.id === String(orcamento.condicaoPagamentoId) && !c.ativa)
          : undefined
        if (condicaoDesativada) {
          return { erro: `A condição de pagamento “${condicaoDesativada.nome}” foi desativada. Escolha outra condição no orçamento antes de fechar o pedido.`, status: 409 }
        }
        const semObservacao = semObservacaoInterna(orcamento)
        if (semObservacao) return { erro: semObservacao, status: 400 }
        const foraDoMultiplo = erroQuantidadeForaDoMultiplo(banco, orcamento)
        if (foraDoMultiplo) return { erro: foraDoMultiplo, status: 400 }
        const semEndereco = faltaEnderecoDeEntrega(tiposDoOrcamento(orcamento).includes('entregar'), orcamento.endereco)
        if (semEndereco) return { erro: semEndereco, status: 400 }
        const semAgendamento = erroAgendamentoDoOrcamento(banco, orcamento)
        if (semAgendamento) return { erro: semAgendamento, status: 400 }
        const freteRecusado = erroFreteDoOrcamento(banco, orcamento)
        if (freteRecusado) return { erro: freteRecusado, status: 400 }
        const semCadastro = erroClienteSemCadastro(normalizarParametrosVendas(banco.parametrosVendas), orcamento, true)
        if (semCadastro) return { erro: semCadastro, status: 400 }
        const naoAprovado = erroClienteNaoAprovado(banco, orcamento)
        if (naoAprovado) return { erro: naoAprovado, status: 400 }
        const pessoaFisica = erroVendaPessoaFisica(normalizarParametrosVendas(banco.parametrosVendas), orcamento, true)
        if (pessoaFisica) return { erro: pessoaFisica, status: 400 }
        const problemaPreco = vendaAbaixoDoCusto(banco, orcamento, usuario)
        if (problemaPreco) return { erro: problemaPreco, status: 409 }
        // Fechar o pedido reserva o estoque disponível (encomenda não precisa de saldo).
        {
          const faltas = faltaDeEstoqueDoOrcamento(banco, orcamento)
          if (faltas.length) return { erro: `Sem estoque disponível: ${faltas.join('; ')}.`, status: 409 }
        }
        // Como o cliente vai pagar (popup do vendedor): conferido pelas regras do caixa, que já abre preenchido.
        // Sem o campo (integração do agente), o pedido fecha e o caixa pergunta ao cliente, como antes.
        let combinadoConferido: Extract<ReturnType<typeof conferirCombinado>, { combinado: unknown }>['combinado'] | null = null
        if (corpo.combinado) {
          const doCaixa = regrasDoOrcamento(banco, orcamento)
          const saldo = saldoDeCredito(banco, documentoDoOrcamento(orcamento), doCaixa.aceitaCredito)
          const perfil = montarPerfilPessoa(banco, usuario)
          const usaCredito = perfil.ehAdmin || !perfil.bloqueiosEfetivos.includes('orcamentos/campo:credito')
          const combinado = conferirCombinado(corpo.combinado, {
            total: Number(orcamento.total) || 0,
            regras: doCaixa.regras,
            formasAceitas: Array.isArray(orcamento.formasPagamento) ? (orcamento.formasPagamento as string[]) : [],
            negociado: doCaixa.negociado,
            custos: doCaixa.custos,
            parcelasMaximas: Number(orcamento.parcelasCredito) || 0,
            // Sem a liberação de usar crédito, vale só o que já estava marcado no orçamento.
            creditoDisponivel: usaCredito ? saldo : Math.min(saldo, Number(orcamento.creditoUsado) || 0),
          })
          if ('erro' in combinado) {
            // A janela só confirma com a soma igual ao total que ela mostrou: soma diferente = o orçamento mudou depois.
            const somaNaoBate = /^(Faltam|As formas passam)/.test(combinado.erro)
            return {
              erro: somaNaoBate ? `${combinado.erro} O orçamento foi alterado depois que esta janela abriu: feche a janela e clique em Fechar pedido de novo.` : combinado.erro,
              status: 409,
            }
          }
          combinadoConferido = combinado.combinado
        }
        // A liberação de desconto vem por último: quando pede a senha do supervisor, o resto já está conferido.
        const conferido = conferirDesconto(banco, orcamento, limiteDaPessoa(banco, usuario), corpo.liberacao)
        if ('erro' in conferido) return { falhaDesconto: conferido }
        delete orcamento.combinadoPagamento
        if (combinadoConferido) {
          orcamento.combinadoPagamento = combinadoConferido
          orcamento.creditoUsado = combinadoConferido.partes.find((p) => p.forma === FORMA_CREDITO_CLIENTE)?.valor ?? 0
        }
        if (conferido.liberado) orcamento.descontoLiberado = conferido.liberado
        orcamento.status = 'convertido'
        // Fechado de novo pelo vendedor: volta para o caixa.
        delete orcamento.voltouDoRecebimento
        orcamento.pedidoVenda = gerarPedidoVenda(banco, orcamento)
        const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === (orcamento.pedidoVenda as { id: string }).id)
        if (pedido) {
          // Pedido fechado: reserva o estoque e espera o cliente pagar no caixa. O financeiro só
          // nasce no recebimento (sem conta a receber enquanto a venda não foi paga).
          pedido.status = 'aguardando_pagamento'
          espelharNasPartes(banco, pedido, { status: 'aguardando_pagamento' })
          avisoNota = 'Pedido fechado e estoque reservado. O cliente paga no caixa (Receber pagamento); depois a venda segue para a separação.'
        }
      }
      return { orcamento, avisoNota, avisoCopia }
    })
    if ('falhaDesconto' in resultado && resultado.falhaDesconto) return erroDesconto(resultado.falhaDesconto)
    if ('erro' in resultado) return erro(String(resultado.erro), Number(resultado.status))
    return json({ orcamento: limpar(resultado.orcamento), avisoNota: resultado.avisoNota, avisoCopia: resultado.avisoCopia, ok: true })
  }

  return null
}

// ─── CRUD genérico ───────────────────────────────────────────────────────────

function encontrarRecurso(segmentos: string[]): { recurso: Recurso; resto: string[] } | null {
  for (let tamanho = Math.min(2, segmentos.length); tamanho >= 1; tamanho--) {
    const chave = segmentos.slice(0, tamanho).join('/')
    if (RECURSOS[chave]) return { recurso: RECURSOS[chave], resto: segmentos.slice(tamanho) }
  }
  return null
}

async function crud(
  req: NextRequest,
  recurso: Recurso,
  resto: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<NextResponse> {
  const metodo = req.method
  const [id, acao] = resto

  // Caminho com palavra que o sistema não conhece: recusa, em vez de gravar o corpo (ou excluir) sem as travas.
  if (metodo !== 'GET' && id && acao && (resto.length > 2 || !acaoConhecida(metodo, recurso.colecao, acao))) {
    return erro(NAO_IMPLEMENTADO, metodo === 'POST' ? 501 : 404)
  }

  // Contas bancárias e PIX da pessoa: guardadas uma vez por CPF/CNPJ (lib/servidor/contas-pessoa.ts).
  const temContas = COLECOES_COM_CONTAS.has(recurso.colecao)
  const contasEnviadas = temContas && 'dadosBancarios' in corpo ? corpo.dadosBancarios : undefined
  if (temContas) delete corpo.dadosBancarios
  // Pedido de venda sai sem o custo dos itens.
  // Produto sai com o custo só para quem abre uma tela que trabalha com ele.
  let mostraCusto: boolean | null = null
  const paraTela = (banco: Banco, r: Registro): Registro => {
    if (temContas) return comContas(banco, r)
    if (recurso.colecao === 'pedidosVenda') return pedidoSemCusto(r)
    if (recurso.colecao !== 'produtos') return r
    mostraCusto ??= veCustoDoProduto(perfilParaAutorizar(montarPerfilPessoa(banco, usuario)))
    if (mostraCusto) return r
    const { precoCusto: _custo, ultimoCustoCompra: _ultimo, ...semCusto } = r
    return semCusto as Registro
  }

  if (metodo === 'GET') {
    const banco = await lerBanco()
    const itens = colecao(banco, recurso.colecao)
    if (!id) {
      // Títulos: período, texto parcial, forma e cartão são filtrados aqui; o resto segue o filtro genérico.
      if (COLECOES_DE_TITULO.has(recurso.colecao)) {
        const genericos = new URLSearchParams(req.nextUrl.searchParams)
        for (const chave of FILTROS_DE_TITULO) genericos.delete(chave)
        const { lista, total } = listar(filtrarTitulos(itens, req.nextUrl.searchParams), genericos)
        const aReceber = recurso.colecao === 'contasAReceber'
        return json({ [recurso.plural]: limpar(lista.map((r) => (aReceber ? { ...paraTela(banco, r), formaRecebimento: formaDoTitulo(r) } : paraTela(banco, r)))), total })
      }
      // Pedidos de compra: fornecedor, vários status e período têm nome próprio na tela.
      if (recurso.colecao === 'pedidosCompra') {
        const genericos = new URLSearchParams(req.nextUrl.searchParams)
        for (const chave of FILTROS_DE_PEDIDO_COMPRA) genericos.delete(chave)
        const { lista, total } = listar(filtrarPedidosCompra(itens, req.nextUrl.searchParams), genericos)
        return json({ [recurso.plural]: limpar(lista), total })
      }
      const { lista, total } = listar(itens, req.nextUrl.searchParams)
      return json({ [recurso.plural]: limpar(lista.map((r) => paraTela(banco, r))), total })
    }
    const item = itens.find((i) => i.id === id)
    // Sub-rota de consulta ainda não implementada (ex.: /pedidos-compra/fornecedor/:id/contexto): vazio, não erro.
    if (!item && acao) return json(vazio(resto))
    if (!item) return erro('Registro não encontrado', 404)
    if (acao) return json({ ...vazio(resto), [recurso.singular]: limpar(paraTela(banco, item)) })
    if (recurso.colecao === 'produtos') return json({ [recurso.singular]: limpar(comSimilares(banco, paraTela(banco, item))) })
    return json({ [recurso.singular]: limpar(recurso.colecao === 'pedidosCompra' ? comAnexosDoPedido(banco, item) : paraTela(banco, item)) })
  }

  // Premiação: grava só os campos do tipo escolhido e recusa regra incompleta.
  if (recurso.colecao === 'regrasPremiacao' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const regra = limparRegraPremiacao(corpo)
    const errosRegra = Object.values(validarRegraPremiacao(regra))
    if (errosRegra.length) return erro(errosRegra.join(' '), 400)
    Object.assign(corpo, regra)
  }

  // Conta sem CPF/CNPJ não tem onde ficar: avisa em vez de descartar.
  if (Array.isArray(contasEnviadas) && contasEnviadas.length && metodo !== 'DELETE') {
    const atual = id ? colecao(await lerBanco(), recurso.colecao).find((i) => i.id === id) : undefined
    if (!documentoDaPessoa({ ...(atual ?? {}), ...corpo })) return erro('Informe o CPF/CNPJ para guardar as contas bancárias.', 400)
  }

  // Cliente: o código é do sistema (lib/servidor/codigo-cliente). O que vier da tela é descartado,
  // na criação, na edição e na aprovação.
  if (recurso.colecao === 'clientes') delete corpo.codigo

  // Cliente: os finais de cartão do link de pagamento ficam sempre como 4 dígitos, sem repetir.
  if (recurso.colecao === 'clientes' && !acao && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH')) {
    if ('linkCartaoFinais' in corpo) corpo.linkCartaoFinais = normalizarFinaisDeCartao(corpo.linkCartaoFinais)
    if ('linkCartaoAutorizado' in corpo) corpo.linkCartaoAutorizado = corpo.linkCartaoAutorizado === true
  }

  // Parâmetros de vendas sem PF: não se cadastra pessoa física, nem se troca um cliente para PF.
  if (recurso.colecao === 'clientes' && ((metodo === 'POST' && !id) || ((metodo === 'PUT' || metodo === 'PATCH') && id && !acao))) {
    const banco = await lerBanco()
    if (!normalizarParametrosVendas(banco.parametrosVendas).permitirVendaPessoaFisica) {
      const atual = id ? colecao(banco, 'clientes').find((c) => c.id === id) : undefined
      const jaEraPf = !!atual && ehPessoaFisica(atual)
      if (!jaEraPf && ehPessoaFisica({ ...(atual ?? {}), ...corpo })) return erro(MENSAGEM_CADASTRO_PF_BLOQUEADO, 400)
    }
  }

  // Empresa: os dados que a nota fiscal exige do emitente são obrigatórios ao criar e ao editar.
  if (recurso.colecao === 'empresas' && ((metodo === 'POST' && !id) || ((metodo === 'PUT' || metodo === 'PATCH') && id && !acao))) {
    const atual = id ? colecao(await lerBanco(), 'empresas').find((e) => e.id === id) : undefined
    const resumo = resumoDasFaltasFiscais(faltasFiscaisDaEmpresa({ ...(atual ?? {}), ...corpo }))
    if (resumo && (!id || atual)) return erro(resumo, 400)
  }

  // Título (conta a pagar/receber): situação, saldo e baixas são do sistema, não da tela.
  const ehTitulo = COLECOES_DE_TITULO.has(recurso.colecao)
  if (ehTitulo && !acao) tirarCamposDoSistema(corpo)

  // Orçamento: valor negativo ou desconto acima de 100% não existe na tela; aqui também não entra.
  if (recurso.colecao === 'orcamentos' && !acao && metodo !== 'DELETE') {
    const invalido = valorInvalidoDoOrcamento(corpo)
    if (invalido) return erro(invalido, 400)
  }

  // O CPF/CNPJ repetido já foi conferido antes; aqui de novo, dentro da gravação, para valer com dois
  // cadastros enviados ao mesmo tempo (o segundo só entra na fila depois de o primeiro estar gravado).
  let documentoRepetido = ''
  const conferirDocumentoRepetido = (banco: Banco, atual?: Registro): string => {
    if (!ehColecaoDePessoa(recurso.colecao)) return ''
    const depois = { ...(atual ?? {}), ...corpo } as Registro
    if (recurso.colecao === 'funcionarios') {
      if (atual && corpo.cpf === undefined && !('dataDesligamento' in corpo)) return ''
      return cpfDeFuncionarioDuplicado(banco, depois.cpf, atual ? String(atual.id) : undefined, depois.dataDesligamento) ? MENSAGEM_CPF_DE_FUNCIONARIO : ''
    }
    const documento = documentoDaPessoa(depois)
    if (atual && documento === documentoDaPessoa(atual)) return ''
    const repetido = repetidoNoMesmoPapel(banco, recurso.colecao, documento, atual ? String(atual.id) : undefined)
    return repetido ? mensagemDeRepetido(recurso.colecao, documento, repetido) : ''
  }

  // Fornecedor ou transportadora que também é cliente aprovado: sem a liberação, os dados dele não mudam.
  const vigiarCliente = (banco: Banco, depois: Record<string, unknown>): (() => void) =>
    COM_DADOS_DO_CLIENTE.has(recurso.colecao) && !editaClienteAprovado(perfilParaAutorizar(montarPerfilPessoa(banco, usuario)))
      ? vigiarClienteAprovado(banco, documentoDaPessoa(depois as Registro))
      : () => undefined

  if (metodo === 'POST' && !id) {
    // Quem criou o produto pode pôr a foto nele em seguida; o que vier no corpo não vale.
    if (recurso.colecao === 'produtos') corpo.criadoPorId = String(usuario.id)
    if (CRIACAO_PELO_FLUXO[recurso.colecao]) return erro(CRIACAO_PELO_FLUXO[recurso.colecao], 409)
    // Situação, número e liberação de desconto são do sistema: o que vier no corpo não vale.
    if (recurso.colecao === 'orcamentos') for (const campo of CAMPOS_DE_FLUXO.orcamentos) delete corpo[campo]
    let recusadoNaCriacao = ''
    const item = await alterarBanco((banco) => {
      documentoRepetido = conferirDocumentoRepetido(banco)
      if (documentoRepetido) return null
      const conferirCliente = vigiarCliente(banco, corpo)
      const itens = colecao(banco, recurso.colecao)
      // Produto: código único; sem código na tela, o sistema dá o próximo.
      if (recurso.colecao === 'produtos') recusadoNaCriacao = prepararCodigoNovo(banco, corpo) || prepararPickingsDoProduto(banco, undefined, corpo)
      if (recusadoNaCriacao) return null
      const agora = new Date().toISOString()
      if (ehColecaoDePessoa(recurso.colecao)) prepararContatoEEndereco(banco, recurso.colecao, undefined, corpo)
      const novo: Registro = { ...corpo, id: novoId(), createdAt: agora, updatedAt: agora }
      {
        if (ehTitulo) completarTituloNovo(banco, recurso.colecao, novo)
        if (!('ativo' in novo) && !('active' in novo)) {
          if (itens.some((i) => 'active' in i)) novo.active = true
          else novo.ativo = true
        }
        if (COM_NUMERO.has(recurso.colecao) && !novo.numero) {
          const numero = proximoNumero(banco, recurso.colecao, itens)
          novo.numero = recurso.colecao === 'pedidosCompra' ? numero : String(numero)
        }
        if (recurso.colecao === 'orcamentos') {
          novo.status = novo.status || 'em_aberto'
          novo.data = novo.data ?? hojeIso()
          novo.validade = validadeAPartirDeHoje(hojeIso(), normalizarParametrizacao(banco.parametrizacaoCustos).validadeOrcamentoDias)
          garantirIdsDosItens(novo)
          marcarPrecoDeTabela(banco, novo, null, hojeIso())
          aplicarCondicaoNoOrcamento(banco, novo)
          novo.total = totalOrcamento(novo)
        }
        // Pessoa física é aprovada na hora; pessoa jurídica (ou sem documento) vai para Aprovação de clientes.
        if (recurso.colecao === 'clientes') {
          const pessoaFisica = ehPessoaFisica(novo)
          novo.statusAprovacao = pessoaFisica ? 'ativo' : 'pendente_aprovacao'
          novo.aprovacaoAutomatica = pessoaFisica
        }
        if (recurso.colecao === 'clientes') novo.codigo = proximoCodigoCliente(banco)
        // Pedido novo nasce em rascunho ou enviado: aprovar passa pela conferência do limite (/pedidos-compra/:id/aprovar).
        // "Concluir" na tela envia o rascunho para aprovação.
        if (recurso.colecao === 'pedidosCompra') {
          novo.status = novo.concluir || novo.status === 'enviado' ? 'enviado' : 'rascunho'
          delete novo.concluir
          delete novo.aprovadoEm
          delete novo.aprovadoPor
          completarPedidoCompra(banco, novo)
        }
      }
      itens.push(novo)
      // Pessoa que já existe em outro papel: o cadastro novo e os antigos ficam com os mesmos dados.
      if (ehColecaoDePessoa(recurso.colecao)) gravarPessoaDoRegistro(banco, recurso.colecao, novo, corpo)
      conferirCliente()
      // Cadastro novo sem contas não apaga as que a pessoa já tem em outro cadastro.
      if (Array.isArray(contasEnviadas) && contasEnviadas.length) gravarContasDaPessoa(banco, documentoDaPessoa(novo), contasEnviadas)
      return paraTela(banco, novo)
    })
    if (!item) return erro(documentoRepetido || recusadoNaCriacao, 409)
    const limpo = limpar(item)
    return json({ ...limpo, [recurso.singular]: limpo }, 201)
  }

  if (!id) return erro('Informe o identificador do registro', 400)

  // Ação via POST que a API local não implementa: avisa em vez de fingir que gravou.
  if (metodo === 'POST' && !['ativo', 'aprovacao', 'cancelar', 'aprovar'].includes(acao ?? '')) {
    return erro(NAO_IMPLEMENTADO, 501)
  }

  // Travas de fluxo: orçamento fechado e pedido de venda não se editam/excluem pelo CRUD genérico.
  // Conferidas dentro da gravação, para valer mesmo com duas pessoas mexendo ao mesmo tempo.
  const travaDeFluxo = (atual: Registro, banco: Banco): string => {
    if (recurso.colecao === 'orcamentos' && atual.status === 'convertido') {
      return `O orçamento nº ${atual.numero} já virou pedido de venda e não pode ser alterado nem excluído.`
    }
    // Pix em aberto (enviado ao cliente ou já pago): o orçamento só muda depois de cancelar o Pix no banco.
    if (recurso.colecao === 'orcamentos') {
      const travaDoPix = travaDoPixNoOrcamento(banco, atual) || travaDoLinkNoOrcamento(banco, atual)
      if (travaDoPix) return travaDoPix
    }
    if (recurso.colecao === 'pedidosVenda' && metodo === 'DELETE') {
      return 'Pedido de venda não se exclui. Para desfazer a venda, registre a devolução.'
    }
    // Pedido de venda anda pelo caixa, pela logística e pela devolução: aqui não se muda valor, itens nem situação.
    if (recurso.colecao === 'pedidosVenda') {
      return `O pedido de venda nº ${atual.numero} não pode ser alterado por aqui. Para desfazer a venda, registre a devolução (Vendas › Devolução de vendas).`
    }
    // Cancelar/aprovar genérico só troca a situação, sem desfazer nada: não vale para quem tem fluxo próprio.
    if ((acao === 'cancelar' || acao === 'aprovar') && SEM_ACAO_GENERICA.has(recurso.colecao)) {
      return 'Esta ação não existe para este registro. Nada foi gravado.'
    }
    if (ehTitulo) {
      if (metodo === 'DELETE') return travaDaExclusaoDoTitulo(atual)
      if (!acao) return travaDaEdicaoDoTitulo(atual, corpo)
    }
    if (recurso.colecao === 'pedidosCompra' && metodo !== 'DELETE') {
      const situacao = String(atual.status ?? '')
      const rotulo = rotuloStatusUi(situacao).toLowerCase()
      if (acao === 'cancelar' && situacao === 'cancelado') return `O pedido de compra nº ${atual.numero} já está cancelado.`
      if (acao === 'cancelar' && ['parcial', 'recebido'].includes(situacao)) {
        return `O pedido de compra nº ${atual.numero} já recebeu mercadoria (${rotulo}) e não pode ser cancelado. O que não vai chegar se resolve com o fornecedor, na Entrada de Notas.`
      }
      if (acao === 'aprovar' && ['cancelado', 'parcial', 'recebido'].includes(situacao)) {
        return `O pedido de compra nº ${atual.numero} está ${rotulo} e não pode ser aprovado de novo.`
      }
      // Itens com quantidade já recebida e pedido encerrado: a edição apagaria o que a entrada gravou.
      if (!acao && ['cancelado', 'parcial', 'recebido'].includes(situacao)) {
        return `O pedido de compra nº ${atual.numero} está ${rotulo} e não pode ser alterado.`
      }
    }
    if (recurso.colecao === 'pedidosCompra' && metodo === 'DELETE' && ['aprovado', 'enviado', 'parcial', 'recebido'].includes(String(atual.status ?? ''))) {
      return `O pedido de compra nº ${atual.numero} está ${rotuloStatusUi(String(atual.status)).toLowerCase()} e não pode ser excluído. Cancele o pedido.`
    }
    return ''
  }
  for (const campo of CAMPOS_DE_FLUXO[recurso.colecao] ?? []) delete corpo[campo]

  if (metodo === 'DELETE') {
    const resultado = await alterarBanco((banco): { travado: string } | boolean => {
      const itens = colecao(banco, recurso.colecao)
      const indice = itens.findIndex((i) => i.id === id)
      if (indice < 0) return false
      const travado = travaDeFluxo(itens[indice], banco)
      if (travado) return { travado }
      const emUso = impedimentoDaExclusao(banco, recurso.colecao, itens[indice])
      if (emUso) return { travado: emUso }
      const [removido] = itens.splice(indice, 1)
      if (ehColecaoDePessoa(recurso.colecao)) removerPessoaSemPapel(banco, documentoDaPessoa(removido))
      return true
    })
    if (typeof resultado === 'object') return erro(resultado.travado, 409)
    return resultado ? json({ ok: true }) : erro('Registro não encontrado', 404)
  }

  // PUT / PATCH / POST com ação (ex.: /clientes/:id/ativo, /pedidos-compra/:id/aprovar)
  let travadoNaEdicao = ''
  if (recurso.colecao === 'produtos') delete corpo.criadoPorId
  const atualizado = await alterarBanco((banco) => {
    const item = colecao(banco, recurso.colecao).find((i) => i.id === id)
    if (!item) return null
    travadoNaEdicao = travaDeFluxo(item, banco) || (acao ? '' : conferirDocumentoRepetido(banco, item))
    if (!travadoNaEdicao && recurso.colecao === 'produtos' && !acao && 'sku' in corpo) travadoNaEdicao = prepararTrocaDeCodigo(banco, item, corpo)
    // Picking do produto: vale tanto pela edição inteira quanto pelo botão Salvar neste produto.
    if (!travadoNaEdicao && recurso.colecao === 'produtos' && (!acao || acao === 'enderecos-estoque')) travadoNaEdicao = prepararPickingsDoProduto(banco, item, corpo)
    if (travadoNaEdicao) return null
    const liquidoAntes = ehTitulo ? liquidoDoTitulo(item) : 0
    const documentoAntes = ehColecaoDePessoa(recurso.colecao) ? documentoDaPessoa(item) : ''
    const conferirCliente = vigiarCliente(banco, acao ? item : { ...item, ...corpo })
    if (acao === 'ativo') {
      const valor = corpo.ativo ?? corpo.active
      if ('active' in item) item.active = valor ?? !item.active
      else item.ativo = valor ?? !item.ativo
    } else if (acao === 'aprovacao') {
      const reprovar =
        corpo.aprovado === false ||
        corpo.status === 'reprovado' ||
        corpo.acao === 'reprovar' ||
        corpo.decisao === 'reprovar'
      if (!reprovar) {
        const { acao: _acao, decisao: _decisao, ...dados } = corpo
        // O id nunca vem do corpo (igual à edição normal): trocá-lo deixaria o registro órfão ou duplicado.
        Object.assign(item, dados, { id: item.id })
      }
      item.statusAprovacao = reprovar ? 'reprovado' : 'ativo'
      const motivo = corpo.motivo ?? corpo.motivoReprovacao
      item.motivoReprovacao = reprovar && motivo ? motivo : null
    } else if (acao === 'cancelar') {
      item.status = 'cancelado'
      if (corpo.motivo) item.motivoCancelamento = corpo.motivo
    } else if (acao === 'aprovar') {
      item.status = 'aprovado'
    } else if (acao === 'enderecos-estoque') {
      if (Array.isArray(corpo.enderecosEstoque)) item.enderecosEstoque = corpo.enderecosEstoque
    } else {
      const itensAntes = recurso.colecao === 'orcamentos' ? item.itens : null
      if (ehColecaoDePessoa(recurso.colecao)) prepararContatoEEndereco(banco, recurso.colecao, item, corpo)
      Object.assign(item, corpo, { id: item.id })
      if (recurso.colecao === 'orcamentos' && 'itens' in corpo) marcarPrecoDeTabela(banco, item, itensAntes, hojeIso())
    }
    // Cliente aprovado sozinho por ser pessoa física que virou pessoa jurídica: volta para a aprovação.
    if (recurso.colecao === 'clientes' && !acao && item.aprovacaoAutomatica && !ehPessoaFisica(item)) {
      item.statusAprovacao = 'pendente_aprovacao'
      item.aprovacaoAutomatica = false
    }
    // Cliente reprovado e corrigido: volta para a fila da Aprovação de clientes.
    if (recurso.colecao === 'clientes' && !acao && item.statusAprovacao === 'reprovado') {
      item.statusAprovacao = 'pendente_aprovacao'
      item.motivoReprovacao = null
    }
    if (recurso.colecao === 'pedidosCompra' && !acao) {
      if (item.concluir && item.status === 'rascunho') item.status = 'enviado'
      delete item.concluir
      completarPedidoCompra(banco, item)
    }
    if (recurso.colecao === 'orcamentos' && !acao) {
      garantirIdsDosItens(item)
      aplicarCondicaoNoOrcamento(banco, item)
      item.total = totalOrcamento(item)
    }
    if (ehTitulo && !acao) ajustarTituloEditado(banco, item, liquidoAntes)
    item.updatedAt = new Date().toISOString()
    // Dados comuns da pessoa: valem para todos os papéis do mesmo CPF/CNPJ.
    if (ehColecaoDePessoa(recurso.colecao)) {
      gravarPessoaDoRegistro(banco, recurso.colecao, item, corpo)
      if (documentoAntes !== documentoDaPessoa(item)) removerPessoaSemPapel(banco, documentoAntes)
      conferirCliente()
    }
    if (contasEnviadas !== undefined) gravarContasDaPessoa(banco, documentoDaPessoa(item), contasEnviadas)
    return paraTela(banco, item)
  })
  if (travadoNaEdicao) return erro(travadoNaEdicao, 409)
  if (!atualizado) return erro('Registro não encontrado', 404)
  const limpo = limpar(atualizado)
  return json({ ...limpo, [recurso.singular]: limpo, ok: true })
}

// ─── Entrada ─────────────────────────────────────────────────────────────────

/**
 * Migrações de dados: conferidas uma vez por processo (não a cada requisição).
 *  - papéis viram cargos com acesso e usuários viram funcionários;
 *  - as contas bancárias saem de cada cadastro para o cadastro único da pessoa;
 *  - os NCMs que os produtos já usam entram no cadastro de NCM;
 *  - os endereços do estoque passam para o modelo de locais, áreas e picking único.
 */
let migracoesFeitas = false
async function garantirMigracoes() {
  if (migracoesFeitas) return
  await garantirMigracaoAcessos()
  await garantirMigracaoEnderecos()
  const banco = await lerBanco()
  if (!banco.contasBancariasPessoas || !banco.pessoas || !Array.isArray(banco.ncms) || Array.isArray(banco.auditoria) || haClienteSemCodigo(banco)) {
    await alterarBanco(async (b) => {
      // Cadastro único de pessoas por CPF/CNPJ: montado uma vez com os cadastros que já existem.
      if (!b.pessoas) migrarParaPessoaUnica(b)
      // Clientes que ainda não têm código recebem um, pela ordem de cadastro.
      numerarClientesSemCodigo(b)
      if (!b.contasBancariasPessoas) {
        migrarContasParaPessoa(b)
        b.contasBancariasPessoas ??= {}
      }
      garantirNcmsDosProdutos(b)
      // A auditoria sai do db.json para dados/auditoria.jsonl (sem perder registros).
      await migrarAuditoriaDoBanco(b)
    })
  }
  migracoesFeitas = true
}

/** Corpos montados pelo próprio servidor (a ronda do Pix), para o pagamento registrar que foi concluído sozinho. */
const corposDoServidor = new WeakSet<object>()
/** Corpos montados pelo servidor para concluir um Pix ou link já pago (automático ou pelo botão Concluir). */
const corposDeConclusao = new WeakSet<object>()

// Pix do vendedor: o servidor confere no banco e conclui a venda sozinho, sem depender de tela aberta.
registrarServicosDoPix({
  async concluir(cobranca, automatico) {
    const banco = await lerBanco()
    const quemGerou = colecao(banco, 'funcionarios').find((f) => f.id === cobranca.criadoPorId)
    if (!quemGerou) return { status: 409, corpo: { mensagem: 'Quem gerou este Pix não está mais cadastrado. O Administrador conclui ou dá baixa.' } }
    const orcamentoId = String(cobranca.orcamentoId)
    const corpo: Record<string, unknown> = { formaPagamento: 'pix', origem: 'vendedor', pixCobrancaId: String(cobranca.id) }
    corposDeConclusao.add(corpo)
    if (automatico) corposDoServidor.add(corpo)
    const caminho = `receber-pagamento/orcamentos/${orcamentoId}`
    const pedido = new NextRequest(`http://servidor.interno/api/${caminho}`, { method: 'POST' })
    const resposta = await rotaEspecial(pedido, caminho, caminho.split('/'), corpo, quemGerou)
    if (!resposta) return { status: 500, corpo: { mensagem: 'Não foi possível concluir o recebimento.' } }
    const dados = (await resposta.json().catch(() => ({}))) as Record<string, unknown>
    if (automatico && resposta.status < 300) transmitirPendentes()
    return { status: resposta.status, corpo: dados }
  },
  aindaRecebe(banco, orcamentoId) {
    const o = colecao(banco, 'orcamentos').find((x) => x.id === orcamentoId)
    if (!o) return false
    return (o.status ?? 'em_aberto') === 'em_aberto' || !!pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
  },
})
ligarVarreduraDoPix()

// Link de cartão: o mesmo caminho do Pix do vendedor (o servidor confere e conclui a venda sozinho).
registrarServicosDoLink({
  async concluir(link, automatico) {
    const banco = await lerBanco()
    const quemGerou = colecao(banco, 'funcionarios').find((f) => f.id === link.criadoPorId)
    if (!quemGerou) return { status: 409, corpo: { mensagem: 'Quem gerou este link não está mais cadastrado. O Administrador conclui ou estorna.' } }
    const orcamentoId = String(link.orcamentoId)
    const corpo: Record<string, unknown> = {
      formaPagamento: 'cartao_credito',
      origem: 'vendedor',
      numeroParcelas: Number(link.parcelas) || 1,
      cartaoId: String(link.cartaoId ?? ''),
      linkCartaoId: String(link.id),
    }
    corposDeConclusao.add(corpo)
    if (automatico) corposDoServidor.add(corpo)
    const caminho = `receber-pagamento/orcamentos/${orcamentoId}`
    const pedido = new NextRequest(`http://servidor.interno/api/${caminho}`, { method: 'POST' })
    const resposta = await rotaEspecial(pedido, caminho, caminho.split('/'), corpo, quemGerou)
    if (!resposta) return { status: 500, corpo: { mensagem: 'Não foi possível concluir o recebimento.' } }
    const dados = (await resposta.json().catch(() => ({}))) as Record<string, unknown>
    if (automatico && resposta.status < 300) transmitirPendentes()
    return { status: resposta.status, corpo: dados }
  },
  aindaRecebe(banco, orcamentoId) {
    const o = colecao(banco, 'orcamentos').find((x) => x.id === orcamentoId)
    if (!o) return false
    return (o.status ?? 'em_aberto') === 'em_aberto' || !!pedidoAguardandoPagamento(colecao(banco, 'pedidosVenda'), o)
  },
})
ligarVarreduraDoLink()

// Notas de compra: o servidor busca sozinho na Focus (o botão BUSCAR só antecipa).
ligarBuscaDeNotas()
ligarBuscaDeCtes()
ligarBuscaDeNfses()

// Logística: libera as entregas do dia e chama as pessoas mesmo sem nenhuma tela aberta.
ligarRelogioDaLogistica()

/** Gravações que mudam o saldo de um título a receber com boleto já emitido. */
const TROCA_BOLETO = /^\/api\/(devolucoes-venda|contas-a-receber)(\/|$)/

async function tratar(req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) {
  try {
    const resposta = await comLeituraUnica(() => tratarRequisicao(req, contexto))
    // Notas geradas sozinhas (caixa, saída do estoque, devolução) vão à SEFAZ em segundo plano.
    if (req.method !== 'GET') transmitirPendentes()
    // Boletos: confere no banco de tempos em tempos (pago = baixa), sem depender só do aviso.
    if (req.method !== 'GET' && TROCA_BOLETO.test(req.nextUrl.pathname)) trocarBoletosAlteradosEmSegundoPlano()
    sincronizarBoletosEmSegundoPlano()
    return resposta
  } catch (falha) {
    if (falha instanceof ErroBancoIndisponivel) return erro(falha.message, 503)
    throw falha
  }
}

async function tratarRequisicao(req: NextRequest, contexto: { params: Promise<{ rota: string[] }> }) {
  const { rota } = await contexto.params
  const segmentos = rota.map(decodeURIComponent).filter(Boolean)
  const caminho = segmentos.join('/')
  // Terminal de ponto: sem login (o leitor de digital assina as chamadas; ver lib/servidor/ponto-rep.ts).
  if (segmentos[0] === 'terminal-ponto') {
    const texto = req.method === 'GET' ? '' : await req.text()
    const resposta = await tratarTerminalPonto(req.method, segmentos, req.headers, texto)
    return json(resposta.corpo, resposta.status)
  }

  // Ponto pelo celular do colaborador: sem login (o aparelho assina com a chave dele; ver lib/servidor/ponto-celular.ts).
  if (segmentos[0] === 'ponto-celular') {
    const texto = req.method === 'GET' ? '' : (await req.text()).slice(0, 60_000)
    const resposta = await tratarPontoCelular(req.method, segmentos, texto)
    return json(resposta.corpo, resposta.status)
  }

  // Página do contratado (link da contratação): sem login, com o token do link e o CPF.
  if (segmentos[0] === 'portal-contratado') {
    const texto = req.method === 'GET' || req.method === 'DELETE' ? '' : await req.text()
    const resposta = await tratarPortalContratado(req.method, segmentos, req.headers, texto)
    return json(resposta.corpo, resposta.status)
  }

  // Aviso do banco sobre boleto pago/cancelado: sem login, pelo segredo do endereço. O sistema
  // não confia no corpo: vai ao banco conferir (ver lib/servidor/boletos.ts).
  if (segmentos[0] === 'webhooks' && segmentos[1] === 'boleto' && segmentos.length === 4 && req.method === 'POST') {
    const resposta = await tratarAvisoDoBanco(segmentos, (await req.text()).slice(0, 200_000))
    return json(resposta.corpo, resposta.status)
  }

  const corpo = await lerCorpo(req)
  await garantirMigracoes()

  if (caminho === 'auth/login' && req.method === 'POST') return login(corpo, enderecoDaRequisicao(req.headers))

  // Página de pagamento do simulador de link de cartão: sem login, pelo token do link.
  if (segmentos[0] === 'link-cartao-publico') {
    const r = await tratarLinkCartaoPublico(req.method, segmentos, corpo)
    return json(r.corpo, r.status)
  }

  // Página do orçamento para o cliente (link do WhatsApp): sem login, pelo token do link.
  if (segmentos[0] === 'orcamento-cliente' && segmentos.length === 2 && req.method === 'GET') {
    const token = segmentos[1]
    if (!/^[0-9a-f-]{36}$/i.test(token)) return erro('Link inválido.', 404)
    const bancoPublico = await lerBanco()
    const orcamento = colecao(bancoPublico, 'orcamentos').find((o) => o.tokenCliente === token)
    if (!orcamento) return erro('Este link de orçamento não existe ou foi desativado.', 404)
    // O link continua abrindo, mas o cliente lê quando o orçamento não vale mais.
    const validadeDoLink = typeof orcamento.validade === 'string' ? orcamento.validade.slice(0, 10) : ''
    const avisoDoLink =
      orcamento.status === 'perdido'
        ? 'Este orçamento foi encerrado e não vale mais. Fale com o vendedor para receber um novo.'
        : orcamento.status === 'convertido'
          ? 'Este orçamento já virou pedido. Para uma nova compra, peça outro orçamento ao vendedor.'
          : /^\d{4}-\d{2}-\d{2}$/.test(validadeDoLink) && validadeDoLink < hojeLocalFinanceiro()
            ? `Este orçamento venceu em ${validadeDoLink.split('-').reverse().join('/')}. Os preços podem ter mudado: peça ao vendedor para atualizar.`
            : ''
    return json({ documento: montarDocumentoOrcamento(bancoPublico, orcamento), aviso: avisoDoLink })
  }

  // Painel do cliente (TV da loja): sem login, pelo token do link. Só número e nome curto do pedido.
  if (segmentos[0] === 'painel-pedidos') {
    const r = await tratarPainelPublico(req.method, segmentos)
    return json(r.corpo, r.status)
  }

  const banco = await lerBanco()
  // Agente Claude (servidor MCP): entra com a chave dele, como um usuário próprio com o cargo escolhido.
  const chaveAgente = tokenDaRequisicao(req)
  const viaAgente = ehChaveDoAgente(chaveAgente)
  let usuario: Registro | null
  if (viaAgente) {
    const acesso = usuarioDoAgente(banco, chaveAgente)
    if (!acesso.usuario || !acesso.agente) return erro(acesso.motivo ?? 'Chave do agente inválida.', 401)
    const recusaAgente = recusaDoAgente(acesso.agente, req.method, segmentos)
    if (recusaAgente) return erro(recusaAgente, 403)
    usuario = acesso.usuario
    await marcarUsoDoAgente(acesso.agente.id).catch(() => undefined)
  } else {
    usuario = usuarioDaSessao(banco, req)
  }
  if (!usuario) return erro('Sessão expirada. Faça login novamente.', 401)

  // Autorização: a tela esconde, mas quem decide é o servidor.
  const perfil = montarPerfilPessoa(banco, usuario)
  const recusa = autorizarRota(perfilParaAutorizar(perfil), req.method, segmentos, corpo)
  if (recusa && !fotoDoProdutoQueCriou(banco, usuario, perfilParaAutorizar(perfil), req.method, segmentos)) return erro(recusa, 403)
  // Campos que a pessoa não pode alterar (detalhe por tela): fica o valor já gravado.
  if (
    !perfil.ehAdmin &&
    perfil.bloqueiosEfetivos.length &&
    ['POST', 'PUT', 'PATCH'].includes(req.method) &&
    segmentos.length <= 2 &&
    CAMPOS_POR_RECURSO[segmentos[0]]
  ) {
    const colecaoDoRecurso = RECURSOS[segmentos[0]]?.colecao
    const gravado = segmentos[1] && colecaoDoRecurso ? colecao(banco, colecaoDoRecurso).find((r) => r.id === segmentos[1]) : undefined
    if (req.method === 'POST' || gravado) preservarCamposBloqueados(segmentos[0], corpo, gravado, perfil.bloqueiosEfetivos)
  }
  // Clientes: o status de aprovação só muda pela tela Aprovação de clientes; cliente já aprovado
  // só se edita com a liberação "Editar cliente já aprovado".
  if (segmentos[0] === 'clientes' && segmentos.length <= 2 && ['POST', 'PUT', 'PATCH'].includes(req.method)) {
    delete corpo.statusAprovacao
    delete corpo.motivoReprovacao
    delete corpo.aprovacaoAutomatica
    // Cadastro com vários endereços: os campos simples (nota, boleto, orçamento) seguem o principal.
    espelharEnderecoPrincipal(corpo)
    if (segmentos[1] && req.method !== 'POST' && !perfil.ehAdmin) {
      const gravado = colecao(banco, 'clientes').find((c) => c.id === segmentos[1])
      if (gravado && clienteJaAprovado(gravado.statusAprovacao) && !editaClienteAprovado(perfilParaAutorizar(perfil))) {
        return erro('Seu cargo não edita cliente já aprovado (Pessoas › Cargos › Clientes: “Editar cliente já aprovado”).', 403)
      }
    }
  }
  // Acesso de cargo: grava só a lista do que é permitido (lib/permissoes), já normalizada.
  if (segmentos[0] === 'cargos' && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH') && corpo.acesso && typeof corpo.acesso === 'object') {
    corpo.acesso = acessoParaGravar(corpo.acesso as AcessoGravado)
  }
  // Limites de valor e escopo de dados do cargo (lib/regras-cargo): só os campos conhecidos.
  if (segmentos[0] === 'cargos' && (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH')) {
    if ('limites' in corpo) corpo.limites = normalizarLimites(corpo.limites)
    if ('escopo' in corpo) corpo.escopo = normalizarEscopo(corpo.escopo)
    if ('telaInicial' in corpo) corpo.telaInicial = normalizarTelaInicial(corpo.telaInicial)
  }
  // Administradores: ninguém se exclui, e o sistema nunca fica sem nenhum (lib/servidor/acessos).
  const travaDoAdministrador = recusaPorAdministrador(banco, req.method, segmentos, corpo, { id: String(usuario.id), ehAdmin: perfil.ehAdmin && !viaAgente })
  if (travaDoAdministrador) return erro(travaDoAdministrador, 409)
  // Pela chave do agente, mudança de acesso nunca passa — nem quando o cargo dele é Administrador.
  if ((!perfil.ehAdmin || viaAgente) && req.method !== 'GET') {
    const recurso = segmentos[0]
    const existente =
      (recurso === 'funcionarios' || recurso === 'cargos') && segmentos[1]
        ? colecao(banco, recurso).find((r) => r.id === segmentos[1])
        : undefined
    // Aprovar a contratação não libera acesso: o acesso fica pendente para o Administrador
    // (tela Aprovações pendentes), então o RH pode aprovar a admissão.
    // Excluir um cargo que dá acesso (ex.: Administrador) também é mudança de acesso.
    const excluiCargoComAcesso =
      req.method === 'DELETE' && recurso === 'cargos' && alteraAcesso('cargos', { acesso: existente?.acesso }, undefined)
    const mudaAcesso = req.method !== 'DELETE' && alteraAcesso(recurso, corpo, existente)
    // Exigir ponto para entrar é regra de acesso: só o Administrador liga, desliga ou muda.
    if (recurso === 'jornadas' && req.method !== 'DELETE' && 'pontoParaEntrar' in corpo) {
      const gravada = segmentos[1] ? colecao(banco, 'jornadas').find((j) => j.id === segmentos[1]) : undefined
      if (pontoParaEntrarDaJornada(corpo) !== pontoParaEntrarDaJornada(gravada)) {
        return erro('Só o Administrador muda a exigência de ponto para entrar no sistema.', 403)
      }
    }
    // Exceções de acesso por pessoa: só o Administrador (e nunca pela chave do agente).
    if (recurso === 'funcionarios' && segmentos[2] === 'excecoes') {
      return erro(viaAgente ? 'O agente Claude não altera acessos ao sistema. Faça pela tela.' : 'Só o Administrador dá ou encerra exceções de acesso.', 403)
    }
    if (excluiCargoComAcesso || mudaAcesso) {
      return erro(viaAgente ? 'O agente Claude não altera acessos ao sistema. Faça pela tela.' : 'Só o Administrador altera acessos ao sistema.', 403)
    }
  }

  // Histórico de acessos: quem administra cargos ou funcionários.
  if (segmentos[0] === 'historico-acessos') {
    const telas = perfil.paginasPermitidas.map((p) => p.chave)
    if (!perfil.ehAdmin && !telas.includes('cargos') && !telas.includes('funcionarios')) return erro('Você não tem acesso ao histórico de acessos.', 403)
    if (req.method !== 'GET') return erro('O histórico de acessos só é escrito pelo sistema.', 405)
    return json(consultarHistoricoAcessos(banco, req.nextUrl.searchParams))
  }
  // Mudança no cargo: o que muda vai para o histórico de acessos depois de gravar.
  const cargoAntes = segmentos[0] === 'cargos' && segmentos[1] ? colecao(banco, 'cargos').find((c) => c.id === segmentos[1]) : undefined
  const linhasDoCargo =
    segmentos[0] === 'cargos' && segmentos.length <= 2 && ['POST', 'PUT', 'PATCH'].includes(req.method) ? linhasDaMudancaDoCargo(cargoAntes, corpo) : []

  // Ação irreversível: só passa com a senha conferida há pouco (token de uso único).
  const acaoIrreversivel = exigeConfirmacaoSenha(req.method, segmentos)
  const tokenConfirmacao = req.headers.get('x-confirmacao-senha')
  if (acaoIrreversivel && viaAgente) {
    return json(
      { mensagem: `Para ${acaoIrreversivel} o sistema pede a senha de uma pessoa: o agente Claude não faz esta ação. Faça pela tela.`, codigo: 'CONFIRMACAO_SENHA' },
      428
    )
  }
  if (acaoIrreversivel && !confirmacaoValida(tokenConfirmacao, String(usuario.id))) {
    return json({ mensagem: `Confirme com a sua senha para ${acaoIrreversivel}.`, codigo: 'CONFIRMACAO_SENHA' }, 428)
  }

  // Auditoria: consulta, e registro de toda alteração que deu certo (quem, quando, antes/depois).
  if (caminho === 'auditoria' && req.method === 'GET') return json(await consultarAuditoria(req.nextUrl.searchParams))
  const alvo = req.method === 'GET' ? null : encontrarRecurso(segmentos)
  const antes = alvo ? estadoAnterior(banco, alvo.recurso.colecao, alvo.resto[0]) : null
  // Senha trocada por outra pessoa, acesso desligado ou cadastro excluído: quem estava logado sai.
  const encerraSessoes =
    segmentos[0] === 'funcionarios' && !!segmentos[1] && segmentos.length === 2 &&
    (req.method === 'DELETE' || (typeof corpo.senhaNova === 'string' && !!corpo.senhaNova) || corpo.acesso === null || (corpo.acesso as { habilitado?: boolean } | undefined)?.habilitado === false)
  const resposta = await rotear(req, caminho, segmentos, corpo, usuario)
  if (encerraSessoes && req.method !== 'GET' && resposta.status < 400) await alterarBanco((b) => encerrarSessoesDaPessoa(b, segmentos[1], tokenDaRequisicao(req)))
  if (acaoIrreversivel && resposta.status < 400) gastarConfirmacao(tokenConfirmacao)
  if (req.method !== 'GET' && resposta.status < 400) {
    try {
      const corpoResposta = await resposta.clone().json().catch(() => null)
      // O que o agente grava fica na auditoria com o nome dele ("Agente Claude: <nome>").
      await registrarAuditoria(usuario, req.method, segmentos, corpo, antes, corpoResposta)
      if (linhasDoCargo.length) {
        const salvo = (corpoResposta ?? {}) as { id?: string; cargo?: { id?: string } }
        const cargoId = segmentos[1] ?? salvo.id ?? salvo.cargo?.id ?? null
        const nome = String(corpo.nome ?? cargoAntes?.nome ?? '')
        await alterarBanco((b) =>
          registrarHistorico(b, { quemId: String(usuario.id), quemNome: String(usuario.nome ?? ''), alvo: 'cargo', cargoId, pessoaId: null, alvoNome: nome, linhas: linhasDoCargo })
        )
      }
    } catch {
      // A auditoria nunca derruba a operação.
    }
  }
  return resposta
}

async function rotear(
  req: NextRequest,
  caminho: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro
): Promise<NextResponse> {
  // "Devolver automaticamente e gerar crédito": ao abrir telas de venda, caixa, logística,
  // financeiro e pendências, devolve os pedidos "A retirar" com o prazo vencido.
  if (RECURSOS_QUE_DEVOLVEM_POR_PRAZO.has(segmentos[0])) {
    await devolverRetiradasVencidas()
    // Mesmo gatilho: pedido fechado e não pago além do prazo volta a orçamento.
    await voltarPedidosSemPagamento()
  }

  if (segmentos[0] === 'estrutura-wms' || segmentos[0] === 'enderecos-wms') {
    try {
      const resposta = await tratarWms(req.method, segmentos, req.nextUrl.searchParams, corpo)
      if (resposta) return json(resposta.corpo, resposta.status)
      return erro('Rota WMS não encontrada.', 404)
    } catch (falha) {
      if (falha instanceof ErroWms) return erro(falha.message, falha.status)
      throw falha
    }
  }

  if (caminho === 'ia/orcamento' && req.method === 'POST') {
    try {
      const anexos = Array.isArray(corpo.anexos) ? (corpo.anexos as AnexoPedido[]) : []
      return json(await interpretarPedido(String(corpo.texto ?? ''), anexos, hojeIso()))
    } catch (falha) {
      if (falha instanceof ErroIa) return erro(falha.message, falha.status)
      throw falha
    }
  }

  if (segmentos[0] === 'admissoes' || segmentos[0] === 'aprovacoes-pendentes') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const contratacao = await tratarContratacao(req.method, segmentos, corpo, usuario, ehAdmin)
    if (contratacao) return json(contratacao.corpo, contratacao.status)
  }

  // Anexos (contas, orçamento e pedido de compra): antes de todo o resto, para nunca cair na exclusão do registro.
  const anexos = await tratarAnexos(req.method, segmentos, corpo, usuario)
  if (anexos) {
    if (!('arquivo' in anexos)) return json(anexos.corpo, anexos.status ?? 200)
    const { conteudo, nome, mimeType } = anexos.arquivo
    return new NextResponse(new Uint8Array(conteudo), {
      status: 200,
      headers: {
        'Content-Type': mimeType,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`,
        'X-Content-Type-Options': 'nosniff',
      },
    })
  }

  // Pedido de compra: duplicar, enviar ao fornecedor, voltar para rascunho e decidir sobre o documento dele.
  const envioPedidoCompra = ehRotaDeEnvioPedidoCompra(req.method, segmentos)
  if (envioPedidoCompra) {
    const resposta =
      envioPedidoCompra === 'leitura'
        ? tratarEnvioPedidoCompra(await lerBanco(), req.method, segmentos, corpo, usuario)
        : await alterarBanco((banco) => tratarEnvioPedidoCompra(banco, req.method, segmentos, corpo, usuario))
    return json(resposta.corpo, resposta.status ?? 200)
  }

  if (['orcamentos', 'pedidos-venda', 'promocoes', 'relatorios', 'configuracoes', 'metas-vendas', 'comissao-vendas'].includes(segmentos[0])) {
    const vendas = await tratarVendasGestao(req.method, segmentos, req.nextUrl.searchParams, corpo, usuario)
    if (vendas) return json(vendas.corpo, vendas.status)
  }

  if (segmentos[0] === 'condicoes-pagamento') {
    const condicoes = await tratarCondicoesPagamento(req.method, segmentos, corpo)
    if (condicoes) return json(condicoes.corpo, condicoes.status)
  }

  const celularesPonto = await tratarCelularesPonto(req.method, segmentos, corpo, usuario, origemVistaPeloNavegador(req.headers, req.url))
  if (celularesPonto) return json(celularesPonto.corpo, celularesPonto.status)

  // Ponto: algumas liberações do cargo dependem do que a gravação muda, e a própria rota confere.
  const perfilDoPonto = ['ponto', 'registros-ponto'].includes(segmentos[0] ?? '') ? montarPerfilPessoa(await lerBanco(), usuario) : null
  const bloqueiosDoPonto = perfilDoPonto && !perfilDoPonto.ehAdmin ? perfilDoPonto.bloqueiosEfetivos : []

  const pontoRep = await tratarPontoRep(req.method, segmentos, req.nextUrl.searchParams, corpo, usuario, bloqueiosDoPonto)
  if (pontoRep) return json(pontoRep.corpo, pontoRep.status)

  const pessoas = await tratarPessoas(req.method, segmentos, corpo, usuario, !!perfilDoPonto?.ehAdmin, bloqueiosDoPonto)
  if (pessoas) return json(pessoas.corpo, pessoas.status)

  if (segmentos[0] === 'zapsign') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const zapsign = await tratarZapsign(req.method, segmentos, corpo, String(usuario.nome ?? usuario.id), ehAdmin)
    if (zapsign) return json(zapsign.corpo, zapsign.status)
  }

  if (segmentos[0] === 'agente-claude') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const agente = await tratarAgenteClaude(req.method, segmentos, corpo, usuario, ehAdmin, req.nextUrl.origin)
    if (agente) return json(agente.corpo, agente.status)
  }

  const integracao = await tratarIntegracoes(req.method, segmentos)
  if (integracao) return json(integracao.corpo, integracao.status)
  // Busca automática de notas na Focus: fala com a internet, então fica fora do alterarBanco abaixo.
  if (segmentos[0] === 'focus-nfe' && segmentos[1] === 'recebidas' && segmentos[2] === 'ctes') {
    const ctes = await tratarBuscaDeCtes(req.method, segmentos, corpo, montarPerfilPessoa(await lerBanco(), usuario).ehAdmin, String(usuario?.nome ?? ''))
    if (ctes) return json(ctes.corpo, ctes.status)
  }
  if (segmentos[0] === 'notas-servico' || (segmentos[0] === 'focus-nfe' && segmentos[1] === 'recebidas' && segmentos[2] === 'nfses')) {
    const servico = await tratarNotasServico(req.method, segmentos, corpo, montarPerfilPessoa(await lerBanco(), usuario).ehAdmin, String(usuario?.nome ?? ''))
    if (servico) return json(servico.corpo, servico.status)
  }
  const busca = await tratarBuscaDeNotas(req.method, segmentos, corpo, usuario)
  if (busca) return json(busca.corpo, busca.status)
  // Entrada de Notas, Contagens de entrada e Auditoria de entradas (notas de compra).
  if (
    segmentos[0] === 'entrada-notas' ||
    segmentos[0] === 'contagens' ||
    (segmentos[0] === 'focus-nfe' && ['nfe-recebidas', 'recursos-documento'].includes(segmentos[1] ?? ''))
  ) {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) => tratarEntradaNotas(banco, req.method, segmentos, params, corpo, usuario))
      if (resposta?.texto != null) return new NextResponse(resposta.texto, { status: 200, headers: { 'Content-Type': 'application/xml; charset=utf-8' } })
      if (resposta?.binario) {
        return new NextResponse(Buffer.from(resposta.binario.base64, 'base64'), {
          status: 200,
          headers: { 'Content-Type': resposta.binario.mimeType, 'Content-Disposition': `attachment; filename="${encodeURIComponent(resposta.binario.nomeArquivo)}"` },
        })
      }
      if (resposta) return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroRecebimentoCompra || falha instanceof ErroEndereco) return erro(falha.message, falha.status)
      throw falha
    }
  }
  const focus = await tratarFocusNfe(req.method, segmentos, corpo)
  if (focus) return json(focus.corpo, focus.status)

  if (segmentos[0] === 'turnos-caixa') {
    const ehAdmin = montarPerfilPessoa(await lerBanco(), usuario).ehAdmin
    const turnos = await tratarTurnosCaixa(req.method, segmentos, corpo, usuario, ehAdmin)
    if (turnos) return json(turnos.corpo, turnos.status)
  }
  const cartoes = await tratarCartoesPagamento(req.method, segmentos, req.nextUrl.searchParams, corpo)
  if (cartoes) return json(cartoes.corpo, cartoes.status)
  // Boletos no banco (emitir, consultar, cancelar, PDF) e as ações do parâmetro que falam com o banco.
  const hostPublico = (req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? '').split(',')[0].trim()
  const boletosNoBanco = await tratarBoletos(req.method, segmentos, corpo, hostPublico ? `https://${hostPublico}` : '')
  if (boletosNoBanco) return json(boletosNoBanco.corpo, boletosNoBanco.status)

  const parametrosBoleto = await tratarParametrosBoleto(req.method, segmentos, req.nextUrl.searchParams, corpo)
  if (parametrosBoleto) return json(parametrosBoleto.corpo, parametrosBoleto.status)

  const baixas = await tratarBaixas(req.method, segmentos, corpo, usuario, req.nextUrl.searchParams)
  if (baixas) return json(baixas.corpo, baixas.status)
  const consultaFinanceira = await tratarConsultasFinanceiras(req.method, caminho, req.nextUrl.searchParams)
  if (consultaFinanceira) return json(consultaFinanceira.corpo, consultaFinanceira.status)

  // Conciliação bancária: extrato do banco (CSV/OFX) contra os movimentos financeiros.
  // Planos financeiros: árvore, próximo código, criação e mudança de lugar. O resto segue no cadastro comum.
  if (segmentos[0] === 'planos-financeiros') {
    const consulta = req.nextUrl.searchParams
    const cria = (req.method === 'POST' && segmentos.length === 1) || segmentos[2] === 'mover'
    const r = cria
      ? await alterarBanco((b) => tratarPlanosFinanceiros(b, req.method, segmentos, consulta, corpo))
      : tratarPlanosFinanceiros(await lerBanco(), req.method, segmentos, consulta, corpo)
    if (r) return json(r.corpo, r.status ?? 200)
    if (['PUT', 'PATCH'].includes(req.method) && segmentos.length === 2) completarCodigoDoPlano(await lerBanco(), segmentos[1], corpo)
  }
  if (segmentos[0] === 'conciliacao-bancaria') {
    // Saldo e extrato direto do banco conectado (lib/servidor/extrato-banco.ts).
    if (segmentos[1] === 'banco') {
      const r = await tratarExtratoDoBanco(req.method, segmentos, corpo, usuario, req.nextUrl.searchParams.get('contaEmpresaId') ?? '')
      return json(r.corpo, r.status ?? 200)
    }
    const params = req.nextUrl.searchParams
    try {
      const resposta =
        req.method === 'GET'
          ? tratarConciliacao(await lerBanco(), req.method, segmentos, params, corpo, usuario)
          : await alterarBanco((b) => tratarConciliacao(b, req.method, segmentos, params, corpo, usuario))
      if (resposta.texto) {
        return new NextResponse(resposta.texto.conteudo, {
          status: 200,
          headers: { 'Content-Type': resposta.texto.tipo, 'Content-Disposition': `attachment; filename="${resposta.texto.arquivo}"` },
        })
      }
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroConciliacao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Gerar a nota não basta para transmitir: é outra liberação do cargo.
  const podeTransmitirNota =
    segmentos[0] !== 'notas-fiscais' || !autorizarRota(perfilParaAutorizar(montarPerfilPessoa(await lerBanco(), usuario)), 'POST', ['notas-fiscais', 'nota', 'transmitir'])
  const notasFiscais = await tratarNotasFiscais(req.method, segmentos, corpo, req.nextUrl.searchParams, usuario, podeTransmitirNota)
  if (notasFiscais) return json(notasFiscais.corpo, notasFiscais.status)

  // Relatórios › Dashboard (só leitura).
  if (caminho === 'relatorios/dashboard' && req.method === 'GET') {
    return json(montarDashboard(await lerBanco()))
  }

  // Configurações › Compras: limite e metas de compras.
  if (segmentos[0] === 'configuracoes-compras') {
    try {
      const params = req.nextUrl.searchParams
      // Sempre gravando: com o cálculo automático ligado, o primeiro acesso do mês recalcula.
      const resposta = await alterarBanco((b) => tratarConfigCompras(b, req.method, segmentos, params, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroCompras) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Sugestão de compras: calcula (só leitura) e gera o pedido de compra em rascunho.
  if (segmentos[0] === 'sugestao-compras') {
    try {
      const resposta =
        ACOES_DE_LEITURA_DA_SUGESTAO.has(segmentos[1] ?? '')
          ? tratarSugestaoCompras(await lerBanco(), req.method, segmentos, corpo, usuario)
          : await alterarBanco((b) => tratarSugestaoCompras(b, req.method, segmentos, corpo, usuario))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroSugestao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Compras › Precificação: custo detalhado e preço de venda (ler) e gravar os preços.
  if (segmentos[0] === 'precificacao') {
    try {
      const perfilDaTela = montarPerfilPessoa(await lerBanco(), usuario)
      const podeGravar = perfilDaTela.ehAdmin || !perfilDaTela.bloqueiosEfetivos.includes('precificacao/edit')
      const abaixoDaMargem = perfilDaTela.ehAdmin || !perfilDaTela.bloqueiosEfetivos.includes('precificacao/abaixo-margem')
      const resposta =
        req.method === 'GET'
          ? tratarPrecificacao(await lerBanco(), req.method, segmentos, corpo, usuario, podeGravar)
          : await alterarBanco((b) => tratarPrecificacao(b, req.method, segmentos, corpo, usuario, podeGravar, abaixoDaMargem))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroPrecificacao) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Cadastro de NCM (Configurações › Fiscal › NCM).
  if (segmentos[0] === 'ncms') {
    try {
      const params = req.nextUrl.searchParams
      const resposta =
        req.method === 'GET'
          ? tratarNcms(await lerBanco(), req.method, segmentos, params, corpo)
          : await alterarBanco((b) => tratarNcms(b, req.method, segmentos, params, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroNcm) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Funções da logística: cadastro e ordem de prioridade (Configurações › Logística).
  if (segmentos[0] === 'funcoes-logistica') {
    try {
      // Ler não grava: só as alterações passam pelo alterarBanco.
      const resposta =
        req.method === 'GET'
          ? tratarFuncoesLogistica(await lerBanco(), req.method, segmentos, corpo)
          : await alterarBanco((banco) => tratarFuncoesLogistica(banco, req.method, segmentos, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroFuncaoLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Vida do cliente (Vendas) e Vida do fornecedor (Compras): consulta, sem gravar nada.
  if (segmentos[0] === 'vida-cliente' || segmentos[0] === 'vida-fornecedor') {
    try {
      const resposta = tratarVida(await lerBanco(), req.method, segmentos, req.nextUrl.searchParams)
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroVida) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Regras da convocação: ordem do trabalho e interrupção por tarefa crítica (Configurações › Logística).
  if (segmentos[0] === 'regras-convocacao') {
    try {
      const resposta =
        req.method === 'GET' ? tratarRegrasConvocacao(await lerBanco(), req.method, corpo) : await alterarBanco((banco) => tratarRegrasConvocacao(banco, req.method, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Parâmetros da logística: quando o trabalho começa e quem o sistema chama (Configurações › Logística).
  if (segmentos[0] === 'parametros-logistica') {
    const resposta =
      req.method === 'GET' ? tratarParametrosLogistica(await lerBanco(), req.method, corpo) : await alterarBanco((banco) => tratarParametrosLogistica(banco, req.method, corpo))
    return json(resposta.corpo, resposta.status ?? 200)
  }

  // Coletores: o app avisa a versão e quem está usando; o gestor vê a lista.
  if (segmentos[0] === 'coletores') {
    if (req.method === 'POST' && segmentos[1] === 'presenca') {
      const aparelho = lerAparelho(corpo)
      if (!aparelho) return erro('Aparelho não identificado.', 400)
      if (presencaPrecisaGravar(await lerBanco(), aparelho, usuario)) await alterarBanco((banco) => gravarPresenca(banco, aparelho, usuario))
      marcarColetorVisto(aparelho.id)
      return json({ ok: true })
    }
    if (req.method === 'GET' && segmentos.length === 1) {
      const banco = await lerBanco()
      const perfil = montarPerfilPessoa(banco, usuario)
      if (!perfil.ehAdmin && !perfil.paginasPermitidas.some((p) => p.chave === 'indicadores-separacao')) return erro('Sem acesso à lista de coletores.', 403)
      const publicada = versaoPublicadaDoColetor()
      return json({ coletores: listarColetores(banco, publicada), versaoPublicada: publicada })
    }
  }

  // Códigos dos locais do depósito, para a legenda dos campos de endereço (qualquer pessoa logada).
  if (segmentos[0] === 'locais-deposito' && segmentos.length === 1 && req.method === 'GET') return json({ locais: codigosDosLocais(await lerBanco()) })

  // Consulta rápida do coletor: bipa um produto ou endereço e vê o que há (só leitura).
  if (segmentos[0] === 'consulta-coletor' && req.method === 'GET') {
    const banco = await lerBanco()
    const perfil = montarPerfilPessoa(banco, usuario)
    const telas = perfil.paginasPermitidas.map((p) => p.chave)
    if (!perfil.ehAdmin && !CHAVES_DA_LOGISTICA.some((chave) => telas.includes(chave))) return erro('Seu cargo não tem tela de logística.', 403)
    try {
      return json(consultaRapida(banco, req.nextUrl.searchParams.get('codigo')))
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Missões de separação: convocação ativa no coletor, tempo e indicadores.
  if (segmentos[0] === 'missoes-separacao') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) => {
        const perfil = montarPerfilPessoa(banco, usuario)
        const telas = perfil.paginasPermitidas.map((p) => p.chave)
        const supervisor = perfil.ehAdmin || telas.includes('indicadores-separacao')
        // O RH (tela Desempenho) lê os indicadores da equipe, mas não muda as metas.
        const verEquipe = supervisor || telas.includes('desempenho')
        return tratarMissoesSeparacao(banco, req.method, segmentos, params, corpo, usuario, { supervisor, verEquipe })
      })
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Chamadas e tarefas livres: o sistema chama a pessoa certa em qualquer tela (o tratamento confere quem é).
  if (segmentos[0] === 'chamadas-logistica' || segmentos[0] === 'tarefas-livres') {
    const responder = (banco: Banco) => {
      const perfil = montarPerfilPessoa(banco, usuario)
      const acesso = { supervisor: perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === 'indicadores-separacao') }
      return segmentos[0] === 'chamadas-logistica'
        ? tratarChamadas(banco, req.method, segmentos, corpo, usuario, acesso)
        : tratarTarefasLivres(banco, req.method, segmentos, corpo, usuario, acesso)
    }
    try {
      const resposta = req.method === 'GET' ? responder(await lerBanco()) : await alterarBanco(responder)
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Cargas de entrega: quem cuida dos pedidos, quem carrega e o motorista (o tratamento confere quem é).
  if (segmentos[0] === 'cargas') {
    const responder = (banco: Banco) => {
      const perfil = montarPerfilPessoa(banco, usuario)
      const tem = (tela: string) => perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === tela)
      const altera = (item: string) => perfil.ehAdmin || !perfil.bloqueiosEfetivos.includes(item)
      return tratarCargas(banco, req.method, segmentos, corpo, usuario, {
        consulta: tem('entregas'),
        gestao: tem('entregas') && altera('entregas/edit'),
        saida: altera('entregas/saida'),
        confirmar: altera('entregas/confirmar'),
        deposito: (tem('separacao') && altera('separacao/edit')) || atividadesDaPessoa(banco, String(usuario.id)).includes('carregamento'),
        motorista: tem('minhas-entregas') && altera('minhas-entregas/edit'),
      })
    }
    let foto: string | null = null
    try {
      if (req.method === 'GET') {
        const resposta = responder(await lerBanco())
        return json(resposta.corpo, resposta.status ?? 200)
      }
      // A foto vira arquivo (fora do banco e da auditoria); no pedido fica só a referência.
      if (corpo.foto) foto = await guardarFotoDaEntrega(String(corpo.foto))
      delete corpo.foto
      corpo.fotoId = foto
      const resposta = await alterarBanco(responder)
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (foto) await apagarFotoDaEntrega(foto)
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Veículos da frota (Configurações › Logística › Veículos e frete).
  if (segmentos[0] === 'veiculos') {
    try {
      const resposta = req.method === 'GET' ? tratarVeiculos(await lerBanco(), req.method, segmentos, corpo) : await alterarBanco((banco) => tratarVeiculos(banco, req.method, segmentos, corpo))
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Painel da logística: o que está acontecendo e o que precisa de decisão. Só leitura.
  if (segmentos[0] === 'painel-logistica' && req.method === 'GET') return json(segmentos[1] === 'processo' ? processoDaLogistica(await lerBanco()) : painelDaLogistica(await lerBanco()))

  // Comprovante da entrega (foto tirada pelo motorista).
  if (segmentos[0] === 'logistica' && segmentos[1] === 'pedidos' && segmentos[3] === 'foto' && req.method === 'GET') {
    const pedido = acharPedidoDaLogistica(await lerBanco(), segmentos[2])
    const foto = await lerFotoDaEntrega((pedido?.entrega as { fotoId?: string } | undefined)?.fotoId)
    if (!foto) return erro('Esta entrega não tem foto.', 404)
    return new NextResponse(new Uint8Array(foto), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
  }

  // Saldo por endereço (WMS): consulta, ajuste/inventário e histórico.
  if (segmentos[0] === 'estoque-enderecos') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) => {
        // Quem decide o ajuste de estoque do inventário: Administrador ou supervisor da separação.
        const perfil = montarPerfilPessoa(banco, usuario)
        const supervisor =
          perfil.ehAdmin ||
          (perfil.paginasPermitidas.some((p) => p.chave === 'indicadores-separacao') &&
            !perfil.bloqueiosEfetivos.includes('indicadores-separacao/decidir-inventario'))
        return tratarEstoqueEnderecos(banco, req.method, segmentos, params, corpo, usuario, { supervisor })
      })
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroEndereco) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Logística: requisições (separação com bipagem), entregas, balcão e totem de retirada.
  if (segmentos[0] === 'requisicoes' || segmentos[0] === 'logistica') {
    const params = req.nextUrl.searchParams
    try {
      const resposta = await alterarBanco((banco) =>
        segmentos[0] === 'requisicoes'
          ? tratarRequisicoes(banco, req.method, segmentos, params, corpo, usuario)
          : tratarLogistica(banco, req.method, segmentos, params, corpo, usuario)
      )
      return json(resposta.corpo, resposta.status ?? 200)
    } catch (falha) {
      if (falha instanceof ErroLogistica) return erro(falha.message, falha.status)
      throw falha
    }
  }

  // Exceções de acesso por pessoa (quem chega aqui já foi conferido como Administrador).
  if (segmentos[0] === 'funcionarios' && segmentos[2] === 'excecoes') {
    const resposta = await alterarBanco((b) => tratarExcecoes(b, req.method, segmentos, corpo, usuario))
    return json(resposta.corpo, resposta.status)
  }

  const especial = await rotaEspecial(req, caminho, segmentos, corpo, usuario)
  if (especial) return especial

  const encontrado = encontrarRecurso(segmentos)
  if (encontrado) {
    let resposta: NextResponse
    try {
      resposta = await crud(req, encontrado.recurso, encontrado.resto, corpo, usuario)
    } catch (falha) {
      if (falha instanceof ErroClienteAprovado) return erro(falha.message, falha.status)
      throw falha
    }
    if (req.method === 'DELETE' && resposta.status < 400) await apagarAnexosDoRegistro(segmentos)
    return resposta
  }

  // Rota sem implementação: leitura responde vazio (a tela abre); gravação avisa que nada foi salvo.
  if (req.method === 'GET') return json(vazio(segmentos))
  return erro(NAO_IMPLEMENTADO, 501)
}

export { tratar as GET, tratar as POST, tratar as PUT, tratar as PATCH, tratar as DELETE }
