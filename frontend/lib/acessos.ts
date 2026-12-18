/**
 * Acesso ao sistema: o CARGO define telas e permissões; cada pessoa pode ter
 * acessos EXTRAS individuais. Login pelo CPF. O funcionário é o usuário.
 * Pessoas que não são funcionárias (contador, sócio, suporte) são "externas".
 */

import { acessoComExtras, rotuloLiberacao } from '@/lib/liberacoes'
import { acessoDetalhadoDoCargo, detalhadoDasPermitidas, permitidasDoDetalhado } from '@/lib/permissoes'
import { aplicarExcecoes, excecoesValidas, hojeIso, type ExcecaoAcesso } from '@/lib/excecoes-acesso'

export type AcessoCargo = {
  /** Acesso total ao sistema (todas as telas e permissões). */
  administrador: boolean
  /** Chaves das telas (ver lib/perfil-design-cliente: paginasPermitidas). */
  paginas: string[]
  /** Permissões no formato "modulo:acao", ex.: "clientes:edit". */
  permissoes: string[]
  /**
   * Detalhe por tela (lib/liberacoes): o que está BLOQUEADO, ex.: "pedidos-venda/edit",
   * "produtos/campo:preco-venda". Ausente = nada bloqueado (cargos antigos).
   */
  bloqueios?: string[]
  /**
   * Formato novo (lib/permissoes): lista do que é PERMITIDO ("tela/item"). Quando existe, é a
   * verdade; páginas, permissões e bloqueios são gerados dela na leitura.
   */
  permitidas?: string[]
}

export const ACESSO_CARGO_VAZIO: AcessoCargo = { administrador: false, paginas: [], permissoes: [] }

export type AcessoPessoa = {
  /** Pode entrar no sistema (login pelo CPF). */
  habilitado: boolean
  paginasExtras: string[]
  permissoesExtras: string[]
  /** Login antigo (e-mail ou "admin"), aceito só enquanto a pessoa não tem CPF. */
  loginLegado?: string | null
  /** Gravado pela tela nova: nas telas extras só vale o item cuja chave está em permissoesExtras. */
  detalhado?: boolean
  /** Indica se já existe senha (o hash nunca vem para a tela). */
  temSenha?: boolean
  /** Exceções a mais ou a menos que o cargo, com motivo e validade (lib/excecoes-acesso). */
  excecoes?: ExcecaoAcesso[]
}

export const ACESSO_PESSOA_VAZIO: AcessoPessoa = { habilitado: false, paginasExtras: [], permissoesExtras: [] }

// ─── Catálogo de permissões (o que as telas verificam com usePermissao) ──────

export const ACOES_PERMISSAO = [
  { acao: 'view', rotulo: 'Ver' },
  { acao: 'create', rotulo: 'Criar' },
  { acao: 'edit', rotulo: 'Editar' },
  { acao: 'delete', rotulo: 'Excluir' },
  { acao: 'approve', rotulo: 'Aprovar' },
] as const

export type AcaoPermissao = (typeof ACOES_PERMISSAO)[number]['acao']

export const MODULOS_PERMISSAO: readonly { modulo: string; rotulo: string; acoes: readonly AcaoPermissao[] }[] = [
  { modulo: 'cadastros', rotulo: 'Empresas', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'clientes', rotulo: 'Clientes', acoes: ['view', 'create', 'edit', 'delete', 'approve'] },
  { modulo: 'fornecedores', rotulo: 'Fornecedores', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'transportadoras', rotulo: 'Transportadoras', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'funcionarios', rotulo: 'Funcionários', acoes: ['view', 'create', 'edit'] },
  { modulo: 'produtos', rotulo: 'Produtos', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'vendas', rotulo: 'Vendas (orçamentos e pedidos)', acoes: ['view', 'create', 'edit', 'delete', 'approve'] },
  { modulo: 'compras', rotulo: 'Compras', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'estoque', rotulo: 'Estoque e WMS', acoes: ['view', 'create', 'edit'] },
  { modulo: 'financeiro', rotulo: 'Financeiro', acoes: ['view', 'create', 'edit', 'delete'] },
  { modulo: 'configuracoes', rotulo: 'Configurações', acoes: ['view', 'create', 'edit', 'delete'] },
]

