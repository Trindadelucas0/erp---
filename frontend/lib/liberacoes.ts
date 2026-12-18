/**
 * Liberações detalhadas por tela (cargo e pessoa).
 *
 * Três níveis, do mais largo para o mais fino:
 *  1. Tela: abrir ou não (lista `paginas`).
 *  2. Ações da tela: criar, editar, excluir, aprovar — ou só "alterar" nas telas sem módulo.
 *  3. Detalhes da tela: ações especiais (fechar pedido, dar baixa…) e blocos de campos
 *     (preço de venda, endereço…): a pessoa edita a tela, mas não aquele campo.
 *
 * Como fica gravado:
 *  - As permissões por módulo ("vendas:edit") continuam em `permissoes` (é o que as telas e
 *    o servidor já conferiam).
 *  - O detalhe por tela é uma lista de BLOQUEIOS ("pedidos-venda/edit", "produtos/campo:preco-venda").
 *    Sem bloqueio = liberado. Assim os cargos antigos continuam exatamente como estavam e um
 *    item novo do catálogo nunca tira acesso de ninguém sem o Administrador decidir.
 *  - Na pessoa, a mesma chave dentro de `permissoesExtras` libera o que o cargo bloqueia.
 *
 * Só entra no catálogo o que o servidor de fato confere (lib/autorizacao.ts).
 */
import { paginasPermitidas } from '@/lib/perfil-design-cliente'

export type AcaoTela = 'create' | 'edit' | 'delete' | 'approve'

export const ROTULO_ACAO: Record<AcaoTela, string> = {
  create: 'Criar',
  edit: 'Editar',
  delete: 'Excluir',
  approve: 'Aprovar',
}

export type DetalheTela = {
  /** Sufixo da chave: "finalizar", "campo:preco-venda"… */
  chave: string
  rotulo: string
  tipo: 'acao' | 'campo'
  /** Explicação curta mostrada embaixo do rótulo. */
  ajuda?: string
  /** Ação da tela sem a qual o detalhe não faz sentido (aparece travado). Padrão: 'edit' nos campos. */
  depende?: AcaoTela
  /** Começa desligado ao abrir a tela: só quem o Administrador liberar (ex.: turno do caixa). */
  comecaBloqueado?: boolean
}

export type TelaCatalogo = {
  chave: string
  rotulo: string
  /** Módulo de permissão ("vendas"); sem módulo, gravar depende só de abrir a tela. */
  modulo?: string
  acoes: readonly AcaoTela[]
  /** Rótulo próprio de uma ação nesta tela (ex.: "Receber" no lugar de "Criar"). */
  rotulosAcao?: Partial<Record<AcaoTela, string>>
  detalhes: readonly DetalheTela[]
}

type Meta = Omit<TelaCatalogo, 'chave' | 'rotulo' | 'detalhes'> & { detalhes?: readonly DetalheTela[] }

const CRUD: readonly AcaoTela[] = ['create', 'edit', 'delete']
const ALTERAR: readonly AcaoTela[] = ['edit']
const ROTULO_ALTERAR = { edit: 'Alterar (lançar, gravar, excluir)' } as const

const campo = (chave: string, rotulo: string, ajuda?: string): DetalheTela => ({
  chave: `campo:${chave}`,
  rotulo,
  tipo: 'campo',
  ajuda,
  depende: 'edit',
})
const acao = (chave: string, rotulo: string, ajuda?: string, depende?: AcaoTela): DetalheTela => ({
  chave,
  rotulo,
  tipo: 'acao',
  ajuda,
  depende,
})

