'use client'

import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Eye, EyeOff, Link2, Save, Settings2 } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { Label } from '@/components/ui/label'
import { cn } from '@/lib/utils'
import { BANCOS_INTEGRADOS, bancoBoleto, type CredencialBoleto, type ParametroBoletoListaItem } from '@/lib/parametros-boleto'

type ParametroBoletoDetalhe = {
  id: string
  nome: string
  ativo: boolean
  padrao: boolean
  valorMinimo: number | null
  valorMaximo: number | null
  prazoMedioMaximoDias: number | null
  permitirParcelamento: boolean
  quantidadeMaximaParcelas: number | null
  multaAtrasoPercentual: number | null
  jurosAtrasoPercentualDia: number | null
  permitirPagamentoAposVencimento: boolean
  diasMaximosAposVencimento: number | null
  negativarAutomaticamente: boolean
  diasParaNegativar: number | null
  banco: string | null
  ambiente: string | null
  tipoIntegracao: string | null
  urlApi: string | null
  clientId: string | null
  clientSecretMascarado: string | null
  clientSecretDefinido: boolean
  certificadoNome: string | null
  chaveNome?: string | null
  contaCorrente?: string | null
  contaRecebimentoId?: string | null
  contaId?: string | null
  contasEmConflito?: string[]
  pixChaveSugerida?: string | null
  testes?: TesteDoServico[] | null
  testadoEm?: string | null
  faltas?: string[]
  faltasConexao?: string[]
  pixAtivo?: boolean
  pixChave?: string | null
  pixDisponivel?: boolean
  pixFaltas?: string[]
  avisoAtivoEm?: string | null
  avisoEndereco?: string | null
  ultimoTesteEm: string | null
  ultimoTesteSucesso: boolean | null
  ultimoTesteMensagem: string | null
}

type TesteDoServico = { servico: string; nome: string; sucesso: boolean; mensagem: string }
type ContaDoSistema = { id: string; nome: string; ativo: boolean; numero: string }
type UsoDoBanco = 'pix' | 'boleto' | 'extrato'

const CLASSE_SELECT = 'flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm disabled:cursor-not-allowed disabled:opacity-60'

/**
 * Só os bancos que o sistema integra de verdade. Uma conexão antiga, salva com um banco sem
 * integração, continua mostrando o banco dela (para não trocar sozinha ao abrir).
 */
function opcoesDeBanco(atual: string) {
  const opcoes = BANCOS_INTEGRADOS.map((b) => ({ value: b.codigo, label: b.nome }))
  const antigo = bancoBoleto(atual)
  if (antigo && !antigo.integrado) opcoes.push({ value: antigo.codigo, label: `${antigo.nome} — sem integração (só boleto de teste)` })
  return opcoes
}

const OPCOES_AMBIENTE = [
  { value: 'producao', label: 'Produção' },
  { value: 'homologacao', label: 'Homologação' },
] as const

type Props = {
  registroId: string | null
  /** Os bancos já conectados: dizem quais serviços ainda estão sem banco. */
  conexoes: ParametroBoletoListaItem[]
  aoCancelar: () => void
  aoSalvo: () => void
  podeSalvar: boolean
}

function formatarDataHoraBr(iso: string | null | undefined): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

function lerArquivoComoBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const leitor = new FileReader()
    leitor.onload = () => {
      const resultado = leitor.result
      if (typeof resultado !== 'string') {
        reject(new Error('Leitura inválida'))
        return
      }
      resolve(resultado)
    }
    leitor.onerror = () => reject(leitor.error ?? new Error('Erro ao ler arquivo'))
    leitor.readAsDataURL(arquivo)
  })
}

