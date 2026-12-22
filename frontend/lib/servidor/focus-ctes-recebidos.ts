/**
 * Busca automática dos CT-e (frete) na Focus NFe e vínculo com as notas de compra.
 *
 *   GET  /focus-nfe/recebidas/ctes          → configuração, situação e CT-e encontrados
 *   POST /focus-nfe/recebidas/ctes          → { ligada, desde, soComNota, usarLimite, diasLimite }
 *   POST /focus-nfe/recebidas/ctes/buscar   → antecipa a busca (o servidor já consulta sozinho)
 *   POST /focus-nfe/recebidas/ctes/{id}/vencimento → { vencimento } do frete, quando o CT-e não traz a cobrança
 *   POST /focus-nfe/recebidas/ctes/{id}/lancar     → { soCusto } lança um CT-e em dúvida (soCusto: a conta já existe)
 *   POST /focus-nfe/recebidas/ctes/{id}/nao-lancar → { motivo } não lança; se já lançou, desfaz
 *   POST /focus-nfe/recebidas/ctes/{id}/conferido  → { motivo } alerta já visto, fica como está
 *   POST /focus-nfe/recebidas/ctes/{id}/reabrir    → apaga a decisão
 *   Tudo aqui é só do Administrador.
 *
 * Só busca sozinho enquanto houver nota FOB esperando o CT-e, dentro do limite de dias. Sem nenhuma,
 * fica parado: cancelamento e substituição só são vistos na próxima busca (por nota nova ou pelo botão). As duas regras se
 * desativam nos parâmetros da busca, no Buscador de NF.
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
import { alterarBanco, lerBanco, type Banco } from '@/lib/servidor/banco-json'
import { criarBusca, erroDoVencimento, falha, type Resposta } from '@/lib/servidor/focus-busca'
import { cnpjDaEmpresa } from '@/lib/servidor/focus-notas-recebidas'
import { classificar, contextoDosCtes, desfazerFrete, lancarFrete, lerXmlCte, motivoSemCte, notasFobSemCte, numeroDaChave, situacaoDoLancamento, temFreteALancar, valorDoCte, type ContextoDosCtes, type CteDaFocus, type CteLido, type DecisaoDoCte, type SituacaoCte } from '@/lib/servidor/frete-cte'

const DIAS_PADRAO = 30
const MAXIMO_DE_DIAS = 180
type ConfigDosCtes = {
  ligada?: boolean
  desde?: string
  /** Buscar só enquanto houver nota FOB sem CT-e (padrão). false = buscar o tempo todo. */
  soComNota?: boolean
  /** Desistir da nota depois de diasLimite, contados da emissão (padrão). false = buscar até encontrar. */
  usarLimite?: boolean
  diasLimite?: number
}
const configDos = (banco: Banco) => (banco.focusNfe as { ctes?: ConfigDosCtes } | undefined)?.ctes ?? {}
const diasLimite = (banco: Banco) => configDos(banco).diasLimite ?? DIAS_PADRAO
const notasSemCte = (banco: Banco) => (configDos(banco).ligada ? notasFobSemCte(banco, configDos(banco).desde ?? '', configDos(banco).usarLimite === false ? null : diasLimite(banco)) : [])

const busca = criarBusca<CteLido>({
  id: 'ctes',
  nome: 'CT-e',
  recebidos: 'os CT-e recebidos',
  colecao: 'ctesFocusRecebidos',
  caminho: '/v2/ctes_recebidas',
  // O manual da Focus diz chave_cte; a resposta real vem como chave.
  camposChave: ['chave', 'chave_cte'],
  doResumo: (item) => ({ transportadoraNome: String(item.nome_emitente ?? '') || 'Transportadora não informada', valorTotal: Number(item.valor_total) || 0 }),
  ler: lerXmlCte,
  // O arquivo só é guardado quando a empresa paga o frete.
  guardarXml: (lido, cnpjEmpresa) => lido.tomadorDocumento === cnpjEmpresa,
  esperando: (banco) => configDos(banco).soComNota === false || notasSemCte(banco).some((n) => n.esperando),
  daConfiguracao: (corpo) => {
    const opcoes = {
      ...(typeof corpo.soComNota === 'boolean' ? { soComNota: corpo.soComNota } : {}),
      ...(typeof corpo.usarLimite === 'boolean' ? { usarLimite: corpo.usarLimite } : {}),
    }
    if (corpo.diasLimite === undefined) return opcoes
    const dias = Number(corpo.diasLimite)
    return Number.isInteger(dias) && dias >= 1 && dias <= MAXIMO_DE_DIAS ? { ...opcoes, diasLimite: dias } : `Informe por quantos dias buscar o CT-e de cada nota: um número inteiro de 1 a ${MAXIMO_DE_DIAS}.`
  },
  // A mercadoria pode ter entrado desde a última volta: o frete não espera a próxima busca.
  depois: () => lancarFretesPendentes(),
})
const guardados = (banco: Banco) => busca.guardados(banco) as CteDaFocus[]
const doPeriodo = (banco: Banco) => busca.doPeriodo(banco) as CteDaFocus[]
const contextoDe = (banco: Banco) => contextoDosCtes(banco, cnpjDaEmpresa(banco))

