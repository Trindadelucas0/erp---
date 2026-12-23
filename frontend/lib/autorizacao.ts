/**
 * Autorização no servidor (API local): a tela esconde, mas quem decide é aqui.
 *
 *  - Administrador pode tudo.
 *  - Gravar (POST/PUT/PATCH/DELETE) exige a permissão "modulo:acao" do recurso
 *    (as mesmas que as telas verificam) ou, nas telas de Pessoas que não têm
 *    permissão própria, acesso à tela.
 *  - Ler dados sensíveis (salários, folha, acessos) exige acesso à tela.
 *  - Mudar acesso ao sistema (cargo/acessos de alguém, acesso de um cargo) é só
 *    do Administrador — evita que alguém aumente o próprio acesso.
 */

import { TELAS_DO_COLETOR } from '@/lib/funcoes-logistica'
import { chaveLiberacao, rotuloLiberacao, telaDoCatalogo, type TelaCatalogo } from '@/lib/liberacoes'
import { permitidasDoCargo, type AcessoGravado } from '@/lib/permissoes'
import { escopoCompletoDoCargo, normalizarEscopo, normalizarLimites } from '@/lib/regras-cargo'

export type PerfilAutorizacao = {
  ehAdmin: boolean
  paginas: string[]
  permissoes: string[]
  /** Detalhe por tela: itens bloqueados ("tela/item"). Ver lib/liberacoes. */
  bloqueios?: string[]
}

type RegraRecurso = {
  /** Módulo de permissão para gravar (ex.: "clientes" → clientes:create/edit/delete). */
  modulo?: string
  /** Sem módulo: basta ter acesso a uma destas telas para gravar. */
  telasGravar?: string[]
  /** Leitura protegida: precisa de acesso a uma destas telas. */
  telasLer?: string[]
}

const PESSOAS_LEITURA = ['funcionarios', 'cargos', 'jornadas', 'controle-ponto', 'contratacao', 'salarios', 'contra-cheques', 'desempenho', 'ferias']

const TELAS_NOTAS = ['emissao-nf', 'nota-manual', 'apuracao-impostos']
const TELAS_REQUISICOES = ['separacao', 'requisicoes', 'guardar-mercadorias']
const TELAS_LOGISTICA = ['entregas', 'totem-retirada']
// Configurações: a conta do Pix e do boleto é escolhida lá.
const TELAS_CONTAS_BANCARIAS = ['configuracoes', 'contas', 'contas-a-pagar', 'contas-a-receber', 'fluxo-de-caixa', 'conciliacao-bancaria', 'movimentacoes-financeiras', 'extratos-bancarios']
const TELAS_MOVIMENTO_FINANCEIRO = ['fluxo-de-caixa', 'movimentacoes-financeiras', 'extratos-bancarios']

