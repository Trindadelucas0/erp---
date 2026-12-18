'use client'

/**
 * Pedido de venda › Entrega: endereço, ponto marcado no mapa pelo vendedor e
 * atalhos de rota (Google Maps / Waze) para o motorista.
 */
import dynamic from 'next/dynamic'
import { Navigation } from 'lucide-react'
import { CardPadrao } from '@/components/ui/card-padrao'
import { descricaoVeiculos, linkGoogleMaps, linkWaze, pontoValido, type CalculoFreteSalvo, type PontoMapa } from '@/lib/frete'
import { formatarMoeda } from '@/lib/rh/folha'
import type { EnderecoOrcamento } from '@/lib/orcamento-api'

const MapaEntrega = dynamic(() => import('@/components/mapa/mapa-entrega').then((m) => m.MapaEntrega), {
  ssr: false,
  loading: () => <div className="flex h-[300px] items-center justify-center rounded-md border text-sm text-muted-foreground">Carregando mapa…</div>,
})

export function CardEntregaPedido({
  endereco,
  calculoFrete,
  valorFrete,
}: {
  endereco: EnderecoOrcamento | null | undefined
  calculoFrete?: CalculoFreteSalvo | null
  valorFrete?: number
}) {
  if (!endereco) return null
  const ponto: PontoMapa | null =
    endereco.latitude != null && endereco.longitude != null ? { latitude: endereco.latitude, longitude: endereco.longitude } : null
  const linhaEndereco = [
    endereco.logradouro && `${endereco.logradouro}${endereco.numero ? `, ${endereco.numero}` : ''}`,
    endereco.bairro,
    [endereco.cidade, endereco.uf].filter(Boolean).join('/'),
    endereco.cep && `CEP ${endereco.cep}`,
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <CardPadrao compacto titulo="Entrega">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <span className="text-xs text-muted-foreground">Endereço</span>
            <p>{linhaEndereco || '—'}</p>
          </div>
          <div>
            <span className="text-xs text-muted-foreground">Ponto de referência</span>
            <p>{endereco.referencia?.trim() || '—'}</p>
          </div>
          {calculoFrete && (
            <div className="sm:col-span-2">
              <span className="text-xs text-muted-foreground">Frete calculado</span>
              <p className="text-sm">
                {descricaoVeiculos(calculoFrete.tipoVeiculoNome, calculoFrete.quantidadeVeiculos)} · {calculoFrete.ajudantes} ajudante(s) por veículo
                {calculoFrete.pesoTotalKg ? ` · ${calculoFrete.pesoTotalKg.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} kg` : ''} · {calculoFrete.distanciaKm.toLocaleString('pt-BR')} km · ~{calculoFrete.tempoViagemMin} min de viagem
                {valorFrete ? ` · ${formatarMoeda(valorFrete)}` : ''}
              </p>
            </div>
          )}
        </div>
        {ponto && pontoValido(ponto) ? (
          <>
            <MapaEntrega destino={ponto} altura={300} rotuloDestino="Local da entrega" />
            <div className="flex flex-wrap gap-2">
              <a href={linkGoogleMaps(ponto)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-accent">
                <Navigation className="size-4" aria-hidden />
                Abrir rota no Google Maps
              </a>
              <a href={linkWaze(ponto)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-accent">
                <Navigation className="size-4" aria-hidden />
                Abrir no Waze
              </a>
              <span className="self-center text-xs text-muted-foreground">
                Coordenadas: {ponto.latitude.toFixed(6)}, {ponto.longitude.toFixed(6)} (mesmo formato do Google Maps)
              </span>
            </div>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">O vendedor não marcou o local no mapa.</p>
        )}
      </div>
    </CardPadrao>
  )
}
