/**
 * Funções da logística (Configurações › Logística › Funções da logística).
 *
 * Cada função cadastrada diz quais atividades a pessoa faz e em que ordem de prioridade.
 * O cargo marca uma ou mais funções (Pessoas › Cargos) e a convocação ativa entrega o trabalho
 * seguindo essa ordem: o que vem primeiro na lista é oferecido antes.
 */

export const ATIVIDADES_LOGISTICA = [
  { valor: 'separacao', rotulo: 'Separação de pedidos', ajuda: 'Missões de separação convocadas no coletor.' },
  { valor: 'contagem_entrada', rotulo: 'Contagem de entrada', ajuda: 'Contar às cegas a mercadoria das notas de compra. O cargo também precisa da tela Contagens de entrada.' },
  { valor: 'armazenagem', rotulo: 'Guarda de mercadoria', ajuda: 'Levar a mercadoria recebida ou devolvida para o endereço.' },
  { valor: 'reposicao', rotulo: 'Reposição de picking', ajuda: 'Abastecer o endereço de separação.' },
  { valor: 'inventario', rotulo: 'Inventário (contagem de endereço)', ajuda: 'Contar o saldo de um endereço.' },
  { valor: 'movimentacao', rotulo: 'Movimentação entre endereços', ajuda: 'Mudar a mercadoria de endereço.' },
  { valor: 'conferencia', rotulo: 'Conferência da separação', ajuda: 'Conferir o que outra pessoa separou. Sem ninguém marcado, o sistema chama quem tem a tela de separação.' },
  { valor: 'carregamento', rotulo: 'Carregamento', ajuda: 'Colocar os volumes da carga no veículo. Sem ninguém marcado, o sistema chama quem separa.' },
  { valor: 'balcao', rotulo: 'Atendente de balcão', ajuda: 'Entregar ao cliente o pedido separado. Sem ninguém marcado, o sistema chama quem cuida das entregas.' },
  { valor: 'devolucao', rotulo: 'Conferência de devolução', ajuda: 'Conferir a mercadoria que o cliente devolveu. O cargo também precisa da tela de devoluções.' },
  { valor: 'entrega', rotulo: 'Entrega (motorista/ajudante)', ajuda: 'Sair com os pedidos para entregar. Não entra na ordem do coletor.' },
] as const

export type AtividadeLogistica = (typeof ATIVIDADES_LOGISTICA)[number]['valor']

const VALORES = ATIVIDADES_LOGISTICA.map((a) => a.valor) as readonly string[]

/** Atividades feitas no coletor (tela Minha missão). A entrega fica fora. */
export const ATIVIDADES_DO_COLETOR: readonly AtividadeLogistica[] = ['separacao', 'contagem_entrada', 'armazenagem', 'reposicao', 'inventario', 'movimentacao']

/** Tarefas do depósito: são requisições (o tipo da requisição é o próprio valor). */
export const ATIVIDADES_DO_DEPOSITO: readonly AtividadeLogistica[] = ['armazenagem', 'reposicao', 'inventario', 'movimentacao']

/**
 * Telas do cargo que dão acesso à Minha missão (o coletor): quem separa, conta entrada ou faz
 * tarefa do depósito recebe o trabalho por ela.
 */
export const TELAS_DO_COLETOR: readonly string[] = ['separacao', 'requisicoes', 'guardar-mercadorias', 'contagens']

export function rotuloAtividade(valor: string): string {
  return ATIVIDADES_LOGISTICA.find((a) => a.valor === valor)?.rotulo ?? valor
}

export type FuncaoLogisticaCadastro = {
  id: string
  nome: string
  descricao: string | null
  ativo: boolean
  /** Função que já vem com o sistema: pode ser alterada, não excluída. */
  fixa: boolean
  /** Atividades em ordem de prioridade (a primeira é a mais prioritária). */
  atividades: AtividadeLogistica[]
}

/** O que vale enquanto ninguém mexeu: igual ao comportamento de antes do cadastro existir. */
export const FUNCOES_LOGISTICA_PADRAO: readonly FuncaoLogisticaCadastro[] = [
  {
    id: 'separacao',
    nome: 'Separação de pedidos',
    descricao: 'Equipe do depósito: separa pedidos e, sem separação, conta entradas e faz as tarefas do depósito.',
    ativo: true,
    fixa: true,
    atividades: ['separacao', 'contagem_entrada', 'armazenagem', 'reposicao', 'inventario', 'movimentacao'],
  },
  { id: 'entrega', nome: 'Entrega (motorista/ajudante)', descricao: 'Sai com os pedidos para entregar.', ativo: true, fixa: true, atividades: ['entrega'] },
]

export type EntradaFuncaoLogistica = { nome?: unknown; descricao?: unknown; ativo?: unknown; atividades?: unknown }

/** Confere e limpa o que veio da tela. */
export function validarFuncaoLogistica(entrada: EntradaFuncaoLogistica): { erro: string } | { dados: Omit<FuncaoLogisticaCadastro, 'id' | 'fixa'> } {
  const nome = String(entrada.nome ?? '').trim()
  if (nome.length < 3) return { erro: 'Informe o nome da função (pelo menos 3 letras).' }
  if (nome.length > 60) return { erro: 'O nome da função pode ter até 60 letras.' }
  const lista = Array.isArray(entrada.atividades) ? entrada.atividades.map(String) : []
  const desconhecida = lista.find((a) => !VALORES.includes(a))
  if (desconhecida) return { erro: `Atividade desconhecida: ${desconhecida}.` }
  const atividades = [...new Set(lista)] as AtividadeLogistica[]
  if (!atividades.length) return { erro: 'Marque pelo menos uma atividade para a função.' }
  const descricao = String(entrada.descricao ?? '').trim().slice(0, 200)
  return { dados: { nome, descricao: descricao || null, ativo: entrada.ativo !== false, atividades } }
}

/**
 * Ordem de prioridade de quem tem várias funções: vale a melhor posição de cada atividade
 * entre as funções; no empate, a função que vem antes no cadastro.
 */
export function juntarAtividades(funcoes: readonly Pick<FuncaoLogisticaCadastro, 'ativo' | 'atividades'>[]): AtividadeLogistica[] {
  const melhor = new Map<AtividadeLogistica, [number, number]>()
  funcoes.forEach((f, ordemFuncao) => {
    if (!f.ativo) return
    f.atividades.forEach((a, posicao) => {
      const atual = melhor.get(a)
      if (!atual || posicao < atual[0]) melhor.set(a, [posicao, ordemFuncao])
    })
  })
  return [...melhor.entries()].sort((x, y) => x[1][0] - y[1][0] || x[1][1] - y[1][1]).map(([a]) => a)
}
