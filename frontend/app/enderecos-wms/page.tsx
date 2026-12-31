'use client'

/**
 * Logística › Estoque e endereços › Endereços: o depósito em mapa (a rua de frente) ou em lista, com o
 * endereço escolhido ao lado. A busca e o filtro de situação trocam o mapa pelos endereços achados.
 * O endereço escolhido fica no endereço da página (?endereco=): no celular, voltar mostra o mapa.
 */
import { Suspense, useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import { useSearchParams } from 'next/navigation'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { AreasDoLocal } from '@/components/enderecos-wms/areas-do-local'
import { ArvoreEnderecosWms, type ApartamentoWms } from '@/components/enderecos-wms/arvore-enderecos-wms'
import { CadastroEnderecos, type CadastroAberto, type ResultadoCadastro } from '@/components/enderecos-wms/cadastro-enderecos'
import { EnderecosAchados } from '@/components/enderecos-wms/enderecos-achados'
import { MapaDaRua } from '@/components/enderecos-wms/mapa-da-rua'
import { EXTRAS_NIVEL_WMS_VAZIOS, ModalNivelWms, type AlvoModalWms, type ExtrasNivelWms } from '@/components/enderecos-wms/modal-nivel-wms'
import { PainelEndereco } from '@/components/enderecos-wms/painel-endereco'
import { ModalEtiquetas } from '@/components/estoque/modal-etiquetas'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { AvisoDaTela, EscolhaEmBotoes, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { ROTULO_AREA } from '@/lib/endereco-wms'
import {
  completarCodigoNivelWms,
  coletarIdsCaminho,
  formGerarAPartirDoNo,
  FILHO_NIVEL,
  FORM_GERAR_WMS_VAZIO,
  ROTULO_NOVO_FILHO,
  rotuloNivelEstruturaWms,
  type AreaWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { abreParametrosDaLogistica } from '@/lib/filtrar-abas-pagina'
import { etiquetasDeEndereco, LIMITE_DE_ETIQUETAS, tentarImprimir } from '@/lib/imprimir-etiquetas'
import { contarUso, filtrarPosicoes, posicoesAbaixo, posicoesPorNivel, type SituacaoFiltro } from '@/lib/mapa-enderecos'
import type { MapaDoDeposito, PosicaoDoMapa } from '@/lib/servidor/wms'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

const SITUACOES: { valor: SituacaoFiltro; rotulo: string }[] = [
  { valor: 'todas', rotulo: 'Todas' },
  { valor: 'livre', rotulo: 'Livres' },
  { valor: 'picking', rotulo: 'Picking' },
  { valor: 'pulmao', rotulo: 'Pulmão' },
  { valor: 'repor', rotulo: 'Picking para repor' },
  { valor: 'bloqueada', rotulo: 'Bloqueadas' },
]

function escolherEndereco(codigo: string | null) {
  const url = new URL(window.location.href)
  if (codigo) url.searchParams.set('endereco', codigo)
  else url.searchParams.delete('endereco')
  window.history.pushState(null, '', url)
}

function acharNo(nos: ItemEstruturaWms[], id: string): ItemEstruturaWms | null {
  for (const no of nos) {
    if (no.id === id) return no
    const filhos = no.filhos ?? []
    const achou = acharNo(filhos, id)
    if (achou) return achou
  }
  return null
}

function breadcrumb(nos: ItemEstruturaWms[], id: string): string {
  const ids = coletarIdsCaminho(nos, id) ?? []
  const codigos: string[] = []
  let lista = nos
  for (const nid of ids) {
    const no = lista.find((n) => n.id === nid)
    if (!no) break
    codigos.push(no.codigo)
    lista = no.filhos ?? []
  }
  return codigos.join(' / ')
}

export default function PaginaEnderecosWms() {
  return (
    <ProtegerRota chaveDaPagina="enderecos-wms">
      <Suspense fallback={<p className="text-sm text-muted-foreground">Carregando…</p>}>
        <ConteudoEnderecosWms />
      </Suspense>
    </ProtegerRota>
  )
}

type Confirmacao = { titulo: string; mensagem: string; rotulo: string; acao: () => Promise<void> }

function ConteudoEnderecosWms() {
  const { perfil } = useSessaoDoUsuario()
  const podeCriar = usePermissao('estoque:create')
  const podeEditar = usePermissao('estoque:edit')
  const veSaldos = !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === 'saldos-endereco'))
  const escolhido = useSearchParams().get('endereco')

  const [arvore, setArvore] = useState<ItemEstruturaWms[]>([])
  const [mapa, setMapa] = useState<MapaDoDeposito>({ posicoes: [], areas: [] })
  const [carregando, setCarregando] = useState(true)
  const [localId, setLocalId] = useState('')
  const [ruaId, setRuaId] = useState('')
  const [modo, setModo] = useState<'mapa' | 'lista'>('mapa')
  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState<SituacaoFiltro>('todas')
  const [expandidos, setExpandidos] = useState<Set<string>>(new Set())
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [etiquetasDe, setEtiquetasDe] = useState<string | null>(null)
  const [cadastro, setCadastro] = useState<CadastroAberto | null>(null)

  const [modalNivel, setModalNivel] = useState(false)
  const [editando, setEditando] = useState(false)
  const [nivelForm, setNivelForm] = useState<AlvoModalWms>('departamento')
  const [parentId, setParentId] = useState<string | null>(null)
  const [idEdicao, setIdEdicao] = useState('')
  const [codigo, setCodigo] = useState('')
  const [nome, setNome] = useState('')
  const [status, setStatus] = useState('ativo')
  const [extras, setExtras] = useState<ExtrasNivelWms>(EXTRAS_NIVEL_WMS_VAZIOS)
  const [hierarquia, setHierarquia] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [erroModal, setErroModal] = useState('')

  const [confirmacao, setConfirmacao] = useState<Confirmacao | null>(null)
  const [confirmando, setConfirmando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const [estrutura, conteudo] = await Promise.all([clienteHttp.get<{ arvore: ItemEstruturaWms[] }>('/estrutura-wms'), clienteHttp.get<MapaDoDeposito>('/estrutura-wms/mapa')])
      setArvore(estrutura.data.arvore)
      setMapa(conteudo.data)
    } catch (err: unknown) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, 'Não foi possível carregar os endereços.') })
    } finally {
      setCarregando(false)
    }
  }, [])
  useEffect(() => {
    void carregar()
  }, [carregar])

  function aoAlternarExpansao(id: string) {
    setExpandidos((prev) => {
      const prox = new Set(prev)
      if (!prox.delete(id)) prox.add(id)
      return prox
    })
  }

  /** Faz a mudança, atualiza a tela e diz o resultado (ou o erro) no aviso do topo. */
  async function mudar(acao: () => Promise<unknown>, texto: string, falhou: string) {
    try {
      await acao()
      await carregar()
      setAviso(texto ? { tipo: 'ok', texto } : null)
    } catch (err: unknown) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(err, falhou) })
    }
  }

  /** Abre o formulário já limpo; cada chamada diz só o que muda. */
  function abrirModal(dados: {
    nivel: AlvoModalWms
    editando: boolean
    parentId: string | null
    id?: string
    codigo?: string
    nome?: string
    status?: string
    extras?: Partial<ExtrasNivelWms>
    hierarquia?: string
  }) {
    setEditando(dados.editando)
    setNivelForm(dados.nivel)
    setParentId(dados.parentId)
    setIdEdicao(dados.id ?? '')
    setCodigo(dados.codigo ?? '')
    setNome(dados.nome ?? '')
    setStatus(dados.status === 'bloqueado' ? 'bloqueado' : 'ativo')
    setExtras({ ...EXTRAS_NIVEL_WMS_VAZIOS, ...dados.extras })
    setHierarquia(dados.hierarquia ?? '')
    setErroModal('')
    setModalNivel(true)
  }

  function abrirNovoLocal() {
    abrirModal({ nivel: 'departamento', editando: false, parentId: null })
  }

  function aoNovoFilho(no: ItemEstruturaWms) {
    const filho = FILHO_NIVEL[no.nivel as NivelEstruturaWms]
    if (!filho) return
    abrirModal({ nivel: filho, editando: false, parentId: no.id, hierarquia: breadcrumb(arvore, no.id) })
  }

  function aoEditarNo(no: ItemEstruturaWms) {
    abrirModal({
      nivel: no.nivel as NivelEstruturaWms,
      editando: true,
      parentId: no.parentId ?? null,
      id: no.id,
      codigo: no.codigo,
      nome: no.nome,
      status: no.status,
      extras: {
        usaAreasDe: no.usaAreasDe ?? '',
        capacidadePesoKg: no.capacidadePesoKg ? String(no.capacidadePesoKg).replace('.', ',') : '',
      },
      hierarquia: breadcrumb(arvore, no.id),
    })
  }

  function aoEditarAp(ap: ApartamentoWms) {
    abrirModal({ nivel: 'apartamento', editando: true, parentId: ap.nivelId, id: ap.id, codigo: ap.codigo, status: ap.status, hierarquia: ap.codigoCompleto })
  }

  function aoEditarArea(area: AreaWms) {
    abrirModal({ nivel: area.vaga ? 'vaga' : 'area', editando: true, parentId: area.localId, id: area.id, nome: area.nome ?? '', status: area.status, hierarquia: area.codigoCompleto })
  }

  function aoNovaVaga(area: AreaWms) {
    abrirModal({ nivel: 'vaga', editando: false, parentId: area.localId, hierarquia: area.codigoCompleto })
  }

  async function aoSalvarNivel(evento: FormEvent) {
    evento.preventDefault()
    const ehArea = nivelForm === 'area' || nivelForm === 'vaga'
    const codigoOk = ehArea ? codigo.trim() : completarCodigoNivelWms(nivelForm, codigo)
    if (!codigoOk && !(ehArea && editando)) {
      setErroModal(nivelForm === 'vaga' ? 'Informe o número da vaga.' : 'Preencha o código.')
      return
    }
    setSalvando(true)
    setErroModal('')
    try {
      if (ehArea) {
        // Área e vaga: o código vem do local. Muda só a situação e, na vaga, o nome.
        if (editando) await clienteHttp.put(`/enderecos-wms/${idEdicao}`, { status, nome: nivelForm === 'vaga' ? nome.trim() : undefined })
        else await clienteHttp.post('/enderecos-wms', { localId: parentId, vaga: codigoOk, nome: nome.trim(), status })
      } else if (nivelForm === 'apartamento') {
        if (editando) {
          const { data } = await clienteHttp.put<{ codigoCompleto?: string }>(`/enderecos-wms/${idEdicao}`, { codigo: codigoOk, status })
          // O painel acompanha o código novo.
          if (escolhido && data.codigoCompleto && idEdicao === selecionada?.id) escolherEndereco(data.codigoCompleto)
        } else await clienteHttp.post('/enderecos-wms', { nivelId: parentId, codigo: codigoOk, status })
      } else {
        const corpo = {
          codigo: codigoOk,
          nome: nome.trim() || codigoOk,
          status,
          usaAreasDe: nivelForm === 'departamento' ? extras.usaAreasDe : undefined,
          capacidadePesoKg: nivelForm === 'nivel' ? extras.capacidadePesoKg : undefined,
        }
        if (editando) await clienteHttp.put(`/estrutura-wms/${idEdicao}`, corpo)
        else await clienteHttp.post('/estrutura-wms', { ...corpo, parentId: parentId || undefined })
      }
      await carregar()
      setModalNivel(false)
      setAviso({ tipo: 'ok', texto: 'Salvo.' })
    } catch (err: unknown) {
      setErroModal(extrairMensagemApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  function aoStatusNo(no: ItemEstruturaWms, novo: string) {
    const nomeDoItem = `${rotuloNivelEstruturaWms(no.nivel)} ${no.codigo}`
    const gravar = () => mudar(() => clienteHttp.put(`/estrutura-wms/${no.id}`, { status: novo }), novo === 'bloqueado' ? `${nomeDoItem}: bloqueio feito, com tudo o que fica abaixo.` : `${nomeDoItem}: bloqueio retirado.`, 'Não foi possível alterar a situação.')
    if (novo !== 'bloqueado') return void gravar()
    const uso = contarUso(posicoesAbaixo(no, porNivel))
    setConfirmacao({
      titulo: `Bloquear ${nomeDoItem.toLowerCase().replace(no.codigo.toLowerCase(), no.codigo)}?`,
      mensagem: `Bloqueia ${uso.total} ${uso.total === 1 ? 'posição' : 'posições'}, ${uso.ocupadas} em uso. O que está guardado ali sai do disponível para venda até desbloquear.`,
      rotulo: 'Bloquear',
      acao: gravar,
    })
  }
  const aoStatusAp = (ap: ApartamentoWms, novo: string) =>
    void mudar(() => clienteHttp.put(`/enderecos-wms/${ap.id}`, { status: novo }), `Posição ${ap.codigoCompleto} ${novo === 'bloqueado' ? 'bloqueada' : 'desbloqueada'}.`, 'Não foi possível alterar a situação.')
  const aoStatusArea = (area: AreaWms, novo: string) =>
    void mudar(() => clienteHttp.put(`/enderecos-wms/${area.id}`, { status: novo }), `${area.codigoCompleto} ${novo === 'bloqueado' ? 'bloqueado' : 'desbloqueado'}.`, 'Não foi possível alterar a situação.')
  const aoMoverNo = (id: string, alvoId: string, posicao: 'antes' | 'depois' | 'dentro') => void mudar(() => clienteHttp.patch(`/estrutura-wms/${id}/mover`, { alvoId, posicao }), '', 'Não foi possível mover.')
  const aoMoverAp = (id: string, alvoId: string, posicao: 'antes' | 'depois') => void mudar(() => clienteHttp.patch(`/enderecos-wms/${id}/mover`, { alvoId, posicao }), '', 'Não foi possível mover.')

  const locais = useMemo(() => arvore.filter((n) => n.nivel === 'departamento'), [arvore])
  const porNivel = useMemo(() => posicoesPorNivel(mapa.posicoes), [mapa])
  const existentes = useMemo(() => new Set(mapa.posicoes.map((p) => p.codigoCompleto)), [mapa])
  const produtosPorArea = useMemo(() => new Map(mapa.areas.map((a) => [a.id, a.produtos])), [mapa])
  const selecionada = escolhido ? mapa.posicoes.find((p) => p.codigoCompleto === escolhido.toUpperCase()) : undefined
  /** Quem chega com um endereço escolhido vê a rua dele. */
  const caminhoDoEscolhido = useMemo(() => (selecionada ? coletarIdsCaminho(arvore, selecionada.nivelId) ?? [] : []), [arvore, selecionada])
  const local = locais.find((l) => l.id === (localId || caminhoDoEscolhido[0])) ?? locais[0]
  const ruas = local?.filhos ?? []
  const rua = ruas.find((x) => x.id === (ruaId || caminhoDoEscolhido[1])) ?? ruas[0]
  const uso = contarUso(local ? posicoesAbaixo(local, porNivel) : [])
  const procurando = busca.trim() !== '' || situacao !== 'todas'
  const achadas = useMemo(() => (procurando ? filtrarPosicoes(arvore, mapa.posicoes, busca, situacao) : []), [procurando, arvore, mapa, busca, situacao])

  function abrirCadastro(no?: ItemEstruturaWms) {
    setAviso(null)
    setCadastro(
      no
        ? { origem: no.nivel as NivelEstruturaWms, caminho: breadcrumb(arvore, no.id), form: formGerarAPartirDoNo(arvore, no) }
        : { origem: null, caminho: '', form: { ...FORM_GERAR_WMS_VAZIO, departamentoId: local?.id ?? '', novoDepartamento: !local } }
    )
  }

  async function aoCadastrar(r: ResultadoCadastro, imprimir: boolean) {
    const impressao = imprimir && r.codigos.length ? tentarImprimir(etiquetasDeEndereco(r.codigos.slice(0, LIMITE_DE_ETIQUETAS))) : null
    const feito = `${r.criados} ${r.criados === 1 ? 'endereço cadastrado' : 'endereços cadastrados'}${r.pulados ? `, ${r.pulados} já ${r.pulados === 1 ? 'existia' : 'existiam'}` : ''}.`
    await carregar()
    setCadastro(null)
    setExpandidos(new Set(r.idsParaExpandir))
    setLocalId(r.idsParaExpandir[0] ?? '')
    setRuaId(r.idsParaExpandir[1] ?? '')
    setModo('mapa')
    setAviso({ tipo: impressao?.tipo ?? 'ok', texto: impressao ? `${feito} ${impressao.texto}` : feito })
  }

  function aoExcluirNo(no: ItemEstruturaWms) {
    const qtd = no.qtdApartamentos ?? 0
    const nivel = rotuloNivelEstruturaWms(no.nivel).toLowerCase()
    setConfirmacao({
      titulo: `Excluir ${nivel} ${no.codigo}?`,
      mensagem: `Vai apagar ${nivel} ${no.codigo}${qtd ? ` e ${qtd} ${qtd === 1 ? 'posição' : 'posições'} abaixo` : ' e tudo o que fica abaixo'}, se não houver produto. Não dá para desfazer.`,
      rotulo: 'Excluir',
      acao: () => mudar(() => clienteHttp.delete(`/estrutura-wms/${no.id}`), 'Excluído.', 'Não foi possível excluir.'),
    })
  }
  function aoExcluirAp(ap: ApartamentoWms) {
    setConfirmacao({
      titulo: `Excluir a posição ${ap.codigoCompleto}?`,
      mensagem: 'Se houver produto neste endereço, a exclusão é recusada: mova a mercadoria antes. Não dá para desfazer.',
      rotulo: 'Excluir',
      acao: () =>
        mudar(async () => {
          await clienteHttp.delete(`/enderecos-wms/${ap.id}`)
          if (ap.codigoCompleto === selecionada?.codigoCompleto) escolherEndereco(null)
        }, `Posição ${ap.codigoCompleto} excluída.`, 'Não foi possível excluir.'),
    })
  }
  function aoExcluirVaga(area: AreaWms) {
    setConfirmacao({
      titulo: `Excluir a vaga ${area.codigoCompleto}?`,
      mensagem: `Remove a vaga da ${ROTULO_AREA[area.area].toLowerCase()}. Se houver mercadoria nela, a exclusão é recusada.`,
      rotulo: 'Excluir',
      acao: () => mudar(() => clienteHttp.delete(`/enderecos-wms/${area.id}`), 'Vaga excluída.', 'Não foi possível excluir.'),
    })
  }
  async function confirmar() {
    if (!confirmacao || confirmando) return
    setConfirmando(true)
    await confirmacao.acao()
    setConfirmando(false)
    setConfirmacao(null)
  }

  /** Bipou ou digitou um código inteiro: abre o endereço. */
  function buscar(e: FormEvent) {
    e.preventDefault()
    if (achadas.length === 1) escolherEndereco(achadas[0].codigoCompleto)
  }

  if (cadastro) {
    return <CadastroEnderecos inicial={cadastro} locais={locais} existentes={existentes} aoCancelar={() => setCadastro(null)} aoCadastrar={(r, imprimir) => void aoCadastrar(r, imprimir)} />
  }

  const numeros = [
    [uso.total, uso.total === 1 ? 'posição' : 'posições'],
    [uso.ocupadas, uso.ocupadas === 1 ? 'ocupada' : 'ocupadas'],
    [uso.livres, uso.livres === 1 ? 'livre' : 'livres'],
    [uso.bloqueadas, uso.bloqueadas === 1 ? 'bloqueada' : 'bloqueadas'],
  ] as const

  return (
    <div className="min-w-0 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TituloPagina>Endereços do depósito</TituloPagina>
        <div className="flex flex-wrap gap-2">
          <Button type="button" name="abrir-etiquetas" variant="outline" className="h-11" onClick={() => setEtiquetasDe('')}>
            Imprimir etiquetas
          </Button>
          {podeCriar ? (
            <>
              <Button type="button" name="novo-local" variant="outline" className="h-11" onClick={abrirNovoLocal}>
                Novo local
              </Button>
              <Button type="button" name="abrir-cadastro" className="h-11" onClick={() => abrirCadastro()}>
                Cadastrar endereços
              </Button>
            </>
          ) : null}
        </div>
      </div>
      <AvisoDaTela aviso={aviso} />

      {carregando ? <p className="text-sm text-muted-foreground">Carregando os endereços…</p> : null}
      {!carregando && local && escolhido && !selecionada ? <p role="status" className="rounded-lg border border-border bg-card px-4 py-3 text-sm">O endereço {escolhido} não existe mais ou mudou de código. Busque pelo código novo.</p> : null}
      {!carregando && !local ? (
        <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">Nenhum endereço ainda. Comece por “Cadastrar endereços”: o local já nasce com recebimento, expedição e avaria.</p>
      ) : null}
      {local ? (
        <div className={cn('grid items-start gap-6', selecionada && 'lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]')}>
          <div className={cn('min-w-0 space-y-5', selecionada && 'max-lg:hidden')}>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              <EscolhaEmBotoes
                nome="local"
                rotulo="Local"
                opcoes={locais.map((l) => ({ valor: l.id, rotulo: l.nome && l.nome !== l.codigo ? `Local ${l.codigo} (${l.nome})` : `Local ${l.codigo}` }))}
                valor={local.id}
                aoMudar={(id) => {
                  setLocalId(id)
                  setRuaId('')
                }}
              />
              <p className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
                {numeros.map(([n, rotulo]) => (
                  <span key={rotulo}>
                    <strong>{n}</strong> {rotulo}
                  </span>
                ))}
              </p>
            </div>

            <form role="search" className="flex flex-wrap gap-3" onSubmit={buscar}>
              <div className="min-w-0 flex-1 basis-64 space-y-1.5 sm:max-w-md">
                <label htmlFor="busca-enderecos" className="text-sm font-medium">
                  Buscar endereço ou produto
                </label>
                <input id="busca-enderecos" name="busca-enderecos" type="search" data-leitura-principal autoComplete="off" className={cn(classesCampo, 'h-11')} placeholder="Ex.: A-01-02 ou disjuntor" value={busca} onChange={(e) => setBusca(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="filtro-situacao" className="text-sm font-medium">
                  Situação
                </label>
                <select id="filtro-situacao" name="filtro-situacao" className={cn(classesCampo, 'h-11')} value={situacao} onChange={(e) => setSituacao(e.target.value as SituacaoFiltro)}>
                  {SITUACOES.map((x) => (
                    <option key={x.valor} value={x.valor}>
                      {x.rotulo}
                    </option>
                  ))}
                </select>
              </div>
              <LegendaEndereco misto texto={busca} aoTrocar={setBusca} />
            </form>

            {procurando ? (
              <EnderecosAchados
                key={`${busca}|${situacao}`}
                posicoes={achadas}
                escolhida={selecionada?.id ?? null}
                aoEscolher={(p) => escolherEndereco(p.codigoCompleto)}
                aoLimpar={() => {
                  setBusca('')
                  setSituacao('todas')
                }}
              />
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  {modo === 'mapa' ? (
                    <EscolhaEmBotoes
                      nome="rua"
                      rotulo="Rua"
                      opcoes={ruas.map((x) => {
                        const conta = contarUso(posicoesAbaixo(x, porNivel))
                        return { valor: x.id, rotulo: `Rua ${x.codigo}${x.nome && x.nome !== x.codigo ? ` (${x.nome})` : ''} · ${conta.ocupadas} de ${conta.total} ocupadas` }
                      })}
                      valor={rua?.id ?? ''}
                      aoMudar={setRuaId}
                    />
                  ) : (
                    <p className="max-w-prose text-sm text-muted-foreground">
                      Abra cada item para ver o que há dentro. {podeEditar ? 'Arraste as ruas e os prédios para a ordem em que a separação anda.' : ''}
                    </p>
                  )}
                  <EscolhaEmBotoes
                    nome="modo"
                    rotulo="Ver como"
                    opcoes={[
                      { valor: 'mapa', rotulo: 'Mapa' },
                      { valor: 'lista', rotulo: 'Lista' },
                    ]}
                    valor={modo}
                    aoMudar={setModo}
                  />
                </div>
                {modo === 'lista' ? (
                  <ArvoreEnderecosWms
                    arvore={arvore}
                    apartamentosPorNivel={porNivel}
                    podeEditar={podeEditar}
                    podeCriar={podeCriar}
                    expandidos={expandidos}
                    aoAlternarExpansao={aoAlternarExpansao}
                    aoEditarNo={aoEditarNo}
                    aoEditarAp={aoEditarAp}
                    aoAbrirAp={(ap) => escolherEndereco(ap.codigoCompleto)}
                    aoNovoFilho={aoNovoFilho}
                    aoStatusNo={aoStatusNo}
                    aoStatusAp={aoStatusAp}
                    aoExcluirNo={podeEditar ? aoExcluirNo : undefined}
                    aoExcluirAp={podeEditar ? aoExcluirAp : undefined}
                    aoEditarArea={aoEditarArea}
                    aoStatusArea={aoStatusArea}
                    aoNovaVaga={aoNovaVaga}
                    aoExcluirVaga={podeEditar ? aoExcluirVaga : undefined}
                    aoGerarEmMassa={podeCriar ? abrirCadastro : undefined}
                    aoMoverNo={aoMoverNo}
                    aoMoverAp={aoMoverAp}
                  />
                ) : rua ? (
                  <>
                    <MapaDaRua rua={rua} porNivel={porNivel} escolhida={selecionada?.id ?? null} aoEscolher={(p: PosicaoDoMapa) => escolherEndereco(p.codigoCompleto)} />
                    <div className="flex flex-wrap gap-2">
                      {podeCriar ? (
                        <Button type="button" variant="outline" className="h-11" onClick={() => abrirCadastro(rua)}>
                          Cadastrar mais na rua {rua.codigo}
                        </Button>
                      ) : null}
                      <Button type="button" variant="outline" className="h-11" onClick={() => setEtiquetasDe(`${local.codigo}-${rua.codigo}-`)}>
                        Imprimir etiquetas da rua {rua.codigo}
                      </Button>
                      {podeEditar ? (
                        <Button type="button" variant="outline" className="h-11" onClick={() => aoStatusNo(rua, rua.status === 'bloqueado' ? 'ativo' : 'bloqueado')}>
                          {rua.status === 'bloqueado' ? 'Desbloquear' : 'Bloquear'} a rua {rua.codigo}
                        </Button>
                      ) : null}
                    </div>
                  </>
                ) : (
                  <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">O local {local.codigo} ainda não tem ruas. Use “Cadastrar endereços”.</p>
                )}
                {modo === 'mapa' ? (
                  <AreasDoLocal
                    local={local}
                    dono={local.usaAreasDe ? locais.find((l) => l.id === local.usaAreasDe) : undefined}
                    produtosPorArea={produtosPorArea}
                    veSaldos={veSaldos}
                    podeCriar={podeCriar}
                    aoNovaVaga={aoNovaVaga}
                    aoVerNaLista={() => {
                      setExpandidos(new Set([local.id]))
                      setModo('lista')
                    }}
                  />
                ) : null}
              </>
            )}
            {/* Quem abre Configurações ajusta o caminho lá. */}
            {veSaldos && !abreParametrosDaLogistica(perfil) ? <PainelOperacoesWms partes={['caminho']} podeGravar /> : null}
          </div>

          {selecionada ? (
            <aside aria-label="Endereço escolhido" className="min-w-0 rounded-lg border border-border bg-card p-4 sm:p-6">
              <PainelEndereco
                key={selecionada.id}
                posicao={selecionada}
                podeEditar={podeEditar}
                aoMudar={() => void carregar()}
                aoVoltar={() => escolherEndereco(null)}
                aoEditar={() => aoEditarAp(selecionada)}
                aoBloquear={(status) => aoStatusAp(selecionada, status)}
                aoExcluir={() => aoExcluirAp(selecionada)}
                aoImprimir={() => setEtiquetasDe(selecionada.codigoCompleto)}
              />
            </aside>
          ) : null}
        </div>
      ) : null}

      {etiquetasDe != null ? (
        <ModalEtiquetas
          pedido={{ tipo: 'endereco', inicio: etiquetasDe }}
          enderecos={[...mapa.posicoes.map((p) => p.codigoCompleto), ...locais.flatMap((l) => (l.areas ?? []).map((a) => a.codigoCompleto))]}
          comProdutos={veSaldos}
          aoFechar={() => setEtiquetasDe(null)}
        />
      ) : null}

      <ModalNivelWms
        aberto={modalNivel}
        titulo={
          editando
            ? 'Editar'
            : nivelForm === 'vaga'
              ? 'Nova vaga da expedição'
              : nivelForm === 'departamento'
                ? 'Novo local'
                : ROTULO_NOVO_FILHO[acharNo(arvore, parentId ?? '')?.nivel ?? 'departamento'] ?? 'Novo'
        }
        nivel={nivelForm}
        editando={editando}
        hierarquia={hierarquia}
        codigo={codigo}
        nome={nome}
        status={status}
        salvando={salvando}
        erro={erroModal}
        aoMudarCodigo={setCodigo}
        aoMudarNome={setNome}
        aoMudarStatus={setStatus}
        extras={extras}
        aoMudarExtras={setExtras}
        locaisComAreas={locais
          .filter((l) => !l.usaAreasDe && l.id !== idEdicao)
          .map((l) => ({ id: l.id, rotulo: l.nome && l.nome !== l.codigo ? `${l.codigo} (${l.nome})` : l.codigo }))}
        aoFechar={() => setModalNivel(false)}
        aoSalvar={aoSalvarNivel}
      />

      <ModalConfirmacao
        aberto={Boolean(confirmacao)}
        titulo={confirmacao?.titulo}
        mensagem={confirmacao?.mensagem}
        textoConfirmar={confirmando ? 'Aguarde…' : confirmacao?.rotulo}
        textoCancelar="Cancelar"
        aoConfirmar={() => void confirmar()}
        aoCancelar={() => {
          if (!confirmando) setConfirmacao(null)
        }}
      />
    </div>
  )
}
