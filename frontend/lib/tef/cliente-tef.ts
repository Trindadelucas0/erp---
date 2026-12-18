/**
 * Cliente TEF usado pela tela de recebimento. Roda no navegador do caixa, perto do pinpad.
 *
 * Fluxo em duas fases (como no SiTef/PayGo):
 *  1. `iniciar`  → o pinpad pede o cartão; volta aprovada, negada, cancelada ou erro.
 *  2. Aprovada: a venda é gravada no ERP. Gravou → `confirmar`; não gravou → `desfazer`
 *     (a operadora estorna e o cliente não é cobrado).
 *
 * Contrato HTTP do agente local (provedor "agente_local"), valores em centavos:
 *   POST {endereco}/transacoes
 *        { transacaoId, operacao: "venda", forma: "credito"|"debito", valorCentavos, parcelas,
 *          referencia, codigoLoja, terminal }                     → 202
 *   GET  {endereco}/transacoes/{transacaoId}
 *        → { estado: "aguardando_cartao"|"processando"|"aprovada"|"negada"|"cancelada"|"erro",
 *            mensagem?, nsu?, codigoAutorizacao?, bandeira?, comprovanteCliente?, comprovanteLoja? }
 *   POST {endereco}/transacoes/{transacaoId}/cancelar   (em andamento: aborta no pinpad)
 *   POST {endereco}/transacoes/{transacaoId}/confirmar  (venda gravada no ERP)
 *   POST {endereco}/transacoes/{transacaoId}/desfazer   (venda não gravada: estorna)
 * O agente precisa liberar CORS para a origem do ERP.
 */
import type { ConfiguracaoTef, EstadoTef, PedidoTef, RespostaTef } from '@/lib/financeiro/tef'

export type AoMudarTef = (estado: EstadoTef, mensagem?: string) => void

export type ClienteTef = {
  iniciar(pedido: PedidoTef, aoMudar: AoMudarTef): Promise<RespostaTef>
  /** Aborta a transação em andamento (botão "Cancelar no pinpad"). */
  cancelar(transacaoId: string): Promise<void>
  confirmar(transacaoId: string): Promise<void>
  desfazer(transacaoId: string): Promise<void>
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))

export function novoIdTransacaoTef(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `tef-${Date.now()}-${Math.random().toString(36).slice(2)}`
}

/**
 * Simulador para homologação: aprova depois de alguns segundos. Valor terminado em 51
 * centavos (ex.: R$ 10,51) é negado, para testar a recusa.
 */
export function clienteTefSimulador(tempoMs = 1500): ClienteTef {
  const canceladas = new Set<string>()
  return {
    async iniciar(pedido, aoMudar) {
      aoMudar('aguardando_cartao')
      await esperar(tempoMs)
      if (canceladas.has(pedido.transacaoId)) return { estado: 'cancelada', mensagem: 'Cancelada no pinpad.' }
      aoMudar('processando')
      await esperar(tempoMs / 2)
      if (canceladas.has(pedido.transacaoId)) return { estado: 'cancelada', mensagem: 'Cancelada no pinpad.' }
      if (Math.round(pedido.valor * 100) % 100 === 51) return { estado: 'negada', mensagem: 'Simulador: transação negada pela operadora (valor terminado em 51 centavos).' }
      const nsu = String(Date.now()).slice(-9)
      const via = (para: string) =>
        [`SIMULADOR TEF - ${para}`, pedido.referencia, `${pedido.forma === 'cartao_credito' ? `CREDITO ${pedido.parcelas}x` : 'DEBITO'}`, `VALOR R$ ${pedido.valor.toFixed(2).replace('.', ',')}`, `NSU ${nsu}`].join('\n')
      return {
        estado: 'aprovada',
        nsu,
        codigoAutorizacao: nsu.slice(-6),
        bandeira: 'SIMULADA',
        comprovanteCliente: via('VIA CLIENTE'),
        comprovanteLoja: via('VIA LOJA'),
      }
    },
    async cancelar(transacaoId) {
      canceladas.add(transacaoId)
    },
    async confirmar() {},
    async desfazer() {},
  }
}

