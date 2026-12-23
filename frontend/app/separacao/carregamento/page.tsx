'use client'

/**
 * Carregamento de uma carga (aberto pela chamada do sistema): bipa cada volume que entra no veículo.
 * Volume de outra carga ou repetido é recusado; no último, a carga termina e o motorista é chamado.
 */
import { FormEvent, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { CampoLeitura, RetornoDaLeitura } from '@/components/logistica/campo-leitura'
import { erroDaLeitura, useLeituraColetor } from '@/hooks/use-leitura-coletor'
import { ROTULO_STATUS_CARGA } from '@/lib/cargas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { TELAS_DO_COLETOR } from '@/lib/funcoes-logistica'
import type { CargaNaTela } from '@/lib/servidor/cargas'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

function Conteudo() {
  const id = useSearchParams()?.get('carga') ?? ''
  const [carga, setCarga] = useState<CargaNaTela | null>(null)
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [erro, setErro] = useState('')
  const [codigo, setCodigo] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const campo = useRef<HTMLInputElement>(null)

  const carregar = useCallback(async () => {
    if (!id) return
    try {
      const { data } = await clienteHttp.get<{ carga: CargaNaTela }>(`/cargas/${id}`)
      setCarga(data.carga)
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível abrir a carga.'))
    }
  }, [id])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 15_000)
    return () => clearInterval(t)
  }, [carregar])

  const aberta = !!carga && ['montada', 'carregando'].includes(carga.status)
  useEffect(() => {
    if (aberta && !ocupado) campo.current?.focus()
  }, [aberta, ocupado])

  const leitura = useLeituraColetor<string>({
    ativo: aberta && !!carga?.conferirVolumes,
    preparar: () => {
      setQuantidade('')
      return quantidade.trim()
    },
    enviar: async (valor, qtd) => {
      try {
        const { data } = await clienteHttp.post<{ mensagem?: string; carga: CargaNaTela }>(`/cargas/${id}/ler`, { codigo: valor, quantidade: qtd || undefined })
        setCarga(data.carga)
        setAviso({ tipo: 'ok', texto: data.mensagem ?? 'Volume no veículo.' })
      } catch (e) {
        if (qtd) setQuantidade((q) => q || qtd)
        throw erroDaLeitura(e, extrairMensagemApi(e, 'Leitura não aceita.'))
      }
    },
  })

  async function concluir() {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ mensagem?: string; carga: CargaNaTela }>(`/cargas/${id}/concluir`, {})
      setCarga(data.carga)
      if (data.mensagem) setAviso({ tipo: 'ok', texto: data.mensagem })
    } catch (e) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(e, 'Não foi possível concluir a carga.') })
    } finally {
      setOcupado(false)
    }
  }

  function bipar(e: FormEvent) {
    e.preventDefault()
    leitura.ler(codigo, true)
    setCodigo('')
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4">
      <RetornoDaLeitura {...leitura} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-lg font-bold">Carregar o veículo</h1>
        <Button asChild variant="outline" size="sm">
          <Link href="/separacao/missao">Minha missão</Link>
        </Button>
      </div>
      {!id ? <p className="rounded-lg border-2 border-border bg-card px-3 py-8 text-center">Nenhuma carga aberta. O sistema chama você quando houver uma para carregar.</p> : null}
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {id && !carga && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {aviso ? (
        <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={cn('rounded-lg border-2 px-3 py-3 text-lg font-semibold', aviso.tipo === 'erro' ? 'border-destructive bg-destructive/10' : 'border-emerald-600 bg-emerald-600/10')}>
          {aviso.texto}
        </p>
      ) : null}
      {carga ? (
        <section aria-labelledby="titulo-carga" className="space-y-4 rounded-lg border-2 border-primary bg-card p-4">
          <div>
            <h2 id="titulo-carga" className="text-lg font-bold">
              Carga nº {carga.numero}
              {carga.veiculo ? `: ${[carga.veiculo.tipo, carga.veiculo.placa].filter(Boolean).join(' ')}` : ''}
            </h2>
            <p className="text-sm">
              {ROTULO_STATUS_CARGA[carga.status]}
              {carga.conferirVolumes ? ` · ${carga.volumesLidos} de ${carga.volumes} volumes no veículo` : ` · ${carga.volumes} volumes`}
              {carga.motoristaNome ? ` · motorista ${carga.motoristaNome}` : ''}
            </p>
            {carga.espera ? <p className="font-medium text-amber-700 dark:text-amber-400">{carga.espera}</p> : null}
            {carga.aviso ? <p className="font-medium text-destructive">{carga.aviso}</p> : null}
          </div>

          {!aberta ? (
            <div className="space-y-3">
              <p role="status" className="rounded-lg border-2 border-emerald-600 bg-emerald-600/10 px-3 py-3 text-base font-semibold">
                {carga.status === 'carregada' ? 'Tudo no veículo. O sistema está chamando o motorista.' : 'Esta carga não precisa mais ser carregada.'}
              </p>
              <Button asChild className="min-h-12">
                <Link href="/separacao/missao">Voltar para Minha missão</Link>
              </Button>
            </div>
          ) : carga.conferirVolumes ? (
            <form className="grid gap-2 sm:grid-cols-[1fr_8rem_auto] sm:items-start" onSubmit={bipar}>
              <CampoLeitura ref={campo} id="codigo-volume" rotulo="Bipe a etiqueta do volume (ou digite o nº do pedido)" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
              <div className="space-y-1">
                <label htmlFor="quantidade-volumes" className="text-sm font-medium">
                  Volumes
                </label>
                <input id="quantidade-volumes" name="quantidade-volumes" inputMode="numeric" autoComplete="off" placeholder="1" className={cn(classesCampo, 'min-h-12 text-base')} value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
              </div>
              <Button type="submit" className="min-h-12 sm:mt-6" disabled={!codigo.trim()}>
                Pôr no veículo
              </Button>
            </form>
          ) : (
            <Button type="button" size="lg" disabled={ocupado || !!carga.espera} onClick={() => void concluir()}>
              Terminei de carregar
            </Button>
          )}

          <div className="space-y-2">
            <h3 className="font-semibold">Ordem de carregar (a última entrega entra primeiro)</h3>
            <ol className="divide-y divide-border rounded-md border border-border">
              {[...carga.paradas].reverse().map((p) => {
                const completo = carga.conferirVolumes && p.lidos >= p.volumes
                return (
                  <li key={p.pedidoId} className={cn('flex flex-wrap items-center justify-between gap-2 px-3 py-2', completo && 'bg-emerald-600/10')}>
                    <div className="min-w-0">
                      <p className="font-semibold">
                        {p.nome.charAt(0).toUpperCase() + p.nome.slice(1)} · {p.clienteNome}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {p.areaExpedicao ? `Está em ${p.areaExpedicao} · ` : ''}
                        {p.ordem}ª entrega
                      </p>
                    </div>
                    <p className="text-base font-semibold tabular-nums">{carga.conferirVolumes ? `${p.lidos} de ${p.volumes}${completo ? ' (completo)' : ''}` : `${p.volumes} volume(s)`}</p>
                  </li>
                )
              })}
            </ol>
          </div>
        </section>
      ) : null}
    </div>
  )
}

export default function PaginaCarregamento() {
  return (
    <ProtegerRota chavesDaPagina={[...TELAS_DO_COLETOR, 'entregas']}>
      <Suspense>
        <Conteudo />
      </Suspense>
    </ProtegerRota>
  )
}
