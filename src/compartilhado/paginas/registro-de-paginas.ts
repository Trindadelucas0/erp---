/**
 * Registro central de páginas do frontend.
 * Ao criar nova rota no Next.js, adicionar em PAGINAS_VINCULAVEIS.
 */
import {
  PAPEIS_MENU_EXPLICITO,
  papelUsaMenuExplicito,
} from '../permissoes/registro-de-permissoes.js'

export type PaginaDoSistema = {
  chave: string
  caminho: string
  rotulo: string
  modulo?: string
  /** Se false, não aparece no menu lateral (acesso via outra tela). Default true. */
  exibirNoMenu?: boolean
}

/** Páginas que o admin pode vincular a usuários comuns. */
export const PAGINAS_VINCULAVEIS: readonly PaginaDoSistema[] = [
  { chave: 'dashboard', caminho: '/dashboard', rotulo: 'Dashboard', modulo: 'dashboard-erp' },
  { chave: 'relatorio-vendas', caminho: '/relatorios/vendas', rotulo: 'Relatório de vendas', modulo: 'relatorio-vendas' },
  { chave: 'comissao-vendas', caminho: '/relatorios/comissao', rotulo: 'Comissão de vendas', modulo: 'comissao-vendas' },
  { chave: 'devolucoes-venda', caminho: '/devolucoes-venda', rotulo: 'Devoluções de venda', modulo: 'devolucao-venda' },
  { chave: 'confirmar-devolucao', caminho: '/confirmar-devolucao', rotulo: 'Confirmar devolução', modulo: 'conferir-devolucao' },
  { chave: 'contratacao', caminho: '/pessoas/contratacao', rotulo: 'Contratação', modulo: 'admissao-rh' },
  { chave: 'controle-ponto', caminho: '/pessoas/controle-ponto', rotulo: 'Controle de ponto', modulo: 'ponto' },
  { chave: 'ferias', caminho: '/pessoas/ferias', rotulo: 'Férias', modulo: 'beneficios-rh' },
  { chave: 'vale-transporte', caminho: '/pessoas/vale-transporte', rotulo: 'Vale-transporte', modulo: 'beneficios-rh' },
  { chave: 'salarios-rh', caminho: '/pessoas/salarios', rotulo: 'Salários', modulo: 'salarios-rh' },
  { chave: 'contracheques-rh', caminho: '/pessoas/contra-cheques', rotulo: 'Contracheques', modulo: 'contracheques-rh' },
  { chave: 'emissao-fiscal', caminho: '/notas-fiscais/emissao', rotulo: 'Emissão de NF-e', modulo: 'fiscal-emissao' },
  { chave: 'nota-fiscal-manual', caminho: '/notas-fiscais/manual', rotulo: 'Nota fiscal manual', modulo: 'fiscal-emissao' },
  { chave: 'apuracao-fiscal', caminho: '/notas-fiscais/apuracao', rotulo: 'Apuração fiscal', modulo: 'fiscal-emissao' },
  {
    chave: 'cadastros',
    caminho: '/cadastros',
    rotulo: 'Empresas',
    modulo: 'cadastros',
  },
  {
    chave: 'clientes',
    caminho: '/clientes',
    rotulo: 'Clientes',
    modulo: 'clientes',
  },
  {
    chave: 'fornecedores',
    caminho: '/fornecedores',
    rotulo: 'Fornecedores',
    modulo: 'fornecedores',
  },
  {
    chave: 'transportadoras',
    caminho: '/transportadoras',
    rotulo: 'Transportadoras',
    modulo: 'transportadoras',
  },
  {
    chave: 'produtos',
    caminho: '/produtos',
    rotulo: 'Produtos',
    modulo: 'produtos',
  },
  {
    chave: 'orcamentos',
    caminho: '/orcamentos',
    rotulo: 'Orçamentos',
    modulo: 'vendas',
  },
  {
    chave: 'pedidos-venda',
    caminho: '/pedidos-venda',
    rotulo: 'Pedidos de venda',
    modulo: 'vendas',
  },
  {
    chave: 'receber-pagamento',
    caminho: '/receber-pagamento',
    rotulo: 'Receber pagamento',
    modulo: 'vendas',
  },
  { chave: 'vida-cliente', caminho: '/vida-cliente', rotulo: 'Vida do cliente', modulo: 'vendas' },
  {
    chave: 'pedidos-compra',
    caminho: '/pedidos-compra',
    rotulo: 'Pedidos de Compra',
    modulo: 'compras',
  },
  {
    chave: 'sugestao-compras',
    caminho: '/sugestao-compras',
    rotulo: 'Sugestão de compras',
    modulo: 'compras',
  },
  {
    chave: 'entrada-notas',
    caminho: '/entrada-notas',
    rotulo: 'Entrada de Notas',
    modulo: 'compras',
  },
  {
    chave: 'contagens',
    caminho: '/contagens',
    rotulo: 'Contagens de entrada',
    modulo: 'compras',
  },
  {
    chave: 'auditoria-entradas',
    caminho: '/auditoria-entradas',
    rotulo: 'Auditoria de entradas',
    modulo: 'compras',
  },
  { chave: 'vida-fornecedor', caminho: '/vida-fornecedor', rotulo: 'Vida do fornecedor', modulo: 'compras' },
  {
    chave: 'estoque',
    caminho: '/estoque',
    rotulo: 'Estoque',
    modulo: 'estoque',
  },
  {
    chave: 'relatorio-estoque',
    caminho: '/relatorios/estoque',
    rotulo: 'Relatório de estoque',
    modulo: 'estoque',
  },
  {
    chave: 'jornadas',
    caminho: '/pessoas/jornadas',
    rotulo: 'Jornadas',
    modulo: 'pessoas',
  },
  {
    chave: 'cargos',
    caminho: '/pessoas/cargos',
    rotulo: 'Cargos',
    modulo: 'pessoas',
  },
  {
    chave: 'funcionarios',
    caminho: '/funcionarios',
    rotulo: 'Funcionários',
    modulo: 'pessoas',
  },
  {
    chave: 'desempenho',
    caminho: '/pessoas/desempenho',
    rotulo: 'Desempenho',
    modulo: 'pessoas',
  },
  {
    chave: 'feriados',
    caminho: '/pessoas/feriados',
    rotulo: 'Feriados',
    modulo: 'pessoas',
  },
  {
    chave: 'entregas',
    caminho: '/entregas',
    rotulo: 'Entregas',
    modulo: 'expedicao',
  },
  {
    chave: 'totem-retirada',
    caminho: '/totem-retirada',
    rotulo: 'Totem de retirada',
    modulo: 'retirada',
  },
  {
    chave: 'saldos-endereco',
    caminho: '/saldos-endereco',
    rotulo: 'Saldo por endereço',
    modulo: 'estoque',
  },
  {
    chave: 'enderecos-wms',
    caminho: '/enderecos-wms',
    rotulo: 'Endereços WMS',
    modulo: 'estoque',
  },
  {
    chave: 'requisicoes',
    caminho: '/requisicoes',
    rotulo: 'Requisições',
    modulo: 'estoque',
  },
  {
    chave: 'guardar-mercadorias',
    caminho: '/guardar-mercadorias',
    rotulo: 'Guardar mercadorias',
    modulo: 'estoque',
  },
  {
    chave: 'separacao',
    caminho: '/separacao',
    rotulo: 'Separação de pedidos',
    modulo: 'estoque',
  },
  { chave: 'separacao-missao', caminho: '/separacao/missao', rotulo: 'Minha missão', modulo: 'missoes' },
  { chave: 'separacao-conferencia', caminho: '/separacao/conferencia', rotulo: 'Conferência de separação', modulo: 'conferencia-wms' },
  { chave: 'separacao-indicadores', caminho: '/separacao/indicadores', rotulo: 'Indicadores de separação', modulo: 'indicadores-wms' },
  {
    chave: 'estrutura-wms',
    caminho: '/configuracoes?aba=logistica&secao=estrutura',
    rotulo: 'Estrutura WMS',
    modulo: 'estoque',
    exibirNoMenu: false,
  },
  {
    chave: 'contas',
    caminho: '/configuracoes?aba=financeiro&secao=contas',
    rotulo: 'Contas',
    modulo: 'financeiro',
    exibirNoMenu: false,
  },
  {
    chave: 'contas-a-pagar',
    caminho: '/contas-a-pagar',
    rotulo: 'Contas a Pagar',
    modulo: 'financeiro',
  },
  {
    chave: 'contas-a-receber',
    caminho: '/contas-a-receber',
    rotulo: 'Contas a Receber',
    modulo: 'financeiro',
  },
  {
    chave: 'fluxo-de-caixa',
    caminho: '/fluxo-de-caixa',
    rotulo: 'Fluxo de caixa',
    modulo: 'financeiro',
  },
  {
    chave: 'conciliacao-bancaria',
    caminho: '/conciliacao-bancaria',
    rotulo: 'Conciliação bancária',
    modulo: 'financeiro',
  },
  {
    chave: 'movimentacoes-financeiras',
    caminho: '/movimentacoes-financeiras',
    rotulo: 'Movimentações',
    modulo: 'financeiro',
  },
  {
    chave: 'extratos-bancarios',
    caminho: '/extratos-bancarios',
    rotulo: 'Extratos',
    modulo: 'financeiro',
  },
  {
    chave: 'relatorio-dre',
    caminho: '/relatorios/dre',
    rotulo: 'DRE',
    modulo: 'financeiro',
  },
  {
    chave: 'pendencias',
    caminho: '/pendencias',
    rotulo: 'Pendências',
  },
  {
    chave: 'configuracoes',
    caminho: '/configuracoes',
    rotulo: 'Configurações',
    modulo: 'configuracoes',
  },
  /** Parâmetros — acesso via Configurações; mantidos para permissão/vínculo legado. */
  {
    chave: 'planos-financeiros',
    caminho: '/configuracoes?aba=financeiro',
    rotulo: 'Planos Financeiros',
    modulo: 'financeiro',
    exibirNoMenu: false,
  },
  {
    chave: 'cfops',
    caminho: '/configuracoes?aba=fiscal&secao=cfop',
    rotulo: 'CFOP',
    modulo: 'financeiro',
    exibirNoMenu: false,
  },
]

