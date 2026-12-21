'use client'

/**
 * Tela de clientes — CRUD completo PF/PJ com campo unificado CPF/CNPJ,
 * BrasilAPI, verificação de duplicidade, flags fiscais e validação de abas.
 */
import { FormEvent, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { cn } from '@/lib/utils'
import { classesCampo, classesCampoBase } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { RodapeModalVisualizacao } from '@/components/compartilhado/rodape-modal-visualizacao'
import { RodapeModalFormulario } from '@/components/compartilhado/rodape-modal-formulario'
import { IndicadorEtapasModal } from '@/components/compartilhado/indicador-etapas-modal'
import { CampoSelect } from '@/components/compartilhado/campo-select'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { useLiberacao, usePermissao } from '@/hooks/use-permissao'
import { finaisDeCartaoInvalidos, normalizarFinaisDeCartao } from '@/lib/financeiro/link-cartao'
import { useRegistrarAtalhos } from '@/hooks/use-registrar-atalhos'
import {
  tituloComAtalho,
  useTeclaDaAcao,
} from '@/components/compartilhado/provedor-de-atalhos'
import { useValidacaoDeAbas, type ConfigDeAba } from '@/hooks/use-validacao-de-abas'
import { useConfirmarSaida } from '@/hooks/use-confirmar-saida'
import { clonarFormulario } from '@/lib/formulario-alterado'
import { BadgeStatus } from '@/components/ui/badge-status'
import { BadgeCadastro } from '@/components/ui/badge-cadastro'
import { CelulaBadge } from '@/components/ui/celula-badge'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { CabecalhoColunaOrdenavel } from '@/components/ui/cabecalho-coluna-ordenavel'
import { useOrdenacaoColunas } from '@/hooks/use-ordenacao-colunas'
import { ordenarLista } from '@/lib/ordenacao-lista'
import { filtrarCadastroPessoa } from '@/lib/normalizar-busca'
import { Label } from '@/components/ui/label'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Select, classesOption } from '@/components/ui/select'
import { Modal } from '@/components/ui/modal'
import { Abas } from '@/components/ui/abas'
import { Separator } from '@/components/ui/separator'
import { submeterFormularioPorId } from '@/lib/atalhos/submeter-formulario'
import { paraCaixaAlta } from '@/lib/texto'
import { SelectCidade } from '@/components/compartilhado/select-cidade'
import { MENSAGEM_CADASTRO_PF_BLOQUEADO, normalizarParametrosVendas } from '@/lib/entrega-agendada'
import {
  mascaraPorTipo,
  mascaraTelefone,
  mascaraCep,
  mascaraCpf,
  mascaraCnpj,
  normalizarCpf,
  normalizarCnpj,
  validarCpf,
  validarCnpj,
} from '@/lib/documentos'
import { AvisoPessoaCompartilhada } from '@/components/compartilhado/aviso-pessoa-compartilhada'
import { useConsultaDocumento } from '@/hooks/use-consulta-documento'
import { mesclarTexto, mesclarArray, mesclarBoolean } from '@/lib/mesclar-pre-preenchimento'
import { ListaContatos, type ContatoForm } from '@/components/clientes/lista-contatos'
import { ListaEnderecos, ENDERECO_VAZIO, type EnderecoForm } from '@/components/clientes/lista-enderecos'
import { ListaCnaes, type CnaeForm } from '@/components/pessoas/lista-cnaes'
import { CampoInscricaoEstadual } from '@/components/pessoas/campo-inscricao-estadual'
import Link from 'next/link'
import {
  rotuloCurtoStatusAprovacao,
  titleStatusAprovacao,
  varianteBadgeAprovacao,
} from '@/lib/status-cliente'

// ─── Tipos ────────────────────────────────────────────────────────────────────

type TipoCliente = 'PF' | 'PJ'

type Cliente = {
  id: string
  /** Número dado pelo sistema, pela ordem de cadastro. Só leitura. */
  codigo?: number | null
  papelId: string
  tipo: TipoCliente
  ativo: boolean
  nome: string
  cpf?: string | null
  rg?: string | null
  dataNascimento?: string | null
  cnpj?: string | null
  nomeFantasia?: string | null
  cnae?: string | null
  cnaes?: CnaeForm[]
  dataFundacao?: string | null
  ie?: string | null
  im?: string | null
  suframa?: string | null
  simplesNacional?: boolean
  observacaoNF?: string | null
  email?: string | null
  telefone?: string | null
  celular?: string | null
  celularWhatsapp?: boolean
  cep?: string | null
  logradouro?: string | null
  numero?: string | null
  complemento?: string | null
  bairro?: string | null
  cidade?: string | null
  estado?: string | null
  codigoIbge?: string | null
  indicadorIe: string
  observacoes?: string | null
  aceitaNFe55?: boolean
  statusAprovacao?: string
  motivoReprovacao?: string | null
  tipoCliente?: string | null
  limiteCredito?: number | null
  linkCartaoAutorizado?: boolean
  linkCartaoFinais?: string[]
  condicaoPagamento?: string | null
  vendedorId?: string | null
  calculaComissao?: boolean
}

type FormCliente = {
  tipo: TipoCliente
  documento: string
  nome: string
  rg: string
  dataNascimento: string
  nomeFantasia: string
  cnaes: CnaeForm[]
  dataFundacao: string
  ie: string
  ieIsento: boolean
  im: string
  suframa: string
  simplesNacional: boolean
  observacaoNF: string
  aceitaNFe55: boolean
  email: string
  telefone: string
  celularWhatsapp: boolean
  cep: string
  logradouro: string
  numero: string
  complemento: string
  bairro: string
  cidade: string
  estado: string
  codigoIbge: string
  indicadorIe: string
  observacoes: string
  /** "Calcula comissão sobre este cliente?" — não: as vendas para ele não pagam comissão. */
  calculaComissao: boolean
  /** Pode pagar por link de cartão de crédito, e os finais (4 últimos dígitos) dos cartões aceitos. */
  linkCartaoAutorizado: boolean
  linkCartaoFinais: string
  // Arrays dinâmicos (2B)
  contatos: ContatoForm[]
  enderecos: EnderecoForm[]
}

// ─── Constantes ───────────────────────────────────────────────────────────────

const ESTADOS_BR = [
  'AC','AL','AP','AM','BA','CE','DF','ES','GO','MA',
  'MT','MS','MG','PA','PB','PR','PE','PI','RJ','RN',
  'RS','RO','RR','SC','SP','SE','TO',
]

const INDICADORES_IE = [
  { value: '1', label: '1 — Contribuinte ICMS' },
  { value: '2', label: '2 — Contribuinte isento de IE' },
  { value: '9', label: '9 — Não contribuinte' },
]

/** PF é aprovado na hora; PJ vai para Aprovação de clientes. */
function rotuloCadastrarCliente(tipo: string): string {
  return tipo === 'PF' ? 'Cadastrar cliente' : 'Enviar para aprovação'
}

