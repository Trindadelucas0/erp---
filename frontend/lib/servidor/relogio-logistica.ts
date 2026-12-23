/**
 * Relógio da logística: o sistema trabalha mesmo sem nenhuma tela aberta. A cada volta libera as
 * entregas do dia, monta as cargas, separa a encomenda que chegou, cria as contagens vencidas e chama as pessoas.
 */
import { hojeLocal } from '@/lib/logistica'
import { alterarBanco, type Banco } from '@/lib/servidor/banco-json'
import { encomendaComFrete, encomendasQueChegaram } from '@/lib/servidor/chamadas-logistica'
import { montarCargas } from '@/lib/servidor/cargas'
import { convocarEquipe } from '@/lib/servidor/convocacao'
import { criarSeparacaoDoPedido, liberarEntregasDoDia } from '@/lib/servidor/logistica'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { guardarSobraDaExpedicao } from '@/lib/servidor/recebimento-compras'
import { gerarContagensCiclicas, parametrosCiclico } from '@/lib/servidor/wms-operacoes'

const INTERVALO_MS = 15_000

/** Contagens vencidas do dia: nascem uma vez por dia, quando não há separação esperando. */
function gerarContagensDoDia(banco: Banco, agora: Date) {
  if (parametrosLogisticaDe(banco).geracaoDeContagens !== 'automatica') return
  const guarda = banco as { contagensGeradasEm?: string }
  const hoje = hojeLocal(agora)
  // Só no horário em que há gente no depósito: de madrugada ninguém contaria.
  if (guarda.contagensGeradasEm === hoje || agora.getHours() < 7) return
  const missoes = (banco.missoesSeparacao ?? []) as unknown as { status: string }[]
  if (missoes.some((m) => ['aguardando', 'convocada'].includes(m.status))) return
  guarda.contagensGeradasEm = hoje
  gerarContagensCiclicas(banco, parametrosCiclico(banco).porVez, agora)
}

function separarEncomendasQueChegaram(banco: Banco) {
  if (parametrosLogisticaDe(banco).inicioEncomenda !== 'mercadoria_chegar') return
  for (const pedido of encomendasQueChegaram(banco)) {
    // Com frete, a separação espera a data combinada, como toda entrega.
    if (encomendaComFrete(pedido)) continue
    try {
      pedido.separacaoAntecipada = true
      criarSeparacaoDoPedido(banco, pedido, null)
    } catch (e) {
      delete pedido.separacaoAntecipada
      pedido.avisoLogistica = e instanceof Error ? e.message : String(e)
    }
  }
}

export function voltaDoRelogio(banco: Banco, agora = new Date()): void {
  const passos: [string, () => unknown][] = [
    ['liberar as entregas do dia', () => liberarEntregasDoDia(banco, agora)],
    ['separar as encomendas que chegaram', () => separarEncomendasQueChegaram(banco)],
    ['montar as cargas', () => montarCargas(banco, agora)],
    ['guardar a sobra da expedição', () => guardarSobraDaExpedicao(banco)],
    ['criar as contagens do dia', () => gerarContagensDoDia(banco, agora)],
    ['chamar as pessoas', () => convocarEquipe(banco, agora)],
  ]
  // Um cadastro com defeito num passo não pode parar os outros.
  for (const [nome, fazer] of passos) {
    try {
      fazer()
    } catch (e) {
      console.error(`[logística] relógio, ao ${nome}:`, e instanceof Error ? e.message : e)
    }
  }
}

const mundo = globalThis as { __erpLogisticaRelogio?: ReturnType<typeof setInterval>; __erpLogisticaVolta?: () => Promise<void> }

export function ligarRelogioDaLogistica() {
  // Guarda a versão atual do código: no desenvolvimento, o relógio já ligado passa a usar a nova.
  mundo.__erpLogisticaVolta = () => alterarBanco((banco) => voltaDoRelogio(banco))
  if (mundo.__erpLogisticaRelogio || process.env.VITEST) return
  mundo.__erpLogisticaRelogio = setInterval(() => {
    void mundo.__erpLogisticaVolta?.().catch((e) => console.error('[logística] relógio:', e instanceof Error ? e.message : e))
  }, INTERVALO_MS)
  mundo.__erpLogisticaRelogio.unref?.()
}