/** Páginas exclusivas do administrador (não aparecem no formulário de vínculo). */
export const PAGINAS_PONTO_PROPRIO: readonly PaginaDoSistema[] = [
  { chave: 'terminal-ponto', caminho: '/terminal-ponto', rotulo: 'Terminal de ponto' },
  { chave: 'comprovante-ponto', caminho: '/comprovante-ponto', rotulo: 'Meus comprovantes de ponto' },
]

export const PAGINAS_SOMENTE_ADMIN: readonly PaginaDoSistema[] = [
  { chave: 'aprovacoes-pendentes', caminho: '/aprovacoes-pendentes', rotulo: 'Aprovações pendentes' },
  {
    chave: 'usuarios',
    caminho: '/configuracoes?aba=geral&secao=usuarios',
    rotulo: 'Usuários',
    exibirNoMenu: false,
  },
  {
    chave: 'papeis',
    caminho: '/configuracoes?aba=geral&secao=papeis',
    rotulo: 'Papéis',
    exibirNoMenu: false,
  },
  { chave: 'auditoria', caminho: '/auditoria', rotulo: 'Auditoria' },
  { chave: 'clientes-aprovacao', caminho: '/clientes/aprovacao', rotulo: 'Aprovação de clientes' },
  { chave: 'configuracoes', caminho: '/configuracoes', rotulo: 'Configurações' },
]

