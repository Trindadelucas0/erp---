import type { LucideIcon } from 'lucide-react'
import {
  Briefcase,
  Bus,
  Calculator,
  CalendarClock,
  CalendarDays,
  FilePen,
  Clock,
  Plane,
  Receipt,
  TrendingUp,
  UserPlus,
  Wallet,
  Banknote,
  HandCoins,
  Landmark,
  LayoutDashboard,
  Lightbulb,
  Bell,
  Building2,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  Factory,
  FileInput,
  FileText,
  BadgePercent,
  Boxes,
  IdCard,
  MapPin,
  MonitorSmartphone,
  Package,
  PackageCheck,
  ScrollText,
  SearchCheck,
  Tags,
  Settings,
  Shield,
  ShoppingCart,
  Truck,
  Undo2,
  UserCheck,
  UserCog,
  Users,
  Warehouse,
  Gauge,
  Smartphone,
} from 'lucide-react'
import { areaDoCaminho, areasDoMenu } from '@/lib/areas-logistica'
import { TELAS_DO_COLETOR } from '@/lib/funcoes-logistica'
import { PAGINA_MINHA_MISSAO } from '@/lib/tela-inicial'
import type { PaginaDoSistema } from '@/types/sessao'

export type GrupoDoMenu = {
  id: string
  rotulo: string
  chaves: readonly string[]
}

export const GRUPOS_DO_MENU: readonly GrupoDoMenu[] = [
  {
    id: 'cadastros',
    rotulo: 'Cadastros',
    chaves: [
      'clientes',
      'clientes-aprovacao',
      'fornecedores',
      'transportadoras',
      'funcionarios',
      'produtos',
      'cadastros',
    ],
  },
  {
    id: 'vendas',
    rotulo: 'Vendas',
    chaves: ['orcamentos', 'pedidos-venda', 'devolucoes-venda', 'receber-pagamento', 'vida-cliente'],
  },
  {
    id: 'notas-fiscais',
    rotulo: 'Notas Fiscais',
    chaves: ['emissao-nf', 'apuracao-impostos', 'nota-manual'],
  },
  {
    id: 'compras',
    rotulo: 'Compras',
    chaves: ['sugestao-compras', 'pedidos-compra', 'entrada-notas', 'auditoria-entradas', 'precificacao', 'vida-fornecedor'],
  },
  {
    id: 'logistica',
    rotulo: 'Logística',
    chaves: [
      'minha-missao',
      'contagens',
      'estoque',
      'enderecos-wms',
      'saldos-endereco',
      'requisicoes',
      'separacao',
      'indicadores-separacao',
      'entregas',
      'minhas-entregas',
      'totem-retirada',
      'confirmar-devolucao',
      'guardar-mercadorias',
    ],
  },
  {
    id: 'financeiro',
    rotulo: 'Financeiro',
    chaves: [
      'contas-a-pagar',
      'contas-a-receber',
      'fluxo-de-caixa',
      'conciliacao-bancaria',
      'movimentacoes-financeiras',
      'extratos-bancarios',
    ],
  },
  {
    id: 'relatorios',
    rotulo: 'Relatórios',
    chaves: ['dashboard', 'relatorio-vendas', 'relatorio-dre', 'relatorio-comissao', 'relatorio-estoque'],
  },
  {
    id: 'pessoas',
    rotulo: 'Pessoas',
    chaves: [
      'jornadas',
      'feriados',
      'cargos',
      'controle-ponto',
      'contratacao',
      'salarios',
      'vale-transporte',
      'contra-cheques',
      'desempenho',
      'ferias',
    ],
  },
]

/** Telas do grupo Logística (quem tem alguma usa a consulta rápida do coletor). */
export const CHAVES_DA_LOGISTICA: readonly string[] = GRUPOS_DO_MENU.find((g) => g.id === 'logistica')?.chaves ?? []

/**
 * O menu da Logística: as telas do cargo aparecem juntas por área (lib/areas-logistica.ts), com
 * abas dentro. O totem fica em Configurações › Logística › Aparelhos; só o login do balcão, que
 * não abre os Aparelhos, continua com o item dele.
 */
function filhosDaLogistica(porChave: ReadonlyMap<string, PaginaDoSistema>, abreAparelhos: boolean): PaginaDoSistema[] {
  const areas = areasDoMenu([...porChave.values()])
  const [painel] = areas.filter((a) => a.chave === 'area-painel')
  return [
    painel,
    porChave.get(PAGINA_MINHA_MISSAO.chave),
    porChave.get('minhas-entregas'),
    ...areas.filter((a) => a !== painel),
    abreAparelhos ? undefined : porChave.get('totem-retirada'),
  ].filter((pagina): pagina is PaginaDoSistema => Boolean(pagina))
}

export { PAGINA_MINHA_MISSAO }

const CHAVES_AVULSAS = [
  'pendencias',
  'configuracoes',
  'auditoria',
] as const

