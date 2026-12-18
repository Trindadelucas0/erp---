'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const hoje = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const moeda = (n: string | number | null) => n === null ? 'Indisponível' : Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const diaBr = (data: string) => data.slice(0, 10).split('-').reverse().join('/')
type Montante = { bruto: string; devolvido: string; liquido: string; pedidos: number }
type Grupo = { id: string; nome: string; valor: string; quantidade: string }
const grupos = [
  ['porDia', 'Por dia'], ['porVendedor', 'Por vendedor'], ['porProduto', 'Por produto'],
  ['porCliente', 'Por cliente'], ['porPagamento', 'Por condição de pagamento'],
] as const
type Agrupamento = typeof grupos[number][0]
type Vendas = Record<Agrupamento, Grupo[]> & {
  bruto: string; descontos: string; devolvido: string; liquido: string; unidades: string; quantidadePedidos: number
  margem: string | null; ticketMedio: string
  pedidos: { id: string; numero: string; data: string; clienteNome: string; total: string; vendedor: string }[]
}
type Pendencias = { emAberto: string; vencidas: string; venceHoje: string; proximosDias: string }
type Dashboard = { hoje: string; vendas: Record<'dia'|'mes'|'ano', Montante>; pagar: Pendencias; receber: Pendencias; missoesAbertas: number; expedidas: number }
type Faixa = { ate: string | null; percentual: string }
type RegraComissao = { percentual: string } | { faixas: Faixa[] }
type Comissao = {
  vendedores: { id: string; nome: string; base: string; devolvido: string; liquido: string; percentual: string | null; faixas: Faixa[]; comissao: string | null }[]
  semVendedor: number; outrosDescontos: number
}

