'use client'

/**
 * Duas formas de trazer itens para o pedido de compra sem digitar um por um:
 * copiar de outro pedido do mesmo fornecedor e trazer da sugestão de compras.
 */
import { useEffect, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Modal } from '@/components/ui/modal'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarData, formatarMoeda } from '@/lib/pedido-compra-shared'
import { rotuloStatusUi } from '@/lib/status-pedido-compra'
import { FILTROS_PADRAO } from '@/lib/sugestao-compras'
import { clienteHttp } from '@/services/api'

export type ItemParaTrazer = {
  produtoId: string
  quantidade: number
  /** A quantidade está em unidades de venda (sugestão de compras): o pedido converte para embalagens do fornecedor. */
  emUnidadesDeVenda?: boolean
  /** Preço a usar; sem ele, a tela busca o preço sugerido do produto. */
  precoUnitario?: number
  percentualDesconto?: number
  /** Embalagem do pedido copiado: quantidade e preço são dela. */
  itensPorEmbalagem?: number
  unidade?: string
}

type PedidoResumo = {
  id: string
  numero: number
  status: string
  createdAt: string
  totalLiquido?: number
  totalPedido?: number
  itens?: { produtoId?: string; quantidade?: unknown; precoUnitario?: unknown; percentualDesconto?: unknown; itensPorEmbalagem?: unknown; unidade?: unknown }[]
}

const num = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0

