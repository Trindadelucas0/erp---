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
  type FormGerarWms,
  type ItemEstruturaWms,
  type NivelEstruturaWms,
} from '@/lib/estrutura-wms'
import { EXEMPLO_ENDERECO_WMS, FORMATO_ENDERECO_WMS } from '@/lib/endereco-wms'
import { ArvoreEnderecosWms, type ApartamentoWms } from '@/components/enderecos-wms/arvore-enderecos-wms'
import { ModalNivelWms, type AtributosEnderecoWms } from '@/components/enderecos-wms/modal-nivel-wms'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'

const ATRIBUTOS_VAZIOS: AtributosEnderecoWms = { tipoEndereco: 'armazenagem', zona: '', capacidadePesoKg: '' }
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
  const [filtroStatus, setFiltroStatus] = useState<'todos' | 'ativo' | 'bloqueado' | 'inativo'>('todos')
  const [expandidos, setExpandidos] = useState<Set<string>>(new Set())
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')

  const [modalNivel, setModalNivel] = useState(false)
  const [editando, setEditando] = useState(false)
  const [nivelForm, setNivelForm] = useState<NivelEstruturaWms | 'apartamento'>('departamento')
  const [parentId, setParentId] = useState<string | null>(null)
  const [idEdicao, setIdEdicao] = useState('')
  const [codigo, setCodigo] = useState('')
  const [nome, setNome] = useState('')
  const [status, setStatus] = useState('ativo')
  const [atributos, setAtributos] = useState<AtributosEnderecoWms>(ATRIBUTOS_VAZIOS)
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
    tipo: 'no' | 'ap'
    id: string
    titulo: string
    mensagem: string
    nivelId?: string
  } | null>(null)
  const [excluindo, setExcluindo] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get('/estrutura-wms?incluirInativos=true')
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
      const { data } = await clienteHttp.get(
        `/enderecos-wms?nivelId=${encodeURIComponent(nivelId)}&incluirInativos=true`
      )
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

  function abrirNovoDepartamento() {
    setEditando(false)
    setNivelForm('departamento')
    setParentId(null)
    setIdEdicao('')
    setCodigo('')
    setNome('')
    setStatus('ativo')
    setHierarquia('')
    setErroModal('')
    setModalNivel(true)
  }

  function aoNovoFilho(no: ItemEstruturaWms) {
    const filho = FILHO_NIVEL[no.nivel as NivelEstruturaWms]
    if (!filho) return
    setEditando(false)
    setNivelForm(filho)
    setAtributos(ATRIBUTOS_VAZIOS)
    setParentId(no.id)
    setIdEdicao('')
    setCodigo('')
    setNome('')
    setStatus('ativo')
    setHierarquia(breadcrumb(arvore, no.id))
    setErroModal('')
    setModalNivel(true)
  }

  function aoEditarNo(no: ItemEstruturaWms) {
    setEditando(true)
    setNivelForm(no.nivel as NivelEstruturaWms)
    setParentId(no.parentId ?? null)
    setIdEdicao(no.id)
    setCodigo(no.codigo)
    setNome(no.nome)
    setStatus(no.status ?? (no.ativo ? 'ativo' : 'inativo'))
    setHierarquia(breadcrumb(arvore, no.id))
    setErroModal('')
    setModalNivel(true)
  }

  function aoEditarAp(ap: ApartamentoWms) {
    setEditando(true)
    setNivelForm('apartamento')
    setParentId(ap.nivelId)
    setIdEdicao(ap.id)
    setCodigo(ap.codigo)
    setNome('')
    setStatus(ap.status)
    setAtributos({
      tipoEndereco: ap.tipoEndereco ?? 'armazenagem',
      zona: ap.zona ?? '',
      capacidadePesoKg: ap.capacidadePesoKg ? String(ap.capacidadePesoKg).replace('.', ',') : '',
    })
    setHierarquia(ap.codigoCompleto)
    setErroModal('')
    setModalNivel(true)
  }

  async function aoSalvarNivel(evento: FormEvent) {
    evento.preventDefault()
    const codigoOk = completarCodigoNivelWms(nivelForm, codigo)
    if (!codigoOk) {
      setErroModal('Preencha o código.')
      return
    }
    setSalvando(true)
    setErroModal('')
    try {
      if (nivelForm === 'apartamento') {
        if (editando) {
          await clienteHttp.put(`/enderecos-wms/${idEdicao}`, {
            codigo: codigoOk,
            status,
            ...atributos,
          })
        } else {
          await clienteHttp.post('/enderecos-wms', {
            nivelId: parentId,
            codigo: codigoOk,
            status,
            ...atributos,
          })
        }
        if (parentId) await carregarAps(parentId)
      } else if (editando) {
        await clienteHttp.put(`/estrutura-wms/${idEdicao}`, {
          codigo: codigoOk,
          nome: nome.trim() || codigoOk,
          status,
        })
        await carregar()
      } else {
        await clienteHttp.post('/estrutura-wms', {
          parentId: parentId || undefined,
          nivel: parentId ? undefined : 'departamento',
          codigo: codigoOk,
          nome: nome.trim() || codigoOk,
          status,
        })
        await carregar()
      }
      setModalNivel(false)
      setMensagem('Registro salvo.')
    } catch (err: unknown) {
      setErroModal(extrairMensagemApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  async function aoStatusNo(no: ItemEstruturaWms, novo: string) {
    try {
      await clienteHttp.put(`/estrutura-wms/${no.id}`, {
        codigo: no.codigo,
        nome: no.nome,
        status: novo,
      })
      await carregar()
    } catch (err: unknown) {
      setErro(extrairMensagemApi(err, 'Não foi possível alterar a situação.'))
    }
  }

  async function aoStatusAp(ap: ApartamentoWms, novo: string) {
    try {
      await clienteHttp.put(`/enderecos-wms/${ap.id}`, {
        codigo: ap.codigo,
        status: novo,
      })
      await carregarAps(ap.nivelId)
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
          ? `Vai apagar este ${nivel.toLowerCase()} e ${qtd} apartamento${qtd === 1 ? '' : 's'} abaixo, se nenhum produto estiver vinculado. Não dá para desfazer.`
          : `Vai apagar este ${nivel.toLowerCase()} e tudo abaixo sem produto. Não dá para desfazer.`,
    })
  }

  function aoExcluirAp(ap: ApartamentoWms) {
    setExclusao({
      tipo: 'ap',
      id: ap.id,
      nivelId: ap.nivelId,
      titulo: `Excluir apartamento ${ap.codigo}?`,
      mensagem: `Remove ${ap.codigoCompleto}. Se houver produto neste endereço, a exclusão será recusada para você realocar antes.`,
    })
  }

  async function confirmarExclusao() {
    if (!exclusao) return
    setExcluindo(true)
    setErro('')
    try {
      if (exclusao.tipo === 'ap') {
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
        <span className="font-mono">{EXEMPLO_ENDERECO_WMS}</span>) — departamento com 2 dígitos, rua e
        prédio com até 2, nível com 1 e apartamento com 3. Use <strong>Cadastrar endereços</strong>{' '}
        (vários de uma vez, por faixa ou colando códigos) ou <strong>Cadastrar vários aqui</strong> no menu da linha. Excluir
        pede realocação se houver produto no endereço.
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
                <Button type="button" variant="outline" onClick={abrirNovoDepartamento}>
                  Novo departamento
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
            placeholder="Código ou trecho (ex.: 14-7-41)"
          />
          <SelectPadrao
            rotulo="Situação"
            valor={filtroStatus}
            aoMudar={(v) => setFiltroStatus(v as typeof filtroStatus)}
            opcoes={[
              { value: 'todos', label: 'Todos' },
              { value: 'ativo', label: 'Ativo' },
              { value: 'bloqueado', label: 'Bloqueado' },
              { value: 'inativo', label: 'Inativo' },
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
            : nivelForm === 'apartamento'
              ? 'Novo apartamento'
              : nivelForm === 'departamento'
                ? 'Novo departamento'
                : ROTULO_NOVO_FILHO[acharNo(arvore, parentId ?? '')?.nivel ?? 'departamento'] ?? 'Novo'
        }
        nivel={nivelForm}
        hierarquia={hierarquia}
        codigo={codigo}
        nome={nome}
        status={status}
        salvando={salvando}
        erro={erroModal}
        aoMudarCodigo={setCodigo}
        aoMudarNome={setNome}
        aoMudarStatus={setStatus}
        atributos={atributos}
        aoMudarAtributos={setAtributos}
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