export const buscarCtes = busca.buscar
export const buscarCtesSeChegouAHora = busca.buscarSeChegouAHora
export const ligarBuscaDeCtes = busca.ligarRelogio

// ─── Tela ────────────────────────────────────────────────────────────────────

const LIMITE_NA_TELA = 200
/** CT-e esperando a NF-e há mais tempo que isto vira pendência: a nota pode nunca chegar. */
const DIAS_DE_ESPERA = 15
/** vencimento = a mercadoria entrou, mas falta a data para criar a conta a pagar · resolvido = alguém decidiu não lançar ou manter. */
type SituacaoNaTela = SituacaoCte | 'vencimento' | 'resolvido'
const ORDEM: SituacaoNaTela[] = ['vencimento', 'conferir', 'aguardando', 'lendo', 'vinculado', 'resolvido', 'ignorado']

const dataBr = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/')
const assinatura = (d: DecisaoDoCte) => `${d.motivo} (${d.por}, ${dataBr(d.em)})`

/** Situação do CT-e com o que já foi lançado por ele. */
function analisar(cte: CteDaFocus, ctx: ContextoDosCtes) {
  const base = classificar(cte, ctx)
  const { contas, contasExcluidas, contasAMao, partes, lancado, faltaVencimento } = situacaoDoLancamento(cte, ctx)
  const decisao = cte.decisao
  let situacao: SituacaoNaTela = base.situacao
  let explicacao = base.explicacao
  let demorado = false
  /** O custo já tem o frete, mas a conta a pagar ainda não nasceu: ainda dá para decidir. */
  const soFaltaConta = lancado && !contas.length && !contasExcluidas.length && !contasAMao.length
  if (decisao?.tipo === 'nao_lancar') {
    situacao = 'resolvido'
    explicacao = `Não lançar: ${assinatura(decisao)}.`
  } else if (decisao?.tipo === 'conferido' && lancado && decisao.explicacao === base.explicacao) {
    situacao = 'resolvido'
    explicacao += ` Já conferido, ficou como estava: ${assinatura(decisao)}.`
  } else if (soFaltaConta && base.duvidas.length) {
    explicacao += ' O frete já está no custo dos produtos: falta decidir a conta a pagar.'
  } else if (lancado && base.situacao !== 'vinculado') {
    situacao = 'conferir'
    explicacao += ` Atenção: o frete já tinha sido lançado${contas.length ? ` (${contas.join(', ')})` : ''}. Use “Não lançar” para cancelar a conta e tirar o frete do custo.`
  } else if (base.situacao === 'vinculado') {
    if (faltaVencimento) {
      situacao = 'vencimento'
      explicacao += ' O CT-e não traz o vencimento: informe a data para criar a conta a pagar.'
    } else if (!lancado) explicacao += ' O custo e a conta a pagar são lançados sozinhos depois da entrada da mercadoria.'
  } else if (base.situacao === 'aguardando') {
    demorado = Date.now() - Date.parse(String(cte.dataEmissao ?? '')) > DIAS_DE_ESPERA * 86_400_000
    if (demorado) explicacao += ` Já faz mais de ${DIAS_DE_ESPERA} dias: importe a nota, ou use “Não lançar” se ela não vier.`
  }
  return {
    situacao,
    explicacao,
    demorado,
    lancado,
    podeLancar: situacao === 'conferir' && (!lancado || soFaltaConta) && base.duvidas.length > 0,
    /** A conta já existe, lançada à mão: dá para pôr só no custo. */
    parecidas: situacao === 'conferir' ? base.parecidas.map((c) => String(c.codigo)) : [],
    notas: base.notas,
    contas,
    contasExcluidas,
    contasAMao,
    custos: partes.map(({ nota, frete }) => ({ nota, valor: frete.valor, noCusto: frete.noCusto, foraDoCusto: frete.foraDoCusto, motivoFora: frete.motivoFora })),
  }
}

