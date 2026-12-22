'use client'

/**
 * "Pix aguardando" do vendedor: os QR Codes que ele gerou na tela do orçamento e que o cliente
 * ainda não pagou (no balcão ou à distância, pelo WhatsApp).
 *
 * Quem confere no banco e conclui a venda é o servidor, sozinho, mesmo com o sistema fechado
 * (lib/servidor/pix-cobranca: varrerPixEmAberto). Esta lista só acompanha: o que está em aberto,
 * o que caiu e o que foi pago mas ficou com pendência.
 *
 * É um estado único para o sistema inteiro: o aviso no alto da tela e o quadro em Orçamentos leem daqui.
 */
import { useSyncExternalStore } from 'react'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export type VendaDoPix = {
  id?: string
  numero?: number
  separacoes?: number[]
  nota?: { numero?: number | string } | null
  avisoNota?: string | null
}

export type PixAguardando = {
  id: string
  orcamentoId: string
  orcamentoNumero: string
  clienteNome: string
  valor: number
  /** 'concluida' = já virou venda (fica na lista por algumas horas). */
  situacao: 'ativa' | 'paga' | 'cancelada' | 'expirada' | 'concluida'
  copiaECola: string
  expiraEm: string
  pagoEm: string | null
  bancoNome: string
  aviso: string
  /** Pago no banco, mas a venda não pôde ser concluída: o motivo. */
  pendencia: string
  venda: VendaDoPix | null
  /** O cliente pagou com o vendedor fora do sistema e o servidor concluiu a venda. */
  concluidaPeloSistema: boolean
  criadoEm: string
  criadoPor: string
  /** Gerado por quem está logado. */
  meu: boolean
  /** Gerado no caixa, pago e sem venda (só o Administrador vê). */
  doCaixa?: boolean
}

export type ResultadoDoPix = { ok: true; venda: VendaDoPix } | { ok: false; erro: string }

type Estado = {
  carregado: boolean
  erro: string
  itens: PixAguardando[]
  /** Pedidos de conclusão, cancelamento ou baixa em andamento (id da cobrança). */
  ocupados: string[]
  /** Erro da última ação pedida na tela, por cobrança. */
  falhas: Record<string, string>
}

const INTERVALO_MS = 15_000
const VAZIO: Estado = { carregado: false, erro: '', itens: [], ocupados: [], falhas: {} }

let estado: Estado = VAZIO
const ouvintes = new Set<() => void>()
let relogio: number | null = null
const emAndamento = new Map<string, Promise<ResultadoDoPix>>()

function mudar(parcial: Partial<Estado>) {
  estado = { ...estado, ...parcial }
  for (const avisar of ouvintes) avisar()
}

const ocupar = (id: string) => mudar({ ocupados: [...estado.ocupados, id] })
const desocupar = (id: string) => mudar({ ocupados: estado.ocupados.filter((x) => x !== id) })
function anotarFalha(id: string, erro: string) {
  const { [id]: _antiga, ...resto } = estado.falhas
  void _antiga
  mudar({ falhas: erro ? { ...resto, [id]: erro } : resto })
}

/** Busca a lista no servidor (que confere no banco e conclui sozinho o que foi pago). */
export async function atualizarPixAguardando() {
  try {
    const { data } = await clienteHttp.get<{ pix: PixAguardando[] }>('/receber-pagamento/pix/aguardando')
    mudar({ carregado: true, erro: '', itens: data.pix ?? [] })
  } catch (falha) {
    mudar({ carregado: true, erro: extrairMensagemApi(falha, 'Não foi possível conferir os Pix aguardando.') })
  }
}

/**
 * Conclui a venda de um Pix já confirmado pelo banco (cliente no balcão, ou nova tentativa depois de
 * uma pendência). O servidor faz o mesmo sozinho; se ele chegou antes, devolve a venda já feita.
 */
export function concluirPixDoVendedor(pix: Pick<PixAguardando, 'id'>): Promise<ResultadoDoPix> {
  const correndo = emAndamento.get(pix.id)
  if (correndo) return correndo
  ocupar(pix.id)
  const promessa = clienteHttp
    .post<{ venda?: VendaDoPix | null }>(`/receber-pagamento/pix/${pix.id}/concluir`, {})
    .then(({ data }): ResultadoDoPix => {
      anotarFalha(pix.id, '')
      return { ok: true, venda: data.venda ?? {} }
    })
    .catch((falha: unknown): ResultadoDoPix => {
      const erro = extrairMensagemApi(falha, 'Não foi possível concluir o recebimento deste Pix.')
      anotarFalha(pix.id, erro)
      return { ok: false, erro }
    })
    .finally(() => {
      emAndamento.delete(pix.id)
      desocupar(pix.id)
      void atualizarPixAguardando()
    })
  emAndamento.set(pix.id, promessa)
  return promessa
}

async function pedir(id: string, acao: 'cancelar' | 'baixar-sem-venda', mensagemPadrao: string): Promise<string> {
  ocupar(id)
  try {
    await clienteHttp.post(`/receber-pagamento/pix/${id}/${acao}`, {})
    anotarFalha(id, '')
    return ''
  } catch (falha) {
    const erro = extrairMensagemApi(falha, mensagemPadrao)
    anotarFalha(id, erro)
    return erro
  } finally {
    desocupar(id)
    void atualizarPixAguardando()
  }
}

/** Cancela o Pix no banco: o copia e cola enviado ao cliente deixa de valer. Devolve o erro ('' = cancelado). */
export const cancelarPixAguardando = (id: string) => pedir(id, 'cancelar', 'Não foi possível cancelar o Pix.')

/** Administrador: Pix pago que não vai virar venda e foi devolvido ao cliente pelo banco. */
export const baixarPixSemVenda = (id: string) => pedir(id, 'baixar-sem-venda', 'Não foi possível dar baixa neste Pix.')

function assinar(avisar: () => void) {
  ouvintes.add(avisar)
  if (ouvintes.size === 1 && typeof window !== 'undefined') {
    void atualizarPixAguardando()
    relogio = window.setInterval(() => void atualizarPixAguardando(), INTERVALO_MS)
  }
  return () => {
    ouvintes.delete(avisar)
    if (!ouvintes.size && relogio !== null) {
      window.clearInterval(relogio)
      relogio = null
    }
  }
}

const semAssinatura = () => () => undefined

/** Lista viva dos Pix aguardando. `ligado` falso (sem a liberação) não consulta nada. */
export function usePixAguardando(ligado: boolean): Estado {
  return useSyncExternalStore(
    ligado ? assinar : semAssinatura,
    () => (ligado ? estado : VAZIO),
    () => VAZIO
  )
}
