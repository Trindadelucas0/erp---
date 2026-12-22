/**
 * Agendamento da entrega no orçamento (tipo de entrega "Entregar"): data + período.
 * O limite de dias vem de Configurações › Vendas › Parâmetros de vendas.
 */
import { somarDiasCivil } from './orcamento-layout'
import {
  REGRAS_PAGAMENTO_PADRAO,
  normalizarRegrasPagamento,
  validarRegrasPagamento,
  type RegrasPagamento,
} from './financeiro/regras-pagamento'

export type PeriodoEntrega = 'manha' | 'tarde'

export const OPCOES_PERIODO_ENTREGA: ReadonlyArray<{ value: PeriodoEntrega; label: string }> = [
  { value: 'manha', label: 'Manhã' },
  { value: 'tarde', label: 'Tarde' },
]

export type ParametrosVendas = {
  /** Quantos dias à frente (contando de hoje) a entrega pode ser agendada. */
  diasMaximoEntrega: number
  /** Se não, o orçamento só aceita cliente escolhido do cadastro (sem “Digitar”). */
  permitirClienteSemCadastro: boolean
  /** Se não, não se cadastra nem se vende para pessoa física (só cliente com CNPJ). */
  permitirVendaPessoaFisica: boolean
  /**
   * Quantidade de dias para validade do orçamento. Fica gravada em parametrizacaoCustos
   * (é de lá que o servidor lê); a tela Parâmetros de vendas é onde se altera.
   */
  validadeOrcamentoDias: number
  /** Pedido “A retirar”: quantos dias (a partir da data do pedido) o cliente tem para retirar. */
  diasRetirada: number
  /** O que fazer quando o cliente não retira no prazo. */
  acaoRetiradaVencida: AcaoRetiradaVencida
  /** Caixa: travas de forma mais cara que a negociada e o custo de cada forma. */
  regrasPagamento: RegrasPagamento
  /**
   * Pedido fechado pelo vendedor e não pago: quantas horas ele espera em Receber pagamento
   * antes de voltar sozinho a orçamento (a reserva do estoque é solta). 0 = não volta sozinho.
   */
  horasEsperaPagamento: number
  /**
   * Frete que o orçamento já traz escolhido quando o tipo de entrega tem frete (Entregar, Por
   * encomenda). '' = nenhum: o vendedor escolhe.
   */
  fretePadraoEntrega: TipoFrete | ''
  /** Tipos de frete que o vendedor pode escolher na venda (pelo menos um). */
  fretesPermitidos: TipoFrete[]
  /**
   * Frete FOB (pago pelo cliente): se não, o pedido só fecha com o valor do frete preenchido.
   * Se sim, o FOB pode ir com o valor zerado (o cliente acerta o frete por fora).
   */
  permitirFobSemFrete: boolean
}

export type TipoFrete = 'fob' | 'cif'

export const OPCOES_TIPO_FRETE: ReadonlyArray<{ value: TipoFrete; label: string; explicacao: string }> = [
  { value: 'fob', label: 'FOB', explicacao: 'Frete pago pelo cliente.' },
  { value: 'cif', label: 'CIF', explicacao: 'Frete pago por nós.' },
]

function tipoFreteValido(valor: unknown): valor is TipoFrete {
  return OPCOES_TIPO_FRETE.some((o) => o.value === valor)
}

/** Lista gravada de fretes permitidos, sem repetidos e na ordem das opções; null se não for uma lista válida. */
function fretesPermitidosGravados(valor: unknown): TipoFrete[] | null {
  if (!Array.isArray(valor) || !valor.every(tipoFreteValido)) return null
  const lista = OPCOES_TIPO_FRETE.map((o) => o.value).filter((v) => valor.includes(v))
  return lista.length ? lista : null
}

/**
 * Frete do orçamento fora do que Parâmetros de vendas permite; null = pode. `temFrete`: o tipo
 * de entrega usa frete (No ato e A retirar não usam). Frete em branco não é recusado aqui.
 */
export function erroFreteNaoPermitido(parametros: Pick<ParametrosVendas, 'fretesPermitidos'>, frete: unknown, temFrete: boolean): string | null {
  const valor = String(frete ?? '').trim().toLowerCase()
  if (!temFrete || !valor || parametros.fretesPermitidos.some((f) => f === valor)) return null
  const permitidos = parametros.fretesPermitidos.map((f) => f.toUpperCase()).join(' ou ')
  return `Frete ${valor.toUpperCase()} não é permitido na venda: escolha ${permitidos} no campo Frete (Configurações › Vendas › Parâmetros de vendas).`
}

