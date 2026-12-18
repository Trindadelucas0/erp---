import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { normalizarTempoTransicaoTelas } from '@/lib/tempo-transicao-telas'

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
}))

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: mocks.push,
    replace: mocks.replace,
  }),
}))

import {
  ProvedorTransicaoTelas,
  useRouterComTransicao,
} from '@/components/compartilhado/provedor-transicao-telas'

function BotaoProgramatico() {
  const router = useRouterComTransicao()
  return <button onClick={() => router.push('/entrada-notas')}>Abrir entrada</button>
}

describe('tempo de transição entre telas', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    mocks.push.mockReset()
    mocks.replace.mockReset()
    process.env.ERP_TEMPO_TRANSICAO_TELAS_MS = '1000'
    window.history.replaceState({}, '', '/')
  })

  afterEach(() => {
    vi.runOnlyPendingTimers()
    vi.useRealTimers()
    delete process.env.ERP_TEMPO_TRANSICAO_TELAS_MS
  })

  it('trata valor ausente, inválido ou negativo como navegação imediata', () => {
    expect(normalizarTempoTransicaoTelas(undefined)).toBe(0)
    expect(normalizarTempoTransicaoTelas('invalido')).toBe(0)
    expect(normalizarTempoTransicaoTelas('-1')).toBe(0)
    expect(normalizarTempoTransicaoTelas('1000.9')).toBe(1000)
  })

  it('aguarda o tempo configurado e bloqueia cliques repetidos', () => {
    render(
      <ProvedorTransicaoTelas>
        <BotaoProgramatico />
      </ProvedorTransicaoTelas>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Abrir entrada' }))
    fireEvent.click(screen.getByRole('button', { name: 'Abrir entrada' }))

    expect(screen.getByRole('status', { name: 'Carregando' })).toBeInTheDocument()
    expect(mocks.push).not.toHaveBeenCalled()

    vi.advanceTimersByTime(999)
    expect(mocks.push).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(mocks.push).toHaveBeenCalledTimes(1)
    expect(mocks.push).toHaveBeenCalledWith('/entrada-notas', { scroll: undefined })
  })

  it('intercepta links internos, mas não links externos', () => {
    render(
      <ProvedorTransicaoTelas>
        <a href="/entrada-notas">Entrada de Notas</a>
        <a href="https://example.com" target="_blank">Ajuda externa</a>
      </ProvedorTransicaoTelas>
    )

    fireEvent.click(screen.getByRole('link', { name: 'Entrada de Notas' }))
    vi.advanceTimersByTime(1000)
    expect(mocks.push).toHaveBeenCalledWith('/entrada-notas', { scroll: undefined })

    fireEvent.click(screen.getByRole('link', { name: 'Ajuda externa' }))
    expect(mocks.push).toHaveBeenCalledTimes(1)
  })
})

