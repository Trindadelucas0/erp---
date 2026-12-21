'use client'

/**
 * Mapa (Leaflet + OpenStreetMap) para marcar e mostrar o local de entrega.
 * Sem `aoMarcar` o mapa é só de visualização (ex.: pedido, para o motorista).
 */
import { useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'
import type { Map as MapaLeaflet, Marker, Polyline, LeafletMouseEvent } from 'leaflet'
import type { PontoMapa } from '@/lib/frete'

type Props = {
  origem?: PontoMapa | null
  destino?: PontoMapa | null
  aoMarcar?: (p: PontoMapa) => void
  tracado?: [number, number][]
  altura?: number
  rotuloOrigem?: string
  rotuloDestino?: string
  /** Centro inicial quando não há pontos (Brasil). */
  centroPadrao?: PontoMapa
}

const CENTRO_BRASIL: PontoMapa = { latitude: -15.78, longitude: -47.93 }

function pino(cor: string, letra: string) {
  return `<div style="background:${cor};color:#fff;width:28px;height:28px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);display:flex;align-items:center;justify-content:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.4)"><span style="transform:rotate(45deg);font:600 12px sans-serif">${letra}</span></div>`
}

export function MapaEntrega({
  origem,
  destino,
  aoMarcar,
  tracado,
  altura = 320,
  rotuloOrigem = 'Saída',
  rotuloDestino = 'Entrega',
  centroPadrao = CENTRO_BRASIL,
}: Props) {
  const elemento = useRef<HTMLDivElement>(null)
  const mapa = useRef<MapaLeaflet | null>(null)
  const leaflet = useRef<typeof import('leaflet') | null>(null)
  const marcadorOrigem = useRef<Marker | null>(null)
  const marcadorDestino = useRef<Marker | null>(null)
  const linha = useRef<Polyline | null>(null)
  const aoMarcarRef = useRef(aoMarcar)
  aoMarcarRef.current = aoMarcar
  /** Sempre a versão atual de `desenhar` (com os pontos de agora), para quem chama de fora do React. */
  const desenharRef = useRef<() => void>(() => undefined)

  // Cria o mapa uma vez (Leaflet só roda no navegador).
  useEffect(() => {
    let cancelado = false
    let observador: ResizeObserver | null = null
    void import('leaflet').then((L) => {
      if (cancelado || !elemento.current || mapa.current) return
      leaflet.current = L
      const inicio = destino ?? origem ?? centroPadrao
      const m = L.map(elemento.current, { zoomControl: true }).setView([inicio.latitude, inicio.longitude], destino || origem ? 14 : 4)
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      }).addTo(m)
      m.on('click', (e: LeafletMouseEvent) => {
        aoMarcarRef.current?.({ latitude: e.latlng.lat, longitude: e.latlng.lng })
      })
      mapa.current = m
      desenhar()
      // Mapa que estava recolhido (sem tamanho) e foi aberto: o Leaflet mede de novo e enquadra os pontos.
      if (typeof ResizeObserver !== 'undefined') {
        observador = new ResizeObserver(() => {
          if (!elemento.current?.offsetWidth) return
          m.invalidateSize()
          desenharRef.current()
        })
        observador.observe(elemento.current)
      }
    })
    return () => {
      cancelado = true
      observador?.disconnect()
      mapa.current?.remove()
      mapa.current = null
      marcadorOrigem.current = null
      marcadorDestino.current = null
      linha.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function desenhar() {
    const L = leaflet.current
    const m = mapa.current
    if (!L || !m) return

    marcadorOrigem.current?.remove()
    marcadorOrigem.current = null
    if (origem) {
      marcadorOrigem.current = L.marker([origem.latitude, origem.longitude], {
        icon: L.divIcon({ html: pino('#475569', 'S'), className: '', iconSize: [28, 28], iconAnchor: [14, 28] }),
        title: rotuloOrigem,
      })
        .bindTooltip(rotuloOrigem)
        .addTo(m)
    }

    marcadorDestino.current?.remove()
    marcadorDestino.current = null
    if (destino) {
      const editavel = !!aoMarcarRef.current
      const marcador = L.marker([destino.latitude, destino.longitude], {
        icon: L.divIcon({ html: pino('#dc2626', 'E'), className: '', iconSize: [28, 28], iconAnchor: [14, 28] }),
        title: rotuloDestino,
        draggable: editavel,
      })
        .bindTooltip(editavel ? `${rotuloDestino} (arraste para ajustar)` : rotuloDestino)
        .addTo(m)
      if (editavel) {
        marcador.on('dragend', () => {
          const p = marcador.getLatLng()
          aoMarcarRef.current?.({ latitude: p.lat, longitude: p.lng })
        })
      }
      marcadorDestino.current = marcador
    }

    linha.current?.remove()
    linha.current = null
    if (tracado && tracado.length > 1) {
      linha.current = L.polyline(tracado, { color: '#2563eb', weight: 4, opacity: 0.8 }).addTo(m)
    }

    const pontos: [number, number][] = []
    if (origem) pontos.push([origem.latitude, origem.longitude])
    if (destino) pontos.push([destino.latitude, destino.longitude])
    if (tracado?.length) pontos.push(...tracado)
    if (pontos.length > 1) m.fitBounds(L.latLngBounds(pontos), { padding: [30, 30], maxZoom: 16 })
    else if (pontos.length === 1) m.setView(pontos[0], Math.max(m.getZoom(), 15))
  }

  desenharRef.current = desenhar

  useEffect(() => {
    desenhar()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [origem?.latitude, origem?.longitude, destino?.latitude, destino?.longitude, tracado])

  return (
    <div
      ref={elemento}
      role="application"
      aria-label={aoMarcar ? `Mapa: clique para marcar ${rotuloDestino.toLowerCase()}` : 'Mapa da entrega'}
      className="relative z-0 w-full overflow-hidden rounded-md border border-border"
      style={{ height: altura }}
    />
  )
}
