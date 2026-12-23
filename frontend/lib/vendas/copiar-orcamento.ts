/**
 * Copiar orçamento de outro vendedor: o vendedor que vai fechar a venda faz uma cópia
 * dele (o original continua com o outro vendedor). A cópia nasce em aberto, com data de
 * hoje, validade padrão e histórico próprio; liberação de desconto, agendamento de
 * entrega, link do cliente e pedido gerado não passam para a cópia.
 */
import { CRM_VAZIO, type CrmOrcamento } from './crm'

type Dados = Record<string, unknown>

/** Campos que são do orçamento original e não da negociação. */
const CAMPOS_DO_ORIGINAL = [
  'id',
  'numero',
  'data',
  'validade',
  'status',
  'vendedorId',
  'criadoPor',
  'pedidoVenda',
  'historico',
  'createdAt',
  'updatedAt',
  'crm',
  'tokenCliente',
  'descontoLiberado',
  // Marca de "voltou do caixa": é do pedido do original; a cópia nunca foi ao caixa.
  'voltouDoRecebimento',
  'dataEntrega',
  'periodoEntrega',
  'copiadoDe',
  'motivoCancelamento',
  'creditoUsado',
  'combinadoPagamento',
] as const

export type ResumoOrcamentoOutroVendedor = {
  id: string
  numero: string
  data: string
  validade: string | null
  status: string
  clienteNome: string
  cnpj: string | null
  vendedorNome: string
  total: number
}

export function montarCopiaOrcamento(
  origem: Dados,
  opcoes: { hoje: string; validade: string; usuarioId: string; quem: string; vendedorOrigemNome: string; novoId: () => string }
): Dados {
  const copia: Dados = { ...origem }
  for (const campo of CAMPOS_DO_ORIGINAL) delete copia[campo]
  const itens = Array.isArray(origem.itens) ? (origem.itens as Dados[]) : []
  copia.itens = itens.map((item) => ({ ...item, id: opcoes.novoId() }))
  copia.status = 'em_aberto'
  copia.data = opcoes.hoje
  copia.validade = opcoes.validade
  copia.vendedorId = opcoes.usuarioId
  copia.criadoPor = opcoes.usuarioId
  copia.copiadoDe = { id: origem.id, numero: origem.numero ?? null, vendedorId: origem.vendedorId ?? null, vendedorNome: opcoes.vendedorOrigemNome }
  const crm: CrmOrcamento = {
    ...CRM_VAZIO,
    interacoes: [
      {
        em: new Date().toISOString(),
        por: opcoes.quem,
        texto: `Copiado do orçamento nº ${origem.numero ?? '?'} (vendedor: ${opcoes.vendedorOrigemNome}).`,
        tipo: 'etapa',
      },
    ],
  }
  copia.crm = crm
  return copia
}

/** Busca por nº, nome do cliente ou CPF/CNPJ (só os dígitos, com 3 ou mais). */
export function orcamentoCombinaBusca(o: Record<string, unknown>, termo: string): boolean {
  const t = termo.trim().toLowerCase()
  if (!t) return true
  const semAcento = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  const palavras = semAcento(t).split(/\s+/)
  const textos = [String(o.numero ?? ''), semAcento(String(o.clienteNome ?? '')), String(o.cnpj ?? '').toLowerCase()]
  if (palavras.every((p) => textos.some((x) => x.includes(p)))) return true
  const digitos = t.replace(/\D/g, '')
  return digitos.length >= 3 && String(o.cnpj ?? '').replace(/\D/g, '').includes(digitos)
}
