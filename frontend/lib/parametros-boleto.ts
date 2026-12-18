export type ParametroBoletoListaItem = {
  id: string
  nome: string
  banco: string | null
  ambiente: string | null
  padrao: boolean
  ativo: boolean
  ultimoTesteEm: string | null
  ultimoTesteSucesso: boolean | null
  /** Banco com integração: lista do que ainda falta para emitir (vazia = pronto). */
  faltas?: string[]
  integrado?: boolean
  /** Só o que falta nas credenciais (a lista de bancos conectados mostra isto). */
  faltasConexao?: string[]
  /** Pix por QR Code: este é o banco escolhido, a chave que recebe e o que falta. */
  pixAtivo?: boolean
  pixChave?: string | null
  pixDisponivel?: boolean
  pixFaltas?: string[]
  /** Extrato e saldo: este é o banco escolhido e a conta do sistema que recebe os lançamentos. */
  extratoAtivo?: boolean
  extratoContaId?: string | null
  extratoDisponivel?: boolean
  extratoFaltas?: string[]
  /** Conta do sistema deste banco conectado (uma só, usada por todos os serviços dele). */
  contaId?: string | null
  contaNome?: string | null
  /** Os serviços deste banco usavam contas diferentes: a tela pede para escolher uma. */
  contasEmConflito?: string[]
  /** Chave Pix gravada fora do banco, oferecida para gravar nele. */
  pixChaveSugerida?: string | null
  /** Último teste das permissões, por serviço. */
  testes?: { servico: string; nome: string; sucesso: boolean; mensagem: string }[] | null
  testadoEm?: string | null
  /** Regras do boleto, gravadas no banco conectado. */
  valorMinimo?: number | null
  valorMaximo?: number | null
  prazoMedioMaximoDias?: number | null
  permitirParcelamento?: boolean
  quantidadeMaximaParcelas?: number | null
  multaAtrasoPercentual?: number | null
  jurosAtrasoPercentualDia?: number | null
  permitirPagamentoAposVencimento?: boolean
  diasMaximosAposVencimento?: number | null
  negativarAutomaticamente?: boolean
  diasParaNegativar?: number | null
  contaRecebimentoId?: string | null
  avisoAtivoEm?: string | null
  avisoEndereco?: string | null
}

/** O que cada banco pede para conversar com a API dele. A tela mostra só estes campos. */
export type CredencialBoleto = 'clientId' | 'clientSecret' | 'certificado' | 'chavePrivada' | 'contaCorrente'

/** Um serviço que a API do banco oferece (boleto, Pix, extrato...). */
export type ServicoBanco = {
  codigo: 'boleto' | 'pix' | 'extrato' | 'pagamentos'
  nome: string
  /** O que o serviço faz, em uma frase. */
  descricao: string
  /** true = já funciona no sistema; false = o banco oferece, mas o sistema ainda não usa. */
  ligado: boolean
}

export type BancoBoleto = {
  codigo: string
  nome: string
  /** Código de compensação (FEBRABAN). */
  febraban: string
  /** true = o sistema emite de verdade neste banco; false = só boleto de teste em Homologação. */
  integrado: boolean
  credenciais: CredencialBoleto[]
  /** Onde a pessoa consegue as credenciais. */
  ajuda?: string
  /** O que a API deste banco oferece. Para ligar um serviço novo: conector + `ligado: true`. */
  servicos?: ServicoBanco[]
}

/**
 * Catálogo de bancos do boleto. Para ligar um banco novo: criar o conector em
 * lib/servidor/boleto-bancos/ e marcar `integrado: true` aqui com as credenciais que ele pede.
 */
