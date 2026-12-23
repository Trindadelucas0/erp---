/**
 * Parâmetros da logística gravados no banco (as regras estão em lib/parametros-logistica.ts).
 *
 *   GET|PUT /parametros-logistica   → Configurações › Logística
 */
import { normalizarParametrosLogistica, validarParametrosLogistica, type ParametrosLogistica } from '@/lib/parametros-logistica'
import type { Banco } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }

export function parametrosLogisticaDe(banco: Banco): ParametrosLogistica {
  // O prazo para aceitar já existia nas metas da separação: vale o que a empresa tinha escolhido.
  const antigo = (banco.metasSeparacao as { prazoAceiteSeg?: number } | undefined)?.prazoAceiteSeg
  return normalizarParametrosLogistica({ ...(antigo ? { prazoAceitarSeg: antigo } : {}), ...(banco as { parametrosLogistica?: object }).parametrosLogistica })
}

export function tratarParametrosLogistica(banco: Banco, metodo: string, corpo: Record<string, unknown>): Resposta {
  if (metodo === 'GET') return { corpo: { parametros: parametrosLogisticaDe(banco) } }
  if (metodo !== 'PUT' && metodo !== 'PATCH') return { corpo: { mensagem: 'Ação não suportada.' }, status: 405 }
  const r = validarParametrosLogistica(corpo, parametrosLogisticaDe(banco))
  if ('erro' in r) return { corpo: { mensagem: r.erro }, status: 400 }
  ;(banco as { parametrosLogistica?: ParametrosLogistica }).parametrosLogistica = r.parametros
  return { corpo: { parametros: r.parametros } }
}