/**
 * Frete FOB sem valor quando Parâmetros de vendas não permite; null = pode. Vale ao fechar o
 * pedido e ao receber (o rascunho do orçamento pode ficar sem o valor). `temFrete`: o tipo de
 * entrega usa frete.
 */
export function erroFobSemValor(parametros: Pick<ParametrosVendas, 'permitirFobSemFrete'>, frete: unknown, valorFrete: unknown, temFrete: boolean): string | null {
  if (parametros.permitirFobSemFrete || !temFrete) return null
  if (String(frete ?? '').trim().toLowerCase() !== 'fob' || (Number(valorFrete) || 0) > 0) return null
  return 'Frete FOB sem valor: preencha o valor do frete para fechar o pedido (Configurações › Vendas › Parâmetros de vendas).'
}

/**
 * Frete que o orçamento deve assumir sozinho, ou null para deixar como está: só quando o tipo de
 * entrega tem frete, o campo está em branco e há um padrão cadastrado.
 */
export function freteParaPreencher(parametros: Pick<ParametrosVendas, 'fretePadraoEntrega'>, frete: unknown, temFrete: boolean): TipoFrete | null {
  if (!temFrete || String(frete ?? '').trim() || !parametros.fretePadraoEntrega) return null
  return parametros.fretePadraoEntrega
}

/** Limite do campo: um ano em horas. */
export const HORAS_ESPERA_PAGAMENTO_MAXIMO = 8760

function horasEsperaValida(horas: number): boolean {
  return Number.isInteger(horas) && horas >= 0 && horas <= HORAS_ESPERA_PAGAMENTO_MAXIMO
}

/**
 * Quantas horas faltam para o pedido fechado e não pago voltar a orçamento (zero ou negativo =
 * venceu). Conta da hora em que o vendedor fechou o pedido (createdAt); pedido antigo, só com a
 * data, conta do fim daquele dia. Devolve null com o prazo desligado (0) ou sem data no pedido.
 */
export function horasDeEsperaRestantes(pedido: Record<string, unknown>, horas: number, agora: Date): number | null {
  if (!horas) return null
  const criado = typeof pedido.createdAt === 'string' ? Date.parse(pedido.createdAt) : NaN
  const data = typeof pedido.data === 'string' && /^\d{4}-\d{2}-\d{2}/.test(pedido.data) ? new Date(`${pedido.data.slice(0, 10)}T23:59:59`).getTime() : NaN
  const inicio = Number.isFinite(criado) ? criado : data
  if (!Number.isFinite(inicio)) return null
  return (inicio + horas * 3_600_000 - agora.getTime()) / 3_600_000
}

/** Pedido fechado e não pago cujo prazo de espera venceu. `horas` = 0 nunca vence. */
export function esperaDePagamentoVencida(pedido: Record<string, unknown>, horas: number, agora: Date): boolean {
  const restam = horasDeEsperaRestantes(pedido, horas, agora)
  return restam !== null && restam <= 0
}

export type AcaoRetiradaVencida = 'bloquear_supervisor' | 'devolver_credito'

export const OPCOES_ACAO_RETIRADA_VENCIDA: ReadonlyArray<{ value: AcaoRetiradaVencida; label: string; explicacao: string }> = [
  {
    value: 'bloquear_supervisor',
    label: 'Bloquear entrega e informar supervisor',
    explicacao:
      'A mercadoria não sai (balcão e totem) até um supervisor liberar no pedido. O pedido aparece nas Pendências.',
  },
  {
    value: 'devolver_credito',
    label: 'Devolver automaticamente e gerar crédito',
    explicacao:
      'O pedido é devolvido sozinho: o estoque reservado volta, as parcelas em aberto são abatidas e o que o cliente já pagou vira crédito (conta a pagar do tipo crédito), que ele usa nas próximas compras.',
  },
]

export const PARAMETROS_VENDAS_PADRAO: ParametrosVendas = {
  diasMaximoEntrega: 30,
  permitirClienteSemCadastro: true,
  permitirVendaPessoaFisica: true,
  validadeOrcamentoDias: 14,
  diasRetirada: 7,
  acaoRetiradaVencida: 'bloquear_supervisor',
  regrasPagamento: REGRAS_PAGAMENTO_PADRAO,
  horasEsperaPagamento: 0,
  fretePadraoEntrega: '',
  fretesPermitidos: ['fob', 'cif'],
  permitirFobSemFrete: true,
}

