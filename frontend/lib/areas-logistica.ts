/**
 * As áreas da Logística no menu: cada uma junta telas que antes tinham item próprio. As telas,
 * os endereços e as permissões do cargo continuam os mesmos; só o caminho até elas mudou.
 * A aba aparece para quem tem a tela, e a área abre na primeira aba que a pessoa tem.
 */
import type { PaginaDoSistema } from '@/types/sessao'

export type AbaDaArea = { id: string; rotulo: string; href: string; chaves: readonly string[] }
export type AreaDaLogistica = {
  chave: string
  rotulo: string
  abas: readonly AbaDaArea[]
  /** Outros endereços que também são desta área (listas de apoio e fichas). */
  tambem?: readonly string[]
}

export const AREAS_DA_LOGISTICA: readonly AreaDaLogistica[] = [
  {
    chave: 'area-painel',
    rotulo: 'Painel',
    abas: [
      { id: 'agora', rotulo: 'Agora', href: '/painel-logistica', chaves: ['indicadores-separacao'] },
      { id: 'tarefas', rotulo: 'Todas as tarefas', href: '/requisicoes', chaves: ['requisicoes'] },
      { id: 'livres', rotulo: 'Tarefas livres', href: '/painel-logistica/tarefas-livres', chaves: ['indicadores-separacao'] },
    ],
    tambem: ['/separacao'],
  },
  {
    chave: 'area-recebimento',
    rotulo: 'Recebimento',
    abas: [
      { id: 'contar', rotulo: 'Contar notas', href: '/contagens', chaves: ['contagens'] },
      { id: 'guardar', rotulo: 'Guardar', href: '/guardar-mercadorias', chaves: ['guardar-mercadorias'] },
      { id: 'devolucoes', rotulo: 'Devoluções de clientes', href: '/confirmar-devolucao', chaves: ['confirmar-devolucao'] },
    ],
  },
  {
    chave: 'area-pedidos',
    rotulo: 'Pedidos',
    abas: [{ id: 'pedidos', rotulo: 'Pedidos', href: '/entregas', chaves: ['entregas'] }],
  },
  {
    chave: 'area-estoque',
    rotulo: 'Estoque e endereços',
    abas: [
      { id: 'saldos', rotulo: 'Onde está', href: '/saldos-endereco', chaves: ['saldos-endereco'] },
      { id: 'enderecos', rotulo: 'Endereços', href: '/enderecos-wms', chaves: ['enderecos-wms'] },
      { id: 'inventario', rotulo: 'Inventário', href: '/saldos-endereco/inventario', chaves: ['saldos-endereco'] },
      { id: 'historico', rotulo: 'Histórico', href: '/estoque', chaves: ['estoque'] },
    ],
  },
  {
    chave: 'area-indicadores',
    rotulo: 'Indicadores',
    abas: [{ id: 'indicadores', rotulo: 'Indicadores', href: '/separacao/indicadores', chaves: ['indicadores-separacao'] }],
  },
]

const dentroDe = (caminho: string, base: string) => caminho === base || caminho.startsWith(`${base}/`)
/** Têm item próprio no menu, embora o endereço comece como o de outra tela. */
const FORA_DO_PAINEL = ['/separacao/missao', '/separacao/indicadores', '/separacao/carregamento']

/** Área dona do endereço aberto (vale o trecho mais específico). */
export function areaDoCaminho(caminho: string): AreaDaLogistica | null {
  let melhor: { area: AreaDaLogistica; tamanho: number } | null = null
  for (const area of AREAS_DA_LOGISTICA) {
    for (const base of [...area.abas.map((a) => a.href), ...(area.tambem ?? [])]) {
      if (!dentroDe(caminho, base) || (base === '/separacao' && FORA_DO_PAINEL.some((f) => dentroDe(caminho, f)))) continue
      if (!melhor || base.length > melhor.tamanho) melhor = { area, tamanho: base.length }
    }
  }
  return melhor?.area ?? null
}

/** A aba que abre este endereço: diz qual tela do cargo ele pede. */
export function abaDoEndereco(href: string): AbaDaArea | null {
  const caminho = href.split(/[?#]/)[0]
  const abas = AREAS_DA_LOGISTICA.flatMap((a) => a.abas).filter((a) => dentroDe(caminho, a.href))
  return abas.sort((a, b) => b.href.length - a.href.length)[0] ?? null
}

export function abasPermitidas(area: AreaDaLogistica, paginas: readonly Pick<PaginaDoSistema, 'chave'>[]): AbaDaArea[] {
  const tem = new Set(paginas.map((p) => p.chave))
  return area.abas.filter((a) => a.chaves.some((c) => tem.has(c)))
}

/** Quem só guarda recebe a guarda pela Minha missão: a lista sozinha não vira item do menu. */
const SO_COM_OUTRA_ABA: readonly string[] = ['guardar']

/** As áreas que a pessoa enxerga, prontas para o menu. */
export function areasDoMenu(paginas: readonly Pick<PaginaDoSistema, 'chave'>[]): PaginaDoSistema[] {
  return AREAS_DA_LOGISTICA.flatMap((area) => {
    const abas = abasPermitidas(area, paginas)
    const primeira = abas.some((a) => !SO_COM_OUTRA_ABA.includes(a.id)) ? abas[0] : undefined
    return primeira ? [{ chave: area.chave, caminho: primeira.href, rotulo: area.rotulo }] : []
  })
}