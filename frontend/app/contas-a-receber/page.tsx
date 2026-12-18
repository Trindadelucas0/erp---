'use client'

import { useCallback, useEffect, useMemo, useRef, useState, Suspense } from 'react'
import { useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Modal } from '@/components/ui/modal'
import { Abas } from '@/components/ui/abas'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { ComboboxPlanoFinanceiro } from '@/components/contas-a-pagar/combobox-plano-financeiro'
import { mapearPlanoFinanceiroOpcao } from '@/lib/contas-a-pagar'
import { FormularioContaReceber } from '@/components/contas-a-receber/formulario-conta-receber'
import { ComboboxPessoa } from '@/components/pedidos-compra/combobox-pessoa'
import { TelaBaixasContasAReceber } from '@/components/contas-a-receber/tela-baixas-contas-a-receber'
import { TelaHistoricoBaixasContasAReceber } from '@/components/contas-a-receber/tela-historico-baixas-contas-a-receber'
import { ModalConfirmacaoComSenha } from '@/components/compartilhado/modal-confirmacao-com-senha'
import { cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { filtrarAbasPagina, primeiraAbaPermitida } from '@/lib/filtrar-abas-pagina'
import {
  BadgeOrigemContaReceber,
  BadgeStatusContaReceber,
  BadgeTipoContaReceber,
  CelulaVencimentoContaReceber,
} from '@/components/contas-a-receber/badges-conta-receber'
import {
  ContaReceberLista,
  FormContaReceber,
  OPCOES_STATUS_CONTA_RECEBER,
  STATUS_TODOS_COM_CANCELADOS,
  filtrarCanceladosDaLista,
  OPCOES_TIPO_CONTA_RECEBER,
  OPCOES_FORMA_RECEBIMENTO,
  rotuloFormaRecebimento,
  ATALHOS_CONTA_RECEBER,
  SITUACAO_EM_ABERTO,
  TITULOS_POR_PAGINA,
  atalhoAtivo,
  csvContasReceber,
  diaLocalIso,
  filtrosDoAtalho,
  ordenarContasReceber,
  totaisContasReceber,
  type ColunaOrdenacaoContaReceber,
  type OrdenacaoContaReceber,
  type ResumoContasReceber,
  classeLinhaStatusContaReceber,
  contaParaForm,
  diasAteVencimento,
  formContaReceberVazio,
  formParaPayload,
  formatarCodigoContaReceber,
  formatarDataBr,
  formatarMoedaBr,
  rotuloStatusContaReceber,
  tituloVencido,
  validarFormContaReceber,
} from '@/lib/contas-a-receber'

type Opcao = { id: string; nome: string; codigo?: string }

type Filtros = {
  pessoaId: string
  planoFinanceiroId: string
  tipo: string
  status: string
  codigo: string
  numeroDocumento: string
  vencimentoDe: string
  vencimentoAte: string
  valorMin: string
  valorMax: string
  forma: string
  cartaoId: string
}

/** Filtro por cartão só faz sentido com forma "todas" ou de cartão. */
const formaAceitaCartao = (forma: string) => !forma || forma.startsWith('cartao_')

const FILTROS_VAZIOS: Filtros = {
  pessoaId: '',
  planoFinanceiroId: '',
  tipo: '',
  status: '',
  codigo: '',
  numeroDocumento: '',
  vencimentoDe: '',
  vencimentoAte: '',
  valorMin: '',
  valorMax: '',
  forma: '',
  cartaoId: '',
}

const DEBOUNCE_FILTRO_TEXTO_MS = 400

// Colunas da tabela de títulos. O pagador ocupa a sobra e corta o nome com reticências; as
// demais só aparecem quando a tabela tem largura para elas (medida da própria tabela).
const COL_PAGADOR = 'w-full min-w-[9rem] max-w-0 truncate'
const COL_BRUTO = 'hidden @[44rem]:table-cell'
const COL_FORMA = 'hidden @[54rem]:table-cell'
const COL_DOCUMENTO = 'hidden @[64rem]:table-cell'
const COL_RETENCAO = 'hidden @[72rem]:table-cell'

const ABAS_CONTAS_RECEBER = [
  { id: 'titulos', rotulo: 'Títulos' },
  { id: 'baixas', rotulo: 'Baixas' },
  { id: 'recebimentos', rotulo: 'Recebimentos' },
] as const

function ConteudoContasAReceber() {
  const searchParams = useSearchParams()
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')
  const { perfil } = useSessaoDoUsuario()
  const ehAdmin = perfil?.ehAdmin === true

  const [contas, setContas] = useState<ContaReceberLista[]>([])
  const [clientes, setClientes] = useState<Opcao[]>([])
  const [planos, setPlanos] = useState<Opcao[]>([])
  const [cartoes, setCartoes] = useState<{ value: string; label: string }[]>([])
  const [resumo, setResumo] = useState<ResumoContasReceber | null>(null)
  const [ordenacao, setOrdenacao] = useState<OrdenacaoContaReceber | null>(null)
  const [pagina, setPagina] = useState(1)
  const [filtros, setFiltros] = useState<Filtros>(FILTROS_VAZIOS)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const filtrosRef = useRef(filtros)
  const debounceFiltroTextoRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [modalAberto, setModalAberto] = useState(false)
  const [editando, setEditando] = useState<ContaReceberLista | null>(null)
  const [form, setForm] = useState<FormContaReceber>(formContaReceberVazio())
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [confirmExcluirAberto, setConfirmExcluirAberto] = useState(false)

  filtrosRef.current = filtros

  const carregarCatalogos = useCallback(async () => {
    try {
      const [resCli, resPlanos] = await Promise.all([
        clienteHttp.get('/clientes'),
        clienteHttp.get('/planos-financeiros', {
          params: { tipo: 'receita', somenteSubgrupo: 'true' },
        }),
      ])
      setClientes(
        (resCli.data.clientes ?? [])
          .filter((c: { ativo: boolean }) => c.ativo)
          .map((c: { id: string; nome: string }) => ({ id: c.id, nome: c.nome }))
      )
      const listaPlanos = resPlanos.data.planos ?? resPlanos.data ?? []
      setPlanos(
        (Array.isArray(listaPlanos) ? listaPlanos : []).map(mapearPlanoFinanceiroOpcao)
      )
    } catch {
      // catálogos opcionais na tela
    }
    // À parte: quem não vê o cadastro de cartões continua com os outros filtros.
    try {
      const { data } = await clienteHttp.get('/cartoes-pagamento', { params: { incluirInativos: 'true' } })
      setCartoes(
        ((data.cartoes ?? []) as { id: string; nomeExibicao?: string; adquirente?: { nome?: string } | null }[]).map((c) => ({
          value: c.id,
          label: [c.nomeExibicao, c.adquirente?.nome].filter(Boolean).join(' · ') || 'Cartão',
        }))
      )
    } catch {
      // sem a lista de cartões, o filtro por forma de recebimento continua valendo
    }
  }, [])

  const carregar = useCallback(async (f: Filtros = filtros) => {
    setCarregando(true)
    setErro(null)
    try {
      const params: Record<string, string> = {}
      if (f.pessoaId) params.pessoaId = f.pessoaId
      if (f.planoFinanceiroId) params.planoFinanceiroId = f.planoFinanceiroId
      if (f.tipo) params.tipo = f.tipo
      if (f.status === SITUACAO_EM_ABERTO) params.situacao = SITUACAO_EM_ABERTO
      else if (f.status && f.status !== STATUS_TODOS_COM_CANCELADOS) params.status = f.status
      if (f.codigo.trim()) params.codigo = f.codigo.trim()
      if (f.numeroDocumento.trim()) params.numeroDocumento = f.numeroDocumento.trim()
      if (f.vencimentoDe) params.vencimentoDe = f.vencimentoDe
      if (f.vencimentoAte) params.vencimentoAte = f.vencimentoAte
      if (f.valorMin.trim()) params.valorMin = f.valorMin.trim().replace(',', '.')
      if (f.valorMax.trim()) params.valorMax = f.valorMax.trim().replace(',', '.')
      if (f.forma) params.forma = f.forma
      if (f.cartaoId && formaAceitaCartao(f.forma)) params.cartaoId = f.cartaoId

      const { data } = await clienteHttp.get<{ contas: ContaReceberLista[] }>(
        '/contas-a-receber',
        { params }
      )
      setContas(filtrarCanceladosDaLista(data.contas ?? [], f.status))
      setPagina(1)
      // O resumo é da carteira inteira (não segue os filtros): recarrega junto para refletir baixas e edições.
      clienteHttp
        .get<{ resumo: ResumoContasReceber }>('/contas-a-receber/resumo', { params: { hoje: diaLocalIso() } })
        .then((r) => setResumo(r.data.resumo ?? null))
        .catch(() => setResumo(null))
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao listar contas a receber.'))
    } finally {
      setCarregando(false)
    }
  }, [filtros])

  function cancelarDebounceFiltroTexto() {
    if (debounceFiltroTextoRef.current) {
      clearTimeout(debounceFiltroTextoRef.current)
      debounceFiltroTextoRef.current = null
    }
  }

  function atualizarFiltroLocal(patch: Partial<Filtros>) {
    const proximo = { ...filtrosRef.current, ...patch }
    filtrosRef.current = proximo
    setFiltros(proximo)
  }

  function aplicarFiltro(patch: Partial<Filtros>) {
    cancelarDebounceFiltroTexto()
    const proximo = { ...filtrosRef.current, ...patch }
    filtrosRef.current = proximo
    setFiltros(proximo)
    void carregar(proximo)
  }

  function agendarFiltroTexto(patch: Partial<Filtros>) {
    const proximo = { ...filtrosRef.current, ...patch }
    filtrosRef.current = proximo
    setFiltros(proximo)
    cancelarDebounceFiltroTexto()
    debounceFiltroTextoRef.current = setTimeout(() => {
      debounceFiltroTextoRef.current = null
      void carregar(proximo)
    }, DEBOUNCE_FILTRO_TEXTO_MS)
  }

  function limparFiltros() {
    cancelarDebounceFiltroTexto()
    filtrosRef.current = FILTROS_VAZIOS
    setFiltros(FILTROS_VAZIOS)
    void carregar(FILTROS_VAZIOS)
  }

  useEffect(() => {
    return () => cancelarDebounceFiltroTexto()
  }, [])

  useEffect(() => {
    void carregarCatalogos()
    const vencimentoDe = searchParams.get('vencimentoDe')?.trim() || ''
    const vencimentoAte = searchParams.get('vencimentoAte')?.trim() || ''
    const iniciais =
      vencimentoDe || vencimentoAte
        ? { ...FILTROS_VAZIOS, vencimentoDe, vencimentoAte }
        : FILTROS_VAZIOS
    cancelarDebounceFiltroTexto()
    filtrosRef.current = iniciais
    setFiltros(iniciais)
    void carregar(iniciais)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carregarCatalogos, searchParams])

  function abrirNovo() {
    setEditando(null)
    setForm(formContaReceberVazio())
    setErroForm(null)
    setModalAberto(true)
  }

  function abrirEdicao(conta: ContaReceberLista) {
    setEditando(conta)
    setForm(contaParaForm(conta))
    setErroForm(null)
    setModalAberto(true)
  }

  function fecharModal() {
    if (salvando || excluindo) return
    setModalAberto(false)
    setEditando(null)
    setErroForm(null)
    setConfirmExcluirAberto(false)
  }

  async function gravar() {
    const msg = validarFormContaReceber(form)
    if (msg) {
      setErroForm(msg)
      return
    }
    setSalvando(true)
    setErroForm(null)
    try {
      const payload = formParaPayload(form)
      if (editando) {
        await clienteHttp.put(`/contas-a-receber/${editando.id}`, payload)
        setModalAberto(false)
        setEditando(null)
        await carregar()
      } else {
        const { data } = await clienteHttp.post<{ conta: ContaReceberLista }>(
          '/contas-a-receber',
          payload
        )
        const criada = data.conta
        setEditando(criada)
        setForm(contaParaForm(criada))
        await carregar()
      }
    } catch (e) {
      setErroForm(extrairMensagemApi(e, 'Não foi possível gravar a conta a receber.'))
    } finally {
      setSalvando(false)
    }
  }

  async function confirmarExclusaoTitulo(tokenConfirmacao: string) {
    if (!editando || !ehAdmin) return
    setExcluindo(true)
    setErroForm(null)
    try {
      await clienteHttp.delete(`/contas-a-receber/${editando.id}`, cabecalhoConfirmacao(tokenConfirmacao))
    } catch (e) {
      setExcluindo(false)
      throw new Error(extrairMensagemApi(e, 'Não foi possível excluir.'))
    }
    setExcluindo(false)
    setConfirmExcluirAberto(false)
    setModalAberto(false)
    setEditando(null)
    await carregar()
  }

  const somenteLeitura = Boolean(
    editando && (editando.status !== 'aberto' || editando.origem !== 'manual')
  )
  const podeExcluirTitulo = Boolean(ehAdmin && editando && !somenteLeitura)
  const [aba, setAba] = useState('titulos')
  const [tokenHistorico, setTokenHistorico] = useState(0)

  const abasVisiveis = useMemo(
    () => filtrarAbasPagina(perfil, 'contas-a-receber', [...ABAS_CONTAS_RECEBER]),
    [perfil]
  )

  useEffect(() => {
    if (abasVisiveis.length === 0) return
    if (!abasVisiveis.some((item) => item.id === aba)) {
      setAba(
        primeiraAbaPermitida(perfil, 'contas-a-receber', [...ABAS_CONTAS_RECEBER], 'titulos')
      )
    }
  }, [abasVisiveis, aba, perfil])

  const contasOrdenadas = useMemo(() => ordenarContasReceber(contas, ordenacao), [contas, ordenacao])
  const totais = useMemo(() => totaisContasReceber(contas), [contas])
  const totalPaginas = Math.max(1, Math.ceil(contasOrdenadas.length / TITULOS_POR_PAGINA))
  const paginaAtual = Math.min(pagina, totalPaginas)
  const inicioPagina = (paginaAtual - 1) * TITULOS_POR_PAGINA
  const contasDaPagina = contasOrdenadas.slice(inicioPagina, inicioPagina + TITULOS_POR_PAGINA)
  const atalhoSelecionado = atalhoAtivo(filtros)

  function ordenarPor(coluna: ColunaOrdenacaoContaReceber) {
    setPagina(1)
    setOrdenacao((atual) =>
      atual?.coluna !== coluna
        ? { coluna, sentido: 'asc' }
        : atual.sentido === 'asc'
          ? { coluna, sentido: 'desc' }
          : null
    )
  }

  function cabecalhoOrdenavel(coluna: ColunaOrdenacaoContaReceber, rotulo: string, aDireita = false, classe = '') {
    const ativa = ordenacao?.coluna === coluna ? ordenacao.sentido : null
    return (
      <th
        className={`whitespace-nowrap px-3 py-2 font-medium ${aDireita ? 'text-right' : ''} ${classe}`}
        aria-sort={ativa === 'asc' ? 'ascending' : ativa === 'desc' ? 'descending' : 'none'}
      >
        <button
          type="button"
          name={`ordenar-${coluna}`}
          className={`rounded py-1 font-medium hover:text-foreground focus-visible:outline focus-visible:outline-2 ${ativa ? 'text-foreground' : ''}`}
          title={`Ordenar por ${rotulo}`}
          onClick={() => ordenarPor(coluna)}
        >
          {rotulo}
          <span className="ml-1 text-xs" aria-hidden="true">{ativa === 'asc' ? '▲' : ativa === 'desc' ? '▼' : '↕'}</span>
          {ativa ? <span className="sr-only">{ativa === 'asc' ? ', ordem crescente' : ', ordem decrescente'}</span> : null}
        </button>
      </th>
    )
  }

  function exportarPlanilha() {
    // BOM: o Excel abre os acentos certos.
    const blob = new Blob(['\uFEFF', csvContasReceber(contasOrdenadas)], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `contas-a-receber-${diaLocalIso()}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  function aoMudarAba(nova: string) {
    setAba(nova)
    if (nova === 'titulos') {
      void carregar(filtros)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <CardPadrao titulo="Contas a Receber" className="min-w-0">
        <Abas
          className="mb-4"
          abaAtiva={aba}
          aoMudar={aoMudarAba}
          abas={abasVisiveis}
        />

        {aba === 'baixas' ? (
          <TelaBaixasContasAReceber
            clientes={clientes}
            planos={planos}
            aoBaixar={() => {
              void carregar(filtros)
              setTokenHistorico((t) => t + 1)
            }}
          />
        ) : aba === 'recebimentos' ? (
          <TelaHistoricoBaixasContasAReceber recarregarToken={tokenHistorico} />
        ) : (
          <>
            {podeCriar && (
              <div className="mb-3 flex flex-wrap gap-2">
                <Button type="button" onClick={abrirNovo}>
                  Novo título
                </Button>
              </div>
            )}

            <p className="mb-3 text-sm text-muted-foreground">
              Cadastro e visualização de títulos a receber (Duplicata ou Crédito). Use a aba{' '}
              <strong>Baixas</strong> para receber um ou vários de uma vez.
            </p>

        {resumo && (
          <dl className="mb-4 grid min-w-0 grid-cols-2 gap-3 xl:grid-cols-4" aria-label="Resumo da carteira a receber">
            {(
              [
                ['aReceber', 'A receber (saldo)', ''],
                ['vencido', 'Vencido', resumo.vencido.quantidade > 0 ? 'border-destructive/40 text-destructive' : ''],
                ['venceEm30Dias', 'Vence em 30 dias', ''],
                ['recebidoNoMes', 'Recebido no mês', ''],
              ] as const
            ).map(([chave, rotulo, classe]) => (
              <div key={chave} className={`min-w-0 rounded-md border bg-muted/30 px-3 py-2 ${classe}`}>
                <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                <dd className="text-lg font-semibold tabular-nums">{formatarMoedaBr(resumo[chave].valor)}</dd>
                <dd className="text-xs text-muted-foreground">
                  {resumo[chave].quantidade}{' '}
                  {chave === 'recebidoNoMes'
                    ? resumo[chave].quantidade === 1 ? 'recebimento' : 'recebimentos'
                    : resumo[chave].quantidade === 1 ? 'título' : 'títulos'}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mb-3 flex min-w-0 flex-wrap items-center gap-2" role="group" aria-label="Atalhos de filtro">
          <span className="text-sm font-semibold">Atalhos:</span>
          {ATALHOS_CONTA_RECEBER.map((atalho) => {
            const ativo = atalhoSelecionado === atalho.id
            return (
              <Button
                key={atalho.id}
                type="button"
                name={`atalho-${atalho.id}`}
                size="sm"
                variant={ativo ? 'default' : 'outline'}
                aria-pressed={ativo}
                onClick={() =>
                  aplicarFiltro(ativo ? { status: '', vencimentoDe: '', vencimentoAte: '' } : filtrosDoAtalho(atalho.id))
                }
              >
                {atalho.rotulo}
                {ativo ? ' (ativo)' : ''}
              </Button>
            )
          })}
        </div>

        <div className="mb-4 grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="min-w-0">
            <ComboboxPessoa
              rotulo="Cliente"
              pessoas={clientes}
              valor={filtros.pessoaId}
              aoMudar={(pessoaId) => atualizarFiltroLocal({ pessoaId })}
              aoConfirmar={(pessoaId) => aplicarFiltro({ pessoaId })}
              permitirVazio
              rotuloVazio="Todos"
              placeholder="Digite para buscar..."
            />
          </div>
          <div className="min-w-0">
            <ComboboxPlanoFinanceiro
              rotulo="Plano financeiro"
              planos={planos}
              valor={filtros.planoFinanceiroId}
              aoMudar={(planoFinanceiroId) => atualizarFiltroLocal({ planoFinanceiroId })}
              aoConfirmar={(planoFinanceiroId) => aplicarFiltro({ planoFinanceiroId })}
              permitirVazio
              rotuloVazio="Todos"
              placeholder="Digite código ou nome..."
            />
          </div>
          <div className="min-w-0">
            <SelectPadrao
              rotulo="Tipo"
              valor={filtros.tipo}
              aoMudar={(tipo) => aplicarFiltro({ tipo })}
              opcoes={[{ value: '', label: 'Todos' }, ...OPCOES_TIPO_CONTA_RECEBER]}
            />
          </div>
          <div className="min-w-0">
            <SelectPadrao
              rotulo="Status"
              valor={filtros.status}
              aoMudar={(status) => aplicarFiltro({ status })}
              opcoes={OPCOES_STATUS_CONTA_RECEBER}
            />
          </div>
          <div className="min-w-0">
            <SelectPadrao
              id="filtro-forma-recebimento"
              rotulo="Forma de recebimento"
              valor={filtros.forma}
              aoMudar={(forma) =>
                aplicarFiltro(formaAceitaCartao(forma) ? { forma } : { forma, cartaoId: '' })
              }
              opcoes={OPCOES_FORMA_RECEBIMENTO.filter((o) => o.value)}
              placeholder="Todas"
            />
          </div>
          <div className="min-w-0">
            <SelectPadrao
              id="filtro-cartao"
              rotulo="Cartão / adquirente"
              valor={filtros.cartaoId}
              aoMudar={(cartaoId) => aplicarFiltro({ cartaoId })}
              opcoes={cartoes}
              placeholder={formaAceitaCartao(filtros.forma) ? 'Todos' : 'Só para forma de cartão'}
              disabled={!formaAceitaCartao(filtros.forma)}
            />
          </div>
          <div className="min-w-0">
            <InputPadrao
              rotulo="Código"
              value={filtros.codigo}
              onChange={(e) => agendarFiltroTexto({ codigo: e.target.value })}
            />
          </div>
          <div className="min-w-0">
            <InputPadrao
              rotulo="Documento"
              value={filtros.numeroDocumento}
              onChange={(e) => agendarFiltroTexto({ numeroDocumento: e.target.value })}
            />
          </div>
          <div className="min-w-0">
            <InputPadrao
              rotulo="Vencimento de"
              type="date"
              value={filtros.vencimentoDe}
              onChange={(e) => aplicarFiltro({ vencimentoDe: e.target.value })}
            />
          </div>
          <div className="min-w-0">
            <InputPadrao
              rotulo="Vencimento até"
              type="date"
              value={filtros.vencimentoAte}
              onChange={(e) => aplicarFiltro({ vencimentoAte: e.target.value })}
            />
          </div>
          <div className="flex min-w-0 items-end">
            <Button type="button" variant="outline" onClick={limparFiltros}>
              Limpar
            </Button>
          </div>
        </div>

        {erro && (
          <p className="mb-3 text-sm text-destructive" role="alert">
            {erro}
          </p>
        )}

        {/* Só as colunas principais, numa linha cada: o que não couber na largura some da tabela
            (o título aberto mostra tudo) em vez de quebrar linha ou criar barra de rolagem. */}
        <div className="@container min-w-0 overflow-x-auto rounded-md border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted/50 text-muted-foreground">
              <tr>
                {cabecalhoOrdenavel('codigo', 'Código')}
                {cabecalhoOrdenavel('vencimento', 'Vencimento')}
                {cabecalhoOrdenavel('pessoa', 'Pagador / cliente', false, COL_PAGADOR)}
                {cabecalhoOrdenavel('numeroDocumento', 'Documento', false, COL_DOCUMENTO)}
                {cabecalhoOrdenavel('forma', 'Forma', false, COL_FORMA)}
                {cabecalhoOrdenavel('valorTotal', 'Bruto', true, COL_BRUTO)}
                {cabecalhoOrdenavel('valorDesconto', 'Retenção', true, COL_RETENCAO)}
                {cabecalhoOrdenavel('saldo', 'Saldo', true)}
                {cabecalhoOrdenavel('status', 'Status')}
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <LinhasSkeletonTabela colunas={4} linhas={6} />
              ) : contas.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">
                    Nenhum título encontrado.
                  </td>
                </tr>
              ) : (
                contasDaPagina.map((conta) => {
                  const vencido = tituloVencido(conta.status, conta.vencimento)
                  const dias = diasAteVencimento(conta.vencimento)
                  const saldo = conta.saldoDevedor ?? conta.valorTotal
                  const pagador = [conta.pessoa?.nome ?? '—', conta.cartao?.clienteNome].filter(Boolean).join(' · ')
                  const forma = rotuloFormaRecebimento(conta.formaRecebimento)
                  const detalheForma = conta.cartao
                    ? [
                        forma,
                        conta.cartao.nome,
                        conta.cartao.totalParcelas
                          ? `parcela ${conta.cartao.parcela ?? 1}/${conta.cartao.totalParcelas}`
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : forma
                  return (
                  <tr
                    key={conta.id}
                    className={`cursor-pointer whitespace-nowrap border-t ${classeLinhaStatusContaReceber(conta.status, vencido)}`}
                    onClick={() => abrirEdicao(conta)}
                  >
                    <td className="px-3 py-2 font-medium">
                      <button
                        type="button"
                        name="abrir-titulo"
                        className="rounded px-1 py-1 text-left underline decoration-dotted underline-offset-2 hover:text-primary focus-visible:outline focus-visible:outline-2"
                        aria-label={`Abrir título ${conta.codigoExibicao ?? formatarCodigoContaReceber(conta.codigo)}`}
                        onClick={(e) => {
                          e.stopPropagation()
                          abrirEdicao(conta)
                        }}
                      >
                        {conta.codigoExibicao ?? formatarCodigoContaReceber(conta.codigo)}
                      </button>
                    </td>
                    <td className="px-3 py-2">
                      <CelulaVencimentoContaReceber
                        status={conta.status}
                        vencimento={conta.vencimento}
                        dataFormatada={formatarDataBr(conta.vencimento)}
                        dias={dias}
                      />
                    </td>
                    <td className={`px-3 py-2 ${COL_PAGADOR}`} title={pagador}>
                      {pagador}
                    </td>
                    <td className={`px-3 py-2 ${COL_DOCUMENTO}`}>
                      <span className="block max-w-[9rem] truncate" title={conta.numeroDocumento || undefined}>
                        {conta.numeroDocumento || '—'}
                      </span>
                    </td>
                    <td className={`px-3 py-2 ${COL_FORMA}`} title={detalheForma}>
                      {forma}
                    </td>
                    <td className={`px-3 py-2 text-right tabular-nums ${COL_BRUTO}`}>{formatarMoedaBr(conta.valorTotal)}</td>
                    <td className={`px-3 py-2 text-right tabular-nums text-muted-foreground ${COL_RETENCAO}`}>
                      {Number(conta.valorDesconto) > 0 ? formatarMoedaBr(conta.valorDesconto) : '—'}
                    </td>
                    <td className="px-3 py-2 text-right font-medium tabular-nums">
                      <span className={saldo <= 0.009 ? 'text-emerald-700' : undefined}>
                        {formatarMoedaBr(saldo)}
                      </span>
                    </td>
                    <td className="px-3 py-2">
                      <BadgeStatusContaReceber status={conta.status} />
                    </td>
                  </tr>
                  )
                })
              )}
            </tbody>
            {!carregando && contas.length > 0 && (
              <tfoot className="whitespace-nowrap border-t-2 bg-muted/50 font-semibold">
                <tr>
                  <td colSpan={2} className="px-3 py-2">
                    Total · {totais.quantidade} {totais.quantidade === 1 ? 'título' : 'títulos'}
                  </td>
                  <td className={`px-3 py-2 font-normal text-muted-foreground ${COL_PAGADOR}`}>
                    {totais.quantidade !== contas.length ? 'Cancelados não somam' : ''}
                  </td>
                  <td className={COL_DOCUMENTO} />
                  <td className={COL_FORMA} />
                  <td className={`px-3 py-2 text-right tabular-nums ${COL_BRUTO}`}>{formatarMoedaBr(totais.bruto)}</td>
                  <td className={`px-3 py-2 text-right tabular-nums ${COL_RETENCAO}`}>{formatarMoedaBr(totais.retencao)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatarMoedaBr(totais.saldo)}</td>
                  <td />
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {!carregando && contas.length > 0 && (
          <div className="mt-3 flex min-w-0 flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-muted-foreground" aria-live="polite">
              Mostrando {inicioPagina + 1} a {inicioPagina + contasDaPagina.length} de {contasOrdenadas.length} — página{' '}
              {paginaAtual} de {totalPaginas}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" name="exportar-planilha" variant="outline" onClick={exportarPlanilha}>
                Exportar planilha (CSV)
              </Button>
              {totalPaginas > 1 && (
                <>
                  <Button
                    type="button"
                    name="pagina-anterior"
                    variant="outline"
                    disabled={paginaAtual <= 1}
                    onClick={() => setPagina(paginaAtual - 1)}
                  >
                    Página anterior
                  </Button>
                  <Button
                    type="button"
                    name="proxima-pagina"
                    variant="outline"
                    disabled={paginaAtual >= totalPaginas}
                    onClick={() => setPagina(paginaAtual + 1)}
                  >
                    Próxima página
                  </Button>
                </>
              )}
            </div>
          </div>
        )}
          </>
        )}
      </CardPadrao>

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={editando ? `Título ${formatarCodigoContaReceber(editando.codigo)}` : 'Novo título'}
        descricao={
          editando
            ? `${rotuloStatusContaReceber(editando.status)}${
                somenteLeitura ? ' — somente leitura' : ''
              }`
            : 'Preencha os dados e grave. O código do sistema é gerado automaticamente.'
        }
        cabecalhoExtra={
          editando ? (
            <div className="mt-2 space-y-2">
              <div className="flex flex-wrap gap-2">
                <BadgeStatusContaReceber status={editando.status} />
                <BadgeTipoContaReceber tipo={editando.tipo} />
                <BadgeOrigemContaReceber origem={editando.origem} />
              </div>
              <p className="text-sm text-muted-foreground">
                Forma de recebimento: {rotuloFormaRecebimento(editando.formaRecebimento)}
                {editando.cartao
                  ? ` — ${[
                      editando.cartao.nome,
                      editando.cartao.totalParcelas
                        ? `parcela ${editando.cartao.parcela ?? 1} de ${editando.cartao.totalParcelas}`
                        : null,
                      editando.cartao.taxaPercentual != null
                        ? `taxa ${String(editando.cartao.taxaPercentual).replace('.', ',')}%`
                        : null,
                      editando.cartao.prazoDias != null ? `prazo ${editando.cartao.prazoDias} dias` : null,
                      editando.cartao.valorBruto != null
                        ? `bruto ${formatarMoedaBr(editando.cartao.valorBruto)}`
                        : null,
                      editando.cartao.valorRetido != null
                        ? `retido ${formatarMoedaBr(editando.cartao.valorRetido)}`
                        : null,
                      editando.cartao.clienteNome ? `cliente ${editando.cartao.clienteNome}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}`
                  : ''}
              </p>
            </div>
          ) : undefined
        }
        largura="3xl"
        alturaMinimaConteudo="md"
        rodape={
          <div className="flex flex-wrap justify-between gap-2">
            <div>
              {podeExcluirTitulo && (
                <Button
                  type="button"
                  variant="destructive"
                  disabled={salvando || excluindo}
                  onClick={() => setConfirmExcluirAberto(true)}
                >
                  {excluindo ? 'Excluindo…' : 'Excluir'}
                </Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={fecharModal} disabled={salvando || excluindo}>
                Fechar
              </Button>
              {!somenteLeitura && ((editando && podeEditar) || (!editando && podeCriar)) && (
                <Button type="button" disabled={salvando || excluindo} onClick={() => void gravar()}>
                  {salvando ? 'Gravando…' : 'Gravar'}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <FormularioContaReceber
          form={form}
          aoMudar={setForm}
          clientes={clientes}
          planos={planos}
          codigoExibicao={
            editando
              ? editando.codigoExibicao ?? formatarCodigoContaReceber(editando.codigo)
              : null
          }
          somenteLeitura={somenteLeitura || (!podeEditar && Boolean(editando))}
          anexosSomenteLeitura={
            !podeEditar || Boolean(editando && editando.status === 'cancelado')
          }
          erro={erroForm}
          contaId={editando?.id ?? null}
        />
      </Modal>

      <ModalConfirmacaoComSenha
        aberto={confirmExcluirAberto}
        titulo="Excluir título?"
        mensagem={`Excluir o título ${
          editando ? editando.codigoExibicao ?? formatarCodigoContaReceber(editando.codigo) : ''
        } não pode ser desfeito. Digite sua senha para confirmar.`}
        aoCancelar={() => {
          if (!excluindo) setConfirmExcluirAberto(false)
        }}
        aoConfirmar={confirmarExclusaoTitulo}
        ocupado={excluindo}
      />
    </div>
  )
}

export default function PaginaContasAReceber() {
  return (
    <ProtegerRota chaveDaPagina="contas-a-receber">
      <Suspense
        fallback={
          <p className="text-sm text-muted-foreground">Carregando Contas a Receber…</p>
        }
      >
        <ConteudoContasAReceber />
      </Suspense>
    </ProtegerRota>
  )
}