/** CT-e que esperam o Administrador (para as Pendências): sem vencimento, para conferir ou esperando a nota há muito tempo. */
export function ctesParaResolver(banco: Banco) {
  if (!busca.ligada(banco) || !guardados(banco).length) return []
  const ctx = contextoDe(banco)
  return doPeriodo(banco).flatMap((x) => {
    const { situacao, explicacao, demorado } = analisar(x, ctx)
    if (situacao !== 'vencimento' && situacao !== 'conferir' && !demorado) return []
    return [{ id: x.id, numero: x.lido?.numero || numeroDaChave(x.chave), transportadoraNome: x.transportadoraNome, valor: x.lido ? valorDoCte(x) : x.valorTotal, faltaVencimento: situacao === 'vencimento', explicacao }]
  })
}

/** Lança no custo e no contas a pagar os fretes de notas que já entraram. */
function lancarFretes(banco: Banco) {
  if (!busca.ligada(banco)) return
  const ctx = contextoDe(banco)
  for (const x of doPeriodo(banco)) lancarFrete(banco, x, ctx)
}

export async function lancarFretesPendentes(): Promise<void> {
  // Quase sempre não há nada a lançar: aí o arquivo de dados não é regravado.
  const banco = await lerBanco()
  if (!busca.ligada(banco) || !guardados(banco).some((x) => x.lido)) return
  const ctx = contextoDe(banco)
  if (doPeriodo(banco).some((x) => temFreteALancar(x, ctx))) await alterarBanco((b) => lancarFretes(b))
}

function paraTela(banco: Banco) {
  const ctx = contextoDe(banco)
  const totais = Object.fromEntries(ORDEM.map((s) => [s, 0])) as Record<SituacaoNaTela, number>
  const lista = doPeriodo(banco)
    .map((x) => {
      const analise = analisar(x, ctx)
      totais[analise.situacao]++
      return {
        id: x.id,
        chave: x.chave,
        numero: x.lido?.numero || numeroDaChave(x.chave),
        transportadoraNome: x.transportadoraNome,
        valor: x.lido ? valorDoCte(x) : x.valorTotal,
        dataEmissao: x.dataEmissao,
        ...analise,
      }
    })
    .sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || String(b.dataEmissao ?? '').localeCompare(String(a.dataEmissao ?? '')))
  const situacao = busca.situacao(banco)
  const semCte = notasSemCte(banco)
  const naTela = (esperando: boolean) =>
    semCte
      .filter((n) => n.esperando === esperando)
      .sort((a, b) => String(b.ate).localeCompare(String(a.ate)))
      .slice(0, 50)
      .map(({ nota: r, ate }) => ({ id: r.id, numero: String(r.numeroNota ?? ''), fornecedorNome: String(r.fornecedorNome ?? ''), entradaEm: r.entradaEm ? String(r.entradaEm) : null, ate, motivo: motivoSemCte(r) }))
  const esperando = semCte.filter((n) => n.esperando).length
  return {
    ...situacao,
    totais,
    ctes: lista.slice(0, LIMITE_NA_TELA),
    soComNota: configDos(banco).soComNota !== false,
    usarLimite: configDos(banco).usarLimite !== false,
    diasLimite: diasLimite(banco),
    /** Notas FOB sem CT-e: dentro do limite de dias e depois dele. */
    esperandoCte: { total: esperando, notas: naTela(true) },
    semCte: { total: semCte.length - esperando, notas: naTela(false) },
  }
}

// ─── Rotas ───────────────────────────────────────────────────────────────────

const ACOES = ['vencimento', 'lancar', 'nao-lancar', 'conferido', 'reabrir']