export const BANCOS_BOLETO: BancoBoleto[] = [
  {
    codigo: 'inter',
    nome: 'Banco Inter',
    febraban: '077',
    integrado: true,
    credenciais: ['clientId', 'clientSecret', 'certificado', 'chavePrivada', 'contaCorrente'],
    ajuda:
      'No Internet Banking PJ do Inter: Soluções para sua empresa › Nova integração. Marque as permissões de Cobrança (emitir e consultar boletos) para o QR Code do Pix, as de Pix (consultar e emitir cobrança imediata) e, para o extrato, a de consultar extrato e saldo. O Inter entrega o Client ID, o Client Secret e dois arquivos: o certificado (.crt) e a chave (.key).',
    servicos: [
      {
        codigo: 'boleto',
        nome: 'Boleto com Pix (cobrança)',
        descricao: 'Emite o boleto no banco, busca o PDF, cancela e dá baixa no título quando o cliente paga.',
        ligado: true,
      },
      {
        codigo: 'pix',
        nome: 'Pix (cobrança por QR Code)',
        descricao: 'O caixa gera o QR Code do valor da venda e o sistema confere no banco se o cliente pagou.',
        ligado: true,
      },
      {
        codigo: 'extrato',
        nome: 'Extrato e saldo',
        descricao: 'Traz o saldo e o extrato da conta para conferir com os lançamentos do sistema.',
        ligado: true,
      },
    ],
  },
  { codigo: 'itau', nome: 'Itaú', febraban: '341', integrado: false, credenciais: [] },
  { codigo: 'bradesco', nome: 'Bradesco', febraban: '237', integrado: false, credenciais: [] },
  { codigo: 'banco_do_brasil', nome: 'Banco do Brasil', febraban: '001', integrado: false, credenciais: [] },
  { codigo: 'santander', nome: 'Santander', febraban: '033', integrado: false, credenciais: [] },
  { codigo: 'sicoob', nome: 'Sicoob', febraban: '756', integrado: false, credenciais: [] },
  { codigo: 'c6', nome: 'C6', febraban: '336', integrado: false, credenciais: [] },
]

/** Bancos que a tela deixa escolher: só os que o sistema integra de verdade. */
export const BANCOS_INTEGRADOS: BancoBoleto[] = BANCOS_BOLETO.filter((b) => b.integrado)

export function bancoBoleto(codigo: string | null | undefined): BancoBoleto | null {
  return BANCOS_BOLETO.find((b) => b.codigo === codigo) ?? null
}

const ROTULOS_AMBIENTE: Record<string, string> = {
  producao: 'Produção',
  homologacao: 'Homologação',
}

export function rotuloBancoParametro(codigo: string | null | undefined): string {
  if (!codigo) return '—'
  return bancoBoleto(codigo)?.nome ?? codigo
}

export function rotuloAmbienteParametro(codigo: string | null | undefined): string {
  if (!codigo) return '—'
  return ROTULOS_AMBIENTE[codigo] ?? codigo
}

/** Situação do boleto dentro do sistema. */
export type SituacaoBoleto = 'pendente' | 'processando' | 'emitido' | 'pago' | 'cancelado' | 'falha'

export const ROTULO_SITUACAO_BOLETO: Record<SituacaoBoleto, string> = {
  pendente: 'Aguardando envio ao banco',
  processando: 'Em processamento no banco',
  emitido: 'Emitido',
  pago: 'Pago',
  cancelado: 'Cancelado',
  falha: 'Falhou',
}

export function rotuloSituacaoBoleto(situacao: string | null | undefined): string {
  return ROTULO_SITUACAO_BOLETO[situacao as SituacaoBoleto] ?? 'Emitido'
}

/** Linha da tela de boletos emitidos. */
export type BoletoDaLista = {
  contaId: string
  codigo: string
  cliente: string
  documento: string
  vencimento: string
  valor: number
  statusConta: string
  situacao: SituacaoBoleto
  banco: string | null
  ambiente: string | null
  parametroNome: string
  simulado: boolean
  nossoNumero: string
  linhaDigitavel: string
  pixCopiaECola: string
  erro: string
  aviso: string
  emitidoEm: string | null
  pagoEm: string | null
}