export function chavePermissao(modulo: string, acao: string) {
  return `${modulo}:${acao}`
}

export function rotuloPermissao(chave: string): string {
  if (chave.includes('/')) return rotuloLiberacao(chave)
  const [modulo, acao] = chave.split(':')
  const m = MODULOS_PERMISSAO.find((x) => x.modulo === modulo)
  const a = ACOES_PERMISSAO.find((x) => x.acao === acao)
  return `${m?.rotulo ?? modulo}: ${a?.rotulo ?? acao}`
}

/** Converte permissões antigas ("clientes.ver", "compras.aprovar") para o formato das telas. */
export function converterPermissaoAntiga(chave: string): string[] {
  if (chave.includes(':')) return [chave]
  const [modulo, acao] = chave.split('.')
  if (!modulo || !acao) return []
  const mapa: Record<string, AcaoPermissao[]> = {
    ver: ['view'],
    editar: ['create', 'edit'],
    criar: ['create'],
    excluir: ['delete'],
    aprovar: ['approve'],
  }
  return (mapa[acao] ?? []).map((a) => chavePermissao(modulo, a))
}

// ─── Acesso efetivo ──────────────────────────────────────────────────────────

const unicos = (lista: string[]) => [...new Set(lista.filter(Boolean))]

export function acessoEfetivo(
  cargo: { acesso?: Partial<AcessoCargo> | null } | null | undefined,
  pessoa: { acesso?: Partial<AcessoPessoa> | null },
  hoje: string = hojeIso()
): AcessoCargo {
  const administrador = !!cargo?.acesso?.administrador
  // Cargo no formato novo (lista do permitido) ou antigo: as telas leem páginas, permissões e bloqueios.
  const doCargo = acessoDetalhadoDoCargo(cargo?.acesso)
  const extras = { ...ACESSO_PESSOA_VAZIO, ...(pessoa.acesso ?? {}) }
  const detalhado = acessoComExtras(doCargo, extras, !!extras.detalhado)
  // Exceções que valem hoje (não se aplicam ao Administrador, que já pode tudo).
  if (!administrador && excecoesValidas(extras.excecoes, hoje).length) {
    const comExcecoes = detalhadoDasPermitidas(aplicarExcecoes(permitidasDoDetalhado(detalhado), extras.excecoes, hoje))
    return { administrador, paginas: comExcecoes.paginas, permissoes: comExcecoes.permissoes, bloqueios: comExcecoes.bloqueios }
  }
  return {
    administrador,
    paginas: unicos(detalhado.paginas),
    // As chaves de liberação ("tela/item") dos extras continuam na lista: não atrapalham.
    permissoes: unicos([...doCargo.permissoes, ...extras.permissoesExtras]),
    bloqueios: unicos(detalhado.bloqueios),
  }
}

export type SituacaoAcesso = 'sem_acesso' | 'sem_cpf' | 'sem_senha' | 'desligado' | 'inativo' | 'ativo'

export const ROTULO_SITUACAO_ACESSO: Record<SituacaoAcesso, string> = {
  sem_acesso: 'Sem acesso',
  sem_cpf: 'Falta CPF',
  sem_senha: 'Falta senha',
  desligado: 'Bloqueado (desligado)',
  inativo: 'Bloqueado',
  ativo: 'Entra no sistema',
}

export function situacaoAcesso(
  pessoa: {
    cpf?: string | null
    ativo?: boolean
    dataDesligamento?: string | null
    acesso?: Partial<AcessoPessoa> | null
  },
  hoje: string
): SituacaoAcesso {
  if (!pessoa.acesso?.habilitado) return 'sem_acesso'
  if (pessoa.ativo === false) return 'inativo'
  if (pessoa.dataDesligamento && pessoa.dataDesligamento <= hoje) return 'desligado'
  if (!pessoa.acesso.temSenha) return 'sem_senha'
  if (!String(pessoa.cpf ?? '').replace(/\D/g, '')) return 'sem_cpf'
  return 'ativo'
}

export function validarSenhaNova(senha: string): string {
  if (!senha) return ''
  if (senha.length < 6) return 'A senha precisa ter pelo menos 6 caracteres.'
  return ''
}