const FORM_VAZIO: FormCliente = {
  tipo: 'PF',
  documento: '',
  nome: '',
  rg: '',
  dataNascimento: '',
  nomeFantasia: '',
  cnaes: [],
  dataFundacao: '',
  ie: '',
  ieIsento: false,
  im: '',
  suframa: '',
  simplesNacional: false,
  observacaoNF: '',
  aceitaNFe55: false,
  email: '',
  telefone: '',
  celularWhatsapp: false,
  cep: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cidade: '',
  estado: '',
  codigoIbge: '',
  indicadorIe: '9',
  observacoes: '',
  calculaComissao: true,
  linkCartaoAutorizado: false,
  linkCartaoFinais: '',
  contatos: [],
  enderecos: [],
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function documentoParaMascara(cliente: Cliente): string {
  if (cliente.tipo === 'PF' && cliente.cpf) return mascaraCpf(cliente.cpf)
  if (cliente.tipo === 'PJ' && cliente.cnpj) return mascaraCnpj(cliente.cnpj)
  return ''
}

function formatarDocumentoTabela(cliente: Cliente) {
  return documentoParaMascara(cliente) || '—'
}

function clienteParaForm(c: Cliente): FormCliente {
  return {
    tipo: c.tipo,
    documento: documentoParaMascara(c),
    nome: c.nome,
    rg: c.rg || '',
    dataNascimento: c.dataNascimento || '',
    nomeFantasia: c.nomeFantasia || '',
    cnaes: c.cnaes?.length
      ? c.cnaes
      : c.cnae
        ? [{ codigo: c.cnae, descricao: '', principal: true }]
        : [],
    dataFundacao: c.dataFundacao || '',
    ie: c.ie === 'ISENTO' ? '' : (c.ie || ''),
    ieIsento: c.ie === 'ISENTO',
    im: c.im || '',
    suframa: c.suframa || '',
    simplesNacional: c.simplesNacional ?? false,
    observacaoNF: c.observacaoNF || '',
    aceitaNFe55: c.aceitaNFe55 ?? true,
    email: c.email || '',
    telefone: (c.telefone || c.celular) ? mascaraTelefone(c.telefone || c.celular || '') : '',
    celularWhatsapp: c.celularWhatsapp ?? false,
    cep: c.cep ? mascaraCep(c.cep) : '',
    logradouro: c.logradouro || '',
    numero: c.numero || '',
    complemento: c.complemento || '',
    bairro: c.bairro || '',
    cidade: c.cidade || '',
    estado: c.estado || '',
    codigoIbge: c.codigoIbge || '',
    indicadorIe: c.indicadorIe || '9',
    observacoes: c.observacoes || '',
    // Sem a marcação (clientes antigos): calcula comissão.
    calculaComissao: c.calculaComissao !== false,
    linkCartaoAutorizado: c.linkCartaoAutorizado === true,
    linkCartaoFinais: normalizarFinaisDeCartao(c.linkCartaoFinais).join(', '),
    // Arrays dinâmicos — montados a partir dos dados da API quando disponíveis
    contatos: Array.isArray((c as any).contatos)
      ? (c as any).contatos.map((ct: any) => ({
          tipo: ct.tipo,
          valor: ct.valor,
          descricao: ct.descricao || '',
          whatsapp: ct.whatsapp ?? false,
          principal: ct.principal ?? false,
        }))
      : [],
    enderecos: Array.isArray((c as any).enderecos)
      ? (c as any).enderecos.map((e: any) => ({
          tipo: e.tipo,
          apelido: e.apelido || '',
          cep: e.cep ? mascaraCep(e.cep) : '',
          logradouro: e.logradouro || '',
          numero: e.numero || '',
          complemento: e.complemento || '',
          bairro: e.bairro || '',
          cidade: e.cidade || '',
          estado: e.estado || '',
          codigoIbge: e.codigoIbge || '',
          // Ponto do mapa guardado neste endereço (vem do pedido pago): só acompanha o endereço ao salvar.
          ...(e.ponto ? { ponto: e.ponto } : {}),
        }))
      : [],
  }
}

// ─── Validação e pendências ───────────────────────────────────────────────────

type ErrosDoForm = Partial<Record<string, string>>

const PREFIXO_ERRO_POR_CAMPO: Record<string, string> = {
  nome: 'Identificação',
  documento: 'Identificação',
  suframa: 'Identificação',
  email: 'Contato',
  telefone: 'Contato',
  contatos: 'Contato',
  cep: 'Endereço',
  logradouro: 'Endereço',
  numero: 'Endereço',
  bairro: 'Endereço',
  cidade: 'Endereço',
  estado: 'Endereço',
  codigoIbge: 'Endereço',
  enderecos: 'Endereço',
}

function emailValido(valor: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(valor.trim())
}

function validarFormCliente(form: FormCliente): ErrosDoForm {
  const erros: ErrosDoForm = {}

  if (!form.nome.trim() || form.nome.trim().length < 2)
    erros.nome = 'nome obrigatório (mínimo 2 caracteres)'

  const nums =
    form.tipo === 'PF' ? normalizarCpf(form.documento) : normalizarCnpj(form.documento)
  if (form.tipo === 'PF') {
    if (!validarCpf(nums)) erros.documento = 'CPF inválido — verifique os dígitos'
  } else if (!validarCnpj(nums)) {
    erros.documento = 'CNPJ inválido — verifique os dígitos'
  }

  // E-mail é opcional: só é validado quando preenchido.
  const emailSimplesInvalido = !!form.email.trim() && !emailValido(form.email)
  const temTelefoneSimples =
    form.telefone.replace(/\D/g, '').length >= 10

  if (form.tipo === 'PJ' && form.suframa && !/^\d{8,9}$/.test(form.suframa.replace(/\D/g, '')))
    erros.suframa = 'SUFRAMA inválido (8 ou 9 dígitos)'

  if (form.codigoIbge && !/^\d{7}$/.test(form.codigoIbge.replace(/\D/g, '')))
    erros.codigoIbge = 'Código IBGE deve ter 7 dígitos'

  const emailArrayInvalido = form.contatos.some(
    (c) => c.tipo === 'email' && !!c.valor.trim() && !emailValido(c.valor)
  )
  const temTelefoneArray = form.contatos.some(
    (c) => c.tipo === 'telefone' && c.valor.replace(/\D/g, '').length >= 10
  )

  const modoArray = form.contatos.length > 0

  if (modoArray) {
    if (!temTelefoneArray) {
      erros.contatos = 'informe ao menos um telefone ou celular'
    } else if (emailArrayInvalido) {
      erros.contatos = 'há um e-mail inválido — corrija ou deixe em branco'
    }
  } else {
    if (emailSimplesInvalido) erros.email = 'e-mail inválido — corrija ou deixe em branco'
    if (!temTelefoneSimples) erros.telefone = 'informe telefone fixo ou celular'
  }

  const modoArrayEnd = form.enderecos.length > 0
  const principal = modoArrayEnd
    ? form.enderecos.find((e) => e.tipo === 'principal')
    : null

  const cep = modoArrayEnd ? (principal?.cep ?? '') : form.cep
  const logradouro = modoArrayEnd ? (principal?.logradouro ?? '') : form.logradouro
  const numero = modoArrayEnd ? (principal?.numero ?? '') : form.numero
  const bairro = modoArrayEnd ? (principal?.bairro ?? '') : form.bairro
  const cidade = modoArrayEnd ? (principal?.cidade ?? '') : form.cidade
  const estado = modoArrayEnd ? (principal?.estado ?? '') : form.estado

  if (modoArrayEnd) {
    const incompleto =
      cep.replace(/\D/g, '').length < 8 ||
      !logradouro.trim() ||
      !numero.trim() ||
      !bairro.trim() ||
      !cidade.trim() ||
      !principal?.codigoIbge ||
      !estado.trim()
    if (incompleto) {
      erros.enderecos =
        'preencha o endereço principal completo (CEP, logradouro, número, bairro, UF e a cidade escolhida na lista)'
    }
  } else {
    if (cep.replace(/\D/g, '').length < 8) erros.cep = 'CEP obrigatório (8 dígitos)'
    if (!logradouro.trim()) erros.logradouro = 'logradouro obrigatório'
    if (!numero.trim()) erros.numero = 'número obrigatório'
    if (!bairro.trim()) erros.bairro = 'bairro obrigatório'
    if (!cidade.trim()) erros.cidade = 'cidade obrigatória'
    else if (!form.codigoIbge) erros.cidade = 'escolha a cidade na lista'
    if (!estado.trim()) erros.estado = 'estado (UF) obrigatório'
  }

  return erros
}

function gerarPendenciasDoForm(form: FormCliente): string[] {
  return Object.entries(validarFormCliente(form)).map(
    ([campo, mensagem]) => `${PREFIXO_ERRO_POR_CAMPO[campo] ?? 'Formulário'}: ${mensagem}`
  )
}

const ROTULO_POR_ABA: Record<string, string> = {
  identificacao: 'Identificação',
  contato: 'Contato',
  endereco: 'Endereço',
}

const ORDEM_ABAS = ['identificacao', 'contato', 'endereco'] as const

const CAMPOS_POR_ABA: Record<string, string[]> = {
  identificacao: ['nome', 'documento', 'suframa'],
  contato: ['email', 'telefone', 'contatos'],
  endereco: ['cep', 'logradouro', 'numero', 'bairro', 'cidade', 'estado', 'codigoIbge', 'enderecos'],
}

function gerarPendenciasDaAba(abaId: string, form: FormCliente): string[] {
  const rotulo = ROTULO_POR_ABA[abaId]
  return Object.entries(validarFormCliente(form))
    .filter(([campo]) => PREFIXO_ERRO_POR_CAMPO[campo] === rotulo)
    .map(([, mensagem]) => mensagem)
    .filter((m): m is string => !!m)
}

function proximaAba(abaAtual: string): string {
  const i = ORDEM_ABAS.indexOf(abaAtual as (typeof ORDEM_ABAS)[number])
  return i >= 0 && i < ORDEM_ABAS.length - 1 ? ORDEM_ABAS[i + 1] : abaAtual
}

function abaAnterior(abaAtual: string): string {
  const i = ORDEM_ABAS.indexOf(abaAtual as (typeof ORDEM_ABAS)[number])
  return i > 0 ? ORDEM_ABAS[i - 1] : abaAtual
}

function calcularStatusCadastro(cliente: Cliente): { completo: boolean; pendencias: string[] } {
  const erros: string[] = []

  if (!cliente.nome || cliente.nome.trim().length < 2)
    erros.push('Nome obrigatório')

  if (cliente.email && !emailValido(cliente.email))
    erros.push('E-mail inválido')

  if (!cliente.telefone && !cliente.celular)
    erros.push('Telefone ou celular obrigatório')

  if (!cliente.cep || cliente.cep.replace(/\D/g, '').length < 8)
    erros.push('CEP obrigatório')
  if (!cliente.logradouro) erros.push('Logradouro obrigatório')
  if (!cliente.numero) erros.push('Número obrigatório')
  if (!cliente.bairro) erros.push('Bairro obrigatório')
  if (!cliente.cidade) erros.push('Cidade obrigatória')
  if (!cliente.estado) erros.push('Estado obrigatório')

  return { completo: erros.length === 0, pendencias: erros }
}

function extrairErro(erro: unknown, padrao: string): string {
  const e = erro as {
    response?: { data?: { mensagem?: string; message?: string } }
    message?: string
    code?: string
  }
  if (!e.response) {
    if (e.code === 'ERR_NETWORK') return 'Não foi possível conectar à API.'
    return e.message || padrao
  }
  return e.response.data?.mensagem || e.response.data?.message || padrao
}

// ─── Campos reutilizáveis ─────────────────────────────────────────────────────

function CampoInput({
  rotulo,
  valor,
  aoMudar,
  tipo = 'text',
  placeholder,
  maxLength,
  obrigatorio,
  ajuda,
  mensagemDeErro,
  onBlur,
  disabled,
  lista,
  somenteLeitura,
  nome,
}: {
  rotulo: string
  valor: string
  aoMudar: (v: string) => void
  /** id de um <datalist> com sugestões para o campo. */
  lista?: string
  /** Campo só para ver: o sistema preenche e a pessoa não edita. */
  somenteLeitura?: boolean
  /** name do campo (estável, para quem opera a tela). */
  nome?: string
  tipo?: string
  placeholder?: string
  maxLength?: number
  obrigatorio?: boolean
  ajuda?: string
  mensagemDeErro?: string
  onBlur?: () => void
  disabled?: boolean
}) {
  const id = useId()
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-semibold leading-none">
        {rotulo}
        {obrigatorio && <span className="ml-0.5 text-destructive">*</span>}
      </label>
      <input
        id={id}
        name={nome}
        className={cn(classesCampo, somenteLeitura && 'cursor-default bg-muted text-muted-foreground focus-visible:ring-0', mensagemDeErro && 'border-destructive')}
        type={tipo}
        value={valor}
        onChange={(e) => aoMudar(e.target.value)}
        onBlur={onBlur}
        placeholder={placeholder}
        maxLength={maxLength}
        required={obrigatorio}
        disabled={disabled}
        readOnly={somenteLeitura}
        aria-readonly={somenteLeitura || undefined}
        list={lista}
        aria-invalid={!!mensagemDeErro}
      />
      {mensagemDeErro && (
        <p className="text-sm text-destructive">{mensagemDeErro}</p>
      )}
      {ajuda && !mensagemDeErro && <p className="text-xs text-muted-foreground">{ajuda}</p>}
    </div>
  )
}

function CampoCheckbox({
  rotulo,
  valor,
  aoMudar,
  ajuda,
}: {
  rotulo: string
  valor: boolean
  aoMudar: (v: boolean) => void
  ajuda?: string
}) {
  return (
    <label className="flex cursor-pointer items-center gap-2">
      <input
        type="checkbox"
        checked={valor}
        onChange={(e) => aoMudar(e.target.checked)}
        className="h-4 w-4 rounded border-input accent-primary"
      />
      <span className="text-sm font-medium leading-none">{rotulo}</span>
      {ajuda && <span className="text-xs text-muted-foreground">— {ajuda}</span>}
    </label>
  )
}

