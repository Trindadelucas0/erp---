/**
 * Busca automática dos CT-e (frete) na Focus NFe e vínculo com as notas de compra.
 *
 *   GET  /focus-nfe/recebidas/ctes          → configuração, situação e CT-e encontrados
 *   POST /focus-nfe/recebidas/ctes          → { ligada, desde }
 *   POST /focus-nfe/recebidas/ctes/buscar   → antecipa a busca (o servidor já consulta sozinho)
 *   POST /focus-nfe/recebidas/ctes/{id}/vencimento → { vencimento } do frete, quando o CT-e não traz a cobrança
 *   Tudo aqui é só do Administrador.
 *
 * Só interessa o frete de compra pago pela empresa (FOB). A lista da Focus não diz quem paga nem qual é
 * a nota, então o servidor baixa o XML de cada CT-e e decide por ele e pela NF-e (modFrete).
 *
 * O vínculo não fica gravado: é calculado pela chave da NF-e a cada leitura. Assim vale em qualquer ordem
 * de chegada e continua certo quando a entrada é refeita (ex.: fim do modo homologação).
 *
 * Com a busca ligada, o frete de nota que já entrou vai sozinho para o custo e para o contas a pagar
 * (regras em lib/servidor/frete-cte.ts). Usa o token de produção da busca de
 * notas, só para consultar: nenhum evento é registrado na SEFAZ.
 */
