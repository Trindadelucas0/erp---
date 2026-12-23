'use client'

/** Por que a entrega não aconteceu: a mercadoria volta para o estoque e o vendedor é chamado para remarcar. */
import { FormEvent, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { MOTIVOS_NAO_ENTREGA } from '@/lib/cargas'

type Props = { id: string; enviando: boolean; aoEnviar: (motivo: string, detalhe: string) => void; aoCancelar: () => void }

export function FormularioNaoEntregue({ id, enviando, aoEnviar, aoCancelar }: Props) {
  const [motivo, setMotivo] = useState('')
  const [detalhe, setDetalhe] = useState('')
  const falta = !motivo || (motivo === 'Outro' && !detalhe.trim())
  return (
    <form
      className="space-y-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        if (!falta) aoEnviar(motivo, detalhe)
      }}
    >
      <div className="space-y-1">
        <label htmlFor={`nao-entregue-motivo-${id}`} className="block text-sm font-medium">
          O que aconteceu
        </label>
        <select id={`nao-entregue-motivo-${id}`} name="nao-entregue-motivo" className={`${classesCampo} min-h-12 text-base`} value={motivo} onChange={(e) => setMotivo(e.target.value)}>
          <option value="">Escolha…</option>
          {MOTIVOS_NAO_ENTREGA.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-1">
        <label htmlFor={`nao-entregue-detalhe-${id}`} className="block text-sm font-medium">
          Detalhe {motivo === 'Outro' ? '(obrigatório)' : '(opcional)'}
        </label>
        <input id={`nao-entregue-detalhe-${id}`} name="nao-entregue-detalhe" maxLength={200} className={`${classesCampo} min-h-12 text-base`} value={detalhe} onChange={(e) => setDetalhe(e.target.value)} />
      </div>
      <p className="text-sm text-muted-foreground">A mercadoria volta para o estoque e o vendedor é chamado para combinar outra data.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="min-h-12" disabled={enviando || falta}>
          Registrar que não entregou
        </Button>
        <Button type="button" variant="outline" className="min-h-12" onClick={aoCancelar}>
          Voltar
        </Button>
      </div>
    </form>
  )
}