/** Rota de fallback para usuários sem páginas liberadas. */
export const CAMINHO_INICIO = '/inicio'

/** Chaves de menu por papel com lista explícita (ver `PAPEIS_MENU_EXPLICITO`). */
export const PAGINAS_PADRAO_POR_PAPEL_MENU: Record<
  (typeof PAPEIS_MENU_EXPLICITO)[number],
  readonly string[]
> = {
  comprador: ['pedidos-compra', 'sugestao-compras', 'entrada-notas'],
  administrativo: ['entrada-notas'],
  logistica: [
    'contagens',
    'estoque',
    'enderecos-wms',
    'requisicoes',
    'guardar-mercadorias',
    'separacao',
  ],
}

export type PapelDoUsuarioParaMenu = {
  nome: string
}

export function listarPaginasVinculaveis(): PaginaDoSistema[] {
  return PAGINAS_VINCULAVEIS.filter(
    (pagina) => pagina.exibirNoMenu !== false || pagina.chave === 'contas'
  )
}

export function paginaVinculavelExiste(chave: string): boolean {
  return PAGINAS_VINCULAVEIS.some((pagina) => pagina.chave === chave)
}

export function resolverPaginaPorChave(
  chave: string
): PaginaDoSistema | undefined {
  return [...PAGINAS_VINCULAVEIS, ...PAGINAS_SOMENTE_ADMIN].find(
    (pagina) => pagina.chave === chave
  )
}

export function usuarioEhAdmin(
  papeis: { role: { name: string } }[]
): boolean {
  return papeis.some((item) => item.role.name === 'admin')
}

function filtrarParaSessao(paginas: PaginaDoSistema[]): PaginaDoSistema[] {
  const vistas = new Map<string, PaginaDoSistema>()
  for (const pagina of paginas) {
    // Contas mantém a autorização legada; o menu a apresenta dentro de Configurações.
    if (pagina.exibirNoMenu === false && pagina.chave !== 'contas') continue
    if (!vistas.has(pagina.chave)) {
      vistas.set(pagina.chave, pagina)
    }
  }
  return [...vistas.values()]
}

export function montarPaginasPermitidasParaUsuario(
  ehAdmin: boolean,
  chavesPaginasDosPapeis: string[]
): PaginaDoSistema[] {
  if (ehAdmin) {
    return filtrarParaSessao([...PAGINAS_SOMENTE_ADMIN, ...PAGINAS_VINCULAVEIS])
  }

  const paginasPorChave = new Map<string, PaginaDoSistema>()

  for (const chave of chavesPaginasDosPapeis) {
    const pagina = resolverPaginaPorChave(chave)
    if (pagina) paginasPorChave.set(pagina.chave, pagina)
  }

  if (paginasPorChave.has('requisicoes') && !paginasPorChave.has('separacao')) {
    const separacao = resolverPaginaPorChave('separacao')
    if (separacao) paginasPorChave.set('separacao', separacao)
  }

  return filtrarParaSessao([...paginasPorChave.values()])
}
