'use client'

/**
 * Tela de cadastros — CRUD de empresas com permissões cadastros:*.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { RodapeModalVisualizacao } from '@/components/compartilhado/rodape-modal-visualizacao'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { usePermissao } from '@/hooks/use-permissao'
import { useRegistrarAtalhos } from '@/hooks/use-registrar-atalhos'
import { useConfirmarSaida } from '@/hooks/use-confirmar-saida'
import { clonarFormulario } from '@/lib/formulario-alterado'
import {
  tituloComAtalho,
  useTeclaDaAcao,
} from '@/components/compartilhado/provedor-de-atalhos'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { ordenarLista } from '@/lib/ordenacao-lista'
import { classesCampo } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { campoOpcional } from '@/lib/contato-endereco-cadastro'
import { faltasFiscaisDaEmpresa, resumoDasFaltasFiscais, type FaltasFiscaisDaEmpresa } from '@/lib/empresa-dados-fiscais'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Modal } from '@/components/ui/modal'
import { Separator } from '@/components/ui/separator'
import { submeterFormularioPorId } from '@/lib/atalhos/submeter-formulario'
import { mascaraTelefone, mascaraCep, mascaraCnpj, normalizarCnpj } from '@/lib/documentos'
import { paraCaixaAlta } from '@/lib/texto'

const ESTADOS_BR = [
  'AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA',
  'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN',
  'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO',
]

type RecursosEntradaNotasForm = {
  /** true = sem override (só .env da instalação) */
  usarEnv: boolean
  verNota: boolean
  baixarXml: boolean
  baixarPdfFocus: boolean
  danfeCacheIndisponivelHoras: number
  danfeRateLimitMinutos: number
}

type Empresa = {
  id: string
  name: string
  cnpj: string
  active: boolean
  phone?: string | null
  email?: string | null
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  cidade?: string | null
  estado?: string | null
  inscricaoEstadual?: string | null
  regimeTributario?: string | null
  codigoMunicipio?: string | null
  recursosEntradaNotasJson?: Partial<{
    verNota: boolean | null
    baixarXml: boolean | null
    baixarPdfFocus: boolean | null
    danfeCacheIndisponivelHoras: number | null
    danfeRateLimitMinutos: number | null
  }> | null
}

type FormularioEmpresa = {
  nome: string
  cnpj: string
  phone: string
  email: string
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  estado: string
  inscricaoEstadual: string
  regimeTributario: string
  codigoMunicipio: string
  recursos: RecursosEntradaNotasForm
}

const recursosPadraoForm: RecursosEntradaNotasForm = {
  usarEnv: true,
  verNota: true,
  baixarXml: true,
  baixarPdfFocus: true,
  danfeCacheIndisponivelHoras: 24,
  danfeRateLimitMinutos: 2,
}

const formularioVazio: FormularioEmpresa = {
  nome: '',
  cnpj: '',
  phone: '',
  email: '',
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  estado: '',
  inscricaoEstadual: '',
  regimeTributario: '3',
  codigoMunicipio: '',
  recursos: { ...recursosPadraoForm },
}

function extrairMensagemDeErro(erro: unknown, mensagemPadrao: string): string {
  const respostaAxios = erro as {
    response?: { data?: { mensagem?: string; message?: string } }
    message?: string
    code?: string
  }

  if (!respostaAxios.response) {
    if (respostaAxios.code === 'ERR_NETWORK') {
      return 'Não foi possível conectar à API. Verifique se o servidor está rodando.'
    }
    return respostaAxios.message || mensagemPadrao
  }

  const dados = respostaAxios.response.data
  return dados?.mensagem || dados?.message || mensagemPadrao
}

function recursosDaEmpresa(empresa: Empresa): RecursosEntradaNotasForm {
  const raw = empresa.recursosEntradaNotasJson
  if (!raw || typeof raw !== 'object') {
    return { ...recursosPadraoForm }
  }
  return {
    usarEnv: false,
    verNota: raw.verNota ?? true,
    baixarXml: raw.baixarXml ?? true,
    baixarPdfFocus: raw.baixarPdfFocus ?? true,
    danfeCacheIndisponivelHoras: raw.danfeCacheIndisponivelHoras ?? 24,
    danfeRateLimitMinutos: raw.danfeRateLimitMinutos ?? 2,
  }
}

