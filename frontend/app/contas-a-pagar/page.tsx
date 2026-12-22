'use client'

import { lerNumeroBr } from '@/lib/numero-brasileiro'
import { Fragment, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { Label } from '@/components/ui/label'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import { ComboboxPlanoFinanceiro } from '@/components/contas-a-pagar/combobox-plano-financeiro'
import { ComboboxPessoa } from '@/components/pedidos-compra/combobox-pessoa'
import { FormularioContaPagar, type RepeticaoDoForm } from '@/components/contas-a-pagar/formulario-conta-pagar'
import { COR_DO_GRUPO, ReguaVencimentos } from '@/components/contas-a-pagar/regua-vencimentos'
import { FichaContaPagar, pagamentosDaConta, type PagamentoDaFicha } from '@/components/contas-a-pagar/ficha-conta-pagar'
import { ModalPagarContas } from '@/components/contas-a-pagar/modal-pagar-contas'
import { ModalConfirmacaoComSenha } from '@/components/compartilhado/modal-confirmacao-com-senha'
import { cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { filtrarAbasPagina } from '@/lib/filtrar-abas-pagina'
import { type ContaEmpresaLista, rotuloOpcaoContaEmpresa } from '@/lib/contas-empresa'
import { hojeLocal } from '@/lib/logistica'
import { cn } from '@/lib/utils'
import {
  type ContaPagarLista,
  type FormContaPagar,
  type GrupoVencimento,
  GRUPOS_VENCIMENTO,
  MAXIMO_DE_REPETICOES,
  contaEditavel,
  contaEmAberto,
  contaParaForm,
  contaPassaNaBusca,
  csvContasPagar,
  dataCivilDoIso,
  diasDoVencimento,
  formContaPagarVazio,
  formParaPayload,
  formatarDataBr,
  formatarMoedaBr,
  grupoDoVencimento,
  mapearPlanoFinanceiroOpcao,
  reguaDeVencimentos,
  saldoDaConta,
  textoDoPrazo,
  validarFormContaPagar,
} from '@/lib/contas-a-pagar'

type Opcao = { id: string; nome: string; codigo?: string }
type Situacao = 'aberta' | 'paga' | 'todas'
type Coluna = 'vencimento' | 'fornecedor' | 'valor'
type FiltrosExtras = { pessoaId: string; planoFinanceiroId: string; tipo: string; origem: string; vencimentoDe: string; vencimentoAte: string; nfeRecebidaId: string }

const EXTRAS_VAZIOS: FiltrosExtras = { pessoaId: '', planoFinanceiroId: '', tipo: '', origem: '', vencimentoDe: '', vencimentoAte: '', nfeRecebidaId: '' }
/** As três áreas que o cadastro de cargos libera em separado (antes eram abas). */
const AREAS = [{ id: 'titulos' }, { id: 'baixas' }, { id: 'pagamentos' }]
const GRUPOS_DA_LISTA = [...GRUPOS_VENCIMENTO, { id: 'pagas', nome: 'Pagas' }, { id: 'canceladas', nome: 'Canceladas' }] as const
const SITUACOES: { id: Situacao; rotulo: string }[] = [{ id: 'aberta', rotulo: 'A pagar' }, { id: 'paga', rotulo: 'Pagas' }, { id: 'todas', rotulo: 'Todas' }]
const LINHAS_POR_VEZ = 100
const REPETICAO_UNICA: RepeticaoDoForm = { tipo: 'unica', quantidade: '2' }

const contagem = (n: number) => `${n} ${n === 1 ? 'conta' : 'contas'}`
const valorDaLinha = (c: ContaPagarLista) => (contaEmAberto(c) ? saldoDaConta(c) : Number(c.valorLiquido ?? c.valorTotal) || 0)
const somar = (lista: ContaPagarLista[]) => lista.reduce((s, c) => s + Math.round(valorDaLinha(c) * 100), 0) / 100
const numeroDoTexto = (texto: string) => lerNumeroBr(texto) ?? 0

function ConteudoContasAPagar() {
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')
  const { perfil } = useSessaoDoUsuario()
  const ehAdmin = perfil?.ehAdmin === true
  const areas = useMemo(() => filtrarAbasPagina(perfil, 'contas-a-pagar', AREAS).map((a) => a.id), [perfil])
  const podePagar = podeEditar && areas.includes('baixas')
  const podeEstornar = podeEditar && areas.includes('pagamentos')
  const searchParams = useSearchParams()
  const hoje = hojeLocal()

  const [contas, setContas] = useState<ContaPagarLista[]>([])
  const [fornecedores, setFornecedores] = useState<Opcao[]>([])
  const [planos, setPlanos] = useState<Opcao[]>([])
  const [contasEmpresa, setContasEmpresa] = useState<ContaEmpresaLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [mensagem, setMensagem] = useState<string | null>(null)

  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState<Situacao>('aberta')
  const [grupo, setGrupo] = useState<GrupoVencimento | ''>('')
  const [extras, setExtras] = useState<FiltrosExtras>(EXTRAS_VAZIOS)
  const [filtrosAbertos, setFiltrosAbertos] = useState(false)
  const [ordem, setOrdem] = useState<{ coluna: Coluna; crescente: boolean }>({ coluna: 'vencimento', crescente: true })
  const [limite, setLimite] = useState(LINHAS_POR_VEZ)

  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [contaEmpresaId, setContaEmpresaId] = useState('')
  const [pagoEm, setPagoEm] = useState(hoje)
  const [aPagar, setAPagar] = useState<ContaPagarLista[] | null>(null)

  const [fichaId, setFichaId] = useState<string | null>(null)
  const [estorno, setEstorno] = useState<{ conta: ContaPagarLista; pagamento: PagamentoDaFicha } | null>(null)
  const [estornando, setEstornando] = useState(false)

  const [modalAberto, setModalAberto] = useState(false)
  const [editando, setEditando] = useState<ContaPagarLista | null>(null)
  const [form, setForm] = useState<FormContaPagar>(formContaPagarVazio())
  const [repeticao, setRepeticao] = useState<RepeticaoDoForm>(REPETICAO_UNICA)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [criadaAgoraId, setCriadaAgoraId] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [confirmExcluirAberto, setConfirmExcluirAberto] = useState(false)

  const carregar = useCallback(async () => {
    setErro(null)
    try {
      const { data } = await clienteHttp.get<{ contas: ContaPagarLista[] }>('/contas-a-pagar')
      const lista = data.contas ?? []
      setContas(lista)
      // Conta que deixou de estar em aberto sai da seleção.
      setMarcadas((atual) => {
        const abertas = new Set(lista.filter(contaEmAberto).map((c) => c.id))
        const proximas = new Set([...atual].filter((id) => abertas.has(id)))
        return proximas.size === atual.size ? atual : proximas
      })
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao listar as contas a pagar.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
    void (async () => {
      const [resForn, resPlanos, resContas] = await Promise.allSettled([
        clienteHttp.get('/fornecedores'),
        clienteHttp.get('/planos-financeiros', { params: { tipo: 'despesa', somenteSubgrupo: 'true' } }),
        clienteHttp.get<{ contas: ContaEmpresaLista[] }>('/contas', { params: { somenteAtivos: true } }),
      ])
      if (resForn.status === 'fulfilled') {
        setFornecedores((resForn.value.data.fornecedores ?? []).filter((f: { ativo: boolean }) => f.ativo).map((f: { id: string; nome: string }) => ({ id: f.id, nome: f.nome })))
      }
      if (resPlanos.status === 'fulfilled') {
        const lista = resPlanos.value.data.planos ?? resPlanos.value.data ?? []
        setPlanos((Array.isArray(lista) ? lista : []).map(mapearPlanoFinanceiroOpcao))
      }
      if (resContas.status === 'fulfilled') {
        const lista = resContas.value.data.contas ?? []
        setContasEmpresa(lista)
        if (lista.length === 1) setContaEmpresaId(lista[0].id)
      }
    })()
  }, [carregar])

  // Quem chega por um atalho (nota de entrada, painel) já vem com o filtro aplicado.
  useEffect(() => {
    const doLink: FiltrosExtras = {
      ...EXTRAS_VAZIOS,
      nfeRecebidaId: searchParams.get('nfeRecebidaId')?.trim() || '',
      origem: searchParams.get('origem')?.trim() || '',
      vencimentoDe: searchParams.get('vencimentoDe')?.trim() || '',
      vencimentoAte: searchParams.get('vencimentoAte')?.trim() || '',
    }
    if (!Object.values(doLink).some(Boolean)) return
    setExtras(doLink)
    setFiltrosAbertos(true)
    if (doLink.nfeRecebidaId) setSituacao('todas')
  }, [searchParams])

  // ─── O que aparece na lista ────────────────────────────────────────────────

  const comExtras = useMemo(
    () =>
      contas.filter((c) => {
        if (extras.pessoaId && c.pessoaId !== extras.pessoaId) return false
        if (extras.planoFinanceiroId && c.planoFinanceiroId !== extras.planoFinanceiroId) return false
        if (extras.tipo && c.tipo !== extras.tipo) return false
        if (extras.origem && c.origem !== extras.origem) return false
        if (extras.nfeRecebidaId && c.nfeRecebidaId !== extras.nfeRecebidaId) return false
        const vencimento = dataCivilDoIso(c.vencimento) ?? ''
        if (extras.vencimentoDe && !(vencimento && vencimento >= extras.vencimentoDe)) return false
        if (extras.vencimentoAte && !(vencimento && vencimento <= extras.vencimentoAte)) return false
        return true
      }),
    [contas, extras]
  )
  const qtdExtras = Object.values(extras).filter(Boolean).length
  const regua = useMemo(() => reguaDeVencimentos(comExtras, hoje), [comExtras, hoje])

  const grupoDaConta = useCallback(
    (c: ContaPagarLista) => (c.status === 'pago' ? 'pagas' : c.status === 'cancelado' ? 'canceladas' : grupoDoVencimento(c.vencimento, hoje)),
    [hoje]
  )

  const visiveis = useMemo(() => {
    const lista = comExtras.filter((c) => {
      if (situacao === 'aberta' && !contaEmAberto(c)) return false
      if (situacao === 'paga' && c.status !== 'pago') return false
      if (grupo && grupoDaConta(c) !== grupo) return false
      return contaPassaNaBusca(c, busca)
    })
    const sinal = ordem.crescente ? 1 : -1
    const chave = (c: ContaPagarLista): string | number =>
      ordem.coluna === 'valor' ? valorDaLinha(c) : ordem.coluna === 'fornecedor' ? (c.pessoa?.nome ?? '').toLowerCase() : dataCivilDoIso(c.vencimento) ?? '9999-99-99'
    return lista.sort((a, b) => {
      const [x, y] = [chave(a), chave(b)]
      return (x < y ? -1 : x > y ? 1 : String(a.codigo).localeCompare(String(b.codigo))) * sinal
    })
  }, [comExtras, situacao, grupo, busca, ordem, grupoDaConta])

  const blocos = useMemo(() => {
    let restam = limite
    return GRUPOS_DA_LISTA.map((g) => {
      const todas = visiveis.filter((c) => grupoDaConta(c) === g.id)
      const mostradas = todas.slice(0, Math.max(0, restam))
      restam -= mostradas.length
      return { ...g, todas, mostradas }
    }).filter((b) => b.todas.length > 0 && b.mostradas.length > 0)
  }, [visiveis, limite, grupoDaConta])

  const selecionaveis = useMemo(() => visiveis.filter(contaEmAberto), [visiveis])
  const selecionadas = useMemo(() => contas.filter((c) => marcadas.has(c.id) && contaEmAberto(c)), [contas, marcadas])
  const todasMarcadas = selecionaveis.length > 0 && selecionaveis.every((c) => marcadas.has(c.id))
  const temFiltro = !!busca.trim() || !!grupo || qtdExtras > 0
  const ficha = fichaId ? contas.find((c) => c.id === fichaId) ?? null : null

  function limparFiltros() {
    setBusca('')
    setGrupo('')
    setExtras(EXTRAS_VAZIOS)
    setLimite(LINHAS_POR_VEZ)
  }

  function marcar(id: string, sim: boolean) {
    setMarcadas((atual) => {
      const proximas = new Set(atual)
      if (sim) proximas.add(id)
      else proximas.delete(id)
      return proximas
    })
  }

  function marcarTodas(sim: boolean) {
    setMarcadas((atual) => {
      const proximas = new Set(atual)
      for (const c of selecionaveis) {
        if (sim) proximas.add(c.id)
        else proximas.delete(c.id)
      }
      return proximas
    })
  }

  function ordenarPor(coluna: Coluna) {
    setOrdem((atual) => ({ coluna, crescente: atual.coluna === coluna ? !atual.crescente : true }))
  }

  function exportar() {
    const blob = new Blob([`\ufeff${csvContasPagar(visiveis)}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `contas-a-pagar-${hoje}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  // ─── Pagamento e estorno ───────────────────────────────────────────────────

  async function aoPagarContas(quantidade: number, total: number) {
    const conta = contasEmpresa.find((c) => c.id === contaEmpresaId)
    const pagas = new Set((aPagar ?? []).map((c) => c.id))
    setAPagar(null)
    setMarcadas((atual) => new Set([...atual].filter((id) => !pagas.has(id))))
    setMensagem(`${quantidade === 1 ? 'Pagamento registrado' : `${quantidade} pagamentos registrados`}: ${formatarMoedaBr(total)} saíram de ${conta ? rotuloOpcaoContaEmpresa(conta) : 'sua conta'}.`)
    await carregar()
  }

  async function confirmarEstorno(tokenConfirmacao: string) {
    if (!estorno) return
    setEstornando(true)
    try {
      await clienteHttp.post(`/contas-a-pagar/baixas/${estorno.pagamento.id}/cancelar`, {}, cabecalhoConfirmacao(tokenConfirmacao))
    } catch (e) {
      setEstornando(false)
      throw new Error(extrairMensagemApi(e, 'Não foi possível estornar este pagamento.'))
    }
    setMensagem(`Pagamento de ${formatarMoedaBr(estorno.pagamento.total)} estornado: a conta ${estorno.conta.codigoExibicao ?? estorno.conta.codigo} voltou a ficar em aberto e o valor voltou para a conta de origem.`)
    setEstorno(null)
    setEstornando(false)
    await carregar()
  }

  // ─── Cadastro ──────────────────────────────────────────────────────────────

  function abrirNova() {
    setEditando(null)
    setCriadaAgoraId(null)
    setForm(formContaPagarVazio())
    setRepeticao(REPETICAO_UNICA)
    setErroForm(null)
    setModalAberto(true)
  }

  function abrirEdicao(conta: ContaPagarLista) {
    setEditando(conta)
    setCriadaAgoraId(null)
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

  const somenteLeitura = Boolean(editando && !contaEditavel(editando))
  const doDocumento = Boolean(editando && editando.origem !== 'manual')
  // Transportadora ou prestador sem cadastro em Fornecedores: a conta continua no nome que veio do documento.
  const nomeDoDocumento = doDocumento && !editando?.pessoaId ? editando?.pessoa?.nome : undefined
  const pessoasDoForm = useMemo(() => {
    const p = editando?.pessoaId ? editando.pessoa : null
    return p && !fornecedores.some((f) => f.id === editando?.pessoaId) ? [{ id: String(editando?.pessoaId), nome: p.nome }, ...fornecedores] : fornecedores
  }, [editando, fornecedores])
  const repete = !editando && repeticao.tipo !== 'unica'

  /** Conta parecida já lançada para o mesmo fornecedor: avisa, mas deixa gravar. */
  const avisoDuplicidade = useMemo(() => {
    if (!modalAberto || editando || !form.pessoaId) return null
    const documento = form.numeroDocumento.trim().toLowerCase()
    const valor = numeroDoTexto(form.valorTotal)
    const parecida = contas.find(
      (c) =>
        c.status !== 'cancelado' &&
        c.pessoaId === form.pessoaId &&
        ((documento && (c.numeroDocumento ?? '').trim().toLowerCase() === documento) ||
          (valor > 0 && !!form.vencimento && Math.abs(Number(c.valorTotal) - valor) < 0.005 && dataCivilDoIso(c.vencimento) === form.vencimento))
    )
    if (!parecida) return null
    return `este fornecedor já tem a conta ${parecida.codigoExibicao ?? parecida.codigo}${parecida.numeroDocumento ? ` (${parecida.numeroDocumento})` : ''}, de ${formatarMoedaBr(Number(parecida.valorTotal) || 0)}, com vencimento em ${formatarDataBr(parecida.vencimento)}. Confira se não é a mesma antes de gravar.`
  }, [modalAberto, editando, form.pessoaId, form.numeroDocumento, form.valorTotal, form.vencimento, contas])

  async function gravar() {
    const invalido = validarFormContaPagar(form, !!nomeDoDocumento)
    if (invalido) return setErroForm(invalido)
    const quantidade = Math.floor(Number(repeticao.quantidade))
    if (repete && !(quantidade >= 2 && quantidade <= MAXIMO_DE_REPETICOES)) return setErroForm(`A quantidade de parcelas ou de meses precisa ficar entre 2 e ${MAXIMO_DE_REPETICOES}.`)
    setSalvando(true)
    setErroForm(null)
    try {
      const payload = formParaPayload(form)
      if (editando) {
        await clienteHttp.put(`/contas-a-pagar/${editando.id}`, payload)
        setModalAberto(false)
        setEditando(null)
        setMensagem(`Conta ${editando.codigoExibicao ?? editando.codigo} atualizada.`)
      } else if (repete) {
        const { data } = await clienteHttp.post<{ contas: ContaPagarLista[] }>('/contas-a-pagar/lote', { ...payload, repeticao: repeticao.tipo, quantidade })
        setModalAberto(false)
        setMensagem(`${contagem(data.contas?.length ?? quantidade)} lançadas, uma por mês a partir de ${formatarDataBr(form.vencimento)}.`)
      } else {
        // Mantém a janela aberta, já com o código, para anexar o boleto ou a nota na hora.
        const { data } = await clienteHttp.post<{ conta: ContaPagarLista }>('/contas-a-pagar', payload)
        setEditando(data.conta)
        setCriadaAgoraId(data.conta.id)
        setForm(contaParaForm(data.conta))
        setMensagem(`Conta ${data.conta.codigoExibicao ?? data.conta.codigo} lançada.`)
      }
      await carregar()
    } catch (e) {
      setErroForm(extrairMensagemApi(e, 'Não foi possível gravar a conta.'))
    } finally {
      setSalvando(false)
    }
  }

  async function confirmarExclusao(tokenConfirmacao: string) {
    if (!editando || !ehAdmin) return
    setExcluindo(true)
    try {
      await clienteHttp.delete(`/contas-a-pagar/${editando.id}`, cabecalhoConfirmacao(tokenConfirmacao))
    } catch (e) {
      setExcluindo(false)
      throw new Error(extrairMensagemApi(e, 'Não foi possível excluir.'))
    }
    setMensagem(`Conta ${editando.codigoExibicao ?? editando.codigo} excluída.`)
    setExcluindo(false)
    setConfirmExcluirAberto(false)
    setModalAberto(false)
    setEditando(null)
    setFichaId(null)
    await carregar()
  }

  // ─── Tela ──────────────────────────────────────────────────────────────────

  const dataPorExtenso = useMemo(() => {
    const [a, m, d] = hoje.split('-').map(Number)
    const texto = new Date(a, m - 1, d).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    return texto.charAt(0).toUpperCase() + texto.slice(1)
  }, [hoje])

  const cabecalho = (coluna: Coluna, rotulo: string, classe = '') => {
    const ativa = ordem.coluna === coluna
    return (
      <th className={cn('px-3 py-2.5 font-medium', classe)} aria-sort={ativa ? (ordem.crescente ? 'ascending' : 'descending') : 'none'}>
        <button type="button" name={`ordenar-${coluna}`} onClick={() => ordenarPor(coluna)} className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary">
          {rotulo}
          <span aria-hidden className={ativa ? 'text-foreground' : 'opacity-40'}>{ativa ? (ordem.crescente ? '▲' : '▼') : '↕'}</span>
          <span className="sr-only">{ativa ? (ordem.crescente ? ', ordem crescente' : ', ordem decrescente') : ', clique para ordenar'}</span>
        </button>
      </th>
    )
  }

  const totalMostradas = blocos.reduce((s, b) => s + b.mostradas.length, 0)
  const totalSelecionado = somar(selecionadas)
  const janelaAberta = modalAberto || !!aPagar || !!estorno || confirmExcluirAberto

  return (
    <div className={cn('mx-auto min-w-0 max-w-[80rem] space-y-4 pb-2', podePagar && selecionadas.length > 0 && 'pb-36 xl:pb-24')}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">Contas a pagar</h1>
          <p className="text-sm text-muted-foreground" suppressHydrationWarning>{dataPorExtenso}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link href="/contas-a-pagar/notas-servico">Notas de serviço</Link></Button>
          <Button asChild variant="ghost"><Link href="/fluxo-de-caixa">Ver fluxo de caixa</Link></Button>
          <Button type="button" variant="outline" name="exportar-planilha" onClick={exportar} disabled={visiveis.length === 0}>Exportar planilha</Button>
          {podeCriar && <Button type="button" name="nova-conta" onClick={abrirNova}>Nova conta</Button>}
        </div>
      </header>

      <ReguaVencimentos
        regua={regua}
        grupoAtivo={grupo}
        filtrado={qtdExtras > 0}
        carregando={carregando}
        aoEscolher={(g) => {
          setGrupo(g)
          setLimite(LINHAS_POR_VEZ)
          if (g) setSituacao('aberta')
        }}
      />

      {mensagem && (
        <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-emerald-600/40 bg-emerald-500/10 px-3 py-2 text-sm">
          <span>{mensagem}</span>
          <button type="button" name="fechar-mensagem" className="shrink-0 rounded-sm text-muted-foreground underline-offset-2 hover:underline" onClick={() => setMensagem(null)}>Fechar aviso</button>
        </div>
      )}
      {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}

      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <input
          id="busca-contas"
          name="busca-contas"
          type="search"
          aria-label="Buscar por fornecedor, documento, código ou plano"
          placeholder="Buscar fornecedor, documento, código ou plano"
          className={cn(classesCampoLista, 'h-[38px] min-w-[14rem] flex-1')}
          value={busca}
          onChange={(e) => { setBusca(e.target.value); setLimite(LINHAS_POR_VEZ) }}
        />
        <div role="group" aria-label="Situação" className="flex rounded-lg border border-border/70 bg-muted/60 p-[3px]">
          {SITUACOES.map((s) => (
            <button
              key={s.id}
              type="button"
              name={`situacao-${s.id}`}
              aria-pressed={situacao === s.id}
              onClick={() => { setSituacao(s.id); setLimite(LINHAS_POR_VEZ); if (s.id !== 'aberta') setGrupo('') }}
              className={cn('h-[30px] rounded-md px-3 text-sm font-medium text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary', situacao === s.id && 'bg-card text-foreground shadow-[0_0_0_1px_var(--border)]')}
            >
              {s.rotulo}
            </button>
          ))}
        </div>
        <Button type="button" variant="outline" name="mais-filtros" aria-expanded={filtrosAbertos} aria-controls="painel-filtros" onClick={() => setFiltrosAbertos((v) => !v)}>
          {filtrosAbertos ? 'Ocultar filtros' : 'Mais filtros'}{qtdExtras > 0 ? ` (${qtdExtras})` : ''}
        </Button>
        {temFiltro && <Button type="button" variant="ghost" name="limpar-filtros" onClick={limparFiltros}>Limpar filtros</Button>}
      </div>

      {filtrosAbertos && (
        <div id="painel-filtros" className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-border/70 bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0">
            <ComboboxPessoa rotulo="Fornecedor" pessoas={fornecedores} valor={extras.pessoaId} aoMudar={(pessoaId) => setExtras((e) => ({ ...e, pessoaId }))} permitirVazio rotuloVazio="Todos" placeholder="Digite para buscar..." />
          </div>
          <div className="min-w-0">
            <ComboboxPlanoFinanceiro rotulo="Plano financeiro" planos={planos} valor={extras.planoFinanceiroId} aoMudar={(planoFinanceiroId) => setExtras((e) => ({ ...e, planoFinanceiroId }))} permitirVazio rotuloVazio="Todos" placeholder="Digite código ou nome..." />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="filtro-origem">Origem</Label>
            <select id="filtro-origem" name="filtro-origem" className={classesCampo} value={extras.origem} onChange={(e) => setExtras((x) => ({ ...x, origem: e.target.value }))}>
              <option value="">Todas</option>
              <option value="manual">Lançada à mão</option>
              <option value="nfe">Nota de entrada (NF-e)</option>
              <option value="cte">Frete (CT-e)</option>
              <option value="nfse">Nota de serviço (NFS-e)</option>
              <option value="devolucao_venda">Devolução de venda</option>
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="filtro-tipo">Tipo</Label>
            <select id="filtro-tipo" name="filtro-tipo" className={classesCampo} value={extras.tipo} onChange={(e) => setExtras((x) => ({ ...x, tipo: e.target.value }))}>
              <option value="">Todos</option>
              <option value="duplicata">Conta de fornecedor</option>
              <option value="tributos">Tributo</option>
              <option value="credito">Crédito do cliente</option>
            </select>
          </div>
          <InputPadrao id="filtro-vencimento-de" name="filtro-vencimento-de" rotulo="Vencimento de" type="date" value={extras.vencimentoDe} onChange={(e) => setExtras((x) => ({ ...x, vencimentoDe: e.target.value }))} />
          <InputPadrao id="filtro-vencimento-ate" name="filtro-vencimento-ate" rotulo="Vencimento até" type="date" value={extras.vencimentoAte} onChange={(e) => setExtras((x) => ({ ...x, vencimentoAte: e.target.value }))} />
          {extras.nfeRecebidaId && <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-3">Mostrando só as contas de uma nota de entrada. Use “Limpar filtros” para ver todas.</p>}
        </div>
      )}

      <div className="@container min-w-0 overflow-x-auto rounded-xl border border-border/70 bg-card">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border/70">
              <th className="w-1 p-0" />
              <th className="w-10 p-0">
                {podePagar && (
                  <label className="flex h-10 w-10 cursor-pointer items-center justify-center">
                    <input type="checkbox" name="selecionar-todas" aria-label="Selecionar todas as contas em aberto da lista" className="size-4 cursor-pointer accent-primary" checked={todasMarcadas} disabled={selecionaveis.length === 0} onChange={(e) => marcarTodas(e.target.checked)} />
                  </label>
                )}
              </th>
              {cabecalho('vencimento', 'Vencimento', 'whitespace-nowrap')}
              {cabecalho('fornecedor', 'Fornecedor', 'w-full')}
              <th className="hidden px-3 py-2.5 font-medium @[50rem]:table-cell">Documento</th>
              <th className="hidden px-3 py-2.5 font-medium whitespace-nowrap @[64rem]:table-cell">Plano financeiro</th>
              {cabecalho('valor', situacao === 'aberta' ? 'A pagar' : 'Valor', 'text-right whitespace-nowrap')}
              <th className="px-3 py-2.5 font-medium">Situação</th>
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <LinhasSkeletonTabela colunas={8} linhas={6} />
            ) : blocos.length === 0 ? (
              <tr>
                <td colSpan={8} className="px-4 py-12 text-center text-muted-foreground">
                  {contas.length === 0 ? (
                    <>Nenhuma conta a pagar lançada ainda.{podeCriar ? ' Clique em “Nova conta” para lançar a primeira.' : ''}</>
                  ) : temFiltro ? (
                    <>Nenhuma conta com estes filtros. <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={limparFiltros}>Limpar filtros</button></>
                  ) : situacao === 'aberta' ? (
                    'Nada a pagar: todas as contas estão quitadas.'
                  ) : (
                    'Nenhuma conta nesta situação.'
                  )}
                </td>
              </tr>
            ) : (
              blocos.map((bloco) => {
                const cor = COR_DO_GRUPO[bloco.id]
                return (
                  <Fragment key={bloco.id}>
                    <tr className="border-b border-border/70 bg-muted/40">
                      <td className="p-0"><i aria-hidden className={cn('block h-[34px] w-1', cor.fundo)} /></td>
                      <th scope="colgroup" colSpan={7} className="h-[34px] px-3 text-left text-xs font-medium text-muted-foreground">
                        <span className={cn('font-semibold', cor.texto)}>{bloco.nome}</span> · {contagem(bloco.todas.length)} · <span className="font-mono tabular-nums">{formatarMoedaBr(somar(bloco.todas))}</span>
                      </th>
                    </tr>
                    {bloco.mostradas.map((c) => {
                      const aberta = contaEmAberto(c)
                      const marcada = marcadas.has(c.id)
                      const vencida = aberta && bloco.id === 'vencidas'
                      const codigo = c.codigoExibicao ?? c.codigo
                      const ultimoPagamento = c.status === 'pago' ? pagamentosDaConta(c).filter((p) => !p.estornado).pop() : undefined
                      const prazo = aberta ? textoDoPrazo(diasDoVencimento(c.vencimento, hoje)) : ultimoPagamento ? `paga em ${formatarDataBr(ultimoPagamento.data).slice(0, 5)}` : ''
                      const [rotuloSituacao, corSituacao] =
                        c.status === 'pago' ? ['Paga', COR_DO_GRUPO.pagas.fundo]
                        : c.status === 'cancelado' ? ['Cancelada', COR_DO_GRUPO.canceladas.fundo]
                        : c.status === 'parcial' ? ['Parcial', COR_DO_GRUPO.hoje.fundo]
                        : vencida ? ['Vencida', COR_DO_GRUPO.vencidas.fundo]
                        : ['Aberta', COR_DO_GRUPO.semana.fundo]
                      return (
                        <tr
                          key={c.id}
                          data-codigo={codigo}
                          className={cn('cursor-pointer border-b border-border/70 last:border-b-0 hover:bg-muted/50', marcada && 'bg-primary/[0.07] hover:bg-primary/10', c.status === 'cancelado' && 'text-muted-foreground')}
                          onClick={() => setFichaId(c.id)}
                        >
                          <td className="p-0"><i aria-hidden className={cn('block h-[46px] w-1', cor.fundo)} /></td>
                          <td className="p-0" onClick={(e) => e.stopPropagation()}>
                            {aberta && podePagar && (
                              <label className="flex h-[46px] w-10 cursor-pointer items-center justify-center">
                                <input type="checkbox" name="selecionar-conta" aria-label={`Selecionar a conta ${codigo}, ${c.pessoa?.nome ?? 'sem fornecedor'}, ${formatarMoedaBr(valorDaLinha(c))}`} className="size-4 cursor-pointer accent-primary" checked={marcada} onChange={(e) => marcar(c.id, e.target.checked)} />
                              </label>
                            )}
                          </td>
                          <td className="px-3 whitespace-nowrap">
                            <span className="font-mono tabular-nums">{formatarDataBr(c.vencimento)}</span>
                            {prazo && <span className={cn('ml-1.5 text-xs', cor.texto)}>{prazo}</span>}
                          </td>
                          <td className="w-full max-w-0 min-w-[9rem] px-3">
                            <button type="button" name="abrir-conta" title={`${c.pessoa?.nome ?? 'Sem fornecedor'} · ${codigo}`} className="block w-full truncate rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" onClick={(e) => { e.stopPropagation(); setFichaId(c.id) }}>
                              {c.pessoa?.nome ?? <span className="text-muted-foreground">Sem fornecedor</span>}
                            </button>
                          </td>
                          <td className="hidden max-w-[11rem] truncate px-3 text-muted-foreground @[50rem]:table-cell" title={c.numeroDocumento ?? ''}>{c.numeroDocumento || codigo}</td>
                          <td className="hidden max-w-[12rem] truncate px-3 text-muted-foreground @[64rem]:table-cell" title={c.planoFinanceiro?.nome ?? ''}>{c.planoFinanceiro?.nome ?? '—'}</td>
                          <td className="px-3 text-right font-mono font-medium whitespace-nowrap tabular-nums">{formatarMoedaBr(valorDaLinha(c))}</td>
                          <td className="px-3 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1.5 text-[13px]"><i aria-hidden className={cn('size-[7px] rounded-full', corSituacao)} />{rotuloSituacao}</span>
                          </td>
                        </tr>
                      )
                    })}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
        {!carregando && visiveis.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 px-4 py-2.5 text-sm text-muted-foreground">
            <span>
              {totalMostradas < visiveis.length ? `Mostrando ${totalMostradas} de ${contagem(visiveis.length)}` : contagem(visiveis.length)} · soma <span className="font-mono font-medium text-foreground tabular-nums">{formatarMoedaBr(somar(visiveis))}</span>
            </span>
            {totalMostradas < visiveis.length && <Button type="button" variant="outline" size="sm" name="mostrar-mais" onClick={() => setLimite((l) => l + LINHAS_POR_VEZ)}>Mostrar mais {Math.min(LINHAS_POR_VEZ, visiveis.length - totalMostradas)}</Button>}
          </div>
        )}
      </div>

      {podePagar && selecionadas.length > 0 && (
        <div role="region" aria-label="Pagamento das contas selecionadas" className="fixed inset-x-3 bottom-16 z-30 mx-auto flex max-w-[56rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-foreground px-4 py-3 text-background shadow-[0_12px_32px_rgb(0_0_0/0.25)] xl:bottom-4">
          <div className="min-w-[10rem] flex-1">
            <p className="text-sm opacity-80">{selecionadas.length === 1 ? '1 conta selecionada' : `${selecionadas.length} contas selecionadas`}</p>
            <p className="font-mono text-lg font-medium leading-tight tabular-nums" data-testid="total-selecionado">{formatarMoedaBr(totalSelecionado)}</p>
          </div>
          <select name="barra-conta-saida" aria-label="Conta de onde sai o pagamento" className="h-9 max-w-[15rem] rounded-md border border-background/30 bg-transparent px-2 text-sm text-background [&>option]:bg-background [&>option]:text-foreground" value={contaEmpresaId} onChange={(e) => setContaEmpresaId(e.target.value)}>
            <option value="">Sai de qual conta?</option>
            {contasEmpresa.map((c) => <option key={c.id} value={c.id}>{rotuloOpcaoContaEmpresa(c)}</option>)}
          </select>
          <input type="date" name="barra-data-pagamento" aria-label="Data do pagamento" className="h-9 rounded-md border border-background/30 bg-transparent px-2 text-sm text-background [color-scheme:dark] dark:[color-scheme:light]" value={pagoEm} onChange={(e) => setPagoEm(e.target.value)} />
          <button type="button" name="limpar-selecao" className="h-9 rounded-md px-2 text-sm underline-offset-2 opacity-80 hover:underline hover:opacity-100" onClick={() => setMarcadas(new Set())}>Limpar seleção</button>
          <Button type="button" name="pagar-selecionadas" onClick={() => setAPagar(selecionadas)}>{selecionadas.length === 1 ? 'Pagar 1 conta' : `Pagar ${selecionadas.length} contas`}</Button>
        </div>
      )}

      <FichaContaPagar
        conta={ficha}
        hoje={hoje}
        podePagar={podePagar}
        podeEstornar={podeEstornar}
        podeEditar={podeEditar}
        janelaPorCima={janelaAberta}
        aoFechar={() => setFichaId(null)}
        aoPagar={(c) => setAPagar([c])}
        aoEditar={abrirEdicao}
        aoEstornar={(conta, pagamento) => setEstorno({ conta, pagamento })}
      />

      <ModalPagarContas
        aberto={!!aPagar}
        contas={aPagar ?? []}
        contasEmpresa={contasEmpresa}
        contaEmpresaId={contaEmpresaId}
        pagoEm={pagoEm}
        aoMudarContaEmpresa={setContaEmpresaId}
        aoMudarPagoEm={setPagoEm}
        aoFechar={() => setAPagar(null)}
        aoPagar={(quantidade, total) => void aoPagarContas(quantidade, total)}
      />

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={editando ? `Conta ${editando.codigoExibicao ?? editando.codigo}` : 'Nova conta a pagar'}
        descricao={
          editando
            ? somenteLeitura
              ? editando.status === 'cancelado'
                ? 'Esta conta está cancelada e não pode mais ser alterada.'
                : contaEditavel({ ...editando, status: 'aberto' })
                  ? 'Esta conta já tem pagamento: estorne o pagamento para poder alterar os dados.'
                  : 'Esta conta veio de um documento do sistema: os dados só mudam pela origem. Anexos continuam liberados.'
              : criadaAgoraId === editando.id
                ? 'Conta lançada. Se quiser, anexe o boleto ou a nota abaixo; depois é só fechar.'
                : doDocumento
                  ? `Conta criada de ${editando.origem === 'cte' ? 'um CT-e' : 'uma NFS-e'}. Corrija o que estiver errado e grave.${editando.origem === 'cte' ? ' O frete no custo dos produtos não muda por aqui: para tirar a conta e o frete do custo, o Administrador usa “Não lançar” no quadro de CT-e, em Configurações › Integrações › Buscador de NF.' : ''}`
                  : 'Altere os dados e grave.'
            : 'Informe quem, quanto e quando. O código é gerado ao gravar.'
        }
        largura="2xl"
        rodape={
          <div className="flex w-full flex-wrap justify-between gap-2">
            <div>
              {ehAdmin && editando && !somenteLeitura && (
                <Button type="button" variant="destructive" name="excluir-conta" disabled={salvando || excluindo} onClick={() => setConfirmExcluirAberto(true)}>{excluindo ? 'Excluindo…' : 'Excluir'}</Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={fecharModal} disabled={salvando || excluindo}>Fechar</Button>
              {!somenteLeitura && ((editando && podeEditar) || (!editando && podeCriar)) && (
                <Button type="button" name="gravar-conta" disabled={salvando || excluindo} onClick={() => void gravar()}>
                  {salvando ? 'Gravando…' : avisoDuplicidade ? 'Gravar mesmo assim' : repete ? 'Lançar as contas' : 'Gravar'}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <FormularioContaPagar
          form={form}
          aoMudar={setForm}
          fornecedores={pessoasDoForm}
          nomeDoDocumento={nomeDoDocumento}
          planos={planos}
          hoje={hoje}
          somenteLeitura={somenteLeitura || (!podeEditar && Boolean(editando))}
          anexosSomenteLeitura={!podeEditar || Boolean(editando && editando.status === 'cancelado')}
          erro={erroForm}
          aviso={avisoDuplicidade}
          contaId={editando?.id ?? null}
          repeticao={editando ? undefined : repeticao}
          aoMudarRepeticao={editando ? undefined : setRepeticao}
        />
      </Modal>

      <ModalConfirmacaoComSenha
        aberto={!!estorno}
        titulo="Estornar este pagamento?"
        mensagem={estorno ? `Conta ${estorno.conta.codigoExibicao ?? estorno.conta.codigo} · pagamento de ${formatarMoedaBr(estorno.pagamento.total)} em ${formatarDataBr(estorno.pagamento.data)}. A conta volta a ficar em aberto e o valor volta para a conta de onde saiu. Digite sua senha para confirmar.` : ''}
        aoConfirmar={confirmarEstorno}
        aoCancelar={() => { if (!estornando) setEstorno(null) }}
        ocupado={estornando}
      />

      <ModalConfirmacaoComSenha
        aberto={confirmExcluirAberto}
        titulo="Excluir conta?"
        mensagem={`Excluir a conta ${editando ? editando.codigoExibicao ?? editando.codigo : ''} não pode ser desfeito. Digite sua senha para confirmar.`}
        aoCancelar={() => { if (!excluindo) setConfirmExcluirAberto(false) }}
        aoConfirmar={confirmarExclusao}
        ocupado={excluindo}
      />
    </div>
  )
}

export default function PaginaContasAPagar() {
  return (
    <ProtegerRota chaveDaPagina="contas-a-pagar">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoContasAPagar />
      </Suspense>
    </ProtegerRota>
  )
}
