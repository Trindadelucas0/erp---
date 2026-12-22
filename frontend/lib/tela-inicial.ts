/**
 * Primeira tela que a pessoa vê ao entrar no sistema, escolhida no cargo (Pessoas › Cargos).
 * É só preferência, não dá acesso: vale para quem tem a tela; sem escolha (ou sem acesso a ela), o
 * padrão é Pendências ou, sem essa tela, a primeira que a pessoa tem.
 */
import { TELAS_DO_COLETOR } from '@/lib/funcoes-logistica'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import type { PaginaDoSistema } from '@/types/sessao'

/** Item do menu que não é uma tela do cargo: aparece para quem tem alguma tela do coletor. */
export const PAGINA_MINHA_MISSAO: PaginaDoSistema = { chave: 'minha-missao', caminho: '/separacao/missao', rotulo: 'Minha missão' }

/** Telas que podem ser a primeira, para quem tem estas páginas. */
export function paginasParaInicio(paginas: readonly PaginaDoSistema[]): PaginaDoSistema[] {
  return paginas.some((p) => TELAS_DO_COLETOR.includes(p.chave)) ? [...paginas, PAGINA_MINHA_MISSAO] : [...paginas]
}

const conhecida = (chave: unknown) => paginasParaInicio(paginasPermitidas).find((p) => p.chave === chave)

/** Só chave de tela que existe; o resto vira null (padrão do sistema). */
export const normalizarTelaInicial = (bruto: unknown): string | null => conhecida(bruto)?.chave ?? null

/** "Vendas" e "Estoque" também são nomes de relatório: o relatório leva o nome completo. */
export const rotuloDaPagina = (p: PaginaDoSistema) => (p.chave.startsWith('relatorio-') ? `Relatório: ${p.rotulo}` : p.rotulo)

export function rotuloTelaInicial(chave: string | null | undefined): string {
  const pagina = conhecida(chave)
  return pagina ? rotuloDaPagina(pagina) : 'Padrão do sistema'
}

/** Nome da tela que abre quando o cargo não escolhe nenhuma. */
export function telaPadrao(paginas: readonly PaginaDoSistema[]): string {
  const pagina = paginas.find((p) => p.chave === 'pendencias') ?? paginas[0]
  return pagina ? rotuloDaPagina(pagina) : 'Início'
}