const REGRAS: Record<string, RegraRecurso> = {
  companies: { modulo: 'cadastros' },
  clientes: { modulo: 'clientes' },
  fornecedores: { modulo: 'fornecedores' },
  transportadoras: { modulo: 'transportadoras' },
  'tipos-veiculo': { modulo: 'configuracoes' },
  'funcoes-logistica': { modulo: 'configuracoes' },
  'regras-convocacao': { modulo: 'configuracoes' },
  'parametros-logistica': { modulo: 'configuracoes' },
  veiculos: { modulo: 'configuracoes' },
  'painel-logistica': { telasGravar: ['indicadores-separacao'], telasLer: ['indicadores-separacao'] },
  produtos: { modulo: 'produtos' },
  // Leitura só para quem abre uma tela que usa o dado: orçamentos, pedidos, compras e contas não são de qualquer login.
  orcamentos: { modulo: 'vendas', telasLer: ['orcamentos'] },
  'pedidos-venda': { modulo: 'vendas', telasLer: ['pedidos-venda', 'orcamentos', 'devolucoes-venda', 'emissao-nf'] },
  'devolucoes-venda': { modulo: 'vendas', telasLer: ['devolucoes-venda', 'confirmar-devolucao'] },
  // Gravar é decidido antes, em ações com permissão própria (autorizarRota).
  'receber-pagamento': { telasLer: ['receber-pagamento', 'orcamentos'] },
  'turnos-caixa': { telasLer: ['receber-pagamento'] },
  // Consultas: tudo de um cliente / de um fornecedor (vendas, compras e financeiro juntos) — só quem tem a tela.
  'vida-cliente': { telasGravar: ['vida-cliente'], telasLer: ['vida-cliente'] },
  'vida-fornecedor': { telasGravar: ['vida-fornecedor'], telasLer: ['vida-fornecedor'] },
  'notas-fiscais': { telasGravar: TELAS_NOTAS, telasLer: TELAS_NOTAS },
  'pedidos-compra': { modulo: 'compras', telasLer: ['pedidos-compra'] },
  'sugestao-compras': { telasGravar: ['sugestao-compras'], telasLer: ['sugestao-compras'] },
  // Precificação: formar e gravar o preço de venda dos produtos — só quem tem a tela.
  precificacao: { telasGravar: ['precificacao'], telasLer: ['precificacao'] },
  // Relatórios: dados de vendas, financeiro e compras juntos — só quem tem a tela.
  relatorios: { telasGravar: ['dashboard'], telasLer: ['dashboard'] },
  // Ler (limite e acompanhamento) é livre para quem está logado; gravar é de configurações.
  'configuracoes-compras': { modulo: 'configuracoes' },
  estoque: { modulo: 'estoque' },
  'enderecos-wms': { modulo: 'estoque' },
  'estrutura-wms': { modulo: 'estoque' },
  // Saldo por endereço: ajustar/inventariar é da tela própria; ler serve a quem cuida do estoque.
  'estoque-enderecos': {
    telasGravar: ['saldos-endereco'],
    telasLer: ['saldos-endereco', 'estoque', 'indicadores-separacao'],
  },
  // Entrada de notas de compra: análise e baixa (compras), contagem às cegas (logística) e auditoria.
  'entrada-notas': { telasLer: ['entrada-notas', 'auditoria-entradas'] },
  contagens: { telasGravar: ['contagens'], telasLer: ['contagens'] },
  // Quem separa precisa só da tela; o servidor ainda exige ser o responsável pela ordem.
  requisicoes: { telasGravar: TELAS_REQUISICOES, telasLer: TELAS_REQUISICOES },
  // Missões: o operador vê só as dele; a equipe é de quem tem a tela Indicadores da separação.
  'missoes-separacao': {
    telasGravar: [...TELAS_DO_COLETOR, 'indicadores-separacao'],
    telasLer: [...TELAS_DO_COLETOR, 'indicadores-separacao', 'desempenho'],
  },
  logistica: { telasGravar: TELAS_LOGISTICA, telasLer: TELAS_LOGISTICA },
  // Auditoria: o registro de tudo que foi alterado (com o antes e o depois) — só quem tem a tela.
  auditoria: { telasGravar: ['auditoria'], telasLer: ['auditoria'] },
  // Crédito do cliente: consulta de quem monta o orçamento ou recebe no caixa.
  'credito-cliente': { telasGravar: ['orcamentos', 'receber-pagamento'], telasLer: ['orcamentos', 'receber-pagamento'] },
  contas: { modulo: 'financeiro', telasLer: TELAS_CONTAS_BANCARIAS },
  'contas-a-pagar': { modulo: 'financeiro', telasLer: ['contas-a-pagar'] },
  // Notas de serviço (NFS-e): ficam dentro de Contas a pagar.
  'notas-servico': { modulo: 'financeiro', telasLer: ['contas-a-pagar'] },
  'contas-a-receber': { modulo: 'financeiro', telasLer: ['contas-a-receber'] },
  'fluxo-de-caixa': { telasGravar: TELAS_MOVIMENTO_FINANCEIRO, telasLer: TELAS_MOVIMENTO_FINANCEIRO },
  'movimentacoes-financeiras': { telasGravar: TELAS_MOVIMENTO_FINANCEIRO, telasLer: TELAS_MOVIMENTO_FINANCEIRO },
  // Conciliação: extrato do banco e movimentos da empresa — só quem tem a tela (gravar pede financeiro).
  'conciliacao-bancaria': { modulo: 'financeiro', telasLer: ['conciliacao-bancaria', 'extratos-bancarios'] },
  'planos-financeiros': { modulo: 'financeiro' },
  cfops: { modulo: 'financeiro' },
  'recorrencias-financeiras': { modulo: 'financeiro', telasLer: ['configuracoes', 'contas', 'contas-a-pagar'] },
  // Configuração do recebimento: ler é livre (o caixa escolhe o cartão); gravar é do financeiro.
  adquirentes: { modulo: 'financeiro' },
  'cartoes-pagamento': { modulo: 'financeiro' },
  'parametros-boleto': { modulo: 'financeiro' },
  // Boletos no banco: ver/abrir o PDF serve ao caixa e ao financeiro; emitir, cancelar e conferir é do financeiro.
  boletos: { modulo: 'financeiro', telasLer: ['configuracoes', 'contas-a-receber', 'receber-pagamento'] },
  configuracoes: { modulo: 'configuracoes' },
  // Condições de pagamento: ler é livre (o orçamento escolhe); gravar é de configurações.
  'condicoes-pagamento': { modulo: 'configuracoes' },
  // Promoções e metas de vendas: ler é livre (o orçamento aplica a promoção); gravar é de configurações.
  promocoes: { modulo: 'configuracoes' },
  'metas-vendas': { modulo: 'configuracoes' },
  'focus-nfe': { modulo: 'configuracoes' },
  // Ler é livre (o cadastro de produto escolhe o NCM); gravar é de configurações.
  ncms: { modulo: 'configuracoes' },
  // Pessoas
  funcionarios: { modulo: 'funcionarios', telasLer: PESSOAS_LEITURA },
  cargos: { telasGravar: ['cargos'] },
  jornadas: { telasGravar: ['jornadas'] },
  ponto: { telasGravar: ['controle-ponto'], telasLer: ['controle-ponto'] },
  'registros-ponto': { telasGravar: ['controle-ponto'], telasLer: ['controle-ponto', 'desempenho', 'contra-cheques', 'ferias'] },
  admissoes: { telasGravar: ['contratacao'], telasLer: ['contratacao'] },
  // Férias lê a regra para estimar o valor (o salário só existe na regra de salário do cargo).
  'regras-salario': { telasGravar: ['salarios'], telasLer: ['salarios', 'contra-cheques', 'cargos', 'ferias'] },
  'regras-comissao': { telasGravar: ['salarios'], telasLer: ['salarios', 'contra-cheques'] },
  // Premiações: ficam na tela Pessoas › Salários (aba Premiações).
  'regras-premiacao': { telasGravar: ['salarios'], telasLer: ['salarios', 'contra-cheques'] },
  // Vale-transporte: linhas/tarifas e aprovação dos trajetos ficam na tela Pessoas › Vale-transporte.
  'vale-transporte': { telasGravar: ['vale-transporte'], telasLer: ['vale-transporte'] },
  'linhas-transporte': { telasGravar: ['vale-transporte'], telasLer: ['vale-transporte', 'funcionarios', 'contratacao'] },
  // Regras de comissão de vendas: ficam na tela Pessoas › Salários.
  'comissao-vendas': { telasGravar: ['salarios'], telasLer: ['salarios'] },
  'configuracoes-rh': { telasGravar: ['salarios'], telasLer: ['salarios', 'contra-cheques', 'ferias'] },
  contracheques: { telasGravar: ['contra-cheques'], telasLer: ['contra-cheques'] },
  // O ponto e o desempenho leem as férias: dia de férias não é falta.
  ferias: { telasGravar: ['ferias'], telasLer: ['ferias', 'controle-ponto', 'desempenho'] },
  // Calendário de feriados: grava quem tem a tela; o ponto, o contracheque e as férias leem.
  feriados: { telasGravar: ['feriados'], telasLer: ['feriados', 'controle-ponto', 'contra-cheques', 'ferias', 'desempenho'] },
  'desempenho-lancamentos': { telasGravar: ['desempenho'], telasLer: ['desempenho'] },
}