function useRelatorio<T>(url: string) {
  const [dados, setDados] = useState<T>()
  const [erro, setErro] = useState('')
  const [revisao, setRevisao] = useState(0)
  useEffect(() => {
    const controle = new AbortController()
    setDados(undefined)
    setErro('')
    clienteHttp.get<T>(url, { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setDados(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar o relatório.')) })
    return () => controle.abort()
  }, [url, revisao])
  return { dados, erro, setErro, atualizar: () => setRevisao((v) => v + 1) }
}

function Resumo({ campos }: { campos: readonly (readonly [string, string | number])[] }) {
  return <dl className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{campos.map(([rotulo, valor]) =>
    <div key={rotulo} className="min-w-0 rounded-md border border-border p-3">
      <dt className="text-sm">{rotulo}</dt><dd className="break-words text-lg font-semibold tabular-nums">{valor}</dd>
    </div>
  )}</dl>
}

export function DashboardVendas() {
  const { dados, erro, atualizar } = useRelatorio<Dashboard>('/relatorios/dashboard')
  const periodos = [['dia', 'Hoje'], ['mes', 'Neste mês'], ['ano', 'Neste ano']] as const
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho="Relatórios > Dashboard">Dashboard</TituloPagina>
    <Button variant="outline" onClick={atualizar}>Atualizar</Button>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {!dados && !erro && <p role="status">Carregando dashboard…</p>}
    {dados && <>
      <CardPadrao titulo="Vendas líquidas" descricao={'Posição em ' + diaBr(dados.hoje)}>
        <Resumo campos={periodos.map(([id, label]) => [label, moeda(dados.vendas[id].liquido)])} />
      </CardPadrao>
      {([['A receber', dados.receber], ['A pagar', dados.pagar]] as const).map(([titulo, d]) => <CardPadrao key={titulo} titulo={titulo}>
        <Resumo campos={[
          ['Em aberto', moeda(d.emAberto)], ['Vencidas', moeda(d.vencidas)], ['Vence hoje', moeda(d.venceHoje)], ['Próximos sete dias', moeda(d.proximosDias)],
        ]} />
      </CardPadrao>)}
      <CardPadrao titulo="Separação e expedição"><Resumo campos={[
        ['Missões em aberto', dados.missoesAbertas], ['Expedidas neste mês', dados.expedidas],
      ]} /></CardPadrao>
    </>}
  </main>
}

function exportarCSV(grupo: Grupo[], titulo: string) {
  const texto = (v: string) => '"' + (/^[=+\-@\t\r]/.test(v) ? "'" + v : v).replace(/"/g, '""') + '"'
  const csv = ['Nome;Valor;Quantidade', ...grupo.map((g) => [texto(g.nome), g.valor.replace('.', ','), g.quantidade.replace('.', ',')].join(';'))].join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'vendas-' + titulo + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function RelatorioVendas() {
  const [inicio, setInicio] = useState(() => hoje().slice(0, 7) + '-01')
  const [fim, setFim] = useState(hoje)
  const [filtro, setFiltro] = useState({ inicio, fim })
  const [grupo, setGrupo] = useState<Agrupamento | 'pedidos'>('porDia')
  const { dados, erro, atualizar } = useRelatorio<Vendas>('/relatorios/vendas?' + new URLSearchParams(filtro))
  const dadosGrupo = dados && grupo !== 'pedidos' ? dados[grupo] : undefined
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho="Relatórios > Relatório de vendas">Relatório de vendas</TituloPagina>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault()
      setFiltro({ inicio, fim })
      atualizar()
    }}>
      <InputPadrao rotulo="Data inicial" type="date" required value={inicio} onChange={(e) => setInicio(e.target.value)} />
      <InputPadrao rotulo="Data final" type="date" required value={fim} onChange={(e) => setFim(e.target.value)} />
      <Button type="submit">Consultar</Button>
    </form>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {!dados && !erro && <p role="status">Carregando vendas…</p>}
    {dados && <>
      <Resumo campos={[
        ['Pedidos', dados.quantidadePedidos], ['Valor dos pedidos', moeda(dados.bruto)], ['Descontos', moeda(dados.descontos)],
        ['Devoluções recebidas', moeda(dados.devolvido)], ['Vendas líquidas', moeda(dados.liquido)],
        ['Itens líquidos', dados.unidades], ['Ticket médio', moeda(dados.ticketMedio)], ['Margem estimada pelo custo atual', moeda(dados.margem)],
      ]} />
      <CardPadrao titulo="Detalhamento">
        <div className="flex flex-wrap items-end gap-2">
          <SelectPadrao rotulo="Agrupar relatório" opcoes={[...grupos.map(([value, label]) => ({ value, label })), { value: 'pedidos', label: 'Pedidos' }]}
            valor={grupo} aoMudar={(v) => setGrupo(v as typeof grupo)} />
          {dadosGrupo && <Button variant="outline" disabled={!dadosGrupo.length} onClick={() => exportarCSV(dadosGrupo, grupo)}>Exportar CSV</Button>}
        </div>
        {(dadosGrupo?.length ?? dados.pedidos.length) === 0 && <p className="mt-3">Nenhum movimento no período.</p>}
        <ul className="mt-3 space-y-2">{dadosGrupo ? dadosGrupo.map((g) => <li key={g.id} className="flex flex-wrap justify-between gap-2 border-b border-border py-2">
          <span className="min-w-0 break-words">{grupo === 'porDia' ? diaBr(g.nome) : g.nome}</span>
          <span>{g.quantidade} · {moeda(g.valor)}</span>
        </li>) : dados.pedidos.map((p) => <li key={p.id} className="flex flex-wrap justify-between gap-2 border-b border-border py-2">
          <span className="min-w-0 break-words">{p.numero} · {diaBr(p.data)} · {p.clienteNome} · {p.vendedor}</span>
          <span>{moeda(p.total)}</span>
        </li>)}</ul>
      </CardPadrao>
    </>}
  </main>
}

function EditarRegraComissao({ vendedor, ocupado, salvar }: {
  vendedor: Comissao['vendedores'][number]; ocupado: boolean; salvar: (regra: RegraComissao) => void
}) {
  const [tipo, setTipo] = useState(vendedor.faixas.length ? 'faixas' : 'percentual')
  const [percentual, setPercentual] = useState(vendedor.percentual ?? '')
  const [faixas, setFaixas] = useState<Faixa[]>(vendedor.faixas.length ? vendedor.faixas : [
    { ate: '', percentual: '' }, { ate: null, percentual: '' },
  ])
  const prefixo = 'regra-' + vendedor.id
  function alterarFaixa(indice: number, valores: Partial<Faixa>) {
    setFaixas((anteriores) => anteriores.map((f, i) => i === indice ? { ...f, ...valores } : f))
  }
  return <form className="mt-3 space-y-3" onSubmit={(e) => {
    e.preventDefault()
    salvar(tipo === 'faixas' ? { faixas } : { percentual })
  }}>
    <SelectPadrao id={prefixo} rotulo="Cálculo da comissão" valor={tipo} aoMudar={setTipo} disabled={ocupado}
      opcoes={[{ value: 'percentual', label: 'Percentual fixo' }, { value: 'faixas', label: 'Faixas progressivas' }]} />
    {tipo === 'percentual' ? <InputPadrao rotulo="Percentual (%)" id={prefixo + '-percentual'} required inputMode="decimal"
      disabled={ocupado} value={percentual} onChange={(e) => setPercentual(e.target.value)} pattern="[0-9]{1,3}([,.][0-9]{1,4})?" />
      : <>
        <p className="text-sm text-muted-foreground">Cada parte da base líquida recebe o percentual da sua faixa.</p>
        {faixas.map((faixa, i) => <fieldset className="grid items-end gap-2 rounded-md border p-3 sm:grid-cols-2" key={i}>
          <legend className="px-1 text-sm">{faixa.ate === null ? 'Acima do último limite' : 'Faixa ' + (i + 1)}</legend>
          {faixa.ate !== null && <InputPadrao rotulo="Vendas até (R$)" id={prefixo + '-limite-' + i} inputMode="decimal"
            required disabled={ocupado} value={faixa.ate} onChange={(e) => alterarFaixa(i, { ate: e.target.value })}
            pattern="[0-9]{1,14}([,.][0-9]{1,2})?" />}
          <InputPadrao rotulo="Percentual (%)" id={prefixo + '-pct-' + i} inputMode="decimal" required disabled={ocupado}
            value={faixa.percentual} onChange={(e) => alterarFaixa(i, { percentual: e.target.value })} pattern="[0-9]{1,3}([,.][0-9]{1,4})?" />
          {faixa.ate !== null && faixas.length > 2 && <Button type="button" variant="outline" disabled={ocupado}
            onClick={() => setFaixas((anteriores) => anteriores.filter((_, posicao) => posicao !== i))}>Remover faixa</Button>}
        </fieldset>)}
        <Button type="button" variant="outline" disabled={ocupado || faixas.length >= 12}
          onClick={() => setFaixas((anteriores) => [...anteriores.slice(0, -1), { ate: '', percentual: '' }, anteriores.at(-1)!])}>
          Adicionar faixa
        </Button>
      </>}
    <Button type="submit" disabled={ocupado}>Salvar regra de comissão</Button>
  </form>
}

export function RelatorioComissao() {
  const edita = usePermissao('comissao-vendas:edit')
  const [mes, setMes] = useState(() => hoje().slice(0, 7))
  const [competencia, setCompetencia] = useState(mes)
  const [ocupado, setOcupado] = useState(false)
  const [aviso, setAviso] = useState('')
  const bloqueio = useRef(false)
  const { dados, erro, setErro, atualizar } = useRelatorio<Comissao>('/relatorios/comissao?competencia=' + competencia)
  async function salvar(vendedorId: string, regra: RegraComissao) {
    if (bloqueio.current) return
    bloqueio.current = true
    setOcupado(true); setErro(''); setAviso('')
    try {
      await clienteHttp.put('/relatorios/comissao/' + competencia, { vendedorId, ...regra })
      setAviso('Regra da competência registrada.')
      atualizar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível salvar a regra de comissão.'))
    } finally { setOcupado(false); bloqueio.current = false }
  }
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho="Relatórios > Comissão de vendas">Comissão de vendas</TituloPagina>
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); setCompetencia(mes); setAviso(''); atualizar() }}>
      <InputPadrao rotulo="Competência" type="month" value={mes} required onChange={(e) => setMes(e.target.value)} />
      <Button type="submit" disabled={ocupado}>Consultar</Button>
    </form>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {!dados && !erro && <p role="status">Carregando comissões…</p>}
    {dados && <>
      {dados.semVendedor > 0 && <p>{dados.semVendedor} venda(s) sem identificação de vendedor.</p>}
      {dados.outrosDescontos > 0 && <p>{dados.outrosDescontos} venda(s) com desconto geral aguardam conferência.</p>}
      {!dados.vendedores.length && <p>Nenhum vendedor com movimento na competência.</p>}
      {dados.vendedores.map((v) => <CardPadrao key={v.id} titulo={v.nome}>
        <Resumo campos={[['Base de itens com comissão', moeda(v.base)], ['Devoluções', moeda(v.devolvido)],
          ['Base líquida', moeda(v.liquido)], ['Comissão calculada', v.comissao === null ? 'Regra pendente' : moeda(v.comissao)]]} />
        {!edita && v.faixas.length > 0 && <ul className="mt-2 text-sm">{v.faixas.map((f, i) => <li key={i}>
          {f.ate === null ? 'Acima do último limite' : 'Até ' + moeda(f.ate)} · {f.percentual}%
        </li>)}</ul>}
        {edita && <EditarRegraComissao key={competencia + ':' + v.id} vendedor={v} ocupado={ocupado} salvar={(regra) => void salvar(v.id, regra)} />}
      </CardPadrao>)}
    </>}
  </main>
}
