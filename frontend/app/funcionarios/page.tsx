'use client'

/**
 * Cadastro de funcionários (Cadastros › Funcionários).
 * O CPF é compartilhado com clientes, fornecedores e transportadoras: ao sair do
 * campo CPF, /funcionarios/por-documento informa se a pessoa já existe — se existir
 * em outra entidade os dados são importados; se já for funcionário, bloqueia duplicar.
 */
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { usePermissao } from '@/hooks/use-permissao'
import { AvisoPessoaCompartilhada } from '@/components/compartilhado/aviso-pessoa-compartilhada'
import { useConsultaDocumento } from '@/hooks/use-consulta-documento'
import { clienteHttp } from '@/services/api'
import { mascaraCpf, normalizarCpf } from '@/lib/documentos'
import { filtrarCadastroPessoa } from '@/lib/normalizar-busca'
import { mesclarTexto } from '@/lib/mesclar-pre-preenchimento'
import { cn } from '@/lib/utils'
import { Aviso, SelectNativo } from '@/components/pessoas/comum'
import { ExcecoesDaPessoa } from '@/components/pessoas/excecoes-pessoa'
import { useConfirmarSaida } from '@/hooks/use-confirmar-saida'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { ListaDadosBancarios, dadosBancarioApiParaForm, type DadosBancarioForm } from '@/components/clientes/lista-dados-bancarios'
import { ROTULO_SITUACAO_ACESSO, situacaoAcesso } from '@/lib/acessos'
import { resumoJornada, type Jornada } from '@/lib/rh/jornadas'
import type { Cargo } from '@/lib/rh/desempenho'
import {
  ROTULO_SITUACAO_VT,
  completarVt,
  custoDia,
  descreverTrajeto,
  situacaoVt,
  type LinhaTransporte,
  type ValeTransporteFuncionario,
} from '@/lib/rh/vale-transporte'
import {
  CONTRATOS_EXPERIENCIA_SUGERIDOS,
  FORM_FUNCIONARIO_VAZIO,
  ROTULOS_SITUACAO,
  TIPOS_DESLIGAMENTO,
  fimDaExperiencia,
  formParaCorpoFuncionario,
  funcionarioParaForm,
  interpretarContratoExperiencia,
  situacaoFuncionario,
  validarFormFuncionario,
  type ErrosFuncionario,
  type FormFuncionario,
  type Funcionario,
} from '@/lib/funcionarios'
import { erroDasContasBancarias } from '@/lib/conta-bancaria-cadastro'

type Empresa = { id: string; name: string; active?: boolean }
type ContaApi = Parameters<typeof dadosBancarioApiParaForm>[0]

function contasParaApi(contas: DadosBancarioForm[]) {
  return contas.map(({ favorecidoIgualCadastro: _igual, ...c }) => ({ ...c, documentoFavorecido: c.documentoFavorecido.replace(/\D/g, '') }))
}

type Aviso = { tipo: 'duplicado' | 'importado'; mensagem: string; funcionarioId?: string }

const ID_FORM = 'form-funcionario'

function hojeIso() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function dataBr(iso: string | null | undefined) {
  if (!iso) return '—'
  const [a, m, d] = iso.slice(0, 10).split('-')
  return `${d}/${m}/${a}`
}

function extrairMensagem(erro: unknown, padrao: string) {
  const r = (erro as { response?: { data?: { mensagem?: string } } })?.response
  return r?.data?.mensagem || padrao
}

/** Botões de atalho para preencher um campo com um valor comum. */
function AtalhosDeValor({
  rotulo,
  valores,
  aoEscolher,
  valorAtual,
  disabled,
}: {
  rotulo: string
  valores: readonly string[]
  aoEscolher: (v: string) => void
  valorAtual: string
  disabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={rotulo}>
      <span className="text-xs text-muted-foreground">Comuns:</span>
      {valores.map((v) => (
        <button
          key={v}
          type="button"
          disabled={disabled}
          onClick={() => aoEscolher(v)}
          aria-pressed={valorAtual === v}
          className={cn(
            'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
            valorAtual === v
              ? 'border-primary bg-primary/10 text-primary'
              : 'border-border hover:bg-accent'
          )}
        >
          {v}
        </button>
      ))}
    </div>
  )
}