import { alterarBanco, colecao, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { criarBusca, falha, type Resposta } from '@/lib/servidor/focus-busca'
import { cnpjDaEmpresa, dataValida } from '@/lib/servidor/focus-notas-recebidas'
import { classificar, lancarFrete, lerXmlCte, motivoSemCte, notasFobSemCte, notasPorChave, numeroDaChave, situacaoDoLancamento, temFreteALancar, valorDoCte, type CteDaFocus, type CteLido, type SituacaoCte } from '@/lib/servidor/frete-cte'

const busca = criarBusca<CteLido>({
  id: 'ctes',
  nome: 'CT-e',
  recebidos: 'os CT-e recebidos',
  colecao: 'ctesFocusRecebidos',
  caminho: '/v2/ctes_recebidas',
  campoChave: 'chave_cte',
  doResumo: (item) => ({ transportadoraNome: String(item.nome_emitente ?? '') || 'Transportadora não informada', valorTotal: Number(item.valor_total) || 0 }),
  ler: lerXmlCte,
  // O arquivo só é guardado quando a empresa paga o frete.
  guardarXml: (lido, cnpjEmpresa) => lido.tomadorDocumento === cnpjEmpresa,
  // A mercadoria pode ter entrado desde a última volta: o frete não espera a próxima busca.
  depois: () => lancarFretesPendentes(),
})
const guardados = (banco: Banco) => busca.guardados(banco) as CteDaFocus[]
const doPeriodo = (banco: Banco) => busca.doPeriodo(banco) as CteDaFocus[]

export const buscarCtes = busca.buscar
export const buscarCtesSeChegouAHora = busca.buscarSeChegouAHora
export const ligarBuscaDeCtes = busca.ligarRelogio

// ─── Tela ────────────────────────────────────────────────────────────────────

const LIMITE_NA_TELA = 200
/** vencimento = a mercadoria entrou, mas falta a data para criar a conta a pagar. */
type SituacaoNaTela = SituacaoCte | 'vencimento'
const ORDEM: SituacaoNaTela[] = ['vencimento', 'conferir', 'aguardando', 'lendo', 'vinculado', 'ignorado']

/** Situação do CT-e com o que já foi lançado por ele. */
function analisar(banco: Banco, cte: CteDaFocus, notas: Map<string, Registro>, cnpj: string) {
  const base = classificar(cte, notas, cnpj)
  const registros = cte.lido?.chavesNfe.flatMap((c) => notas.get(c) ?? []) ?? []
  const { contas, partes, faltaVencimento } = situacaoDoLancamento(banco, cte, registros)
  const lancado = contas.length > 0 || partes.length > 0
  const codigos = [...new Set([...contas.map((c) => String(c.codigo)), ...partes.flatMap((p) => p.frete.contas)])]
  let situacao: SituacaoNaTela = base.situacao
  let explicacao = base.explicacao
  if (lancado && base.situacao !== 'vinculado') {
    situacao = 'conferir'
    explicacao += ` Atenção: o frete já tinha sido lançado${codigos.length ? ` (${codigos.join(', ')})` : ''}. Confira a conta a pagar e o custo dos produtos: o sistema não desfaz sozinho.`
  } else if (base.situacao === 'vinculado') {
    if (faltaVencimento) {
      situacao = 'vencimento'
      explicacao += ' O CT-e não traz o vencimento: informe a data para criar a conta a pagar.'
    } else if (!lancado) explicacao += ' O custo e a conta a pagar são lançados sozinhos depois da entrada da mercadoria.'
  }
  return {
    situacao,
    explicacao,
    notas: base.notas,
    contas: codigos,
    custos: partes.map(({ nota, frete }) => ({ nota, valor: frete.valor, noCusto: frete.noCusto, foraDoCusto: frete.foraDoCusto, motivoFora: frete.motivoFora })),
  }
}

/** CT-e esperando a data de vencimento (para as Pendências do Administrador). */
export function ctesSemVencimento(banco: Banco) {
  if (!busca.ligada(banco) || !guardados(banco).length) return []
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  // As Pendências perguntam a toda hora: descarta antes, sem reler nota, o que já tem conta ou não é da empresa.
  const comConta = new Set(colecao(banco, 'contasAPagar').filter((c) => c.origem === 'cte').map((c) => c.origemId))
  return doPeriodo(banco)
    .filter((x) => x.lido?.tomadorDocumento === cnpj && !comConta.has(x.id) && analisar(banco, x, notas, cnpj).situacao === 'vencimento')
    .map((x) => ({ id: x.id, numero: x.lido?.numero ?? '', transportadoraNome: x.transportadoraNome, valor: valorDoCte(x) }))
}

/** Lança no custo e no contas a pagar os fretes de notas que já entraram. */
function lancarFretes(banco: Banco) {
  if (!busca.ligada(banco)) return
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  for (const x of doPeriodo(banco)) lancarFrete(banco, x, notas, cnpj)
}

export async function lancarFretesPendentes(): Promise<void> {
  // Quase sempre não há nada a lançar: aí o arquivo de dados não é regravado.
  const banco = await lerBanco()
  if (!busca.ligada(banco) || !guardados(banco).some((x) => x.lido)) return
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  if (doPeriodo(banco).some((x) => temFreteALancar(banco, x, notas, cnpj))) await alterarBanco((b) => lancarFretes(b))
}

function paraTela(banco: Banco) {
  const notas = notasPorChave(banco)
  const cnpj = cnpjDaEmpresa(banco)
  const totais: Record<SituacaoNaTela, number> = { vencimento: 0, conferir: 0, aguardando: 0, lendo: 0, vinculado: 0, ignorado: 0 }
  const lista = doPeriodo(banco)
    .map((x) => {
      const analise = analisar(banco, x, notas, cnpj)
      totais[analise.situacao]++
      return {
        id: x.id,
        chave: x.chave,
        numero: x.lido?.numero || numeroDaChave(x.chave),
        transportadoraNome: x.transportadoraNome,
        valor: valorDoCte(x) || x.valorTotal,
        dataEmissao: x.dataEmissao,
        ...analise,
      }
    })
    .sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || String(b.dataEmissao ?? '').localeCompare(String(a.dataEmissao ?? '')))
  const situacao = busca.situacao(banco)
  const semCte = situacao.ligada ? notasFobSemCte(banco, guardados(banco), situacao.desde) : []
  return {
    ...situacao,
    totais,
    ctes: lista.slice(0, LIMITE_NA_TELA),
    totalFobSemCte: semCte.length,
    fobSemCte: semCte.slice(-50).reverse().map((r) => ({ id: r.id, numero: String(r.numeroNota ?? ''), fornecedorNome: String(r.fornecedorNome ?? ''), entradaEm: String(r.entradaEm), motivo: motivoSemCte(r) })),
  }
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

async function informarVencimento(id: string, corpo: Record<string, unknown>, quem: string): Promise<Resposta> {
  const vencimento = String(corpo.vencimento ?? '').trim()
  if (!dataValida(vencimento)) return falha('Informe o vencimento do frete.')
  return alterarBanco((b): Resposta => {
    const cte = guardados(b).find((x) => x.id === id)
    if (!cte) return falha('CT-e não encontrado.', 404)
    if (!busca.ligada(b)) return falha('A busca de CT-e está desligada: ligue para lançar o frete.', 409)
    if (analisar(b, cte, notasPorChave(b), cnpjDaEmpresa(b)).situacao !== 'vencimento') return falha('Este CT-e não está esperando vencimento. Atualize a página.', 409)
    cte.vencimentoInformado = vencimento
    cte.vencimentoInformadoPor = quem
    lancarFretes(b)
    return { corpo: { ...paraTela(b), mensagem: `Conta a pagar do CT-e ${cte.lido?.numero ?? ''} criada com vencimento em ${vencimento.split('-').reverse().join('/')}.` } }
  })
}

/** Rotas da busca de CT-e. null = não é daqui. */
export async function tratarBuscaDeCtes(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean, quem = ''): Promise<Resposta | null> {
  const daBusca = await busca.tratar(metodo, segmentos, corpo, ehAdmin, paraTela)
  if (daBusca) return daBusca
  if (segmentos[0] !== 'focus-nfe' || segmentos[1] !== 'recebidas' || segmentos[2] !== 'ctes') return null
  if (segmentos[3] && segmentos[4] === 'vencimento' && metodo === 'POST') return informarVencimento(segmentos[3], corpo, quem)
  return falha('Rota da busca de CT-e não encontrada.', 404)
}
