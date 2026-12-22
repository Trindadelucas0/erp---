'use client'

import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampoLista } from '@/components/ui/classes-campo'
import { QuadroBuscaFocus, type SituacaoDaBusca } from '@/components/focus-nfe/quadro-busca-focus'

type SituacaoCte = 'vencimento' | 'conferir' | 'aguardando' | 'lendo' | 'vinculado' | 'ignorado'

type Cte = {
  id: string
  chave: string
  numero: string
  transportadoraNome: string
  valor: number
  dataEmissao: string | null
  situacao: SituacaoCte
  explicacao: string
  notas: { id: string; numero: string; fornecedorNome: string; frete: string }[]
  /** Códigos das contas a pagar criadas. */
  contas: string[]
  custos: { nota: string; valor: number; noCusto: number; foraDoCusto: number; motivoFora: string }[]
}

type DadosDosCtes = SituacaoDaBusca & {
  totais: Record<SituacaoCte, number>
  ctes: Cte[]
  totalFobSemCte: number
  fobSemCte: { id: string; numero: string; fornecedorNome: string; entradaEm: string; motivo: string }[]
}

const GRUPOS: { situacao: SituacaoCte; titulo: string }[] = [
  { situacao: 'vencimento', titulo: 'Falta o vencimento para criar a conta a pagar' },
  { situacao: 'conferir', titulo: 'Para conferir' },
  { situacao: 'aguardando', titulo: 'Esperando a NF-e chegar' },
  { situacao: 'lendo', titulo: 'Esperando o arquivo do CT-e' },
  { situacao: 'vinculado', titulo: 'Vinculados à NF-e' },
  { situacao: 'ignorado', titulo: 'Fora: não são frete de compra pago pela empresa' },
]

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : 'sem data')

type Enviar = (caminho: string, corpo: object, falha: string) => Promise<boolean>

/** Busca de CT-e (frete) na Focus: liga, escolhe a data e mostra a que nota cada frete pertence. */
export function BuscaDeCtes() {
  const [vencimentos, setVencimentos] = useState<Record<string, string>>({})
  const [lancando, setLancando] = useState('')

  async function informarVencimento(cte: Cte, enviar: Enviar) {
    setLancando(cte.id)
    await enviar(`/focus-nfe/recebidas/ctes/${cte.id}/vencimento`, { vencimento: vencimentos[cte.id] ?? '' }, 'Não foi possível criar a conta a pagar do frete.')
    setLancando('')
  }

  return (
    <QuadroBuscaFocus<DadosDosCtes>
      id="ctes"
      nome="CT-e"
      titulo="Busca automática de CT-e (frete de compra)"
      descricao="O sistema consulta sozinho os CT-e na Focus, separa os de frete pago pela empresa (FOB), vincula cada um à NF-e pela chave e lança o frete no custo e no contas a pagar."
      aviso={
        <>
          Com a busca ligada, depois da entrada da mercadoria o frete é <strong>lançado sozinho no custo dos produtos e no contas a
          pagar</strong>, inclusive o de notas que já entraram, a partir da data abaixo. Se algum frete já foi lançado à mão, escolha
          uma data depois dele para não duplicar. No painel da Focus, o recebimento de CT-e precisa estar ligado para o CNPJ; confira
          antes o preço, porque a Focus pode cobrar também pelos CT-e que ficam fora. A data inicial definida lá não pode ser mudada
          depois.
        </>
      }
    >
      {(dados, enviar) => (
        <>
        {dados.ctes.length === 0 && dados.ultimaEm && <p className="text-sm text-muted-foreground">Nenhum CT-e encontrado a partir desta data.</p>}
        {GRUPOS.filter((g) => dados.totais[g.situacao] > 0).map((g) => {
            const doGrupo = dados.ctes.filter((c) => c.situacao === g.situacao)
            return (
              <details key={g.situacao} open={g.situacao !== 'ignorado'} className="rounded-md border border-border px-3 py-2 text-sm">
                <summary className="cursor-pointer py-1 font-medium">
                  {g.titulo}: {dados.totais[g.situacao]}
                </summary>
                <ul className="divide-y divide-border">
                  {doGrupo.map((c) => (
                    <li key={c.id} className="py-2">
                      <p className="font-medium">
                        CT-e {c.numero} · {c.transportadoraNome} · {reais(c.valor)}
                      </p>
                      <p className="text-muted-foreground">Emitido em {dia(c.dataEmissao)}</p>
                      <p>{c.explicacao}</p>
                      {c.notas.map((n) => (
                        <p key={n.id}>
                          <a href={`/entrada-notas/${n.id}`} className="inline-flex min-h-8 items-center underline">
                            NF {n.numero} · {n.fornecedorNome}
                          </a>{' '}
                          (frete na nota: {n.frete})
                        </p>
                      ))}
                      {c.contas.length > 0 && <p>Conta a pagar criada: {c.contas.join(', ')}</p>}
                      {c.custos.map((x) => (
                        <p key={x.nota}>
                          Custo na NF {x.nota}: frete de {reais(x.valor)}, {reais(x.noCusto)} no custo médio
                          {x.foraDoCusto > 0 ? ` e ${reais(x.foraDoCusto)} fora (${x.motivoFora})` : ''}.
                        </p>
                      ))}
                      {c.situacao === 'vencimento' && (
                        <div className="mt-2 flex flex-wrap items-end gap-2">
                          <div className="space-y-1">
                            <Label htmlFor={`vencimento-cte-${c.id}`}>Vencimento do CT-e {c.numero}</Label>
                            <input
                              id={`vencimento-cte-${c.id}`}
                              name={`vencimento-cte-${c.numero}`}
                              type="date"
                              value={vencimentos[c.id] ?? ''}
                              onChange={(e) => setVencimentos((v) => ({ ...v, [c.id]: e.target.value }))}
                              className={classesCampoLista}
                            />
                          </div>
                          <Button type="button" variant="outline" name={`criar-conta-cte-${c.numero}`} className="min-h-10" disabled={!vencimentos[c.id] || !!lancando} onClick={() => void informarVencimento(c, enviar)}>
                            {lancando === c.id ? 'Criando…' : 'Criar conta a pagar'}
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {doGrupo.length < dados.totais[g.situacao] && <p className="py-1 text-muted-foreground">Mostrando {doGrupo.length} de {dados.totais[g.situacao]}.</p>}
              </details>
            )
          })}
        {dados.totalFobSemCte > 0 && (
          <details className="rounded-md border border-border px-3 py-2 text-sm">
            <summary className="cursor-pointer py-1 font-medium">Notas FOB que entraram sem CT-e: {dados.totalFobSemCte}</summary>
            <p className="text-muted-foreground">O frete destas notas ainda não está no custo. Se o CT-e chegar depois, ele é lançado sozinho.</p>
            <ul className="divide-y divide-border">
              {dados.fobSemCte.map((n) => (
                <li key={n.id}>
                  <a href={`/entrada-notas/${n.id}`} className="inline-flex min-h-8 items-center underline">
                    NF {n.numero} · {n.fornecedorNome}
                  </a>{' '}
                  (entrou em {dia(n.entradaEm)}{n.motivo ? `; motivo: ${n.motivo}` : ''})
                </li>
              ))}
            </ul>
            {dados.fobSemCte.length < dados.totalFobSemCte && <p className="py-1 text-muted-foreground">Mostrando as {dados.fobSemCte.length} mais recentes.</p>}
          </details>
        )}
        </>
      )}
    </QuadroBuscaFocus>
  )
}
