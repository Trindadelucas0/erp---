'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const base = '/folha-rh'
const mesAtual = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }).slice(0, 7)
const mesBr = (mes: string) => mes.split('-').reverse().join('/')
const moeda = (valor: string) => Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const tipos = [{ value: 'provento', label: 'Provento' }, { value: 'desconto', label: 'Desconto' }] as const

function useFolha<T>(rota: string) {
  const [consulta, setConsulta] = useState<{ rota: string; dados: T }>()
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [revisao, setRevisao] = useState(0)
  useEffect(() => {
    if (!rota) return
    const abortar = new AbortController()
    clienteHttp.get<T>(base + rota, { signal: abortar.signal })
      .then(({ data }) => { if (!abortar.signal.aborted) setConsulta({ rota, dados: data }) })
      .catch((e) => { if (!abortar.signal.aborted) setErro(extrairMensagemApi(e, 'Não foi possível consultar a folha.')) })
    return () => abortar.abort()
  }, [rota, revisao])

  async function gravar(acao: () => Promise<unknown>, mensagem: string) {
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      await acao()
      setAviso(mensagem)
      setRevisao((r) => r + 1)
      return true
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível salvar.'))
      return false
    } finally {
      setOcupado(false)
    }
  }
  return { dados: consulta?.rota === rota ? consulta.dados : undefined, erro, aviso, ocupado, setErro, gravar }
}

