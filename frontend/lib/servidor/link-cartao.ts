/**
 * Link de pagamento por cartão de crédito (regras em lib/financeiro/link-cartao.ts).
 *
 *   GET  /configuracoes/link-cartao                 → configuração (Configurações › Integrações)
 *   PUT  /configuracoes/link-cartao                 → grava a configuração
 *   GET  /receber-pagamento/link-cartao             → se o vendedor pode gerar link (e por que não)
 *   POST /receber-pagamento/link-cartao             → gera (ou reaproveita) o link do orçamento
 *   GET  /receber-pagamento/link-cartao/aguardando  → links que o vendedor gerou e ainda não viraram venda
 *   GET  /receber-pagamento/link-cartao/orcamento/:id → o link em aberto do orçamento (trava a edição)
 *   POST /receber-pagamento/link-cartao/:id/cancelar → o link deixa de valer
 *   POST /receber-pagamento/link-cartao/:id/concluir → conclui a venda de um link já pago
 *   POST /receber-pagamento/link-cartao/:id/estornar-sem-venda → Administrador: devolve o valor ao cartão
 *   GET  /link-cartao-publico/:token                → página de pagamento do simulador (sem login)
 *   POST /link-cartao-publico/:token/pagar          → o "cliente" paga no simulador (sem login)
 *
 * Como o Pix do vendedor: quem confere o pagamento e conclui a venda é o servidor (varrerLinksEmAberto),
 * o orçamento com link em aberto não se altera, e um link pago vale para uma venda só.
 *
 * Final de cartão cadastrado: a empresa de pagamento primeiro só reserva o valor (pré-autorização) e
 * informa o final do cartão. Se o final está no cadastro do cliente, o sistema manda cobrar; se não,
 * solta a reserva (nada é cobrado) e o link continua valendo para o cliente tentar com o cartão certo.
 */
