import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { CampoLeitura, RetornoDaLeitura } from '@/components/logistica/campo-leitura'
import { TelaExecucaoRequisicao } from '@/components/requisicoes-wms/tela-execucao-requisicao'
import { erroDaLeitura, pareceCodigoLido, useLeituraColetor } from '@/hooks/use-leitura-coletor'
import { EVENTO_LEITURA_COLETOR } from '@/lib/coletor-app'
import type { RequisicaoWms } from '@/lib/requisicoes-wms'

let relogio = 0
beforeEach(() => {
  relogio = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => relogio)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** Leitor em modo teclado: uma tecla a cada `ms`, com Enter no fim. Num campo, o texto entra nele. */
function bipar(alvo: HTMLElement, codigo: string, ms = 8) {
  relogio += 1000
  for (const key of codigo) {
    const seguiu = fireEvent.keyDown(alvo, { key })
    if (seguiu && alvo instanceof HTMLInputElement) fireEvent.change(alvo, { target: { value: alvo.value + key } })
    relogio += ms
  }
  return fireEvent.keyDown(alvo, { key: 'Enter' })
}
const peloApp = (valor: string) => window.dispatchEvent(new CustomEvent(EVENTO_LEITURA_COLETOR, { detail: { valor }, cancelable: true }))
const assentar = () => act(async () => void (await new Promise((ok) => setTimeout(ok, 30))))

function Tela({ enviar, janela = false }: { enviar: (v: string, q: string) => Promise<void>; janela?: boolean }) {
  const [codigo, setCodigo] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const leitura = useLeituraColetor<string>({
    ativo: true,
    preparar: () => {
      setQuantidade('')
      return quantidade
    },
    enviar: (v, q) => enviar(v, q),
  })
  return (
    <main>
      <RetornoDaLeitura {...leitura} />
      {janela ? <div role="dialog">Confirma?</div> : null}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          leitura.ler(codigo, true)
          setCodigo('')
        }}
      >
        <CampoLeitura id="codigo" rotulo="Código" value={codigo} onChange={(e) => setCodigo(e.target.value)} />
        <label htmlFor="quantidade">Quantidade</label>
        <input id="quantidade" value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
      </form>
      <button type="button">Finalizar</button>
      <p data-testid="pendentes">{leitura.pendentes}</p>
    </main>
  )
}

describe('leitura do coletor de dedo', () => {
  it('vale com o foco num botão, e o Enter do leitor não aperta o botão', async () => {
    const enviar = vi.fn(async () => undefined)
    render(<Tela enviar={enviar} />)
    const seguiu = bipar(screen.getByText('Finalizar'), '7891000000001')
    await assentar()
    expect(seguiu).toBe(false)
    expect(enviar).toHaveBeenCalledWith('7891000000001', '')
  })

  it('bipes seguidos enquanto o servidor responde: todos entram, um por vez e na ordem', async () => {
    const soltar: (() => void)[] = []
    const enviar = vi.fn((_v: string, _q: string) => new Promise<void>((ok) => soltar.push(ok)))
    render(<Tela enviar={enviar} />)
    act(() => {
      bipar(document.body, '7891000000001')
      bipar(document.body, '7891000000001')
      bipar(document.body, '7891000000002')
    })
    expect(screen.getByTestId('pendentes').textContent).toBe('3')
    expect(enviar).toHaveBeenCalledTimes(1)
    for (let i = 0; i < 3; i++) {
      soltar[i]()
      await assentar()
    }
    expect(enviar.mock.calls.map((c) => c[0])).toEqual(['7891000000001', '7891000000001', '7891000000002'])
    expect(screen.getByTestId('pendentes').textContent).toBe('0')
  })

  it('código bipado dentro da quantidade: a quantidade volta e o código vale como leitura', async () => {
    const enviar = vi.fn(async () => undefined)
    render(<Tela enviar={enviar} />)
    const campo = screen.getByLabelText('Quantidade') as HTMLInputElement
    fireEvent.change(campo, { target: { value: '12' } })
    act(() => void bipar(campo, '7891000000001'))
    await assentar()
    expect(enviar).toHaveBeenCalledWith('7891000000001', '12')
    expect(campo.value).toBe('')
  })

  it('quantidade digitada (devagar ou curta) continua sendo quantidade', () => {
    expect(pareceCodigoLido('2500', [5, 5, 5])).toBe(false)
    expect(pareceCodigoLido('250000', [120, 150, 110, 140, 130])).toBe(false)
    expect(pareceCodigoLido('A-01-02', [8, 8, 8, 8, 8, 8])).toBe(true)
  })

  it('erro cobre a tela, soma com os seguintes e não lê mais nada até "Entendi"', async () => {
    const enviar = vi.fn(async (v: string) => {
      if (v.endsWith('9')) throw new Error(`Recusado ${v}`)
    })
    render(<Tela enviar={enviar} />)
    act(() => {
      bipar(document.body, '7891000000009')
      bipar(document.body, '7891000000019')
      bipar(document.body, '7891000000001')
    })
    await assentar()
    // As três já tinham sido bipadas: nenhuma some, e a certa depois não esconde os erros.
    expect(enviar).toHaveBeenCalledTimes(3)
    expect(screen.getByRole('alertdialog').textContent).toContain('2 leituras não aceitas')
    act(() => void bipar(document.body, '7891000000002'))
    await assentar()
    expect(enviar).toHaveBeenCalledTimes(3)
    fireEvent.click(screen.getByText('Entendi'))
    act(() => void bipar(document.body, '7891000000002'))
    await assentar()
    expect(enviar).toHaveBeenCalledTimes(4)
  })

  it('aparelho que avisa o app e também digita: conta uma vez; dois bipes iguais contam dois', async () => {
    const enviar = vi.fn(async () => undefined)
    render(<Tela enviar={enviar} />)
    act(() => {
      bipar(document.body, '7891000000001', 1)
      peloApp('7891000000001')
    })
    await assentar()
    expect(enviar).toHaveBeenCalledTimes(1)
    relogio += 1000
    act(() => void peloApp('7891000000001'))
    await assentar()
    expect(enviar).toHaveBeenCalledTimes(2)
  })

  it('com uma confirmação aberta nada é lido (e o Enter não confirma sozinho)', async () => {
    const enviar = vi.fn(async () => undefined)
    render(<Tela enviar={enviar} janela />)
    expect(bipar(screen.getByText('Finalizar'), '7891000000001')).toBe(false)
    await assentar()
    expect(enviar).not.toHaveBeenCalled()
  })

  it('sem resposta do servidor: manda conferir antes de repetir', () => {
    expect(erroDaLeitura(new Error('rede'), 'x').message).toContain('Sem resposta')
    expect(erroDaLeitura({ response: { status: 400 } }, 'Produto errado.').message).toBe('Produto errado.')
  })
})