type Salarios = {
  cargos: { id: string; nome: string; ativo: boolean }[]
  salarios: { id: string; cargoId: string; vigencia: string; valor: string }[]
  regras: { vigencia: string; divisorHoras: number; extraUtil: string; extraDescanso: string; baseInsalubridade: string }[]
}
type RegraPremiacao = { id: string; nome: string; tipo: string; valor: string; ativo: boolean; cargos: { cargoId: string }[] }
function PremiacoesRh({ cargos, podeEditar }: { cargos: Salarios['cargos']; podeEditar: boolean }) {
  const [regras, setRegras] = useState<RegraPremiacao[]>([])
  const [nome, setNome] = useState(''); const [tipo, setTipo] = useState('assiduidade'); const [cargoId, setCargoId] = useState(''); const [valor, setValor] = useState('')
  const [aviso, setAviso] = useState('')
  async function carregar() { const { data } = await clienteHttp.get<{ regras: RegraPremiacao[] }>(base + '/premiacoes'); setRegras(data.regras) }
  useEffect(() => { void carregar().catch(() => setAviso('Não foi possível carregar as premiações.')) }, [])
  async function salvar() {
    const comum: { nome: string; tipo: string; cargoIds: string[]; valor: string; ativo: boolean; assiduidadeMinima: number | null; pontualidadeMinima: number | null; baseMetaVendas: string | null; atingimentoMinimo: number | null; indicadorSeparacao: string | null; metaSeparacao: number | null } = { nome, tipo, cargoIds: [cargoId], valor, ativo: true, assiduidadeMinima: null, pontualidadeMinima: null, baseMetaVendas: null, atingimentoMinimo: null, indicadorSeparacao: null, metaSeparacao: null }
    if (tipo === 'assiduidade') { comum.assiduidadeMinima = 100; comum.pontualidadeMinima = 100 }
    if (tipo === 'meta_vendas') { comum.baseMetaVendas = 'vendedor'; comum.atingimentoMinimo = 100 }
    if (tipo === 'meta_separacao') { comum.indicadorSeparacao = 'separacao'; comum.metaSeparacao = 100 }
    await clienteHttp.post(base + '/premiacoes', comum); setNome(''); setValor(''); setAviso('Regra de premiação salva.'); await carregar()
  }
  return <CardPadrao titulo="Premiações" descricao="Prêmios por cargo entram no rascunho sem INSS/FGTS e com incidência de IRRF."><div className="space-y-3">{podeEditar && <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4"><InputPadrao rotulo="Nome da regra" value={nome} onChange={(e) => setNome(e.target.value)} /><SelectPadrao rotulo="Critério" valor={tipo} aoMudar={setTipo} opcoes={[{ value: 'assiduidade', label: 'Assiduidade' }, { value: 'meta_vendas', label: 'Meta de vendas' }, { value: 'meta_separacao', label: 'Meta de separação' }]} /><SelectPadrao rotulo="Cargo" valor={cargoId} aoMudar={setCargoId} opcoes={cargos.filter((c) => c.ativo).map((c) => ({ value: c.id, label: c.nome }))} /><InputPadrao rotulo="Valor (R$)" value={valor} inputMode="decimal" onChange={(e) => setValor(e.target.value)} /><Button disabled={!cargoId || nome.trim().length < 2 || !valor} onClick={() => void salvar().catch(() => setAviso('Confira os dados da premiação.'))}>Adicionar premiação</Button></div>}{aviso && <p className="text-sm text-muted-foreground">{aviso}</p>}<ul className="divide-y rounded-md border">{regras.map((r) => <li key={r.id} className="p-3 text-sm"><strong>{r.nome}</strong> · {r.tipo.replaceAll('_', ' ')} · {moeda(r.valor)} · {r.ativo ? 'ativa' : 'inativa'}</li>)}</ul></div></CardPadrao>
}
export function SalariosRh() {
  const podeEditar = usePermissao('salarios-rh:edit')
  const [cargoId, setCargo] = useState('')
  const [vigencia, setVigencia] = useState(mesAtual)
  const [valor, setValor] = useState('')
  const { dados, erro, aviso, ocupado, gravar } = useFolha<Salarios>('/salarios')
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho="Pessoas > Salários">Salários</TituloPagina>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {podeEditar && dados && <CardPadrao titulo="Salário de referência por cargo">
      <form className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-4" onSubmit={(e) => {
        e.preventDefault()
        void gravar(() => clienteHttp.put(base + '/salarios', { cargoId, vigencia, valor }), 'Salário salvo.')
      }}>
        <SelectPadrao rotulo="Cargo" valor={cargoId} aoMudar={setCargo} disabled={ocupado} obrigatorio
          opcoes={dados.cargos.filter((c) => c.ativo).map((c) => ({ value: c.id, label: c.nome }))} />
        <InputPadrao rotulo="Vigência" type="month" value={vigencia} onChange={(e) => setVigencia(e.target.value)} required disabled={ocupado} />
        <InputPadrao rotulo="Valor mensal em reais" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} required maxLength={13} disabled={ocupado} />
        <Button type="submit" disabled={ocupado || !cargoId}>Salvar salário</Button>
      </form>
    </CardPadrao>}
    {podeEditar && dados && <CardPadrao titulo="Regras da folha por vigência">
      <form className="grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault()
        const campos = new FormData(e.currentTarget)
        void gravar(() => clienteHttp.put(base + '/salarios/regra-folha', {
          vigencia: campos.get('vigencia'), divisorHoras: Number(campos.get('divisorHoras')),
          extraUtil: campos.get('extraUtil'), extraDescanso: campos.get('extraDescanso'), baseInsalubridade: campos.get('baseInsalubridade'),
        }), 'Regra da folha salva.')
      }}>
        <InputPadrao rotulo="Vigência da regra" name="vigencia" type="month" defaultValue={mesAtual()} required />
        <InputPadrao rotulo="Divisor mensal em horas" name="divisorHoras" type="number" min={1} max={220} required />
        <InputPadrao rotulo="Adicional de hora extra em dia útil (%)" name="extraUtil" defaultValue="50" inputMode="decimal" required />
        <InputPadrao rotulo="Adicional em descanso e feriado (%)" name="extraDescanso" defaultValue="100" inputMode="decimal" required />
        <InputPadrao rotulo="Base mensal de insalubridade (R$)" name="baseInsalubridade" defaultValue="0" inputMode="decimal" required />
        <Button type="submit" disabled={ocupado}>Salvar regra da folha</Button>
      </form>
      <ul className="mt-3 space-y-1">{dados.regras.map((regra) => <li key={regra.vigencia}>
        {mesBr(regra.vigencia)} · divisor {regra.divisorHoras} · adicionais de {regra.extraUtil}% e {regra.extraDescanso}% · base {moeda(regra.baseInsalubridade)}
      </li>)}</ul>
    </CardPadrao>}
    {dados && <PremiacoesRh cargos={dados.cargos} podeEditar={podeEditar} />}
    <CardPadrao titulo="Histórico de salários">
      {!dados && !erro && <p role="status">Carregando salários…</p>}
      {dados?.salarios.length === 0 && <p>Nenhum salário cadastrado.</p>}
      <ul className="divide-y divide-border">{dados?.salarios.map((s) => {
        const cargo = dados.cargos.find((c) => c.id === s.cargoId)
        return <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <span className="break-words">{cargo?.nome} · {mesBr(s.vigencia)} · {moeda(s.valor)}</span>
          {podeEditar && cargo?.ativo && <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => {
            setCargo(s.cargoId); setVigencia(s.vigencia); setValor(s.valor)
          }}>Editar referência</Button>}
        </li>
      })}</ul>
    </CardPadrao>
  </main>
}