// ─── Componente principal ─────────────────────────────────────────────────────

function ConteudoDaPaginaDeClientes() {
  const { estaAutenticado, carregando: carregandoSessao } = useSessaoDoUsuario()
  const podeCriar = usePermissao('clientes:create')
  const podeEditar = usePermissao('clientes:edit')
  const podeDesativar = usePermissao('clientes:delete')
  // Aprovar cadastro é da tela Aprovação de clientes (o botão leva para lá).
  const podeAprovar = usePermissao('clientes:approve')
  const podeEditarAprovado = useLiberacao('clientes', 'editar-aprovado')

  const [listaDeClientes, setListaDeClientes] = useState<Cliente[]>([])
  const [mensagemDeErro, setMensagemDeErro] = useState('')
  const [mensagemDeSucesso, setMensagemDeSucesso] = useState('')
  const [busca, setBusca] = useState('')
  const { ordenacao, alternarOrdenacao } = useOrdenacaoColunas<
    'codigo' | 'tipo' | 'nome' | 'nomeFantasia' | 'documento' | 'estado' | 'aprovacao' | 'status' | 'cadastro'
  >()
  const [filtroStatus, setFiltroStatus] = useState<string>('todos')
  const [carregandoLista, setCarregandoLista] = useState(false)
  const [alterandoStatus, setAlterandoStatus] = useState<string | null>(null)

  const [modalAberto, setModalAberto] = useState(false)
  const [modoEdicao, setModoEdicao] = useState(false)
  const [modoVisualizacao, setModoVisualizacao] = useState(false)
  const [idEmEdicao, setIdEmEdicao] = useState('')
  const [abaAtiva, setAbaAtiva] = useState('identificacao')
  const [salvando, setSalvando] = useState(false)
  const [recemChegouAoEndereco, setRecemChegouAoEndereco] = useState(false)

  const [form, setForm] = useState<FormCliente>(FORM_VAZIO)
  /** Parâmetros de vendas › Permitir vender para PF (o servidor também confere). */
  const [permiteCadastroPf, setPermiteCadastroPf] = useState(true)
  /** O cliente aberto já era PF quando foi carregado (editar continua permitido). */
  const [clienteEraPf, setClienteEraPf] = useState(false)
  const [formInicial, setFormInicial] = useState<FormCliente>(() => clonarFormulario(FORM_VAZIO))
  const formRef = useRef(form)
  formRef.current = form
  const modoEdicaoRef = useRef(modoEdicao)
  modoEdicaoRef.current = modoEdicao
  const modoVisualizacaoRef = useRef(modoVisualizacao)
  modoVisualizacaoRef.current = modoVisualizacao

  const somenteLeitura = modoVisualizacao
  // Detalhe por tela (cargo): na edição, blocos que a pessoa não pode alterar ficam travados.
  const podeCampoContato = useLiberacao('clientes', 'campo:contato')
  const podeCampoEndereco = useLiberacao('clientes', 'campo:endereco')
  const podeCampoComissao = useLiberacao('clientes', 'campo:comissao')
  const travaContato = !!idEmEdicao && !podeCampoContato
  const travaEndereco = !!idEmEdicao && !podeCampoEndereco
  // Comissão vale também ao criar: sem a liberação, o cliente novo fica com o padrão (calcula).
  const travaComissao = !podeCampoComissao
  // Autorizar link de cartão: liberação própria do cargo, vale também no cadastro novo.
  const travaLinkCartao = !useLiberacao('clientes', 'campo:link-cartao')
  const finaisInvalidos = finaisDeCartaoInvalidos(form.linkCartaoFinais)

  // Estado da busca por documento
  const [avisoDuplicidade, setAvisoDuplicidade] = useState<{
    tipo: 'cliente_existente' | 'pessoa_sem_papel'
    clienteId?: string
    mensagem: string
  } | null>(null)
  const [camposTocados, setCamposTocados] = useState<Set<string>>(() => new Set())
  const [erroSalvar, setErroSalvar] = useState('')
  const [abasVisitadas, setAbasVisitadas] = useState<Set<string>>(() => new Set(['identificacao']))
  const [errosDaAbaAtual, setErrosDaAbaAtual] = useState<string[]>([])
  const refBusca = useRef<HTMLInputElement>(null)

  const teclaNovo = useTeclaDaAcao('novo')
  const teclaSalvar = useTeclaDaAcao('salvar')

  // ─── Validação de abas ────────────────────────────────────────────────────

  const configAbas: ConfigDeAba[] = useMemo(
    () => [
    {
      id: 'identificacao',
      validar: () => {
        const f = formRef.current
        if (!f.nome.trim() || f.nome.trim().length < 2) return false
        const nums =
          f.tipo === 'PF' ? normalizarCpf(f.documento) : normalizarCnpj(f.documento)
        if (f.tipo === 'PF') return validarCpf(nums)
        return validarCnpj(nums)
      },
    },
    {
      id: 'contato',
      validar: () => {
        const f = formRef.current
        // E-mail opcional: a aba só exige telefone; e-mail preenchido precisa ser válido.
        if (f.contatos.length > 0) {
          const emailInvalido = f.contatos.some(
            (c) => c.tipo === 'email' && !!c.valor.trim() && !emailValido(c.valor)
          )
          const temTel = f.contatos.some(
            (c) => c.tipo === 'telefone' && c.valor.replace(/\D/g, '').length >= 10
          )
          return temTel && !emailInvalido
        }
        const emailOk = !f.email.trim() || emailValido(f.email)
        const telOk =
          f.telefone.replace(/\D/g, '').length >= 10
        return emailOk && telOk
      },
    },
    {
      id: 'endereco',
      validar: () => {
        const f = formRef.current
        let cep = f.cep
        let logradouro = f.logradouro
        let numero = f.numero
        let bairro = f.bairro
        let cidade = f.cidade
        let estado = f.estado
        if (f.enderecos.length > 0) {
          const p = f.enderecos.find((e) => e.tipo === 'principal')
          cep = p?.cep ?? ''
          logradouro = p?.logradouro ?? ''
          numero = p?.numero ?? ''
          bairro = p?.bairro ?? ''
          cidade = p?.cidade ?? ''
          estado = p?.estado ?? ''
        }
        return (
          cep.replace(/\D/g, '').length >= 8 &&
          logradouro.trim().length > 0 &&
          numero.trim().length > 0 &&
          bairro.trim().length > 0 &&
          cidade.trim().length > 0 &&
          estado.trim().length > 0
        )
      },
    },
  ],
    []
  )

  const {
    statusDasAbas,
    validarTodasAsAbas,
    irParaAbaComErro,
    resetarStatus,
    validarAba,
    abaLiberada,
  } = useValidacaoDeAbas(configAbas)

  const abasComStatus = [
    { id: 'identificacao', rotulo: 'Identificação', status: statusDasAbas['identificacao'] },
    { id: 'contato', rotulo: 'Contato', status: statusDasAbas['contato'] },
    { id: 'endereco', rotulo: 'Endereço', status: statusDasAbas['endereco'] },
  ]

  const etapasModalCliente = abasComStatus.map(({ id, rotulo }) => ({ id, rotulo }))

  const errosForm = useMemo(() => validarFormCliente(form), [form])
  const documentoDuplicado = avisoDuplicidade?.tipo === 'cliente_existente'
  const formularioValido = Object.keys(errosForm).length === 0 && !documentoDuplicado

  const etapaAtualLiberada =
    abaLiberada(abaAtiva) && !(abaAtiva === 'identificacao' && documentoDuplicado)

  function abaPermitida(id: string): boolean {
    if (modoVisualizacao) return true
    return abasVisitadas.has(id)
  }

  function clientePermiteEdicao(cliente: Cliente): boolean {
    return (
      podeEditarAprovado ||
      cliente.statusAprovacao === 'pendente_aprovacao' ||
      cliente.statusAprovacao === 'reprovado' ||
      !cliente.statusAprovacao
    )
  }

  const tocarCamposDaAba = useCallback((abaId: string) => {
    const campos = CAMPOS_POR_ABA[abaId] ?? []
    setCamposTocados((anterior) => {
      const proximo = new Set(anterior)
      for (const campo of campos) proximo.add(campo)
      return proximo
    })
  }, [])

  useEffect(() => {
    if (modalAberto) validarTodasAsAbas()
  }, [form, modalAberto, validarTodasAsAbas])

  const tocarCampo = useCallback((id: string) => {
    setCamposTocados((anterior) => {
      if (anterior.has(id)) return anterior
      const proximo = new Set(anterior)
      proximo.add(id)
      return proximo
    })
  }, [])

  const {
    aoSairDocumento,
    carregandoBrasilApi,
    verificandoDocumento,
    erroConsultaCnpj,
    limparErroConsulta,
    resetarConsulta,
  } = useConsultaDocumento({
    getForm: () => ({ documento: formRef.current.documento, tipo: formRef.current.tipo }),
    getModoEdicao: () => modoEdicaoRef.current,
    getSomenteLeitura: () => modoVisualizacaoRef.current,
    endpointPorDocumento: '/clientes/por-documento',
    tocarCampo,
    aoAplicarDadosCnpj: (dados) => {
      setForm((f) => ({
        ...f,
        nome: mesclarTexto(f.nome, dados.nome),
        nomeFantasia: mesclarTexto(f.nomeFantasia, dados.nomeFantasia),
        cnaes: dados.cnaes.length > 0 ? dados.cnaes : f.cnaes,
        dataFundacao: mesclarTexto(f.dataFundacao, dados.dataFundacao),
        email: mesclarTexto(f.email, dados.email),
        telefone: mesclarTexto(f.telefone, dados.telefone),
        simplesNacional: mesclarBoolean(f.simplesNacional, dados.simplesNacional),
        cep: mesclarTexto(f.cep, mascaraCep(dados.cep)),
        logradouro: mesclarTexto(f.logradouro, dados.logradouro),
        numero: mesclarTexto(f.numero, dados.numero),
        complemento: mesclarTexto(f.complemento, dados.complemento),
        bairro: mesclarTexto(f.bairro, dados.bairro),
        cidade: mesclarTexto(f.cidade, dados.cidade),
        estado: mesclarTexto(f.estado, dados.estado),
        codigoIbge: mesclarTexto(f.codigoIbge, dados.codigoIbge),
      }))
    },
    aoProcessarResposta: (data) => {
      if (!data.encontrado) return
      const tipo = formRef.current.tipo
      if (data.temPapelCliente) {
        setAvisoDuplicidade({
          tipo: 'cliente_existente',
          clienteId: data.pessoa?.id,
          mensagem: `Documento já cadastrado como cliente: ${data.pessoa?.nome}`,
        })
      } else {
        setAvisoDuplicidade({
          tipo: 'pessoa_sem_papel',
          mensagem: `Pessoa encontrada no sistema (${(data.papeis as string[])?.join(', ')}): ${data.pessoa?.nome}. Os dados foram pré-preenchidos.`,
        })
        if (data.pessoa) {
          const importado = clienteParaForm({ ...(data.pessoa as Cliente), tipo } as Cliente)
          setForm((f) => ({
            ...f,
            nome: mesclarTexto(f.nome, importado.nome),
            nomeFantasia: mesclarTexto(f.nomeFantasia, importado.nomeFantasia),
            ie: mesclarTexto(f.ie, importado.ie),
            im: mesclarTexto(f.im, importado.im),
            cnaes: importado.cnaes?.length ? importado.cnaes : f.cnaes,
            dataFundacao: mesclarTexto(f.dataFundacao, importado.dataFundacao),
            simplesNacional: mesclarBoolean(f.simplesNacional, importado.simplesNacional),
            email: mesclarTexto(f.email, importado.email),
            telefone: mesclarTexto(f.telefone, importado.telefone),
            celularWhatsapp: mesclarBoolean(f.celularWhatsapp, importado.celularWhatsapp),
            cep: mesclarTexto(f.cep, importado.cep),
            logradouro: mesclarTexto(f.logradouro, importado.logradouro),
            numero: mesclarTexto(f.numero, importado.numero),
            complemento: mesclarTexto(f.complemento, importado.complemento),
            bairro: mesclarTexto(f.bairro, importado.bairro),
            cidade: mesclarTexto(f.cidade, importado.cidade),
            estado: mesclarTexto(f.estado, importado.estado),
            codigoIbge: mesclarTexto(f.codigoIbge, importado.codigoIbge),
            contatos: mesclarArray(f.contatos, importado.contatos),
            enderecos: mesclarArray(f.enderecos, importado.enderecos),
          }))
        }
      }
    },
  })

  function erroVisivel(campo: string): string | undefined {
    if (!camposTocados.has(campo)) return undefined
    return errosForm[campo as keyof ErrosDoForm]
  }

  function erroDocumentoVisivel(): string | undefined {
    if (!camposTocados.has('documento')) return undefined
    if (documentoDuplicado) return avisoDuplicidade?.mensagem
    if (errosForm.documento) return errosForm.documento
    return erroConsultaCnpj || undefined
  }

  // ─── Dados ────────────────────────────────────────────────────────────────

  useEffect(() => {
    if (carregandoSessao || !estaAutenticado) return
    carregarClientes()
    // Parâmetros de vendas: se não permite PF, o cadastro novo só aceita CNPJ.
    clienteHttp
      .get<{ parametros: unknown }>('/configuracoes/parametros-vendas')
      .then(({ data }) => setPermiteCadastroPf(normalizarParametrosVendas(data.parametros).permitirVendaPessoaFisica))
      .catch(() => setPermiteCadastroPf(true))
  }, [carregandoSessao, estaAutenticado])

  async function carregarClientes() {
    setCarregandoLista(true)
    try {
      const { data } = await clienteHttp.get('/clientes')
      setListaDeClientes(data.clientes)
    } catch (erro) {
      setMensagemDeErro(extrairErro(erro, 'Erro ao carregar clientes'))
    } finally {
      setCarregandoLista(false)
    }
  }

  function set<K extends keyof FormCliente>(campo: K, valor: FormCliente[K]) {
    setForm((f) => ({ ...f, [campo]: valor }))
  }

  // ─── Modal ────────────────────────────────────────────────────────────────

  function abrirModalNovo() {
    const vazio = clonarFormulario(permiteCadastroPf ? FORM_VAZIO : { ...FORM_VAZIO, ...camposAoTrocarTipo('PJ'), tipo: 'PJ' as const })
    setClienteEraPf(false)
    setForm(vazio)
    setFormInicial(vazio)
    setModoEdicao(false)
    setModoVisualizacao(false)
    setIdEmEdicao('')
    setAbaAtiva('identificacao')
    setMensagemDeErro('')
    setErroSalvar('')
    setCamposTocados(new Set())
    setAvisoDuplicidade(null)
    setAbasVisitadas(new Set(['identificacao']))
    setErrosDaAbaAtual([])
    resetarStatus()
    resetarConsulta()
    setModalAberto(true)
  }

  function abrirModalEdicao(cliente: Cliente) {
    if (!podeEditarAprovado && cliente.statusAprovacao &&
        cliente.statusAprovacao !== 'pendente_aprovacao' &&
        cliente.statusAprovacao !== 'reprovado') {
      setMensagemDeErro('Cadastro não pode ser editado neste status.')
      return
    }
    const f = clienteParaForm(cliente)
    setClienteEraPf(f.tipo === 'PF')
    setForm(f)
    setFormInicial(clonarFormulario(f))
    setModoEdicao(true)
    setModoVisualizacao(false)
    setIdEmEdicao(cliente.id)
    setAbaAtiva('identificacao')
    setMensagemDeErro('')
    setErroSalvar('')
    setCamposTocados(new Set())
    setAvisoDuplicidade(null)
    setAbasVisitadas(new Set(['identificacao']))
    setErrosDaAbaAtual([])
    resetarStatus()
    resetarConsulta()
    setModalAberto(true)
  }

  function abrirModalVisualizacao(cliente: Cliente) {
    const f = clienteParaForm(cliente)
    setForm(f)
    setFormInicial(clonarFormulario(f))
    setModoEdicao(false)
    setModoVisualizacao(true)
    setIdEmEdicao(cliente.id)
    setAbaAtiva('identificacao')
    setMensagemDeErro('')
    setErroSalvar('')
    setCamposTocados(new Set())
    setAvisoDuplicidade(null)
    setAbasVisitadas(new Set(['identificacao', 'contato', 'endereco']))
    setErrosDaAbaAtual([])
    resetarStatus()
    resetarConsulta()
    setModalAberto(true)
  }

  function alternarParaEdicao() {
    if (!podeEditar) return
    const cliente = listaDeClientes.find((c) => c.id === idEmEdicao)
    if (cliente && !clientePermiteEdicao(cliente)) {
      setMensagemDeErro('Cadastro não pode ser editado neste status.')
      return
    }
    setModoVisualizacao(false)
    setModoEdicao(true)
    setFormInicial(clonarFormulario(form))
    setErrosDaAbaAtual([])
    resetarConsulta()
  }

  const fecharModal = useCallback(() => {
    setModalAberto(false)
    setModoVisualizacao(false)
    setMensagemDeErro('')
    setErroSalvar('')
    setCamposTocados(new Set())
    setAvisoDuplicidade(null)
    setAbasVisitadas(new Set(['identificacao']))
    setErrosDaAbaAtual([])
    resetarStatus()
    resetarConsulta()
  }, [resetarStatus, resetarConsulta])

  const { solicitarFechar, dialogoConfirmacao } = useConfirmarSaida(
    form,
    formInicial,
    fecharModal
  )

  function aoMudarAba(id: string) {
    if (!abaPermitida(id)) return
    setErrosDaAbaAtual([])
    setAbaAtiva(id)
  }

  function aoAvancar() {
    if (modoVisualizacao) {
      setErrosDaAbaAtual([])
      const proxima = proximaAba(abaAtiva)
      setAbaAtiva(proxima)
      return
    }

    if (abaAtiva === 'identificacao' && documentoDuplicado) {
      tocarCamposDaAba('identificacao')
      setErrosDaAbaAtual([avisoDuplicidade?.mensagem ?? 'Documento já cadastrado'])
      return
    }

    const ok = validarAba(abaAtiva)
    if (!ok) {
      tocarCamposDaAba(abaAtiva)
      setErrosDaAbaAtual(gerarPendenciasDaAba(abaAtiva, form))
      return
    }

    setErrosDaAbaAtual([])
    const proxima = proximaAba(abaAtiva)
    setAbasVisitadas((anterior) => new Set([...anterior, proxima]))
    setAbaAtiva(proxima)
    if (proxima === 'endereco') {
      setRecemChegouAoEndereco(true)
      setTimeout(() => setRecemChegouAoEndereco(false), 400)
    }
  }

  function aoVoltar() {
    setErrosDaAbaAtual([])
    setAbaAtiva(abaAnterior(abaAtiva))
  }

  // ─── Campo documento unificado ────────────────────────────────────────────

  function camposAoTrocarTipo(novoTipo: 'PF' | 'PJ') {
    return {
      rg: '',
      dataNascimento: '',
      nomeFantasia: '',
      cnaes: [],
      dataFundacao: '',
      ie: '',
      im: '',
      suframa: '',
      simplesNacional: false,
      observacaoNF: '',
      aceitaNFe55: novoTipo === 'PJ',
    }
  }

  function aoMudarTipo(novoTipo: 'PF' | 'PJ') {
    setForm((f) => {
      const nums =
        f.tipo === 'PF' ? normalizarCpf(f.documento) : normalizarCnpj(f.documento)
      const documento = nums ? mascaraPorTipo(nums, novoTipo) : ''
      return {
        ...f,
        tipo: novoTipo,
        documento,
        ...(f.tipo !== novoTipo ? camposAoTrocarTipo(novoTipo) : {}),
      }
    })
    setAvisoDuplicidade(null)
  }

  function aoMudarDocumento(valor: string) {
    tocarCampo('documento')
    limparErroConsulta()
    setForm((f) => ({
      ...f,
      documento: mascaraPorTipo(valor, f.tipo),
    }))
    setAvisoDuplicidade(null)
  }

  // ─── CEP ──────────────────────────────────────────────────────────────────

  async function buscarCep(cep: string) {
    const nums = cep.replace(/\D/g, '')
    if (nums.length !== 8) return
    try {
      const res = await fetch(`https://viacep.com.br/ws/${nums}/json/`)
      const dados = await res.json()
      if (!dados.erro) {
        setForm((f) => ({
          ...f,
          logradouro: dados.logradouro ? paraCaixaAlta(dados.logradouro) : f.logradouro,
          bairro: dados.bairro ? paraCaixaAlta(dados.bairro) : f.bairro,
          cidade: dados.localidade ? paraCaixaAlta(dados.localidade) : f.cidade,
          estado: dados.uf || f.estado,
          codigoIbge: dados.ibge || f.codigoIbge,
        }))
      }
    } catch {
      // ignora erro de CEP
    }
  }

  // ─── Montar corpo da requisição ───────────────────────────────────────────

  function montarCorpo() {
    const nums =
      form.tipo === 'PF' ? normalizarCpf(form.documento) : normalizarCnpj(form.documento)
    const base = {
      tipo: form.tipo,
      nome: form.nome,
      aceitaNFe55: form.tipo === 'PJ' ? true : form.aceitaNFe55,
      email: form.email || undefined,
      telefone: form.telefone || undefined,
      celularWhatsapp: form.celularWhatsapp,
      cep: form.cep || undefined,
      logradouro: form.logradouro || undefined,
      numero: form.numero || undefined,
      complemento: form.complemento || undefined,
      bairro: form.bairro || undefined,
      cidade: form.cidade || undefined,
      estado: form.estado || undefined,
      codigoIbge: form.codigoIbge || undefined,
      indicadorIe: form.indicadorIe || '9',
      observacoes: form.observacoes || undefined,
      calculaComissao: form.calculaComissao,
      linkCartaoAutorizado: form.linkCartaoAutorizado,
      linkCartaoFinais: normalizarFinaisDeCartao(form.linkCartaoFinais),
    }

    // Se há contatos/endereços dinâmicos, enviá-los; senão, campos achatados como fallback
    const contatosPayload =
      form.contatos.length > 0
        ? { contatos: form.contatos.filter((c) => c.valor.trim()) }
        : {
            email: form.email || undefined,
            telefone: form.telefone || undefined,
            celularWhatsapp: form.celularWhatsapp,
          }

    const enderecosPayload =
      form.enderecos.length > 0
        ? {
            enderecos: form.enderecos.map((e) => ({
              ...e,
              cep: e.cep.replace(/\D/g, '') || undefined,
            })),
          }
        : {
            cep: form.cep || undefined,
            logradouro: form.logradouro || undefined,
            numero: form.numero || undefined,
            complemento: form.complemento || undefined,
            bairro: form.bairro || undefined,
            cidade: form.cidade || undefined,
            estado: form.estado || undefined,
            codigoIbge: form.codigoIbge || undefined,
          }

    if (form.tipo === 'PF') {
      return {
        ...base,
        ...contatosPayload,
        ...enderecosPayload,
        cpf: nums,
        rg: form.rg || undefined,
        dataNascimento: form.dataNascimento || undefined,
      }
    }

    return {
      ...base,
      ...contatosPayload,
      ...enderecosPayload,
      cnpj: nums,
      nomeFantasia: form.nomeFantasia || undefined,
      cnaes: form.cnaes.length ? form.cnaes : undefined,
      dataFundacao: form.dataFundacao || undefined,
      ie: form.ieIsento ? 'ISENTO' : (form.ie || undefined),
      im: form.im || undefined,
      suframa: form.suframa || undefined,
      simplesNacional: form.simplesNacional,
      observacaoNF: form.observacaoNF || undefined,
    }
  }

  // ─── Salvar ───────────────────────────────────────────────────────────────

  async function aoSalvar(evento: FormEvent) {
    evento.preventDefault()
    setErroSalvar('')
    if (!permiteCadastroPf && form.tipo === 'PF' && !clienteEraPf) {
      setErroSalvar(MENSAGEM_CADASTRO_PF_BLOQUEADO)
      return
    }

    if (!formularioValido) {
      validarTodasAsAbas()
      const abaComErro = irParaAbaComErro()
      if (abaComErro) {
        setAbaAtiva(abaComErro)
        tocarCamposDaAba(abaComErro)
        setErrosDaAbaAtual(gerarPendenciasDaAba(abaComErro, form))
      }
      return
    }

    setSalvando(true)
    try {
      const corpo = montarCorpo()
      if (modoEdicao) {
        await clienteHttp.put(`/clientes/${idEmEdicao}`, corpo)
        setMensagemDeSucesso('Cliente atualizado!')
      } else {
        const { data } = await clienteHttp.post<{ statusAprovacao?: string }>('/clientes', corpo)
        setMensagemDeSucesso(
          data?.statusAprovacao === 'pendente_aprovacao'
            ? 'Cadastro enviado para aprovação! Pessoa jurídica só compra depois de aprovada.'
            : 'Cliente cadastrado e aprovado automaticamente (pessoa física).'
        )
      }
      fecharModal()
      await carregarClientes()
    } catch (erro) {
      const msg = extrairErro(erro, 'Erro ao salvar cliente')
      if (/documento|cpf|cnpj|duplicad/i.test(msg)) {
        tocarCampo('documento')
        setAvisoDuplicidade({ tipo: 'cliente_existente', mensagem: msg })
      } else {
        setErroSalvar(msg)
      }
    } finally {
      setSalvando(false)
    }
  }

  async function alternarStatus(cliente: Cliente, opcoes?: { fecharModalApos?: boolean }) {
    setMensagemDeErro('')
    setMensagemDeSucesso('')
    setAlterandoStatus(cliente.id)
    try {
      await clienteHttp.patch(`/clientes/${cliente.id}/ativo`, {
        ativo: !cliente.ativo,
      })
      setMensagemDeSucesso(cliente.ativo ? 'Cliente desativado.' : 'Cliente reativado.')
      await carregarClientes()
      if (opcoes?.fecharModalApos) fecharModal()
    } catch (erro) {
      setMensagemDeErro(extrairErro(erro, 'Erro ao alterar status'))
    } finally {
      setAlterandoStatus(null)
    }
  }

  const clienteEmVisualizacao = listaDeClientes.find((c) => c.id === idEmEdicao)
  const podeEditarClienteEmVisualizacao =
    !!clienteEmVisualizacao &&
    podeEditar &&
    clientePermiteEdicao(clienteEmVisualizacao)

  // Banner de pendências no modal — recalculado a cada mudança no form
  const pendenciasDoForm = useMemo(
    () => (modalAberto ? gerarPendenciasDoForm(form) : []),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [form, modalAberto]
  )

  // Bloqueia qualquer interação durante operações assíncronas
  const qualquerOperacaoAtiva = salvando || verificandoDocumento || carregandoBrasilApi

  useRegistrarAtalhos(
    {
      buscar: () => refBusca.current?.focus(),
      novo: abrirModalNovo,
      atualizar: carregarClientes,
      salvar: () => submeterFormularioPorId('form-cliente'),
      cancelar: solicitarFechar,
    },
    {
      buscar: !modalAberto,
      novo: podeCriar && !modalAberto,
      atualizar: !modalAberto && !carregandoLista,
      salvar:
        modalAberto &&
        abaAtiva === 'endereco' &&
        formularioValido &&
        !qualquerOperacaoAtiva &&
        !modoVisualizacao,
      cancelar: modalAberto && !qualquerOperacaoAtiva,
    }
  )

  const clientesFiltrados = useMemo(() => {
    const porBusca = filtrarCadastroPessoa(listaDeClientes, busca)
    return porBusca.filter((c) => {
      const status = c.statusAprovacao ?? 'ativo'
      const matchStatus =
        filtroStatus === 'todos' ||
        (filtroStatus === 'ativo' && status === 'ativo') ||
        status === filtroStatus
      return matchStatus
    })
  }, [listaDeClientes, busca, filtroStatus])

  const listaExibida = useMemo(
    () =>
      ordenarLista(clientesFiltrados, ordenacao, (cliente, coluna) => {
        switch (coluna) {
          case 'codigo':
            return cliente.codigo ?? 0
          case 'tipo':
            return cliente.tipo
          case 'nome':
            return cliente.nome
          case 'nomeFantasia':
            return cliente.nomeFantasia ?? ''
          case 'documento':
            return cliente.tipo === 'PF' ? (cliente.cpf ?? '') : (cliente.cnpj ?? '')
          case 'estado':
            return cliente.estado ?? ''
          case 'aprovacao':
            return rotuloCurtoStatusAprovacao(cliente.statusAprovacao)
          case 'status':
            return cliente.ativo ? 'Ativo' : 'Inativo'
          case 'cadastro':
            return calcularStatusCadastro(cliente).completo ? 1 : 0
        }
      }),
    [clientesFiltrados, ordenacao]
  )

  // ─── Render ───────────────────────────────────────────────────────────────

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

      {/* ── Modal ──────────────────────────────────────────────────────────── */}
      <Modal
        aberto={modalAberto}
        aoFechar={solicitarFechar}
        titulo={
          modoVisualizacao
            ? `Visualizar cliente: ${form.nome || 'cliente'}`
            : modoEdicao
              ? `Editar: ${form.nome || 'cliente'}`
              : 'Novo cliente'
        }
        descricao={
          modoVisualizacao
            ? 'Consulta dos dados cadastrados (somente leitura)'
            : modoEdicao
              ? 'Edite os dados e clique em Salvar'
              : 'Preencha os dados para cadastrar um cliente'
        }
        largura="2xl"
        manterPosicao={!modoVisualizacao}
        alturaMinimaConteudo={!modoVisualizacao ? 'min-h-[420px]' : undefined}
        rodape={
          modoVisualizacao ? (
            <RodapeModalVisualizacao
              aoFechar={fecharModal}
              aoAnterior={aoVoltar}
              aoProximo={aoAvancar}
              mostrarAnterior={abaAtiva !== 'identificacao'}
              mostrarProximo={abaAtiva !== 'endereco'}
              rotuloProximo={
                abaAtiva === 'identificacao' ? 'Próximo: Contato' : 'Próximo: Endereço'
              }
              aoEditar={alternarParaEdicao}
              podeEditar={podeEditarClienteEmVisualizacao}
              aoAlternarStatus={() => {
                if (clienteEmVisualizacao) {
                  void alternarStatus(clienteEmVisualizacao, { fecharModalApos: true })
                }
              }}
              podeDesativar={podeDesativar}
              registroAtivo={clienteEmVisualizacao?.ativo ?? true}
              carregandoStatus={!!clienteEmVisualizacao && alterandoStatus === clienteEmVisualizacao.id}
            />
          ) : (
            <RodapeModalFormulario
              formId="form-cliente"
              rotuloSalvar={modoEdicao ? 'Salvar' : rotuloCadastrarCliente(form.tipo)}
              salvando={salvando}
              podeSalvar={
                formularioValido &&
                !(abaAtiva === 'endereco' && recemChegouAoEndereco)
              }
              titleSalvar={tituloComAtalho(
                modoEdicao ? 'Salvar' : rotuloCadastrarCliente(form.tipo),
                teclaSalvar
              )}
              aoAnterior={aoVoltar}
              mostrarAnterior={abaAtiva !== 'identificacao'}
              aoProximo={aoAvancar}
              mostrarProximo={abaAtiva !== 'endereco'}
              rotuloProximo={
                abaAtiva === 'identificacao' ? 'Próximo: Contato' : 'Próximo: Endereço'
              }
              podeProximo={etapaAtualLiberada}
              desabilitado={qualquerOperacaoAtiva}
            />
          )
        }
      >
        {/* Banner de pendências — só no modo edição, desaparece ao preencher */}
        {modoEdicao && !modoVisualizacao && pendenciasDoForm.length > 0 && (
          <div className="mb-4 rounded-md border border-amber-400/30 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-700 dark:text-amber-400">
            <p className="mb-1.5 font-medium">
              ⚠ Cadastro incompleto — este cliente não pode ser usado em vendas ou NF-e:
            </p>
            <ul className="space-y-0.5 text-xs">
              {pendenciasDoForm.map((p, i) => (
                <li key={i} className="flex items-start gap-1">
                  <span className="mt-0.5 shrink-0">•</span>
                  <span>{p}</span>
                </li>
              ))}
            </ul>
          </div>
        )}

        {modoEdicao || modoVisualizacao ? <AvisoPessoaCompartilhada documento={form.documento} papelAtual="cliente" /> : null}
        {!modoVisualizacao && avisoDuplicidade && (
          <div
            className={`mb-4 flex items-start justify-between gap-3 rounded-md px-3 py-2 text-sm ${
              avisoDuplicidade.tipo === 'cliente_existente'
                ? 'bg-destructive/10 text-destructive'
                : 'bg-amber-500/10 text-amber-700 dark:text-amber-400'
            }`}
          >
            <span>{avisoDuplicidade.mensagem}</span>
            {avisoDuplicidade.tipo === 'cliente_existente' && avisoDuplicidade.clienteId && (
              <button
                type="button"
                className="shrink-0 text-xs underline"
                onClick={() => {
                  const c = listaDeClientes.find((x) => x.id === avisoDuplicidade.clienteId)
                  if (c) {
                    fecharModal()
                    setTimeout(() => abrirModalEdicao(c), 50)
                  }
                }}
              >
                Editar cliente
              </button>
            )}
          </div>
        )}

        {!modoVisualizacao && (
          <IndicadorEtapasModal
            etapas={etapasModalCliente}
            etapaAtiva={abaAtiva}
            className="mb-4"
          />
        )}

        {!modoVisualizacao && (errosDaAbaAtual.length > 0 || erroSalvar) && (
          <div className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erroSalvar ? (
              <p>{erroSalvar}</p>
            ) : (
              <ul className="space-y-0.5">
                {errosDaAbaAtual.map((erro, i) => (
                  <li key={i} className="flex items-start gap-1">
                    <span className="mt-0.5 shrink-0">•</span>
                    <span>{erro}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {!modoVisualizacao &&
          !etapaAtualLiberada &&
          abaAtiva !== 'endereco' &&
          errosDaAbaAtual.length === 0 && (
            <p className="mb-4 text-xs text-muted-foreground">
              Preencha os campos obrigatórios desta etapa para continuar
            </p>
          )}

        <Abas
          abas={abasComStatus}
          abaAtiva={abaAtiva}
          aoMudar={aoMudarAba}
          abaDesabilitada={(id) => !abaPermitida(id)}
          className="mb-5"
        />

        <form
          id="form-cliente"
          onSubmit={aoSalvar}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && e.target instanceof HTMLInputElement) {
              e.preventDefault()
            }
          }}
        >
          <fieldset disabled={somenteLeitura} className="m-0 min-w-0 border-0 p-0">
          <div key={abaAtiva} className="transition-opacity duration-150">
          {/* ── Aba 1: Identificação ──────────────────────────────────────── */}
          {abaAtiva === 'identificacao' && (
            <div className="space-y-5">
              {/* Código do cliente: dado pelo sistema, nunca editável. */}
              <div className="space-y-1.5">
                <Label htmlFor="cliente-codigo">Código do cliente</Label>
                <input
                  id="cliente-codigo"
                  name="cliente-codigo"
                  readOnly
                  aria-readonly="true"
                  aria-describedby="cliente-codigo-ajuda"
                  value={idEmEdicao ? String(clienteEmVisualizacao?.codigo ?? '') : ''}
                  placeholder={idEmEdicao ? 'Sem código' : 'Gerado ao salvar'}
                  className="h-9 w-40 rounded-md border border-border bg-muted/50 px-3 font-mono text-sm text-muted-foreground"
                />
                <p id="cliente-codigo-ajuda" className="text-xs text-muted-foreground">
                  {idEmEdicao
                    ? 'Número dado pelo sistema, pela ordem de cadastro. Não pode ser alterado.'
                    : 'O sistema dá o próximo número da sequência quando o cadastro é salvo. Não pode ser alterado.'}
                </p>
              </div>
              {/* Toggle PF/PJ (manual override) */}
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={qualquerOperacaoAtiva || (!permiteCadastroPf && !clienteEraPf)}
                  aria-describedby={!permiteCadastroPf && !clienteEraPf ? 'aviso-cadastro-pf-bloqueado' : undefined}
                  onClick={() => {
                    aoMudarTipo('PF')
                  }}
                  className={`flex-1 rounded-md border py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                    form.tipo === 'PF'
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-transparent text-muted-foreground hover:bg-muted/50'
                  }`}
                >
                  Pessoa Física (CPF)
                </button>
                <button
                  type="button"
                  disabled={qualquerOperacaoAtiva}
                  onClick={() => {
                    aoMudarTipo('PJ')
                  }}
                  className={`flex-1 rounded-md border py-2 text-sm font-medium transition-colors disabled:opacity-50 ${
                    form.tipo === 'PJ'
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-transparent text-muted-foreground hover:bg-muted/50'
                  }`}
                >
                  Pessoa Jurídica (CNPJ)
                </button>
              </div>
              {!permiteCadastroPf && !clienteEraPf && (
                <p id="aviso-cadastro-pf-bloqueado" className="text-sm text-muted-foreground">
                  Pessoa Física desativada: os Parâmetros de vendas não permitem vender para PF, então o cadastro só aceita CNPJ.
                </p>
              )}
              {!permiteCadastroPf && form.tipo === 'PF' && !clienteEraPf && (
                <p role="alert" className="text-sm text-destructive">{MENSAGEM_CADASTRO_PF_BLOQUEADO}</p>
              )}

              <Separator />

              {/* Campo documento unificado */}
              <div className="space-y-1.5">
                <label className="text-sm font-semibold leading-none">
                  {form.tipo === 'PF' ? 'CPF' : 'CNPJ'}
                  <span className="ml-0.5 text-destructive">*</span>
                </label>
                <div className="relative">
                  <input
                    className={cn(
                      classesCampo,
                      erroDocumentoVisivel() && 'border-destructive'
                    )}
                    type="text"
                    value={form.documento}
                    onChange={(e) => aoMudarDocumento(e.target.value)}
                    onBlur={aoSairDocumento}
                    placeholder={form.tipo === 'PF' ? '000.000.000-00' : '00.000.000/0000-00'}
                    maxLength={form.tipo === 'PF' ? 14 : 18}
                    disabled={modoEdicao || somenteLeitura}
                    aria-invalid={!!erroDocumentoVisivel()}
                  />
                  {(verificandoDocumento || carregandoBrasilApi) && (
                    <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">
                      {carregandoBrasilApi ? 'Buscando na Receita...' : 'Verificando...'}
                    </span>
                  )}
                </div>
                {erroDocumentoVisivel() && (
                  <p className="text-sm text-destructive">{erroDocumentoVisivel()}</p>
                )}
                {modoEdicao && !erroDocumentoVisivel() && (
                  <p className="text-xs text-muted-foreground">
                    CPF/CNPJ não pode ser alterado após o cadastro.
                  </p>
                )}
              </div>

              {/* Pessoa Física */}
              {form.tipo === 'PF' && (
                <div className="space-y-4">
                  <CampoInput
                    rotulo="Nome completo"
                    valor={form.nome}
                    aoMudar={(v) => {
                      tocarCampo('nome')
                      set('nome', v)
                    }}
                    placeholder="Nome como no documento"
                    obrigatorio
                    mensagemDeErro={erroVisivel('nome')}
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <CampoInput
                      rotulo="RG"
                      valor={form.rg}
                      aoMudar={(v) => set('rg', v)}
                      placeholder="Número do RG"
                      maxLength={20}
                    />
                    <CampoInput
                      rotulo="Data de nascimento"
                      valor={form.dataNascimento}
                      aoMudar={(v) => set('dataNascimento', v)}
                      tipo="date"
                    />
                  </div>
                  <CampoSelect
                    rotulo="Indicador IE (NF-e)"
                    valor={form.indicadorIe}
                    aoMudar={(v) => set('indicadorIe', v)}
                    opcoes={INDICADORES_IE}
                    obrigatorio
                  />
                  <CampoCheckbox
                    rotulo="Exige NF-e modelo 55"
                    valor={form.aceitaNFe55}
                    aoMudar={(v) => set('aceitaNFe55', v)}
                    ajuda="Emissão de nota fiscal eletrônica para este cliente"
                  />
                </div>
              )}

              {/* Pessoa Jurídica */}
              {form.tipo === 'PJ' && (
                <div className="space-y-4">
                  <CampoInput
                    rotulo="Razão social"
                    valor={form.nome}
                    aoMudar={(v) => {
                      tocarCampo('nome')
                      set('nome', v)
                    }}
                    placeholder="Razão social completa"
                    obrigatorio
                    mensagemDeErro={erroVisivel('nome')}
                  />
                  <CampoInput
                    rotulo="Nome fantasia"
                    valor={form.nomeFantasia}
                    aoMudar={(v) => set('nomeFantasia', v)}
                    placeholder="Nome comercial (opcional)"
                  />
                  <div className="grid gap-4 sm:grid-cols-2">
                    <CampoInscricaoEstadual
                      ie={form.ie}
                      ieIsento={form.ieIsento}
                      aoMudarIe={(v) => set('ie', v)}
                      aoMudarIsento={(v) => {
                        setForm((f) => ({
                          ...f,
                          ieIsento: v,
                          ie: v ? '' : f.ie,
                          indicadorIe: v ? '2' : (f.indicadorIe === '2' ? '9' : f.indicadorIe),
                        }))
                      }}
                    />
                    <CampoInput
                      rotulo="Inscrição Municipal (IM)"
                      valor={form.im}
                      aoMudar={(v) => set('im', v)}
                      placeholder="Para prestadores de serviço"
                      maxLength={30}
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <CampoInput
                      rotulo="SUFRAMA"
                      valor={form.suframa}
                      aoMudar={(v) => { tocarCampo('suframa'); set('suframa', v) }}
                      onBlur={() => tocarCampo('suframa')}
                      placeholder="Zona Franca de Manaus"
                      maxLength={9}
                      ajuda={erroVisivel('suframa') ? undefined : 'Apenas para clientes na Zona Franca'}
                      mensagemDeErro={erroVisivel('suframa')}
                    />
                    <CampoSelect
                      rotulo="Indicador IE (NF-e)"
                      valor={form.indicadorIe}
                      aoMudar={(v) => set('indicadorIe', v)}
                      opcoes={INDICADORES_IE}
                      obrigatorio
                    />
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <CampoInput
                      rotulo="Data de fundação"
                      valor={form.dataFundacao}
                      aoMudar={(v) => set('dataFundacao', v)}
                      tipo="date"
                    />
                  </div>
                  <ListaCnaes cnaes={form.cnaes} />
                  <div className="flex flex-wrap gap-4">
                    <CampoCheckbox
                      rotulo="Simples Nacional"
                      valor={form.simplesNacional}
                      aoMudar={(v) => set('simplesNacional', v)}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-sm font-semibold leading-none">
                      Observação na NF
                    </label>
                    <textarea
                      className={cn(classesCampoBase, 'min-h-[70px] resize-y py-2')}
                      value={form.observacaoNF}
                      onChange={(e) => set('observacaoNF', e.target.value)}
                      placeholder="Texto que aparece na nota fiscal deste cliente..."
                      maxLength={500}
                      rows={2}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ── Aba 2: Contato ────────────────────────────────────────────── */}
          {abaAtiva === 'contato' && (
            <div className="space-y-4">
              {travaContato && (
                <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                  Seu acesso não permite alterar os contatos deste cliente. Os dados aparecem só para consulta.
                </p>
              )}
              <fieldset disabled={travaContato} className="m-0 min-w-0 space-y-4 border-0 p-0">
              {form.contatos.length > 0 ? (
                <ListaContatos
                  contatos={form.contatos}
                  aoMudar={(v) => {
                    tocarCampo('contatos')
                    set('contatos', v)
                  }}
                  mensagemDeErro={erroVisivel('contatos')}
                  disabled={somenteLeitura}
                />
              ) : (
                <>
                  <InputPadrao
                    rotulo="Email"
                    type="email"
                    value={form.email}
                    onChange={(e) => {
                      tocarCampo('email')
                      set('email', e.target.value)
                    }}
                    onBlur={() => tocarCampo('email')}
                    placeholder="cliente@email.com.br"
                    mensagemDeErro={erroVisivel('email')}
                  />
                  <CampoInput
                    rotulo="Telefone"
                    valor={form.telefone}
                    aoMudar={(v) => {
                      tocarCampo('telefone')
                      set('telefone', mascaraTelefone(v))
                    }}
                    onBlur={() => tocarCampo('telefone')}
                    placeholder="(00) 0000-0000 ou (00) 00000-0000"
                    maxLength={15}
                    mensagemDeErro={erroVisivel('telefone')}
                  />
                  <CampoCheckbox
                    rotulo="Telefone com WhatsApp"
                    valor={form.celularWhatsapp}
                    aoMudar={(v) => set('celularWhatsapp', v)}
                  />
                </>
              )}

              {!somenteLeitura && (
                <button
                  type="button"
                  onClick={() => {
                    if (form.contatos.length > 0) {
                      set('contatos', [])
                    } else {
                      // Migrar campos simples para array
                      const inicial: ContatoForm[] = []
                      if (form.email) inicial.push({ tipo: 'email', valor: form.email, descricao: '', whatsapp: false, principal: true })
                      if (form.telefone) inicial.push({ tipo: 'telefone', valor: form.telefone, descricao: '', whatsapp: form.celularWhatsapp, principal: true })
                      set('contatos', inicial.length > 0 ? inicial : [{ tipo: 'email', valor: '', descricao: '', whatsapp: false, principal: true }])
                    }
                  }}
                  className="text-xs text-primary underline"
                >
                  {form.contatos.length > 0 ? '← Modo simples' : '+ Múltiplos contatos'}
                </button>
              )}
              </fieldset>

              <div className="flex items-start gap-2 rounded-md border border-border p-3">
                <input
                  id="cliente-calcula-comissao"
                  name="calculaComissao"
                  type="checkbox"
                  checked={form.calculaComissao}
                  onChange={(e) => set('calculaComissao', e.target.checked)}
                  disabled={travaComissao}
                  title={travaComissao ? 'Seu acesso não permite alterar' : undefined}
                  className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                />
                <label htmlFor="cliente-calcula-comissao" className="cursor-pointer text-sm">
                  <span className="font-medium">Calcula comissão sobre este cliente?</span>
                  <span className="block text-xs text-muted-foreground">
                    {form.calculaComissao
                      ? 'Sim: as vendas para este cliente pagam comissão pelas regras de Pessoas › Salários.'
                      : 'Não: as vendas para este cliente não pagam comissão a nenhum vendedor.'}
                  </span>
                  {travaComissao && (
                    <span className="block text-xs text-muted-foreground">
                      {idEmEdicao
                        ? 'Seu cargo não tem liberação para alterar a comissão do cliente (Pessoas › Cargos › Clientes).'
                        : 'Seu cargo não tem liberação para alterar a comissão do cliente: o cliente novo fica no padrão.'}
                    </span>
                  )}
                </label>
              </div>

              <fieldset disabled={travaLinkCartao} className="m-0 min-w-0 space-y-3 rounded-md border border-border p-3">
                <legend className="px-1 text-sm font-semibold">Pagamento por link de cartão</legend>
                <div className="flex items-start gap-2">
                  <input
                    id="cliente-link-cartao-autorizado"
                    name="linkCartaoAutorizado"
                    type="checkbox"
                    checked={form.linkCartaoAutorizado}
                    onChange={(e) => set('linkCartaoAutorizado', e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-input accent-primary"
                  />
                  <label htmlFor="cliente-link-cartao-autorizado" className="cursor-pointer text-sm">
                    <span className="font-medium">Cliente autorizado a pagar por link de cartão de crédito</span>
                    <span className="block text-xs text-muted-foreground">
                      {form.linkCartaoAutorizado
                        ? 'Sim: o vendedor pode gerar o link no orçamento deste cliente.'
                        : 'Não: o vendedor não consegue gerar link de cartão para este cliente.'}
                    </span>
                  </label>
                </div>
                <div className="space-y-1">
                  <label htmlFor="cliente-link-cartao-finais" className="text-sm font-semibold leading-none">
                    Finais dos cartões autorizados (4 últimos dígitos)
                  </label>
                  <input
                    id="cliente-link-cartao-finais"
                    name="linkCartaoFinais"
                    type="text"
                    inputMode="numeric"
                    className={classesCampoBase}
                    value={form.linkCartaoFinais}
                    onChange={(e) => set('linkCartaoFinais', e.target.value)}
                    placeholder="Ex.: 1234, 5678"
                    maxLength={120}
                    aria-describedby="cliente-link-cartao-finais-ajuda"
                  />
                  <p id="cliente-link-cartao-finais-ajuda" className="text-xs text-muted-foreground">
                    Separe por vírgula. Quando a configuração exige cartão cadastrado, o link só cobra de um cartão com um destes finais. O
                    sistema guarda só os 4 últimos dígitos, nunca o número inteiro.
                  </p>
                  {finaisInvalidos.length ? (
                    <p role="alert" className="text-xs text-destructive">
                      Não é um final de 4 dígitos e será ignorado: {finaisInvalidos.join(', ')}
                    </p>
                  ) : null}
                </div>
                {travaLinkCartao ? (
                  <p className="text-xs text-muted-foreground">Seu cargo não tem liberação para autorizar link de cartão (Pessoas › Cargos › Clientes).</p>
                ) : null}
              </fieldset>

              <div className="space-y-1">
                <label htmlFor="cliente-observacoes" className="text-sm font-semibold leading-none">Observações</label>
                <textarea
                  id="cliente-observacoes"
                  name="observacoes"
                  className={cn(classesCampoBase, 'min-h-[80px] resize-y py-2')}
                  value={form.observacoes}
                  onChange={(e) => set('observacoes', e.target.value)}
                  placeholder="Informações adicionais sobre o cliente..."
                  maxLength={500}
                  rows={3}
                />
              </div>
            </div>
          )}

          {/* ── Aba 3: Endereço ───────────────────────────────────────────── */}
          {abaAtiva === 'endereco' && (
            <fieldset disabled={travaEndereco} className="m-0 min-w-0 space-y-4 border-0 p-0">
              {travaEndereco && (
                <p className="rounded-md border border-border bg-muted/40 p-2 text-sm text-muted-foreground" role="status">
                  Seu acesso não permite alterar os endereços deste cliente. Os dados aparecem só para consulta.
                </p>
              )}
              {form.enderecos.length > 0 ? (
                <ListaEnderecos
                  enderecos={form.enderecos}
                  aoMudar={(v) => {
                    tocarCampo('enderecos')
                    set('enderecos', v)
                  }}
                  mensagemDeErro={erroVisivel('enderecos')}
                  disabled={somenteLeitura}
                />
              ) : (
                <>
                  <div className="rounded-md border border-border bg-muted/30 px-3 py-2">
                    <p className="text-xs text-muted-foreground">
                      O endereço completo é <strong>obrigatório para emissão de NF-e</strong>.
                      Digite o CEP para preencher automaticamente.
                    </p>
                  </div>

                  {/* CEP primeiro (preenche o resto); rua, número e complemento na ordem do endereço; estado → cidade → código IBGE juntos. */}
                  <div className="grid items-start gap-4 sm:grid-cols-3">
                    <CampoInput
                      rotulo="CEP"
                      nome="cep"
                      valor={form.cep}
                      aoMudar={(v) => {
                        tocarCampo('cep')
                        set('cep', mascaraCep(v))
                      }}
                      onBlur={() => {
                        tocarCampo('cep')
                        buscarCep(form.cep)
                      }}
                      placeholder="00000-000"
                      maxLength={9}
                      mensagemDeErro={erroVisivel('cep')}
                    />
                    <div className="sm:col-span-2">
                      <CampoInput
                        rotulo="Bairro"
                        nome="bairro"
                        valor={form.bairro}
                        aoMudar={(v) => {
                          tocarCampo('bairro')
                          set('bairro', v)
                        }}
                        onBlur={() => tocarCampo('bairro')}
                        placeholder="Bairro"
                        maxLength={100}
                        mensagemDeErro={erroVisivel('bairro')}
                      />
                    </div>
                  </div>

                  <CampoInput
                    rotulo="Logradouro"
                    nome="logradouro"
                    valor={form.logradouro}
                    aoMudar={(v) => {
                      tocarCampo('logradouro')
                      set('logradouro', v)
                    }}
                    onBlur={() => tocarCampo('logradouro')}
                    placeholder="Rua, Avenida, Travessa..."
                    mensagemDeErro={erroVisivel('logradouro')}
                  />

                  <div className="grid items-start gap-4 sm:grid-cols-3">
                    <CampoInput
                      rotulo="Número"
                      nome="numero"
                      valor={form.numero}
                      aoMudar={(v) => {
                        tocarCampo('numero')
                        set('numero', v)
                      }}
                      onBlur={() => tocarCampo('numero')}
                      placeholder="123 ou S/N"
                      maxLength={20}
                      mensagemDeErro={erroVisivel('numero')}
                    />
                    <div className="sm:col-span-2">
                      <CampoInput
                        rotulo="Complemento"
                        nome="complemento"
                        valor={form.complemento}
                        aoMudar={(v) => set('complemento', v)}
                        placeholder="Sala, Apto, Bloco..."
                        maxLength={100}
                      />
                    </div>
                  </div>

                  <div className="grid items-start gap-4 sm:grid-cols-3">
                    <CampoSelect
                      rotulo="Estado (UF)"
                      tamanho="normal"
                      valor={form.estado}
                      aoMudar={(v) => {
                        tocarCampo('estado')
                        // A cidade é da lista do estado: trocou o estado, escolhe a cidade de novo.
                        setForm((f) => (v === f.estado ? f : { ...f, estado: v, cidade: '', codigoIbge: '' }))
                      }}
                      opcoes={ESTADOS_BR.map((uf) => ({ value: uf, label: uf }))}
                      mensagemDeErro={erroVisivel('estado')}
                    />
                    <SelectCidade
                      rotulo="Cidade"
                      uf={form.estado}
                      cidade={form.cidade}
                      codigoIbge={form.codigoIbge}
                      disabled={somenteLeitura}
                      aoEscolher={({ cidade, codigoIbge }) => {
                        tocarCampo('cidade')
                        setForm((f) => ({ ...f, cidade, codigoIbge }))
                      }}
                      mensagemDeErro={erroVisivel('cidade')}
                    />
                    <CampoInput
                      rotulo="Código IBGE do município"
                      nome="codigoIbge"
                      valor={form.codigoIbge}
                      aoMudar={() => undefined}
                      somenteLeitura
                      placeholder="Vem da cidade"
                      ajuda={erroVisivel('codigoIbge') ? undefined : 'Preenchido pela cidade escolhida.'}
                      mensagemDeErro={erroVisivel('codigoIbge')}
                    />
                  </div>
                </>
              )}

              {!somenteLeitura && (
                <button
                  type="button"
                  onClick={() => {
                    if (form.enderecos.length > 0) {
                      set('enderecos', [])
                    } else {
                      // Migrar campos simples para array
                      const principal: EnderecoForm = {
                        tipo: 'principal',
                        apelido: '',
                        cep: form.cep,
                        logradouro: form.logradouro,
                        numero: form.numero,
                        complemento: form.complemento,
                        bairro: form.bairro,
                        cidade: form.cidade,
                        estado: form.estado,
                        codigoIbge: form.codigoIbge,
                      }
                      set('enderecos', [principal])
                    }
                  }}
                  className="text-xs text-primary underline"
                >
                  {form.enderecos.length > 0 ? '← Modo simples' : '+ Múltiplos endereços'}
                </button>
              )}
            </fieldset>
          )}
          </div>
          </fieldset>
        </form>
      </Modal>

      {/* ── Tabela ─────────────────────────────────────────────────────────── */}
      <CardPadrao
        titulo="Clientes"
        descricao="Cadastro de clientes pessoa física e jurídica"
        acoes={
          <div className="flex flex-wrap gap-2">
            {podeAprovar && (
              <Link href="/clientes/aprovacao">
                <Button type="button" variant="outline" size="sm">
                  Aprovações pendentes
                </Button>
              </Link>
            )}
            {podeCriar && (
              <BotaoPrimario
                type="button"
                onClick={abrirModalNovo}
                title={tituloComAtalho('Novo cliente', teclaNovo)}
              >
                + Novo cliente
              </BotaoPrimario>
            )}
          </div>
        }
      >
        <div className="mb-3 flex flex-wrap gap-3">
          <CampoBuscaLista
            ref={refBusca}
            nomeCampo="busca-lista-clientes"
            className="max-w-xs"
            placeholder="Buscar por código, razão social, nome fantasia, CPF/CNPJ ou UF..."
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
          <Select
            className="h-9 w-auto"
            value={filtroStatus}
            onChange={(e) => setFiltroStatus(e.target.value)}
          >
            <option value="todos" className={classesOption}>Todos os status</option>
            <option value="pendente_aprovacao" className={classesOption}>Pendente de aprovação</option>
            <option value="reprovado" className={classesOption}>Reprovado</option>
            <option value="aguardando_assinatura" className={classesOption}>Aguardando assinatura</option>
            <option value="ativo" className={classesOption}>Ativo</option>
          </Select>
        </div>

        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[860px] text-sm">
            <colgroup>
              <col className="w-[4.5rem]" />
              <col className="w-[3rem]" />
              <col />
              <col />
              <col className="w-[9rem]" />
              <col className="w-[2.5rem]" />
              <col className="w-[6.5rem]" />
              <col className="w-[4.5rem]" />
              <col className="w-[5.5rem]" />
            </colgroup>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Código" coluna="codigo" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Tipo" coluna="tipo" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Razão social" coluna="nome" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Nome fantasia" coluna="nomeFantasia" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="CPF/CNPJ" coluna="documento" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="UF" coluna="estado" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Aprovação" coluna="aprovacao" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Status" coluna="status" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
                <CabecalhoColunaOrdenavel className="px-2 py-2" rotulo="Cadastro" coluna="cadastro" ordenacao={ordenacao} onOrdenar={alternarOrdenacao} />
              </tr>
            </thead>
            <tbody>
              {carregandoLista && (
                <>
                  {[1, 2, 3].map((i) => (
                    <tr key={i} className="border-b border-border">
                      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((j) => (
                        <td key={j} className="px-2 py-2">
                          <div className="h-4 animate-pulse rounded bg-muted" />
                        </td>
                      ))}
                    </tr>
                  ))}
                </>
              )}
              {!carregandoLista && listaExibida.length === 0 && (
                <tr>
                  <td
                    colSpan={9}
                    className="px-4 py-8 text-center text-sm text-muted-foreground"
                  >
                    {busca
                      ? 'Nenhum cliente encontrado para essa busca.'
                      : 'Nenhum cliente cadastrado ainda.'}
                  </td>
                </tr>
              )}
              {!carregandoLista && listaExibida.map((cliente) => {
                const statusCadastro = calcularStatusCadastro(cliente)
                const estaAlterandoEsseLine = alterandoStatus === cliente.id
                return (
                  <LinhaTabelaClicavel
                    key={cliente.id}
                    aoClicar={() => abrirModalVisualizacao(cliente)}
                    ariaLabel={`Visualizar cliente ${cliente.nome}`}
                    desabilitada={estaAlterandoEsseLine}
                  >
                    <td className="whitespace-nowrap px-2 py-2 text-right font-mono text-muted-foreground" data-codigo-cliente={cliente.codigo ?? ''}>
                      {cliente.codigo ?? '—'}
                    </td>
                    <td className="px-2 py-2">
                      <span
                        className={`inline-flex items-center rounded px-2 py-0.5 text-xs font-medium ${
                          cliente.tipo === 'PF'
                            ? 'bg-yellow-400/20 text-yellow-800 dark:text-yellow-300'
                            : 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                        }`}
                      >
                        {cliente.tipo}
                      </span>
                    </td>
                    <td
                      className="max-w-0 truncate whitespace-nowrap px-2 py-2 font-medium"
                      title={cliente.nome}
                    >
                      {cliente.nome}
                    </td>
                    <td
                      className="max-w-0 truncate whitespace-nowrap px-2 py-2 text-muted-foreground"
                      title={cliente.nomeFantasia || undefined}
                    >
                      {cliente.nomeFantasia || '—'}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 font-mono text-muted-foreground">
                      {formatarDocumentoTabela(cliente)}
                    </td>
                    <td className="whitespace-nowrap px-2 py-2 text-muted-foreground">
                      {cliente.estado || '—'}
                    </td>
                    <CelulaBadge>
                      <BadgeStatus
                        variante={varianteBadgeAprovacao(cliente.statusAprovacao)}
                        title={titleStatusAprovacao(
                          cliente.statusAprovacao,
                          cliente.motivoReprovacao
                        )}
                      >
                        {rotuloCurtoStatusAprovacao(cliente.statusAprovacao)}
                      </BadgeStatus>
                    </CelulaBadge>
                    <CelulaBadge>
                      <BadgeStatus variante={cliente.ativo ? 'ativo' : 'inativo'}>
                        {cliente.ativo ? 'Ativo' : 'Inativo'}
                      </BadgeStatus>
                    </CelulaBadge>
                    <CelulaBadge>
                      <BadgeCadastro
                        completo={statusCadastro.completo}
                        pendencias={statusCadastro.pendencias}
                      />
                    </CelulaBadge>
                  </LinhaTabelaClicavel>
                )
              })}
            </tbody>
          </table>
        </div>

        {listaDeClientes.length > 0 && (
          <p className="mt-2 text-xs text-muted-foreground">
            {clientesFiltrados.length} de {listaDeClientes.length} clientes
          </p>
        )}
      </CardPadrao>
    </div>
  )
}

export default function PaginaDeClientes() {
  return (
    <ProtegerRota chaveDaPagina="clientes">
      <ConteudoDaPaginaDeClientes />
    </ProtegerRota>
  )
}