/** O prazo gravado, em horas. Quem gravou em dias (campo antigo) continua com o mesmo prazo. */
function horasEsperaGravada(obj: Record<string, unknown>): number {
  if (obj.horasEsperaPagamento !== undefined && horasEsperaValida(Number(obj.horasEsperaPagamento))) return Number(obj.horasEsperaPagamento)
  const dias = Number(obj.diasEsperaPagamento)
  return obj.diasEsperaPagamento !== undefined && Number.isInteger(dias) && dias >= 0 && dias <= 365 ? dias * 24 : PARAMETROS_VENDAS_PADRAO.horasEsperaPagamento
}

function acaoValida(valor: unknown): valor is AcaoRetiradaVencida {
  return OPCOES_ACAO_RETIRADA_VENCIDA.some((o) => o.value === valor)
}

export function normalizarParametrosVendas(bruto: unknown): ParametrosVendas {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  const fretesPermitidos = fretesPermitidosGravados(obj.fretesPermitidos) ?? [...PARAMETROS_VENDAS_PADRAO.fretesPermitidos]
  return {
    diasMaximoEntrega: Number.isInteger(dias) && dias >= 0 ? dias : PARAMETROS_VENDAS_PADRAO.diasMaximoEntrega,
    permitirClienteSemCadastro:
      typeof obj.permitirClienteSemCadastro === 'boolean'
        ? obj.permitirClienteSemCadastro
        : PARAMETROS_VENDAS_PADRAO.permitirClienteSemCadastro,
    permitirVendaPessoaFisica:
      typeof obj.permitirVendaPessoaFisica === 'boolean'
        ? obj.permitirVendaPessoaFisica
        : PARAMETROS_VENDAS_PADRAO.permitirVendaPessoaFisica,
    validadeOrcamentoDias: validadeValida(Number(obj.validadeOrcamentoDias))
      ? Number(obj.validadeOrcamentoDias)
      : PARAMETROS_VENDAS_PADRAO.validadeOrcamentoDias,
    diasRetirada: diasRetiradaValido(Number(obj.diasRetirada)) ? Number(obj.diasRetirada) : PARAMETROS_VENDAS_PADRAO.diasRetirada,
    acaoRetiradaVencida: acaoValida(obj.acaoRetiradaVencida) ? obj.acaoRetiradaVencida : PARAMETROS_VENDAS_PADRAO.acaoRetiradaVencida,
    regrasPagamento: normalizarRegrasPagamento(obj.regrasPagamento),
    horasEsperaPagamento: horasEsperaGravada(obj),
    fretePadraoEntrega: tipoFreteValido(obj.fretePadraoEntrega) && fretesPermitidos.includes(obj.fretePadraoEntrega) ? obj.fretePadraoEntrega : '',
    fretesPermitidos,
    permitirFobSemFrete: typeof obj.permitirFobSemFrete === 'boolean' ? obj.permitirFobSemFrete : PARAMETROS_VENDAS_PADRAO.permitirFobSemFrete,
  }
}

/**
 * Pedido “A retirar” com o prazo vencido e a mercadoria ainda na loja (não saiu, não foi
 * cancelado nem devolvido, e o supervisor não liberou). `hoje` em AAAA-MM-DD.
 */
export function retiradaVencida(pedido: Record<string, unknown>, hoje: string): boolean {
  if (pedido.prazoEntrega !== 'a_retirar') return false
  const ate = typeof pedido.retirarAte === 'string' ? pedido.retirarAte : ''
  if (!ate || ate >= hoje) return false
  if (pedido.saidaEstoque || pedido.estoqueBaixado) return false
  if (pedido.status === 'cancelado' || pedido.status === 'devolvido' || pedido.devolvidoPorPrazo || pedido.retiradaLiberada) return false
  // O cliente já veio buscar (pediu a retirada no totem/balcão): não está mais "sem retirar".
  if (pedido.retiradaSolicitadaEm) return false
  return true
}

function diasRetiradaValido(dias: number): boolean {
  return Number.isInteger(dias) && dias >= 0 && dias <= 365
}

/** Pedido “A retirar”: data limite para o cliente retirar (AAAA-MM-DD), ou null nos outros tipos. */
export function prazoRetirada(prazoEntrega: unknown, dataPedido: string, diasRetirada: number): string | null {
  if (prazoEntrega !== 'a_retirar' || !/^\d{4}-\d{2}-\d{2}$/.test(dataPedido)) return null
  return somarDiasCivil(dataPedido, diasRetirada)
}

