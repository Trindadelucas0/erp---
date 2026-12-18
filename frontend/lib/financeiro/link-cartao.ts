/**
 * Link de pagamento por cartão de crédito: o vendedor gera o link no orçamento, envia ao cliente,
 * e o cliente paga digitando o cartão na página da empresa de pagamento.
 *
 * Esta camada não depende de fornecedor (como o TEF). O servidor fala com um conector
 * (lib/servidor/link-cartao.ts):
 *  - "simulador": página de pagamento de teste, dentro do próprio sistema, para homologar o fluxo;
 *  - uma empresa de pagamento de verdade entra criando o conector dela com o mesmo contrato.
 *
 * Regras:
 *  - só cliente autorizado no cadastro recebe link (Clientes › Contato);
 *  - se a configuração exigir, só vale cartão cujo final (4 últimos dígitos) está no cadastro do
 *    cliente: o cartão é primeiro reservado (pré-autorização), o final é conferido e só então cobrado;
 *  - o valor vem sempre do orçamento.
 *
 * Configuração em Configurações › Integrações › Link de cartão.
 */

/** Liberação do cargo (Pessoas › Cargos › Clientes) para autorizar o cliente e cadastrar os finais; começa desligada. */
export const LIBERACAO_AUTORIZAR_LINK_CARTAO = 'clientes/campo:link-cartao'

export const PROVEDORES_LINK_CARTAO = [{ valor: 'simulador', rotulo: 'Simulador (teste, não movimenta dinheiro)' }] as const

export type ProvedorLinkCartao = (typeof PROVEDORES_LINK_CARTAO)[number]['valor']

export type ConfiguracaoLinkCartao = {
  /** Liga o link de cartão na tela do orçamento. */
  ativo: boolean
  provedor: ProvedorLinkCartao
  /** Por quantas horas o link vale depois de gerado. */
  validadeHoras: number
  /** Máximo de parcelas que o vendedor pode oferecer no link (a condição do orçamento pode limitar mais). */
  parcelasMaximas: number
  /** Só aceita cartão cujo final está no cadastro do cliente. */
  exigirCartaoCadastrado: boolean
  /** Cartão de crédito (Financeiro › Cartões de Pagamento) que dá as taxas e os prazos dos recebíveis do link. */
  cartaoId: string
}

export const CONFIGURACAO_LINK_CARTAO_PADRAO: ConfiguracaoLinkCartao = {
  ativo: false,
  provedor: 'simulador',
  validadeHoras: 24,
  parcelasMaximas: 1,
  exigirCartaoCadastrado: true,
  cartaoId: '',
}

const inteiro = (v: unknown, padrao: number, min: number, max: number) => {
  const n = Math.round(Number(v))
  return Number.isFinite(n) && n >= min && n <= max ? n : padrao
}

export function normalizarConfiguracaoLinkCartao(bruto: unknown): ConfiguracaoLinkCartao {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const p = CONFIGURACAO_LINK_CARTAO_PADRAO
  return {
    ativo: o.ativo === true,
    provedor: PROVEDORES_LINK_CARTAO.some((x) => x.valor === o.provedor) ? (o.provedor as ProvedorLinkCartao) : p.provedor,
    validadeHoras: inteiro(o.validadeHoras, p.validadeHoras, 1, 168),
    parcelasMaximas: inteiro(o.parcelasMaximas, p.parcelasMaximas, 1, 18),
    exigirCartaoCadastrado: typeof o.exigirCartaoCadastrado === 'boolean' ? o.exigirCartaoCadastrado : p.exigirCartaoCadastrado,
    cartaoId: typeof o.cartaoId === 'string' ? o.cartaoId : '',
  }
}

/** Mensagem de erro, ou '' se a configuração pode ser gravada. */
export function validarConfiguracaoLinkCartao(c: ConfiguracaoLinkCartao): string {
  if (!c.ativo) return ''
  if (!c.cartaoId) return 'Escolha o cartão de crédito que dá as taxas do link (cadastrado em Financeiro › Cartões de Pagamento).'
  return ''
}

/** Finais de cartão (4 dígitos) a partir do que foi digitado: "1234, 5678" → ['1234', '5678']. */
export function normalizarFinaisDeCartao(bruto: unknown): string[] {
  const partes = Array.isArray(bruto) ? bruto.map(String) : String(bruto ?? '').split(/[^0-9]+/)
  const finais: string[] = []
  for (const p of partes) {
    const d = p.replace(/\D/g, '')
    if (d.length === 4 && !finais.includes(d)) finais.push(d)
  }
  return finais.slice(0, 20)
}

/** O que foi digitado tem algum pedaço que não é um final de 4 dígitos? (para a tela avisar) */
export function finaisDeCartaoInvalidos(texto: string): string[] {
  return texto
    .split(/[\s,;]+/)
    .map((p) => p.trim())
    .filter((p) => p && !/^\d{4}$/.test(p))
}

export type ClienteDoLink = Record<string, unknown> | null | undefined

/** Por que este cliente não pode receber link de cartão (texto para a tela), ou ''. */
export function recusaDoClienteNoLink(cliente: ClienteDoLink, config: Pick<ConfiguracaoLinkCartao, 'exigirCartaoCadastrado'>): string {
  if (!cliente) return 'Link de cartão só para cliente cadastrado. Escolha o cliente do cadastro no orçamento.'
  if (cliente.linkCartaoAutorizado !== true) {
    return 'Este cliente não está autorizado a pagar por link de cartão. A autorização fica no cadastro do cliente (Clientes › Contato).'
  }
  if (config.exigirCartaoCadastrado && !normalizarFinaisDeCartao(cliente.linkCartaoFinais).length) {
    return 'Este cliente não tem nenhum final de cartão cadastrado. Cadastre o final do cartão dele (Clientes › Contato) antes de gerar o link.'
  }
  return ''
}

/** O final do cartão usado confere com o cadastro do cliente? */
export function finalDeCartaoAceito(final: string, cliente: ClienteDoLink, config: Pick<ConfiguracaoLinkCartao, 'exigirCartaoCadastrado'>): boolean {
  if (!config.exigirCartaoCadastrado) return true
  return normalizarFinaisDeCartao(cliente?.linkCartaoFinais).includes(final)
}

export type SituacaoLinkCartao = 'ativa' | 'paga' | 'cancelada' | 'expirada'

export const ROTULO_SITUACAO_LINK_CARTAO: Record<SituacaoLinkCartao | 'concluida', string> = {
  ativa: 'aguardando o cliente pagar',
  paga: 'pago',
  cancelada: 'cancelado',
  expirada: 'vencido sem pagamento',
  concluida: 'recebido',
}