type Linha = { tipo: 'provento' | 'desconto'; descricao: string; valor: string }
type Registro = {
  id: string; funcionarioId: string; nomeFuncionario: string; nomeCargo: string; competencia: string; revisao: number
  tipo: 'mensal' | 'rescisao'
  proventos: string; descontos: string; liquido: string; liberadoEm: string | null; linhas: (Linha & { id: string })[]
}
type Folha = { registros: Registro[]; funcionarios?: { id: string; nome: string; cargo: string; referencia: string | null; dataDesligamento: string | null }[] }
const camposMensais = [
  ['reflexos', 'Reflexos conferidos da remuneração variável (R$)'], ['baseFerias', 'Base mensal de férias conferida (R$)'],
  ['feriasAntecipadas', 'Férias líquidas já adiantadas no período (R$)'], ['inssFeriasRetido', 'INSS de férias já retido (R$)'],
  ['irrfFeriasRetido', 'IRRF de férias já retido (R$)'],
] as const
const camposRescisaoQuantidade = [
  ['diasAviso', 'Dias de aviso', 90], ['diasSaldo', 'Dias de saldo salarial após conferência', 30],
  ['diasFeriasAdquiridas', 'Dias de férias adquiridas a indenizar', 360], ['diasFeriasEmDobro', 'Dias de férias em dobro', 360],
  ['diasDireitoFerias', 'Dias de direito na base de férias proporcionais', 30], ['avosFerias', 'Avos de férias proporcionais', 12],
  ['avosDecimo', 'Avos de 13º proporcional', 12],
] as const
const camposRescisaoValor = [
  ['mediaVariavel', 'Média variável da base rescisória (R$)'], ['valoresMes', 'Verbas salariais do mês conferidas (R$)'],
  ['descontosFolha', 'Deduções salariais que reduzem a base (R$)'], ['adiantamento13', '13º já adiantado (R$)'],
  ['adiantamentoMensal', 'Adiantamento salarial do mês (R$)'], ['baseMultaFgts', 'Base rescisória do FGTS conferida (R$)'],
] as const

function FormularioRescisao({ funcionarioId, competencia, ocupado, salvar }: {
  funcionarioId: string; competencia: string; ocupado: boolean; salvar: (corpo: Record<string, unknown>) => void
}) {
  const [motivo, setMotivo] = useState('')
  const [aviso, setAviso] = useState('')
  return <form className="grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => {
    e.preventDefault()
    const campos = new FormData(e.currentTarget)
    salvar({ funcionarioId, competencia, motivo, aviso, pagamentoEm: campos.get('pagamentoEm'),
      dependentes: Number(campos.get('dependentes')), observacao: campos.get('observacao'),
      ...Object.fromEntries(camposRescisaoQuantidade.map(([chave]) => [chave, Number(campos.get(chave))])),
      ...Object.fromEntries(camposRescisaoValor.map(([chave]) => [chave, campos.get(chave)])),
    })
  }}>
    <SelectPadrao rotulo="Motivo do desligamento" obrigatorio valor={motivo} aoMudar={setMotivo} opcoes={[
      { value: 'dispensa', label: 'Dispensa sem justa causa' }, { value: 'pedido', label: 'Pedido de demissão' },
      { value: 'acordo', label: 'Acordo' }, { value: 'justa_causa', label: 'Justa causa' }, { value: 'fim_contrato', label: 'Término regular de contrato' },
    ]} />
    <SelectPadrao rotulo="Aviso prévio" obrigatorio valor={aviso} aoMudar={setAviso} opcoes={[
      { value: 'trabalhado', label: 'Trabalhado' }, { value: 'indenizado', label: 'Indenizado' },
      { value: 'descontado', label: 'Descontado' }, { value: 'dispensado', label: 'Dispensado' }, { value: 'inaplicavel', label: 'Não se aplica' },
    ]} />
    <InputPadrao rotulo="Data de pagamento" name="pagamentoEm" type="date" required />
    <InputPadrao rotulo="Dependentes para IRRF" name="dependentes" type="number" min={0} max={20} defaultValue={0} required />
    {camposRescisaoQuantidade.map(([chave, rotulo, max]) => <InputPadrao key={chave} name={chave} rotulo={rotulo} type="number" min={0} max={max} required />)}
    {camposRescisaoValor.map(([chave, rotulo]) => <InputPadrao key={chave} name={chave} rotulo={rotulo} inputMode="decimal" required />)}
    <InputPadrao rotulo="Conferência do RH (afastamentos, feriados, projeção do aviso)" name="observacao" minLength={5} maxLength={500} required />
    <Button type="submit" disabled={ocupado || !motivo || !aviso}>Gerar rascunho de rescisão</Button>
  </form>
}

