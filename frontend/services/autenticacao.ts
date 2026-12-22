import { clienteHttp } from '@/services/api'
import { paginasParaInicio } from '@/lib/tela-inicial'
import type { PerfilDoUsuario } from '@/types/sessao'

export const CAMINHO_INICIO = '/inicio'

export async function buscarPerfilDoUsuario(): Promise<PerfilDoUsuario> {
  const { data } = await clienteHttp.get<PerfilDoUsuario>('/auth/me')
  return data
}

export const CAMINHO_PENDENCIAS = '/pendencias'

/**
 * Primeira tela depois do login: a escolhida no cargo, se a pessoa tiver acesso a ela.
 * Sem escolha, Pendências (o que a pessoa tem a fazer agora).
 * Quem não tem essa tela no cargo cai na primeira tela que o cargo libera.
 */
export function resolverRotaAposLogin(perfil: PerfilDoUsuario): string {
  const escolhida = perfil.telaInicial && paginasParaInicio(perfil.paginasPermitidas).find((pagina) => pagina.chave === perfil.telaInicial)
  if (escolhida) return escolhida.caminho

  if (perfil.ehAdmin || perfil.paginasPermitidas.some((pagina) => pagina.chave === 'pendencias')) {
    return CAMINHO_PENDENCIAS
  }

  if (perfil.paginasPermitidas.length > 0) {
    return perfil.paginasPermitidas[0].caminho
  }

  return CAMINHO_INICIO
}

export function usuarioPossuiAcessoAPagina(
  perfil: PerfilDoUsuario | null,
  chaveDaPagina: string
): boolean {
  if (!perfil) return false
  return perfil.paginasPermitidas.some((pagina) => pagina.chave === chaveDaPagina)
}
