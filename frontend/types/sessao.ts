export type PaginaDoSistema = {
  chave: string
  caminho: string
  rotulo: string
}

export type PapelDaSessao = {
  role: { name: string }
}

export type EmpresaDaSessao = {
  company: {
    id: string
    name: string
    cnpj: string
    active: boolean
  }
}

export type UsuarioDaSessao = {
  id: string
  name: string
  email: string
  active: boolean
  cargo?: string
  tema?: 'claro' | 'escuro'
  roles?: PapelDaSessao[]
}

export type PerfilDoUsuario = {
  usuario: UsuarioDaSessao
  ehAdmin: boolean
  paginasPermitidas: PaginaDoSistema[]
  /** Abas permitidas por pageKey; vazio/ausente para admin = todas. */
  abasPorPagina?: Record<string, string[]>
  permissoesEfetivas: string[]
  /** Detalhe por tela: itens bloqueados ("tela/item"). Ver lib/liberacoes. */
  bloqueiosEfetivos?: string[]
  /** Limite de desconto do cargo em % (null = sem limite, só o Administrador; cargo em branco vem 0). */
  descontoMaximo?: number | null
  /** O cargo vê só os próprios orçamentos (o campo "Vendedor" fica travado). */
  soMeusOrcamentos?: boolean
  /** Primeira tela escolhida no cargo; null = padrão do sistema. Ver lib/tela-inicial. */
  telaInicial?: string | null
  empresas: EmpresaDaSessao[]
  /** Jornada que pede o ponto para entrar e a pessoa ainda não bateu hoje: texto do aviso. */
  avisoPonto?: string | null
  /** O sistema está em modo homologação (dados de teste): a faixa de aviso aparece em todas as telas. */
  homologacao?: boolean
}