function ConteudoDaPaginaDeFuncionarios() {
  const ehAdmin = !!useSessaoDoUsuario().perfil?.ehAdmin
  const podeCriar = usePermissao('funcionarios:create')
  const podeEditar = usePermissao('funcionarios:edit')

  const [lista, setLista] = useState<Funcionario[]>([])
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [cargos, setCargos] = useState<Cargo[]>([])
  const [jornadas, setJornadas] = useState<Jornada[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erroLista, setErroLista] = useState('')
  const [busca, setBusca] = useState('')
  const [filtroTipo, setFiltroTipo] = useState<'funcionarios' | 'externos' | 'todos'>('todos')

  const [modalAberto, setModalAberto] = useState(false)
  const [idEmEdicao, setIdEmEdicao] = useState<string | null>(null)
  const [form, setForm] = useState<FormFuncionario>(FORM_FUNCIONARIO_VAZIO)
  const [tocados, setTocados] = useState<Set<string>>(new Set())
  const [tentouSalvar, setTentouSalvar] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [aviso, setAviso] = useState<Aviso | null>(null)
  const [mensagem, setMensagem] = useState('')
  // Contas bancárias e PIX: ficam no cadastro único da pessoa (por CPF), não no funcionário.
  const [contas, setContas] = useState<DadosBancarioForm[]>([])
  const [contasMudaram, setContasMudaram] = useState(false)
  const erroContas = useMemo(() => erroDasContasBancarias(contas), [contas])
  const [linhasVt, setLinhasVt] = useState<LinhaTransporte[]>([])

  // O que estava na tela ao abrir: sair com algo diferente pede confirmação.
  const [inicial, setInicial] = useState<{ form: FormFuncionario; contas: DadosBancarioForm[] }>({ form: FORM_FUNCIONARIO_VAZIO, contas: [] })
  // CPF não muda depois do cadastro; o cadastro antigo que veio sem CPF pode receber um.
  const cpfTravado = idEmEdicao !== null && normalizarCpf(inicial.form.cpf).length > 0

  const formRef = useRef(form)
  formRef.current = form
  const modoEdicaoRef = useRef(false)
  modoEdicaoRef.current = idEmEdicao !== null

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const [rf, re, rc, rj] = await Promise.all([
        clienteHttp.get<{ funcionarios?: Funcionario[] }>('/funcionarios'),
        clienteHttp.get<{ empresas?: Empresa[] }>('/companies'),
        clienteHttp.get<{ cargos?: Cargo[] }>('/cargos'),
        clienteHttp.get<{ jornadas?: Jornada[] }>('/jornadas'),
      ])
      setLista(rf.data.funcionarios ?? [])
      setEmpresas((re.data.empresas ?? []).filter((e) => e.active !== false))
      setCargos((rc.data.cargos ?? []).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
      setJornadas((rj.data.jornadas ?? []).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
      // Linhas do VT: só para o resumo do vale-transporte na ficha (sem acesso, o resumo mostra só a situação).
      clienteHttp
        .get<{ linhas?: LinhaTransporte[] }>('/linhas-transporte')
        .then((r) => setLinhasVt(r.data.linhas ?? []))
        .catch(() => setLinhasVt([]))
      setErroLista('')
    } catch (e) {
      setErroLista(extrairMensagem(e, 'Não foi possível carregar os funcionários.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    carregar()
  }, [carregar])

  const tocarCampo = useCallback((campo: string) => {
    setTocados((t) => (t.has(campo) ? t : new Set(t).add(campo)))
  }, [])

  const { aoSairDocumento, verificandoDocumento, resetarConsulta } = useConsultaDocumento({
    getForm: () => ({ documento: formRef.current.cpf, tipo: 'PF' }),
    getModoEdicao: () => modoEdicaoRef.current,
    endpointPorDocumento: '/funcionarios/por-documento',
    tocarCampo: () => tocarCampo('cpf'),
    aoAplicarDadosCnpj: () => {},
    aoProcessarResposta: (data) => {
      if (!data.encontrado) {
        setAviso(null)
        return
      }
      if (data.temPapelFuncionario) {
        setAviso({
          tipo: 'duplicado',
          funcionarioId: data.pessoa?.id,
          mensagem: `CPF já cadastrado como funcionário: ${data.pessoa?.nome}.`,
        })
        return
      }
      setAviso({
        tipo: 'importado',
        mensagem: `Pessoa já cadastrada no sistema (${(data.papeis ?? []).join(', ')}): ${data.pessoa?.nome}. O nome foi trazido do cadastro existente — não será criado outro cadastro de pessoa.`,
      })
      if (data.pessoa?.nome) {
        setForm((f) => ({ ...f, nome: mesclarTexto(f.nome, String(data.pessoa?.nome)) }))
      }
      // As contas já cadastradas para esta pessoa (como cliente/fornecedor) aparecem aqui.
      const contasDaPessoa = (data.pessoa as { dadosBancarios?: ContaApi[] } | null)?.dadosBancarios ?? []
      if (contasDaPessoa.length) {
        setContas(contasDaPessoa.map((c) => dadosBancarioApiParaForm(c, String(data.pessoa?.nome ?? ''), formRef.current.cpf)))
        setContasMudaram(false)
      }
    },
  })

  const erros: ErrosFuncionario = useMemo(() => validarFormFuncionario(form), [form])
  const cpfDuplicado = aviso?.tipo === 'duplicado'

  function erroVisivel(campo: keyof FormFuncionario): string | undefined {
    if (campo === 'cpf' && cpfDuplicado) return aviso?.mensagem
    if (!tentouSalvar && !tocados.has(campo)) return undefined
    return erros[campo]
  }

  function set<K extends keyof FormFuncionario>(campo: K, valor: FormFuncionario[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  function abrirNovo(externo = false) {
    resetarConsulta()
    setIdEmEdicao(null)
    const novo = {
      ...FORM_FUNCIONARIO_VAZIO,
      externo,
      acessoHabilitado: externo,
      empresaIds: empresas.length === 1 ? [empresas[0].id] : [],
    }
    setForm(novo)
    setContas([])
    setInicial({ form: novo, contas: [] })
    setContasMudaram(false)
    setTocados(new Set())
    setTentouSalvar(false)
    setErroSalvar('')
    setAviso(null)
    setModalAberto(true)
  }

  function abrirEdicao(f: Funcionario) {
    resetarConsulta()
    setIdEmEdicao(f.id)
    const formSalvo = funcionarioParaForm(f)
    const contasApi = (f as Funcionario & { dadosBancarios?: ContaApi[] }).dadosBancarios ?? []
    const contasSalvas = contasApi.map((c) => dadosBancarioApiParaForm(c, f.nome, f.cpf ? mascaraCpf(f.cpf) : ''))
    setForm(formSalvo)
    setContas(contasSalvas)
    setInicial({ form: formSalvo, contas: contasSalvas })
    setContasMudaram(false)
    setTocados(new Set())
    setTentouSalvar(false)
    setErroSalvar('')
    setAviso(null)
    setModalAberto(true)
  }

  const atual = useMemo(() => ({ form, contas }), [form, contas])
  const { solicitarFechar, dialogoConfirmacao } = useConfirmarSaida(atual, inicial, () => setModalAberto(false))

  function fecharModal() {
    if (salvando) return
    solicitarFechar()
  }

  function alternarEmpresa(id: string) {
    tocarCampo('empresaIds')
    setForm((f) => ({
      ...f,
      empresaIds: f.empresaIds.includes(id) ? f.empresaIds.filter((e) => e !== id) : [...f.empresaIds, id],
    }))
  }

  async function salvar(evento: FormEvent) {
    evento.preventDefault()
    setTentouSalvar(true)
    if (Object.keys(erros).length || cpfDuplicado || (!form.externo && erroContas)) {
      setErroSalvar(erroContas && !form.externo ? `Contas bancárias: ${erroContas}.` : 'Corrija os campos destacados antes de salvar.')
      return
    }
    setSalvando(true)
    setErroSalvar('')
    try {
      const corpo = formParaCorpoFuncionario(form, {
        cargo: cargos.find((c) => c.id === form.cargoId)?.nome,
        jornada: jornadas.find((j) => j.id === form.jornadaId)?.nome,
      })
      // Só envia as contas quando mexeram nelas (ou vieram de outro cadastro): não sobrescreve à toa.
      const comContas = !form.externo && normalizarCpf(form.cpf).length === 11 && (contasMudaram || (!idEmEdicao && contas.length > 0))
        ? { ...corpo, dadosBancarios: contasParaApi(contas) }
        : corpo
      if (idEmEdicao) await clienteHttp.put(`/funcionarios/${idEmEdicao}`, comContas)
      else await clienteHttp.post('/funcionarios', comContas)
      setModalAberto(false)
      setMensagem(`${corpo.externo ? 'Acesso externo' : 'Funcionário'} ${corpo.nome} ${idEmEdicao ? 'atualizado' : 'cadastrado'}.`)
      await carregar()
    } catch (e) {
      setErroSalvar(extrairMensagem(e, 'Não foi possível salvar o funcionário.'))
    } finally {
      setSalvando(false)
    }
  }

  const hoje = hojeIso()
  const filtrados = useMemo(
    () =>
      filtrarCadastroPessoa(
        lista
          .filter((f) => filtroTipo === 'todos' || (filtroTipo === 'externos') === !!f.externo)
          .map((f) => ({ ...f, nomeFantasia: f.cargo })),
        busca
      ).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    [lista, busca, filtroTipo]
  )
  const nomeEmpresa = useMemo(() => new Map(empresas.map((e) => [e.id, e.name])), [empresas])

  const contrato = interpretarContratoExperiencia(form.contratoExperiencia)
  const fimExperiencia = fimDaExperiencia(form.dataAdmissao, form.contratoExperiencia)
  const somenteLeitura = idEmEdicao ? !podeEditar : !podeCriar
  const bloqueado = salvando || somenteLeitura
  const errosAtivos = tentouSalvar
    ? (Object.entries(erros) as [keyof FormFuncionario, string][]).filter(([, msg]) => msg)
    : []

  return (
    <div className="space-y-4">
      {dialogoConfirmacao}
      {mensagem && (
        <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
          ✓ {mensagem}
        </p>
      )}

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={
          idEmEdicao
            ? `Editar ${form.externo ? 'acesso externo' : 'funcionário'} — ${form.nome || 'sem nome'}`
            : form.externo
              ? 'Novo acesso externo'
              : 'Novo funcionário'
        }
        descricao="Campos com * são obrigatórios. Se o CPF já existir como cliente, fornecedor ou transportadora, os dados são reaproveitados."
        largura="3xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={fecharModal} disabled={salvando}>
              Cancelar
            </Button>
            {!somenteLeitura && (
              <BotaoPrimario type="submit" form={ID_FORM} disabled={salvando || cpfDuplicado}>
                {salvando ? 'Salvando...' : idEmEdicao ? 'Salvar alterações' : 'Cadastrar funcionário'}
              </BotaoPrimario>
            )}
          </>
        }
      >
        <form id={ID_FORM} onSubmit={salvar} noValidate className="space-y-6">
          {erroSalvar && (
            <div role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              <p className="font-medium">{erroSalvar}</p>
              {errosAtivos.length > 0 && (
                <ul className="mt-1 list-disc pl-5">
                  {errosAtivos.map(([campo, msg]) => (
                    <li key={campo}>{msg}</li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <fieldset className="space-y-3" disabled={bloqueado}>
            <legend className="mb-2 text-sm font-semibold">Identificação</legend>
            <div className="flex flex-wrap gap-4" role="radiogroup" aria-label="Tipo de cadastro">
              {([
                [false, 'Funcionário', 'Tem contrato de trabalho com a empresa'],
                [true, 'Externo', 'Só acesso ao sistema (contador, sócio, suporte)'],
              ] as const).map(([valor, rotulo, dica]) => (
                <label key={rotulo} htmlFor={`tipo-cadastro-${rotulo}`} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input
                    id={`tipo-cadastro-${rotulo}`}
                    type="radio"
                    name="tipoCadastro"
                    className="mt-0.5 size-4"
                    checked={form.externo === valor}
                    onChange={() => set('externo', valor)}
                  />
                  <span>
                    {rotulo}
                    <span className="block text-xs text-muted-foreground">{dica}</span>
                  </span>
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-[14rem_1fr]">
              <div>
                <InputPadrao
                  rotulo="CPF"
                  name="cpf"
                  obrigatorio
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="000.000.000-00"
                  value={form.cpf}
                  disabled={bloqueado || cpfTravado}
                  onChange={(e) => {
                    setAviso(null)
                    set('cpf', mascaraCpf(e.target.value))
                  }}
                  onBlur={() => {
                    tocarCampo('cpf')
                    aoSairDocumento()
                  }}
                  mensagemDeErro={erroVisivel('cpf')}
                />
                {verificandoDocumento && (
                  <p className="mt-1 text-xs text-muted-foreground">Verificando CPF no sistema…</p>
                )}
                {idEmEdicao && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {cpfTravado ? 'O CPF não pode ser alterado após o cadastro.' : 'Cadastro antigo sem CPF: informe o CPF para poder salvar. Depois de salvo, ele não muda.'}
                  </p>
                )}
              </div>
              <InputPadrao
                rotulo="Nome"
                name="nome"
                obrigatorio
                placeholder="Nome completo"
                value={form.nome}
                onChange={(e) => set('nome', e.target.value)}
                onBlur={() => tocarCampo('nome')}
                mensagemDeErro={erroVisivel('nome')}
              />
            </div>
            <InputPadrao
              rotulo="E-mail"
              name="email"
              type="email"
              placeholder="Opcional"
              value={form.email}
              onChange={(e) => set('email', e.target.value)}
              className="sm:w-1/2"
            />
            {aviso?.tipo === 'importado' && (
              <p role="status" className="rounded-md border border-border bg-muted/50 px-3 py-2 text-sm text-foreground">
                ℹ {aviso.mensagem}
              </p>
            )}
            {cpfDuplicado && aviso?.funcionarioId && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  const existente = lista.find((f) => f.id === aviso.funcionarioId)
                  if (existente) abrirEdicao(existente)
                }}
              >
                Abrir o cadastro existente
              </Button>
            )}
          </fieldset>

          <fieldset className="space-y-3" disabled={bloqueado}>
            <legend className="mb-2 text-sm font-semibold">{form.externo ? 'Empresas e acesso' : 'Contrato'}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <SelectNativo
                rotulo={form.externo ? 'Cargo (opcional — define o acesso)' : 'Cargo'}
                name="cargoId"
                obrigatorio={!form.externo}
                valor={form.cargoId}
                aoMudar={(v) => {
                  tocarCampo('cargoId')
                  set('cargoId', v)
                }}
                opcoes={cargos.map((c) => ({ valor: c.id, rotulo: c.nome }))}
                placeholder={cargos.length ? 'Selecione o cargo...' : 'Nenhum cargo cadastrado'}
                mensagemDeErro={erroVisivel('cargoId')}
                dica={
                  cargos.length ? undefined : (
                    <>Cadastre em <a className="text-primary underline" href="/pessoas/cargos">Pessoas › Cargos</a>.</>
                  )
                }
              />
              {!form.externo && (
                <InputPadrao
                  rotulo="Data de admissão"
                  name="dataAdmissao"
                  type="date"
                  obrigatorio
                  value={form.dataAdmissao}
                  onChange={(e) => set('dataAdmissao', e.target.value)}
                  onBlur={() => tocarCampo('dataAdmissao')}
                  mensagemDeErro={erroVisivel('dataAdmissao')}
                />
              )}
            </div>

            <div className="space-y-1.5" role="group" aria-labelledby="rotulo-empresas">
              <p id="rotulo-empresas" className="text-sm font-medium">
                Empresas<span className="ml-0.5 text-destructive">*</span>
                <span className="ml-2 text-xs font-normal text-muted-foreground">marque uma ou mais</span>
              </p>
              {empresas.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma empresa ativa cadastrada.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {empresas.map((e) => {
                    const marcada = form.empresaIds.includes(e.id)
                    return (
                      <label
                        key={e.id}
                        htmlFor={`empresa-${e.id}`}
                        className={cn(
                          'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm',
                          marcada ? 'border-primary bg-primary/5' : 'border-border'
                        )}
                      >
                        <input
                          id={`empresa-${e.id}`}
                          name="empresaIds"
                          type="checkbox"
                          value={e.id}
                          checked={marcada}
                          onChange={() => alternarEmpresa(e.id)}
                          className="size-4"
                        />
                        {e.name}
                      </label>
                    )
                  })}
                </div>
              )}
              {erroVisivel('empresaIds') && <p className="text-sm text-destructive">{erroVisivel('empresaIds')}</p>}
            </div>

            {!form.externo && (
            <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <InputPadrao
                  rotulo="Contrato de experiência (dias)"
                  name="contratoExperiencia"
                  placeholder="Ex.: 30/60 ou 45/45"
                  value={form.contratoExperiencia}
                  onChange={(e) => set('contratoExperiencia', e.target.value)}
                  onBlur={() => tocarCampo('contratoExperiencia')}
                  mensagemDeErro={erroVisivel('contratoExperiencia')}
                />
                <AtalhosDeValor
                  rotulo="Contratos de experiência comuns"
                  valores={CONTRATOS_EXPERIENCIA_SUGERIDOS}
                  valorAtual={form.contratoExperiencia}
                  aoEscolher={(v) => set('contratoExperiencia', v)}
                  disabled={bloqueado}
                />
                {!contrato.erro && contrato.total > 0 && (
                  <p className="text-xs text-muted-foreground">
                    {contrato.total} dias
                    {fimExperiencia ? ` — experiência até ${dataBr(fimExperiencia)}` : ''}
                  </p>
                )}
              </div>
            <SelectNativo
              rotulo="Jornada (escala de trabalho)"
              name="jornadaId"
              valor={form.jornadaId}
              aoMudar={(v) => set('jornadaId', v)}
              opcoes={jornadas.map((j) => ({ valor: j.id, rotulo: j.nome }))}
              placeholder={jornadas.length ? 'Selecione a jornada...' : 'Nenhuma jornada cadastrada'}
              dica={(() => {
                const j = jornadas.find((x) => x.id === form.jornadaId)
                if (j) return resumoJornada(j)
                if (!jornadas.length) {
                  return <>Cadastre em <a className="text-primary underline" href="/pessoas/jornadas">Pessoas › Jornadas</a>.</>
                }
                return 'Usada no controle de ponto e no contracheque.'
              })()}
            />
            </div>
            <p className="text-xs text-muted-foreground">
              Salário e adicionais vêm da regra de salário do cargo, em{' '}
              <a className="text-primary underline" href="/pessoas/salarios">
                Pessoas › Salários
              </a>
              .
            </p>
            </>
            )}
          </fieldset>

          {!form.externo && (
            <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={bloqueado}>
              <legend className="px-1 text-sm font-semibold">Contas bancárias e PIX</legend>
              <p className="text-xs text-muted-foreground">
                Conta para o salário. Fica no cadastro da pessoa (CPF): se ela também for cliente ou fornecedor, as mesmas contas aparecem lá.
              </p>
              {normalizarCpf(form.cpf).length === 11 ? (
                <ListaDadosBancarios
                  dadosBancarios={contas}
                  aoMudar={(v) => { setContasMudaram(true); setContas(v) }}
                  nomeCadastro={form.nome}
                  documentoCadastro={form.cpf}
                  disabled={bloqueado}
                  mensagemDeErro={tentouSalvar ? erroContas : undefined}
                />
              ) : (
                <p role="status" className="rounded-md border border-amber-500/50 bg-amber-500/5 p-2 text-sm">
                  Preencha o CPF acima para cadastrar as contas: elas ficam guardadas pelo CPF da pessoa.
                </p>
              )}
            </fieldset>
          )}

          {idEmEdicao ? <AvisoPessoaCompartilhada documento={form.cpf} papelAtual="funcionário" /> : null}
          {!form.externo && idEmEdicao && (() => {
            // Resumo só para consulta: declarar e aprovar o trajeto é na tela Pessoas › Vale-transporte.
            const registro = lista.find((f) => f.id === idEmEdicao) as (Funcionario & { optaValeTransporte?: boolean; valeTransporte?: Partial<ValeTransporteFuncionario> | null }) | undefined
            const vt = completarVt(registro?.valeTransporte)
            const situacao = situacaoVt(registro?.optaValeTransporte, vt)
            return (
              <section aria-labelledby="titulo-vt-funcionario" className="space-y-1 rounded-md border border-border p-3 text-sm">
                <h3 id="titulo-vt-funcionario" className="font-semibold">
                  Vale-transporte
                </h3>
                <p className={situacao === 'aguardando' || situacao === 'sem_trajeto' ? 'font-medium text-destructive' : ''}>{ROTULO_SITUACAO_VT[situacao]}</p>
                {situacao !== 'nao_usa' && vt.aprovado && (
                  <p className="text-muted-foreground">
                    Aprovado: {descreverTrajeto(vt.aprovado, linhasVt)}
                    {linhasVt.length > 0 && ` — ${custoDia(vt.aprovado, linhasVt).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} por dia`}
                  </p>
                )}
                <p className="text-xs text-muted-foreground">
                  Para registrar mudança de trajeto ou aprovar:{' '}
                  <a className="text-primary underline" href="/pessoas/vale-transporte">
                    Pessoas › Vale-transporte
                  </a>
                  .
                </p>
              </section>
            )
          })()}

          <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={bloqueado}>
            <legend className="px-1 text-sm font-semibold">Acesso ao sistema</legend>
            <label htmlFor="acesso-habilitado" className="flex cursor-pointer items-start gap-2 text-sm">
              <input
                id="acesso-habilitado"
                name="acessoHabilitado"
                type="checkbox"
                className="mt-0.5 size-4"
                checked={form.acessoHabilitado}
                onChange={(e) => set('acessoHabilitado', e.target.checked)}
              />
              <span>
                Pode entrar no sistema
                <span className="block text-xs text-muted-foreground">
                  O login é o CPF {form.cpf || '(preencha acima)'}. O que a pessoa acessa vem do cargo, mais as exceções abaixo.
                </span>
              </span>
            </label>
            {form.acessoHabilitado && (
              <div className="space-y-3">
                <InputPadrao
                  rotulo={form.temSenha ? 'Nova senha (deixe em branco para manter a atual)' : 'Senha de acesso'}
                  name="senhaNova"
                  type="password"
                  autoComplete="new-password"
                  obrigatorio={!form.temSenha}
                  value={form.senhaNova}
                  onChange={(e) => set('senhaNova', e.target.value)}
                  onBlur={() => tocarCampo('senhaNova')}
                  mensagemDeErro={erroVisivel('senhaNova')}
                  className="sm:w-80"
                />
                {(() => {
                  const cargo = cargos.find((c) => c.id === form.cargoId)
                  if (cargo?.acesso?.administrador) {
                    return <Aviso>O cargo {cargo.nome} é Administrador: acesso total, sem precisar de exceções.</Aviso>
                  }
                  const registroAtual = idEmEdicao ? lista.find((f) => f.id === idEmEdicao) : undefined
                  return (
                    <details className="rounded-md border border-border p-2" open={(registroAtual?.acesso?.excecoes ?? []).length > 0}>
                      <summary className="cursor-pointer text-sm font-medium">
                        Exceções de acesso desta pessoa ({(registroAtual?.acesso?.excecoes ?? []).length}) e histórico
                      </summary>
                      <div className="pt-3">
                        {registroAtual ? (
                          <ExcecoesDaPessoa pessoa={registroAtual} cargo={cargo} podeAlterar={ehAdmin} aoMudar={carregar} />
                        ) : (
                          <p className="text-sm text-muted-foreground">
                            Salve o cadastro primeiro. Depois, abra a pessoa de novo para dar ou tirar acessos em relação ao cargo.
                          </p>
                        )}
                      </div>
                    </details>
                  )
                })()}
                {erroVisivel('paginasExtras') && <p className="text-sm text-destructive">{erroVisivel('paginasExtras')}</p>}
              </div>
            )}
          </fieldset>

          {!form.externo && (
          <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={bloqueado}>
            <legend className="px-1 text-sm font-semibold">Desligamento</legend>
            <p className="text-xs text-muted-foreground">Preencha só quando o funcionário sair da empresa.</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <InputPadrao
                rotulo="Data de desligamento"
                name="dataDesligamento"
                type="date"
                value={form.dataDesligamento}
                onChange={(e) => set('dataDesligamento', e.target.value)}
                onBlur={() => tocarCampo('dataDesligamento')}
                mensagemDeErro={erroVisivel('dataDesligamento')}
              />
              <div className="space-y-1.5" role="radiogroup" aria-labelledby="rotulo-tipo-desligamento">
                <p id="rotulo-tipo-desligamento" className="text-sm font-medium">
                  Tipo do desligamento
                  {form.dataDesligamento && <span className="ml-0.5 text-destructive">*</span>}
                </p>
                <div className="flex flex-col gap-2">
                  {TIPOS_DESLIGAMENTO.map((t) => (
                    <label
                      key={t.valor}
                      htmlFor={`tipo-desligamento-${t.valor}`}
                      className="flex cursor-pointer items-start gap-2 text-sm"
                    >
                      <input
                        id={`tipo-desligamento-${t.valor}`}
                        type="radio"
                        name="tipoDesligamento"
                        value={t.valor}
                        checked={form.tipoDesligamento === t.valor}
                        onChange={() => {
                          tocarCampo('tipoDesligamento')
                          set('tipoDesligamento', t.valor)
                        }}
                        className="mt-0.5 size-4"
                      />
                      <span>
                        {t.rotulo}
                        <span className="block text-xs text-muted-foreground">{t.dica}</span>
                      </span>
                    </label>
                  ))}
                  {form.tipoDesligamento && (
                    <button
                      type="button"
                      className="self-start text-xs text-primary underline"
                      onClick={() => set('tipoDesligamento', '')}
                    >
                      Limpar tipo do desligamento
                    </button>
                  )}
                </div>
                {erroVisivel('tipoDesligamento') && (
                  <p className="text-sm text-destructive">{erroVisivel('tipoDesligamento')}</p>
                )}
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Na data do desligamento o acesso ao sistema é bloqueado sozinho.</p>
          </fieldset>
          )}
        </form>
      </Modal>

      <CardPadrao
        titulo="Funcionários"
        descricao="Funcionários e acessos ao sistema. O funcionário é o usuário: entra pelo CPF, com o acesso do cargo e os extras dele."
        acoes={
          podeCriar && (
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" onClick={() => abrirNovo(true)}>
                + Novo acesso externo
              </Button>
              <BotaoPrimario type="button" onClick={() => abrirNovo(false)}>
                + Novo funcionário
              </BotaoPrimario>
            </div>
          )
        }
      >
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="min-w-[min(16rem,100%)] flex-1">
            <CampoBuscaLista
              nomeCampo="busca-lista-funcionarios"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Buscar por nome, cargo ou CPF..."
            />
          </div>
          <div className="flex gap-1" role="group" aria-label="Filtrar cadastro">
            {([
              ['funcionarios', 'Funcionários'],
              ['externos', 'Externos'],
              ['todos', 'Todos'],
            ] as const).map(([valor, rotulo]) => (
              <button
                key={valor}
                type="button"
                aria-pressed={filtroTipo === valor}
                onClick={() => setFiltroTipo(valor)}
                className={cn(
                  'rounded-md border px-3 py-1.5 text-sm',
                  filtroTipo === valor ? 'border-primary bg-primary/10 font-medium text-primary' : 'border-border hover:bg-accent'
                )}
              >
                {rotulo} ({lista.filter((f) => valor === 'todos' || (valor === 'externos') === !!f.externo).length})
              </button>
            ))}
          </div>
        </div>

        {erroLista && (
          <p role="alert" className="mb-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erroLista}
          </p>
        )}

        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[860px] text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-2 py-2 font-medium">Nome</th>
                <th className="px-2 py-2 font-medium">CPF</th>
                <th className="px-2 py-2 font-medium">Cargo</th>
                <th className="px-2 py-2 font-medium">Empresas</th>
                <th className="px-2 py-2 font-medium">Admissão</th>
                <th className="px-2 py-2 font-medium">Jornada</th>
                <th className="px-2 py-2 font-medium">Situação</th>
                <th className="px-2 py-2 font-medium">Acesso ao sistema</th>
              </tr>
            </thead>
            <tbody>
              {carregando &&
                Array.from({ length: 3 }).map((_, i) => (
                  <tr key={i} className="border-b border-border last:border-0">
                    {Array.from({ length: 8 }).map((__, j) => (
                      <td key={j} className="px-2 py-2">
                        <div className="h-4 animate-pulse rounded bg-muted" />
                      </td>
                    ))}
                  </tr>
                ))}

              {!carregando && filtrados.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-sm text-muted-foreground">
                    {lista.length === 0 ? 'Nenhum funcionário cadastrado.' : 'Nenhum funcionário encontrado.'}
                  </td>
                </tr>
              )}

              {!carregando &&
                filtrados.map((f) => {
                  const situacao = situacaoFuncionario(f, hoje)
                  return (
                    <LinhaTabelaClicavel
                      key={f.id}
                      aoClicar={() => abrirEdicao(f)}
                      ariaLabel={`Abrir funcionário ${f.nome}`}
                    >
                      <td className="min-w-[14rem] px-2 py-2 font-medium">{f.nome}</td>
                      <td className="whitespace-nowrap px-2 py-2 font-mono text-muted-foreground">
                        {f.cpf ? mascaraCpf(normalizarCpf(f.cpf)) : '—'}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">{f.cargo || '—'}</td>
                      <td
                        className="max-w-[11rem] truncate whitespace-nowrap px-2 py-2 text-muted-foreground"
                        title={(f.empresaIds ?? []).map((id) => nomeEmpresa.get(id) ?? id).join(', ')}
                      >
                        {(f.empresaIds ?? []).map((id) => nomeEmpresa.get(id) ?? id).join(', ') || '—'}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">{dataBr(f.dataAdmissao)}</td>
                      <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
                        {jornadas.find((j) => j.id === f.jornadaId)?.nome ?? (f.escalaTrabalho || '—')}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {f.externo ? (
                          <BadgeStatus variante="info">Externo</BadgeStatus>
                        ) : (
                          <>
                            <BadgeStatus variante={situacao === 'desligado' ? 'inativo' : 'ativo'}>
                              {ROTULOS_SITUACAO[situacao]}
                            </BadgeStatus>
                            {situacao === 'desligado' && f.dataDesligamento && (
                              <span className="ml-1 text-xs text-muted-foreground">em {dataBr(f.dataDesligamento)}</span>
                            )}
                            {!f.dataAdmissao && <span className="ml-1 text-xs text-amber-700">cadastro incompleto</span>}
                          </>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2">
                        {(() => {
                          const s = situacaoAcesso(f, hoje)
                          const legado = s === 'sem_cpf' && f.acesso?.loginLegado
                          return (
                            <BadgeStatus variante={s === 'ativo' ? 'sucesso' : s === 'sem_acesso' ? 'inativo' : legado ? 'pendente' : 'reprovado'}>
                              {legado ? `Login antigo: ${f.acesso?.loginLegado}` : ROTULO_SITUACAO_ACESSO[s]}
                            </BadgeStatus>
                          )
                        })()}
                      </td>
                    </LinhaTabelaClicavel>
                  )
                })}
            </tbody>
          </table>
        </div>

        {!carregando && lista.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {filtrados.length} de {lista.length} funcionário{lista.length === 1 ? '' : 's'}
          </p>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaDeFuncionarios() {
  return (
    <ProtegerRota chaveDaPagina="funcionarios">
      <ConteudoDaPaginaDeFuncionarios />
    </ProtegerRota>
  )
}
