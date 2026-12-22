'use client'

import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import { ParametrosCte, type ConfigCte } from '@/components/focus-nfe/parametros-cte'
import { QuadroBuscaFocus, type SituacaoDaBusca } from '@/components/focus-nfe/quadro-busca-focus'

type SituacaoCte = 'vencimento' | 'conferir' | 'aguardando' | 'lendo' | 'vinculado' | 'resolvido' | 'ignorado'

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
  /** O custo ou a conta deste CT-e já foi lançado. */
  lancado: boolean
  /** Está em dúvida, mas pode ser lançado se a pessoa confirmar. */
  podeLancar: boolean
  /** Contas lançadas à mão que parecem ser deste frete. */
  parecidas: string[]
  /** Códigos das contas a pagar criadas. */
  contas: string[]
  contasExcluidas: string[]
  contasAMao: string[]
  custos: { nota: string; valor: number; noCusto: number; foraDoCusto: number; motivoFora: string }[]
}

type ListaSemCte = { total: number; notas: { id: string; numero: string; fornecedorNome: string; entradaEm: string | null; ate: string | null; motivo: string }[] }

type DadosDosCtes = SituacaoDaBusca & ConfigCte & {
  totais: Record<SituacaoCte, number>
  ctes: Cte[]
  /** Notas FOB sem CT-e: dentro do limite de dias e depois dele. */
  esperandoCte: ListaSemCte
  semCte: ListaSemCte
}

const GRUPOS: { situacao: SituacaoCte; titulo: string }[] = [
  { situacao: 'vencimento', titulo: 'Falta o vencimento para criar a conta a pagar' },
  { situacao: 'conferir', titulo: 'Para conferir' },
  { situacao: 'aguardando', titulo: 'Esperando a NF-e chegar' },
  { situacao: 'lendo', titulo: 'Esperando o arquivo do CT-e' },
  { situacao: 'vinculado', titulo: 'Vinculados à NF-e' },
  { situacao: 'resolvido', titulo: 'Resolvidos: não lançar ou já conferidos' },
  { situacao: 'ignorado', titulo: 'Fora: não são frete de compra pago pela empresa' },
]

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : 'sem data')

type Enviar = (caminho: string, corpo: object, falha: string) => Promise<boolean>

/** Botões para resolver um CT-e: lançar mesmo em dúvida, não lançar (ou desfazer), deixar como está. */
function Decisao({ cte, ocupado, agir }: { cte: Cte; ocupado: boolean; agir: (acao: string, corpo: object) => void }) {
  const [motivo, setMotivo] = useState('')
  const semMotivo = motivo.trim().length < 5
  if (cte.situacao === 'resolvido') {
    return (
      <Button type="button" variant="outline" name={`reabrir-cte-${cte.numero}`} className="mt-1 min-h-10" disabled={ocupado} onClick={() => agir('reabrir', {})}>
        Voltar para a lista
      </Button>
    )
  }
  const recusar = (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-0 flex-1 basis-56 space-y-1">
        <Label htmlFor={`motivo-cte-${cte.id}`}>Motivo (CT-e {cte.numero})</Label>
        <input
          id={`motivo-cte-${cte.id}`}
          name={`motivo-cte-${cte.numero}`}
          type="text"
          maxLength={300}
          placeholder={cte.lancado ? 'Ex.: CT-e cancelado pela transportadora' : 'Ex.: frete já lançado à mão'}
          value={motivo}
          onChange={(e) => setMotivo(e.target.value)}
          className={classesCampo}
        />
      </div>
      <Button type="button" variant="outline" name={`nao-lancar-cte-${cte.numero}`} className="min-h-10" disabled={ocupado || semMotivo} onClick={() => agir('nao-lancar', { motivo })}>
        {cte.lancado ? 'Não lançar: desfazer conta e custo' : 'Não lançar'}
      </Button>
      {cte.situacao === 'conferir' && cte.lancado && (
        <Button type="button" variant="outline" name={`conferido-cte-${cte.numero}`} className="min-h-10" disabled={ocupado || semMotivo} onClick={() => agir('conferido', { motivo })}>
          Já conferi, manter como está
        </Button>
      )}
    </div>
  )
  if (cte.situacao !== 'conferir') {
    return (
      <details className="mt-1">
        <summary className="inline-flex min-h-8 cursor-pointer items-center underline">{cte.lancado ? 'Desfazer este lançamento' : 'Não lançar este frete'}</summary>
        {recusar}
      </details>
    )
  }
  return (
    <div className="mt-2 space-y-2">
      {cte.podeLancar && (
        <div className="flex flex-wrap gap-2">
          {cte.parecidas.length > 0 && (
            <Button type="button" variant="outline" name={`so-custo-cte-${cte.numero}`} className="h-auto min-h-10 whitespace-normal" disabled={ocupado} onClick={() => agir('lancar', { soCusto: true })}>
              É a mesma conta ({cte.parecidas.join(', ')}): lançar só no custo
            </Button>
          )}
          <Button type="button" variant="outline" name={`lancar-cte-${cte.numero}`} className="h-auto min-h-10 whitespace-normal" disabled={ocupado} onClick={() => agir('lancar', {})}>
            {cte.parecidas.length > 0 ? 'É outro frete: lançar custo e conta a pagar' : 'Está certo: lançar custo e conta a pagar'}
          </Button>
        </div>
      )}
      {recusar}
    </div>
  )
}