/** Rotas que qualquer pessoa logada usa (perfil, tema, consultas de apoio). */
const LIVRES = new Set(['auth', 'pendencias', 'paginas', 'frete', 'ia', 'users', 'meu-ponto', 'integracoes'])

/**
 * Rotas que conferem o acesso dentro do próprio tratamento (Administrador, aparelho, link
 * público…). Fora daqui e das REGRAS, gravar é recusado para quem não é Administrador:
 * rota nova sem dono não fica liberada por esquecimento.
 */
export const ROTAS_COM_CONFERENCIA_PROPRIA = new Set([
  'agente-claude',
  'aprovacoes-pendentes',
  'cargas',
  'chamadas-logistica',
  'tarefas-livres',
  'coletores',
  'consulta-coletor',
  'zapsign',
  'portal-fornecedor',
  'link-cartao-publico',
  'orcamento-cliente',
  'painel-pedidos',
  'portal-contratado',
  'terminal-ponto',
  'ponto-celular',
  'webhooks',
  'roles',
  'permissions',
])

/** Quem recebe como caixa: Administrador ou quem tem a tela Receber pagamento com "Receber pagamento" ligado. */
export function operaCaixa(perfil: PerfilAutorizacao): boolean {
  if (perfil.ehAdmin) return true
  return (
    perfil.paginas.includes('receber-pagamento') &&
    perfil.permissoes.includes('vendas:create') &&
    !(perfil.bloqueios ?? []).includes(chaveLiberacao('receber-pagamento', 'create'))
  )
}

/** Telas que trabalham com o preço de custo do produto. As outras leem o produto sem o custo. */
const TELAS_COM_CUSTO = [
  'produtos',
  'pedidos-compra',
  'sugestao-compras',
  'entrada-notas',
  'auditoria-entradas',
  'precificacao',
  'estoque',
  'relatorio-estoque',
  'nota-manual',
  'configuracoes',
]

export function veCustoDoProduto(perfil: PerfilAutorizacao): boolean {
  return perfil.ehAdmin || temTela(perfil, TELAS_COM_CUSTO)
}

/** Vê a ficha dos funcionários (a mesma regra do GET /funcionarios). */
export function veFichaDeFuncionario(perfil: PerfilAutorizacao): boolean {
  return perfil.ehAdmin || temTela(perfil, PESSOAS_LEITURA)
}
/** Anexo de um registro (lib/servidor/anexos.ts): anexar e excluir o anexo é editar o registro, não excluí-lo. */
const ehRotaDeAnexo = (segmentos: string[]) => !!segmentos[1] && (segmentos[2] === 'anexos' || segmentos[2] === 'anexos-fornecedor')

function acaoDoMetodo(metodo: string, segmentos: string[]): string {
  if (ehRotaDeAnexo(segmentos)) return 'edit'
  const acao = segmentos[2] ?? (segmentos[1] && !/^[0-9a-f-]{8,}$|^[a-z]+-\d+$/i.test(segmentos[1]) ? segmentos[1] : '')
  // Liberar a retirada vencida é decisão de supervisor (mesma permissão de aprovar).
  if (acao === 'aprovacao' || acao === 'aprovar' || acao === 'liberar-retirada') return 'approve'
  if (metodo === 'DELETE') return 'delete'
  if (metodo === 'POST' && !segmentos[1]) return 'create'
  // Parcelar cria vários títulos de uma vez: é criar, não editar.
  if (metodo === 'POST' && (segmentos[0] === 'contas-a-pagar' || segmentos[0] === 'contas-a-receber') && segmentos[1] === 'lote') return 'create'
  // Lançar a nota de serviço cria uma conta a pagar.
  if (segmentos[0] === 'notas-servico' && acao === 'lancar') return 'create'
  if (segmentos[0] === 'orcamentos' && (acao === 'finalizar' || acao === 'copiar')) return 'create'
  if (segmentos[0] === 'pedidos-compra' && acao === 'copiar') return 'create'
  return 'edit'
}

const TELA_DO_RELATORIO: Record<string, string> = {
  dashboard: 'dashboard',
  dre: 'relatorio-dre',
  comissao: 'relatorio-comissao',
  vendas: 'relatorio-vendas',
  estoque: 'relatorio-estoque',
}

const temTela = (p: PerfilAutorizacao, telas: string[]) => telas.some((t) => p.paginas.includes(t))

/** Tela aberta com "Alterar" desligado no cargo: só consulta. Devolve o motivo, ou ''. */
function soConsulta(perfil: PerfilAutorizacao, tela: string): string {
  const chave = chaveLiberacao(tela, 'edit')
  return (perfil.bloqueios ?? []).includes(chave) ? `Seu acesso a esta tela é só para consulta (${rotuloLiberacao(chave)}).` : ''
}