/** Texto do prazo de retirada para a tela: '' sem prazo; avisa quando venceu e a mercadoria não saiu. */
export function textoPrazoRetirada(retirarAte: unknown, hoje: string, jaRetirado: boolean): string {
  const rotulo = rotuloAgendamento(retirarAte, null)
  if (!rotulo) return ''
  if (jaRetirado) return `${rotulo} (retirado)`
  if (String(retirarAte) < hoje) return `${rotulo} (prazo vencido)`
  if (retirarAte === hoje) return `${rotulo} (vence hoje)`
  return rotulo
}

function validadeValida(dias: number): boolean {
  return Number.isInteger(dias) && dias >= 1 && dias <= 365
}

/** Mensagem de erro, ou null se os parâmetros podem ser gravados. */
export function validarParametrosVendas(bruto: unknown): string | null {
  const obj = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, unknown>
  const dias = Number(obj.diasMaximoEntrega)
  if (!Number.isInteger(dias) || dias < 0 || dias > 365) {
    return 'A quantidade de dias máximo para entrega deve ser um número inteiro de 0 a 365.'
  }
  if (obj.validadeOrcamentoDias !== undefined && !validadeValida(Number(obj.validadeOrcamentoDias))) {
    return 'A quantidade de dias para validade do orçamento deve ser um número inteiro de 1 a 365.'
  }
  if (obj.diasRetirada !== undefined && !diasRetiradaValido(Number(obj.diasRetirada))) {
    return 'A quantidade de dias para o cliente retirar a mercadoria deve ser um número inteiro de 0 a 365.'
  }
  if (obj.acaoRetiradaVencida !== undefined && !acaoValida(obj.acaoRetiradaVencida)) {
    return 'Escolha a ação para quem não retira no prazo: bloquear e informar supervisor, ou devolver e gerar crédito.'
  }
  if (obj.horasEsperaPagamento !== undefined && !horasEsperaValida(Number(obj.horasEsperaPagamento))) {
    return `A quantidade de horas que o pedido espera o pagamento deve ser um número inteiro de 0 a ${HORAS_ESPERA_PAGAMENTO_MAXIMO} (0 = não volta sozinho a orçamento).`
  }
  if (obj.permitirClienteSemCadastro !== undefined && typeof obj.permitirClienteSemCadastro !== 'boolean') {
    return 'Escolha se é permitido vender para cliente sem cadastro: sim ou não.'
  }
  if (obj.permitirVendaPessoaFisica !== undefined && typeof obj.permitirVendaPessoaFisica !== 'boolean') {
    return 'Escolha se é permitido vender para pessoa física: sim ou não.'
  }
  if (obj.permitirFobSemFrete !== undefined && typeof obj.permitirFobSemFrete !== 'boolean') {
    return 'Escolha se o frete FOB pode ser vendido sem valor de frete: sim ou não.'
  }
  if (obj.fretesPermitidos !== undefined && !fretesPermitidosGravados(obj.fretesPermitidos)) {
    return 'Marque pelo menos um tipo de frete permitido na venda: FOB ou CIF.'
  }
  if (obj.fretePadraoEntrega !== undefined && obj.fretePadraoEntrega !== '' && !tipoFreteValido(obj.fretePadraoEntrega)) {
    return 'Escolha o tipo de frete padrão na entrega: FOB, CIF ou Nenhum.'
  }
  if (tipoFreteValido(obj.fretePadraoEntrega) && obj.fretesPermitidos !== undefined && !(fretesPermitidosGravados(obj.fretesPermitidos) ?? []).includes(obj.fretePadraoEntrega)) {
    return `O frete padrão na entrega (${obj.fretePadraoEntrega.toUpperCase()}) precisa estar entre os tipos de frete permitidos na venda.`
  }
  return validarRegrasPagamento(obj.regrasPagamento)
}

export const MENSAGEM_CLIENTE_SEM_CADASTRO =
  'Venda só para cliente cadastrado: escolha o cliente em “Buscar cliente” (Configurações › Vendas › Parâmetros de vendas).'

/**
 * Cliente digitado (sem código do cadastro) quando os parâmetros não permitem.
 * `exigirCliente`: no fechamento/recebimento, orçamento sem cliente também é recusado.
 */
export function erroClienteSemCadastro(
  parametros: ParametrosVendas,
  orcamento: Record<string, unknown>,
  exigirCliente = false
): string | null {
  if (parametros.permitirClienteSemCadastro) return null
  const codigo = typeof orcamento.clienteCodigo === 'string' ? orcamento.clienteCodigo.trim() : ''
  if (codigo) return null
  const nome = typeof orcamento.clienteNome === 'string' ? orcamento.clienteNome.trim() : ''
  return nome || exigirCliente ? MENSAGEM_CLIENTE_SEM_CADASTRO : null
}

