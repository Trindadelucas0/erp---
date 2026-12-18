/**
 * TEF (Transferência Eletrônica de Fundos): o caixa manda o valor para o pinpad, o cliente
 * passa o cartão e o TEF devolve se aprovou, com NSU, autorização e bandeira.
 *
 * Esta camada não depende de fornecedor. A tela de recebimento fala com um `ClienteTef`
 * (lib/tef/cliente-tef.ts):
 *  - "simulador": aprova/nega sem pinpad, para homologar o fluxo;
 *  - "agente_local": um programa no computador do caixa (SiTef, PayGo, Cappta… ou um
 *    serviço próprio) que expõe o contrato HTTP descrito em lib/tef/cliente-tef.ts.
 * Para outro fornecedor, basta criar o cliente dele com o mesmo contrato.
 *
 * Configuração em Configurações › Integrações › TEF.
 */

export const PROVEDORES_TEF = [
  { valor: 'simulador', rotulo: 'Simulador (homologação, sem pinpad)' },
  { valor: 'agente_local', rotulo: 'Agente TEF local (SiTef, PayGo ou outro)' },
] as const

export type ProvedorTef = (typeof PROVEDORES_TEF)[number]['valor']

export type ConfiguracaoTef = {
  /** Liga o TEF no caixa: cartão passa pelo pinpad em vez da maquininha avulsa. */
  ativo: boolean
  provedor: ProvedorTef
  /** Agente local: endereço do serviço no computador do caixa (ex.: http://localhost:8686). */
  enderecoAgente: string
  /** Identificação da loja e do terminal no TEF (ex.: código da empresa e do PDV no SiTef). */
  codigoLoja: string
  terminal: string
  /** Permite receber no cartão sem o TEF (maquininha avulsa) quando o TEF estiver fora do ar. */
  permitirContingencia: boolean
}

export const CONFIGURACAO_TEF_PADRAO: ConfiguracaoTef = {
  ativo: false,
  provedor: 'simulador',
  enderecoAgente: 'http://localhost:8686',
  codigoLoja: '',
  terminal: '',
  permitirContingencia: true,
}

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function normalizarConfiguracaoTef(bruto: unknown): ConfiguracaoTef {
  const o = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const provedor = PROVEDORES_TEF.some((p) => p.valor === o.provedor) ? (o.provedor as ProvedorTef) : CONFIGURACAO_TEF_PADRAO.provedor
  return {
    ativo: o.ativo === true,
    provedor,
    enderecoAgente: texto(o.enderecoAgente, 200) || CONFIGURACAO_TEF_PADRAO.enderecoAgente,
    codigoLoja: texto(o.codigoLoja, 40),
    terminal: texto(o.terminal, 40),
    permitirContingencia: typeof o.permitirContingencia === 'boolean' ? o.permitirContingencia : CONFIGURACAO_TEF_PADRAO.permitirContingencia,
  }
}

/** Mensagem de erro, ou '' se a configuração pode ser gravada. */
export function validarConfiguracaoTef(c: ConfiguracaoTef): string {
  if (!c.ativo) return ''
  if (c.provedor === 'agente_local') {
    if (!/^https?:\/\/[^\s/]+(:\d+)?(\/.*)?$/i.test(c.enderecoAgente)) return 'Endereço do agente TEF inválido (ex.: http://localhost:8686).'
    if (!c.codigoLoja) return 'Informe o código da loja no TEF.'
    if (!c.terminal) return 'Informe o terminal (PDV) no TEF.'
  }
  return ''
}

/** Formas que passam pelo TEF. */
export function formaUsaTef(forma: string): forma is 'cartao_credito' | 'cartao_debito' {
  return forma === 'cartao_credito' || forma === 'cartao_debito'
}

export type PedidoTef = {
  /** Identificador desta tentativa (o mesmo vai para o servidor e para o cancelamento). */
  transacaoId: string
  forma: 'cartao_credito' | 'cartao_debito'
  valor: number
  parcelas: number
  /** Referência que aparece no TEF (ex.: "Orçamento 14"). */
  referencia: string
}

/** Situação da transação, escrita na tela do caixa. */
export type EstadoTef = 'ocioso' | 'aguardando_cartao' | 'processando' | 'aprovada' | 'negada' | 'cancelada' | 'erro'

export const TEXTO_ESTADO_TEF: Record<EstadoTef, string> = {
  ocioso: 'Pronto para passar o cartão.',
  aguardando_cartao: 'Aguardando o cartão: insira, passe ou aproxime no pinpad.',
  processando: 'Processando com a operadora… não retire o cartão.',
  aprovada: 'Transação aprovada.',
  negada: 'Transação negada.',
  cancelada: 'Transação cancelada.',
  erro: 'Falha na comunicação com o TEF.',
}

/** Dados da transação aprovada que o servidor grava no pagamento. */
export type DadosTef = {
  provedor: ProvedorTef
  transacaoId: string
  nsu: string
  codigoAutorizacao: string
  bandeira: string
  /** Comprovantes (via do cliente e do estabelecimento) como o TEF devolve. */
  comprovanteCliente: string
  comprovanteLoja: string
  aprovadoEm: string
}

export type RespostaTef =
  | ({ estado: 'aprovada' } & Omit<DadosTef, 'provedor' | 'transacaoId' | 'aprovadoEm'> & { mensagem?: string })
  | { estado: 'negada' | 'cancelada' | 'erro'; mensagem: string }

/**
 * Confere o que veio da tela em `tef` (pagamento aprovado no TEF). Devolve os dados limpos
 * ou o erro. NSU e autorização são obrigatórios: sem eles não há como conciliar nem estornar.
 */
export function lerDadosTef(bruto: unknown, provedor: ProvedorTef): { dados: DadosTef } | { erro: string } {
  if (!bruto || typeof bruto !== 'object') return { erro: 'Dados do TEF ausentes.' }
  const o = bruto as Record<string, unknown>
  const dados: DadosTef = {
    provedor,
    transacaoId: texto(o.transacaoId, 80),
    nsu: texto(o.nsu, 40),
    codigoAutorizacao: texto(o.codigoAutorizacao, 40),
    bandeira: texto(o.bandeira, 40),
    comprovanteCliente: texto(o.comprovanteCliente, 4000),
    comprovanteLoja: texto(o.comprovanteLoja, 4000),
    aprovadoEm: new Date().toISOString(),
  }
  if (!dados.transacaoId) return { erro: 'TEF: identificador da transação ausente.' }
  if (!dados.nsu || !dados.codigoAutorizacao) return { erro: 'TEF: a transação veio sem NSU ou autorização. Passe o cartão de novo.' }
  return { dados }
}
