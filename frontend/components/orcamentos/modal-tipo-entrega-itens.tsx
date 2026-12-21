'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampoCompacto } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import {
  OPCOES_TIPO_ENTREGA,
  formatarQuantidade,
  rotuloTipoEntrega,
  tipoEntregaDoItem,
  type ItemOrcamentoLayout,
} from '@/lib/orcamento-layout'

type Props = {
  itens: ItemOrcamentoLayout[]
  /** Tipo de entrega do orçamento (o padrão dos itens). */
  padrao: string
  desabilitado?: boolean
  aoFechar: () => void
  /** Tipo escolhido para cada item (id do item → tipo). */
  aoAplicar: (tipos: Record<string, string>) => void
}

/** Janela "Tipo de entrega dos itens": muda um item por vez ou vários marcados de uma vez. */
export function ModalTipoEntregaItens({ itens, padrao, desabilitado, aoFechar, aoAplicar }: Props) {
  const [tipos, setTipos] = useState<Record<string, string>>(() =>
    Object.fromEntries(itens.map((item) => [item.id, tipoEntregaDoItem(item, padrao)]))
  )
  const [marcados, setMarcados] = useState<string[]>([])
  const todosMarcados = itens.length > 0 && marcados.length === itens.length
  const contagem = OPCOES_TIPO_ENTREGA.map((o) => ({ ...o, qtd: itens.filter((i) => tipos[i.id] === o.value).length })).filter((o) => o.qtd > 0)

  function mudarMarcados(tipo: string) {
    setTipos((atual) => ({ ...atual, ...Object.fromEntries(marcados.map((id) => [id, tipo])) }))
  }

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/70 p-4">
      <div
        className="flex max-h-[90vh] w-full max-w-3xl flex-col gap-4 rounded-lg border bg-card p-5 shadow-xl"
        role="dialog"
        aria-modal
        aria-labelledby="titulo-modal-tipo-entrega"
      >
        <div>
          <h2 id="titulo-modal-tipo-entrega" className="text-lg font-semibold">Tipo de entrega dos itens</h2>
          <p className="text-sm text-muted-foreground">
            O padrão do orçamento é <strong>{rotuloTipoEntrega(padrao)}</strong>. Mude aqui só os itens que saem de outro jeito. O padrão acompanha o item de
            nível mais alto, nesta ordem: No ato, A retirar, Entregar, Por encomenda.
          </p>
        </div>

        <fieldset className="rounded-md border p-3" disabled={desabilitado || marcados.length === 0}>
          <legend className="px-1 text-sm font-medium">
            {marcados.length === 0
              ? 'Marque itens na lista para mudar vários de uma vez'
              : `${marcados.length} ${marcados.length === 1 ? 'item marcado' : 'itens marcados'} — mudar os marcados para:`}
          </legend>
          <div className="flex flex-wrap gap-2">
            {OPCOES_TIPO_ENTREGA.map((opcao) => (
              <Button key={opcao.value} type="button" variant="outline" className="min-h-10" name={`entrega-marcados-${opcao.value}`} onClick={() => mudarMarcados(opcao.value)}>
                {opcao.label}
              </Button>
            ))}
          </div>
        </fieldset>

        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border max-sm:flex-none max-sm:overflow-visible">
          <table className="w-full text-sm">
            <caption className="sr-only">Tipo de entrega de cada item</caption>
            <thead className="sticky top-0 bg-card">
              <tr className="border-b text-left text-muted-foreground">
                <th className="w-10 px-3 py-2">
                  <input
                    type="checkbox"
                    id="entrega-marcar-todos"
                    name="entrega-marcar-todos"
                    className="size-5 align-middle"
                    aria-label="Marcar todos os itens"
                    checked={todosMarcados}
                    disabled={desabilitado}
                    onChange={(e) => setMarcados(e.target.checked ? itens.map((i) => i.id) : [])}
                  />
                </th>
                <th className="px-2 py-2 font-medium">Item</th>
                <th className="px-2 py-2 text-right font-medium">Qtd.</th>
                <th className="w-48 px-2 py-2 font-medium">Tipo de entrega</th>
              </tr>
            </thead>
            <tbody>
              {itens.map((item, indice) => {
                const n = indice + 1
                const diferente = tipos[item.id] !== padrao
                return (
                  <tr key={item.id} className="border-b border-border/70 last:border-b-0">
                    <td className="px-3 py-2">
                      <input
                        type="checkbox"
                        id={`entrega-item-marcar-${n}`}
                        name={`entrega-item-marcar-${n}`}
                        className="size-5 align-middle"
                        aria-label={`Marcar ${item.descricao}`}
                        checked={marcados.includes(item.id)}
                        disabled={desabilitado}
                        onChange={(e) =>
                          setMarcados((atual) => (e.target.checked ? [...new Set([...atual, item.id])] : atual.filter((id) => id !== item.id)))
                        }
                      />
                    </td>
                    <td className="px-2 py-2">
                      <label htmlFor={`entrega-item-marcar-${n}`} className="block cursor-pointer">
                        <span className="font-medium">{item.descricao}</span>
                        <span className="block text-xs text-muted-foreground">{item.codigo || 'Sem SKU'}</span>
                      </label>
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-right tabular-nums">
                      {formatarQuantidade(item.quantidade)} {item.unidade}
                    </td>
                    <td className="px-2 py-2">
                      <label htmlFor={`entrega-item-tipo-${n}`} className="sr-only">Tipo de entrega de {item.descricao}</label>
                      <select
                        id={`entrega-item-tipo-${n}`}
                        name={`entrega-item-tipo-${n}`}
                        aria-label={`Tipo de entrega de ${item.descricao}`}
                        className={cn(classesCampoCompacto, 'w-full', diferente && 'border-primary font-medium')}
                        value={tipos[item.id]}
                        disabled={desabilitado}
                        onChange={(e) => setTipos((atual) => ({ ...atual, [item.id]: e.target.value }))}
                      >
                        {/* Padrão antigo (ex.: "A combinar"): continua aparecendo para o item que ainda o usa. */}
                        {OPCOES_TIPO_ENTREGA.some((o) => o.value === tipos[item.id]) ? null : (
                          <option value={tipos[item.id]}>{rotuloTipoEntrega(tipos[item.id])}</option>
                        )}
                        {OPCOES_TIPO_ENTREGA.map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>
                        ))}
                      </select>
                      {diferente ? <span className="mt-0.5 block text-xs text-muted-foreground">Diferente do padrão</span> : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-sm text-muted-foreground">
            {contagem.map((c) => `${c.label}: ${c.qtd}`).join(' · ') || 'Sem itens'}
          </p>
          <div className="flex gap-2">
            <Button type="button" variant="outline" className="min-h-10" name="cancelar-tipo-entrega-itens" onClick={aoFechar}>
              Cancelar
            </Button>
            <Button type="button" className="min-h-10" name="aplicar-tipo-entrega-itens" disabled={desabilitado} onClick={() => aoAplicar(tipos)}>
              Aplicar
            </Button>
          </div>
        </div>
      </div>
    </div>
  )
}
