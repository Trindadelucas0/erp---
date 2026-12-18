'use client'

import { BadgeStatus } from '@/components/ui/badge-status'

export type CnaeForm = {
  codigo: string
  descricao: string
  principal: boolean
}

type Props = {
  cnaes: CnaeForm[]
  somenteLeitura?: boolean
}

/** CNAEs do cliente: aceita a lista completa ou o formato antigo (só o código principal). */
export function cnaesDoCadastro(c: { cnaes?: CnaeForm[] | null; cnae?: string | null }): CnaeForm[] {
  if (c.cnaes?.length) return c.cnaes
  return c.cnae ? [{ codigo: c.cnae, descricao: '', principal: true }] : []
}

const textoCnae = (c: CnaeForm) => (c.descricao ? `${c.codigo} — ${c.descricao}` : c.codigo)

/**
 * Resumo para análise: o CNAE principal sempre à vista; os secundários ficam num bloco
 * que a pessoa expande (alguns clientes têm dezenas).
 */
export function ResumoCnaes({ cnaes, id = 'cnaes-cliente' }: { cnaes: CnaeForm[]; id?: string }) {
  if (!cnaes.length) {
    return (
      <p id={id}>
        <strong>CNAE:</strong> não carregado. Abra o cadastro do cliente e consulte o CNPJ para trazer os CNAEs.
      </p>
    )
  }
  const principal = cnaes.find((c) => c.principal) ?? cnaes[0]
  const secundarios = cnaes.filter((c) => c !== principal)
  return (
    <div id={id} className="space-y-1">
      <p>
        <strong>CNAE principal:</strong> {textoCnae(principal)}
      </p>
      {secundarios.length > 0 ? (
        <details className="group">
          <summary className="cursor-pointer select-none py-1 font-medium text-primary hover:underline">
            <span className="group-open:hidden">Ver os {secundarios.length} CNAE(s) secundário(s)</span>
            <span className="hidden group-open:inline">Esconder os CNAEs secundários</span>
          </summary>
          <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto rounded-md border border-border bg-background p-2">
            {secundarios.map((c) => (
              <li key={c.codigo}>{textoCnae(c)}</li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-muted-foreground">Sem CNAEs secundários.</p>
      )}
    </div>
  )
}

export function ListaCnaes({ cnaes, somenteLeitura = true }: Props) {
  if (cnaes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {somenteLeitura
          ? 'Informe o CNPJ para carregar os CNAEs automaticamente.'
          : 'Nenhum CNAE cadastrado.'}
      </p>
    )
  }

  return (
    <div className="space-y-2">
      <label className="text-sm font-semibold leading-none">CNAEs</label>
      <div className="overflow-hidden rounded-md border border-border">
        {cnaes.map((cnae) => (
          <div
            key={cnae.codigo}
            className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 last:border-0"
          >
            <div className="min-w-0 text-sm">
              <span className="font-mono font-medium">{cnae.codigo}</span>
              {cnae.descricao && (
                <span className="text-muted-foreground"> — {cnae.descricao}</span>
              )}
            </div>
            {cnae.principal && (
              <BadgeStatus variante="ativo">Principal</BadgeStatus>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