/** Item da tela Requisições que cobre a gravação: criar, executar ou atribuir. */
function itemDaRequisicao(metodo: string, segmentos: string[], corpo: Record<string, unknown>): string {
  const [, id, acao] = segmentos
  if (metodo === 'POST' && !id) return 'criar'
  if (metodo === 'POST' && acao === 'atribuir') return 'atribuir'
  if ((metodo === 'PATCH' || metodo === 'PUT') && !acao && 'responsavelId' in corpo) return 'atribuir'
  if (metodo === 'POST' && ['iniciar', 'pausar', 'retomar', 'bipar', 'concluir'].includes(acao ?? '')) return 'executar'
  return ''
}

/** Separação ou Guardar mercadorias aberta e com "Alterar": a pessoa executa requisição por lá. */
function executaPorOutraTela(perfil: PerfilAutorizacao): boolean {
  return ['separacao', 'guardar-mercadorias'].some((t) => perfil.paginas.includes(t) && !soConsulta(perfil, t))
}

/** Gerar do pedido, transmitir, cancelar e parâmetros: Emissão. Nota manual e Apuração: a tela delas. */
function recusaDaNotaFiscal(perfil: PerfilAutorizacao, segmentos: string[]): string {
  const [, id, acao] = segmentos
  const telas = id === 'manual' ? ['nota-manual'] : id === 'apuracao' ? ['apuracao-impostos'] : acao === 'consultar' ? ['emissao-nf', 'nota-manual'] : ['emissao-nf']
  const abertas = telas.filter((t) => perfil.paginas.includes(t))
  if (!abertas.length) return `Sem acesso à tela ${telas.map((t) => telaDoCatalogo(t)?.rotulo ?? t).join(' ou ')}.`
  return abertas.some((t) => !soConsulta(perfil, t)) ? '' : soConsulta(perfil, abertas[0])
}