function Editor({ registro, referencia, ocupado, salvar }: {
  registro?: Registro; referencia: string | null; ocupado: boolean; salvar: (linhas: Linha[]) => void
}) {
  const [linhas, setLinhas] = useState<Linha[]>(() => registro?.linhas.map(({ tipo, descricao, valor }) => ({ tipo, descricao, valor })) ??
    [{ tipo: 'provento', descricao: 'Salário', valor: '' }])
  function mudar(indice: number, dados: Partial<Linha>) {
    setLinhas((atuais) => atuais.map((l, i) => i === indice ? { ...l, ...dados } : l))
  }
  return <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); salvar(linhas) }}>
    <p className="text-sm text-muted-foreground">Transcreva os proventos e os descontos já conferidos pela folha.</p>
    {referencia && <p className="text-sm">Salário mensal de referência do cargo: {moeda(referencia)}.</p>}
    {linhas.map((l, i) => <fieldset key={i} className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-2 lg:grid-cols-4">
      <legend className="px-1 text-sm">Lançamento {i + 1}</legend>
      <SelectPadrao id={`tipo-linha-${i}`} rotulo="Tipo" valor={l.tipo} opcoes={tipos} disabled={ocupado}
        aoMudar={(tipo) => mudar(i, { tipo: tipo === 'desconto' ? 'desconto' : 'provento' })} />
      <InputPadrao id={`descricao-linha-${i}`} rotulo="Descrição" value={l.descricao} required minLength={2} maxLength={150} disabled={ocupado}
        onChange={(e) => mudar(i, { descricao: e.target.value })} />
      <InputPadrao id={`valor-linha-${i}`} rotulo="Valor em reais" inputMode="decimal" required value={l.valor} maxLength={13} disabled={ocupado}
        onChange={(e) => mudar(i, { valor: e.target.value })} />
      <Button type="button" className="self-end" variant="outline" disabled={ocupado || linhas.length === 1}
        onClick={() => setLinhas((atuais) => atuais.filter((_, indice) => indice !== i))}>Remover lançamento</Button>
    </fieldset>)}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" disabled={ocupado || linhas.length >= 80}
        onClick={() => setLinhas((atuais) => [...atuais, { tipo: 'provento', descricao: '', valor: '' }])}>Adicionar lançamento</Button>
      <Button type="submit" disabled={ocupado}>Salvar rascunho</Button>
    </div>
  </form>
}

