'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { etapaDoPedido, ROTULO_ETAPA } from '@/lib/logistica'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type Pedido = {
  id: string
  numero: string
  data: string
  clienteNome: string
  orcamentoNumero: string
  total: number
  quantidadeItens: number
  status?: string
  itens?: unknown[]
}

function Conteudo() {
  const [pedidos, setPedidos] = useState<Pedido[] | null>(null)
  const [erro, setErro] = useState('')
  const [busca, setBusca] = useState('')
  useEffect(() => {
    clienteHttp
      .get<{ pedidos: Pedido[] }>('/pedidos-venda')
      .then((r) => setPedidos(r.data.pedidos))
      .catch((falha) => {
        setPedidos([])
        setErro(extrairMensagemApi(falha, 'Não foi possível carregar os pedidos de venda.'))
      })
  }, [])
  const situacao = (p: Pedido) => ROTULO_ETAPA[etapaDoPedido(p)]
  const lista = useMemo(
    () => (pedidos ?? []).filter((p) => textosContemTodosTermos([p.numero, p.clienteNome, p.orcamentoNumero, ROTULO_ETAPA[etapaDoPedido(p)]], busca)),
    [busca, pedidos]
  )
  return (
    <div className="space-y-4">
      <TituloPagina caminho="Vendas > Pedidos de venda" subtitulo="Pedidos gerados pela conversão dos orçamentos.">Pedidos de venda</TituloPagina>
      <CardPadrao compacto>
        <CampoBuscaLista nomeCampo="buscar-pedidos-venda" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Número, cliente, orçamento ou situação" />
        {erro && (
          <p className="mt-3 rounded-md border-2 border-destructive bg-destructive/10 p-3 text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}
        <div className="mt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-left text-muted-foreground">
                <th className="p-2">Número</th>
                <th className="p-2">Data</th>
                <th className="p-2">Cliente</th>
                <th className="p-2">Orçamento</th>
                <th className="p-2">Situação</th>
                <th className="p-2">Itens</th>
                <th className="p-2 text-right">Total</th>
                <th className="p-2">Ações</th>
              </tr>
            </thead>
            <tbody>
              {pedidos == null ? (
                <tr>
                  <td className="p-3 text-muted-foreground" colSpan={8}>
                    Carregando…
                  </td>
                </tr>
              ) : !lista.length ? (
                <tr>
                  <td className="p-3 text-muted-foreground" colSpan={8}>
                    {pedidos.length ? 'Nenhum pedido encontrado com essa busca.' : 'Nenhum pedido de venda ainda.'}
                  </td>
                </tr>
              ) : (
                lista.map((p) => (
                  <tr key={p.id} className="border-b hover:bg-muted">
                    <td className="p-2 font-medium">{p.numero}</td>
                    <td className="p-2">{String(p.data ?? '').slice(0, 10).split('-').reverse().join('/')}</td>
                    <td className="p-2">{p.clienteNome}</td>
                    <td className="p-2">{p.orcamentoNumero}</td>
                    <td className="p-2">{situacao(p)}</td>
                    <td className="p-2">{p.quantidadeItens ?? p.itens?.length ?? ''}</td>
                    <td className="p-2 text-right">{formatarMoeda(p.total)}</td>
                    <td className="p-2">
                      <Link
                        href={`/pedidos-venda/${p.id}`}
                        className="inline-flex min-h-9 items-center rounded-md border-2 border-border px-3 font-medium hover:bg-background"
                        aria-label={`Abrir o pedido ${p.numero}`}
                      >
                        Abrir
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaPedidosVenda() {
  return (
    <ProtegerRota chaveDaPagina="pedidos-venda">
      <Conteudo />
    </ProtegerRota>
  )
}
