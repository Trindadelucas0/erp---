/**
 * Notas de serviço tomado (NFS-e do padrão Nacional): vêm sozinhas da Focus e viram conta a pagar depois
 * que alguém confere. Não passam por contagem nem estoque.
 *
 *   GET  /focus-nfe/recebidas/nfses           → configuração da busca (Administrador)
 *   POST /focus-nfe/recebidas/nfses[/buscar]  → liga, escolhe a data, antecipa (Administrador)
 *   GET  /notas-servico                       → notas encontradas (quem tem a tela Contas a pagar)
 *   POST /notas-servico/{id}/lancar           → { vencimento, planoFinanceiroId, confirmarRepetida }
 *   POST /notas-servico/{id}/dispensar        → { motivo }: não vira conta (ex.: já foi lançada à mão), ou o alerta já foi visto
 *   POST /notas-servico/{id}/reabrir          → desfaz o dispensar
 *
 * A conta é do valor líquido; os impostos retidos aparecem à parte e o sistema não cria conta para eles.
 * "Lançada" não fica gravado na nota: vale enquanto existir a conta a pagar dela. Conta cancelada (ou
 * apagada no fim do modo homologação) devolve a nota para a lista.
 */
import { planoEhDespesa, planoEhSubgrupo, type PlanoCatalogo } from '@/lib/plano-financeiro'
import { alterarBanco, colecao, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { novaConta, proximoCodigo } from '@/lib/servidor/financeiro-vendas'
import { criarBusca, erroDoVencimento, falha, type DocumentoDaFocus, type Resposta } from '@/lib/servidor/focus-busca'
import { cnpjDaEmpresa, dataValida } from '@/lib/servidor/focus-notas-recebidas'
import { recorrenciaDaNota, vencimentoDaRecorrencia } from '@/lib/servidor/recorrencias-financeiras'
import { blocos, documento, tag } from '@/lib/servidor/xml-fiscal'

const r2 = (v: number) => Math.round(v * 100) / 100
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

// ─── XML ─────────────────────────────────────────────────────────────────────

export type NfseLida = {
  chave: string
  numero: string
  emitidaEm: string | null
  competencia: string | null
  prestadorNome: string
  prestadorDocumento: string
  tomadorDocumento: string
  descricao: string
  valorServico: number
  /** O que se paga ao prestador, já sem as retenções. */
  valorLiquido: number
  totalRetido: number
  retencoes: { imposto: string; valor: number }[]
}

/** Lê o XML da NFS-e Nacional. null = não é uma NFS-e. */
export function lerXmlNfse(xml: string): NfseLida | null {
  const texto = String(xml ?? '')
  const chave = /<(?:\w+:)?infNFSe[^>]*\bId="NFS(\d+)"/.exec(texto)?.[1]
  if (!chave) return null
  const valor = (nome: string) => Number(tag(texto, nome)) || 0
  // Quem emite costuma ser o prestador, mas a nota também pode ser emitida pelo tomador: vale o grupo do prestador.
  const emitente = blocos(texto, 'emit')[0] ?? ''
  const prestador = blocos(texto, 'prest')[0] ?? ''
  const prestadorDocumento = documento(prestador) || documento(emitente)
  const iss = ['2', '3'].includes(tag(texto, 'tpRetISSQN')) ? valor('vISSQN') : 0
  const retencoes = [
    { imposto: 'ISS', valor: iss },
    { imposto: 'INSS', valor: valor('vRetCP') },
    { imposto: 'IRRF', valor: valor('vRetIRRF') },
    { imposto: 'PIS/COFINS/CSLL', valor: valor('vRetCSLL') },
  ].filter((x) => x.valor > 0)
  const soma = r2(retencoes.reduce((s, x) => s + x.valor, 0))
  const valorServico = valor('vServ')
  const liquidoDaNota = valor('vLiq')
  const totalRetido = r2(valor('vTotalRet') || soma)
  if (totalRetido - soma > 0.009) retencoes.push({ imposto: 'Outras retenções', valor: r2(totalRetido - soma) })
  return {
    chave,
    numero: tag(texto, 'nNFSe'),
    emitidaEm: tag(texto, 'dhEmi') || tag(texto, 'dhProc') || null,
    competencia: tag(texto, 'dCompet') || null,
    prestadorNome: tag(prestador, 'xNome') || (documento(emitente) === prestadorDocumento ? tag(emitente, 'xNome') : ''),
    prestadorDocumento,
    tomadorDocumento: documento(blocos(texto, 'toma')[0] ?? ''),
    descricao: tag(texto, 'xDescServ').slice(0, 2000),
    valorServico,
    valorLiquido: r2(liquidoDaNota || Math.max(0, valorServico - totalRetido)),
    totalRetido,
    retencoes,
  }
}

// ─── Busca ───────────────────────────────────────────────────────────────────

type NotaServico = DocumentoDaFocus<NfseLida> & {
  prestadorNome: string
  prestadorDocumento: string
  valorTotal: number
  dispensada?: { motivo: string; por: string; em: string }
}

const busca = criarBusca<NfseLida>({
  id: 'nfses',
  nome: 'NFS-e',
  recebidos: 'as NFS-e recebidas',
  colecao: 'nfsesFocusRecebidas',
  caminho: '/v2/nfsens_recebidas',
  camposChave: ['chave_nfse'],
  doResumo: (item) => ({
    prestadorNome: String(item.nome_prestador ?? '') || 'Prestador não informado',
    prestadorDocumento: soDigitos(item.documento_prestador),
    valorTotal: Number(item.valor_total) || 0,
  }),
  ler: lerXmlNfse,
  guardarXml: () => true,
})
const notas = (banco: Banco) => busca.doPeriodo(banco) as NotaServico[]

export const buscarNfses = busca.buscar
export const ligarBuscaDeNfses = busca.ligarRelogio

// ─── Situação ────────────────────────────────────────────────────────────────

/** lancar = espera alguém conferir · lendo = falta o XML · fora = não é despesa da empresa ou não vale mais */
export type SituacaoNfse = 'lancar' | 'conferir' | 'lendo' | 'lancada' | 'dispensada' | 'fora'

const contasPorNota = (banco: Banco) => {
  const mapa = new Map<string, Registro>()
  for (const c of colecao(banco, 'contasAPagar')) if (c.origem === 'nfse' && c.status !== 'cancelado') mapa.set(String(c.origemId), c)
  return mapa
}

function classificar(nota: NotaServico, conta: Registro | undefined, cnpjEmpresa: string): { situacao: SituacaoNfse; explicacao: string } {
  const invalida = nota.situacao.startsWith('cancel') ? 'Cancelada pelo prestador.' : nota.situacao.startsWith('subst') ? 'Substituída por outra nota do prestador.' : ''
  // Já vista por alguém (ex.: a conta estava paga e o prestador vai devolver): o alerta sai da lista.
  if (invalida && conta && nota.dispensada) return { situacao: 'fora', explicacao: `${invalida} A conta ${conta.codigo} já foi conferida: ${nota.dispensada.motivo} (${nota.dispensada.por}, ${dataBr(nota.dispensada.em)}).` }
  if (invalida && conta) return { situacao: 'conferir', explicacao: `${invalida} Atenção: a conta a pagar ${conta.codigo} já tinha sido criada. Se ela não é mais devida, o Administrador exclui em Contas a pagar (Editar › Excluir); se já foi paga, estorne antes ou marque como conferida.` }
  if (invalida) return { situacao: 'fora', explicacao: invalida }
  if (conta) return { situacao: 'lancada', explicacao: `Conta a pagar ${conta.codigo}, vencimento ${dataBr(conta.vencimento)}.` }
  if (nota.dispensada) return { situacao: 'dispensada', explicacao: `Não lançar: ${nota.dispensada.motivo} (${nota.dispensada.por}, ${dataBr(nota.dispensada.em)}).` }
  if (!nota.lido) return { situacao: 'lendo', explicacao: 'Esperando o arquivo completo da Focus. O sistema tenta de novo sozinho.' }
  if (nota.lido.tomadorDocumento !== cnpjEmpresa) return { situacao: 'fora', explicacao: 'O serviço não foi tomado por esta empresa.' }
  if (!(nota.lido.valorLiquido > 0)) return { situacao: 'conferir', explicacao: 'A nota está sem valor a pagar. Confira com o prestador; se não houver o que pagar, use Não lançar.' }
  return { situacao: 'lancar', explicacao: '' }
}

const dataBr = (iso: unknown) => String(iso ?? '').slice(0, 10).split('-').reverse().join('/')

const prestadorNoCadastro = (banco: Banco, doc: string) => (doc ? colecao(banco, 'fornecedores').find((f) => soDigitos(f.cnpj ?? f.cpf) === doc) : undefined)

/** Contas do mesmo prestador com o mesmo valor, perto da emissão: pode ser esta despesa, já lançada de outro jeito. */
function parecidas(banco: Banco, nota: NotaServico, lido: NfseLida): Registro[] {
  if (!lido.prestadorDocumento) return []
  const emissao = Date.parse(String(lido.emitidaEm ?? nota.dataEmissao ?? ''))
  return colecao(banco, 'contasAPagar').filter((c) => {
    if (c.status === 'cancelado' || (c.origem === 'nfse' && c.origemId === nota.id)) return false
    if (soDigitos((c.pessoa as { documento?: unknown } | null)?.documento) !== lido.prestadorDocumento) return false
    const valor = Number(c.valorTotal) || 0
    if (Math.abs(valor - lido.valorLiquido) > 0.009 && Math.abs(valor - lido.valorServico) > 0.009) return false
    const dias = Math.abs(Date.parse(String(c.vencimento ?? '')) - emissao) / 86_400_000
    return Number.isNaN(dias) || dias <= 45
  })
}

/** Despesa recorrente que esperava esta nota: já traz o vencimento e o plano. */
function recorrenciaEsperada(banco: Banco, nota: NotaServico, lido: NfseLida, fornecedor?: Registro) {
  if (!fornecedor) return null
  const base = { id: nota.id, fornecedorId: fornecedor.id, emitidaEm: lido.emitidaEm ?? nota.dataEmissao }
  // O valor cadastrado na recorrência pode ser o cheio ou o já sem as retenções.
  return recorrenciaDaNota(banco, { ...base, valorTotal: lido.valorServico } as unknown as Registro) ?? recorrenciaDaNota(banco, { ...base, valorTotal: lido.valorLiquido } as unknown as Registro)
}

const planosDeDespesa = (banco: Banco) =>
  colecao(banco, 'planosFinanceiros').filter((p) => p.ativo !== false && planoEhDespesa(p as unknown as PlanoCatalogo) && planoEhSubgrupo(p as unknown as PlanoCatalogo))

/** O que a tela já traz preenchido para quem confere. */
function sugestao(banco: Banco, nota: NotaServico, lido: NfseLida) {
  const fornecedor = prestadorNoCadastro(banco, lido.prestadorDocumento)
  const achada = recorrenciaEsperada(banco, nota, lido, fornecedor)
  const doCadastro = (fornecedor?.planosFinanceirosIds as string[] | undefined) ?? []
  const planoId = String(achada?.recorrencia.planoFinanceiroId ?? (doCadastro.length === 1 ? doCadastro[0] : ''))
  return {
    vencimento: achada ? vencimentoDaRecorrencia(String(lido.emitidaEm ?? nota.dataEmissao), Number(achada.recorrencia.diaVencimento) || 1) : '',
    planoFinanceiroId: planosDeDespesa(banco).some((p) => p.id === planoId) ? planoId : '',
    recorrencia: achada ? String(achada.recorrencia.descricao ?? '') || 'sem descrição' : null,
    prestadorCadastrado: !!fornecedor,
    parecidas: parecidas(banco, nota, lido)
      .slice(0, 3)
      .map((c) => ({ codigo: String(c.codigo ?? ''), valor: Number(c.valorTotal) || 0, vencimento: String(c.vencimento ?? '').slice(0, 10) })),
  }
}

// ─── Telas ───────────────────────────────────────────────────────────────────

const LIMITE_NA_TELA = 300
const ORDEM: SituacaoNfse[] = ['conferir', 'lancar', 'lendo', 'lancada', 'dispensada', 'fora']

function classificadas(banco: Banco) {
  const contas = contasPorNota(banco)
  const cnpj = cnpjDaEmpresa(banco)
  return notas(banco).map((nota) => ({ nota, conta: contas.get(nota.id), ...classificar(nota, contas.get(nota.id), cnpj) }))
}

function contar(lista: { situacao: SituacaoNfse }[]) {
  const totais = Object.fromEntries(ORDEM.map((s) => [s, 0])) as Record<SituacaoNfse, number>
  for (const x of lista) totais[x.situacao]++
  return totais
}

function listaParaTela(banco: Banco) {
  const lista = classificadas(banco).sort(
    (a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || String(b.nota.dataEmissao ?? '').localeCompare(String(a.nota.dataEmissao ?? ''))
  )
  const { ligada, ultimaEm, erro } = busca.situacao(banco)
  return {
    ligada,
    ultimaEm,
    erro,
    planos: planosDeDespesa(banco).map((p) => ({ id: p.id, codigo: String(p.codigo ?? ''), nome: String(p.nome ?? p.descricao ?? '') })),
    totais: contar(lista),
    notas: lista.slice(0, LIMITE_NA_TELA).map(({ nota, conta, situacao, explicacao }) => ({
      id: nota.id,
      chave: nota.chave,
      numero: nota.lido?.numero ?? '',
      prestadorNome: nota.lido?.prestadorNome || nota.prestadorNome,
      prestadorDocumento: nota.lido?.prestadorDocumento || nota.prestadorDocumento,
      dataEmissao: nota.dataEmissao,
      competencia: nota.lido?.competencia ?? null,
      descricao: nota.lido?.descricao ?? '',
      valorServico: nota.lido?.valorServico ?? nota.valorTotal,
      valorLiquido: nota.lido?.valorLiquido ?? null,
      totalRetido: nota.lido?.totalRetido ?? 0,
      retencoes: nota.lido?.retencoes ?? [],
      situacao,
      explicacao,
      contaCodigo: conta ? String(conta.codigo) : null,
      sugestao: situacao === 'lancar' && nota.lido ? sugestao(banco, nota, nota.lido) : null,
    })),
  }
}

const configParaTela = (banco: Banco) => ({ ...busca.situacao(banco), totais: contar(classificadas(banco)) })

/** Quantas notas esperam alguém conferir (para as Pendências). */
export function notasServicoPendentes(banco: Banco): number {
  if (!Array.isArray(banco.nfsesFocusRecebidas) || !banco.nfsesFocusRecebidas.length) return 0
  const { lancar, conferir } = contar(classificadas(banco))
  return lancar + conferir
}

// ─── Ações ───────────────────────────────────────────────────────────────────

function lancar(banco: Banco, nota: NotaServico, lido: NfseLida, corpo: Record<string, unknown>, quem: string): Resposta {
  const vencimento = String(corpo.vencimento ?? '').trim()
  // A nota pode sair depois do serviço já vencido, mas não por muito tempo.
  const errado = erroDoVencimento(vencimento, lido.emitidaEm ?? nota.dataEmissao, 90)
  if (errado) return falha(errado)
  const planoId = String(corpo.planoFinanceiroId ?? '').trim()
  const plano = planoId ? planosDeDespesa(banco).find((p) => p.id === planoId) : undefined
  if (!plano) return falha('Escolha o plano financeiro (de despesa).')
  const iguais = parecidas(banco, nota, lido)
  if (iguais.length && corpo.confirmarRepetida !== true) {
    return falha(`Já existe a conta ${iguais.map((c) => c.codigo).join(', ')} deste prestador com o mesmo valor. Confira e marque que não é a mesma despesa, ou use Não lançar.`, 409)
  }
  const fornecedor = prestadorNoCadastro(banco, lido.prestadorDocumento)
  const achada = recorrenciaEsperada(banco, nota, lido, fornecedor)
  const contas = colecao(banco, 'contasAPagar')
  const conta = novaConta({
    codigo: proximoCodigo(banco, contas, 'CP'),
    pessoa: {
      id: fornecedor?.id ?? (null as unknown as string),
      nome: String(fornecedor?.razaoSocial ?? fornecedor?.nome ?? '') || lido.prestadorNome || nota.prestadorNome,
      nomeFantasia: (fornecedor?.nomeFantasia as string) ?? null,
      documento: lido.prestadorDocumento || null,
    },
    plano: { id: plano.id, codigo: plano.codigo, nome: plano.nome },
    numeroDocumento: `NFS-e ${lido.numero}`,
    vencimento,
    valor: lido.valorLiquido,
    pago: false,
    observacao:
      `Nota de serviço conferida por ${quem || 'usuário'}.` +
      (lido.totalRetido > 0 ? ` Valor do serviço ${reais(lido.valorServico)}; impostos retidos ${reais(lido.totalRetido)} (${lido.retencoes.map((x) => `${x.imposto} ${reais(x.valor)}`).join(', ')}), a recolher à parte.` : '') +
      (achada ? ` Despesa recorrente${achada.recorrencia.descricao ? ` (${achada.recorrencia.descricao})` : ''}.` : ''),
    origem: 'nfse',
    origemId: nota.id,
  })
  const emissao = String(lido.emitidaEm ?? nota.dataEmissao ?? '').slice(0, 10)
  if (dataValida(emissao)) conta.dataEmissao = emissao
  if (achada) Object.assign(conta, { recorrenciaFinanceiraId: achada.recorrencia.id, recorrenciaCompetencia: achada.competencia })
  contas.push(conta)
  return { corpo: { ...listaParaTela(banco), mensagem: `Conta a pagar ${conta.codigo} criada: ${reais(lido.valorLiquido)}, vencimento ${dataBr(vencimento)}.` } }
}

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/** Rotas da busca e da lista de notas de serviço. null = não é daqui. */
export async function tratarNotasServico(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean, quem: string): Promise<Resposta | null> {
  const daBusca = await busca.tratar(metodo, segmentos, corpo, ehAdmin, configParaTela)
  if (daBusca) return daBusca
  if (segmentos[0] !== 'notas-servico') return null
  const [, id, acao] = segmentos
  if (!id && metodo === 'GET') return { corpo: listaParaTela(await lerBanco()) }
  if (!id || metodo !== 'POST' || !['lancar', 'dispensar', 'reabrir'].includes(acao ?? '')) return falha('Rota de notas de serviço não encontrada.', 404)
  return alterarBanco((banco): Resposta => {
    const nota = notas(banco).find((x) => x.id === id)
    if (!nota) return falha('Nota de serviço não encontrada.', 404)
    const { situacao } = classificar(nota, contasPorNota(banco).get(id), cnpjDaEmpresa(banco))
    const mudou = () => falha('A situação desta nota mudou. Atualize a página.', 409)
    if (acao === 'lancar') return situacao === 'lancar' && nota.lido ? lancar(banco, nota, nota.lido, corpo, quem) : mudou()
    if (acao === 'dispensar') {
      if (situacao !== 'lancar' && situacao !== 'conferir') return mudou()
      const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
      if (motivo.length < 5) return falha('Escreva o motivo (ex.: já lançada à mão).')
      nota.dispensada = { motivo, por: quem || 'usuário', em: new Date().toISOString() }
      return { corpo: { ...listaParaTela(banco), mensagem: situacao === 'conferir' ? 'Conferência registrada.' : 'Nota marcada para não lançar.' } }
    }
    if (situacao !== 'dispensada') return mudou()
    delete nota.dispensada
    return { corpo: { ...listaParaTela(banco), mensagem: 'A nota voltou para a lista de conferência.' } }
  })
}