/** O que o Administrador decide sobre um CT-e. */
async function decidir(id: string, acao: string, corpo: Record<string, unknown>, nome: string): Promise<Resposta> {
  const quem = nome || 'Administrador'
  return alterarBanco((b): Resposta => {
    const cte = guardados(b).find((x) => x.id === id)
    if (!cte) return falha('CT-e não encontrado.', 404)
    const numero = cte.lido?.numero || numeroDaChave(cte.chave)
    const ctx = contextoDe(b)
    const atual = analisar(cte, ctx)
    const pronto = (mensagem: string): Resposta => ({ corpo: { ...paraTela(b), mensagem } })
    const mudou = () => falha('A situação deste CT-e mudou. Atualize a página.', 409)
    if ((acao === 'vencimento' || acao === 'lancar') && !busca.ligada(b)) return falha('A busca de CT-e está desligada: ligue para lançar o frete.', 409)

    if (acao === 'vencimento') {
      if (atual.situacao !== 'vencimento') return falha('Este CT-e não está esperando vencimento. Atualize a página.', 409)
      const vencimento = String(corpo.vencimento ?? '').trim()
      const errado = erroDoVencimento(vencimento, cte.lido?.emitidoEm ?? cte.dataEmissao)
      if (errado) return falha(errado)
      cte.vencimentoInformado = vencimento
      cte.vencimentoInformadoPor = quem
      lancarFretes(b)
      return pronto(`Conta a pagar do CT-e ${numero} criada com vencimento em ${dataBr(vencimento)}.`)
    }
    if (acao === 'lancar') {
      if (!atual.podeLancar) return mudou()
      const { duvidas, parecidas } = classificar(cte, ctx)
      const soCusto = corpo.soCusto === true
      if (soCusto && !parecidas.length) return mudou()
      cte.decisao = { tipo: soCusto ? 'so_custo' : 'lancar', motivo: '', por: quem, em: new Date().toISOString(), duvidas, ...(soCusto ? { contaIds: parecidas.map((c) => String(c.id)) } : {}) }
      lancarFretes(b)
      const depois = analisar(cte, contextoDe(b))
      if (depois.situacao === 'vencimento') return pronto(`CT-e ${numero} confirmado. Falta informar o vencimento para criar a conta a pagar.`)
      if (!depois.lancado) return pronto(`CT-e ${numero} confirmado: é lançado sozinho quando a mercadoria entrar.`)
      return pronto(soCusto ? `Frete do CT-e ${numero} lançado só no custo. A conta a pagar é a ${depois.contasAMao.join(', ')}.` : `Frete do CT-e ${numero} lançado. Conta a pagar: ${depois.contas.join(', ')}.`)
    }
    if (acao === 'reabrir') {
      if (atual.situacao !== 'resolvido') return mudou()
      delete cte.decisao
      lancarFretes(b)
      return pronto(`O CT-e ${numero} voltou para a lista.`)
    }

    const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
    if (motivo.length < 5) return falha('Escreva o motivo.')
    const decisao = { motivo, por: quem, em: new Date().toISOString() }
    if (acao === 'conferido') {
      if (atual.situacao !== 'conferir' || !atual.lancado) return mudou()
      cte.decisao = { ...cte.decisao, ...decisao, tipo: 'conferido', explicacao: classificar(cte, ctx).explicacao }
      return pronto(`CT-e ${numero} marcado como conferido. Nada foi mudado na conta nem no custo.`)
    }
    if (atual.situacao === 'resolvido' || (atual.situacao === 'ignorado' && !atual.lancado)) return mudou()
    const desfeito = desfazerFrete(b, cte, ctx, motivo, quem)
    if ('erro' in desfeito) return falha(desfeito.erro, 409)
    cte.decisao = { tipo: 'nao_lancar', ...decisao }
    // Se voltar para a lista, a data é pedida de novo: a antiga pode ser o erro.
    delete cte.vencimentoInformado
    delete cte.vencimentoInformadoPor
    // Um CT-e que substitui este podia estar esperando.
    lancarFretes(b)
    if (!atual.lancado) return pronto(`CT-e ${numero} marcado para não lançar.`)
    return pronto(
      `Lançamento do CT-e ${numero} desfeito${desfeito.canceladas.length ? `: conta ${desfeito.canceladas.join(', ')} cancelada` : ''}.` +
        (desfeito.conferir.length ? ` O custo destes produtos mudou depois e não voltou sozinho, confira no cadastro: ${desfeito.conferir.join('; ')}.` : ' O custo dos produtos voltou ao que era antes do frete.')
    )
  })
}

/** Rotas da busca de CT-e. null = não é daqui. */
export async function tratarBuscaDeCtes(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean, quem = ''): Promise<Resposta | null> {
  const daBusca = await busca.tratar(metodo, segmentos, corpo, ehAdmin, paraTela)
  if (daBusca) return daBusca
  if (segmentos[0] !== 'focus-nfe' || segmentos[1] !== 'recebidas' || segmentos[2] !== 'ctes') return null
  if (segmentos[3] && ACOES.includes(segmentos[4] ?? '') && metodo === 'POST') return decidir(segmentos[3], segmentos[4], corpo, quem)
  return falha('Rota da busca de CT-e não encontrada.', 404)
}