/** O que cada tela tem além de "abrir". Tela fora daqui só tem "abrir" (consulta). */
const META: Record<string, Meta> = {
  // Cadastros
  cadastros: { modulo: 'cadastros', acoes: CRUD },
  clientes: {
    modulo: 'clientes',
    acoes: ['create', 'edit', 'delete', 'approve'],
    detalhes: [
      campo('contato', 'Contatos (e-mail, telefone, WhatsApp)', 'Vale para clientes já cadastrados.'),
      campo('endereco', 'Endereços', 'Vale para clientes já cadastrados.'),
      campo('comissao', 'Marcar se o cliente calcula comissão'),
    ],
  },
  'clientes-aprovacao': { modulo: 'clientes', acoes: ['approve'] },
  fornecedores: { modulo: 'fornecedores', acoes: CRUD },
  transportadoras: { modulo: 'transportadoras', acoes: CRUD },
  funcionarios: { modulo: 'funcionarios', acoes: ['create', 'edit'] },
  produtos: {
    modulo: 'produtos',
    acoes: CRUD,
    detalhes: [
      campo('preco-venda', 'Preço de venda'),
      campo('preco-custo', 'Preço de custo'),
      campo('reposicao', 'Reposição (estoque mínimo, máximo e prazo)'),
      campo('logistica', 'Aba Logística (estoque negativo, código de barras, peso, medidas, múltiplo de venda, endereços)'),
      campo('fiscal', 'Aba Fiscal (NCM e código de origem)'),
    ],
  },
  // Vendas
  orcamentos: {
    modulo: 'vendas',
    acoes: ['create', 'edit', 'delete', 'approve'],
    rotulosAcao: { approve: 'Aprovar (aplicar desconto e fechar pedido)' },
    detalhes: [
      acao('finalizar', 'Fechar pedido', 'Transformar o orçamento em pedido de venda.', 'approve'),
      acao('enviar', 'Enviar ao cliente', 'Gerar o link do orçamento para mandar pelo WhatsApp.'),
      acao('reabrir', 'Reabrir negociação', 'Voltar um orçamento vencido ou recusado para negociação.', 'edit'),
      campo('credito', 'Usar crédito do cliente'),
    ],
  },
  'pedidos-venda': {
    modulo: 'vendas',
    acoes: ['edit', 'approve'],
    rotulosAcao: { approve: 'Aprovar / liberar retirada vencida' },
    detalhes: [acao('saida-estoque', 'Registrar a saída do estoque', 'Entrega no balcão ou saída para entrega.')],
  },
  'devolucoes-venda': { modulo: 'vendas', acoes: ['create', 'edit'], rotulosAcao: { create: 'Registrar devolução' } },
  'receber-pagamento': {
    modulo: 'vendas',
    acoes: ['create'],
    rotulosAcao: { create: 'Receber pagamento' },
    detalhes: [
      {
        ...acao('turno', 'Abrir e fechar o turno do caixa', 'Sem isto, a pessoa não abre o próprio turno e por isso não recebe em dinheiro; as outras formas seguem liberadas.', 'create'),
        comecaBloqueado: true,
      },
    ],
  },
  // Notas fiscais
  'emissao-nf': {
    acoes: ALTERAR,
    rotulosAcao: { edit: 'Emitir e alterar notas' },
    detalhes: [acao('cancelar', 'Cancelar nota fiscal', undefined, 'edit')],
  },
  'nota-manual': { acoes: ALTERAR, rotulosAcao: { edit: 'Gerar nota manual' } },
  'apuracao-impostos': { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  // Compras
  'sugestao-compras': {
    acoes: ALTERAR,
    rotulosAcao: ROTULO_ALTERAR,
    detalhes: [acao('gerar-pedido', 'Gerar pedido de compra pela sugestão', 'Também pede “Criar” em Pedidos de Compra.', 'edit')],
  },
  'pedidos-compra': { modulo: 'compras', acoes: CRUD },
  'entrada-notas': { acoes: ALTERAR, rotulosAcao: { edit: 'Importar, analisar, liberar e decidir notas' } },
  'auditoria-entradas': { acoes: ALTERAR, rotulosAcao: { edit: 'Concluir a auditoria' } },
  // Logística
  estoque: { modulo: 'estoque', acoes: ['create', 'edit'], rotulosAcao: { create: 'Lançar movimentação', edit: 'Ajustar' } },
  'enderecos-wms': { modulo: 'estoque', acoes: ['create', 'edit'] },
  'saldos-endereco': { acoes: ALTERAR, rotulosAcao: { edit: 'Ajustar e inventariar saldo' } },
  requisicoes: { acoes: ALTERAR, rotulosAcao: { edit: 'Criar e executar requisições' } },
  'guardar-mercadorias': { acoes: ALTERAR, rotulosAcao: { edit: 'Guardar (executar)' } },
  contagens: { acoes: ALTERAR, rotulosAcao: { edit: 'Contar a mercadoria que chegou' } },
  separacao: { acoes: ALTERAR, rotulosAcao: { edit: 'Separar e conferir pedidos' } },
  'indicadores-separacao': { acoes: ALTERAR, rotulosAcao: { edit: 'Distribuir e reatribuir missões' } },
  entregas: { acoes: ALTERAR, rotulosAcao: { edit: 'Registrar saída e entrega' } },
  'totem-retirada': { acoes: ALTERAR, rotulosAcao: { edit: 'Pedir a retirada no totem' } },
  'confirmar-devolucao': { acoes: ALTERAR, rotulosAcao: { edit: 'Conferir e dar baixa na devolução' } },
  // Financeiro
  contas: { modulo: 'financeiro', acoes: CRUD },
  'contas-a-pagar': {
    modulo: 'financeiro',
    acoes: CRUD,
    detalhes: [
      acao('baixar', 'Dar baixa (pagar)', undefined, 'edit'),
      acao('estornar', 'Cancelar baixa (estorno)', undefined, 'edit'),
    ],
  },
  'contas-a-receber': {
    modulo: 'financeiro',
    acoes: CRUD,
    detalhes: [
      acao('baixar', 'Dar baixa (receber)', undefined, 'edit'),
      acao('estornar', 'Cancelar baixa (estorno)', undefined, 'edit'),
    ],
  },
  // Pessoas
  jornadas: { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  feriados: { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  cargos: { acoes: ALTERAR, rotulosAcao: { edit: 'Alterar cargos (acessos só o Administrador)' } },
  'controle-ponto': { acoes: ALTERAR, rotulosAcao: { edit: 'Ajustar e lançar ponto' } },
  contratacao: { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  salarios: { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  'vale-transporte': { acoes: ALTERAR, rotulosAcao: ROTULO_ALTERAR },
  'contra-cheques': { acoes: ALTERAR, rotulosAcao: { edit: 'Gerar e alterar contracheques' } },
  desempenho: { acoes: ALTERAR, rotulosAcao: { edit: 'Lançar desempenho' } },
  ferias: { acoes: ALTERAR, rotulosAcao: { edit: 'Programar e alterar férias' } },
  // Sistema
  configuracoes: { modulo: 'configuracoes', acoes: CRUD },
}

export const CATALOGO_TELAS: readonly TelaCatalogo[] = paginasPermitidas.map((p) => {
  const meta = META[p.chave]
  return {
    chave: p.chave,
    rotulo: p.rotulo,
    modulo: meta?.modulo,
    acoes: meta?.acoes ?? [],
    rotulosAcao: meta?.rotulosAcao,
    detalhes: meta?.detalhes ?? [],
  }
})

const POR_CHAVE = new Map(CATALOGO_TELAS.map((t) => [t.chave, t]))

export function telaDoCatalogo(chave: string): TelaCatalogo | undefined {
  return POR_CHAVE.get(chave)
}

export function chaveLiberacao(tela: string, item: string) {
  return `${tela}/${item}`
}

export function rotuloDaAcao(tela: TelaCatalogo, a: AcaoTela) {
  return tela.rotulosAcao?.[a] ?? ROTULO_ACAO[a]
}

/** Todos os itens (ações e detalhes) de uma tela, como sufixos de chave. */
export function itensDaTela(tela: TelaCatalogo): string[] {
  return [...tela.acoes, ...tela.detalhes.map((d) => d.chave)]
}

/** "Produtos: Preço de venda" — para mensagens e auditoria. */
export function rotuloLiberacao(chave: string): string {
  const [telaChave, item] = chave.split('/')
  const tela = POR_CHAVE.get(telaChave)
  if (!tela || !item) return chave
  const detalhe = tela.detalhes.find((d) => d.chave === item)
  const rotulo = detalhe?.rotulo ?? (tela.acoes.includes(item as AcaoTela) ? rotuloDaAcao(tela, item as AcaoTela) : item)
  return `${tela.rotulo}: ${rotulo}`
}

// ─── Acesso em edição (o que a tela de cargo/pessoa manipula) ────────────────

export type AcessoDetalhado = { paginas: string[]; permissoes: string[]; bloqueios: string[] }

const sem = (lista: string[], ...fora: string[]) => lista.filter((x) => !fora.includes(x))
const com = (lista: string[], ...novos: string[]) => [...new Set([...lista, ...novos])]

const ehAcao = (tela: TelaCatalogo, item: string): item is AcaoTela => (tela.acoes as readonly string[]).includes(item)

/** A tela está aberta e o item (ação ou detalhe) está liberado. */
export function itemLiberado(acesso: AcessoDetalhado, tela: TelaCatalogo, item: string): boolean {
  if (!acesso.paginas.includes(tela.chave)) return false
  if (ehAcao(tela, item) && tela.modulo && !acesso.permissoes.includes(`${tela.modulo}:${item}`)) return false
  return !acesso.bloqueios.includes(chaveLiberacao(tela.chave, item))
}

/** Ação da qual o detalhe depende e que está desligada (o detalhe aparece travado), ou null. */
export function dependenciaEmFalta(acesso: AcessoDetalhado, tela: TelaCatalogo, detalhe: DetalheTela): AcaoTela | null {
  const depende = detalhe.depende
  if (!depende || !tela.acoes.includes(depende)) return null
  return itemLiberado(acesso, tela, depende) ? null : depende
}

/** Telas abertas que dividem o mesmo módulo e têm a mesma ação. */
function irmas(acesso: AcessoDetalhado, tela: TelaCatalogo, a: AcaoTela): TelaCatalogo[] {
  if (!tela.modulo) return []
  return CATALOGO_TELAS.filter(
    (t) => t.chave !== tela.chave && t.modulo === tela.modulo && t.acoes.includes(a) && acesso.paginas.includes(t.chave)
  )
}

/** Tira a permissão do módulo quando nenhuma tela aberta usa mais aquela ação. */
function limparModulo(acesso: AcessoDetalhado, modulo: string, a: AcaoTela): AcessoDetalhado {
  const chave = `${modulo}:${a}`
  if (!acesso.permissoes.includes(chave)) return acesso
  const telas = CATALOGO_TELAS.filter((t) => t.modulo === modulo && t.acoes.includes(a) && acesso.paginas.includes(t.chave))
  const alguemUsa = telas.some((t) => !acesso.bloqueios.includes(chaveLiberacao(t.chave, a)))
  if (alguemUsa) return acesso
  return {
    ...acesso,
    permissoes: sem(acesso.permissoes, chave),
    bloqueios: sem(acesso.bloqueios, ...telas.map((t) => chaveLiberacao(t.chave, a))),
  }
}

/** Liga/desliga um item de uma tela aberta. */
export function alternarItem(acesso: AcessoDetalhado, tela: TelaCatalogo, item: string, ligar: boolean): AcessoDetalhado {
  if (!acesso.paginas.includes(tela.chave)) return acesso
  const chave = chaveLiberacao(tela.chave, item)
  if (!ehAcao(tela, item) || !tela.modulo) {
    return { ...acesso, bloqueios: ligar ? sem(acesso.bloqueios, chave) : com(acesso.bloqueios, chave) }
  }
  const doModulo = `${tela.modulo}:${item}`
  if (ligar) {
    // A permissão é do módulo: ao dar para esta tela, as outras telas do módulo que ainda
    // não tinham continuam sem (ganham o bloqueio).
    const jaTinha = acesso.permissoes.includes(doModulo)
    const novosBloqueios = jaTinha ? [] : irmas(acesso, tela, item).map((t) => chaveLiberacao(t.chave, item))
    return {
      ...acesso,
      permissoes: com(acesso.permissoes, doModulo),
      bloqueios: com(sem(acesso.bloqueios, chave), ...novosBloqueios),
    }
  }
  return limparModulo({ ...acesso, bloqueios: com(acesso.bloqueios, chave) }, tela.modulo, item)
}

/**
 * Abre/fecha uma tela. Ao abrir, entra só para consulta (as ações começam desligadas);
 * os detalhes já ficam liberados para quando a ação for ligada.
 */
export function alternarTela(acesso: AcessoDetalhado, tela: TelaCatalogo, ligar: boolean): AcessoDetalhado {
  const aberta = acesso.paginas.includes(tela.chave)
  if (ligar === aberta) return acesso
  if (ligar) {
    return {
      paginas: com(acesso.paginas, tela.chave),
      permissoes: tela.modulo ? com(acesso.permissoes, `${tela.modulo}:view`) : acesso.permissoes,
      bloqueios: com(
        acesso.bloqueios,
        ...tela.acoes.map((a) => chaveLiberacao(tela.chave, a)),
        ...tela.detalhes.filter((d) => d.comecaBloqueado).map((d) => chaveLiberacao(tela.chave, d.chave))
      ),
    }
  }
  let novo: AcessoDetalhado = {
    ...acesso,
    paginas: sem(acesso.paginas, tela.chave),
    bloqueios: acesso.bloqueios.filter((b) => !b.startsWith(`${tela.chave}/`)),
  }
  if (tela.modulo) {
    for (const a of tela.acoes) novo = limparModulo(novo, tela.modulo, a)
    const outraAberta = CATALOGO_TELAS.some((t) => t.modulo === tela.modulo && novo.paginas.includes(t.chave))
    if (!outraAberta) novo = { ...novo, permissoes: sem(novo.permissoes, `${tela.modulo}:view`) }
  }
  return novo
}

/** Liga (ou desliga) tudo de uma tela: abre, todas as ações e todos os detalhes. */
export function alternarTudoDaTela(acesso: AcessoDetalhado, tela: TelaCatalogo, ligar: boolean): AcessoDetalhado {
  if (!ligar) return alternarTela(acesso, tela, false)
  let novo = alternarTela(acesso, tela, true)
  for (const item of itensDaTela(tela)) novo = alternarItem(novo, tela, item, true)
  return novo
}

export type ResumoTela = { aberta: boolean; liberados: number; total: number }

export function resumoDaTela(acesso: AcessoDetalhado, tela: TelaCatalogo): ResumoTela {
  const itens = itensDaTela(tela)
  const aberta = acesso.paginas.includes(tela.chave)
  return { aberta, total: itens.length, liberados: aberta ? itens.filter((i) => itemLiberado(acesso, tela, i)).length : 0 }
}

/** Bloqueios que ainda fazem sentido (tela aberta e item do catálogo); o resto é lixo de gravações antigas. */
export function normalizarBloqueios(acesso: AcessoDetalhado): string[] {
  return [...new Set(acesso.bloqueios)].filter((b) => {
    const [telaChave, item] = b.split('/')
    const tela = POR_CHAVE.get(telaChave)
    return !!tela && !!item && acesso.paginas.includes(telaChave) && itensDaTela(tela).includes(item)
  })
}

// ─── Pessoa: acessos extras sobre o cargo ────────────────────────────────────

export type ExtrasPessoa = { paginasExtras: string[]; permissoesExtras: string[] }

/**
 * Acesso efetivo de quem tem o cargo + os extras da pessoa.
 *  - Tela do cargo: vale o cargo; a chave do item nos extras derruba o bloqueio do cargo.
 *  - Tela extra (só da pessoa): com `detalhado`, só vale o item cuja chave está nos extras;
 *    sem `detalhado` (gravação antiga), a tela extra segue as permissões de módulo, como antes.
 */
export function acessoComExtras(cargo: AcessoDetalhado, extras: ExtrasPessoa, detalhado: boolean): AcessoDetalhado {
  const paginas = com(cargo.paginas, ...extras.paginasExtras)
  const permissoes = com(cargo.permissoes, ...extras.permissoesExtras.filter((p) => p.includes(':') && !p.includes('/')))
  if (!detalhado) {
    return { paginas, permissoes, bloqueios: cargo.bloqueios.filter((b) => !extras.permissoesExtras.includes(b)) }
  }
  // Detalhado: cada item vale se o cargo libera ou se a chave dele está nos extras da pessoa.
  // (Uma permissão de módulo extra não "vaza" para as outras telas do cargo.)
  const bloqueios: string[] = []
  for (const chaveTela of paginas) {
    const tela = POR_CHAVE.get(chaveTela)
    if (!tela) continue
    for (const item of itensDaTela(tela)) {
      const chave = chaveLiberacao(chaveTela, item)
      if (!itemLiberado(cargo, tela, item) && !extras.permissoesExtras.includes(chave)) bloqueios.push(chave)
    }
  }
  return { paginas, permissoes, bloqueios }
}

/** Converte o acesso efetivo desejado de volta em extras da pessoa (o que excede o cargo). */
export function extrasAPartirDoEfetivo(cargo: AcessoDetalhado, efetivo: AcessoDetalhado): ExtrasPessoa {
  const paginasExtras = efetivo.paginas.filter((p) => !cargo.paginas.includes(p))
  const permissoesExtras = efetivo.permissoes.filter((p) => !cargo.permissoes.includes(p))
  for (const tela of CATALOGO_TELAS) {
    if (!efetivo.paginas.includes(tela.chave)) continue
    const extra = paginasExtras.includes(tela.chave)
    for (const item of itensDaTela(tela)) {
      const chave = chaveLiberacao(tela.chave, item)
      const liberado = itemLiberado(efetivo, tela, item)
      // Tela extra: grava a chave de cada item liberado. Tela do cargo: só o que o cargo não libera.
      if (liberado && (extra || !itemLiberado(cargo, tela, item))) permissoesExtras.push(chave)
    }
  }
  return { paginasExtras, permissoesExtras: [...new Set(permissoesExtras)] }
}

/** O item já vem liberado pelo cargo (na pessoa aparece marcado e travado). */
export function liberadoPeloCargo(cargo: AcessoDetalhado, tela: TelaCatalogo, item: string): boolean {
  return itemLiberado(cargo, tela, item)
}

// ─── Campos: o que o servidor preserva quando o bloco está bloqueado ─────────

export type BlocoDeCampos = { tela: string; chave: string; props: readonly string[]; soNaEdicao?: boolean }

/** Recurso da API → blocos de campos (propriedades do corpo) que uma liberação controla. */
export const CAMPOS_POR_RECURSO: Record<string, readonly BlocoDeCampos[]> = {
  produtos: [
    { tela: 'produtos', chave: 'campo:preco-venda', props: ['precoVenda'] },
    { tela: 'produtos', chave: 'campo:preco-custo', props: ['precoCusto'] },
    { tela: 'produtos', chave: 'campo:reposicao', props: ['estoqueMinimo', 'estoqueMaximo', 'prazoReposicaoDias'] },
    {
      tela: 'produtos',
      chave: 'campo:logistica',
      props: [
        'permiteEstoqueNegativo',
        'codigoBarras',
        'pesoKg',
        'alturaCm',
        'larguraCm',
        'comprimentoCm',
        'capacidadeEmpilhamento',
        'normaPalete',
        'multiploVenda',
        'permiteVendaFracionada',
        'unidadeEntregaMultiploVenda',
        'embalagensMaster',
        'enderecosEstoque',
      ],
    },
    { tela: 'produtos', chave: 'campo:fiscal', props: ['ncm', 'codigoOrigem'] },
  ],
  clientes: [
    { tela: 'clientes', chave: 'campo:contato', props: ['email', 'telefone', 'celularWhatsapp', 'contatos'], soNaEdicao: true },
    {
      tela: 'clientes',
      chave: 'campo:endereco',
      props: ['cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade', 'estado', 'codigoIbge', 'enderecos'],
      soNaEdicao: true,
    },
    { tela: 'clientes', chave: 'campo:comissao', props: ['calculaComissao'], soNaEdicao: true },
  ],
  orcamentos: [
    { tela: 'orcamentos', chave: 'campo:credito', props: ['creditoUsado'] },
  ],
}

/**
 * Tira do corpo os campos que a pessoa não pode alterar: na edição fica o valor gravado;
 * na criação o campo sai (vale o padrão do sistema). Devolve os rótulos do que foi preservado.
 */
export function preservarCamposBloqueados(
  recurso: string,
  corpo: Record<string, unknown>,
  existente: Record<string, unknown> | undefined,
  bloqueios: readonly string[]
): string[] {
  const preservados: string[] = []
  for (const bloco of CAMPOS_POR_RECURSO[recurso] ?? []) {
    const chave = chaveLiberacao(bloco.tela, bloco.chave)
    if (!bloqueios.includes(chave)) continue
    if (!existente && bloco.soNaEdicao) continue
    let mexeu = false
    for (const prop of bloco.props) {
      if (!(prop in corpo)) continue
      if (existente && prop in existente) corpo[prop] = existente[prop]
      else delete corpo[prop]
      mexeu = true
    }
    if (mexeu) preservados.push(rotuloLiberacao(chave))
  }
  return preservados
}
