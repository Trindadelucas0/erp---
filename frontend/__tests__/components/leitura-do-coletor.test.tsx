import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { useState } from 'react'
import { LeituraDoColetor } from '@/components/logistica/leitura-do-coletor'
import { EVENTO_LEITURA_COLETOR, avisarPeloApp, campoQueRecebeLeitura, noAppDoColetor } from '@/lib/coletor-app'

const ler = (valor: string) => {
  const evento = new CustomEvent(EVENTO_LEITURA_COLETOR, { detail: { valor }, cancelable: true })
  window.dispatchEvent(evento)
  return evento
}
const espera = () => new Promise((ok) => setTimeout(ok, 5))

function Tela({ aoEnviar }: { aoEnviar: (v: string) => void }) {
  const [v, setV] = useState('')
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        aoEnviar(v)
      }}
    >
      <label htmlFor="codigo">Código</label>
      <input id="codigo" name="codigo" value={v} onChange={(e) => setV(e.target.value)} />
      <input id="travado" name="travado" readOnly defaultValue="x" />
      <button type="submit">Confirmar</button>
    </form>
  )
}

describe('Leitura do app do coletor', () => {
  afterEach(() => {
    cleanup()
    delete (window as unknown as { ColetorApp?: unknown }).ColetorApp
  })

  it('sem tela que trate: escreve no campo com o foco e envia o formulário', async () => {
    const aoEnviar = vi.fn()
    render(
      <>
        <LeituraDoColetor />
        <Tela aoEnviar={aoEnviar} />
      </>
    )
    ;(document.getElementById('codigo') as HTMLInputElement).focus()
    ler(' 7891000000001 ')
    await espera()
    expect(aoEnviar).toHaveBeenCalledWith('7891000000001')
  })

  it('a tela que trata a leitura fica com ela (o campo com o foco não recebe)', async () => {
    const aoEnviar = vi.fn()
    render(
      <>
        <LeituraDoColetor />
        <Tela aoEnviar={aoEnviar} />
      </>
    )
    const daTela = vi.fn((e: Event) => e.preventDefault())
    window.addEventListener(EVENTO_LEITURA_COLETOR, daTela, { capture: true })
    ;(document.getElementById('codigo') as HTMLInputElement).focus()
    ler('789')
    await espera()
    window.removeEventListener(EVENTO_LEITURA_COLETOR, daTela, { capture: true })
    expect(daTela).toHaveBeenCalledTimes(1)
    expect(aoEnviar).not.toHaveBeenCalled()
    expect((document.getElementById('codigo') as HTMLInputElement).value).toBe('')
  })

  it('sem foco em campo, ou com o foco em campo travado ou botão: não faz nada', async () => {
    const aoEnviar = vi.fn()
    render(
      <>
        <LeituraDoColetor />
        <Tela aoEnviar={aoEnviar} />
      </>
    )
    ler('789')
    ;(document.getElementById('travado') as HTMLInputElement).focus()
    ler('789')
    await espera()
    expect(aoEnviar).not.toHaveBeenCalled()
    expect(campoQueRecebeLeitura(document.querySelector('button'))).toBeNull()
  })

  it('bipe e vibração: pelo app quando existe; fora dele a tela usa o navegador', () => {
    expect(noAppDoColetor()).toBe(false)
    expect(avisarPeloApp(true)).toBe(false)
    const avisar = vi.fn()
    ;(window as unknown as { ColetorApp: unknown }).ColetorApp = { avisar }
    expect(noAppDoColetor()).toBe(true)
    expect(avisarPeloApp(false)).toBe(true)
    expect(avisar).toHaveBeenCalledWith(false)
  })
})