export function FormularioParametrosBoleto({
  registroId,
  conexoes,
  aoCancelar,
  aoSalvo,
  podeSalvar,
}: Props) {
  const [carregando, setCarregando] = useState(Boolean(registroId))
  const [salvando, setSalvando] = useState(false)
  const [testando, setTestando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [testes, setTestes] = useState<TesteDoServico[]>([])
  // Conta do sistema e chave Pix: são do banco conectado, e os serviços usam as daqui.
  const [contas, setContas] = useState<ContaDoSistema[]>([])
  const [contaId, setContaId] = useState('')
  const [contaGravada, setContaGravada] = useState('')
  const [contasEmConflito, setContasEmConflito] = useState<string[]>([])
  const [pixChave, setPixChave] = useState('')
  const [chaveSugerida, setChaveSugerida] = useState('')
  // Banco novo: serviços que ainda estão sem banco já vêm marcados.
  const livres: Record<UsoDoBanco, boolean> = {
    pix: !conexoes.some((c) => c.pixAtivo),
    boleto: !conexoes.some((c) => c.padrao),
    extrato: true,
  }
  const [usarEm, setUsarEm] = useState<Record<UsoDoBanco, boolean>>(livres)

  const [nome, setNome] = useState('')
  const [ativo, setAtivo] = useState(true)
  // Conexão nova já começa no único banco integrado (hoje, o Inter).
  const [banco, setBanco] = useState(!registroId && BANCOS_INTEGRADOS.length === 1 ? BANCOS_INTEGRADOS[0].codigo : '')
  const [ambiente, setAmbiente] = useState('producao')
  const [urlApi, setUrlApi] = useState('')
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [mostrarSegredo, setMostrarSegredo] = useState(false)
  const [segredoMascarado, setSegredoMascarado] = useState<string | null>(null)
  const [segredoDefinido, setSegredoDefinido] = useState(false)
  const [certificadoNome, setCertificadoNome] = useState<string | null>(null)
  const [certificadoBase64, setCertificadoBase64] = useState<string | null>(null)
  const [certificadoMime, setCertificadoMime] = useState<string | null>(null)
  const [certificadoNomeArquivo, setCertificadoNomeArquivo] = useState<string | null>(
    null
  )
  const [removerCertificado, setRemoverCertificado] = useState(false)
  const [chaveNome, setChaveNome] = useState<string | null>(null)
  const [chaveBase64, setChaveBase64] = useState<string | null>(null)
  const [chaveNomeArquivo, setChaveNomeArquivo] = useState<string | null>(null)
  const [removerChave, setRemoverChave] = useState(false)
  const [contaCorrente, setContaCorrente] = useState('')
  const [faltas, setFaltas] = useState<string[]>([])
  const [ultimoTesteEm, setUltimoTesteEm] = useState<string | null>(null)

  const bancoEscolhido = bancoBoleto(banco)
  const integrado = bancoEscolhido?.integrado === true
  const pede = (credencial: CredencialBoleto) => !!bancoEscolhido?.credenciais.includes(credencial)

  const aplicarResposta = useCallback((p: ParametroBoletoDetalhe) => {
    setNome(p.nome)
    setAtivo(p.ativo)
    setBanco(p.banco ?? '')
    setAmbiente(p.ambiente ?? 'producao')
    setUrlApi(p.urlApi ?? '')
    setClientId(p.clientId ?? '')
    setClientSecret('')
    setSegredoMascarado(p.clientSecretMascarado)
    setSegredoDefinido(p.clientSecretDefinido)
    setCertificadoNome(p.certificadoNome)
    setCertificadoBase64(null)
    setCertificadoMime(null)
    setCertificadoNomeArquivo(null)
    setRemoverCertificado(false)
    setChaveNome(p.chaveNome ?? null)
    setChaveBase64(null)
    setChaveNomeArquivo(null)
    setRemoverChave(false)
    setContaCorrente(p.contaCorrente ?? '')
    setContaId(p.contaId ?? '')
    setContaGravada(p.contaId ?? '')
    setContasEmConflito(p.contasEmConflito ?? [])
    setPixChave(p.pixChave ?? '')
    setChaveSugerida(p.pixChave ? '' : (p.pixChaveSugerida ?? ''))
    setFaltas(p.faltasConexao ?? [])
    setUltimoTesteEm(p.testadoEm ?? null)
    setTestes(p.testes ?? [])
  }, [])

  useEffect(() => {
    let cancelado = false
    clienteHttp
      .get<{ contas: { id: string; nome?: string; ativo?: boolean; tipo?: string; agencia?: string | null; conta?: string | null; digitoConta?: string | null }[] }>('/contas', {
        params: { incluirInativos: true },
      })
      .then(({ data }) => {
        if (cancelado) return
        setContas(
          (data.contas ?? [])
            .filter((c) => c.tipo !== 'caixa')
            .map((c) => ({ id: c.id, nome: String(c.nome ?? c.id), ativo: c.ativo !== false, numero: `${c.conta ?? ''}${c.digitoConta ?? ''}`.replace(/\D/g, '') }))
        )
      })
      .catch(() => setErro('Não foi possível carregar as contas do sistema.'))
    return () => {
      cancelado = true
    }
  }, [])

  useEffect(() => {
    if (!registroId) {
      setCarregando(false)
      return
    }
    let cancelado = false
    ;(async () => {
      setCarregando(true)
      setErro('')
      try {
        const { data } = await clienteHttp.get<{ parametro: ParametroBoletoDetalhe }>(
          `/parametros-boleto/${registroId}`
        )
        if (!cancelado) aplicarResposta(data.parametro)
      } catch (err) {
        if (!cancelado) {
          setErro(extrairMensagemApi(err, 'Não foi possível carregar a conexão.'))
        }
      } finally {
        if (!cancelado) setCarregando(false)
      }
    })()
    return () => {
      cancelado = true
    }
  }, [registroId, aplicarResposta])

  async function aoSelecionarCertificado(arquivo: File | null) {
    if (!arquivo) return
    setRemoverCertificado(false)
    try {
      const base64 = await lerArquivoComoBase64(arquivo)
      setCertificadoBase64(base64)
      setCertificadoMime(arquivo.type || 'application/octet-stream')
      setCertificadoNomeArquivo(arquivo.name)
      setCertificadoNome(arquivo.name)
    } catch {
      setErro('Não foi possível ler o certificado.')
    }
  }

  async function aoSelecionarChave(arquivo: File | null) {
    if (!arquivo) return
    setRemoverChave(false)
    try {
      setChaveBase64(await lerArquivoComoBase64(arquivo))
      setChaveNomeArquivo(arquivo.name)
      setChaveNome(arquivo.name)
    } catch {
      setErro('Não foi possível ler o arquivo da chave.')
    }
  }

  function montarPayload() {
    return {
      nome: nome.trim(),
      ativo,
      banco: banco || null,
      ambiente: ambiente || null,
      tipoIntegracao: 'api' as const,
      urlApi: urlApi.trim() || null,
      clientId: clientId.trim() || null,
      clientSecret: clientSecret.trim() || null,
      certificadoBase64: certificadoBase64 ?? undefined,
      certificadoMime: certificadoMime ?? undefined,
      certificadoNomeArquivo: certificadoNomeArquivo ?? undefined,
      removerCertificado,
      chaveBase64: chaveBase64 ?? undefined,
      chaveNomeArquivo: chaveNomeArquivo ?? undefined,
      removerChave,
      contaCorrente: contaCorrente.trim() || null,
      contaId: contaId || null,
      pixChave: pixChave.trim(),
      // Só no banco novo: os serviços marcados em "Usar este banco em".
      ...(registroId ? {} : { usarEm: (Object.keys(usarEm) as UsoDoBanco[]).filter((uso) => usarEm[uso] && podeUsarEm(uso)) }),
    }
  }

  /** O serviço pode ser ligado já ao salvar? (o banco oferece e o que ele precisa está preenchido) */
  function podeUsarEm(uso: UsoDoBanco): boolean {
    return !faltaParaUsarEm(uso)
  }

  /** O que falta preencher para o serviço poder ser marcado (vazio = pode). */
  function faltaParaUsarEm(uso: UsoDoBanco): string {
    if (!integrado) return uso === 'boleto' ? '' : 'escolha um banco integrado'
    const semCredencial =
      (pede('clientId') && !clientId.trim()) || (pede('clientSecret') && !clientSecret.trim()) || (pede('certificado') && !certificadoBase64) || (pede('chavePrivada') && !chaveBase64)
    if (semCredencial) return 'preencha as credenciais do banco acima'
    if (uso === 'pix' && !pixChave.trim()) return 'informe a chave Pix acima'
    if (uso === 'extrato' && !contaId) return 'escolha a conta do sistema acima'
    return ''
  }

  async function salvar() {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      const payload = montarPayload()
      if (registroId) {
        await clienteHttp.put(`/parametros-boleto/${registroId}`, payload)
      } else {
        await clienteHttp.post('/parametros-boleto', payload)
      }
      aoSalvo()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Erro ao salvar a conexão com o banco.'))
    } finally {
      setSalvando(false)
    }
  }

  async function testarConexao() {
    if (!registroId) return
    setTestando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ testes: TesteDoServico[]; testadoEm: string }>(`/parametros-boleto/${registroId}/testar`)
      setTestes(data.testes ?? [])
      setUltimoTesteEm(data.testadoEm ?? null)
    } catch (err) {
      setTestes([])
      setErro(extrairMensagemApi(err, 'Erro ao testar o banco.'))
    } finally {
      setTestando(false)
    }
  }

  if (carregando) {
    return <p className="text-sm text-muted-foreground">Carregando…</p>
  }

  const desabilitado = !podeSalvar
  const contaEscolhida = contas.find((c) => c.id === contaId) ?? null
  // Ativas, mais a já gravada (mesmo inativa) para o campo não mudar sozinho.
  const contasDaLista = contas.filter((c) => c.ativo || c.id === contaGravada)
  // Cada banco conectado tem a sua conta: a que já é de outro aparece, mas não pode ser escolhida.
  const donoDaConta = (id: string) => conexoes.find((c) => c.id !== registroId && c.contaId === id)?.nome ?? ''
  const USOS: { uso: UsoDoBanco; rotulo: string }[] = [
    { uso: 'pix', rotulo: 'Pix por QR Code (caixa e vendedor)' },
    { uso: 'boleto', rotulo: 'Boleto' },
    { uso: 'extrato', rotulo: 'Extrato e saldo (conciliação bancária)' },
  ]

  return (
    <div className="space-y-6">
      <Button type="button" variant="ghost" size="sm" className="-ml-2" onClick={aoCancelar}>
        <ArrowLeft className="mr-2 h-4 w-4" aria-hidden />
        Voltar para Bancos
      </Button>

      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h3 className="text-base font-semibold">
            {registroId ? 'Editar banco conectado' : 'Conectar banco'}
          </h3>
          <p className="text-sm text-muted-foreground">
As credenciais, a conta do sistema e a chave Pix desta conta no banco. Os serviços usam o que está aqui.
          </p>
        </div>
        <div className="flex shrink-0 gap-2 max-sm:flex-wrap">
          <Button type="button" variant="outline" onClick={aoCancelar} disabled={salvando}>
            Cancelar
          </Button>
          <BotaoPrimario
            type="button"
            onClick={() => void salvar()}
            disabled={desabilitado || salvando}
          >
            <Save className="mr-2 h-4 w-4" aria-hidden />
            {salvando ? 'Salvando…' : 'Salvar'}
          </BotaoPrimario>
        </div>
      </div>

      {erro && (
        <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {erro}
        </p>
      )}
      {mensagem && (
        <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">{mensagem}</p>
      )}

      <CardPadrao titulo="Identificação">
        <div className="grid gap-4 sm:grid-cols-2">
          <InputPadrao
            id="banco-nome-conexao"
            name="nome"
            rotulo="Nome da conexão"
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            disabled={desabilitado}
            placeholder="Ex.: Inter produção"
            obrigatorio
          />
          <div className="flex flex-wrap items-end gap-4 pt-6 sm:pt-0">
            <label htmlFor="banco-conexao-ativa" className="flex cursor-pointer items-center gap-2 text-sm">
              <input
                id="banco-conexao-ativa"
                name="ativo"
                type="checkbox"
                checked={ativo}
                onChange={(e) => setAtivo(e.target.checked)}
                disabled={desabilitado}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              Ativo
            </label>
          </div>
        </div>
      </CardPadrao>

        <CardPadrao titulo="Credenciais do banco">
          <p className="-mt-2 mb-4 flex items-start gap-2 text-sm text-muted-foreground">
            <Settings2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden />
            <span>
              As credenciais de uma conta no banco. Cada banco conectado é uma conta: se a empresa tem
              duas contas, conecte duas vezes.
            </span>
          </p>
          <div className="space-y-4">
            <SelectPadrao
              id="boleto-banco"
              rotulo="Banco"
              valor={banco}
              aoMudar={setBanco}
              opcoes={opcoesDeBanco(banco)}
              disabled={desabilitado}
              placeholder="Selecione o banco"
            />
            {bancoEscolhido && (
              <p
                role="status"
                className={cn(
                  'rounded-md border px-3 py-2 text-sm',
                  integrado
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                    : 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                )}
              >
                {integrado
                  ? `${bancoEscolhido.nome}: banco integrado ao sistema.`
                  : `${bancoEscolhido.nome}: ainda sem integração. Esta conexão só gera boleto de teste (Homologação), com números que não existem no banco.`}
              </p>
            )}
            <SelectPadrao
              id="boleto-ambiente"
              rotulo="Ambiente"
              valor={ambiente}
              aoMudar={setAmbiente}
              opcoes={OPCOES_AMBIENTE}
              disabled={desabilitado}
            />
            {integrado && (
              <p className="text-xs text-muted-foreground">
                Produção emite boletos de verdade. Homologação usa o ambiente de testes do banco
                (sandbox), com credenciais próprias de teste.
              </p>
            )}
            {!integrado && (
              <InputPadrao
                id="boleto-url-api"
                name="urlApi"
                rotulo="URL da API"
                value={urlApi}
                onChange={(e) => setUrlApi(e.target.value)}
                disabled={desabilitado}
                placeholder="https://"
              />
            )}
            {integrado && bancoEscolhido?.ajuda && (
              <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
                <strong>Onde conseguir as credenciais:</strong> {bancoEscolhido.ajuda}
              </p>
            )}
            {(!integrado || pede('clientId')) && (
              <InputPadrao
                id="boleto-client-id"
                name="clientId"
                rotulo="Client ID"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                disabled={desabilitado}
                obrigatorio={integrado}
                autoComplete="off"
              />
            )}
            {(!integrado || pede('clientSecret')) && (
              <div className="space-y-1.5">
                <Label htmlFor="client-secret-boleto-form">
                  Client Secret{integrado && <span className="ml-0.5 text-destructive">*</span>}
                </Label>
                <div className="relative">
                  <input
                    id="client-secret-boleto-form"
                    name="clientSecret"
                    type={mostrarSegredo ? 'text' : 'password'}
                    value={clientSecret}
                    onChange={(e) => setClientSecret(e.target.value)}
                    disabled={desabilitado}
                    autoComplete="new-password"
                    placeholder={
                      !clientSecret && segredoDefinido && segredoMascarado
                        ? segredoMascarado
                        : '••••••••'
                    }
                    className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 pr-10 text-sm"
                  />
                  <button
                    type="button"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                    onClick={() => setMostrarSegredo((v) => !v)}
                    tabIndex={-1}
                    aria-label={mostrarSegredo ? 'Ocultar segredo' : 'Mostrar segredo'}
                  >
                    {mostrarSegredo ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <p className="text-xs text-muted-foreground">
                  {segredoDefinido
                    ? 'Já existe um segredo salvo. Deixe em branco para manter; digite para trocar.'
                    : 'O segredo fica guardado no servidor e não volta para a tela.'}
                </p>
              </div>
            )}
            {(!integrado || pede('certificado')) && (
              <div className="space-y-2">
                <Label htmlFor="boleto-certificado">
                  {integrado ? 'Certificado (arquivo .crt)' : 'Certificado digital (mTLS)'}
                  {integrado && <span className="ml-0.5 text-destructive">*</span>}
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="boleto-certificado"
                    name="certificado"
                    type="file"
                    accept={integrado ? '.crt,.pem,.cer' : '.pem,.crt,.cer,.pfx,.p12'}
                    disabled={desabilitado}
                    onChange={(e) => void aoSelecionarCertificado(e.target.files?.[0] ?? null)}
                    className="max-w-full text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-sm"
                  />
                  {certificadoNome && !desabilitado && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRemoverCertificado(true)
                        setCertificadoNome(null)
                        setCertificadoBase64(null)
                      }}
                    >
                      Remover certificado
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {certificadoNome ? `Certificado salvo: ${certificadoNome}` : 'Nenhum certificado enviado.'}
                </p>
              </div>
            )}
            {integrado && pede('chavePrivada') && (
              <div className="space-y-2">
                <Label htmlFor="boleto-chave">
                  Chave (arquivo .key)<span className="ml-0.5 text-destructive">*</span>
                </Label>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    id="boleto-chave"
                    name="chavePrivada"
                    type="file"
                    accept=".key,.pem"
                    disabled={desabilitado}
                    onChange={(e) => void aoSelecionarChave(e.target.files?.[0] ?? null)}
                    className="max-w-full text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-sm"
                  />
                  {chaveNome && !desabilitado && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setRemoverChave(true)
                        setChaveNome(null)
                        setChaveBase64(null)
                      }}
                    >
                      Remover chave
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">
                  {chaveNome ? `Chave salva: ${chaveNome}` : 'Nenhuma chave enviada.'} A chave fica só no
                  servidor e não volta para a tela.
                </p>
              </div>
            )}
          </div>
        </CardPadrao>

      <CardPadrao titulo="Conta e Pix deste banco">
        <p className="-mt-2 mb-4 text-sm text-muted-foreground">
          Informados uma vez aqui. O Pix, o boleto e o extrato deste banco usam esta conta e esta chave, sem digitar de novo.
        </p>
        <div className="space-y-4">
          {contasEmConflito.length > 0 && (
            <p role="alert" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              Os serviços deste banco estavam usando contas diferentes do sistema: {contasEmConflito.join(' e ')}. Um banco conectado é uma conta só. Escolha a
              correta abaixo e salve.
            </p>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="banco-conta-sistema">Conta do sistema</Label>
              <select
                id="banco-conta-sistema"
                name="contaId"
                value={contaId}
                onChange={(e) => setContaId(e.target.value)}
                disabled={desabilitado}
                className={CLASSE_SELECT}
              >
                <option value="">Selecione a conta</option>
                {contaGravada && !contas.some((c) => c.id === contaGravada) && <option value={contaGravada}>Conta não encontrada</option>}
                {contasDaLista.map((c) => (
                  <option key={c.id} value={c.id} disabled={!!donoDaConta(c.id)}>
                    {c.nome}
                    {c.ativo ? '' : ' (inativa)'}
                    {donoDaConta(c.id) ? ` (já é do banco ${donoDaConta(c.id)})` : ''}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                A conta cadastrada em Financeiro › Contas que é esta conta no banco. Nela entram os boletos pagos, o Pix do caixa e os lançamentos do extrato.
              </p>
            </div>
            <div>
              <InputPadrao
                id="banco-pix-chave"
                name="pixChave"
                rotulo="Chave Pix desta conta"
                value={pixChave}
                onChange={(e) => setPixChave(e.target.value)}
                disabled={desabilitado}
                maxLength={77}
                placeholder="CNPJ, e-mail, celular ou chave aleatória"
                autoComplete="off"
              />
              <p className="mt-1 text-xs text-muted-foreground">Vai no QR Code do caixa e do vendedor quando este banco for o do Pix. Deixe em branco se não usa Pix aqui.</p>
              {chaveSugerida && !pixChave.trim() && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span>Chave cadastrada hoje no sistema: {chaveSugerida}</span>
                  <Button type="button" name="usar-chave-cadastrada" variant="outline" size="sm" disabled={desabilitado} onClick={() => setPixChave(chaveSugerida)}>
                    Usar esta chave
                  </Button>
                </p>
              )}
            </div>
          </div>
          {integrado && pede('contaCorrente') && (
            <div>
              <InputPadrao
                id="boleto-conta-corrente"
                name="contaCorrente"
                rotulo="Número da conta corrente no banco (só números, com o dígito) — opcional"
                value={contaCorrente}
                onChange={(e) => setContaCorrente(e.target.value.replace(/\D/g, ''))}
                disabled={desabilitado}
                placeholder="Só se a integração no banco tiver mais de uma conta"
                inputMode="numeric"
              />
              {contaEscolhida?.numero && contaEscolhida.numero !== contaCorrente && (
                <p className="mt-2 flex flex-wrap items-center gap-2 text-sm">
                  <span>
                    No cadastro de {contaEscolhida.nome}: {contaEscolhida.numero}
                  </span>
                  <Button type="button" name="usar-numero-do-cadastro" variant="outline" size="sm" disabled={desabilitado} onClick={() => setContaCorrente(contaEscolhida.numero)}>
                    Usar o número do cadastro
                  </Button>
                </p>
              )}
            </div>
          )}
        </div>
      </CardPadrao>

      {!registroId && (
        <CardPadrao titulo="Usar este banco em">
          <fieldset className="space-y-3">
            <legend className="mb-3 text-sm text-muted-foreground">
              Marque o que este banco vai fazer. Dá para mudar depois, na lista de serviços da tela Bancos.
            </legend>
            {USOS.filter((u) => integrado || u.uso === 'boleto').map(({ uso, rotulo }) => {
              const ocupado = !livres[uso]
              const pronto = podeUsarEm(uso)
              return (
                <div key={uso}>
                  <label htmlFor={`banco-usar-${uso}`} className="flex w-fit cursor-pointer items-center gap-2 text-sm">
                    <input
                      id={`banco-usar-${uso}`}
                      name={`usarEm-${uso}`}
                      type="checkbox"
                      checked={usarEm[uso] && pronto}
                      onChange={(e) => setUsarEm((v) => ({ ...v, [uso]: e.target.checked }))}
                      disabled={desabilitado || !pronto}
                      className="h-4 w-4 rounded border-input accent-primary"
                    />
                    {rotulo}
                  </label>
                  {!pronto && <p className="ml-6 text-xs text-muted-foreground">Para marcar, {faltaParaUsarEm(uso)}.</p>}
                  {pronto && ocupado && <p className="ml-6 text-xs text-muted-foreground">Outro banco conectado faz isso hoje. Marcando, este passa a fazer.</p>}
                </div>
              )
            })}
          </fieldset>
        </CardPadrao>
      )}

      <CardPadrao titulo="Testar o banco">
        <div className="space-y-4">
          <p className="-mt-2 text-sm text-muted-foreground">
            Um teste só confere, serviço por serviço, se o banco aceita as credenciais e se elas têm a permissão. Não gera cobrança nem altera nada.
          </p>
          {ambiente === 'homologacao' && (
            <p role="status" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-sm text-amber-900 dark:text-amber-200">
              Ambiente de Homologação: este banco fala com o ambiente de testes do banco. Nada aqui movimenta dinheiro de verdade.
            </p>
          )}
          {integrado && registroId && (
            <p
              role="status"
              className={cn(
                'rounded-md border px-3 py-2 text-sm',
                faltas.length
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              )}
            >
              {faltas.length ? `Conexão incompleta. Falta salvar: ${faltas.join(', ')}.` : 'Credenciais completas.'}
            </p>
          )}
          <Button
            type="button"
            name="testar-banco"
            variant="outline"
            disabled={desabilitado || testando || !registroId || !integrado}
            onClick={() => void testarConexao()}
          >
            <Link2 className="mr-2 h-4 w-4" aria-hidden />
            {testando ? 'Testando…' : 'Testar todos os serviços'}
          </Button>
          <p className="text-xs text-muted-foreground">
            {!registroId
              ? 'Salve uma vez para habilitar o teste.'
              : !integrado
                ? 'Este banco não tem integração: não há o que testar.'
                : 'O teste usa o que está salvo. Se mudou algum campo, salve antes de testar.'}
          </p>
          {testes.length > 0 && (
            <div className="space-y-2">
              <ul aria-label="Resultado do teste por serviço" className="divide-y divide-border rounded-md border border-border">
                {testes.map((teste) => (
                  <li key={teste.servico} data-teste={teste.servico} data-sucesso={teste.sucesso} className="px-3 py-2 text-sm">
                    <p className={cn('font-medium', teste.sucesso ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive')}>
                      {teste.nome}: {teste.sucesso ? 'funcionando' : 'não funcionou'}
                    </p>
                    <p className="text-muted-foreground">{teste.mensagem}</p>
                  </li>
                ))}
              </ul>
              {ultimoTesteEm && <p className="text-xs text-muted-foreground">Último teste em {formatarDataHoraBr(ultimoTesteEm)}.</p>}
            </div>
          )}
        </div>
      </CardPadrao>
    </div>
  )
}
