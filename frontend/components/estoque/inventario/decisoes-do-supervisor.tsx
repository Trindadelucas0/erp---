'use client'

/**
 * O que espera o supervisor, numa lista só: diferenças de contagem e saídas da avaria.
 * A contagem já corrigiu o saldo do endereço; o estoque do produto só muda com a aprovação daqui.
 * "Não ajustar" e "Recusar" pedem o motivo antes de gravar.
 */
import { useState, type FormEvent } from 'react'
import { AvisoDaTela, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { AjusteInventario, SaidaAvaria } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'

export type DadosAjustes = { pendentes: (AjusteInventario & { estoque: number; aEnderecar: number })[]; decididos: AjusteInventario[]; podeDecidir: boolean }
export type NaAvaria = { produtoId: string; produtoNome: string; sku: string | null; unidade: string; endereco: string; quantidade: number; comSaidaPedida: number }
export type DadosAvaria = { naAvaria: NaAvaria[]; pendentes: SaidaAvaria[]; decididas: SaidaAvaria[]; tipos: { valor: string; rotulo: string }[]; podeDecidir: boolean }

export const dataHora = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
const diferenca = (a: AjusteInventario) => `${a.diferenca < 0 ? 'Faltam' : 'Sobram'} ${formatarQtd(Math.abs(a.diferenca))} ${a.unidade}`

type Item = {
  id: string
  rota: string
  negar: 'dispensar' | 'recusar'
  criadoEm: string
  produto: string
  sku: string | null
  origem: string
  resumo: string
  detalhe: string
  botaoSim: string
  botaoNao: string
  feito: { sim: (resposta: { saida?: SaidaAvaria }) => string; nao: string }
}

export function DecisoesDoSupervisor({ ajustes, avaria, aoMudar }: { ajustes: DadosAjustes; avaria: DadosAvaria; aoMudar: () => void }) {
  const [negando, setNegando] = useState<string | null>(null)
  const [motivo, setMotivo] = useState('')
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [ocupado, setOcupado] = useState(false)
  const rotulo = (tipo: string) => avaria.tipos.find((t) => t.valor === tipo)?.rotulo ?? tipo
  const podeDecidir = ajustes.podeDecidir && avaria.podeDecidir

  const itens: Item[] = [
    ...ajustes.pendentes.map((a): Item => {
      const naoAchada = a.endereco === 'A ENDEREÇAR'
      return {
        id: a.id,
        rota: 'ajustes-inventario',
        negar: 'dispensar',
        criadoEm: a.criadoEm,
        produto: a.produtoNome,
        sku: a.sku,
        origem: naoAchada
          ? `Mercadoria sem lugar que não foi achada. Pedido de ${a.contadoPor}, ${dataHora(a.criadoEm)}`
          : `Contagem ${a.requisicoes.length ? `nº ${a.requisicoes.join(', nº ')} ` : ''}de ${a.contadoPor} em ${a.endereco}, ${dataHora(a.criadoEm)}`,
        resumo: diferenca(a),
        detalhe: `Estoque hoje ${formatarQtd(a.estoque)} ${a.unidade}, sem lugar ${formatarQtd(a.aEnderecar)}`,
        botaoSim: 'Aprovar ajuste',
        botaoNao: 'Não ajustar',
        feito: { sim: () => `Estoque de ${a.produtoNome} ajustado: ${a.diferenca < 0 ? 'saíram' : 'entraram'} ${formatarQtd(Math.abs(a.diferenca))} ${a.unidade}.`, nao: `Diferença de ${a.produtoNome} encerrada sem mudar o estoque.` },
      }
    }),
    ...avaria.pendentes.map(
      (s): Item => ({
        id: s.id,
        rota: 'avaria',
        negar: 'recusar',
        criadoEm: s.criadoEm,
        produto: s.produtoNome,
        sku: s.sku,
        origem: `Saída da avaria (${s.endereco}) pedida por ${s.pedidoPor}, ${dataHora(s.criadoEm)}`,
        resumo: `${rotulo(s.tipo)}: ${formatarQtd(s.quantidade)} ${s.unidade}`,
        detalhe: `Motivo: ${s.motivo}`,
        botaoSim: 'Aprovar saída',
        botaoNao: 'Recusar',
        feito: {
          sim: ({ saida }) =>
            saida?.guardas?.length
              ? `Saída aprovada. Guarda criada (tarefa nº ${saida.guardas.join(', nº ')}) para levar ${s.produtoNome} de volta à prateleira.`
              : `Saída aprovada: ${formatarQtd(s.quantidade)} ${s.unidade} de ${s.produtoNome} saíram da avaria e do estoque.`,
          nao: `Saída de ${s.produtoNome} recusada. A mercadoria continua na avaria.`,
        },
      })
    ),
  ].sort((a, b) => a.criadoEm.localeCompare(b.criadoEm))

  const decididos = [
    ...ajustes.decididos.map((a) => ({
      id: a.id,
      em: a.decididoEm,
      texto: `${a.produtoNome}, ${diferenca(a).toLowerCase()}: ${a.status === 'aprovado' ? 'estoque ajustado' : 'estoque não ajustado'} por ${a.decididoPor}${a.motivo ? ` (${a.motivo})` : ''}`,
    })),
    ...avaria.decididas.map((s) => ({
      id: s.id,
      em: s.decididoEm,
      texto: `${s.produtoNome}, ${rotulo(s.tipo).toLowerCase()} ${formatarQtd(s.quantidade)} ${s.unidade}: saída ${s.status === 'aprovada' ? 'aprovada' : 'recusada'} por ${s.decididoPor}${s.motivoDecisao ? ` (${s.motivoDecisao})` : ''}`,
    })),
  ].sort((a, b) => String(b.em).localeCompare(String(a.em)))

  async function decidir(item: Item, sim: boolean) {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ saida?: SaidaAvaria }>(`/estoque-enderecos/${item.rota}/${item.id}/${sim ? 'aprovar' : item.negar}`, { motivo: sim ? '' : motivo.trim() })
      setAviso({ tipo: 'ok', texto: sim ? item.feito.sim(data) : item.feito.nao })
      setNegando(null)
      setMotivo('')
      aoMudar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível gravar a decisão.') })
    } finally {
      setOcupado(false)
    }
  }

  return (
    <section aria-labelledby="titulo-decisoes" className="space-y-3">
      <h2 id="titulo-decisoes" className="text-lg font-semibold">
        Esperando o supervisor ({itens.length})
      </h2>
      <AvisoDaTela aviso={aviso} />
      {!itens.length ? <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm">Nada esperando decisão.</p> : null}
      {itens.length && !podeDecidir ? <p className="text-sm">Você pode ver, mas só o supervisor ou o Administrador decide.</p> : null}
      {itens.length ? (
        <ul className="divide-y divide-border rounded-lg border border-border bg-card">
          {itens.map((i) => (
            <li key={i.id} className="space-y-3 px-4 py-3 sm:px-5">
              <div className="grid items-center gap-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto]">
                <div className="min-w-0">
                  <h3 className="font-semibold">
                    {i.produto} {i.sku ? <span className="font-normal text-muted-foreground">{i.sku}</span> : null}
                  </h3>
                  <p className="text-sm text-muted-foreground">{i.origem}</p>
                </div>
                <div className="min-w-0 text-sm">
                  <p className="font-semibold">{i.resumo}</p>
                  <p className="text-muted-foreground">{i.detalhe}</p>
                </div>
                {podeDecidir && negando !== i.id ? (
                  <div className="flex flex-wrap gap-2">
                    <Button type="button" className="h-11" disabled={ocupado} aria-label={`${i.botaoSim} de ${i.produto}`} onClick={() => void decidir(i, true)}>
                      {i.botaoSim}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-11"
                      disabled={ocupado}
                      aria-label={`${i.botaoNao}: ${i.produto}`}
                      onClick={() => {
                        setNegando(i.id)
                        setMotivo('')
                        setAviso(null)
                      }}
                    >
                      {i.botaoNao}
                    </Button>
                  </div>
                ) : null}
              </div>
              {negando === i.id ? (
                <form
                  className="flex flex-wrap items-end gap-2"
                  onSubmit={(e: FormEvent) => {
                    e.preventDefault()
                    void decidir(i, false)
                  }}
                >
                  <div className="min-w-0 flex-1 basis-64 space-y-1.5">
                    <label htmlFor="motivo-decisao" className="text-sm font-medium">
                      {i.negar === 'dispensar' ? 'Por que não ajustar?' : 'Por que recusar?'}
                    </label>
                    <input id="motivo-decisao" name="motivo-decisao" autoFocus maxLength={300} className={`${classesCampo} h-11`} placeholder={i.negar === 'dispensar' ? 'Ex.: estava em outro endereço' : 'Ex.: o fornecedor vai trocar'} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
                  </div>
                  <Button type="submit" name="confirmar-decisao" className="h-11" disabled={ocupado || !motivo.trim()}>
                    {i.negar === 'dispensar' ? 'Encerrar sem ajustar' : 'Recusar a saída'}
                  </Button>
                  <Button type="button" variant="outline" className="h-11" onClick={() => setNegando(null)}>
                    Voltar
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {decididos.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer py-2 font-medium">Últimas decisões ({decididos.length})</summary>
          <ul className="mt-1 space-y-1 text-muted-foreground">
            {decididos.map((d) => (
              <li key={d.id}>
                {dataHora(d.em)}: {d.texto}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
