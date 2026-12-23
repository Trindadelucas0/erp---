/**
 * Painel do cliente (TV da loja) na API local. Ver lib/painel-cliente.ts.
 *
 *   GET  /painel-pedidos/:token                 → sem login, pelo token do link da TV
 *   GET  /logistica/painel-cliente              → { token } (null enquanto ninguém gerou o link)
 *   POST /logistica/painel-cliente              → gera um link novo (o anterior para de funcionar)
 *   POST /logistica/pedidos/:id/chamar-painel   → chama de novo um pedido separado
 */
import { etapaDoPedido, modalidadeDoPedido } from '@/lib/logistica'
import { TOKEN_PAINEL, nomeNoPainel, separadoAindaNoPainel, situacaoNoPainel, type PedidoPainel } from '@/lib/painel-cliente'
import type { MissaoRegistro } from '@/lib/missoes-separacao'
import { colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { pedidosDaLogistica } from '@/lib/servidor/partes-pedido'

type Resposta = { corpo: unknown; status?: number }

type PainelGravado = { token?: string; geradoEm?: string; geradoPor?: string }

const gravado = (banco: Banco) => ((banco as Record<string, unknown>).painelCliente ?? {}) as PainelGravado

export function tokenDoPainel(banco: Banco): string | null {
  const token = gravado(banco).token
  return typeof token === 'string' && TOKEN_PAINEL.test(token) ? token : null
}

/** Gera um link novo para a TV; o anterior deixa de abrir. */
export function gerarTokenDoPainel(banco: Banco, usuario: Registro | null): string {
  const token = novoId()
  ;(banco as Record<string, unknown>).painelCliente = { token, geradoEm: new Date().toISOString(), geradoPor: String(usuario?.nome ?? '') }
  return token
}

/** Pedidos que aparecem na TV agora, na ordem do número. */
export function pedidosDoPainel(banco: Banco, agora = new Date()): PedidoPainel[] {
  const requisicoes = colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'separacao')
  const missoes = colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
  const lista: PedidoPainel[] = []
  for (const p of pedidosDaLogistica(banco)) {
    const modalidade = modalidadeDoPedido(p.prazoEntrega)
    if (modalidade === 'entregar') continue
    const etapa = etapaDoPedido(p)
    // Retirada e encomenda só entram quando o cliente pede no totem (aí a separação começa).
    if (etapa === 'aguardando_separacao' && modalidade !== 'no_ato') continue
    // Separado antes de o cliente vir: ninguém está esperando por ele na loja.
    if (p.separacaoAntecipada && !p.retiradaSolicitadaEm) continue
    const situacao = situacaoNoPainel({
      etapa,
      requisicoes: requisicoes.filter((r) => r.pedidoVendaId === p.id),
      missoes: missoes.filter((m) => (m.pedidos?.length ? m.pedidos.some((x) => x.id === p.id) : m.pedidoVendaId === p.id)),
    })
    if (!situacao) continue
    const separadoEm = situacao === 'separado' ? (((p.separacao as { concluidaEm?: string } | undefined)?.concluidaEm ?? (p.updatedAt as string | undefined)) ?? null) : null
    if (situacao === 'separado' && !separadoAindaNoPainel(separadoEm, agora)) continue
    const parte = p.pedidoPaiId ? String(p.parteRotulo ?? '') || null : null
    lista.push({
      chave: `${p.numero}-${p.pedidoPaiId ? Number(p.parteIndice) || 0 : 0}`,
      numero: String(p.numero),
      parte,
      cliente: nomeNoPainel(p.clienteNome),
      situacao,
      separadoEm,
      chamadoEm: situacao === 'separado' ? ((p.chamadaPainel as { em?: string } | undefined)?.em ?? null) : null,
    })
  }
  return lista.sort((a, b) => Number(a.numero) - Number(b.numero) || a.chave.localeCompare(b.chave))
}

/** O balcão manda a TV chamar de novo um pedido que já está separado. */
export function chamarNoPainel(pedido: Registro, usuario: Registro | null): string {
  const em = new Date().toISOString()
  pedido.chamadaPainel = { em, por: String(usuario?.nome ?? '') }
  return em
}

/** Leitura da TV: sem login, só com o token do link. Mostra número e nome curto, nada de valores. */
export async function tratarPainelPublico(metodo: string, segmentos: string[]): Promise<Resposta> {
  const token = segmentos[1] ?? ''
  if (metodo !== 'GET' || segmentos.length !== 2 || !TOKEN_PAINEL.test(token)) return { corpo: { mensagem: 'Link do painel inválido.' }, status: 404 }
  const banco = await lerBanco()
  if (tokenDoPainel(banco) !== token) {
    return { corpo: { mensagem: 'Este link do painel não vale mais. Gere outro em Configurações › Logística › Aparelhos.' }, status: 404 }
  }
  const empresa = colecao(banco, 'empresas').find((e) => e.active !== false)
  const agora = new Date()
  return {
    corpo: {
      loja: String(empresa?.nomeFantasia || empresa?.name || empresa?.nome || ''),
      agora: agora.toISOString(),
      pedidos: pedidosDoPainel(banco, agora),
    },
  }
}