/** Motivo da recusa, ou '' se pode. */
export function autorizarRota(perfil: PerfilAutorizacao, metodo: string, segmentos: string[], corpo: Record<string, unknown> = {}): string {
  if (perfil.ehAdmin) return ''
  const recurso = segmentos[0] ?? ''
  if (!recurso || LIVRES.has(recurso)) return ''
  // Cada relatório tem a sua tela (Relatórios › Dashboard, DRE, Comissão, Estoque).
  if (recurso === 'relatorios') {
    const chave = TELA_DO_RELATORIO[segmentos[1] ?? '']
    return chave && temTela(perfil, [chave]) ? '' : 'Você não tem acesso a este relatório.'
  }
  // Consulta de pessoa por CPF/CNPJ (cadastro compartilhado) é leitura de apoio.
  if (segmentos[1] === 'por-documento' && metodo === 'GET') return ''
  if (ehGravacaoDeIntegracao(metodo, segmentos)) {
    return 'As integrações (bancos, TEF, link de cartão e nota fiscal) só o Administrador altera.'
  }
  const bloqueios = perfil.bloqueios ?? []
  // Item do detalhe da tela desligado (fechar pedido, dar baixa, transmitir nota, abrir documento…).
  const detalheBloqueado = detalheDaRota(metodo, segmentos, corpo)
  if (detalheBloqueado && bloqueios.includes(detalheBloqueado)) {
    return `Seu acesso não permite esta ação (${rotuloLiberacao(detalheBloqueado)}).`
  }
  // Totem: o login do balcão alcança só a retirada; entregas, painel e confirmação são da tela Entregas.
  if (recurso === 'logistica' && segmentos[1] !== 'retirada' && !temTela(perfil, ['entregas'])) {
    return 'Sem acesso à tela Pedidos da logística.'
  }
  // Créditos do fornecedor aparecem também no cadastro dele.
  if (recurso === 'pedidos-compra' && segmentos[1] === 'creditos-fornecedor' && metodo === 'GET') {
    return temTela(perfil, ['pedidos-compra', 'fornecedores']) ? '' : 'Você não tem acesso a estes dados.'
  }
  // Extrato do produto (kardex) mostra o custo de cada entrada: só na tela Estoque.
  if (recurso === 'estoque' && segmentos[1] === 'kardex' && metodo === 'GET') {
    return temTela(perfil, ['estoque']) ? '' : 'Você não tem acesso a estes dados.'
  }
  // A lista do caixa junta os orçamentos de todos os vendedores: é da tela Receber pagamento.
  if (recurso === 'receber-pagamento' && metodo === 'GET' && (!segmentos[1] || segmentos[1] === 'a-receber') && !temTela(perfil, ['receber-pagamento'])) {
    return 'Sem acesso à tela Receber pagamento.'
  }
  // Notas fiscais: cada gravação é da sua tela (ter outra tela de notas não basta).
  if (recurso === 'notas-fiscais' && metodo !== 'GET') return recusaDaNotaFiscal(perfil, segmentos)
  // Conciliação bancária: gravar é só de quem tem a tela (além da permissão de Financeiro).
  if (recurso === 'conciliacao-bancaria' && metodo !== 'GET' && segmentos[1] !== 'banco' && !temTela(perfil, ['conciliacao-bancaria'])) {
    return 'Sem acesso à tela Conciliação bancária.'
  }
  // Com a tela e o item marcado, grava: o item é a permissão (não pede "Editar"/"Excluir" de outra tela financeira).
  if (recurso === 'conciliacao-bancaria' && metodo !== 'GET' && detalheBloqueado) return ''
  // Notas de compra recebidas: a lista e o XML servem à Entrada de Notas e à Auditoria de entradas.
  if (recurso === 'focus-nfe' && ['nfe-recebidas', 'recursos-documento', 'jobs'].includes(segmentos[1] ?? '')) {
    if (metodo === 'GET') return temTela(perfil, ['entrada-notas', 'auditoria-entradas']) ? '' : 'Você não tem acesso a estes dados.'
    if (!temTela(perfil, ['entrada-notas'])) return 'Sem acesso à tela Entrada de Notas.'
    return soConsulta(perfil, 'entrada-notas')
  }
  // Marcar a nota como auditada é da tela Auditoria de entradas; o resto é da Entrada de Notas.
  if (recurso === 'entrada-notas' && metodo !== 'GET') {
    const tela = segmentos[2] === 'auditar' || segmentos[2] === 'precificacao' ? 'auditoria-entradas' : 'entrada-notas'
    if (!temTela(perfil, [tela])) return 'Você não tem acesso a esta tela.'
    // Cadastrar pela nota pede a mesma permissão de cadastrar pela tela do cadastro.
    const cadastro = segmentos[1] === 'cadastrar-fornecedores' ? 'fornecedores' : segmentos[2] === 'criar-produto' ? 'produtos' : ''
    return soConsulta(perfil, tela) || (cadastro ? autorizarRota(perfil, 'POST', [cadastro]) : '')
  }
  // Requisições: criar, executar e trocar o responsável (Separação e Guardar também executam).
  if (recurso === 'requisicoes' && metodo !== 'GET') {
    const item = itemDaRequisicao(metodo, segmentos, corpo)
    const chave = item ? chaveLiberacao('requisicoes', item) : ''
    if (chave && bloqueios.includes(chave) && !(item === 'executar' && executaPorOutraTela(perfil))) {
      return `Seu acesso não permite esta ação (${rotuloLiberacao(chave)}).`
    }
  }
  // Gerar o link do orçamento para o cliente não altera o orçamento: vale como leitura.
  if (recurso === 'orcamentos' && segmentos[2] === 'link-cliente' && metodo === 'POST') {
    return autorizarRota(perfil, 'GET', segmentos)
  }
  // Ações com permissão própria.
  if (metodo !== 'GET') {
    // Abrir/fechar o turno do caixa é liberação própria do cargo (começa desligada).
    if (recurso === 'turnos-caixa' && (segmentos[1] === 'abrir' || segmentos[2] === 'fechar')) {
      return podeOperarTurno(perfil) ? '' : 'Seu cargo não tem liberação para abrir ou fechar o turno do caixa.'
    }
    if (recurso === 'receber-pagamento' || recurso === 'turnos-caixa') {
      return perfil.permissoes.includes('vendas:create') ? '' : 'Sem permissão para esta ação (vendas:create).'
    }
    // Gerar o pedido a partir da sugestão é criar pedido de compra.
    if (recurso === 'sugestao-compras' && segmentos[1] === 'pedido') {
      if (!temTela(perfil, ['sugestao-compras'])) return 'Sem acesso à tela Sugestão de compras.'
      const consulta = soConsulta(perfil, 'sugestao-compras')
      if (consulta) return consulta
      return perfil.permissoes.includes('compras:create') ? '' : 'Sem permissão para criar pedido de compra (compras:create).'
    }
    // Conferência e baixa da devolução são da logística (tela Confirmar devolução).
    if (recurso === 'devolucoes-venda' && ['bipar', 'qualidade', 'receber'].includes(segmentos[2] ?? '')) {
      return temTela(perfil, ['confirmar-devolucao']) ? soConsulta(perfil, 'confirmar-devolucao') : 'Sem acesso à tela Confirmar devolução.'
    }
    if (recurso === 'pedidos-venda' && segmentos[2] === 'saida-estoque') {
      return perfil.permissoes.includes('estoque:edit') ||
        perfil.permissoes.includes('vendas:edit') ||
        (temTela(perfil, ['entregas']) && !soConsulta(perfil, 'entregas') && !bloqueios.includes('entregas/saida'))
        ? ''
        : 'Sem permissão para registrar a saída do estoque (estoque:edit ou tela Pedidos da logística).'
    }
  }
  const regra = REGRAS[recurso]
  if (!regra) {
    // Ler o que não tem regra segue livre para quem está logado; gravar só nas rotas que
    // conferem o acesso por conta própria. Rota sem dono: só o Administrador.
    if (metodo === 'GET' || ROTAS_COM_CONFERENCIA_PROPRIA.has(recurso)) return ''
    return 'Esta ação não está ligada a nenhuma permissão de cargo: só o Administrador pode fazer.'
  }

  if (metodo === 'GET') {
    if (regra.telasLer && !temTela(perfil, regra.telasLer)) return 'Você não tem acesso a estes dados.'
    // Boleto, comprovante e documento do fornecedor: só quem tem a tela do registro ou a consulta do módulo.
    if (ehRotaDeAnexo(segmentos) && regra.modulo && !temTela(perfil, TELAS_DO_RECURSO[recurso] ?? []) && !perfil.permissoes.includes(`${regra.modulo}:view`)) {
      return 'Você não tem acesso aos anexos deste registro.'
    }
    return ''
  }

  if (regra.modulo) {
    const acao = acaoDoMetodo(metodo, segmentos)
    const chave = `${regra.modulo}:${acao}`
    if (!perfil.permissoes.includes(chave)) return `Sem permissão para esta ação (${chave}).`
    // A permissão é do módulo; o detalhe por tela pode ter tirado esta ação desta tela.
    const telas = (TELAS_DO_RECURSO[recurso] ?? [])
      .filter((t) => perfil.paginas.includes(t))
      .map((t) => telaDoCatalogo(t))
      .filter((t): t is TelaCatalogo => !!t && (t.acoes as readonly string[]).includes(acao))
    if (telas.length && telas.every((t) => bloqueios.includes(chaveLiberacao(t.chave, acao)))) {
      return `Seu acesso não permite esta ação (${rotuloLiberacao(chaveLiberacao(telas[0].chave, acao))}).`
    }
    return ''
  }
  if (regra.telasGravar) {
    const abertas = regra.telasGravar.filter((t) => perfil.paginas.includes(t))
    if (!abertas.length) return 'Você não tem acesso a esta tela.'
    // Telas sem módulo: "Alterar" desligado em todas as telas que dariam a gravação = só consulta.
    const soConsulta = abertas.every((t) => {
      const tela = telaDoCatalogo(t)
      return !!tela && tela.acoes.includes('edit') && bloqueios.includes(chaveLiberacao(t, 'edit'))
    })
    if (soConsulta) return `Seu acesso a esta tela é só para consulta (${rotuloLiberacao(chaveLiberacao(abertas[0], 'edit'))}).`
  }
  return ''
}

