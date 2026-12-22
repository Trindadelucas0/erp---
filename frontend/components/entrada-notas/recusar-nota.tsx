'use client'

import { useState } from 'react'
import { CampoMotivo } from '@/components/entrada-notas/diferenca-da-contagem'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'

type Tipo = 'desconhecimento' | 'nao_realizada'

const MINIMO_LETRAS = 15
const TIPOS: { id: Tipo; rotulo: string; explicacao: string }[] = [
  { id: 'desconhecimento', rotulo: 'Não reconheço esta compra', explicacao: 'A empresa não comprou nada deste fornecedor com esta nota.' },
  { id: 'nao_realizada', rotulo: 'A compra não se realizou', explicacao: 'Houve a compra, mas a mercadoria foi recusada ou não veio. Pede justificativa.' },
]

export function RecusarNota({ numero, aoFechar, aoRecusar }: { numero: string; aoFechar: () => void; aoRecusar: (corpo: { tipo: Tipo; justificativa?: string }) => Promise<string> }) {
  const [tipo, setTipo] = useState<Tipo | ''>('')
  const [justificativa, setJustificativa] = useState('')
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const curta = tipo === 'nao_realizada' && justificativa.trim().length < MINIMO_LETRAS

  async function recusar() {
    if (!tipo) return setErro('Escolha o motivo da recusa.')
    if (curta) return setErro(`Escreva a justificativa com pelo menos ${MINIMO_LETRAS} letras.`)
    setErro('')
    setSalvando(true)
    const falha = await aoRecusar({ tipo, ...(justificativa.trim() ? { justificativa: justificativa.trim() } : {}) })
    setSalvando(false)
    if (falha) setErro(falha)
    else aoFechar()
  }

  return (
    <Modal
      aberto
      aoFechar={() => !salvando && aoFechar()}
      titulo={`Recusar a NF ${numero}`}
      descricao="A nota sai da lista de trabalho e não pode mais dar entrada. Não dá para desfazer."
      rodape={
        <div className="space-y-2">
          {erro && (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" size="lg" disabled={salvando} onClick={aoFechar}>
              Voltar
            </Button>
            <Button type="button" variant="destructive" size="lg" name="confirmar-recusa" disabled={salvando} onClick={() => void recusar()}>
              {salvando ? 'Recusando…' : 'Recusar nota'}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-3">
        <fieldset className="space-y-2">
          <legend className="mb-1 text-sm font-medium">Por que recusar?</legend>
          {TIPOS.map((t) => (
            <label key={t.id} htmlFor={`recusa-${t.id}`} className="flex min-h-12 cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
              <input id={`recusa-${t.id}`} name="tipoRecusa" type="radio" value={t.id} checked={tipo === t.id} onChange={() => setTipo(t.id)} className="mt-0.5 size-4 shrink-0" />
              <span>
                <span className="block font-medium">{t.rotulo}</span>
                <span className="text-muted-foreground">{t.explicacao}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <CampoMotivo id="justificativa-recusa" nome="justificativaRecusa" rotulo={tipo === 'nao_realizada' ? 'Justificativa (obrigatória)' : 'Justificativa (opcional)'} valor={justificativa} aoMudar={setJustificativa} erro="" />
        <p className="text-sm text-muted-foreground">A recusa fica registrada só neste sistema: o aviso oficial à SEFAZ (manifestação do destinatário) é feito com o contador.</p>
      </div>
    </Modal>
  )
}