/** Agente TEF local (ver o contrato no início do arquivo). */
export function clienteTefAgenteLocal(config: Pick<ConfiguracaoTef, 'enderecoAgente' | 'codigoLoja' | 'terminal'>, limiteMs = 180_000): ClienteTef {
  const base = config.enderecoAgente.replace(/\/+$/, '')
  const enviar = async (caminho: string, corpo?: unknown) => {
    const r = await fetch(`${base}${caminho}`, {
      method: corpo === undefined ? 'GET' : 'POST',
      headers: corpo === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    })
    if (!r.ok) throw new Error(`Agente TEF respondeu ${r.status}.`)
    return r.status === 204 ? null : ((await r.json().catch(() => null)) as Record<string, unknown> | null)
  }
  return {
    async iniciar(pedido, aoMudar) {
      try {
        await enviar('/transacoes', {
          transacaoId: pedido.transacaoId,
          operacao: 'venda',
          forma: pedido.forma === 'cartao_credito' ? 'credito' : 'debito',
          valorCentavos: Math.round(pedido.valor * 100),
          parcelas: pedido.parcelas,
          referencia: pedido.referencia,
          codigoLoja: config.codigoLoja,
          terminal: config.terminal,
        })
      } catch (e) {
        return { estado: 'erro', mensagem: `Não foi possível falar com o agente TEF em ${base}. Confira se ele está aberto. (${(e as Error).message})` }
      }
      aoMudar('aguardando_cartao')
      const fim = Date.now() + limiteMs
      let ultimo: EstadoTef | '' = 'aguardando_cartao'
      while (Date.now() < fim) {
        await esperar(1000)
        let r: Record<string, unknown> | null
        try {
          r = await enviar(`/transacoes/${encodeURIComponent(pedido.transacaoId)}`)
        } catch {
          continue // oscilação de rede: tenta de novo até o limite
        }
        const estado = String(r?.estado ?? '') as EstadoTef
        const mensagem = typeof r?.mensagem === 'string' ? r.mensagem : undefined
        if (estado === 'aprovada') {
          return {
            estado: 'aprovada',
            nsu: String(r?.nsu ?? ''),
            codigoAutorizacao: String(r?.codigoAutorizacao ?? ''),
            bandeira: String(r?.bandeira ?? ''),
            comprovanteCliente: String(r?.comprovanteCliente ?? ''),
            comprovanteLoja: String(r?.comprovanteLoja ?? ''),
            mensagem,
          }
        }
        if (estado === 'negada' || estado === 'cancelada' || estado === 'erro') {
          return { estado, mensagem: mensagem ?? '' }
        }
        if ((estado === 'aguardando_cartao' || estado === 'processando') && estado !== ultimo) {
          ultimo = estado
          aoMudar(estado, mensagem)
        }
      }
      await enviar(`/transacoes/${encodeURIComponent(pedido.transacaoId)}/cancelar`, {}).catch(() => undefined)
      return { estado: 'erro', mensagem: 'O TEF não respondeu a tempo; a transação foi cancelada. Passe o cartão de novo.' }
    },
    async cancelar(transacaoId) {
      await enviar(`/transacoes/${encodeURIComponent(transacaoId)}/cancelar`, {})
    },
    async confirmar(transacaoId) {
      await enviar(`/transacoes/${encodeURIComponent(transacaoId)}/confirmar`, {})
    },
    async desfazer(transacaoId) {
      await enviar(`/transacoes/${encodeURIComponent(transacaoId)}/desfazer`, {})
    },
  }
}

export function criarClienteTef(config: ConfiguracaoTef): ClienteTef {
  return config.provedor === 'agente_local' ? clienteTefAgenteLocal(config) : clienteTefSimulador()
}