/** Tela(s) onde cada recurso com módulo é gravado (para o detalhe por tela). */
const TELAS_DO_RECURSO: Record<string, string[]> = {
  companies: ['cadastros'],
  clientes: ['clientes', 'clientes-aprovacao'],
  fornecedores: ['fornecedores'],
  transportadoras: ['transportadoras'],
  produtos: ['produtos'],
  funcionarios: ['funcionarios'],
  orcamentos: ['orcamentos'],
  'pedidos-venda': ['pedidos-venda'],
  'devolucoes-venda': ['devolucoes-venda'],
  'pedidos-compra': ['pedidos-compra'],
  estoque: ['estoque'],
  'enderecos-wms': ['enderecos-wms'],
  'estrutura-wms': ['enderecos-wms'],
  contas: ['contas'],
  'contas-a-pagar': ['contas-a-pagar'],
  'notas-servico': ['contas-a-pagar'],
  'contas-a-receber': ['contas-a-receber'],
  configuracoes: ['configuracoes'],
  'condicoes-pagamento': ['configuracoes'],
  'focus-nfe': ['configuracoes'],
  ncms: ['configuracoes'],
  'tipos-veiculo': ['configuracoes'],
  'funcoes-logistica': ['configuracoes'],
  'regras-convocacao': ['configuracoes'],
  'parametros-logistica': ['configuracoes'],
  veiculos: ['configuracoes'],
  'configuracoes-compras': ['configuracoes'],
}

/** Chave da liberação ("tela/item") que cobre uma ação especial, ou ''. */
/** Pode abrir e fechar o turno do caixa: tela Receber pagamento, "Receber" e a liberação do turno. */
export function podeOperarTurno(perfil: PerfilAutorizacao): boolean {
  if (perfil.ehAdmin) return true
  return (
    perfil.paginas.includes('receber-pagamento') &&
    perfil.permissoes.includes('vendas:create') &&
    !(perfil.bloqueios ?? []).includes('receber-pagamento/turno')
  )
}

/** Aba de Configurações a que a gravação pertence (item "configuracoes/area-…"), ou ''. */
function areaDeConfiguracao(segmentos: string[]): string {
  const [recurso, sub] = segmentos
  const area = (a: string) => `configuracoes/area-${a}`
  if (recurso === 'configuracoes') {
    if (['parametros-vendas', 'parametrizacao-custos', 'metas-vendas'].includes(sub ?? '')) return area('vendas')
    if (sub === 'regras-fiscais') return area('fiscal')
    if (sub === 'frete') return area('logistica')
    return ''
  }
  if (recurso === 'promocoes' || recurso === 'metas-vendas') return area('vendas')
  if (recurso === 'configuracoes-compras') return area('compras')
  if (recurso === 'condicoes-pagamento') return area('financeiro')
  if (recurso === 'ncms' || (recurso === 'focus-nfe' && sub === 'regras-fiscais')) return area('fiscal')
  if (['tipos-veiculo', 'funcoes-logistica', 'regras-convocacao', 'parametros-logistica', 'veiculos'].includes(recurso ?? '')) return area('logistica')
  return ''
}

/** Gravação na aba Integrações de Configurações (credenciais de banco, TEF, nota fiscal): só o Administrador. */
export function ehGravacaoDeIntegracao(metodo: string, segmentos: string[]): boolean {
  if (metodo === 'GET') return false
  const [recurso, sub] = segmentos
  // Ligar e encerrar o modo homologação também é só do Administrador.
  if (recurso === 'configuracoes' && (sub === 'tef' || sub === 'link-cartao' || sub === 'homologacao')) return true
  // Trocar o formato do DANFE mexe na conta da Focus em produção.
  if (recurso === 'focus-nfe' && ['config', 'formato-danfe', 'recebidas'].includes(sub ?? '')) return true
  return recurso === 'parametros-boleto'
}

const SALARIOS_POR_RECURSO: Record<string, string> = {
  'regras-salario': 'salarios/regras-salario',
  'regras-comissao': 'salarios/comissao',
  'comissao-vendas': 'salarios/comissao',
  'regras-premiacao': 'salarios/premiacao',
  'configuracoes-rh': 'salarios/config-rh',
}

const ENTRADA_ANALISE = new Set(['analisar', 'vincular-item', 'desvincular-item', 'definir-pedido', 'definir-vencimentos', 'voltar-etapa', 'liberar-para-contagem', 'definir-destino', 'confirmar-pagamento', 'criar-produto'])
const ENTRADA_DIVERGENCIA = new Set(['resolver-divergencia', 'comprovante-devolucao', 'desistir-devolucao', 'voltar-para-contagem', 'resolver-pendencia'])

