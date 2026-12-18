'use client'

/**
 * Configurações › Vendas › Metas de Vendas — meta geral da empresa e meta de cada
 * vendedor, por mês, com o realizado até agora, o percentual atingido e a projeção
 * no ritmo atual. O vendedor vê a própria meta na tela de Orçamentos.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, SeletorCompetencia, competenciaAtual, mensagemDeErroApi, nomeCompetencia } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { avisosMeta, type MetaMes, type Progresso } from '@/lib/vendas/metas'

type Vendedor = { id: string; nome: string; cargo: string; ehVendedor: boolean }
type Resposta = {
  meta: MetaMes
  anterior: MetaMes | null
  realizado: { geral: number; porVendedor: Record<string, number> }
  progressoGeral: Progresso
  progressoPorVendedor: Record<string, Progresso>
  vendedores: Vendedor[]
}

const moeda = (v: number | null | undefined) => (v == null ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }))
const paraTexto = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','))
const paraNumero = (t: string) => {
  const limpo = t.trim().replace(/\./g, '').replace(',', '.')
  return limpo === '' ? null : Number(limpo)
}

function Barra({ p }: { p: Progresso }) {
  if (p.percentual == null) return <span className="text-xs text-muted-foreground">Sem meta</span>
  const largura = Math.min(100, p.percentual)
  const cor = p.percentual >= 100 ? 'bg-emerald-600' : p.percentual >= 70 ? 'bg-amber-500' : 'bg-destructive'
  return (
    <div className="space-y-1">
      <div className="h-2 w-28 overflow-hidden rounded bg-muted" aria-hidden="true">
        <div className={`h-full ${cor}`} style={{ width: `${largura}%` }} />
      </div>
      <span className="text-xs tabular-nums">{p.percentual.toLocaleString('pt-BR')}% atingido</span>
    </div>
  )
}

export function PainelMetasVendas() {
  const [competencia, setCompetencia] = useState(competenciaAtual())
  const [dados, setDados] = useState<Resposta | null>(null)
  const [geral, setGeral] = useState('')
  const [porVendedor, setPorVendedor] = useState<Record<string, string>>({})
  const [observacoes, setObservacoes] = useState('')
  const [mostrarTodos, setMostrarTodos] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)

  const aplicarMeta = useCallback((m: MetaMes) => {
    setGeral(paraTexto(m.geral))
    setPorVendedor(Object.fromEntries(Object.entries(m.porVendedor).map(([k, v]) => [k, paraTexto(v)])))
    setObservacoes(m.observacoes ?? '')
  }, [])

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/configuracoes/metas-vendas', { params: { competencia } })
      setDados(data)
      aplicarMeta(data.meta)
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar as metas.') })
    }
  }, [competencia, aplicarMeta])

  useEffect(() => {
    setMensagem(null)
    void carregar()
  }, [carregar])

  const metaDigitada: MetaMes = useMemo(
    () => ({
      competencia,
      geral: paraNumero(geral),
      porVendedor: Object.fromEntries(
        Object.entries(porVendedor)
          .map(([k, v]) => [k, paraNumero(v)] as const)
          .filter((x): x is readonly [string, number] => x[1] != null)
      ),
      observacoes,
    }),
    [competencia, geral, porVendedor, observacoes]
  )
  const avisos = avisosMeta(metaDigitada)
  const invalido = [geral, ...Object.values(porVendedor)].some((t) => t.trim() !== '' && !(Number(paraNumero(t)) >= 0))

  // Sem o checkbox, só quem tem cargo de vendedor (ou já tem meta digitada, para a soma não esconder nada).
  const todos = dados?.vendedores ?? []
  const lista = todos.filter((v) => mostrarTodos || v.ehVendedor || !!porVendedor[v.id]?.trim())
  const ocultosComVenda = todos.filter((v) => !lista.includes(v) && (dados?.realizado.porVendedor[v.id] ?? 0) > 0)
  const somaVendedores = Object.values(metaDigitada.porVendedor).reduce((s, v) => s + v, 0)

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (invalido) return setMensagem({ tipo: 'erro', texto: 'Use só números nas metas (ex.: 50000 ou 50.000,00).' })
    setSalvando(true)
    setMensagem(null)
    try {
      await clienteHttp.put('/configuracoes/metas-vendas', metaDigitada)
      setMensagem({ tipo: 'sucesso', texto: `Metas de ${nomeCompetencia(competencia)} salvas.` })
      await carregar()
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível salvar as metas.') })
    } finally {
      setSalvando(false)
    }
  }

  function distribuir() {
    const total = paraNumero(geral)
    const alvos = (dados?.vendedores ?? []).filter((v) => v.ehVendedor)
    if (!total || !alvos.length) return setMensagem({ tipo: 'erro', texto: 'Informe a meta geral e tenha pelo menos um vendedor para distribuir.' })
    const parte = Math.floor((total / alvos.length) * 100) / 100
    const resto = Math.round((total - parte * alvos.length) * 100) / 100
    setPorVendedor((atual) => ({
      ...atual,
      ...Object.fromEntries(alvos.map((v, i) => [v.id, paraTexto(Math.round((parte + (i === 0 ? resto : 0)) * 100) / 100)])),
    }))
    setMensagem({ tipo: 'sucesso', texto: `Meta geral dividida igualmente entre ${alvos.length} vendedor(es). Ajuste se quiser e salve.` })
  }

  return (
    <CardPadrao titulo="Metas de Vendas" descricao="Meta do mês para a empresa e para cada vendedor. O realizado considera os produtos vendidos (sem frete), menos devoluções.">
      <form className="space-y-5" onSubmit={(e) => void salvar(e)} noValidate>
        <div className="flex flex-wrap items-end gap-3">
          <SeletorCompetencia valor={competencia} aoMudar={setCompetencia} rotulo="Mês da meta" />
          {dados?.anterior && (
            <Button type="button" variant="outline" name="copiar-mes-anterior" onClick={() => aplicarMeta({ ...dados.anterior!, competencia })}>
              Copiar metas de {nomeCompetencia(dados.anterior.competencia)}
            </Button>
          )}
        </div>

        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

        <section aria-labelledby="titulo-meta-geral" className="space-y-3 rounded-md border border-border p-4">
          <h3 id="titulo-meta-geral" className="text-sm font-semibold">
            Meta geral da empresa — {nomeCompetencia(competencia)}
          </h3>
          <div className="flex flex-wrap items-end gap-4">
            <div className="space-y-1">
              <label htmlFor="meta-geral" className="text-sm font-medium">
                Meta geral (R$)
              </label>
              <input id="meta-geral" name="meta-geral" inputMode="decimal" className={classesCampo} value={geral} onChange={(e) => setGeral(e.target.value)} placeholder="Ex.: 150.000,00" />
            </div>
            <Button type="button" variant="outline" name="distribuir-meta" onClick={distribuir}>
              Dividir igualmente entre os vendedores
            </Button>
          </div>
          {dados && (
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Realizado</dt>
                <dd className="font-semibold tabular-nums">{moeda(dados.realizado.geral)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Atingido</dt>
                <dd>
                  <Barra p={dados.progressoGeral} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Projeção no ritmo atual</dt>
                <dd className="tabular-nums">{moeda(dados.progressoGeral.projecao)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Precisa vender por dia</dt>
                <dd className="tabular-nums">{moeda(dados.progressoGeral.faltaPorDia)}</dd>
              </div>
            </dl>
          )}
          <p className="text-xs text-muted-foreground">Os números de realizado e projeção são da meta salva. Salve para atualizar o percentual.</p>
        </section>

        <section aria-labelledby="titulo-meta-vendedores" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="titulo-meta-vendedores" className="text-sm font-semibold">
              Meta por vendedor
            </h3>
            <div className="flex items-center gap-2">
              <input id="mostrar-todos" name="mostrar-todos" type="checkbox" className="size-4" checked={mostrarTodos} onChange={(e) => setMostrarTodos(e.target.checked)} />
              <label htmlFor="mostrar-todos" className="text-sm">
                Mostrar também quem não tem cargo de vendedor
              </label>
            </div>
          </div>
          {ocultosComVenda.length > 0 && (
            <p id="metas-ocultos-com-venda" className="text-xs text-muted-foreground">
              {ocultosComVenda.length === 1
                ? `1 pessoa sem cargo de vendedor vendeu neste mês (${ocultosComVenda[0].nome}) e não aparece na lista. Marque a opção acima para ver.`
                : `${ocultosComVenda.length} pessoas sem cargo de vendedor venderam neste mês e não aparecem na lista. Marque a opção acima para ver.`}
            </p>
          )}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Metas por vendedor</caption>
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-2 py-2 font-medium">Vendedor</th>
                  <th className="px-2 py-2 font-medium">Meta do mês (R$)</th>
                  <th className="px-2 py-2 text-right font-medium">Realizado</th>
                  <th className="px-2 py-2 font-medium">Atingido</th>
                  <th className="px-2 py-2 text-right font-medium">Projeção</th>
                </tr>
              </thead>
              <tbody>
                {lista.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-2 py-4 text-muted-foreground">
                      Nenhum funcionário com cargo de vendedor. Marque “Mostrar também…” para definir metas para outros cargos.
                    </td>
                  </tr>
                )}
                {lista.map((v) => (
                  <tr key={v.id} className="border-b border-border/60">
                    <td className="px-2 py-2">
                      <label htmlFor={`meta-vendedor-${v.id}`} className="font-medium">
                        {v.nome}
                      </label>
                      <span className="block text-xs text-muted-foreground">{v.cargo || 'Sem cargo'}</span>
                    </td>
                    <td className="px-2 py-2">
                      <input
                        id={`meta-vendedor-${v.id}`}
                        name={`meta-vendedor-${v.id}`}
                        inputMode="decimal"
                        className={classesCampo}
                        value={porVendedor[v.id] ?? ''}
                        onChange={(e) => setPorVendedor((atual) => ({ ...atual, [v.id]: e.target.value }))}
                        placeholder="Sem meta"
                      />
                    </td>
                    <td className="px-2 py-2 text-right tabular-nums">{moeda(dados?.realizado.porVendedor[v.id] ?? 0)}</td>
                    <td className="px-2 py-2">{dados?.progressoPorVendedor[v.id] && <Barra p={dados.progressoPorVendedor[v.id]} />}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{moeda(dados?.progressoPorVendedor[v.id]?.projecao)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td className="px-2 py-2">Soma dos vendedores</td>
                  <td className="px-2 py-2 tabular-nums">{moeda(somaVendedores)}</td>
                  <td colSpan={3} />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {avisos.map((a) => (
          <Aviso key={a} tipo="alerta">
            {a}
          </Aviso>
        ))}

        <div className="space-y-1">
          <label htmlFor="metas-observacoes" className="text-sm font-medium">
            Observações do mês
          </label>
          <textarea id="metas-observacoes" name="metas-observacoes" rows={2} className={classesCampo + ' h-auto'} value={observacoes} onChange={(e) => setObservacoes(e.target.value)} placeholder="Ex.: campanha de fim de ano; meta maior para a loja 2" />
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <BotaoPrimario type="submit" name="salvar-metas" disabled={salvando || invalido}>
            {salvando ? 'Salvando...' : `Salvar metas de ${nomeCompetencia(competencia)}`}
          </BotaoPrimario>
          {dados?.meta.atualizadoEm && (
            <span className="text-xs text-muted-foreground">
              Última alteração: {new Date(dados.meta.atualizadoEm).toLocaleString('pt-BR')} por {dados.meta.atualizadoPor}
            </span>
          )}
        </div>
      </form>
    </CardPadrao>
  )
}