const ICONES_POR_CHAVE: Record<string, LucideIcon> = {
  cadastros: Building2,
  clientes: Users,
  fornecedores: Factory,
  transportadoras: Truck,
  funcionarios: IdCard,
  produtos: Package,
  orcamentos: FileText,
  'pedidos-venda': ShoppingCart,
  'devolucoes-venda': Undo2,
  'vida-cliente': UserCheck,
  'vida-fornecedor': Factory,
  'confirmar-devolucao': PackageCheck,
  'emissao-nf': FileText,
  'apuracao-impostos': Calculator,
  'nota-manual': FilePen,
  'receber-pagamento': HandCoins,
  'pedidos-compra': ShoppingCart,
  'sugestao-compras': Lightbulb,
  dashboard: LayoutDashboard,
  'relatorio-dre': FileText,
  'relatorio-comissao': BadgePercent,
  'relatorio-vendas': TrendingUp,
  'relatorio-estoque': Boxes,
  'entrada-notas': FileInput,
  contagens: ClipboardCheck,
  'auditoria-entradas': SearchCheck,
  precificacao: Tags,
  estoque: Warehouse,
  'enderecos-wms': MapPin,
  'saldos-endereco': Boxes,
  requisicoes: ClipboardList,
  'minha-missao': Smartphone,
  separacao: PackageCheck,
  'indicadores-separacao': Gauge,
  entregas: Truck,
  'minhas-entregas': Truck,
  'area-painel': Gauge,
  'area-recebimento': PackageCheck,
  'area-pedidos': ShoppingCart,
  'area-estoque': Warehouse,
  'area-indicadores': TrendingUp,
  'totem-retirada': MonitorSmartphone,
  'contas-a-pagar': Banknote,
  'contas-a-receber': CircleDollarSign,
  contas: Landmark,
  'fluxo-de-caixa': CircleDollarSign,
  'conciliacao-bancaria': Landmark,
  'movimentacoes-financeiras': ScrollText,
  'extratos-bancarios': FileText,
  jornadas: CalendarClock,
  feriados: CalendarDays,
  cargos: Briefcase,
  'controle-ponto': Clock,
  contratacao: UserPlus,
  salarios: Wallet,
  'vale-transporte': Bus,
  'contra-cheques': Receipt,
  desempenho: TrendingUp,
  ferias: Plane,
  pendencias: Bell,
  configuracoes: Settings,
  usuarios: UserCog,
  papeis: Shield,
  auditoria: ScrollText,
  'clientes-aprovacao': UserCheck,
}

export type ItemMontadoDoMenu = {
  tipo: 'item'
  pagina: PaginaDoSistema
}

export type GrupoMontadoDoMenu = {
  tipo: 'grupo'
  id: string
  rotulo: string
  filhos: PaginaDoSistema[]
}

export type EntradaDoMenu = ItemMontadoDoMenu | GrupoMontadoDoMenu

export function iconeDaPagina(chave: string): LucideIcon {
  return ICONES_POR_CHAVE[chave] ?? Package
}

export function paginaEstaAtiva(caminhoAtual: string, pagina: PaginaDoSistema): boolean {
  const caminhoBase = pagina.caminho.split('?')[0]
  if (pagina.chave === 'configuracoes') {
    return caminhoAtual === '/configuracoes' || caminhoAtual.startsWith('/configuracoes/')
  }
  if (pagina.chave.startsWith('area-')) return areaDoCaminho(caminhoAtual)?.chave === pagina.chave
  if (caminhoAtual === caminhoBase) return true
  if (caminhoBase !== '/' && caminhoAtual.startsWith(`${caminhoBase}/`)) return true
  return false
}

export function montarEntradasDoMenu(paginas: PaginaDoSistema[], abreAparelhos = false): EntradaDoMenu[] {
  const porChave = new Map(paginas.map((pagina) => [pagina.chave, pagina]))
  if (porChave.has('contas') && !porChave.has('configuracoes')) {
    porChave.set('configuracoes', {
      chave: 'configuracoes',
      caminho: '/configuracoes?aba=financeiro&secao=contas',
      rotulo: 'Configurações',
    })
  }
  if (TELAS_DO_COLETOR.some((tela) => porChave.has(tela))) porChave.set(PAGINA_MINHA_MISSAO.chave, PAGINA_MINHA_MISSAO)
  const usadas = new Set<string>(['contas', ...CHAVES_DA_LOGISTICA])
  const entradas: EntradaDoMenu[] = []

  for (const grupo of GRUPOS_DO_MENU) {
    const filhos =
      grupo.id === 'logistica'
        ? filhosDaLogistica(porChave, abreAparelhos)
        : grupo.chaves.map((chave) => porChave.get(chave)).filter((pagina): pagina is PaginaDoSistema => Boolean(pagina))
    if (filhos.length === 0) continue
    for (const filho of filhos) usadas.add(filho.chave)
    entradas.push({ tipo: 'grupo', id: grupo.id, rotulo: grupo.rotulo, filhos })
  }

  for (const chave of CHAVES_AVULSAS) {
    const pagina = porChave.get(chave)
    if (!pagina || usadas.has(chave)) continue
    usadas.add(chave)
    entradas.push({ tipo: 'item', pagina })
  }

  for (const pagina of paginas) {
    if (usadas.has(pagina.chave)) continue
    entradas.push({ tipo: 'item', pagina })
  }

  return entradas
}
