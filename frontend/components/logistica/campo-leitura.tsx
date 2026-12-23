'use client'

/** Peças comuns das telas de bip do app do coletor (ver hooks/use-leitura-coletor.ts). */
import { type ComponentProps, type Ref, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { modoColetor } from '@/lib/coletor-app'
import { cn } from '@/lib/utils'

type CampoProps = Omit<ComponentProps<'input'>, 'id' | 'ref' | 'inputMode'> & { id: string; rotulo: string; ref?: Ref<HTMLInputElement> }

/**
 * Campo de leitura: o leitor escreve sozinho, então o teclado da tela só abre quando a pessoa pede.
 * Não trava durante o envio: a próxima leitura entra na fila.
 */
export function CampoLeitura({ id, rotulo, ref, className, name, ...props }: CampoProps) {
  const [comToque, setComToque] = useState(false)
  const [tecladoNaTela, setTecladoNaTela] = useState(false)
  const caixa = useRef<HTMLDivElement>(null)
  // No computador o teclado é de verdade: o botão não aparece.
  useEffect(() => setComToque(modoColetor() || !!window.matchMedia?.('(pointer: coarse)').matches), [])

  return (
    <div className="min-w-0 space-y-1" ref={caixa}>
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input
        ref={ref}
        id={id}
        name={name ?? id}
        data-leitura-principal=""
        autoComplete="off"
        inputMode={comToque && !tecladoNaTela ? 'none' : 'text'}
        className={cn(classesCampo, 'min-h-12 text-base', className)}
        {...props}
      />
      {comToque ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          name="alternar-teclado"
          aria-pressed={tecladoNaTela}
          onClick={() => {
            setTecladoNaTela((v) => !v)
            caixa.current?.querySelector('input')?.focus()
          }}
        >
          {tecladoNaTela ? 'Esconder o teclado da tela' : 'Digitar o código'}
        </Button>
      ) : null}
    </div>
  )
}

type RetornoProps = { pendentes: number; erros: string[]; limparErros: () => void; certas: number }

/** Pisca verde na leitura certa; na errada, a tela inteira fica vermelha até a pessoa tocar em "Entendi". */
export function RetornoDaLeitura({ pendentes, erros, limparErros, certas }: RetornoProps) {
  return (
    <>
      {certas > 0 ? <div key={certas} className="piscada-leitura-certa" aria-hidden="true" /> : null}
      {pendentes > 0 ? (
        <p role="status" className="rounded-md border-2 border-amber-500 bg-amber-500/10 px-3 py-2 text-sm font-medium">
          Gravando {pendentes} leitura(s)… Pode continuar bipando.
        </p>
      ) : null}
      {erros.length ? (
        <div
          id="alerta-leitura-errada"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="titulo-alerta-leitura"
          aria-describedby="texto-alerta-leitura"
          className="fixed inset-0 z-[70] flex flex-col items-center justify-center gap-5 overflow-y-auto bg-red-700 p-5 text-center text-white"
        >
          <h2 id="titulo-alerta-leitura" className="text-3xl font-extrabold uppercase tracking-wide">
            {erros.length > 1 ? `${erros.length} leituras não aceitas` : 'Leitura não aceita'}
          </h2>
          <div id="texto-alerta-leitura" className="max-w-md space-y-2 text-xl font-semibold leading-snug">
            {erros.map((erro, i) => (
              <p key={i}>{erro}</p>
            ))}
          </div>
          <button
            type="button"
            id="alerta-leitura-entendi"
            name="alerta-leitura-entendi"
            className="min-h-16 w-full max-w-sm shrink-0 rounded-xl bg-white px-6 text-2xl font-bold text-red-800 shadow-lg active:opacity-90"
            onClick={limparErros}
          >
            Entendi
          </button>
          <p className="text-sm opacity-90">Nenhuma leitura nova vale enquanto este aviso estiver na tela.</p>
        </div>
      ) : null}
    </>
  )
}