/** Notas com frete por conta da empresa que ainda não têm CT-e. */
function NotasSemCte({ titulo, lista, children }: { titulo: string; lista: ListaSemCte; children: ReactNode }) {
  return (
    <details open className="rounded-md border border-border px-3 py-2 text-sm">
      <summary className="cursor-pointer py-1 font-medium">
        {titulo}: {lista.total}
      </summary>
      <p className="text-muted-foreground">{children}</p>
      <ul className="divide-y divide-border">
        {lista.notas.map((n) => (
          <li key={n.id}>
            <a href={`/entrada-notas/${n.id}`} className="inline-flex min-h-8 items-center underline">
              NF {n.numero} · {n.fornecedorNome}
            </a>{' '}
            ({n.ate ? `limite: ${dia(n.ate)}; ` : ''}{n.entradaEm ? `entrou em ${dia(n.entradaEm)}, com o frete fora do custo` : 'ainda não deu entrada'}
            {n.motivo ? `; motivo: ${n.motivo}` : ''})
          </li>
        ))}
      </ul>
      {lista.notas.length < lista.total && <p className="py-1 text-muted-foreground">Mostrando as {lista.notas.length} mais recentes.</p>}
    </details>
  )
}

/** Busca de CT-e (frete) na Focus: liga, escolhe a data e mostra a que nota cada frete pertence. */
export function BuscaDeCtes() {
  const [vencimentos, setVencimentos] = useState<Record<string, string>>({})
  const [lancando, setLancando] = useState('')

  async function agir(cte: Cte, enviar: Enviar, acao: string, corpo: object) {
    setLancando(cte.id)
    await enviar(`/focus-nfe/recebidas/ctes/${cte.id}/${acao}`, corpo, 'Não foi possível concluir.')
    setLancando('')
    // O resultado aparece no alto do quadro, longe do CT-e.
    document.getElementById('busca-ctes-situacao')?.scrollIntoView({ block: 'center' })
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
          pagar</strong>, inclusive o de notas que já entraram, a partir da data inicial escolhida. Se já existir uma conta parecida da mesma transportadora, lançada
          à mão, o CT-e para em “Para conferir” até alguém decidir. No painel da Focus, o recebimento de CT-e precisa estar ligado para o CNPJ; confira
          antes o preço, porque a Focus pode cobrar também pelos CT-e que ficam fora. A data inicial definida lá não pode ser mudada
          depois.
        </>
      }
      configuracao={(dados, aoSalvar) => <ParametrosCte dados={dados} aoSalvar={aoSalvar} />}
    >
      {(dados, enviar) => (
        <>
        {dados.esperandoCte.total > 0 && (
          <NotasSemCte titulo="Notas FOB esperando o CT-e" lista={dados.esperandoCte}>
            O sistema busca a cada {dados.intervaloMinutos} minutos. Quando o CT-e chega, ele é vinculado sozinho. Cancelamento ou troca de um CT-e já encontrado só aparece na próxima busca.
          </NotasSemCte>
        )}
        {dados.ctes.length === 0 && dados.ultimaEm && <p className="text-sm text-muted-foreground">Nenhum CT-e encontrado a partir desta data.</p>}
        {GRUPOS.filter((g) => dados.totais[g.situacao] > 0).map((g) => {
            const doGrupo = dados.ctes.filter((c) => c.situacao === g.situacao)
            return (
              <details key={g.situacao} open={g.situacao !== 'ignorado' && g.situacao !== 'resolvido'} className="rounded-md border border-border px-3 py-2 text-sm">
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
                      {c.contasExcluidas.length > 0 && <p>Conta a pagar excluída por alguém: {c.contasExcluidas.join(', ')}. O frete continua no custo.</p>}
                      {c.contasAMao.length > 0 && <p>Conta a pagar lançada à mão: {c.contasAMao.join(', ')}</p>}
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
                          <Button type="button" variant="outline" name={`criar-conta-cte-${c.numero}`} className="min-h-10" disabled={!vencimentos[c.id] || !!lancando} onClick={() => void agir(c, enviar, 'vencimento', { vencimento: vencimentos[c.id] })}>
                            {lancando === c.id ? 'Criando…' : 'Criar conta a pagar'}
                          </Button>
                        </div>
                      )}
                      {c.situacao !== 'ignorado' && <Decisao cte={c} ocupado={!!lancando} agir={(acao, corpo) => void agir(c, enviar, acao, corpo)} />}
                    </li>
                  ))}
                </ul>
                {doGrupo.length < dados.totais[g.situacao] && <p className="py-1 text-muted-foreground">Mostrando {doGrupo.length} de {dados.totais[g.situacao]}.</p>}
              </details>
            )
          })}
        {dados.semCte.total > 0 && (
          <NotasSemCte titulo="Notas FOB sem CT-e, fora do limite de dias" lista={dados.semCte}>
            Confira com a transportadora ou o fornecedor. O sistema parou de buscar por elas. Para tentar de novo, use “Buscar CT-e agora” ou aumente o limite de dias acima.
          </NotasSemCte>
        )}
        </>
      )}
    </QuadroBuscaFocus>
  )
}