export function ModalCopiarPedido({
  aberto,
  fornecedorPessoaId,
  pedidoAtualId,
  aoFechar,
  aoTrazer,
}: {
  aberto: boolean
  fornecedorPessoaId: string
  pedidoAtualId: string
  aoFechar: () => void
  aoTrazer: (itens: ItemParaTrazer[], origem: string) => void
}) {
  const [pedidos, setPedidos] = useState<PedidoResumo[] | null>(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    if (!aberto || !fornecedorPessoaId) return
    let ativo = true
    setPedidos(null)
    setErro('')
    clienteHttp
      .get<{ pedidos: PedidoResumo[] }>('/pedidos-compra', { params: { fornecedorPessoaId, limite: 500 } })
      .then(({ data }) => {
        if (!ativo) return
        const lista = (data.pedidos ?? [])
          .filter((p) => p.id !== pedidoAtualId && p.status !== 'cancelado' && (p.itens ?? []).some((i) => i.produtoId))
          .sort((a, b) => (Number(b.numero) || 0) - (Number(a.numero) || 0))
          .slice(0, 20)
        setPedidos(lista)
      })
      .catch((falha: unknown) => {
        if (!ativo) return
        setPedidos([])
        setErro(extrairMensagemApi(falha, 'Não foi possível buscar os pedidos deste fornecedor.'))
      })
    return () => {
      ativo = false
    }
  }, [aberto, fornecedorPessoaId, pedidoAtualId])

  return (
    <Modal aberto={aberto} aoFechar={aoFechar} titulo="Copiar de outro pedido" descricao="Traz os itens de um pedido já feito para este fornecedor, com as quantidades e os preços daquele pedido." largura="lg">
      {erro ? <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p> : null}
      {pedidos === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Buscando pedidos…
        </p>
      ) : pedidos.length === 0 && !erro ? (
        <p className="text-sm text-muted-foreground">Este fornecedor ainda não tem outro pedido com itens.</p>
      ) : (
        <ul className="space-y-2 text-sm">
          {pedidos.map((p) => {
            const itens = (p.itens ?? []).filter((i) => i.produtoId)
            return (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border p-3">
                <div>
                  <p className="font-medium">
                    Pedido nº {p.numero} · {rotuloStatusUi(p.status)}
                  </p>
                  <p className="text-muted-foreground">
                    {formatarData(p.createdAt)} · {itens.length} {itens.length === 1 ? 'item' : 'itens'} · {formatarMoeda(num(p.totalLiquido) || num(p.totalPedido))}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  name={`copiar-pedido-${p.numero}`}
                  onClick={() =>
                    aoTrazer(
                      itens.map((i) => ({
                        produtoId: String(i.produtoId),
                        quantidade: num(i.quantidade),
                        precoUnitario: num(i.precoUnitario) || undefined,
                        percentualDesconto: num(i.percentualDesconto) || undefined,
                        itensPorEmbalagem: num(i.itensPorEmbalagem) || undefined,
                        unidade: i.unidade ? String(i.unidade) : undefined,
                      })),
                      `do pedido nº ${p.numero}`
                    )
                  }
                >
                  Trazer os itens
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}

type LinhaSugerida = { produtoId: string; sku: string; nome: string; marca: string; unidade: string; sugestao: number; disponivel: number; custo: number }

export function ModalTrazerSugestao({
  aberto,
  fornecedorPessoaId,
  idsNoPedido,
  aoFechar,
  aoTrazer,
}: {
  aberto: boolean
  fornecedorPessoaId: string
  idsNoPedido: string[]
  aoFechar: () => void
  aoTrazer: (itens: ItemParaTrazer[], origem: string) => void
}) {
  const [linhas, setLinhas] = useState<LinhaSugerida[] | null>(null)
  const [marcados, setMarcados] = useState<string[]>([])
  const [erro, setErro] = useState('')
  const chaveDoPedido = idsNoPedido.join(',')

  useEffect(() => {
    if (!aberto || !fornecedorPessoaId) return
    let ativo = true
    setLinhas(null)
    setErro('')
    clienteHttp
      .post<{ itens: LinhaSugerida[] }>('/sugestao-compras/calcular', {
        filtros: { ...FILTROS_PADRAO, fornecedorIds: [fornecedorPessoaId], somenteComSugestao: true },
      })
      .then(({ data }) => {
        if (!ativo) return
        const noPedido = new Set(chaveDoPedido.split(','))
        const lista = (data.itens ?? []).filter((i) => i.sugestao > 0)
        setLinhas(lista)
        setMarcados(lista.filter((i) => !noPedido.has(i.produtoId)).map((i) => i.produtoId))
      })
      .catch((falha: unknown) => {
        if (!ativo) return
        setLinhas([])
        setErro(extrairMensagemApi(falha, 'Não foi possível calcular a sugestão de compras.'))
      })
    return () => {
      ativo = false
    }
  }, [aberto, fornecedorPessoaId, chaveDoPedido])

  const noPedido = new Set(idsNoPedido)
  const escolhidos = (linhas ?? []).filter((l) => marcados.includes(l.produtoId))
  const numero = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

  return (
    <Modal
      aberto={aberto}
      aoFechar={aoFechar}
      titulo="Trazer da sugestão de compras"
      descricao="Produtos que têm este fornecedor como principal e sugestão de compra hoje, com os parâmetros padrão da Sugestão de compras."
      largura="lg"
      rodape={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-sm text-muted-foreground" role="status">
            {escolhidos.length} {escolhidos.length === 1 ? 'produto marcado' : 'produtos marcados'}
          </span>
          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={aoFechar}>
              Fechar
            </Button>
            <BotaoPrimario
              type="button"
              name="incluir-sugestao"
              disabled={escolhidos.length === 0}
              onClick={() => aoTrazer(escolhidos.map((l) => ({ produtoId: l.produtoId, quantidade: l.sugestao, emUnidadesDeVenda: true })), 'da sugestão de compras')}
            >
              Incluir os marcados
            </BotaoPrimario>
          </div>
        </div>
      }
    >
      {erro ? <p className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p> : null}
      {linhas === null ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Calculando a sugestão…
        </p>
      ) : linhas.length === 0 && !erro ? (
        <p className="text-sm text-muted-foreground">
          Nenhum produto deste fornecedor tem sugestão de compra agora. Para outros parâmetros (ciclo, crescimento, meses), use a tela Sugestão de compras.
        </p>
      ) : (
        <div className="max-h-[55vh] overflow-y-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="w-8 px-1 py-2">
                  <Checkbox
                    aria-label="Marcar todos os produtos da sugestão"
                    checked={linhas.length > 0 && marcados.length === linhas.length}
                    onCheckedChange={(valor) => setMarcados(valor === true ? linhas.map((l) => l.produtoId) : [])}
                  />
                </th>
                <th className="px-2 py-2 font-medium">Produto</th>
                <th className="px-2 py-2 text-right font-medium">Em estoque</th>
                <th className="px-2 py-2 text-right font-medium">Sugestão</th>
                <th className="px-2 py-2 text-right font-medium">Valor</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => (
                <tr key={l.produtoId} className="border-b border-border">
                  <td className="px-1 py-2">
                    <Checkbox
                      aria-label={`Marcar ${l.nome}`}
                      checked={marcados.includes(l.produtoId)}
                      onCheckedChange={(valor) => setMarcados((atual) => (valor === true ? [...new Set([...atual, l.produtoId])] : atual.filter((id) => id !== l.produtoId)))}
                    />
                  </td>
                  <td className="px-2 py-2">
                    <p className="font-medium">{l.nome}</p>
                    <p className="text-xs text-muted-foreground">
                      {[l.sku ? `SKU ${l.sku}` : '', l.marca, noPedido.has(l.produtoId) ? 'já está no pedido (só a quantidade será trocada)' : ''].filter(Boolean).join(' · ')}
                    </p>
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{numero(l.disponivel)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">
                    {numero(l.sugestao)} {l.unidade.toLowerCase()}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(l.sugestao * l.custo)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Modal>
  )
}