function empresaParaFormulario(empresa: Empresa): FormularioEmpresa {
  return {
    nome: empresa.name,
    cnpj: mascaraCnpj(empresa.cnpj),
    phone: empresa.phone ? mascaraTelefone(empresa.phone) : '',
    email: empresa.email || '',
    cep: empresa.cep ? mascaraCep(empresa.cep) : '',
    logradouro: empresa.logradouro || '',
    numero: empresa.numero || '',
    complemento: empresa.complemento || '',
    bairro: empresa.bairro || '',
    cidade: empresa.cidade || '',
    estado: empresa.estado || '',
    inscricaoEstadual: empresa.inscricaoEstadual || '',
    regimeTributario: empresa.regimeTributario || '3',
    codigoMunicipio: empresa.codigoMunicipio || '',
    recursos: recursosDaEmpresa(empresa),
  }
}

function ConteudoDaPaginaDeCadastros() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('cadastros:create')
  const podeEditar = usePermissao('cadastros:edit')
  // Ativar e inativar é alteração: a API pede a mesma permissão de Editar.
  const podeDesativar = podeEditar

  const [listaDeEmpresas, setListaDeEmpresas] = useState<Empresa[]>([])
  const [mensagemDeErro, setMensagemDeErro] = useState('')
  const [faltasFiscais, setFaltasFiscais] = useState<FaltasFiscaisDaEmpresa>({})
  const [mensagemDeSucesso, setMensagemDeSucesso] = useState('')

  const [modalAberto, setModalAberto] = useState(false)
  const [modoEdicao, setModoEdicao] = useState(false)
  const [modoVisualizacao, setModoVisualizacao] = useState(false)
  const [idDaEmpresaEmEdicao, setIdDaEmpresaEmEdicao] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [alterandoStatusId, setAlterandoStatusId] = useState('')
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<
    'nome' | 'cnpj' | 'telefone' | 'cidadeUf' | 'status'
  >()

  const [form, setForm] = useState<FormularioEmpresa>(formularioVazio)
  const [formInicial, setFormInicial] = useState<FormularioEmpresa>(() =>
    clonarFormulario(formularioVazio)
  )

  const teclaNovo = useTeclaDaAcao('novo')
  const teclaSalvar = useTeclaDaAcao('salvar')

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    carregarEmpresas()
  }, [carregandoSessao, estaAutenticado])

  async function carregarEmpresas() {
    try {
      const { data } = await clienteHttp.get('/companies')
      setListaDeEmpresas(data.empresas)
    } catch (erro: unknown) {
      setMensagemDeErro(extrairMensagemDeErro(erro, 'Erro ao carregar empresas'))
    }
  }

  function atualizarCampo<K extends keyof FormularioEmpresa>(
    campo: K,
    valor: FormularioEmpresa[K]
  ) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  function atualizarRecurso<K extends keyof RecursosEntradaNotasForm>(
    campo: K,
    valor: RecursosEntradaNotasForm[K]
  ) {
    setForm((f) => ({
      ...f,
      recursos: { ...f.recursos, [campo]: valor },
    }))
  }

  function abrirModalNovo() {
    const vazio = clonarFormulario(formularioVazio)
    setForm(vazio)
    setFormInicial(vazio)
    setModoEdicao(false)
    setModoVisualizacao(false)
    setIdDaEmpresaEmEdicao('')
    setMensagemDeErro('')
    setModalAberto(true)
  }

  function abrirModalEdicao(empresa: Empresa) {
    const f = empresaParaFormulario(empresa)
    setForm(f)
    setFormInicial(clonarFormulario(f))
    setModoEdicao(true)
    setModoVisualizacao(false)
    setIdDaEmpresaEmEdicao(empresa.id)
    setMensagemDeErro('')
    setModalAberto(true)
  }

  function abrirModalVisualizacao(empresa: Empresa) {
    const f = empresaParaFormulario(empresa)
    setForm(f)
    setFormInicial(clonarFormulario(f))
    setModoEdicao(false)
    setModoVisualizacao(true)
    setIdDaEmpresaEmEdicao(empresa.id)
    setMensagemDeErro('')
    setModalAberto(true)
  }

  function alternarParaEdicao() {
    if (!podeEditar) return
    setModoVisualizacao(false)
    setModoEdicao(true)
    setFormInicial(clonarFormulario(form))
  }

  const fecharModal = useCallback(() => {
    setModalAberto(false)
    setModoVisualizacao(false)
    setMensagemDeErro('')
    setFaltasFiscais({})
  }, [])

  const { solicitarFechar, dialogoConfirmacao } = useConfirmarSaida(
    form,
    formInicial,
    fecharModal
  )

  async function buscarEnderecoPorCep(cep: string) {
    const numeros = cep.replace(/\D/g, '')
    if (numeros.length !== 8) return
    try {
      const res = await fetch(`https://viacep.com.br/ws/${numeros}/json/`)
      const dados = await res.json()
      if (!dados.erro) {
        setForm((f) => ({
          ...f,
          logradouro: dados.logradouro ? paraCaixaAlta(dados.logradouro) : f.logradouro,
          bairro: dados.bairro ? paraCaixaAlta(dados.bairro) : f.bairro,
          cidade: dados.localidade ? paraCaixaAlta(dados.localidade) : f.cidade,
          estado: dados.uf || f.estado,
          codigoMunicipio: dados.ibge || f.codigoMunicipio,
        }))
      }
    } catch {
      // silencia erro de CEP
    }
  }

  async function aoSalvarEmpresa(evento: FormEvent) {
    evento.preventDefault()
    setMensagemDeErro('')
    // O que a nota fiscal exige do emitente é obrigatório aqui também (mesma regra da API).
    const faltas = faltasFiscaisDaEmpresa(form)
    setFaltasFiscais(faltas)
    if (Object.keys(faltas).length) {
      setMensagemDeErro(resumoDasFaltasFiscais(faltas))
      return
    }
    setSalvando(true)

    // Campo esvaziado na edição vai como null: chave ausente manteria o valor antigo.
    const opcional = (v: string) => campoOpcional(v, modoEdicao)
    const corpo = {
      // O cadastro guarda o nome em `name` (é o que a lista, as notas e os documentos leem).
      name: form.nome.trim(),
      nome: form.nome.trim(),
      cnpj: normalizarCnpj(form.cnpj),
      phone: opcional(form.phone),
      email: opcional(form.email),
      cep: opcional(form.cep),
      logradouro: opcional(form.logradouro),
      numero: opcional(form.numero),
      complemento: opcional(form.complemento),
      bairro: opcional(form.bairro),
      cidade: opcional(form.cidade),
      estado: opcional(form.estado),
      inscricaoEstadual: form.inscricaoEstadual.trim() || null,
      regimeTributario: form.regimeTributario || '3',
      codigoMunicipio: form.codigoMunicipio.replace(/\D/g, '') || null,
      ...(modoEdicao
        ? {
            recursosEntradaNotasJson: form.recursos.usarEnv
              ? null
              : {
                  verNota: form.recursos.verNota,
                  baixarXml: form.recursos.baixarXml,
                  baixarPdfFocus: form.recursos.baixarPdfFocus,
                  danfeCacheIndisponivelHoras:
                    form.recursos.danfeCacheIndisponivelHoras,
                  danfeRateLimitMinutos: form.recursos.danfeRateLimitMinutos,
                },
          }
        : {}),
    }

    try {
      if (modoEdicao) {
        await clienteHttp.put(`/companies/${idDaEmpresaEmEdicao}`, corpo)
        setMensagemDeSucesso('Empresa atualizada!')
      } else {
        await clienteHttp.post('/companies', corpo)
        setMensagemDeSucesso('Empresa criada!')
      }
      fecharModal()
      await carregarEmpresas()
    } catch (erro: unknown) {
      setMensagemDeErro(extrairMensagemDeErro(erro, 'Erro ao salvar empresa'))
    } finally {
      setSalvando(false)
    }
  }

  async function alternarStatusDaEmpresa(empresa: Empresa, opcoes?: { fecharModalApos?: boolean }) {
    setMensagemDeErro('')
    setMensagemDeSucesso('')
    setAlterandoStatusId(empresa.id)
    try {
      await clienteHttp.patch(`/companies/${empresa.id}/ativo`, {
        ativo: !empresa.active,
      })
      setMensagemDeSucesso(empresa.active ? 'Empresa desativada.' : 'Empresa reativada.')
      await carregarEmpresas()
      if (opcoes?.fecharModalApos) fecharModal()
    } catch (erro: unknown) {
      setMensagemDeErro(extrairMensagemDeErro(erro, 'Erro ao alterar status'))
    } finally {
      setAlterandoStatusId('')
    }
  }

  const empresaEmVisualizacao = listaDeEmpresas.find((e) => e.id === idDaEmpresaEmEdicao)

  useRegistrarAtalhos(
    {
      novo: abrirModalNovo,
      atualizar: carregarEmpresas,
      salvar: () => submeterFormularioPorId('form-empresa'),
      cancelar: solicitarFechar,
    },
    {
      novo: podeCriar && !modalAberto,
      atualizar: !modalAberto,
      salvar: modalAberto && !salvando && !modoVisualizacao,
      cancelar: modalAberto && !salvando,
    }
  )

  const listaExibida = useMemo(
    () =>
      ordenarLista(listaDeEmpresas, ordenacao, (empresa, coluna) => {
        switch (coluna) {
          case 'nome':
            return empresa.name
          case 'cnpj':
            return empresa.cnpj ?? ''
          case 'telefone':
            return empresa.phone ?? ''
          case 'cidadeUf':
            return empresa.cidade && empresa.estado
              ? `${empresa.cidade} / ${empresa.estado}`
              : empresa.cidade || empresa.estado || ''
          case 'status':
            return empresa.active ? 'Ativa' : 'Inativa'
        }
      }),
    [listaDeEmpresas, ordenacao]
  )

  return (
    <div className="min-w-0 space-y-6">
      {mensagemDeErro && !modalAberto && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {mensagemDeErro}
        </p>
      )}
      {mensagemDeSucesso && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          {mensagemDeSucesso}
        </p>
      )}

      {dialogoConfirmacao}

      {/* Modal de criar/editar empresa */}
      <Modal
        aberto={modalAberto}
        aoFechar={solicitarFechar}
        titulo={
          modoVisualizacao
            ? `Visualizar empresa: ${form.nome || 'empresa'}`
            : modoEdicao
              ? 'Editar empresa'
              : 'Nova empresa'
        }
        descricao={
          modoVisualizacao
            ? 'Consulta dos dados cadastrados (somente leitura)'
            : modoEdicao
              ? 'Altere os dados e clique em Salvar'
              : 'Preencha os dados para cadastrar uma nova empresa'
        }
        largura="xl"
        rodape={
          modoVisualizacao ? (
            <RodapeModalVisualizacao
              aoFechar={fecharModal}
              aoEditar={alternarParaEdicao}
              podeEditar={podeEditar}
              aoAlternarStatus={() => {
                if (empresaEmVisualizacao) {
                  void alternarStatusDaEmpresa(empresaEmVisualizacao, { fecharModalApos: true })
                }
              }}
              podeDesativar={podeDesativar}
              registroAtivo={empresaEmVisualizacao?.active ?? true}
              carregandoStatus={alterandoStatusId === empresaEmVisualizacao?.id}
            />
          ) : (
          <div className="flex justify-end gap-2">
            <BotaoPrimario
              form="form-empresa"
              type="submit"
              disabled={salvando}
              title={tituloComAtalho(
                modoEdicao ? 'Salvar' : 'Criar empresa',
                teclaSalvar
              )}
            >
              {salvando ? 'Salvando...' : modoEdicao ? 'Salvar' : 'Criar empresa'}
            </BotaoPrimario>
          </div>
          )
        }
      >
        {mensagemDeErro && modalAberto && (
          <p className="mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {mensagemDeErro}
          </p>
        )}

        <form
          id="form-empresa"
          onSubmit={aoSalvarEmpresa}
          className="space-y-5"
        >
          <fieldset disabled={modoVisualizacao} className="m-0 min-w-0 space-y-5 border-0 p-0">
          {/* Identificação */}
          <div className="space-y-1">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Identificação
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <InputPadrao
                rotulo="Razão Social"
                name="empresa-razao-social"
                obrigatorio
                value={form.nome}
                onChange={(e) => atualizarCampo('nome', e.target.value)}
                placeholder="Nome completo da empresa"
                required
              />
              <InputPadrao
                rotulo="CNPJ"
                name="empresa-cnpj"
                obrigatorio
                value={form.cnpj}
                onChange={(e) => atualizarCampo('cnpj', mascaraCnpj(e.target.value))}
                placeholder="00.000.000/0000-00"
                maxLength={18}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <InputPadrao
                rotulo="Telefone"
                name="empresa-telefone"
                value={form.phone}
                onChange={(e) => atualizarCampo('phone', mascaraTelefone(e.target.value))}
                placeholder="(00) 00000-0000"
                maxLength={15}
              />
              <InputPadrao
                rotulo="Email corporativo"
                name="empresa-email"
                type="email"
                value={form.email}
                onChange={(e) => atualizarCampo('email', e.target.value)}
                placeholder="contato@empresa.com.br"
              />
            </div>
          </div>

          <Separator />

          {/* Endereço */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Endereço
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <InputPadrao
                rotulo="CEP"
                id="empresa-cep"
                name="empresa-cep"
                obrigatorio
                mensagemDeErro={faltasFiscais.cep}
                value={form.cep}
                onChange={(e) => atualizarCampo('cep', mascaraCep(e.target.value))}
                onBlur={(e) => buscarEnderecoPorCep(e.target.value)}
                placeholder="00000-000"
                maxLength={9}
              />
              <div className="sm:col-span-2">
                <InputPadrao
                  rotulo="Logradouro"
                  name="empresa-logradouro"
                  obrigatorio
                  mensagemDeErro={faltasFiscais.logradouro}
                  value={form.logradouro}
                  onChange={(e) => atualizarCampo('logradouro', e.target.value)}
                  placeholder="Rua, Avenida, etc."
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <InputPadrao
                rotulo="Número"
                name="empresa-numero"
                obrigatorio
                mensagemDeErro={faltasFiscais.numero}
                value={form.numero}
                onChange={(e) => atualizarCampo('numero', e.target.value)}
                placeholder="123 ou S/N"
              />
              <div className="sm:col-span-2">
                <InputPadrao
                  rotulo="Complemento"
                  name="empresa-complemento"
                  value={form.complemento}
                  onChange={(e) =>
                    atualizarCampo('complemento', e.target.value)
                  }
                  placeholder="Sala, Andar, Bloco..."
                />
              </div>
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <InputPadrao
                rotulo="Bairro"
                name="empresa-bairro"
                obrigatorio
                mensagemDeErro={faltasFiscais.bairro}
                value={form.bairro}
                onChange={(e) => atualizarCampo('bairro', e.target.value)}
                placeholder="Bairro"
              />
              <InputPadrao
                rotulo="Cidade"
                name="empresa-cidade"
                obrigatorio
                mensagemDeErro={faltasFiscais.cidade}
                value={form.cidade}
                onChange={(e) => atualizarCampo('cidade', e.target.value)}
                placeholder="Cidade"
              />
              <SelectPadrao
                rotulo="Estado"
                id="empresa-estado"
                obrigatorio
                mensagemDeErro={faltasFiscais.estado}
                valor={form.estado}
                aoMudar={(v) => atualizarCampo('estado', v)}
                opcoes={ESTADOS_BR.map((uf) => ({ value: uf, label: uf }))}
              />
            </div>
          </div>

          <Separator />

          {/* Dados fiscais: usados na emissão da NF-e (Focus NFe) */}
          <div className="space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              Dados fiscais (nota fiscal)
            </p>
            <div className="grid items-start gap-4 sm:grid-cols-3">
              <InputPadrao
                rotulo="Inscrição estadual"
                name="empresa-inscricao-estadual"
                obrigatorio
                mensagemDeErro={faltasFiscais.inscricaoEstadual}
                value={form.inscricaoEstadual}
                onChange={(e) => atualizarCampo('inscricaoEstadual', e.target.value)}
                placeholder="Somente números"
              />
              <div className="space-y-1.5">
                <Label htmlFor="empresa-regime-tributario">Regime tributário (CRT)</Label>
                <select
                  id="empresa-regime-tributario"
                  name="empresa-regime-tributario"
                  className={cn(classesCampo, 'text-base md:text-sm')}
                  value={form.regimeTributario}
                  onChange={(e) => atualizarCampo('regimeTributario', e.target.value)}
                >
                  <option value="3">3 — Regime Normal (Lucro Real/Presumido)</option>
                  <option value="1">1 — Simples Nacional</option>
                  <option value="2">2 — Simples Nacional, excesso de sublimite</option>
                </select>
              </div>
              <InputPadrao
                rotulo="Código IBGE da cidade"
                name="empresa-codigo-municipio"
                obrigatorio
                mensagemDeErro={faltasFiscais.codigoMunicipio}
                inputMode="numeric"
                maxLength={7}
                value={form.codigoMunicipio}
                onChange={(e) => atualizarCampo('codigoMunicipio', e.target.value.replace(/\D/g, ''))}
                placeholder="Preenchido pelo CEP"
              />
            </div>
            <p className="text-xs text-muted-foreground">
              Obrigatórios, junto com o endereço: sem eles a nota não é transmitida à SEFAZ. A emissão pelo sistema calcula os impostos do Regime Normal (Lucro Real).
            </p>
          </div>

          {(modoEdicao || modoVisualizacao) && (
            <>
              <Separator />
              <div className="space-y-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Plano — Entrada de Notas
                </p>
                <p className="text-xs text-muted-foreground">
                  Controla Ver nota, Baixar XML e Baixar PDF. Sem override, a empresa
                  herda o .env da instalação (base para planos comerciais).
                </p>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 rounded border-input"
                    checked={form.recursos.usarEnv}
                    disabled={modoVisualizacao}
                    onChange={(e) => atualizarRecurso('usarEnv', e.target.checked)}
                  />
                  Usar padrões do .env (sem override nesta empresa)
                </label>
                {!form.recursos.usarEnv && (
                  <div className="space-y-2 rounded-md border border-border p-3">
                    {(
                      [
                        ['verNota', 'Ver nota'],
                        ['baixarXml', 'Baixar XML'],
                        ['baixarPdfFocus', 'Baixar PDF (Focus — DANFE/DACTe oficial)'],
                      ] as const
                    ).map(([campo, rotulo]) => (
                      <label key={campo} className="flex items-center gap-2 text-sm">
                        <input
                          type="checkbox"
                          className="size-4 rounded border-input"
                          checked={form.recursos[campo]}
                          disabled={modoVisualizacao}
                          onChange={(e) => atualizarRecurso(campo, e.target.checked)}
                        />
                        {rotulo}
                      </label>
                    ))}
                    <div className="grid gap-3 pt-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-muted-foreground">
                          Cache PDF indisponível (horas)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={720}
                          className={classesCampo}
                          value={form.recursos.danfeCacheIndisponivelHoras}
                          disabled={modoVisualizacao}
                          onChange={(e) =>
                            atualizarRecurso(
                              'danfeCacheIndisponivelHoras',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-xs font-medium text-muted-foreground">
                          Cooldown rate limit (minutos)
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={120}
                          className={classesCampo}
                          value={form.recursos.danfeRateLimitMinutos}
                          disabled={modoVisualizacao}
                          onChange={(e) =>
                            atualizarRecurso(
                              'danfeRateLimitMinutos',
                              Math.max(0, Number(e.target.value) || 0)
                            )
                          }
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}
          </fieldset>
        </form>
      </Modal>

      <CardPadrao
        titulo="Empresas"
        descricao="Cadastro de empresas do sistema"
        acoes={
          <div className="flex gap-2">
            {podeCriar && (
              <BotaoPrimario
                type="button"
                onClick={abrirModalNovo}
                title={tituloComAtalho('Nova empresa', teclaNovo)}
              >
                + Nova empresa
              </BotaoPrimario>
            )}
          </div>
        }
      >
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Nome" coluna="nome" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="CNPJ" coluna="cnpj" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Telefone" coluna="telefone" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Cidade / UF" coluna="cidadeUf" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-4 py-3" rotulo="Status" coluna="status" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
              </tr>
            </thead>
            <tbody>
              {listaExibida.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-4 py-8 text-center text-sm text-muted-foreground"
                  >
                    Nenhuma empresa cadastrada.
                  </td>
                </tr>
              )}
              {listaExibida.map((empresa) => (
                <LinhaTabelaClicavel
                  key={empresa.id}
                  ariaLabel={`Visualizar ${empresa.name}`}
                  desabilitada={alterandoStatusId === empresa.id}
                  aoClicar={() => abrirModalVisualizacao(empresa)}
                >
                  <td className="px-4 py-3 font-medium">{empresa.name}</td>
                  <td className="px-4 py-3 font-mono text-muted-foreground">
                    {mascaraCnpj(empresa.cnpj)}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {empresa.phone
                      ? mascaraTelefone(empresa.phone)
                      : '—'}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {empresa.cidade && empresa.estado
                      ? `${empresa.cidade} / ${empresa.estado}`
                      : empresa.cidade || empresa.estado || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <BadgeStatus variante={empresa.active ? 'ativo' : 'inativo'}>
                      {empresa.active ? 'Ativa' : 'Inativa'}
                    </BadgeStatus>
                  </td>
                </LinhaTabelaClicavel>
              ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaDeCadastros() {
  return (
    <ProtegerRota chaveDaPagina="cadastros">
      <ConteudoDaPaginaDeCadastros />
    </ProtegerRota>
  )
}
