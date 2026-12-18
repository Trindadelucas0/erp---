/**
 * Contrato que todo banco de boleto cumpre. O resto do sistema só fala com esta interface:
 * trocar de banco é trocar o parâmetro padrão, sem mexer em venda, baixa ou tela.
 */

export type AmbienteBoleto = 'producao' | 'homologacao'

export type CredenciaisBoleto = {
  ambiente: AmbienteBoleto
  clientId: string
  clientSecret: string
  /** Certificado e chave em texto PEM (o que vem nos arquivos .crt e .key). */
  certificadoPem: string
  chavePem: string
  contaCorrente: string
}

export type PagadorBoleto = {
  cpfCnpj: string
  tipoPessoa: 'FISICA' | 'JURIDICA'
  nome: string
  endereco: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  uf: string
  cep: string
  email: string
}

export type PedidoDeBoleto = {
  /** Identificação do título no sistema (até 15 caracteres). */
  seuNumero: string
  valor: number
  /** AAAA-MM-DD */
  vencimento: string
  /** Dias depois do vencimento em que o boleto ainda pode ser pago (0 = não aceita). */
  diasAposVencimento: number
  multaPercentual: number
  jurosPercentualMes: number
  pagador: PagadorBoleto
}

export type SituacaoNoBanco = 'processando' | 'emitido' | 'pago' | 'cancelado' | 'falha'

export type BoletoNoBanco = {
  idNoBanco: string
  situacao: SituacaoNoBanco
  /** Texto do banco, como veio (A_RECEBER, RECEBIDO…). */
  situacaoOriginal: string
  nossoNumero: string
  linhaDigitavel: string
  codigoBarras: string
  pixCopiaECola: string
  valorRecebido: number | null
  dataSituacao: string | null
}

/** Erro com mensagem pronta para a tela (o que o banco respondeu, em português). */
export class ErroBancoBoleto extends Error {
  status: number | null
  constructor(mensagem: string, status: number | null = null) {
    super(mensagem)
    this.name = 'ErroBancoBoleto'
    this.status = status
  }
}

export type ConectorBoleto = {
  banco: string
  nome: string
  /** Menor valor de boleto que o banco aceita. */
  valorMinimo: number
  /** Prova que as credenciais funcionam; devolve a frase de sucesso. */
  testar(c: CredenciaisBoleto): Promise<string>
  emitir(c: CredenciaisBoleto, pedido: PedidoDeBoleto): Promise<{ idNoBanco: string }>
  consultar(c: CredenciaisBoleto, idNoBanco: string): Promise<BoletoNoBanco>
  /** Procura um boleto já emitido com este "seu número" (evita emitir duas vezes ao tentar de novo). */
  localizar(c: CredenciaisBoleto, seuNumero: string, vencimento: string): Promise<string | null>
  pdf(c: CredenciaisBoleto, idNoBanco: string): Promise<Buffer>
  cancelar(c: CredenciaisBoleto, idNoBanco: string, motivo: string): Promise<void>
  /** Pede ao banco para avisar o sistema quando um boleto for pago, cancelado ou expirar. */
  registrarAviso(c: CredenciaisBoleto, url: string): Promise<void>
}

// ─── Pix (cobrança imediata por QR Code) ─────────────────────────────────────

export type PedidoDePix = {
  /** Identificação da cobrança, escolhida pelo sistema (26 a 35 letras e números). */
  txid: string
  valor: number
  /** Chave Pix da empresa cadastrada no banco (a que recebe). */
  chave: string
  /** Por quantos segundos o QR Code pode ser pago. */
  expiraEmSegundos: number
  /** Texto que o cliente vê no aplicativo do banco dele (até 140 caracteres). */
  descricao: string
}

export type SituacaoPix = 'ativa' | 'paga' | 'cancelada'

export type PixNoBanco = {
  txid: string
  situacao: SituacaoPix
  /** Texto do banco, como veio (ATIVA, CONCLUIDA…). */
  situacaoOriginal: string
  copiaECola: string
  valorPago: number | null
  /** Data e hora do pagamento, como o banco informou. */
  pagoEm: string | null
  /** Identificação do Pix no Banco Central (E2E). */
  endToEndId: string
}

export type ConectorPix = {
  banco: string
  nome: string
  /** Prova que as credenciais têm a permissão de Pix; devolve a frase de sucesso. */
  testar(c: CredenciaisBoleto): Promise<string>
  criar(c: CredenciaisBoleto, pedido: PedidoDePix): Promise<PixNoBanco>
  consultar(c: CredenciaisBoleto, txid: string): Promise<PixNoBanco>
  /** Cancela a cobrança ainda não paga: o QR Code e o copia e cola deixam de valer. Devolve como ficou no banco. */
  cancelar(c: CredenciaisBoleto, txid: string): Promise<PixNoBanco>
}

// ─── Extrato e saldo ─────────────────────────────────────────────────────────

export type SaldoNoBanco = {
  disponivel: number
  /** Soma do que o banco informa como bloqueado (cheque, judicial, administrativo). */
  bloqueado: number
}

export type LancamentoNoBanco = {
  /** Identificação do lançamento no banco; vazia quando o banco não informa. */
  idNoBanco: string
  /** AAAA-MM-DD */
  data: string
  historico: string
  documento: string | null
  /** Entrada positiva, saída negativa. */
  valor: number
}

export type ConectorExtrato = {
  banco: string
  nome: string
  /** Maior período, em dias, que o banco aceita em uma consulta. */
  diasMaximos: number
  saldo(c: CredenciaisBoleto, data: string): Promise<SaldoNoBanco>
  extrato(c: CredenciaisBoleto, de: string, ate: string): Promise<LancamentoNoBanco[]>
}

export type RespostaHttp = { status: number; texto: string }

export type RequisicaoHttp = {
  url: string
  metodo: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  cabecalhos?: Record<string, string>
  corpo?: string
  certificadoPem?: string
  chavePem?: string
}

export type Transporte = (r: RequisicaoHttp) => Promise<RespostaHttp>
