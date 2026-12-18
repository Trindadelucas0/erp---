'use client'

/**
 * Editor do trajeto do vale-transporte: cada condução é uma linha escolhida da lista da
 * empresa (com a tarifa já cadastrada) e quantas vezes por dia. Ninguém digita valor.
 * Usado na tela Pessoas › Vale-transporte (RH) e no link de admissão (contratado).
 */
import { Trash2 } from 'lucide-react'
import { classesCampo } from '@/components/ui/classes-campo'
import { TIPOS_CONDUCAO, custoDia, type LinhaTransporte, type TrechoVT } from '@/lib/rh/vale-transporte'

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const rotuloTipo = (t: string) => TIPOS_CONDUCAO.find((x) => x.valor === t)?.rotulo ?? t

export function rotuloLinha(l: LinhaTransporte) {
  return `${l.nome} (${rotuloTipo(l.tipo)}) — ${moeda(l.tarifa)} a passagem${l.ativa ? '' : ' — inativa'}`
}

export function EditorTrajetoVt({
  prefixo,
  rotulo,
  trechos,
  linhas,
  aoMudar,
  soAtivas = true,
  desabilitado = false,
}: {
  prefixo: string
  rotulo: string
  trechos: TrechoVT[]
  linhas: LinhaTransporte[]
  aoMudar: (t: TrechoVT[]) => void
  /** Só deixa escolher linhas ativas (o RH pode manter uma inativa que já estava no trajeto). */
  soAtivas?: boolean
  desabilitado?: boolean
}) {
  const disponiveis = (atual: string) => linhas.filter((l) => (l.ativa || !soAtivas || l.id === atual) && (l.id === atual || !trechos.some((t) => t.linhaId === l.id)))
  const livres = linhas.filter((l) => (l.ativa || !soAtivas) && !trechos.some((t) => t.linhaId === l.id))
  return (
    <fieldset className="space-y-2" disabled={desabilitado}>
      <legend className="text-sm font-medium">{rotulo}</legend>
      {!linhas.some((l) => l.ativa) && (
        <p className="text-sm text-destructive">Nenhuma linha cadastrada ainda. O RH cadastra as linhas e tarifas em Pessoas › Vale-transporte › Linhas e tarifas.</p>
      )}
      {trechos.map((t, i) => (
        <div key={`${t.linhaId}-${i}`} className="grid items-end gap-2 sm:grid-cols-[1fr_8rem_auto]">
          <div className="space-y-1">
            <label htmlFor={`${prefixo}-linha-${i}`} className="text-xs font-medium">
              Condução {i + 1}
            </label>
            <select
              id={`${prefixo}-linha-${i}`}
              name={`${prefixo}-linha-${i}`}
              className={classesCampo}
              value={t.linhaId}
              onChange={(e) => aoMudar(trechos.map((x, j) => (j === i ? { ...x, linhaId: e.target.value } : x)))}
            >
              {!linhas.some((l) => l.id === t.linhaId) && <option value={t.linhaId}>Linha removida da lista</option>}
              {disponiveis(t.linhaId).map((l) => (
                <option key={l.id} value={l.id}>
                  {rotuloLinha(l)}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor={`${prefixo}-vezes-${i}`} className="text-xs font-medium">
              Vezes por dia
            </label>
            <input
              id={`${prefixo}-vezes-${i}`}
              name={`${prefixo}-vezes-${i}`}
              type="number"
              min={1}
              max={8}
              className={classesCampo}
              value={t.vezesPorDia}
              onChange={(e) => aoMudar(trechos.map((x, j) => (j === i ? { ...x, vezesPorDia: Math.min(8, Math.max(1, Math.floor(Number(e.target.value) || 1))) } : x)))}
            />
          </div>
          <button
            type="button"
            name={`${prefixo}-remover-${i}`}
            aria-label={`Tirar a condução ${i + 1}`}
            title="Tirar esta condução"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
            onClick={() => aoMudar(trechos.filter((_, j) => j !== i))}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          name={`${prefixo}-adicionar`}
          disabled={!livres.length}
          className="rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
          onClick={() => livres[0] && aoMudar([...trechos, { linhaId: livres[0].id, vezesPorDia: 2 }])}
        >
          + Adicionar condução
        </button>
        <span className="text-sm" role="status">
          Custo por dia: <strong>{moeda(custoDia(trechos, linhas))}</strong>
        </span>
      </div>
      <p className="text-xs text-muted-foreground">Ida e volta na mesma linha = 2 vezes por dia. Com baldeação, adicione uma condução para cada linha.</p>
    </fieldset>
  )
}
