'use client'

/**
 * Pessoas › Feriados — calendário do ano com os feriados nacionais (fixos e móveis), os
 * pontos facultativos e os feriados estaduais/municipais da empresa. Em cada um, a empresa
 * marca se vai trabalhar ou folgar: o ponto não cobra o feriado de folga (trabalhar nele é
 * extra a 100%) e o VA/VT do contracheque conta só os dias úteis de verdade.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Trash2 } from 'lucide-react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, SelectNativo, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'
import {
  ROTULO_TIPO_FERIADO,
  feriadosDoAno,
  validarFeriadoLocal,
  type CalendarioAno,
  type DecisaoFeriado,
  type Feriado,
} from '@/lib/rh/feriados'

const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro']
const DIAS_CURTOS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const NOME_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado']

const diaDaSemana = (iso: string) => {
  const [a, m, d] = iso.split('-').map(Number)
  return new Date(Date.UTC(a, m - 1, d)).getUTCDay()
}
const dataBr = (iso: string) => iso.split('-').reverse().join('/')

/** Calendário de um mês, com os feriados destacados e os dias úteis (seg a sex, sem feriados de folga). */
function Mes({ ano, mes, feriados }: { ano: number; mes: number; feriados: Map<string, Feriado> }) {
  const total = new Date(Date.UTC(ano, mes + 1, 0)).getUTCDate()
  const primeiro = new Date(Date.UTC(ano, mes, 1)).getUTCDay()
  const dias = Array.from({ length: total }, (_, i) => `${ano}-${String(mes + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)
  const uteis = dias.filter((d) => {
    const s = diaDaSemana(d)
    return s >= 1 && s <= 5 && feriados.get(d)?.decisao !== 'folga'
  }).length
  return (
    <section aria-labelledby={`mes-${mes}`} className="rounded-md border border-border p-2">
      <div className="mb-1 flex items-baseline justify-between">
        <h3 id={`mes-${mes}`} className="text-sm font-semibold">
          {MESES[mes]}
        </h3>
        <span className="text-xs text-muted-foreground" title="Segunda a sexta, sem os feriados de folga">
          {uteis} dias úteis
        </span>
      </div>
      <div className="grid grid-cols-7 gap-0.5 text-center text-xs" aria-hidden="true">
        {DIAS_CURTOS.map((d, i) => (
          <span key={i} className="py-0.5 font-medium text-muted-foreground">
            {d}
          </span>
        ))}
        {Array.from({ length: primeiro }, (_, i) => (
          <span key={`v${i}`} />
        ))}
        {dias.map((d) => {
          const f = feriados.get(d)
          const fimDeSemana = [0, 6].includes(diaDaSemana(d))
          return (
            <span
              key={d}
              title={f ? `${f.nome} — ${f.decisao === 'folga' ? 'folga' : 'trabalha'}` : undefined}
              className={cn(
                'rounded py-0.5 tabular-nums',
                fimDeSemana && !f && 'text-muted-foreground',
                f?.decisao === 'folga' && 'bg-destructive/15 font-semibold text-destructive',
                f?.decisao === 'trabalha' && 'font-semibold text-amber-700 ring-1 ring-amber-500/60 dark:text-amber-400'
              )}
            >
              {Number(d.slice(8))}
            </span>
          )
        })}
      </div>
      {/* Para leitor de tela: os feriados do mês por extenso. */}
      <ul className="sr-only">
        {dias
          .filter((d) => feriados.has(d))
          .map((d) => (
            <li key={d}>
              {dataBr(d)}: {feriados.get(d)!.nome}, {feriados.get(d)!.decisao === 'folga' ? 'folga' : 'trabalha'}
            </li>
          ))}
      </ul>
    </section>
  )
}

function ConteudoFeriados() {
  const [ano, setAno] = useState(() => new Date().getFullYear())
  const [cal, setCal] = useState<CalendarioAno>({ decisoes: {}, locais: [] })
  const [salvo, setSalvo] = useState<string>('')
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [novo, setNovo] = useState({ data: '', nome: '', tipo: 'estadual' as 'estadual' | 'municipal' })
  const [erroNovo, setErroNovo] = useState('')

  const carregar = useCallback(async (a: number) => {
    setCarregando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.get<{ calendario: CalendarioAno }>(`/feriados/${a}`)
      setCal(data.calendario)
      setSalvo(JSON.stringify(data.calendario))
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar os feriados.') })
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar(ano)
  }, [ano, carregar])

  const feriados = useMemo(() => feriadosDoAno(ano, cal), [ano, cal])
  const porData = useMemo(() => new Map(feriados.map((f) => [f.data, f])), [feriados])
  const alterado = JSON.stringify(cal) !== salvo
  const folgasEmDiaUtil = feriados.filter((f) => f.decisao === 'folga' && ![0, 6].includes(diaDaSemana(f.data))).length

  function decidir(data: string, decisao: DecisaoFeriado) {
    setCal((c) => ({ ...c, decisoes: { ...c.decisoes, [data]: decisao } }))
  }

  function adicionarLocal(e: FormEvent) {
    e.preventDefault()
    const erro = validarFeriadoLocal(novo, ano)
    if (erro) return setErroNovo(erro)
    if (porData.has(novo.data)) return setErroNovo(`Já existe um feriado em ${dataBr(novo.data)}.`)
    setCal((c) => ({ ...c, locais: [...c.locais, { ...novo, nome: novo.nome.trim() }] }))
    setNovo({ data: '', nome: '', tipo: novo.tipo })
    setErroNovo('')
  }

  function removerLocal(data: string) {
    setCal((c) => {
      const { [data]: _removida, ...decisoes } = c.decisoes
      return { decisoes, locais: c.locais.filter((f) => f.data !== data) }
    })
  }

  async function salvar() {
    setSalvando(true)
    setMensagem(null)
    try {
      // Grava a decisão de todos os feriados (inclusive os que ficaram no padrão).
      const decisoes = Object.fromEntries(feriados.map((f) => [f.data, f.decisao]))
      const { data } = await clienteHttp.put<{ calendario: CalendarioAno }>(`/feriados/${ano}`, { decisoes, locais: cal.locais })
      setCal(data.calendario)
      setSalvo(JSON.stringify(data.calendario))
      setMensagem({ tipo: 'sucesso', texto: `Calendário de ${ano} salvo. O ponto e o VA/VT dos contracheques já usam estas datas.` })
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível salvar o calendário.') })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <div className="space-y-4">
      <CardPadrao
        titulo={`Feriados de ${ano}`}
        descricao="Marque em cada feriado se a empresa trabalha ou folga. Feriado de folga não é cobrado no ponto (trabalhar nele é extra a 100%) e não entra nos dias de VA e VT."
        acoes={
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="icon" name="ano-anterior" aria-label={`Ano anterior (${ano - 1})`} title={`${ano - 1}`} onClick={() => setAno((a) => a - 1)} disabled={alterado || salvando}>
              <ChevronLeft className="size-4" aria-hidden="true" />
            </Button>
            <span className="min-w-12 text-center font-semibold tabular-nums">{ano}</span>
            <Button type="button" variant="outline" size="icon" name="ano-seguinte" aria-label={`Próximo ano (${ano + 1})`} title={`${ano + 1}`} onClick={() => setAno((a) => a + 1)} disabled={alterado || salvando}>
              <ChevronRight className="size-4" aria-hidden="true" />
            </Button>
            <BotaoPrimario type="button" name="salvar-feriados" onClick={() => void salvar()} disabled={salvando || carregando}>
              {salvando ? 'Salvando...' : 'Salvar calendário'}
            </BotaoPrimario>
          </div>
        }
      >
        <div className="space-y-4">
          {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
          {alterado && <Aviso tipo="alerta">Há mudanças não salvas. Clique em “Salvar calendário” (para trocar de ano, salve antes).</Aviso>}
          <p className="text-sm">
            <strong>{feriados.length}</strong> feriados e pontos facultativos em {ano} · <strong>{folgasEmDiaUtil}</strong> folgas em dia de semana.
            <span className="ml-2 inline-flex items-center gap-1 text-xs text-muted-foreground">
              <span className="inline-block size-3 rounded bg-destructive/15 ring-1 ring-destructive/40" aria-hidden="true" /> folga
              <span className="ml-2 inline-block size-3 rounded ring-1 ring-amber-500/60" aria-hidden="true" /> trabalha
            </span>
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {MESES.map((_, m) => (
              <Mes key={m} ano={ano} mes={m} feriados={porData} />
            ))}
          </div>
        </div>
      </CardPadrao>

      <CardPadrao titulo="Lista de feriados" descricao="Nacionais (já vêm no sistema), pontos facultativos e os estaduais/municipais que você cadastrar.">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Data</Th>
                <Th>Feriado</Th>
                <Th>Tipo</Th>
                <Th>Trabalhamos?</Th>
                <Th>
                  <span className="sr-only">Remover</span>
                </Th>
              </tr>
            </thead>
            <tbody>
              {feriados.map((f) => (
                <tr key={f.data} className="border-b border-border last:border-0">
                  <td className="whitespace-nowrap px-2 py-2 tabular-nums">
                    {dataBr(f.data)} <span className="text-xs text-muted-foreground">({NOME_DIA[diaDaSemana(f.data)]})</span>
                  </td>
                  <td className="px-2 py-2 font-medium">{f.nome}</td>
                  <td className="px-2 py-2 text-muted-foreground">{ROTULO_TIPO_FERIADO[f.tipo]}</td>
                  <td className="px-2 py-1.5">
                    <label htmlFor={`decisao-${f.data}`} className="sr-only">
                      Trabalhamos em {f.nome} ({dataBr(f.data)})?
                    </label>
                    <select
                      id={`decisao-${f.data}`}
                      name={`decisao-${f.data}`}
                      value={f.decisao}
                      onChange={(e) => decidir(f.data, e.target.value as DecisaoFeriado)}
                      className={cn(classesCampo, 'w-44', f.decisao === 'folga' ? 'text-destructive' : 'text-amber-700 dark:text-amber-400')}
                    >
                      <option value="folga">Folga (não trabalha)</option>
                      <option value="trabalha">Trabalha</option>
                    </select>
                  </td>
                  <td className="px-1 py-1.5 text-center">
                    {f.local && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        name={`remover-feriado-${f.data}`}
                        aria-label={`Remover o feriado ${f.nome}`}
                        title={`Remover o feriado ${f.nome}`}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => removerLocal(f.data)}
                      >
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <form onSubmit={adicionarLocal} className="mt-4 space-y-2 rounded-md border border-border p-3" noValidate>
          <h3 className="text-sm font-semibold">Adicionar feriado estadual ou municipal</h3>
          <div className="grid gap-3 sm:grid-cols-[11rem_1fr_11rem_auto] sm:items-end">
            <InputPadrao rotulo="Data" name="novo-feriado-data" type="date" value={novo.data} min={`${ano}-01-01`} max={`${ano}-12-31`} onChange={(e) => setNovo((n) => ({ ...n, data: e.target.value }))} />
            <InputPadrao rotulo="Nome do feriado" name="novo-feriado-nome" placeholder="Ex.: Dia do Evangélico (DF)" value={novo.nome} onChange={(e) => setNovo((n) => ({ ...n, nome: e.target.value }))} />
            <SelectNativo
              rotulo="Tipo"
              name="novo-feriado-tipo"
              valor={novo.tipo}
              aoMudar={(v) => setNovo((n) => ({ ...n, tipo: v === 'municipal' ? 'municipal' : 'estadual' }))}
              opcoes={[
                { valor: 'estadual', rotulo: 'Estadual / distrital' },
                { valor: 'municipal', rotulo: 'Municipal' },
              ]}
            />
            <Button type="submit" variant="outline" name="adicionar-feriado">
              + Adicionar feriado
            </Button>
          </div>
          {erroNovo && <p className="text-sm text-destructive">{erroNovo}</p>}
          <p className="text-xs text-muted-foreground">Depois de adicionar, clique em “Salvar calendário”.</p>
        </form>
      </CardPadrao>
    </div>
  )
}

export default function PaginaFeriados() {
  return (
    <ProtegerRota chaveDaPagina="feriados">
      <ConteudoFeriados />
    </ProtegerRota>
  )
}