/** Item da Entrada de Notas que cobre a gravação, ou ''. */
function detalheDaEntrada(segmentos: string[], corpo: Record<string, unknown>): string {
  const [recurso, id, acao] = segmentos
  if (recurso === 'focus-nfe') return id === 'nfe-recebidas' && ['importar-xml', 'reprocessar-xmls', 'pendentes'].includes(acao ?? '') ? 'entrada-notas/importar' : ''
  if (recurso !== 'entrada-notas') return ''
  if (['vincular-fornecedores-pendentes', 'vincular-ctes-pendentes', 'cadastrar-fornecedores', 'destinos'].includes(id ?? '')) return 'entrada-notas/analisar'
  if (!acao) return ''
  if (acao === 'lancar') return corpo.modo === 'consolidar' ? 'entrada-notas/dar-entrada' : 'entrada-notas/analisar'
  // Concluir a nota gera as contas a pagar, com ou sem estoque.
  if (['baixar-contagem', 'confirmar-recebimento', 'ja-recebida'].includes(acao)) return 'entrada-notas/dar-entrada'
  if (acao === 'manifestar') return 'entrada-notas/recusar'
  if (ENTRADA_ANALISE.has(acao)) return 'entrada-notas/analisar'
  if (ENTRADA_DIVERGENCIA.has(acao)) return 'entrada-notas/divergencia'
  return ''
}

/** Item que cobre uma leitura sensível (abrir documento, exportar arquivo), ou ''. */
export function detalheDaLeitura(segmentos: string[]): string {
  const [recurso, id, acao] = segmentos
  if (recurso === 'admissoes' && id && acao === 'arquivos') return 'contratacao/documentos'
  if (recurso === 'ponto') {
    if (id === 'afd' || id === 'aej') return 'controle-ponto/exportar'
    if (id === 'integridade' || id === 'hora-legal') return 'controle-ponto/integridade'
    if (id === 'comprovantes') return 'controle-ponto/comprovantes'
    if (id === 'programa-leitor') return 'controle-ponto/leitor'
  }
  return ''
}

/**
 * Item do Controle de ponto que cobre a gravação, ou ''. Ficam de fora (conferidos na própria rota,
 * que sabe o que mudou): PUT /ponto/config, por grupo de campos, e POST /registros-ponto/ajustar,
 * que separa marcação de abono.
 */
function detalheDoPonto(metodo: string, segmentos: string[]): string {
  const [recurso, id, acao, extra] = segmentos
  if (recurso !== 'ponto') return ''
  if (id === 'chave-leitor') return 'controle-ponto/leitor'
  if (id === 'digitais') return metodo === 'DELETE' ? 'controle-ponto/digitais-excluir' : 'controle-ponto/digitais-cadastrar'
  if (id === 'celulares') {
    if (acao === 'ativacoes') return 'controle-ponto/celular-link'
    return metodo === 'DELETE' && acao && !extra ? 'controle-ponto/celular-remover' : ''
  }
  return ''
}

export function detalheDaRota(metodo: string, segmentos: string[], corpo: Record<string, unknown> = {}): string {
  const [recurso, id, acao, extra] = segmentos
  if (metodo === 'GET') return detalheDaLeitura(segmentos)
  const area = areaDeConfiguracao(segmentos)
  if (area) return area
  if (SALARIOS_POR_RECURSO[recurso]) return SALARIOS_POR_RECURSO[recurso]
  const ponto = detalheDoPonto(metodo, segmentos)
  if (ponto) return ponto
  if (recurso === 'conciliacao-bancaria') {
    if (id === 'extratos') return 'conciliacao-bancaria/importar-extrato'
    if (id === 'conciliacoes') return extra === 'desvincular' ? 'conciliacao-bancaria/desfazer' : 'conciliacao-bancaria/conciliar'
    if (id === 'lancamentos') return 'conciliacao-bancaria/lancar'
    return ''
  }
  if (metodo !== 'POST') {
    if (recurso === 'logistica' && id === 'pedidos' && extra === 'agendamento') return 'entregas/agendar'
    return ''
  }
  const entrada = detalheDaEntrada(segmentos, corpo)
  if (entrada) return entrada
  if (recurso === 'notas-fiscais' && id === 'de-pedido') return 'emissao-nf/gerar'
  if (recurso === 'notas-fiscais' && id && acao === 'transmitir') return 'emissao-nf/transmitir'
  if (recurso === 'boletos' && id && acao === 'emitir') return 'contas-a-receber/boleto-emitir'
  if (recurso === 'boletos' && id && acao === 'cancelar') return 'contas-a-receber/boleto-cancelar'
  if (recurso === 'logistica' && id === 'pedidos' && extra === 'entregue') return 'entregas/confirmar'
  if (recurso === 'devolucoes-venda' && id && acao === 'bipar') return 'confirmar-devolucao/conferir'
  if (recurso === 'devolucoes-venda' && id && acao === 'qualidade') return 'confirmar-devolucao/qualidade'
  if (recurso === 'devolucoes-venda' && id && acao === 'receber') return 'confirmar-devolucao/baixa'
  if (recurso === 'admissoes' && (id === 'gerar-link' || acao === 'novo-link')) return 'contratacao/gerar-link'
  if (recurso === 'admissoes' && id && acao === 'concluir') return 'contratacao/aprovar'
  if (recurso === 'contracheques' && id === 'gerar') return 'contra-cheques/gerar'
  if (recurso === 'contracheques' && id && (acao === 'fechar' || acao === 'reabrir')) return `contra-cheques/${acao}`
  if (recurso === 'orcamentos' && id && acao === 'finalizar') return 'orcamentos/finalizar'
  if (recurso === 'orcamentos' && id && acao === 'reabrir') return 'orcamentos/reabrir'
  if (recurso === 'orcamentos' && id && acao === 'link-cliente') return 'orcamentos/enviar'
  if (recurso === 'pedidos-venda' && id && acao === 'saida-estoque') return 'pedidos-venda/saida-estoque'
  if (recurso === 'notas-fiscais' && id && acao === 'cancelar') return 'emissao-nf/cancelar'
  if (recurso === 'sugestao-compras' && id === 'pedido') return 'sugestao-compras/gerar-pedido'
  if ((recurso === 'contas-a-pagar' || recurso === 'contas-a-receber') && id === 'baixas') {
    return `${recurso}/${extra === 'cancelar' ? 'estornar' : 'baixar'}`
  }
  return ''
}