describe('guardar mercadoria e demais tarefas', () => {
  const base = {
    id: 'r1',
    tipoOperacao: 'movimentacao',
    status: 'em_execucao',
    responsavelId: 'u1',
    quantidade: 10,
    passosExigidos: ['produto', 'quantidade', 'destino'],
  } as unknown as RequisicaoWms

  function Execucao({ onConferir }: { onConferir: (etapa: string, valor: string) => void }) {
    const [item, setItem] = useState(base)
    const nada = () => undefined
    return (
      <TelaExecucaoRequisicao
        item={item}
        usuarioId="u1"
        ocupado={null}
        erro=""
        onConferir={async (etapa, valor) => {
          await new Promise((ok) => setTimeout(ok, 0)) // o servidor demora: a tela ainda está no passo anterior
          onConferir(etapa, valor)
          const campo = { produto: 'conferidoProdutoEm', quantidade: 'conferidoQuantidadeEm', destino: 'conferidoDestinoEm', origem: 'conferidoOrigemEm' }[etapa]
          const novo = { ...item, [campo]: 'agora' } as RequisicaoWms
          setItem(novo)
          return novo
        }}
        onPausar={nada}
        onRetomar={nada}
        onConcluir={nada}
      />
    )
  }

  it('dois bipes seguidos no campo do produto, com o campo trocando no meio do segundo: a quantidade fica vazia', async () => {
    const onConferir = vi.fn()
    render(<Execucao onConferir={onConferir} />)
    const enter = (campo: HTMLElement) => fireEvent.keyDown(campo, { key: 'Enter' }) && fireEvent.submit(campo.closest('form')!)
    const digitar = (codigo: string) => {
      for (const key of codigo) {
        const campo = document.activeElement as HTMLInputElement
        if (fireEvent.keyDown(campo, { key })) fireEvent.change(campo, { target: { value: campo.value + key } })
        relogio += 8
      }
    }
    digitar('7891000000001')
    enter(document.activeElement as HTMLElement)
    digitar('789100000')
    await assentar() // a resposta chega: o campo do produto sai e entra o da quantidade
    expect((document.activeElement as HTMLElement).id).toBe('conferencia-quantidade')
    digitar('0001')
    enter(document.activeElement as HTMLElement)
    await assentar()
    expect(onConferir.mock.calls).toEqual([['produto', '7891000000001']])
    expect(screen.getByRole('alertdialog').textContent).toContain('7891000000001 não foi usado')
    expect((screen.getByLabelText(/Quantidade levada/) as HTMLInputElement).value).toBe('')
  })

  it('segundo bipe inteiro no campo do produto antes da resposta também não vira quantidade', async () => {
    const onConferir = vi.fn()
    render(<Execucao onConferir={onConferir} />)
    const campo = screen.getByLabelText(/Bipe ou digite/)
    for (let i = 0; i < 2; i++) {
      fireEvent.change(campo, { target: { value: '7891000000001' } })
      fireEvent.submit(campo.closest('form')!)
    }
    await assentar()
    expect(onConferir.mock.calls).toEqual([['produto', '7891000000001']])
    expect(screen.getByRole('alertdialog').textContent).toContain('digite quanto foi')
  })

  it('bipe a mais no passo da quantidade não vira quantidade', async () => {
    const onConferir = vi.fn()
    render(<Execucao onConferir={onConferir} />)
    act(() => {
      bipar(document.body, '7891000000001')
      bipar(document.body, '7891000000001')
    })
    await assentar()
    expect(onConferir.mock.calls).toEqual([['produto', '7891000000001']])
    expect(screen.getByRole('alertdialog').textContent).toContain('digite quanto foi')
    fireEvent.click(screen.getByText('Entendi'))
    const campo = screen.getByLabelText(/Quantidade levada/)
    fireEvent.change(campo, { target: { value: '10' } })
    fireEvent.submit(campo.closest('form')!)
    await assentar()
    expect(onConferir).toHaveBeenLastCalledWith('quantidade', '10')
  })
})