import { randomUUID } from 'node:crypto'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { modoHomologacao } from '@/lib/servidor/homologacao'
import {
  finalDeCartaoAceito,
  normalizarConfiguracaoLinkCartao,
  recusaDoClienteNoLink,
  type ConfiguracaoLinkCartao,
  type SituacaoLinkCartao,
} from '@/lib/financeiro/link-cartao'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const mensagemDe = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado ao falar com a empresa de pagamento.')
const centavos = (v: unknown) => Math.round((Number(v) || 0) * 100)
const reais = (v: unknown) => (Number(v) || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const diaEHora = (iso: unknown) =>
  new Date(String(iso)).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

export const configuracaoDaRonda = {
  intervaloVarreduraMs: 30_000,
  consultaRecenteMs: 25_000,
  consultaAntigaMs: 2 * 60_000,
  novaTentativaMs: 5 * 60_000,
  mostrarConcluidosMs: 12 * 60 * 60_000,
}

// ─── Conector (contrato com a empresa de pagamento) ──────────────────────────

export type LinkNoProvedor = {
  idNoProvedor: string
  /** Endereço que o cliente abre. Começando com "/" é uma página do próprio sistema (simulador). */
  url: string
  /** autorizada = valor reservado no cartão, ainda não cobrado. */
  situacao: 'ativa' | 'autorizada' | 'paga' | 'cancelada'
  situacaoOriginal: string
  finalCartao: string
  bandeira: string
  autorizacao: string
  pagoEm: string | null
}

export type PedidoDeLink = { token: string; valor: number; parcelas: number; expiraEm: string; descricao: string }

export type ConectorLinkCartao = {
  nome: string
  /** true = não movimenta dinheiro (fica escrito na venda). */
  simulado: boolean
  criar(pedido: PedidoDeLink): Promise<LinkNoProvedor>
  consultar(idNoProvedor: string): Promise<LinkNoProvedor>
  /** Cobra o valor que estava reservado. */
  capturar(idNoProvedor: string): Promise<LinkNoProvedor>
  /** Solta a reserva sem cobrar; o link continua valendo. */
  liberar(idNoProvedor: string): Promise<LinkNoProvedor>
  /** O link deixa de valer (só enquanto não foi pago). */
  cancelar(idNoProvedor: string): Promise<LinkNoProvedor>
  /** Devolve ao cartão um pagamento já cobrado. */
  estornar(idNoProvedor: string): Promise<LinkNoProvedor>
}

/** Simulador: o "provedor" é uma coleção do próprio banco, e a página de pagamento é do sistema. */
function criarConectorSimulador(): ConectorLinkCartao {
  const ler = async (id: string): Promise<LinkNoProvedor> => {
    const s = colecao(await lerBanco(), 'linksCartaoSimulador').find((x) => x.id === id)
    if (!s) throw new Error('Link não encontrado no simulador.')
    return paraLinkNoProvedor(s)
  }
  const mudar = async (id: string, de: string[], para: string, extra: Record<string, unknown> = {}): Promise<LinkNoProvedor> => {
    const r = await alterarBanco((b) => {
      const s = colecao(b, 'linksCartaoSimulador').find((x) => x.id === id)
      if (!s) return null
      if (de.includes(String(s.situacao))) Object.assign(s, { situacao: para, ...extra })
      return { ...s }
    })
    if (!r) throw new Error('Link não encontrado no simulador.')
    return paraLinkNoProvedor(r)
  }
  return {
    nome: 'Simulador',
    simulado: true,
    async criar(pedido) {
      const registro: Registro = { id: novoId(), token: pedido.token, valor: pedido.valor, parcelas: pedido.parcelas, expiraEm: pedido.expiraEm, situacao: 'ativa', finalCartao: '', pagoEm: null }
      await alterarBanco((b) => {
        colecao(b, 'linksCartaoSimulador').push(registro)
      })
      return paraLinkNoProvedor(registro)
    },
    consultar: ler,
    capturar: (id) => mudar(id, ['autorizada'], 'paga', { pagoEm: new Date().toISOString() }),
    liberar: (id) => mudar(id, ['autorizada'], 'ativa', { finalCartao: '' }),
    cancelar: (id) => mudar(id, ['ativa', 'autorizada'], 'cancelada'),
    estornar: (id) => mudar(id, ['paga'], 'cancelada'),
  }
}

function paraLinkNoProvedor(s: Registro): LinkNoProvedor {
  const situacao = String(s.situacao) as LinkNoProvedor['situacao']
  return {
    idNoProvedor: String(s.id),
    url: `/pagar-link/${s.token}`,
    situacao,
    situacaoOriginal: situacao.toUpperCase(),
    finalCartao: String(s.finalCartao ?? ''),
    bandeira: s.finalCartao ? 'Simulada' : '',
    autorizacao: s.finalCartao ? `SIM${String(s.id).slice(-6).toUpperCase()}` : '',
    pagoEm: s.pagoEm ? String(s.pagoEm) : null,
  }
}

const CONECTORES: Record<string, ConectorLinkCartao> = { simulador: criarConectorSimulador() }

export function conectorDoLinkCartao(provedor: unknown): ConectorLinkCartao | null {
  return CONECTORES[String(provedor ?? '')] ?? null
}

/** Só para testes: troca o conector de um provedor (devolve a função que desfaz). */
export function trocarConectorLinkParaTeste(provedor: string, conector: ConectorLinkCartao): () => void {
  const anterior = CONECTORES[provedor]
  CONECTORES[provedor] = conector
  return () => {
    if (anterior) CONECTORES[provedor] = anterior
    else delete CONECTORES[provedor]
  }
}

// ─── Situação e leitura ──────────────────────────────────────────────────────

/** O simulador não vale no sistema em produção (não movimenta dinheiro, mas concluiria vendas). */
const simuladorBloqueado = (banco: Banco) => process.env.NODE_ENV === 'production' && !modoHomologacao(banco)

/**
 * Configuração que vale agora. Em modo homologação o link é sempre o do simulador, ligado, e aceita
 * qualquer final de cartão; usa o cartão de crédito escolhido na configuração ou, sem ele, o primeiro ativo.
 */
function configuracaoEfetiva(banco: Banco): ConfiguracaoLinkCartao {
  const salva = normalizarConfiguracaoLinkCartao(banco.configuracaoLinkCartao)
  if (!modoHomologacao(banco)) return salva
  const cartoes = colecao(banco, 'cartoesPagamento')
  const escolhido = cartoes.find((c) => c.id === salva.cartaoId && c.ativo !== false)
  const primeiro = escolhido ?? cartoes.find((c) => c.tipo === 'credito' && c.ativo !== false)
  return { ...salva, ativo: true, provedor: 'simulador', exigirCartaoCadastrado: false, cartaoId: primeiro ? String(primeiro.id) : '' }
}

export function situacaoDoLinkCartao(banco: Banco): { ativo: boolean; motivo: string; config: ConfiguracaoLinkCartao; simulado: boolean } {
  const config = configuracaoEfetiva(banco)
  const conector = conectorDoLinkCartao(config.provedor)
  const simulado = conector?.simulado === true
  if (!config.ativo) return { ativo: false, motivo: 'O link de cartão não está ligado em Configurações › Integrações › Link de cartão.', config, simulado }
  if (!conector) return { ativo: false, motivo: 'A empresa de pagamento escolhida para o link de cartão não está disponível.', config, simulado }
  // No sistema de verdade o simulador não gera link: qualquer pessoa com o endereço "pagaria" sem dinheiro
  // e o orçamento viraria venda paga (com nota fiscal).
  if (simulado && simuladorBloqueado(banco)) {
    return { ativo: false, motivo: 'O simulador de link de cartão só funciona em ambiente de teste. Para receber por link é preciso integrar uma empresa de pagamento.', config, simulado }
  }
  const cartao = colecao(banco, 'cartoesPagamento').find((c) => c.id === config.cartaoId)
  if (!cartao && modoHomologacao(banco)) {
    return { ativo: false, motivo: 'Para testar o link de cartão, cadastre um cartão de crédito em Financeiro › Cartões de pagamento.', config, simulado }
  }
  if (!cartao || cartao.ativo === false) {
    return { ativo: false, motivo: 'O cartão de crédito escolhido para o link não existe mais ou está inativo. Confira em Configurações › Integrações › Link de cartão.', config, simulado }
  }
  return { ativo: true, motivo: '', config, simulado }
}

const aindaVale = (l: Registro, agora = Date.now()) => l.situacao === 'ativa' && new Date(String(l.expiraEm)).getTime() > agora
const pendenciaDe = (l: Registro) => String((l.pendencia as { mensagem?: unknown } | undefined)?.mensagem ?? '')
const recusaDe = (l: Registro) => String((l.ultimaRecusa as { mensagem?: unknown } | undefined)?.mensagem ?? '')

function paraTela(l: Registro) {
  return {
    id: String(l.id),
    orcamentoId: String(l.orcamentoId ?? ''),
    orcamentoNumero: String(l.orcamentoNumero ?? ''),
    clienteNome: String(l.clienteNome ?? ''),
    valor: Number(l.valor) || 0,
    parcelas: Number(l.parcelas) || 1,
    situacao: String(l.situacao ?? 'ativa') as SituacaoLinkCartao,
    url: String(l.url ?? ''),
    expiraEm: String(l.expiraEm ?? ''),
    pagoEm: l.pagoEm ? String(l.pagoEm) : null,
    finalCartao: String(l.finalCartao ?? ''),
    provedorNome: String(l.provedorNome ?? ''),
    simulado: l.simulado === true,
    criadoEm: String(l.criadoEm ?? ''),
    criadoPor: String(l.criadoPor ?? ''),
    // O cliente tentou com um cartão que não está no cadastro: nada foi cobrado.
    ultimaRecusa: recusaDe(l),
    // Pago, mas a venda não pôde ser concluída: o motivo, para alguém resolver.
    pendencia: l.usadaEm ? '' : pendenciaDe(l),
  }
}

function vendaDoLink(banco: Banco, l: Registro): { id: string; numero: number; nota: { numero: string } | null } | null {
  if (l.descartada || l.pedidoNumero == null) return null
  const pedido = colecao(banco, 'pedidosVenda').find((p) => String(p.numero) === String(l.pedidoNumero))
  if (!pedido) return null
  const numeroDaNota = (pedido.notaFiscal as { numero?: unknown } | null | undefined)?.numero
  return { id: String(pedido.id), numero: Number(pedido.numero), nota: numeroDaNota != null ? { numero: String(numeroDaNota) } : null }
}

// ─── Gerar ───────────────────────────────────────────────────────────────────

export type AlvoDoLink = { orcamentoId: string; numero: string; total: number; clienteId: string; clienteNome: string; parcelas: number }

/** Gera o link do orçamento, ou devolve o que já existe (ainda válido, mesmo valor e parcelas). */
export async function gerarLinkCartao(alvo: AlvoDoLink, quem: { id: string; nome: string }): Promise<Resposta> {
  const banco = await lerBanco()
  const situacao = situacaoDoLinkCartao(banco)
  if (!situacao.ativo) return falha(situacao.motivo, 409)
  const { config } = situacao
  if (centavos(alvo.total) < 1) return falha('O orçamento não tem valor a receber.')
  if (!Number.isInteger(alvo.parcelas) || alvo.parcelas < 1) return falha('Informe o número de parcelas do link.')
  if (alvo.parcelas > config.parcelasMaximas) return falha(`O link de cartão aceita até ${config.parcelasMaximas}x (Configurações › Integrações › Link de cartão).`)
  const cliente = colecao(banco, 'clientes').find((c) => c.id === alvo.clienteId)
  const recusa = recusaDoClienteNoLink(cliente, config)
  if (recusa) return falha(recusa, 409)

  const emAberto = linkEmAbertoDoOrcamento(banco, alvo.orcamentoId)
  if (emAberto) {
    const mesmo = centavos(emAberto.valor) === centavos(alvo.total) && Number(emAberto.parcelas) === alvo.parcelas
    if (emAberto.situacao === 'paga' || mesmo) return { corpo: { link: paraTela(emAberto) } }
    return falha(`Este orçamento já tem um link de ${reais(emAberto.valor)} em ${emAberto.parcelas}x enviado ao cliente. Cancele-o antes de gerar outro.`, 409)
  }

  const conector = conectorDoLinkCartao(config.provedor)!
  const agora = Date.now()
  const expiraEm = new Date(agora + config.validadeHoras * 60 * 60_000).toISOString()
  const token = randomUUID()
  let criado: LinkNoProvedor
  try {
    criado = await conector.criar({ token, valor: centavos(alvo.total) / 100, parcelas: alvo.parcelas, expiraEm, descricao: `Orçamento ${alvo.numero}` })
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
  const registro: Registro = {
    id: novoId(),
    token,
    idNoProvedor: criado.idNoProvedor,
    url: criado.url,
    orcamentoId: alvo.orcamentoId,
    orcamentoNumero: alvo.numero,
    clienteId: alvo.clienteId,
    clienteNome: alvo.clienteNome,
    valor: centavos(alvo.total) / 100,
    parcelas: alvo.parcelas,
    cartaoId: config.cartaoId,
    exigirCartaoCadastrado: config.exigirCartaoCadastrado,
    situacao: 'ativa',
    provedor: config.provedor,
    provedorNome: conector.nome,
    simulado: conector.simulado,
    criadoEm: new Date(agora).toISOString(),
    criadoPor: quem.nome,
    criadoPorId: quem.id,
    expiraEm,
    pagoEm: null,
    finalCartao: '',
    usadaEm: null,
  }
  await alterarBanco((b) => {
    colecao(b, 'linksCartao').push(registro)
  })
  return { corpo: { link: paraTela(registro) }, status: 201 }
}

// ─── Conferir no provedor ────────────────────────────────────────────────────

const ultimaConsulta = new Map<string, number>()

/**
 * Confere o link na empresa de pagamento. Valor reservado: confere o final do cartão com o cadastro
 * do cliente e manda cobrar (ou solta a reserva). Devolve o link como ficou.
 */
export async function consultarLinkCartao(id: string): Promise<Registro | null> {
  const banco = await lerBanco()
  const l = colecao(banco, 'linksCartao').find((x) => x.id === id)
  if (!l) return null
  if (l.situacao !== 'ativa') return l
  ultimaConsulta.set(id, Date.now())
  if (ultimaConsulta.size > 500) for (const [k, quando] of ultimaConsulta) if (Date.now() - quando > 10 * 60_000) ultimaConsulta.delete(k)
  const conector = conectorDoLinkCartao(l.provedor)
  if (!conector) return l
  const idNoProvedor = String(l.idNoProvedor)
  let fora: LinkNoProvedor
  try {
    fora = await conector.consultar(idNoProvedor)
    if (fora.situacao === 'autorizada') {
      const cliente = colecao(banco, 'clientes').find((c) => c.id === l.clienteId)
      const aceito = finalDeCartaoAceito(fora.finalCartao, cliente, { exigirCartaoCadastrado: l.exigirCartaoCadastrado !== false })
      // Link vencido ou orçamento que não espera mais pagamento: a reserva também é solta.
      const podeCobrar = aceito && aindaVale(l) && (mundo.__erpLinkServicos?.aindaRecebe(banco, String(l.orcamentoId)) ?? true)
      if (podeCobrar) {
        fora = await conector.capturar(idNoProvedor)
      } else {
        const final = fora.finalCartao
        await conector.liberar(idNoProvedor)
        if (!aceito) {
          await alterarBanco((b) => {
            const alvo = colecao(b, 'linksCartao').find((x) => x.id === id)
            if (alvo && alvo.situacao === 'ativa') {
              alvo.ultimaRecusa = {
                mensagem: `O cliente tentou pagar com o cartão final ${final || '(não informado)'}, que não está no cadastro dele. Nada foi cobrado.`,
                final,
                em: new Date().toISOString(),
              }
            }
          })
        }
        return (await lerLink(id)) ?? l
      }
    }
  } catch {
    return l
  }
  const vencido = Date.now() > new Date(String(l.expiraEm)).getTime()
  const nova: SituacaoLinkCartao = fora.situacao === 'paga' ? 'paga' : fora.situacao === 'cancelada' ? 'cancelada' : vencido ? 'expirada' : 'ativa'
  if (nova === 'ativa') return l
  // Venceu sem pagamento: o link deixa de valer também na empresa de pagamento.
  if (nova === 'expirada') await conector.cancelar(idNoProvedor).catch(() => undefined)
  return alterarBanco((b) => {
    const alvo = colecao(b, 'linksCartao').find((x) => x.id === id)
    if (!alvo) return null
    if (alvo.situacao === 'ativa') {
      alvo.situacao = nova
      alvo.situacaoNoProvedor = fora.situacaoOriginal
      if (nova === 'paga') {
        Object.assign(alvo, { pagoEm: fora.pagoEm ?? new Date().toISOString(), finalCartao: fora.finalCartao, bandeira: fora.bandeira, autorizacao: fora.autorizacao })
        delete alvo.ultimaRecusa
      }
    }
    return { ...alvo }
  })
}

async function lerLink(id: string): Promise<Registro | null> {
  return colecao(await lerBanco(), 'linksCartao').find((x) => x.id === id) ?? null
}

/** Links que o vendedor gerou e ainda não viraram venda. `usuarioId` nulo = todos (Administrador). */
export async function linksAguardando(usuarioId: string | null, souEu: string): Promise<Resposta> {
  const banco = await lerBanco()
  const agora = Date.now()
  const UM_DIA = 24 * 60 * 60_000
  const meus = colecao(banco, 'linksCartao').filter((l) => {
    if (l.descartada) return false
    if (usuarioId && l.criadoPorId !== usuarioId) return false
    if (l.usadaEm) return agora - new Date(String(l.usadaEm)).getTime() < configuracaoDaRonda.mostrarConcluidosMs
    if (l.situacao === 'ativa' || l.situacao === 'paga') return true
    if (l.situacao === 'cancelada' && l.canceladaEm) return agora - new Date(String(l.canceladaEm)).getTime() < 2 * 60 * 60_000
    return agora - new Date(String(l.expiraEm)).getTime() < UM_DIA
  })
  const lista = meus
    .map((l) => ({
      ...paraTela(l),
      situacao: l.usadaEm ? ('concluida' as const) : (String(l.situacao) as SituacaoLinkCartao),
      venda: l.usadaEm ? vendaDoLink(banco, l) : null,
      concluidaPeloSistema: l.concluidaPeloSistema === true,
      meu: l.criadoPorId === souEu,
    }))
    .sort((a, b) => b.criadoEm.localeCompare(a.criadoEm))
  return { corpo: { links: lista } }
}

// ─── Trava do orçamento e cancelamento ───────────────────────────────────────

/** O link do orçamento que o cliente ainda pode pagar, ou que já pagou e ainda não virou venda. */
export function linkEmAbertoDoOrcamento(banco: Banco, orcamentoId: string): Registro | null {
  const doOrcamento = colecao(banco, 'linksCartao').filter((l) => l.orcamentoId === orcamentoId && !l.usadaEm)
  return doOrcamento.find((l) => l.situacao === 'paga') ?? doOrcamento.find((l) => aindaVale(l)) ?? null
}

/** Orçamento com link em aberto não se altera. Devolve a frase da trava ('' = pode alterar). */
export function travaDoLinkNoOrcamento(banco: Banco, orcamento: Registro): string {
  const l = linkEmAbertoDoOrcamento(banco, String(orcamento.id))
  if (!l) return ''
  if (l.situacao === 'paga') {
    return `O cliente já pagou o link de cartão de ${reais(l.valor)} do orçamento nº ${orcamento.numero}: ele não pode mais ser alterado. Conclua o recebimento.`
  }
  return `Há um link de cartão de ${reais(l.valor)} enviado ao cliente no orçamento nº ${orcamento.numero} (vale até ${diaEHora(l.expiraEm)}). Para alterar o orçamento, cancele o link antes.`
}

export async function linkDoOrcamento(orcamentoId: string): Promise<Resposta> {
  const banco = await lerBanco()
  const o = colecao(banco, 'orcamentos').find((x) => x.id === orcamentoId)
  const l = o ? linkEmAbertoDoOrcamento(banco, orcamentoId) : null
  if (!o || !l) return { corpo: { link: null, trava: '' } }
  return { corpo: { link: paraTela(l), trava: travaDoLinkNoOrcamento(banco, o) } }
}

const JA_PAGO = 'O cliente já pagou este link: ele não pode mais ser cancelado. Conclua o recebimento.'

/** Cancela o link na empresa de pagamento. Só dá por cancelado quando ela confirma. */
export async function cancelarLinkCartao(id: string, quem: string, motivo = ''): Promise<Resposta> {
  // Confere antes: o cliente pode ter acabado de pagar.
  const l = await consultarLinkCartao(id)
  if (!l) return falha('Link de cartão não encontrado.', 404)
  if (l.usadaEm) return falha('Este link já virou venda: não há o que cancelar.', 409)
  if (l.situacao === 'paga') return falha(JA_PAGO, 409)
  if (l.situacao !== 'ativa') return { corpo: { link: paraTela(l) } }
  const conector = conectorDoLinkCartao(l.provedor)
  if (!conector) return falha(`A empresa de pagamento deste link não está mais disponível: o sistema não consegue cancelá-lo. Ele vale até ${diaEHora(l.expiraEm)}.`, 409)
  let fora: LinkNoProvedor
  try {
    fora = await conector.cancelar(String(l.idNoProvedor))
  } catch (e) {
    return falha(`A empresa de pagamento não confirmou o cancelamento do link, que continua valendo: ${mensagemDe(e)} Tente de novo em instantes.`, 502)
  }
  if (fora.situacao === 'paga' || fora.situacao === 'autorizada') {
    const depois = await consultarLinkCartao(id)
    if (depois?.situacao === 'paga') return falha(JA_PAGO, 409)
    return falha('O cliente está pagando o link agora: o cancelamento não foi confirmado e o link continua valendo. Tente de novo em instantes.', 409)
  }
  if (fora.situacao !== 'cancelada') return falha('A empresa de pagamento não confirmou o cancelamento do link, que continua valendo. Tente de novo em instantes.', 502)
  const atualizado = await alterarBanco((b) => {
    const alvo = colecao(b, 'linksCartao').find((x) => x.id === id)
    if (!alvo) return null
    if (alvo.situacao === 'ativa') Object.assign(alvo, { situacao: 'cancelada', canceladaEm: new Date().toISOString(), canceladaPor: quem, motivoCancelamento: motivo })
    return { ...alvo }
  })
  return atualizado ? { corpo: { link: paraTela(atualizado) } } : falha('Link de cartão não encontrado.', 404)
}

/**
 * Links do orçamento que o cliente ainda pode ter pago e que não fazem parte deste recebimento.
 * `soOsQueValem`: deixa de fora os vencidos (já conferidos na empresa de pagamento).
 */
export function linksNaoCitadosEmAberto(banco: Banco, orcamentoId: string, citado: string, soOsQueValem = false): Registro[] {
  return colecao(banco, 'linksCartao').filter(
    (l) => l.orcamentoId === orcamentoId && !l.usadaEm && (l.situacao === 'ativa' || l.situacao === 'paga') && l.id !== citado && (!soOsQueValem || l.situacao === 'paga' || aindaVale(l))
  )
}

const UM_DIA_MS = 24 * 60 * 60_000

/**
 * Antes de receber o orçamento de outra forma: cancela na empresa de pagamento os links que ainda valem
 * e confere os vencidos. Devolve o motivo para não receber ('' = pode): o cliente já pagou ou o
 * cancelamento não foi confirmado.
 */
export async function encerrarLinksNaoCitados(orcamentoId: string, citado: string): Promise<string> {
  for (const l of linksNaoCitadosEmAberto(await lerBanco(), orcamentoId, citado)) {
    const id = String(l.id)
    const valor = reais(l.valor)
    const jaPago = `O cliente já pagou o link de cartão de ${valor} deste orçamento. Não receba de novo: conclua pelo link já pago (Vendas › Orçamentos, quadro Links de cartão).`
    if (l.situacao === 'paga') return jaPago
    if (aindaVale(l)) {
      const r = await cancelarLinkCartao(id, 'Sistema', 'O orçamento foi recebido de outra forma.')
      if ((r.status ?? 200) < 400) continue
      if ((await lerLink(id))?.situacao === 'paga') return jaPago
      return `Este orçamento tem um link de cartão de ${valor} que o cliente ainda pode pagar. Para não receber duas vezes, o link precisa ser cancelado antes, e isso não foi possível: ${(r.corpo as { mensagem?: string }).mensagem ?? ''}`.trim()
    }
    const depois = await consultarLinkCartao(id)
    if (depois?.situacao === 'paga') return jaPago
    // Venceu há pouco e a empresa de pagamento não respondeu: pode ter sido pago no último instante.
    if (depois?.situacao === 'ativa' && conectorDoLinkCartao(l.provedor) && Date.now() - new Date(String(l.expiraEm)).getTime() < UM_DIA_MS) {
      return `O link de cartão de ${valor} deste orçamento venceu, mas ainda não foi possível confirmar na empresa de pagamento se o cliente pagou antes. Para não receber duas vezes, tente de novo em instantes.`
    }
  }
  return ''
}

/** O orçamento foi recebido de outro jeito (ou perdido): os links ainda em aberto dele deixam de valer. */
export async function cancelarLinksEmAbertoDoOrcamento(orcamentoId: string, motivo: string): Promise<void> {
  const banco = await lerBanco()
  const abertos = colecao(banco, 'linksCartao').filter((l) => l.orcamentoId === orcamentoId && !l.usadaEm && l.situacao === 'ativa')
  for (const l of abertos) await cancelarLinkCartao(String(l.id), 'Sistema', motivo).catch(() => undefined)
}

/** Administrador: o link foi pago e a venda não vai acontecer. Devolve o valor ao cartão e tira da lista. */
export async function estornarLinkSemVenda(id: string, quem: string): Promise<Resposta> {
  const l = await lerLink(id)
  if (!l) return falha('Link de cartão não encontrado.', 404)
  if (l.usadaEm) return falha('Este link já virou venda ou já foi estornado.', 409)
  if (l.situacao !== 'paga') return falha('Só se estorna sem venda um link que o cliente já pagou.', 409)
  const conector = conectorDoLinkCartao(l.provedor)
  if (!conector) return falha('A empresa de pagamento deste link não está mais disponível: faça o estorno direto nela.', 409)
  try {
    const fora = await conector.estornar(String(l.idNoProvedor))
    if (fora.situacao !== 'cancelada') return falha('A empresa de pagamento não confirmou o estorno. Tente de novo em instantes.', 502)
  } catch (e) {
    return falha(`A empresa de pagamento não confirmou o estorno: ${mensagemDe(e)}`, 502)
  }
  return alterarBanco((b): Resposta => {
    const alvo = colecao(b, 'linksCartao').find((x) => x.id === id)
    if (!alvo) return falha('Link de cartão não encontrado.', 404)
    if (alvo.usadaEm) return falha('Este link já virou venda ou já foi estornado.', 409)
    Object.assign(alvo, { usadaEm: new Date().toISOString(), descartada: true, descartadaPor: quem, pedidoNumero: null })
    return { corpo: { ok: true } }
  })
}

// ─── Conclusão pelo servidor ─────────────────────────────────────────────────

export type ServicosDoLink = {
  concluir(link: Registro, automatico: boolean): Promise<{ status: number; corpo: Record<string, unknown> }>
  aindaRecebe(banco: Banco, orcamentoId: string): boolean
}
const mundo = globalThis as { __erpLinkServicos?: ServicosDoLink; __erpLinkRelogio?: ReturnType<typeof setInterval>; __erpLinkVarrer?: () => Promise<void> }

export function registrarServicosDoLink(servicos: ServicosDoLink) {
  mundo.__erpLinkServicos = servicos
}

const concluindo = new Map<string, Promise<Resposta>>()

/** Conclui a venda de um link já pago. Chamadas ao mesmo tempo (tela e servidor) dão o mesmo resultado. */
export function concluirLinkPago(id: string, automatico = false): Promise<Resposta> {
  const correndo = concluindo.get(id)
  if (correndo) return correndo
  const promessa = concluirDeVerdade(id, automatico).finally(() => concluindo.delete(id))
  concluindo.set(id, promessa)
  return promessa
}

async function concluirDeVerdade(id: string, automatico: boolean): Promise<Resposta> {
  const banco = await lerBanco()
  const l = colecao(banco, 'linksCartao').find((x) => x.id === id)
  if (!l) return falha('Link de cartão não encontrado.', 404)
  if (l.descartada) return falha('Este link foi estornado sem venda.', 409)
  if (l.usadaEm) return { corpo: { jaConcluido: true, venda: vendaDoLink(banco, l) } }
  if (l.situacao !== 'paga') return falha('A empresa de pagamento ainda não confirmou este link.', 409)
  const servicos = mundo.__erpLinkServicos
  if (!servicos) return falha('O servidor ainda está iniciando. Tente de novo em instantes.', 503)
  let r: { status: number; corpo: Record<string, unknown> }
  try {
    r = await servicos.concluir(l, automatico)
  } catch (e) {
    r = { status: 500, corpo: { mensagem: e instanceof Error ? e.message : 'Erro inesperado ao concluir o recebimento.' } }
  }
  const deuCerto = r.status >= 200 && r.status < 300
  await alterarBanco((b) => {
    const alvo = colecao(b, 'linksCartao').find((x) => x.id === id)
    if (!alvo) return
    if (deuCerto) {
      delete alvo.pendencia
      if (automatico) alvo.concluidaPeloSistema = true
    } else {
      alvo.pendencia = { mensagem: String(r.corpo.mensagem ?? 'Não foi possível concluir o recebimento.'), em: new Date().toISOString() }
    }
  })
  return { corpo: r.corpo, status: r.status }
}

let varrendo = false

/** A ronda do servidor: confere os links em aberto, conclui a venda dos pagos e cancela os de orçamento que não espera mais pagamento. */
export async function varrerLinksEmAberto(): Promise<void> {
  if (varrendo) return
  varrendo = true
  try {
    const banco = await lerBanco()
    const servicos = mundo.__erpLinkServicos
    const abertos = colecao(banco, 'linksCartao').filter((l) => !l.usadaEm && (l.situacao === 'ativa' || l.situacao === 'paga'))
    for (const l of abertos) {
      const id = String(l.id)
      let pago = l.situacao === 'paga'
      if (!pago) {
        const idade = Date.now() - new Date(String(l.criadoEm)).getTime()
        const espaco = idade < 60 * 60_000 ? configuracaoDaRonda.consultaRecenteMs : configuracaoDaRonda.consultaAntigaMs
        if (Date.now() - (ultimaConsulta.get(id) ?? 0) < espaco) continue
        if (servicos && aindaVale(l) && !servicos.aindaRecebe(banco, String(l.orcamentoId))) {
          await cancelarLinkCartao(id, 'Sistema', 'O orçamento não espera mais pagamento.').catch(() => undefined)
          continue
        }
        pago = (await consultarLinkCartao(id).catch(() => null))?.situacao === 'paga'
      }
      if (!pago) continue
      const tentouEm = new Date(String((l.pendencia as { em?: unknown } | undefined)?.em ?? 0)).getTime()
      if (tentouEm && Date.now() - tentouEm < configuracaoDaRonda.novaTentativaMs) continue
      await concluirLinkPago(id, true).catch(() => undefined)
    }
  } finally {
    varrendo = false
  }
}

/** Liga a ronda (uma por processo). A rota chama ao ser carregada; os testes não ligam. */
export function ligarVarreduraDoLink() {
  mundo.__erpLinkVarrer = varrerLinksEmAberto
  if (mundo.__erpLinkRelogio || process.env.VITEST) return
  mundo.__erpLinkRelogio = setInterval(() => void mundo.__erpLinkVarrer?.().catch(() => undefined), configuracaoDaRonda.intervaloVarreduraMs)
  mundo.__erpLinkRelogio.unref?.()
}

// ─── Recebimento ─────────────────────────────────────────────────────────────

/** Recebimento por link: tem de ser deste orçamento, do valor e das parcelas da venda, pago e ainda não usado. */
export function conferirLinkDoRecebimento(banco: Banco, id: unknown, orcamentoId: string, total: number, parcelas: number): { erro: string } | { link: Registro } {
  const l = colecao(banco, 'linksCartao').find((x) => x.id === String(id ?? ''))
  if (!l || l.orcamentoId !== orcamentoId) return { erro: 'O link de cartão não é deste orçamento.' }
  if (l.usadaEm) return { erro: 'Este link de cartão já foi usado em outro recebimento.' }
  if (l.situacao !== 'paga') return { erro: 'A empresa de pagamento ainda não confirmou este link.' }
  if (centavos(l.valor) !== centavos(total)) return { erro: 'O valor da venda mudou depois que o link foi gerado.' }
  if (Number(l.parcelas) !== parcelas) return { erro: 'As parcelas da venda não são as do link pago.' }
  return { link: l }
}

/** Marca o link como usado e devolve o que fica guardado no pagamento da venda. */
export function marcarLinkUsado(link: Registro, pedidoNumero: unknown) {
  link.usadaEm = new Date().toISOString()
  link.pedidoNumero = pedidoNumero ?? null
  return {
    linkId: String(link.id),
    idNoProvedor: String(link.idNoProvedor ?? ''),
    provedor: String(link.provedorNome ?? link.provedor ?? ''),
    simulado: link.simulado === true,
    finalCartao: String(link.finalCartao ?? ''),
    bandeira: String(link.bandeira ?? ''),
    autorizacao: String(link.autorizacao ?? ''),
    pagoEm: link.pagoEm ? String(link.pagoEm) : null,
  }
}

// ─── Página de pagamento do simulador (sem login) ────────────────────────────

const TOKEN = /^[0-9a-f-]{36}$/i

/** Rotas /link-cartao-publico/:token… — só existem para links do simulador. */
export async function tratarLinkCartaoPublico(metodo: string, segmentos: string[], corpo: Record<string, unknown>): Promise<Resposta> {
  const token = segmentos[1] ?? ''
  if (!TOKEN.test(token)) return falha('Link inválido.', 404)
  const banco = await lerBanco()
  const l = colecao(banco, 'linksCartao').find((x) => x.token === token && x.provedor === 'simulador')
  if (!l) return falha('Este link de pagamento não existe.', 404)
  const resumo = (x: Registro) => ({
    valor: Number(x.valor) || 0,
    parcelas: Number(x.parcelas) || 1,
    descricao: `Orçamento ${x.orcamentoNumero}`,
    situacao: x.usadaEm || x.situacao === 'paga' ? 'paga' : aindaVale(x) ? 'ativa' : x.situacao === 'ativa' ? 'expirada' : String(x.situacao),
    expiraEm: String(x.expiraEm ?? ''),
  })
  if (metodo === 'GET' && segmentos.length === 2) return { corpo: { link: resumo(l) } }
  if (metodo === 'POST' && segmentos[2] === 'pagar' && segmentos.length === 3) {
    const final = String(corpo.finalCartao ?? '').replace(/\D/g, '')
    if (final.length !== 4) return falha('Informe os 4 últimos dígitos do cartão.')
    if (!aindaVale(l)) return falha('Este link não vale mais. Peça outro ao vendedor.', 409)
    if (simuladorBloqueado(banco)) return falha('O simulador de pagamento só funciona em ambiente de teste.', 409)
    // O simulador "reserva" o valor no cartão; quem decide cobrar ou soltar é a conferência do sistema.
    const reservou = await alterarBanco((b) => {
      const s = colecao(b, 'linksCartaoSimulador').find((x) => x.id === l.idNoProvedor)
      if (!s || s.situacao !== 'ativa') return false
      Object.assign(s, { situacao: 'autorizada', finalCartao: final })
      return true
    })
    if (!reservou) return falha('Este link não vale mais. Peça outro ao vendedor.', 409)
    const depois = await consultarLinkCartao(String(l.id))
    if (depois?.situacao === 'paga') return { corpo: { link: resumo(depois), mensagem: 'Pagamento aprovado.' } }
    return falha('Este cartão não está autorizado para esta compra, e nada foi cobrado. Use o cartão que você cadastrou com a loja ou fale com o vendedor.', 409)
  }
  return falha('Rota não encontrada.', 404)
}
