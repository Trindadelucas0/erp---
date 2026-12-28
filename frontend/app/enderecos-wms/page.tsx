'use client'

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { usePermissao } from '@/hooks/use-permissao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { ModalConfirmacao } from '@/components/compartilhado/modal-confirmacao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { abreParametrosDaLogistica } from '@/lib/filtrar-abas-pagina'
import { textosContemTodosTermos } from '@/lib/normalizar-busca'
import {
  completarCodigoNivelWms,
  coletarIdsCaminho,
  corpoGerarEstruturaWms,
  cadastroWmsProntoParaPreview,
  formGerarAPartirDoNo,
  FILHO_NIVEL,
  FORM_GERAR_WMS_VAZIO,
  ROTULO_NOVO_FILHO,
  rotuloNivelEstruturaWms,
  type AreaWms,
  type FormGerarWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { EXEMPLO_ENDERECO_WMS, FORMATO_ENDERECO_WMS } from '@/lib/endereco-wms'
import { ArvoreEnderecosWms, type ApartamentoWms } from '@/components/enderecos-wms/arvore-enderecos-wms'
import { EXTRAS_NIVEL_WMS_VAZIOS, ModalNivelWms, type AlvoModalWms, type ExtrasNivelWms } from '@/components/enderecos-wms/modal-nivel-wms'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { ROTULO_AREA } from '@/lib/endereco-wms'
import {
  ModalGerarEstruturaWms,
  type PreviaCadastroWms,
} from '@/components/enderecos-wms/modal-gerar-estrutura-wms'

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

function idsQueCasam(nos: ItemEstruturaWms[], termo: string, prefixo: string[] = []): string[] {
  const ids: string[] = []
  for (const no of nos) {
    const caminho = [...prefixo, no.id]
    const filhos = no.filhos ?? []
    const bate = textosContemTodosTermos([no.codigo, no.nome], termo)
    const abaixo = idsQueCasam(filhos, termo, caminho)
    if (bate || abaixo.length) ids.push(...caminho, ...abaixo)
  }
  return [...new Set(ids)]
}

export default function PaginaEnderecosWms() {
  return (
    <ProtegerRota chaveDaPagina="enderecos-wms">
      <ConteudoEnderecosWms />
    </ProtegerRota>
  )
}

function ConteudoEnderecosWms() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('estoque:create')
  const podeEditar = usePermissao('estoque:edit')

  const [arvore, setArvore] = useState<ItemEstruturaWms[]>([])
  const [aps, setAps] = useState<Record<string, ApartamentoWms[]>>({})
  const [carregando, setCarregando] = useState(true)
  const [busca, setBusca] = useState('')
  const [filtroStatus, setFiltroStatus] = useState<'todos' | 'ativo' | 'bloqueado'>('todos')
  const [expandidos, setExpandidos] = useState<Set<string>>(new Set())
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')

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

  const [modalGerar, setModalGerar] = useState(false)
  const [origemGerar, setOrigemGerar] = useState<NivelEstruturaWms | null>(null)
  const [caminhoGerar, setCaminhoGerar] = useState('')
  const [formGerar, setFormGerar] = useState<FormGerarWms>(FORM_GERAR_WMS_VAZIO)
  const [preview, setPreview] = useState<PreviaCadastroWms | null>(null)
  const [calculandoPreview, setCalculandoPreview] = useState(false)
  const [exclusao, setExclusao] = useState<{
    tipo: 'no' | 'ap' | 'vaga'
    id: string
    titulo: string
    mensagem: string
    nivelId?: string
  } | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get('/estrutura-wms')
      setArvore(data.arvore ?? [])
      setErro('')
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Erro ao carregar a estrutura WMS.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    if (!estaAutenticado || carregandoSessao) return
    void carregar()
  }, [estaAutenticado, carregandoSessao, carregar])

  useEffect(() => {
    if (!busca.trim()) return
    setExpandidos((prev) => {
      const prox = new Set(prev)
      for (const id of idsQueCasam(arvore, busca)) prox.add(id)
      return prox
    })
  }, [busca, arvore])

  async function carregarAps(nivelId: string) {
    try {
      const { data } = await clienteHttp.get(`/enderecos-wms?nivelId=${encodeURIComponent(nivelId)}`)
      setAps((prev) => ({ ...prev, [nivelId]: data.enderecos ?? [] }))
    } catch {
      setAps((prev) => ({ ...prev, [nivelId]: [] }))
    }
  }

  function aoAlternarExpansao(id: string) {
    setExpandidos((prev) => {
      const prox = new Set(prev)
      if (prox.has(id)) prox.delete(id)
      else {
        prox.add(id)
        const no = acharNo(arvore, id)
        if (no?.nivel === 'nivel') void carregarAps(id)
      }
      return prox
    })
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
        await carregar()
      } else if (nivelForm === 'apartamento') {
        if (editando) await clienteHttp.put(`/enderecos-wms/${idEdicao}`, { codigo: codigoOk, status })
        else await clienteHttp.post('/enderecos-wms', { nivelId: parentId, codigo: codigoOk, status })
        if (parentId) await carregarAps(parentId)
        await carregar()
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
        await recarregarTudo()
      }
      setModalNivel(false)
      setMensagem('Registro salvo.')
    } catch (err: unknown) {
      setErroModal(extrairMensagemApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  /** A árvore e as posições já abertas: bloquear algo acima muda a situação das posições abaixo. */
  async function recarregarTudo() {
    await carregar()
    await Promise.all(Object.keys(aps).map((nivelId) => carregarAps(nivelId)))
  }

  async function aoStatusNo(no: ItemEstruturaWms, novo: string) {
    try {
      await clienteHttp.put(`/estrutura-wms/${no.id}`, { status: novo })
      await recarregarTudo()
      setMensagem(novo === 'bloqueado' ? `${rotuloNivelEstruturaWms(no.nivel)} ${no.codigo}: bloqueio feito, com tudo o que fica abaixo.` : `${rotuloNivelEstruturaWms(no.nivel)} ${no.codigo}: bloqueio retirado.`)
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação.'))
    }
  }

  async function aoStatusAp(ap: ApartamentoWms, novo: string) {
    try {
      await clienteHttp.put(`/enderecos-wms/${ap.id}`, { status: novo })
      await carregarAps(ap.nivelId)
      setMensagem(novo === 'bloqueado' ? `Posição ${ap.codigoCompleto} bloqueada.` : `Posição ${ap.codigoCompleto} desbloqueada.`)
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação.'))
    }
  }

  async function aoStatusArea(area: AreaWms, novo: string) {
    try {
      await clienteHttp.put(`/enderecos-wms/${area.id}`, { status: novo })
      await carregar()
      setMensagem(novo === 'bloqueado' ? `${area.codigoCompleto} bloqueado.` : `${area.codigoCompleto} desbloqueado.`)
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação.'))
    }
  }

  async function aoMoverNo(id: string, alvoId: string, posicao: 'antes' | 'depois' | 'dentro') {
    try {
      await clienteHttp.patch(`/estrutura-wms/${id}/mover`, { alvoId, posicao })
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível mover.'))
    }
  }

  async function aoMoverAp(id: string, alvoId: string, posicao: 'antes' | 'depois') {
    try {
      await clienteHttp.patch(`/enderecos-wms/${id}/mover`, { alvoId, posicao })
      const ap = Object.values(aps).flat().find((a) => a.id === id)
      if (ap) await carregarAps(ap.nivelId)
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível mover.'))
    }
  }

  const departamentos = useMemo(() => arvore.filter((n) => n.nivel === 'departamento'), [arvore])

  useEffect(() => {
    if (!modalGerar) return
    if (!cadastroWmsProntoParaPreview(formGerar)) {
      setPreview(null)
      setCalculandoPreview(false)
      return
    }
    const corpo = corpoGerarEstruturaWms(formGerar)
    setCalculandoPreview(true)
    let cancelado = false
    const timer = window.setTimeout(async () => {
      try {
        const { data } = await clienteHttp.post('/estrutura-wms/gerar-preview', corpo)
        if (cancelado) return
        setPreview({
          total: data.total,
          novos: data.novos ?? data.total,
          existentes: data.existentes ?? 0,
          exemplos: data.exemplos ?? [],
        })
        setErroModal('')
      } catch (err: unknown) {
        if (cancelado) return
        setErroModal(extrairMensagemApi(err, 'Não foi possível calcular a prévia.'))
        setPreview(null)
      } finally {
        if (!cancelado) setCalculandoPreview(false)
      }
    }, 350)
    return () => {
      cancelado = true
      window.clearTimeout(timer)
    }
  }, [modalGerar, formGerar])

  async function aoConfirmarGerar() {
    setSalvando(true)
    setErroModal('')
    try {
      const { data } = await clienteHttp.post('/estrutura-wms/gerar', corpoGerarEstruturaWms(formGerar))
      const ids: string[] = data.idsParaExpandir ?? []
      const niveis: string[] = data.nivelIds ?? []
      setModalGerar(false)
      setPreview(null)
      setMensagem(
        `${data.criados} endereço${data.criados === 1 ? '' : 's'} cadastrado${data.criados === 1 ? '' : 's'}` +
          (data.pulados ? `, ${data.pulados} já existia${data.pulados === 1 ? '' : 'm'}.` : '.')
      )
      setExpandidos(new Set(ids))
      await carregar()
      await Promise.all(niveis.map((id) => carregarAps(id)))
    } catch (err: unknown) {
      setErroModal(extrairMensagemApi(err, 'Não foi possível gerar.'))
    } finally {
      setSalvando(false)
    }
  }

  function abrirCadastrarEnderecos() {
    const primeiro = arvore.find((n) => n.nivel === 'departamento')
    const inicial: FormGerarWms = {
      ...FORM_GERAR_WMS_VAZIO,
      departamentoId: primeiro?.id ?? '',
      novoDepartamento: !primeiro,
    }
    setOrigemGerar(null)
    setCaminhoGerar('')
    setFormGerar(inicial)
    setPreview(null)
    setErroModal('')
    setModalGerar(true)
  }

  function aoGerarEmMassa(no: ItemEstruturaWms) {
    setOrigemGerar(no.nivel as NivelEstruturaWms)
    setCaminhoGerar(breadcrumb(arvore, no.id))
    setFormGerar(formGerarAPartirDoNo(arvore, no))
    setPreview(null)
    setErroModal('')
    setModalGerar(true)
  }

  function aoExcluirNo(no: ItemEstruturaWms) {
    const qtd = no.qtdApartamentos ?? 0
    const nivel = rotuloNivelEstruturaWms(no.nivel)
    setExclusao({
      tipo: 'no',
      id: no.id,
      titulo: `Excluir ${nivel} ${no.codigo}?`,
      mensagem:
        qtd > 0
          ? `Vai apagar este ${nivel.toLowerCase()} e ${qtd} ${qtd === 1 ? 'posição' : 'posições'} abaixo, se nenhum produto estiver vinculado. Não dá para desfazer.`
          : `Vai apagar este ${nivel.toLowerCase()} e tudo abaixo sem produto. Não dá para desfazer.`,
    })
  }

  function aoExcluirAp(ap: ApartamentoWms) {
    setExclusao({
      tipo: 'ap',
      id: ap.id,
      nivelId: ap.nivelId,
      titulo: `Excluir a posição ${ap.codigo}?`,
      mensagem: `Remove ${ap.codigoCompleto}. Se houver produto neste endereço, a exclusão será recusada para você realocar antes.`,
    })
  }

  function aoExcluirVaga(area: AreaWms) {
    setExclusao({
      tipo: 'vaga',
      id: area.id,
      titulo: `Excluir a vaga ${area.codigoCompleto}?`,
      mensagem: `Remove a vaga da ${ROTULO_AREA[area.area].toLowerCase()}. Se houver mercadoria nela, a exclusão será recusada.`,
    })
  }

  async function confirmarExclusao() {
    if (!exclusao) return
    setExcluindo(true)
    setErro('')
    try {
      if (exclusao.tipo === 'ap' || exclusao.tipo === 'vaga') {
        await clienteHttp.delete(`/enderecos-wms/${exclusao.id}`)
        if (exclusao.nivelId) await carregarAps(exclusao.nivelId)
        await carregar()
      } else {
        await clienteHttp.delete(`/estrutura-wms/${exclusao.id}`)
        await carregar()
        setAps({})
      }
      setMensagem('Registro excluído.')
      setExclusao(null)
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível excluir.'))
      setExclusao(null)
    } finally {
      setExcluindo(false)
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina>Endereços</TituloPagina>
      <p className="text-sm text-muted-foreground">
        Formato: <span className="font-mono">{FORMATO_ENDERECO_WMS}</span> (ex.:{' '}
        <span className="font-mono">{EXEMPLO_ENDERECO_WMS}</span>). O local é o galpão (1 ou 2 letras ou números), rua e
        prédio têm 2 dígitos, o nível tem 1 (1 = chão) e a posição tem 2. Use <strong>Cadastrar endereços</strong>{' '}
        (vários de uma vez, por faixa ou colando códigos) ou <strong>Cadastrar vários aqui</strong> no menu da linha. Excluir
        pede realocação se houver produto no endereço.
      </p>
      <p className="text-sm text-muted-foreground">
        Cada local já vem com três áreas prontas: recebimento, expedição e avaria. Bloquear um local, rua, prédio ou nível
        bloqueia tudo o que fica abaixo, e o que está guardado ali sai do disponível para venda.
      </p>
      {mensagem && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{mensagem}</p>
      )}
      {erro && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erro}</p>
      )}

      <CardPadrao
        titulo="Estrutura do depósito"
        acoes={
          <div className="flex flex-wrap gap-2">
            {podeCriar && (
              <>
                <BotaoPrimario type="button" onClick={abrirCadastrarEnderecos}>
                  <Plus className="mr-1 inline size-4" />
                  Cadastrar endereços
                </BotaoPrimario>
                <Button type="button" variant="outline" onClick={abrirNovoLocal}>
                  Novo local
                </Button>
              </>
            )}
          </div>
        }
      >
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <CampoBuscaLista
            rotulo="Buscar"
            nomeCampo="busca-lista-enderecos-wms"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Código ou trecho (ex.: A-07-12)"
          />
          <SelectPadrao
            rotulo="Situação"
            valor={filtroStatus}
            aoMudar={(v) => setFiltroStatus(v as typeof filtroStatus)}
            opcoes={[
              { value: 'todos', label: 'Todos' },
              { value: 'ativo', label: 'Em uso' },
              { value: 'bloqueado', label: 'Bloqueado' },
            ]}
          />
        </div>
        {carregando ? (
          <table className="w-full text-sm">
            <tbody>
              <LinhasSkeletonTabela colunas={5} linhas={6} />
            </tbody>
          </table>
        ) : (
          <ArvoreEnderecosWms
            arvore={arvore}
            apartamentosPorNivel={aps}
            busca={busca}
            filtroStatus={filtroStatus}
            podeEditar={podeEditar}
            podeCriar={podeCriar}
            expandidos={expandidos}
            aoAlternarExpansao={aoAlternarExpansao}
            aoEditarNo={aoEditarNo}
            aoEditarAp={aoEditarAp}
            aoNovoFilho={aoNovoFilho}
            aoStatusNo={aoStatusNo}
            aoStatusAp={aoStatusAp}
            aoExcluirNo={podeEditar ? aoExcluirNo : undefined}
            aoExcluirAp={podeEditar ? aoExcluirAp : undefined}
            aoEditarArea={aoEditarArea}
            aoStatusArea={aoStatusArea}
            aoNovaVaga={aoNovaVaga}
            aoExcluirVaga={podeEditar ? aoExcluirVaga : undefined}
            aoGerarEmMassa={podeCriar ? aoGerarEmMassa : undefined}
            aoMoverNo={aoMoverNo}
            aoMoverAp={aoMoverAp}
          />
        )}
      </CardPadrao>

      <EtiquetasDeEndereco />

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
        locaisComAreas={departamentos
          .filter((l) => !l.usaAreasDe && l.id !== idEdicao)
          .map((l) => ({ id: l.id, rotulo: l.nome && l.nome !== l.codigo ? `${l.codigo} (${l.nome})` : l.codigo }))}
        aoFechar={() => setModalNivel(false)}
        aoSalvar={aoSalvarNivel}
      />

      <ModalGerarEstruturaWms
        aberto={modalGerar}
        form={formGerar}
        departamentos={departamentos}
        previa={preview}
        calculando={calculandoPreview}
        salvando={salvando}
        erro={erroModal}
        origemNivel={origemGerar}
        caminho={caminhoGerar}
        aoMudar={(f) => {
          setFormGerar(f)
          setErroModal('')
        }}
        aoFechar={() => {
          setModalGerar(false)
          setOrigemGerar(null)
        }}
        aoConfirmar={aoConfirmarGerar}
      />

      <ModalConfirmacao
        aberto={Boolean(exclusao)}
        titulo={exclusao?.titulo}
        mensagem={exclusao?.mensagem}
        textoConfirmar={excluindo ? 'Excluindo...' : 'Excluir'}
        textoCancelar="Cancelar"
        aoConfirmar={() => {
          if (!excluindo) void confirmarExclusao()
        }}
        aoCancelar={() => {
          if (!excluindo) setExclusao(null)
        }}
      />
    </div>
  )
}

/** As etiquetas pedem a tela Onde está no cargo (é de lá que vêm os códigos e os produtos). */
function EtiquetasDeEndereco() {
  const { perfil } = useSessaoDoUsuario()
  if (!perfil?.ehAdmin && !perfil?.paginasPermitidas.some((p) => p.chave === 'saldos-endereco')) return null
  return <PainelOperacoesWms partes={abreParametrosDaLogistica(perfil) ? ['etiquetas'] : ['etiquetas', 'caminho']} podeGravar />
}