export function ContrachequesRh() {
  const gestao = usePermissao('folha-rh:view')
  const edita = usePermissao('folha-rh:edit')
  const aprova = usePermissao('folha-rh:approve')
  const acessoPessoal = usePermissao('contracheques-rh:view')
  const [pessoal, setPessoal] = useState(false)
  const [mes, setMes] = useState(mesAtual)
  const [funcionarioId, setFuncionario] = useState('')
  const [confirmando, setConfirmando] = useState(false)
  const [complementar, setComplementar] = useState(false)
  const [tipoDocumento, setTipoDocumento] = useState('mensal')
  const meus = !gestao || pessoal
  const rota = !mes || (meus && !acessoPessoal) ? '' : (meus ? '/meus-contracheques' : '/contracheques') + '?competencia=' + mes
  const { dados, erro, aviso, ocupado, setErro, gravar } = useFolha<Folha>(rota)
  const funcionario = dados?.funcionarios?.find((f) => f.id === funcionarioId)
  const documentos = dados?.registros.filter((r) => meus || r.funcionarioId === funcionarioId) ?? []
  const registro = meus && documentos.length === 1 ? documentos[0] : documentos.find((r) => r.tipo === tipoDocumento)
  function mudarSelecao(acao: () => void) { setConfirmando(false); setComplementar(false); setErro(''); acao() }
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho="Pessoas > Contracheques">Contracheques</TituloPagina>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {gestao && acessoPessoal && <nav aria-label="Contracheques" className="flex flex-wrap gap-2 print:hidden">
      <Button type="button" variant={meus ? 'outline' : 'default'} disabled={ocupado} aria-pressed={!meus}
        onClick={() => mudarSelecao(() => setPessoal(false))}>Gestão de contracheques</Button>
      <Button type="button" variant={meus ? 'default' : 'outline'} disabled={ocupado} aria-pressed={meus}
        onClick={() => mudarSelecao(() => setPessoal(true))}>Meus contracheques</Button>
    </nav>}
    <div className="grid max-w-2xl gap-3 sm:grid-cols-2 print:hidden">
      <InputPadrao rotulo="Competência" type="month" value={mes} disabled={ocupado}
        onChange={(e) => mudarSelecao(() => { setMes(e.target.value); setFuncionario(''); setTipoDocumento('mensal') })} />
      {!meus && <SelectPadrao rotulo="Funcionário" valor={funcionarioId} disabled={!dados || ocupado}
        aoMudar={(id) => mudarSelecao(() => { setFuncionario(id); setTipoDocumento('mensal') })}
        opcoes={dados?.funcionarios?.map((f) => ({ value: f.id, label: f.nome + ' · ' + f.cargo })) ?? []} />}
      {(funcionario?.dataDesligamento || documentos.length > 1) && <SelectPadrao rotulo="Documento" valor={tipoDocumento}
        aoMudar={(tipo) => mudarSelecao(() => setTipoDocumento(tipo))}
        opcoes={[{ value: 'mensal', label: 'Contracheque mensal' }, { value: 'rescisao', label: 'Rescisão' }]} />}
    </div>
    {rota && !dados && !erro && <p role="status">Carregando contracheques…</p>}
    {meus && dados && !registro && <p>Nenhum contracheque liberado nesta competência.</p>}
    {!meus && dados?.funcionarios?.length === 0 && <p>Nenhum funcionário com vínculo nesta competência.</p>}
    {registro && <article className="contracheque-impresso space-y-3">
      <CardPadrao titulo={registro.nomeFuncionario}>
        <p className="break-words">{registro.nomeCargo} · {mesBr(registro.competencia)} · {registro.tipo === 'rescisao' ? 'Rescisão' : 'Mensal'} · {registro.liberadoEm ? 'Liberado' : 'Rascunho'}</p>
        <ul className="my-3 divide-y divide-border">{registro.linhas.map((l) =>
          <li className="flex flex-wrap justify-between gap-2 py-2" key={l.id}>
            <span className="min-w-0 break-words">{l.descricao} · {l.tipo === 'provento' ? 'Provento' : 'Desconto'}</span>
            <span>{moeda(l.valor)}</span>
          </li>,
        )}</ul>
        <dl className="grid gap-2 sm:grid-cols-3">
          <div><dt>Proventos</dt><dd>{moeda(registro.proventos)}</dd></div>
          <div><dt>Descontos</dt><dd>{moeda(registro.descontos)}</dd></div>
          <div><dt>Valor líquido</dt><dd className="font-semibold">{moeda(registro.liquido)}</dd></div>
        </dl>
        {registro.liberadoEm && <Button type="button" className="mt-3 print:hidden" variant="outline" onClick={() => window.print()}>Imprimir</Button>}
        {!meus && !registro.liberadoEm && aprova && <div className="mt-3 space-y-2 print:hidden">
          {confirmando && <p>A liberação disponibiliza esta revisão ao funcionário vinculado.</p>}
          <Button type="button" disabled={ocupado} onClick={async () => {
            if (!confirmando) { setConfirmando(true); return }
            if (await gravar(() => clienteHttp.post(base + '/contracheques/' + registro.id + '/liberar', { revisao: registro.revisao }),
              'Contracheque liberado.')) setConfirmando(false)
          }}>{confirmando ? 'Confirmar liberação' : 'Liberar contracheque'}</Button>
          {confirmando && <Button type="button" className="ml-2" variant="outline" disabled={ocupado} onClick={() => setConfirmando(false)}>Cancelar</Button>}
        </div>}
      </CardPadrao>
    </article>}
    {!meus && edita && funcionario && tipoDocumento === 'mensal' && !funcionario.dataDesligamento && !registro && <CardPadrao titulo="Gerar rascunho mensal" className="print:hidden">
      <form className="grid items-end gap-3 sm:grid-cols-2" onSubmit={(e) => {
        e.preventDefault()
        const campos = new FormData(e.currentTarget)
        const variavel = String(campos.get('comissaoConferida')).trim()
        void gravar(() => clienteHttp.post(base + '/contracheques/gerar', {
          funcionarioId, competencia: mes, pagamentoEm: campos.get('pagamentoEm'),
          dependentes: Number(campos.get('dependentes')), comissaoConferida: Number(variavel.replace(',', '.')) === 0 ? '0' : variavel,
          ...(complementar ? { adicionais: { minutosFalta: Number(campos.get('minutosFalta')),
            ...Object.fromEntries(camposMensais.map(([chave]) => [chave, campos.get(chave)])),
          } } : {}),
        }), 'Rascunho mensal gerado para revisão.')
      }}>
        <InputPadrao rotulo="Data de pagamento" name="pagamentoEm" type="date" required disabled={ocupado} />
        <InputPadrao rotulo="Dependentes para IRRF" name="dependentes" type="number" min={0} max={20} defaultValue={0} required disabled={ocupado} />
        <InputPadrao rotulo="Remuneração variável conferida" name="comissaoConferida" inputMode="decimal" defaultValue="0"
          pattern="[0-9]{1,10}([,.][0-9]{1,2})?" required disabled={ocupado} />
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" checked={complementar} onChange={(e) => setComplementar(e.target.checked)} /> Conferi as divergências de ponto e os dados de férias
        </label>
        {complementar && <>
          <InputPadrao rotulo="Minutos de falta ou atraso a descontar" name="minutosFalta" type="number" min={0} max={45000} required />
          {camposMensais.map(([chave, rotulo]) => <InputPadrao key={chave} name={chave} rotulo={rotulo} inputMode="decimal" required />)}
        </>}
        <Button type="submit" disabled={ocupado}>Gerar rascunho</Button>
      </form>
      <p className="mt-2 text-sm text-muted-foreground">Verifique as rubricas geradas antes da liberação.</p>
    </CardPadrao>}
    {!meus && edita && funcionario?.dataDesligamento && tipoDocumento === 'rescisao' && !registro && <CardPadrao titulo="Gerar rascunho de rescisão" className="print:hidden">
      <FormularioRescisao key={funcionarioId + ':' + mes} funcionarioId={funcionarioId} competencia={mes} ocupado={ocupado}
        salvar={(corpo) => void gravar(() => clienteHttp.post(base + '/contracheques/gerar-rescisao', corpo), 'Rascunho de rescisão gerado para revisão.')} />
    </CardPadrao>}
    {!meus && edita && funcionario && !registro?.liberadoEm && (tipoDocumento === 'mensal' || registro) && <CardPadrao titulo={registro ? 'Editar rascunho' : 'Lançar contracheque manualmente'} className="print:hidden">
      <Editor key={mes + ':' + funcionario.id + ':' + (registro?.revisao ?? 0)} registro={registro} referencia={funcionario.referencia} ocupado={ocupado}
        salvar={(linhas) => void gravar(() => clienteHttp.put(base + '/contracheques', {
          funcionarioId, competencia: mes, tipo: tipoDocumento, revisao: registro?.revisao, linhas,
        }), 'Rascunho salvo.')} />
    </CardPadrao>}
    <style jsx global>{`
      @media print {
        body * { visibility: hidden }
        .contracheque-impresso, .contracheque-impresso * { visibility: visible }
        .contracheque-impresso { position: absolute; inset: 0; max-width: 100%; }
      }
    `}</style>
  </main>
}
