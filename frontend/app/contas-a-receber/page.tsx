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
import { COR_DO_GRUPO, ReguaVencimentos } from '@/components/contas-a-pagar/regua-vencimentos'
import { FormularioContaReceber, type RepeticaoDoForm } from '@/components/contas-a-receber/formulario-conta-receber'
import { FichaTituloReceber, recebimentosDoTitulo, type RecebimentoDaFicha } from '@/components/contas-a-receber/ficha-titulo-receber'
import { ModalReceberTitulos } from '@/components/contas-a-receber/modal-receber-titulos'
import { ModalCobrarCliente, type ClienteDaCobranca } from '@/components/contas-a-receber/modal-cobrar-cliente'
import { ModalConfirmacaoComSenha } from '@/components/compartilhado/modal-confirmacao-com-senha'
import { cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { filtrarAbasPagina } from '@/lib/filtrar-abas-pagina'
import { type ContaEmpresaLista, rotuloOpcaoContaEmpresa } from '@/lib/contas-empresa'
import { hojeLocal } from '@/lib/logistica'
import { cn } from '@/lib/utils'
import {
  type GrupoVencimento,
  GRUPOS_VENCIMENTO,
  MAXIMO_DE_REPETICOES,
  contaEmAberto,
  dataCivilDoIso,
  diasDoVencimento,
  mapearPlanoFinanceiroOpcao,
  reguaDeVencimentos,
  textoDoPrazo,
} from '@/lib/contas-a-pagar'
import {
  type ContaReceberLista,
  type FormContaReceber,
  type ItemDaLista,
  type RepasseDeCartao,
  type ResumoDoPagador,
  FORMA_NAO_INFORMADA,
  OPCOES_FORMA_RECEBIMENTO,
  aReceberPorOrigem,
  contaEhDoCliente,
  contaParaForm,
  csvContasReceber,
  formContaReceberVazio,
  formParaPayload,
  formatarDataBr,
  formatarMoedaBr,
  grupoDoTitulo,
  itensDaLista,
  nomeDoPagador,
  resumoPorPagador,
  rotuloFormaRecebimento,
  somaDasLinhas,
  titulosVencidosDoCliente,
  tituloPassaNaBusca,
  totaisDoRepasse,
  validarFormContaReceber,
  valorDaLinha,
} from '@/lib/contas-a-receber'

type Opcao = { id: string; nome: string; codigo?: string }
type Situacao = 'aberta' | 'recebida' | 'todas'
type Quem = 'todos' | 'cliente' | 'cartao'
type Agrupar = 'vencimento' | 'pagador'
type Coluna = 'vencimento' | 'pagador' | 'valor'
type FiltrosExtras = { pessoaId: string; planoFinanceiroId: string; forma: string; cartaoId: string; vencimentoDe: string; vencimentoAte: string }
type Bloco = { id: string; nome: string; cor: string; titulos: ContaReceberLista[]; mostrados: ItemDaLista[]; pagador?: ResumoDoPagador }

const EXTRAS_VAZIOS: FiltrosExtras = { pessoaId: '', planoFinanceiroId: '', forma: '', cartaoId: '', vencimentoDe: '', vencimentoAte: '' }
/** As três áreas que o cadastro de cargos libera em separado (antes eram abas). */
const AREAS = [{ id: 'titulos' }, { id: 'baixas' }, { id: 'recebimentos' }]
const NOMES_DA_REGUA: Record<GrupoVencimento, string> = { vencidas: 'Vencidos', hoje: 'Vencem hoje', semana: 'Próximos 7 dias', depois: 'Depois' }
const GRUPOS_DA_LISTA = [...GRUPOS_VENCIMENTO.map((g) => ({ id: g.id as string, nome: NOMES_DA_REGUA[g.id] })), { id: 'recebidos', nome: 'Recebidos' }, { id: 'cancelados', nome: 'Cancelados' }]
const SITUACOES: { id: Situacao; rotulo: string }[] = [{ id: 'aberta', rotulo: 'A receber' }, { id: 'recebida', rotulo: 'Recebidos' }, { id: 'todas', rotulo: 'Todos' }]
const QUEM: { id: Quem; rotulo: string }[] = [{ id: 'todos', rotulo: 'Tudo' }, { id: 'cliente', rotulo: 'Clientes' }, { id: 'cartao', rotulo: 'Cartões' }]
const AGRUPAR: { id: Agrupar; rotulo: string }[] = [{ id: 'vencimento', rotulo: 'Vencimento' }, { id: 'pagador', rotulo: 'Quem paga' }]
const LINHAS_POR_VEZ = 100
const REPETICAO_UNICA: RepeticaoDoForm = { tipo: 'unica', quantidade: '2' }

const contagem = (n: number) => `${n} ${n === 1 ? 'título' : 'títulos'}`
const numeroDoTexto = (texto: string) => lerNumeroBr(texto) ?? 0
const classeSegmento = (ativo: boolean) =>
  cn('h-[30px] rounded-md px-3 text-sm font-medium whitespace-nowrap text-muted-foreground focus-visible:outline-2 focus-visible:outline-primary', ativo && 'bg-card text-foreground shadow-[0_0_0_1px_var(--border)]')

function ConteudoContasAReceber() {
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')
  const { perfil } = useSessaoDoUsuario()
  const ehAdmin = perfil?.ehAdmin === true
  const areas = useMemo(() => filtrarAbasPagina(perfil, 'contas-a-receber', AREAS).map((a) => a.id), [perfil])
  const podeReceber = podeEditar && areas.includes('baixas')
  const podeEstornar = podeEditar && areas.includes('recebimentos')
  const searchParams = useSearchParams()
  const hoje = hojeLocal()

  const [contas, setContas] = useState<ContaReceberLista[]>([])
  const [clientes, setClientes] = useState<(ClienteDaCobranca & { ativo: boolean })[]>([])
  const [planos, setPlanos] = useState<Opcao[]>([])
  const [cartoes, setCartoes] = useState<{ value: string; label: string }[]>([])
  const [contasEmpresa, setContasEmpresa] = useState<ContaEmpresaLista[]>([])
  const [recebidoNoMes, setRecebidoNoMes] = useState<number | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [mensagem, setMensagem] = useState<string | null>(null)

  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState<Situacao>('aberta')
  const [quem, setQuem] = useState<Quem>('todos')
  const [agrupar, setAgrupar] = useState<Agrupar>('vencimento')
  const [grupo, setGrupo] = useState<GrupoVencimento | ''>('')
  const [extras, setExtras] = useState<FiltrosExtras>(EXTRAS_VAZIOS)
  const [filtrosAbertos, setFiltrosAbertos] = useState(false)
  const [ordem, setOrdem] = useState<{ coluna: Coluna; crescente: boolean }>({ coluna: 'vencimento', crescente: true })
  const [limite, setLimite] = useState(LINHAS_POR_VEZ)
  const [repassesAbertos, setRepassesAbertos] = useState<Set<string>>(new Set())

  const [marcadas, setMarcadas] = useState<Set<string>>(new Set())
  const [contaEmpresaId, setContaEmpresaId] = useState('')
  const [pagoEm, setPagoEm] = useState(hoje)
  const [aReceber, setAReceber] = useState<ContaReceberLista[] | null>(null)

  const [fichaId, setFichaId] = useState<string | null>(null)
  const [cobrancaPessoaId, setCobrancaPessoaId] = useState<string | null>(null)
  const [estorno, setEstorno] = useState<{ titulo: ContaReceberLista; recebimento: RecebimentoDaFicha } | null>(null)
  const [estornando, setEstornando] = useState(false)

  const [modalAberto, setModalAberto] = useState(false)
  const [editando, setEditando] = useState<ContaReceberLista | null>(null)
  const [form, setForm] = useState<FormContaReceber>(formContaReceberVazio())
  const [repeticao, setRepeticao] = useState<RepeticaoDoForm>(REPETICAO_UNICA)
  const [erroForm, setErroForm] = useState<string | null>(null)
  const [criadoAgoraId, setCriadoAgoraId] = useState<string | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [excluindo, setExcluindo] = useState(false)
  const [confirmExcluirAberto, setConfirmExcluirAberto] = useState(false)

  const carregar = useCallback(async () => {
    setErro(null)
    try {
      const { data } = await clienteHttp.get<{ contas: ContaReceberLista[] }>('/contas-a-receber')
      const lista = data.contas ?? []
      setContas(lista)
      // Título que deixou de estar em aberto sai da seleção.
      setMarcadas((atual) => {
        const abertas = new Set(lista.filter(contaEmAberto).map((c) => c.id))
        const proximas = new Set([...atual].filter((id) => abertas.has(id)))
        return proximas.size === atual.size ? atual : proximas
      })
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao listar as contas a receber.'))
    } finally {
      setCarregando(false)
    }
    // O recebido no mês é da carteira inteira (não segue os filtros).
    clienteHttp
      .get<{ resumo: { recebidoNoMes: { valor: number } } }>('/contas-a-receber/resumo', { params: { hoje: hojeLocal() } })
      .then((r) => setRecebidoNoMes(r.data.resumo?.recebidoNoMes?.valor ?? null))
      .catch(() => setRecebidoNoMes(null))
  }, [])

  useEffect(() => {
    void carregar()
    void (async () => {
      const [resCli, resPlanos, resContas, resCartoes] = await Promise.allSettled([
        clienteHttp.get('/clientes'),
        clienteHttp.get('/planos-financeiros', { params: { tipo: 'receita', somenteSubgrupo: 'true' } }),
        clienteHttp.get<{ contas: ContaEmpresaLista[] }>('/contas', { params: { somenteAtivos: true } }),
        clienteHttp.get('/cartoes-pagamento', { params: { incluirInativos: 'true' } }),
      ])
      if (resCli.status === 'fulfilled') {
        setClientes(
          ((resCli.value.data.clientes ?? []) as { id: string; nome: string; ativo: boolean; telefone?: string | null; celular?: string | null; celularWhatsapp?: boolean }[]).map((c) => ({
            id: c.id,
            nome: c.nome,
            ativo: c.ativo,
            telefone: c.celular || c.telefone || null,
            whatsapp: c.celularWhatsapp === true,
          }))
        )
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
      if (resCartoes.status === 'fulfilled') {
        setCartoes(
          ((resCartoes.value.data.cartoes ?? []) as { id: string; nomeExibicao?: string; adquirente?: { nome?: string } | null }[]).map((c) => ({
            value: c.id,
            label: [c.nomeExibicao, c.adquirente?.nome].filter(Boolean).join(' · ') || 'Cartão',
          }))
        )
      }
    })()
  }, [carregar])

  // Quem chega por um atalho (painel, fluxo de caixa) já vem com o período aplicado.
  useEffect(() => {
    const vencimentoDe = searchParams.get('vencimentoDe')?.trim() || ''
    const vencimentoAte = searchParams.get('vencimentoAte')?.trim() || ''
    if (!vencimentoDe && !vencimentoAte) return
    setExtras({ ...EXTRAS_VAZIOS, vencimentoDe, vencimentoAte })
    setFiltrosAbertos(true)
  }, [searchParams])

  const clientesAtivos = useMemo(() => clientes.filter((c) => c.ativo), [clientes])
  const empresa = useMemo(() => {
    const lista = (perfil?.empresas ?? []) as { company: { id: string; name?: string | null } }[]
    const ativa = typeof window !== 'undefined' ? localStorage.getItem('empresaAtivaId') : null
    return (lista.find((e) => e.company.id === ativa) ?? lista[0])?.company.name ?? null
  }, [perfil])

  // ─── O que aparece na lista ────────────────────────────────────────────────

  const comExtras = useMemo(
    () =>
      contas.filter((c) => {
        if (quem === 'cliente' && c.cartao) return false
        if (quem === 'cartao' && !c.cartao) return false
        if (extras.pessoaId && !contaEhDoCliente(c as unknown as Record<string, unknown>, extras.pessoaId)) return false
        if (extras.planoFinanceiroId && c.planoFinanceiroId !== extras.planoFinanceiroId) return false
        if (extras.forma && (extras.forma === FORMA_NAO_INFORMADA ? !!c.formaRecebimento : c.formaRecebimento !== extras.forma)) return false
        if (extras.cartaoId && c.cartao?.cartaoId !== extras.cartaoId) return false
        const vencimento = dataCivilDoIso(c.vencimento) ?? ''
        if (extras.vencimentoDe && !(vencimento && vencimento >= extras.vencimentoDe)) return false
        if (extras.vencimentoAte && !(vencimento && vencimento <= extras.vencimentoAte)) return false
        return true
      }),
    [contas, extras, quem]
  )
  const qtdExtras = Object.values(extras).filter(Boolean).length
  const regua = useMemo(() => reguaDeVencimentos(comExtras, hoje), [comExtras, hoje])
  const porOrigem = useMemo(() => aReceberPorOrigem(comExtras), [comExtras])

  const visiveis = useMemo(() => {
    const lista = comExtras.filter((c) => {
      if (situacao === 'aberta' && !contaEmAberto(c)) return false
      if (situacao === 'recebida' && c.status !== 'pago') return false
      if (grupo && grupoDoTitulo(c, hoje) !== grupo) return false
      return tituloPassaNaBusca(c, busca)
    })
    const sinal = ordem.crescente ? 1 : -1
    const chave = (c: ContaReceberLista): string | number =>
      ordem.coluna === 'valor' ? valorDaLinha(c) : ordem.coluna === 'pagador' ? nomeDoPagador(c).toLowerCase() : dataCivilDoIso(c.vencimento) ?? '9999-99-99'
    return lista.sort((a, b) => {
      const [x, y] = [chave(a), chave(b)]
      return (x < y ? -1 : x > y ? 1 : String(a.codigo).localeCompare(String(b.codigo))) * sinal
    })
  }, [comExtras, situacao, grupo, busca, ordem, hoje])

  const blocos = useMemo(() => {
    const brutos: Omit<Bloco, 'mostrados'>[] =
      agrupar === 'pagador'
        ? resumoPorPagador(visiveis, hoje).map((p) => ({ id: p.chave, nome: p.nome, cor: p.vencido > 0 ? 'vencidas' : 'semana', titulos: p.titulos, pagador: p }))
        : GRUPOS_DA_LISTA.map((g) => ({ id: g.id, nome: g.nome, cor: g.id, titulos: visiveis.filter((c) => grupoDoTitulo(c, hoje) === g.id) }))
    let restam = limite
    return brutos
      .filter((b) => b.titulos.length > 0)
      .map((b): Bloco => {
        const mostrados = itensDaLista(b.titulos).slice(0, Math.max(0, restam))
        restam -= mostrados.length
        return { ...b, mostrados }
      })
      .filter((b) => b.mostrados.length > 0)
  }, [visiveis, agrupar, limite, hoje])

  const selecionaveis = useMemo(() => visiveis.filter(contaEmAberto), [visiveis])
  const selecionadas = useMemo(() => contas.filter((c) => marcadas.has(c.id) && contaEmAberto(c)), [contas, marcadas])
  const todasMarcadas = selecionaveis.length > 0 && selecionaveis.every((c) => marcadas.has(c.id))
  const soCartaoSelecionado = selecionadas.length > 0 && selecionadas.every((c) => !!c.cartao)
  const temFiltro = !!busca.trim() || !!grupo || qtdExtras > 0 || quem !== 'todos'
  const ficha = fichaId ? contas.find((c) => c.id === fichaId) ?? null : null
  const clienteDaCobranca = cobrancaPessoaId ? clientes.find((c) => c.id === cobrancaPessoaId) ?? null : null
  const vencidosDaCobranca = useMemo(() => (cobrancaPessoaId ? titulosVencidosDoCliente(contas, cobrancaPessoaId, hoje) : []), [contas, cobrancaPessoaId, hoje])
  const nomeDaCobranca = clienteDaCobranca ?? (cobrancaPessoaId && vencidosDaCobranca[0]?.pessoa ? { id: cobrancaPessoaId, nome: vencidosDaCobranca[0].pessoa.nome, telefone: null, whatsapp: false } : null)

  function limparFiltros() {
    setBusca('')
    setGrupo('')
    setQuem('todos')
    setExtras(EXTRAS_VAZIOS)
    setLimite(LINHAS_POR_VEZ)
  }

  function marcar(ids: string[], sim: boolean) {
    setMarcadas((atual) => {
      const proximas = new Set(atual)
      for (const id of ids) {
        if (sim) proximas.add(id)
        else proximas.delete(id)
      }
      return proximas
    })
  }

  function alternarRepasse(chave: string) {
    setRepassesAbertos((atual) => {
      const proximos = new Set(atual)
      if (proximos.has(chave)) proximos.delete(chave)
      else proximos.add(chave)
      return proximos
    })
  }

  function ordenarPor(coluna: Coluna) {
    setOrdem((atual) => ({ coluna, crescente: atual.coluna === coluna ? !atual.crescente : true }))
  }

  function exportar() {
    const blob = new Blob([`\ufeff${csvContasReceber(visiveis)}`], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `contas-a-receber-${hoje}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  // ─── Recebimento, estorno e cobrança ───────────────────────────────────────

  async function aoReceberTitulos(quantidade: number, total: number) {
    const conta = contasEmpresa.find((c) => c.id === contaEmpresaId)
    const recebidos = new Set((aReceber ?? []).map((c) => c.id))
    setAReceber(null)
    setMarcadas((atual) => new Set([...atual].filter((id) => !recebidos.has(id))))
    setMensagem(`${quantidade === 1 ? 'Recebimento registrado' : `${quantidade} recebimentos registrados`}: ${formatarMoedaBr(total)} entraram em ${conta ? rotuloOpcaoContaEmpresa(conta) : 'sua conta'}.`)
    await carregar()
  }

  async function confirmarEstorno(tokenConfirmacao: string) {
    if (!estorno) return
    setEstornando(true)
    try {
      await clienteHttp.post(`/contas-a-receber/baixas/${estorno.recebimento.id}/cancelar`, {}, cabecalhoConfirmacao(tokenConfirmacao))
    } catch (e) {
      setEstornando(false)
      throw new Error(extrairMensagemApi(e, 'Não foi possível estornar este recebimento.'))
    }
    setMensagem(`Recebimento de ${formatarMoedaBr(estorno.recebimento.total)} estornado: o título ${estorno.titulo.codigoExibicao ?? estorno.titulo.codigo} voltou a ficar em aberto e o valor saiu da conta em que tinha entrado.`)
    setEstorno(null)
    setEstornando(false)
    await carregar()
  }

  // ─── Cadastro ──────────────────────────────────────────────────────────────

  function abrirNovo() {
    setEditando(null)
    setCriadoAgoraId(null)
    setForm(formContaReceberVazio())
    setRepeticao(REPETICAO_UNICA)
    setErroForm(null)
    setModalAberto(true)
  }

  function abrirEdicao(titulo: ContaReceberLista) {
    setEditando(titulo)
    setCriadoAgoraId(null)
    setForm(contaParaForm(titulo))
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

  const somenteLeitura = Boolean(editando && (editando.status !== 'aberto' || editando.origem !== 'manual'))
  const repete = !editando && repeticao.tipo !== 'unica'

  /** Título parecido já lançado para o mesmo cliente: avisa, mas deixa gravar. */
  const avisoDuplicidade = useMemo(() => {
    if (!modalAberto || editando || !form.pessoaId) return null
    const documento = form.numeroDocumento.trim().toLowerCase()
    const valor = numeroDoTexto(form.valorTotal)
    const parecido = contas.find(
      (c) =>
        c.status !== 'cancelado' &&
        !c.cartao &&
        c.pessoaId === form.pessoaId &&
        ((documento && (c.numeroDocumento ?? '').trim().toLowerCase() === documento) ||
          (valor > 0 && !!form.vencimento && Math.abs(Number(c.valorTotal) - valor) < 0.005 && dataCivilDoIso(c.vencimento) === form.vencimento))
    )
    if (!parecido) return null
    return `este cliente já tem o título ${parecido.codigoExibicao ?? parecido.codigo}${parecido.numeroDocumento ? ` (${parecido.numeroDocumento})` : ''}, de ${formatarMoedaBr(Number(parecido.valorTotal) || 0)}, com vencimento em ${formatarDataBr(parecido.vencimento)}. Confira se não é o mesmo antes de gravar.`
  }, [modalAberto, editando, form.pessoaId, form.numeroDocumento, form.valorTotal, form.vencimento, contas])

  async function gravar() {
    const invalido = validarFormContaReceber(form, { exigirPlano: planos.length > 0 })
    if (invalido) return setErroForm(invalido)
    const quantidade = Math.floor(Number(repeticao.quantidade))
    if (repete && !(quantidade >= 2 && quantidade <= MAXIMO_DE_REPETICOES)) return setErroForm(`A quantidade de parcelas ou de meses precisa ficar entre 2 e ${MAXIMO_DE_REPETICOES}.`)
    setSalvando(true)
    setErroForm(null)
    try {
      const payload = formParaPayload(form)
      if (editando) {
        await clienteHttp.put(`/contas-a-receber/${editando.id}`, payload)
        setModalAberto(false)
        setEditando(null)
        setMensagem(`Título ${editando.codigoExibicao ?? editando.codigo} atualizado.`)
      } else if (repete) {
        const { data } = await clienteHttp.post<{ contas: ContaReceberLista[] }>('/contas-a-receber/lote', { ...payload, repeticao: repeticao.tipo, quantidade })
        setModalAberto(false)
        setMensagem(`${contagem(data.contas?.length ?? quantidade)} lançados, um por mês a partir de ${formatarDataBr(form.vencimento)}.`)
      } else {
        // Mantém a janela aberta, já com o código, para anexar o contrato ou a nota na hora.
        const { data } = await clienteHttp.post<{ conta: ContaReceberLista }>('/contas-a-receber', payload)
        setEditando(data.conta)
        setCriadoAgoraId(data.conta.id)
        setForm(contaParaForm(data.conta))
        setMensagem(`Título ${data.conta.codigoExibicao ?? data.conta.codigo} lançado.`)
      }
      await carregar()
    } catch (e) {
      setErroForm(extrairMensagemApi(e, 'Não foi possível gravar o título.'))
    } finally {
      setSalvando(false)
    }
  }

  async function confirmarExclusao(tokenConfirmacao: string) {
    if (!editando || !ehAdmin) return
    setExcluindo(true)
    try {
      await clienteHttp.delete(`/contas-a-receber/${editando.id}`, cabecalhoConfirmacao(tokenConfirmacao))
    } catch (e) {
      setExcluindo(false)
      throw new Error(extrairMensagemApi(e, 'Não foi possível excluir.'))
    }
    setMensagem(`Título ${editando.codigoExibicao ?? editando.codigo} excluído.`)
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
  const nomeDoMes = useMemo(() => {
    const [a, m] = hoje.split('-').map(Number)
    return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'long' })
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

  const situacaoDoTitulo = (c: ContaReceberLista): [string, string] =>
    c.status === 'pago' ? ['Recebido', COR_DO_GRUPO.recebidos.fundo]
    : c.status === 'cancelado' ? ['Cancelado', COR_DO_GRUPO.cancelados.fundo]
    : c.status === 'parcial' ? ['Parcial', COR_DO_GRUPO.hoje.fundo]
    : grupoDoTitulo(c, hoje) === 'vencidas' ? ['Vencido', COR_DO_GRUPO.vencidas.fundo]
    : ['Aberto', COR_DO_GRUPO.semana.fundo]

  const bolinha = (rotulo: string, corDoPonto: string) => (
    <span className="inline-flex items-center gap-1.5 text-[13px]"><i aria-hidden className={cn('size-[7px] rounded-full', corDoPonto)} />{rotulo}</span>
  )

  /** Linha de um título. `filha`: parcela mostrada dentro de um repasse de cartão. */
  function linhaDoTitulo(c: ContaReceberLista, filha = false) {
    const cor = COR_DO_GRUPO[grupoDoTitulo(c, hoje)]
    const aberta = contaEmAberto(c)
    const marcada = marcadas.has(c.id)
    const codigo = c.codigoExibicao ?? c.codigo
    const ultimo = c.status === 'pago' ? recebimentosDoTitulo(c).filter((r) => !r.estornado).pop() : undefined
    const prazo = aberta ? textoDoPrazo(diasDoVencimento(c.vencimento, hoje)) : ultimo ? `recebido em ${formatarDataBr(ultimo.data).slice(0, 5)}` : ''
    const nome = filha ? c.cartao?.clienteNome || 'Consumidor' : nomeDoPagador(c)
    const [rotuloSituacao, corSituacao] = situacaoDoTitulo(c)
    const altura = filha ? 'h-[38px]' : 'h-[46px]'
    return (
      <tr
        key={c.id}
        data-codigo={codigo}
        className={cn('cursor-pointer border-b border-border/70 last:border-b-0 hover:bg-muted/50', filha && 'bg-muted/30 text-[13px]', marcada && 'bg-primary/[0.07] hover:bg-primary/10', c.status === 'cancelado' && 'text-muted-foreground')}
        onClick={() => setFichaId(c.id)}
      >
        <td className="p-0"><i aria-hidden className={cn('block w-1', altura, cor.fundo, filha && 'opacity-45')} /></td>
        <td className="p-0" onClick={(e) => e.stopPropagation()}>
          {aberta && podeReceber && (
            <label className={cn('flex w-10 cursor-pointer items-center justify-center', altura)}>
              <input type="checkbox" name="selecionar-titulo" aria-label={`Selecionar o título ${codigo}, ${nome}, ${formatarMoedaBr(valorDaLinha(c))}`} className="size-4 cursor-pointer accent-primary" checked={marcada} onChange={(e) => marcar([c.id], e.target.checked)} />
            </label>
          )}
        </td>
        <td className="px-3 whitespace-nowrap">
          {filha ? (
            <span className="text-muted-foreground">{c.cartao?.totalParcelas ? `parcela ${c.cartao.parcela ?? 1}/${c.cartao.totalParcelas}` : 'parcela'}</span>
          ) : (
            <>
              <span className="font-mono tabular-nums">{formatarDataBr(c.vencimento)}</span>
              {prazo && <span className={cn('ml-1.5 text-xs', cor.texto)}>{prazo}</span>}
            </>
          )}
        </td>
        <td className="w-full max-w-0 min-w-[9rem] px-3">
          <button type="button" name="abrir-titulo" title={[nome, !filha && c.cartao?.clienteNome ? `venda de ${c.cartao.clienteNome}` : '', codigo].filter(Boolean).join(' · ')} className="block w-full truncate rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" onClick={(e) => { e.stopPropagation(); setFichaId(c.id) }}>
            {nome}
          </button>
        </td>
        <td className="hidden max-w-[11rem] truncate px-3 text-muted-foreground @[50rem]:table-cell" title={c.numeroDocumento ?? ''}>{c.numeroDocumento || codigo}</td>
        <td className="hidden max-w-[11rem] truncate px-3 text-muted-foreground whitespace-nowrap @[64rem]:table-cell">
          {c.cartao ? (filha ? `bruto ${formatarMoedaBr(Number(c.valorTotal) || 0)}` : `Taxa ${formatarMoedaBr(Number(c.valorDesconto) || 0)}`) : c.formaRecebimento ? rotuloFormaRecebimento(c.formaRecebimento) : '—'}
        </td>
        <td className="px-3 text-right font-mono font-medium whitespace-nowrap tabular-nums">{formatarMoedaBr(valorDaLinha(c))}</td>
        <td className="px-3 whitespace-nowrap">{bolinha(rotuloSituacao, corSituacao)}</td>
      </tr>
    )
  }

  /** Linha do repasse: as parcelas de cartão do dia, somadas; a seta mostra uma a uma. */
  function linhasDoRepasse(r: RepasseDeCartao) {
    const primeiro = r.titulos[0]
    const grupoDoRepasse = grupoDoTitulo(primeiro, hoje)
    const cor = COR_DO_GRUPO[grupoDoRepasse]
    const aberto = repassesAbertos.has(r.chave)
    const ids = r.titulos.map((c) => c.id)
    const todas = ids.every((id) => marcadas.has(id))
    const algumas = !todas && ids.some((id) => marcadas.has(id))
    const totais = totaisDoRepasse(r.titulos)
    const n = r.titulos.length
    return (
      <Fragment key={r.chave}>
        <tr data-repasse={r.chave} className={cn('cursor-pointer border-b border-border/70 last:border-b-0 hover:bg-muted/50', todas && 'bg-primary/[0.07] hover:bg-primary/10')} onClick={() => alternarRepasse(r.chave)}>
          <td className="p-0"><i aria-hidden className={cn('block h-[46px] w-1', cor.fundo)} /></td>
          <td className="p-0" onClick={(e) => e.stopPropagation()}>
            {podeReceber && (
              <label className="flex h-[46px] w-10 cursor-pointer items-center justify-center">
                <input
                  type="checkbox"
                  name="selecionar-repasse"
                  aria-label={`Selecionar as ${n} parcelas do repasse ${r.nome} de ${formatarDataBr(r.vencimento)}, ${formatarMoedaBr(totais.liquido)}`}
                  className="size-4 cursor-pointer accent-primary"
                  checked={todas}
                  ref={(el) => { if (el) el.indeterminate = algumas }}
                  onChange={(e) => marcar(ids, e.target.checked)}
                />
              </label>
            )}
          </td>
          <td className="px-3 whitespace-nowrap">
            <span className="font-mono tabular-nums">{formatarDataBr(r.vencimento)}</span>
            <span className={cn('ml-1.5 text-xs', cor.texto)}>{textoDoPrazo(diasDoVencimento(r.vencimento, hoje))}</span>
          </td>
          <td className="w-full max-w-0 min-w-[9rem] px-3">
            <button type="button" name="abrir-repasse" aria-expanded={aberto} title={r.nome} className="flex w-full items-center gap-1.5 truncate rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" onClick={(e) => { e.stopPropagation(); alternarRepasse(r.chave) }}>
              <span aria-hidden className="w-3 shrink-0 text-muted-foreground">{aberto ? '▾' : '▸'}</span>
              <span className="truncate">{r.nome}</span>
              <span className="sr-only">{aberto ? ', recolher as parcelas' : `, ver as ${n} parcelas`}</span>
            </button>
          </td>
          <td className="hidden px-3 text-muted-foreground whitespace-nowrap @[50rem]:table-cell">Repasse · {n} parcelas</td>
          <td className="hidden px-3 text-muted-foreground whitespace-nowrap @[64rem]:table-cell">Taxa {formatarMoedaBr(totais.taxa)}</td>
          <td className="px-3 text-right font-mono font-medium whitespace-nowrap tabular-nums">{formatarMoedaBr(totais.liquido)}</td>
          <td className="px-3 whitespace-nowrap">{grupoDoRepasse === 'vencidas' ? bolinha('Não conferido', COR_DO_GRUPO.vencidas.fundo) : bolinha('Previsto', COR_DO_GRUPO.semana.fundo)}</td>
        </tr>
        {aberto && r.titulos.map((c) => linhaDoTitulo(c, true))}
      </Fragment>
    )
  }

  const totalMostrados = blocos.reduce((s, b) => s + b.mostrados.reduce((n, item) => n + (item.tipo === 'repasse' ? item.repasse.titulos.length : 1), 0), 0)
  const totalSelecionado = somaDasLinhas(selecionadas)
  const taxasDaLista = visiveis.reduce((s, c) => s + (c.cartao ? Math.round((Number(c.valorDesconto) || 0) * 100) : 0), 0) / 100
  const janelaAberta = modalAberto || !!aReceber || !!estorno || confirmExcluirAberto || !!cobrancaPessoaId

  const numeroDoLado = (rotulo: string, valor: number | null, nome: string) => (
    <div className="min-w-0">
      <p className="text-sm text-muted-foreground">{rotulo}</p>
      <p className="font-mono text-[17px] font-medium tabular-nums" data-testid={nome}>{carregando || valor == null ? '—' : formatarMoedaBr(valor)}</p>
    </div>
  )

  return (
    <div className={cn('mx-auto min-w-0 max-w-[80rem] space-y-4 pb-2', podeReceber && selecionadas.length > 0 && 'pb-36 xl:pb-24')}>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">Contas a receber</h1>
          <p className="text-sm text-muted-foreground" suppressHydrationWarning>{dataPorExtenso}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="ghost"><Link href="/fluxo-de-caixa">Ver fluxo de caixa</Link></Button>
          <Button type="button" variant="outline" name="exportar-planilha" onClick={exportar} disabled={visiveis.length === 0}>Exportar planilha</Button>
          {podeCriar && <Button type="button" name="novo-titulo" onClick={abrirNovo}>Novo título</Button>}
        </div>
      </header>

      <ReguaVencimentos
        regua={regua}
        grupoAtivo={grupo}
        filtrado={qtdExtras > 0 || quem !== 'todos'}
        carregando={carregando}
        rotuloTotal="Total a receber"
        unidade={['título', 'títulos']}
        nomes={NOMES_DA_REGUA}
        lado={
          <div className="flex flex-wrap gap-x-7 gap-y-2 sm:text-right">
            {numeroDoLado('De clientes', porOrigem.clientes, 'a-receber-clientes')}
            {numeroDoLado('De cartões (líquido)', porOrigem.cartoes, 'a-receber-cartoes')}
            {numeroDoLado(`Recebido em ${nomeDoMes}`, recebidoNoMes, 'recebido-no-mes')}
          </div>
        }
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
          id="busca-titulos"
          name="busca-titulos"
          type="search"
          aria-label="Buscar por cliente, pedido, documento, código ou cartão"
          placeholder="Buscar cliente, pedido, documento, código ou cartão"
          className={cn(classesCampoLista, 'h-[38px] min-w-[14rem] flex-1')}
          value={busca}
          onChange={(e) => { setBusca(e.target.value); setLimite(LINHAS_POR_VEZ) }}
        />
        <div role="group" aria-label="De quem" className="flex rounded-lg border border-border/70 bg-muted/60 p-[3px]">
          {QUEM.map((q) => (
            <button key={q.id} type="button" name={`quem-${q.id}`} aria-pressed={quem === q.id} className={classeSegmento(quem === q.id)} onClick={() => { setQuem(q.id); setLimite(LINHAS_POR_VEZ) }}>{q.rotulo}</button>
          ))}
        </div>
        <div role="group" aria-label="Situação" className="flex rounded-lg border border-border/70 bg-muted/60 p-[3px]">
          {SITUACOES.map((s) => (
            <button key={s.id} type="button" name={`situacao-${s.id}`} aria-pressed={situacao === s.id} className={classeSegmento(situacao === s.id)} onClick={() => { setSituacao(s.id); setLimite(LINHAS_POR_VEZ); if (s.id !== 'aberta') setGrupo('') }}>{s.rotulo}</button>
          ))}
        </div>
        <Button type="button" variant="outline" name="mais-filtros" aria-expanded={filtrosAbertos} aria-controls="painel-filtros" onClick={() => setFiltrosAbertos((v) => !v)}>
          {filtrosAbertos ? 'Ocultar filtros' : 'Mais filtros'}{qtdExtras > 0 ? ` (${qtdExtras})` : ''}
        </Button>
        {temFiltro && <Button type="button" variant="ghost" name="limpar-filtros" onClick={limparFiltros}>Limpar filtros</Button>}
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <span id="rotulo-agrupar" className="text-xs text-muted-foreground">Agrupar por</span>
        <div role="group" aria-labelledby="rotulo-agrupar" className="flex rounded-lg border border-border/70 bg-muted/60 p-[3px]">
          {AGRUPAR.map((a) => (
            <button key={a.id} type="button" name={`agrupar-${a.id}`} aria-pressed={agrupar === a.id} className={classeSegmento(agrupar === a.id)} onClick={() => { setAgrupar(a.id); setLimite(LINHAS_POR_VEZ) }}>{a.rotulo}</button>
          ))}
        </div>
        {agrupar === 'pagador' && <span className="text-xs text-muted-foreground">Quem mais deve em atraso aparece primeiro.</span>}
      </div>

      {filtrosAbertos && (
        <div id="painel-filtros" className="grid min-w-0 grid-cols-1 gap-3 rounded-xl border border-border/70 bg-card p-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="min-w-0">
            <ComboboxPessoa rotulo="Cliente" pessoas={clientesAtivos} valor={extras.pessoaId} aoMudar={(pessoaId) => setExtras((e) => ({ ...e, pessoaId }))} permitirVazio rotuloVazio="Todos" placeholder="Digite para buscar..." />
          </div>
          <div className="min-w-0">
            <ComboboxPlanoFinanceiro rotulo="Plano financeiro" planos={planos} valor={extras.planoFinanceiroId} aoMudar={(planoFinanceiroId) => setExtras((e) => ({ ...e, planoFinanceiroId }))} permitirVazio rotuloVazio="Todos" placeholder="Digite código ou nome..." />
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="filtro-forma">Forma de recebimento</Label>
            <select id="filtro-forma" name="filtro-forma" className={classesCampo} value={extras.forma} onChange={(e) => setExtras((x) => ({ ...x, forma: e.target.value }))}>
              {OPCOES_FORMA_RECEBIMENTO.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="filtro-cartao">Cartão / adquirente</Label>
            <select id="filtro-cartao" name="filtro-cartao" className={classesCampo} value={extras.cartaoId} onChange={(e) => setExtras((x) => ({ ...x, cartaoId: e.target.value }))}>
              <option value="">Todos</option>
              {cartoes.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </div>
          <InputPadrao id="filtro-vencimento-de" name="filtro-vencimento-de" rotulo="Vencimento de" type="date" value={extras.vencimentoDe} onChange={(e) => setExtras((x) => ({ ...x, vencimentoDe: e.target.value }))} />
          <InputPadrao id="filtro-vencimento-ate" name="filtro-vencimento-ate" rotulo="Vencimento até" type="date" value={extras.vencimentoAte} onChange={(e) => setExtras((x) => ({ ...x, vencimentoAte: e.target.value }))} />
        </div>
      )}

      <div className="@container min-w-0 overflow-x-auto rounded-xl border border-border/70 bg-card">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b border-border/70">
              <th className="w-1 p-0" />
              <th className="w-10 p-0">
                {podeReceber && (
                  <label className="flex h-10 w-10 cursor-pointer items-center justify-center">
                    <input type="checkbox" name="selecionar-todos" aria-label="Selecionar todos os títulos em aberto da lista" className="size-4 cursor-pointer accent-primary" checked={todasMarcadas} disabled={selecionaveis.length === 0} onChange={(e) => marcar(selecionaveis.map((c) => c.id), e.target.checked)} />
                  </label>
                )}
              </th>
              {cabecalho('vencimento', 'Vencimento', 'whitespace-nowrap')}
              {cabecalho('pagador', 'Quem paga', 'w-full')}
              <th className="hidden px-3 py-2.5 font-medium whitespace-nowrap @[50rem]:table-cell">Venda / documento</th>
              <th className="hidden px-3 py-2.5 font-medium @[64rem]:table-cell">Forma</th>
              {cabecalho('valor', situacao === 'aberta' ? 'A receber' : 'Valor', 'text-right whitespace-nowrap')}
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
                    <>Nenhum título a receber ainda. Eles nascem das vendas a prazo e no cartão{podeCriar ? ', ou clique em “Novo título” para lançar um à mão.' : '.'}</>
                  ) : temFiltro ? (
                    <>Nenhum título com estes filtros. <button type="button" className="text-primary underline-offset-2 hover:underline" onClick={limparFiltros}>Limpar filtros</button></>
                  ) : situacao === 'aberta' ? (
                    'Nada a receber: todos os títulos estão quitados.'
                  ) : (
                    'Nenhum título nesta situação.'
                  )}
                </td>
              </tr>
            ) : (
              blocos.map((bloco) => {
                const cor = COR_DO_GRUPO[bloco.cor]
                const p = bloco.pagador
                return (
                  <Fragment key={bloco.id}>
                    <tr className="border-b border-border/70 bg-muted/40">
                      <td className="p-0"><i aria-hidden className={cn('block h-9 w-1', cor.fundo)} /></td>
                      <th scope="colgroup" colSpan={7} className="h-9 px-3 text-left text-xs font-medium text-muted-foreground">
                        <div className="flex items-center justify-between gap-3">
                          <span className="min-w-0 truncate">
                            <span className={cn('font-semibold', p ? 'text-foreground' : cor.texto)}>{bloco.nome}</span> · {contagem(bloco.titulos.length)} · <span className="font-mono tabular-nums">{formatarMoedaBr(somaDasLinhas(bloco.titulos))}</span>
                            {p && p.vencido > 0 && (
                              <span className="text-destructive"> · {formatarMoedaBr(p.vencido)} {p.quantidadeVencida === 1 ? 'vencido' : 'vencidos'}, o mais antigo há {p.diasDoMaisAntigo} {p.diasDoMaisAntigo === 1 ? 'dia' : 'dias'}</span>
                            )}
                          </span>
                          {p && !p.cartao && p.pessoaId && p.vencido > 0 && podeEditar && (
                            <Button type="button" variant="outline" size="sm" name="cobrar-cliente" className="h-7 shrink-0" aria-label={`Cobrar ${p.nome}`} onClick={() => setCobrancaPessoaId(p.pessoaId)}>Cobrar</Button>
                          )}
                        </div>
                      </th>
                    </tr>
                    {bloco.mostrados.map((item) => (item.tipo === 'repasse' ? linhasDoRepasse(item.repasse) : linhaDoTitulo(item.titulo)))}
                  </Fragment>
                )
              })
            )}
          </tbody>
        </table>
        {!carregando && visiveis.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/70 px-4 py-2.5 text-sm text-muted-foreground">
            <span>
              {totalMostrados < visiveis.length ? `Mostrando ${totalMostrados} de ${contagem(visiveis.length)}` : contagem(visiveis.length)}
              {taxasDaLista > 0 && <> · taxas de cartão <span className="font-mono tabular-nums">{formatarMoedaBr(taxasDaLista)}</span></>}
              {' '}· {situacao === 'aberta' ? 'a receber' : 'soma'} <span className="font-mono font-medium text-foreground tabular-nums">{formatarMoedaBr(somaDasLinhas(visiveis))}</span>
            </span>
            {totalMostrados < visiveis.length && <Button type="button" variant="outline" size="sm" name="mostrar-mais" onClick={() => setLimite((l) => l + LINHAS_POR_VEZ)}>Mostrar mais</Button>}
          </div>
        )}
      </div>

      {podeReceber && selecionadas.length > 0 && (
        <div role="region" aria-label="Recebimento dos títulos selecionados" className="fixed inset-x-3 bottom-16 z-30 mx-auto flex max-w-[56rem] flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-foreground px-4 py-3 text-background shadow-[0_12px_32px_rgb(0_0_0/0.25)] xl:bottom-4">
          <div className="min-w-[10rem] flex-1">
            <p className="text-sm opacity-80">{selecionadas.length === 1 ? '1 título selecionado' : `${selecionadas.length} títulos selecionados`}{soCartaoSelecionado ? ' · repasse de cartão' : ''}</p>
            <p className="font-mono text-lg font-medium leading-tight tabular-nums" data-testid="total-selecionado">{formatarMoedaBr(totalSelecionado)}</p>
          </div>
          <select name="barra-conta-entrada" aria-label="Conta em que o dinheiro entra" className="h-9 max-w-[15rem] rounded-md border border-background/30 bg-transparent px-2 text-sm text-background [&>option]:bg-background [&>option]:text-foreground" value={contaEmpresaId} onChange={(e) => setContaEmpresaId(e.target.value)}>
            <option value="">Entra em qual conta?</option>
            {contasEmpresa.map((c) => <option key={c.id} value={c.id}>{rotuloOpcaoContaEmpresa(c)}</option>)}
          </select>
          <input type="date" name="barra-data-recebimento" aria-label="Data do recebimento" className="h-9 rounded-md border border-background/30 bg-transparent px-2 text-sm text-background [color-scheme:dark] dark:[color-scheme:light]" value={pagoEm} onChange={(e) => setPagoEm(e.target.value)} />
          <button type="button" name="limpar-selecao" className="h-9 rounded-md px-2 text-sm underline-offset-2 opacity-80 hover:underline hover:opacity-100" onClick={() => setMarcadas(new Set())}>Limpar seleção</button>
          <Button type="button" name="receber-selecionados" onClick={() => setAReceber(selecionadas)}>
            {soCartaoSelecionado ? 'Conferir repasse' : selecionadas.length === 1 ? 'Receber 1 título' : `Receber ${selecionadas.length} títulos`}
          </Button>
        </div>
      )}

      <FichaTituloReceber
        titulo={ficha}
        hoje={hoje}
        podeReceber={podeReceber}
        podeEstornar={podeEstornar}
        podeEditar={podeEditar}
        janelaPorCima={janelaAberta}
        aoFechar={() => setFichaId(null)}
        aoReceber={(c) => setAReceber([c])}
        aoEditar={abrirEdicao}
        aoCobrar={(c) => setCobrancaPessoaId(c.pessoaId)}
        aoEstornar={(titulo, recebimento) => setEstorno({ titulo, recebimento })}
      />

      <ModalReceberTitulos
        aberto={!!aReceber}
        titulos={aReceber ?? []}
        contasEmpresa={contasEmpresa}
        contaEmpresaId={contaEmpresaId}
        pagoEm={pagoEm}
        aoMudarContaEmpresa={setContaEmpresaId}
        aoMudarPagoEm={setPagoEm}
        aoFechar={() => setAReceber(null)}
        aoReceber={(quantidade, total) => void aoReceberTitulos(quantidade, total)}
      />

      <ModalCobrarCliente
        cliente={nomeDaCobranca}
        vencidos={vencidosDaCobranca}
        hoje={hoje}
        empresa={empresa}
        aoFechar={() => setCobrancaPessoaId(null)}
        aoAnotar={(texto) => {
          setCobrancaPessoaId(null)
          setMensagem(texto)
          void carregar()
        }}
      />

      <Modal
        aberto={modalAberto}
        aoFechar={fecharModal}
        titulo={editando ? `Título ${editando.codigoExibicao ?? editando.codigo}` : 'Novo título a receber'}
        descricao={
          editando
            ? somenteLeitura
              ? editando.origem !== 'manual'
                ? 'Este título veio de uma venda ou de outro documento do sistema: os dados só mudam pela origem. Anexos continuam liberados.'
                : 'Este título já tem recebimento: estorne o recebimento para poder alterar os dados.'
              : criadoAgoraId === editando.id
                ? 'Título lançado. Se quiser, anexe o contrato ou a nota abaixo; depois é só fechar.'
                : 'Altere os dados e grave.'
            : 'Informe quem, quanto e quando. O código é gerado ao gravar.'
        }
        largura="2xl"
        rodape={
          <div className="flex w-full flex-wrap justify-between gap-2">
            <div>
              {ehAdmin && editando && !somenteLeitura && (
                <Button type="button" variant="destructive" name="excluir-titulo" disabled={salvando || excluindo} onClick={() => setConfirmExcluirAberto(true)}>{excluindo ? 'Excluindo…' : 'Excluir'}</Button>
              )}
            </div>
            <div className="flex gap-2">
              <Button type="button" variant="outline" onClick={fecharModal} disabled={salvando || excluindo}>Fechar</Button>
              {!somenteLeitura && ((editando && podeEditar) || (!editando && podeCriar)) && (
                <Button type="button" name="gravar-titulo" disabled={salvando || excluindo} onClick={() => void gravar()}>
                  {salvando ? 'Gravando…' : avisoDuplicidade ? 'Gravar mesmo assim' : repete ? 'Lançar os títulos' : 'Gravar'}
                </Button>
              )}
            </div>
          </div>
        }
      >
        <FormularioContaReceber
          form={form}
          aoMudar={setForm}
          clientes={clientesAtivos}
          planos={planos}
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
        titulo="Estornar este recebimento?"
        mensagem={estorno ? `Título ${estorno.titulo.codigoExibicao ?? estorno.titulo.codigo} · recebimento de ${formatarMoedaBr(estorno.recebimento.total)} em ${formatarDataBr(estorno.recebimento.data)}. O título volta a ficar em aberto e o valor sai da conta em que entrou. Digite sua senha para confirmar.` : ''}
        aoConfirmar={confirmarEstorno}
        aoCancelar={() => { if (!estornando) setEstorno(null) }}
        ocupado={estornando}
      />

      <ModalConfirmacaoComSenha
        aberto={confirmExcluirAberto}
        titulo="Excluir título?"
        mensagem={`Excluir o título ${editando ? editando.codigoExibicao ?? editando.codigo : ''} não pode ser desfeito. Digite sua senha para confirmar.`}
        aoCancelar={() => { if (!excluindo) setConfirmExcluirAberto(false) }}
        aoConfirmar={confirmarExclusao}
        ocupado={excluindo}
      />
    </div>
  )
}

export default function PaginaContasAReceber() {
  return (
    <ProtegerRota chaveDaPagina="contas-a-receber">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoContasAReceber />
      </Suspense>
    </ProtegerRota>
  )
}