// ─── Ações irreversíveis ─────────────────────────────────────────────────────

/**
 * Ações que pedem a senha de quem faz (cabeçalho X-Confirmacao-Senha), até para o Administrador:
 * cancelar nota fiscal, registrar devolução, dar baixa na devolução (logística), estornar baixa
 * e excluir conta a pagar/receber.
 * Devolve a descrição da ação, ou '' quando não precisa.
 */
export function exigeConfirmacaoSenha(metodo: string, segmentos: string[]): string {
  const [recurso, id, acao, extra] = segmentos
  if (metodo === 'POST' && recurso === 'notas-fiscais' && id && acao === 'cancelar' && !extra) return 'cancelar a nota fiscal'
  if (metodo === 'POST' && recurso === 'devolucoes-venda' && !id) return 'registrar a devolução'
  if (metodo === 'POST' && recurso === 'devolucoes-venda' && id && acao === 'receber' && !extra) return 'dar baixa na devolução'
  if (
    metodo === 'POST' &&
    (recurso === 'contas-a-pagar' || recurso === 'contas-a-receber') &&
    id === 'baixas' &&
    !!acao &&
    extra === 'cancelar'
  ) {
    return 'cancelar a baixa'
  }
  if (metodo === 'DELETE' && (recurso === 'contas-a-pagar' || recurso === 'contas-a-receber') && id && !acao) return 'excluir a conta'
  if (metodo === 'POST' && recurso === 'configuracoes' && id === 'homologacao' && !extra) {
    if (acao === 'ligar') return 'ligar o modo homologação'
    if (acao === 'encerrar') return 'encerrar a homologação e apagar os dados de teste'
  }
  return ''
}

// ─── Escalada de acesso ──────────────────────────────────────────────────────

type AcessoPessoaComparavel = { habilitado?: boolean; paginasExtras?: string[]; permissoesExtras?: string[]; detalhado?: boolean } | null | undefined
type AcessoCargoComparavel = (AcessoGravado & { administrador?: boolean }) | null | undefined

const mesmaLista = (a: string[] = [], b: string[] = []) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|')

/**
 * Só o Administrador muda acesso ao sistema. Para quem não é admin, recusa quando
 * o corpo altera o cargo, o acesso ou a senha de alguém (ou o acesso de um cargo).
 */
export function alteraAcesso(
  recurso: string,
  corpo: Record<string, unknown>,
  existente: Record<string, unknown> | undefined
): boolean {
  if (recurso === 'funcionarios') {
    if (typeof corpo.senhaNova === 'string' && corpo.senhaNova) return true
    const novo = corpo.acesso as AcessoPessoaComparavel
    const atual = existente?.acesso as AcessoPessoaComparavel
    // Mandar o acesso vazio também é tirar o acesso.
    if ('acesso' in corpo && !novo && atual?.habilitado) return true
    if (!existente) return !!novo?.habilitado
    if ('cargoId' in corpo && (corpo.cargoId ?? null) !== (existente.cargoId ?? null)) return true
    if (novo) {
      if (!!novo.habilitado !== !!atual?.habilitado) return true
      // Sem "detalhado", as telas extras voltam a valer inteiras: é aumento de acesso.
      // (Sem o campo no corpo conta como desligado: o acesso é gravado inteiro.)
      if (!!novo.detalhado !== !!atual?.detalhado) return true
      if (!mesmaLista(novo.paginasExtras, atual?.paginasExtras)) return true
      if (!mesmaLista(novo.permissoesExtras, atual?.permissoesExtras)) return true
    }
    return false
  }
  if (recurso === 'cargos') {
    // Limite de desconto também é acesso: quem não é admin não aumenta o próprio limite.
    if ('descontoMaximo' in corpo) {
      const novoLimite = corpo.descontoMaximo ?? null
      if (existente ? novoLimite !== (existente.descontoMaximo ?? null) : novoLimite !== null) return true
    }
    // Limites de valor e escopo de dados também são acesso (lib/regras-cargo).
    // Cargo novo nasce sem permissões quando quem cria não é admin: limites não dão acesso a nada,
    // e o escopo só conta se fugir do padrão para aquele nome (vendedor = só os meus).
    if ('limites' in corpo && existente) {
      if (JSON.stringify(normalizarLimites(corpo.limites)) !== JSON.stringify(normalizarLimites(existente.limites))) return true
    }
    if ('escopo' in corpo) {
      const novo = normalizarEscopo(corpo.escopo)
      const referencia = existente ?? { nome: corpo.nome }
      if (JSON.stringify(novo) !== JSON.stringify(escopoCompletoDoCargo(referencia as Parameters<typeof escopoCompletoDoCargo>[0]))) return true
    }
    const novo = corpo.acesso as AcessoCargoComparavel
    const atual = existente?.acesso as AcessoCargoComparavel
    if (!novo) return 'acesso' in corpo && !!atual && (!!atual.administrador || permitidasDoCargo(atual).length > 0)
    // Compara a lista do que é permitido (formato novo ou antigo, convertido).
    if (!existente) return !!novo.administrador || permitidasDoCargo(novo).length > 0
    return !!novo.administrador !== !!atual?.administrador || !mesmaLista(permitidasDoCargo(novo), permitidasDoCargo(atual))
  }
  return false
}
