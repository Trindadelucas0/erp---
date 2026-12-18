'use client'

/**
 * Totem de retirada: o cliente que comprou para "retirar depois" (ou encomenda) digita o
 * número do pedido ou o CPF/CNPJ, escolhe o pedido e confirma. A separação sai na hora
 * para quem está livre, e o cliente aguarda ser chamado no balcão.
 */
import { FormEvent, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { ROTULO_ETAPA, type EtapaLogistica } from '@/lib/logistica'
import { cn } from '@/lib/utils'

type PedidoTotem = { id: string; numero: string; cliente: string; quantidadeItens: number; etapa: EtapaLogistica; podeRetirar: boolean; aviso?: string }

const TECLAS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Apagar', '0', 'Limpar']

function Conteudo() {
  const [busca, setBusca] = useState('')
  const [pedidos, setPedidos] = useState<PedidoTotem[] | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [confirmacao, setConfirmacao] = useState('')

  function recomecar() {
    setBusca('')
    setPedidos(null)
    setErro('')
    setConfirmacao('')
  }

  function tecla(t: string) {
    setErro('')
    if (t === 'Apagar') setBusca((b) => b.slice(0, -1))
    else if (t === 'Limpar') setBusca('')
    else setBusca((b) => (b.length < 14 ? b + t : b))
  }

  async function procurar(e?: FormEvent) {
    e?.preventDefault()
    const termo = busca.replace(/\D/g, '')
    if (!termo) return setErro('Digite o número do pedido ou o seu CPF/CNPJ.')
    setOcupado(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ pedidos: PedidoTotem[] }>('/logistica/retirada', { params: { busca: termo } })
      setPedidos(data.pedidos)
      if (!data.pedidos.length) setErro('Não encontramos pedido para retirar com esse número. Confira ou procure o balcão.')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível procurar o pedido.'))
    } finally {
      setOcupado(false)
    }
  }

  async function retirar(p: PedidoTotem) {
    setOcupado(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ mensagem: string }>(`/logistica/retirada/${p.id}`)
      setConfirmacao(data.mensagem)
      setPedidos(null)
      setBusca('')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível pedir a retirada. Procure o balcão.'))
    } finally {
      setOcupado(false)
    }
  }

  if (confirmacao) {
    return (
      <div className="mx-auto flex max-w-xl flex-col items-center gap-6 py-10 text-center">
        <p className="text-3xl font-bold" role="status">
          Pronto!
        </p>
        <p className="text-xl">{confirmacao}</p>
        <Button type="button" className="min-h-14 px-8 text-lg" onClick={recomecar}>
          Concluir
        </Button>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-xl space-y-6 py-6">
      <div className="text-center">
        <h1 className="text-2xl font-bold">Retirada de mercadoria</h1>
        <p className="text-muted-foreground">Digite o número do pedido ou o seu CPF/CNPJ.</p>
      </div>

      <form onSubmit={(e) => void procurar(e)} className="space-y-3">
        <label htmlFor="totem-busca" className="sr-only">
          Número do pedido ou CPF/CNPJ
        </label>
        <input
          id="totem-busca"
          name="totem-busca"
          inputMode="numeric"
          autoComplete="off"
          value={busca}
          onChange={(e) => setBusca(e.target.value.replace(/\D/g, '').slice(0, 14))}
          placeholder="Nº do pedido ou CPF/CNPJ"
          className={cn(classesCampo, 'h-16 text-center text-3xl tracking-widest')}
        />
        <div className="grid grid-cols-3 gap-2">
          {TECLAS.map((t) => (
            <Button key={t} type="button" variant="outline" className="min-h-16 text-2xl" onClick={() => tecla(t)} disabled={ocupado}>
              {t}
            </Button>
          ))}
        </div>
        <Button type="submit" className="min-h-16 w-full text-xl" disabled={ocupado}>
          {ocupado ? 'Procurando...' : 'Procurar meu pedido'}
        </Button>
      </form>

      {erro && (
        <p className="rounded-md border-2 border-destructive bg-destructive/10 p-3 text-center text-lg text-destructive" role="alert">
          {erro}
        </p>
      )}

      {pedidos && pedidos.length > 0 && (
        <ul className="space-y-3" aria-label="Pedidos encontrados">
          {pedidos.map((p) => (
            <li key={p.id} className="flex flex-col gap-3 rounded-lg border-2 border-border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-xl font-semibold">Pedido nº {p.numero}</p>
                <p className="text-muted-foreground">
                  {p.cliente} · {p.quantidadeItens} item(ns)
                </p>
                {!p.podeRetirar && <p className="font-medium">Situação: {ROTULO_ETAPA[p.etapa]}</p>}
              </div>
              {p.podeRetirar ? (
                <Button type="button" className="min-h-14 px-6 text-lg" disabled={ocupado} onClick={() => void retirar(p)} aria-label={`Retirar o pedido ${p.numero}`}>
                  Retirar este pedido
                </Button>
              ) : (
                <p
                  role={p.aviso ? 'alert' : undefined}
                  className={
                    p.aviso
                      ? 'rounded-md border-2 border-destructive bg-destructive/10 p-3 text-lg font-semibold text-destructive'
                      : 'text-sm text-muted-foreground'
                  }
                >
                  {p.aviso ? `Atenção: ${p.aviso}` : 'Já está sendo preparado. Aguarde no balcão.'}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default function PaginaTotemRetirada() {
  return (
    <ProtegerRota chaveDaPagina="totem-retirada">
      <Conteudo />
    </ProtegerRota>
  )
}