export const MENSAGEM_VENDA_PF_BLOQUEADA =
  'Venda para pessoa física (CPF) não permitida: use um cliente com CNPJ (Configurações › Vendas › Parâmetros de vendas).'

export const MENSAGEM_CADASTRO_PF_BLOQUEADO =
  'Cadastro de pessoa física (CPF) não permitido: cadastre o cliente com CNPJ (Configurações › Vendas › Parâmetros de vendas).'

/** Cliente do cadastro é pessoa física: tipo PF, ou só CPF sem CNPJ (cadastro antigo sem tipo). */
export function ehPessoaFisica(cliente: Record<string, unknown> | { tipo?: string | null; cpf?: string | null; cnpj?: string | null }): boolean {
  const c = cliente as { tipo?: unknown; cpf?: unknown; cnpj?: unknown }
  if (c.tipo === 'PF') return true
  if (c.tipo === 'PJ') return false
  return !!String(c.cpf ?? '').replace(/\D/g, '') && !String(c.cnpj ?? '').replace(/\D/g, '')
}

/**
 * Venda para pessoa física quando os parâmetros não permitem. O cliente do orçamento é
 * identificado pelo CPF/CNPJ (código do cadastro ou documento digitado): CPF é recusado e,
 * sem documento, também (não dá para saber se é empresa).
 * `exigirCliente`: no fechamento/recebimento, orçamento sem cliente também é recusado.
 */
export function erroVendaPessoaFisica(
  parametros: ParametrosVendas,
  orcamento: Record<string, unknown>,
  exigirCliente = false
): string | null {
  if (parametros.permitirVendaPessoaFisica) return null
  const documento = String(orcamento.clienteCodigo ?? '').replace(/\D/g, '') || String(orcamento.cnpj ?? '').replace(/\D/g, '')
  if (documento.length === 14) return null
  if (documento) return MENSAGEM_VENDA_PF_BLOQUEADA
  const nome = typeof orcamento.clienteNome === 'string' ? orcamento.clienteNome.trim() : ''
  return nome || exigirCliente ? MENSAGEM_VENDA_PF_BLOQUEADA : null
}

export function exigeAgendamento(prazoEntrega: unknown): boolean {
  return prazoEntrega === 'entregar'
}

export function rotuloPeriodoEntrega(periodo: unknown): string {
  return OPCOES_PERIODO_ENTREGA.find((o) => o.value === periodo)?.label ?? ''
}

/** Hoje em AAAA-MM-DD pelo relógio local (não UTC). */
export function hojeDataCivil(agora = new Date()): string {
  const mes = String(agora.getMonth() + 1).padStart(2, '0')
  const dia = String(agora.getDate()).padStart(2, '0')
  return `${agora.getFullYear()}-${mes}-${dia}`
}

export function dataMaximaEntrega(hoje: string, diasMaximo: number): string {
  return somarDiasCivil(hoje, diasMaximo)
}

/** "10/12/2026 — Manhã" (ou '' se não agendado). */
export function rotuloAgendamento(data: unknown, periodo: unknown): string {
  if (typeof data !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return ''
  const [a, m, d] = data.split('-')
  const turno = rotuloPeriodoEntrega(periodo)
  return `${d}/${m}/${a}${turno ? ` — ${turno}` : ''}`
}

/**
 * Erro do agendamento, ou null se está ok. `hoje` em AAAA-MM-DD (data civil local).
 * Só vale para "Entregar": nos outros tipos a data e o período são ignorados.
 */
export function erroAgendamentoEntrega(
  prazoEntrega: unknown,
  dataEntrega: unknown,
  periodoEntrega: unknown,
  hoje: string,
  diasMaximo: number
): string | null {
  if (!exigeAgendamento(prazoEntrega)) return null
  const data = typeof dataEntrega === 'string' ? dataEntrega : ''
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return 'Escolha a data da entrega.'
  if (data < hoje) return 'A data da entrega não pode ser antes de hoje.'
  const limite = dataMaximaEntrega(hoje, diasMaximo)
  if (data > limite) {
    return `A entrega pode ser agendada até ${rotuloAgendamento(limite, null)} (${diasMaximo} dias a partir de hoje).`
  }
  if (!OPCOES_PERIODO_ENTREGA.some((o) => o.value === periodoEntrega)) return 'Escolha o período da entrega: manhã ou tarde.'
  return null
}
