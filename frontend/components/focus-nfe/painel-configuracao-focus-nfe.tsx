'use client'

import { useCallback, useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampoBase, classesCampoLista } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import { mascaraCnpj } from '@/lib/documentos'
import { BuscaDeCtes } from '@/components/focus-nfe/busca-ctes'
import { BuscaDeNfses } from '@/components/focus-nfe/busca-nfses'
import { ConfiguracaoBuscaNotas } from '@/components/focus-nfe/configuracao-busca-notas'

type CheckFiscal = 'ncm' | 'origem' | 'cst_cfop'

type RegrasFiscais = {
  versaoSchema: 1
  ativo: boolean
  checks: CheckFiscal[]
  observacao?: string | null
}

type ConfigFocus = {
  configurado: boolean
  homologacao: boolean
  apiTokenMascarado: string | null
  ultimaVersaoNfeRecebida: number
  fonte: string
  cnpjEmpresa?: string | null
  cnpjMascarado?: string | null
  nomeEmpresa?: string | null
  regrasFiscaisJson?: RegrasFiscais | null
  formatoDanfe?: { formato: string | null; aplicadoEm: string } | null
}

type FormatoDanfe = 'portrait' | 'landscape' | 'simplified'

const ROTULO_FORMATO: Record<string, string> = {
  simplified: 'Simplificado (tipo 2)',
  portrait: 'Retrato (normal)',
  landscape: 'Paisagem',
}

const dataEHora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })
}

type ResultadoTeste = {
  sucesso: boolean
  mensagem: string
  ambiente?: string
  fonte?: string
  cnpjMascarado?: string
} | null

type CotaFocus = {
  habilitada: boolean
  usados: number
  cota: number
  restantes: number
  mesReferencia: string
  custoExtraCentavos: number
  emissao?: {
    habilitada: boolean
    usados: number
    cota: number
    restantes: number
    mesReferencia: string
    stub: true
  }
  circuitBreaker?: {
    aberto: boolean
    liberacaoEm: string | null
    motivo: string | null
    mensagem: string | null
  }
}

function formatarCustoExtraCentavos(centavos: number): string {
  return (centavos / 100).toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

const REGRAS_PADRAO: RegrasFiscais = {
  versaoSchema: 1,
  ativo: true,
  checks: ['ncm', 'origem', 'cst_cfop'],
  observacao:
    'Confere NCM, origem e CST/CFOP (NF × produto). Divergência NCM/origem: importar da NF. CST/CFOP: bloqueia — desconhecimento ou devolução.',
}

function formatarCnpjExibicao(cnpj: string | null | undefined): string {
  if (!cnpj) return '—'
  return mascaraCnpj(cnpj)
}

function normalizarRegras(raw: RegrasFiscais | null | undefined): RegrasFiscais {
  if (!raw || typeof raw !== 'object') return { ...REGRAS_PADRAO }
  const checks = Array.isArray(raw.checks)
    ? raw.checks.filter((c): c is CheckFiscal =>
        c === 'ncm' || c === 'origem' || c === 'cst_cfop'
      )
    : [...REGRAS_PADRAO.checks]
  let observacao = (raw.observacao ?? '').trim()
  const mencionaPessoa =
    /preencher\s+com\s+paulo/i.test(observacao) ||
    (/\bpaulo\b/i.test(observacao) && !/s[aã]o\s+paulo/i.test(observacao))
  if (mencionaPessoa || /^preencher\b/i.test(observacao)) {
    observacao = REGRAS_PADRAO.observacao ?? ''
  }
  return {
    versaoSchema: 1,
    ativo: raw.ativo === true,
    checks: checks.length > 0 ? checks : [...REGRAS_PADRAO.checks],
    observacao,
  }
}

export function PainelConfiguracaoFocusNfe() {
  const [config, setConfig] = useState<ConfigFocus | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [apiToken, setApiToken] = useState('')
  const [homologacao] = useState(true)
  const [mostrarToken, setMostrarToken] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [testando, setTestando] = useState(false)
  const [mensagemSalvo, setMensagemSalvo] = useState('')
  const [erroSalvo, setErroSalvo] = useState('')
  const [resultadoTeste, setResultadoTeste] = useState<ResultadoTeste>(null)

  const [fiscalAtivo, setFiscalAtivo] = useState(false)
  const [fiscalChecks, setFiscalChecks] = useState<CheckFiscal[]>([
    'ncm',
    'origem',
    'cst_cfop',
  ])
  const [fiscalObs, setFiscalObs] = useState('')
  const [salvandoFiscal, setSalvandoFiscal] = useState(false)
  const [mensagemFiscal, setMensagemFiscal] = useState('')
  const [erroFiscal, setErroFiscal] = useState('')
  const [cotaFocus, setCotaFocus] = useState<CotaFocus | null>(null)

  const [formatoDanfe, setFormatoDanfe] = useState<FormatoDanfe>('simplified')
  const [tokenProducao, setTokenProducao] = useState('')
  const [confirmarFormato, setConfirmarFormato] = useState(false)
  const [formatoOcupado, setFormatoOcupado] = useState<'aplicar' | 'consultar' | null>(null)
  const [mensagemFormato, setMensagemFormato] = useState('')
  const [erroFormato, setErroFormato] = useState('')

  const carregarCota = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ cota: CotaFocus }>('/focus-nfe/cota')
      setCotaFocus(data.cota)
    } catch {
      setCotaFocus(null)
    }
  }, [])

  const carregarConfig = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<{ config: ConfigFocus }>('/focus-nfe/config')
      setConfig(data.config)
      const regras = normalizarRegras(data.config.regrasFiscaisJson)
      setFiscalAtivo(regras.ativo)
      setFiscalChecks(regras.checks)
      setFiscalObs(regras.observacao ?? '')
      await carregarCota()
    } catch (err) {
      setErroSalvo(extrairMensagemApi(err, 'Não foi possível carregar a configuração Focus.'))
    } finally {
      setCarregando(false)
    }
  }, [carregarCota])

  useEffect(() => {
    carregarConfig()
  }, [carregarConfig])

  function alternarCheck(check: CheckFiscal, ligado: boolean) {
    setFiscalChecks((atual) => {
      if (ligado) {
        return atual.includes(check) ? atual : [...atual, check]
      }
      return atual.filter((c) => c !== check)
    })
  }

  async function salvar() {
    if (!apiToken && !config?.configurado) {
      setErroSalvo('Informe o token Focus antes de salvar.')
      return
    }
    if (!apiToken && config?.configurado) {
      setErroSalvo('Para atualizar, insira o token novamente (não exibimos o token salvo).')
      return
    }

    setSalvando(true)
    setErroSalvo('')
    setMensagemSalvo('')
    setResultadoTeste(null)
    try {
      await clienteHttp.post('/focus-nfe/config', { apiToken, homologacao: true })
      setMensagemSalvo(
        'Configuração salva para esta empresa. Clique em “Testar conexão” para validar token + CNPJ.'
      )
      setApiToken('')
      await carregarConfig()
    } catch (err) {
      setErroSalvo(extrairMensagemApi(err, 'Erro ao salvar configuração Focus.'))
    } finally {
      setSalvando(false)
    }
  }

  async function testar() {
    setTestando(true)
    setResultadoTeste(null)
    setErroSalvo('')
    try {
      const { data } = await clienteHttp.post<ResultadoTeste>('/focus-nfe/testar-conexao')
      setResultadoTeste(data)
    } catch (err) {
      setResultadoTeste({
        sucesso: false,
        mensagem: extrairMensagemApi(err, 'Erro ao testar conexão Focus.'),
      })
    } finally {
      setTestando(false)
    }
  }

  /** Consulta (trocar = false) ou troca o formato do DANFE na Focus. O token some da tela ao terminar. */
  async function enviarFormato(trocar: boolean) {
    setConfirmarFormato(false)
    setMensagemFormato('')
    setErroFormato('')
    if (tokenProducao.trim().length < 10) {
      setErroFormato('Informe o token de produção da Focus NFe. Ele não fica salvo aqui.')
      return
    }
    setFormatoOcupado(trocar ? 'aplicar' : 'consultar')
    try {
      const { data } = await clienteHttp.post<{ mensagem: string; formato: FormatoDanfe | null; aplicado: boolean }>('/focus-nfe/formato-danfe', {
        tokenProducao: tokenProducao.trim(),
        ...(trocar ? { formato: formatoDanfe } : {}),
      })
      setMensagemFormato(data.mensagem)
      setTokenProducao('')
      if (!trocar && data.formato) setFormatoDanfe(data.formato)
      if (trocar) await carregarConfig()
    } catch (err) {
      setErroFormato(extrairMensagemApi(err, 'Não foi possível falar com a Focus sobre o formato do DANFE.'))
    } finally {
      setFormatoOcupado(null)
    }
  }

  async function salvarRegrasFiscais() {
    setSalvandoFiscal(true)
    setErroFiscal('')
    setMensagemFiscal('')
    try {
      await clienteHttp.put('/focus-nfe/regras-fiscais', {
        versaoSchema: 1,
        ativo: fiscalAtivo,
        checks: fiscalChecks,
        observacao: fiscalObs.trim() || null,
      })
      setMensagemFiscal(
        fiscalAtivo
          ? 'Regras fiscais ativas. Reanalise as notas em Entrada de Notas para aplicar.'
          : 'Regras fiscais salvas com análise desligada. O card Fiscal só avisa até reativar.'
      )
      await carregarConfig()
    } catch (err) {
      setErroFiscal(extrairMensagemApi(err, 'Erro ao salvar regras fiscais.'))
    } finally {
      setSalvandoFiscal(false)
    }
  }

  if (carregando) {
    return <p className="text-sm text-muted-foreground">Carregando configuração Focus…</p>
  }

  const temConfigEnv = config?.fonte === 'env'
  const temConfigSalva = config?.configurado && config.fonte === 'banco'
  const podeSalvarFiscal = config?.fonte === 'banco'

  return (
    <div className="space-y-4">
      <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-sm">
        <span className="font-medium">Configuração desta empresa ativa</span>
        {config?.nomeEmpresa ? ` — ${config.nomeEmpresa}` : ''}. CNPJ:{' '}
        <code>{formatarCnpjExibicao(config?.cnpjEmpresa)}</code>
        {config?.cnpjMascarado ? (
          <span className="text-muted-foreground"> (logs: {config.cnpjMascarado})</span>
        ) : null}
        . Token e CNPJ devem ser da <strong>mesma</strong> empresa no painel Focus; cada empresa do
        ERP tem seu próprio token.
      </p>

      {temConfigEnv && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
          Usando fallback <code>fonte=env</code> (
          {config?.apiTokenMascarado ? (
            <>
              fingerprint <code>{config.apiTokenMascarado}</code>, ambiente{' '}
              {config.homologacao ? 'homologação' : 'produção'}
            </>
          ) : (
            <>FOCUS_NFE_TOKEN</>
          )}
          ). O .env é global — <strong>salve o token abaixo nesta empresa</strong> (fonte=banco).
          Se o teste der 400 com CNPJ certo: Focus → Detalhes → habilitar{' '}
          <strong>manifestação / NFe recebidas</strong> (<code>habilita_manifestacao</code>).
        </p>
      )}

      {temConfigSalva && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
          Token desta empresa no banco (fonte=banco)
          {config?.apiTokenMascarado ? (
            <>
              {' '}
              — fingerprint <code>{config.apiTokenMascarado}</code>
            </>
          ) : null}
          . Preferível ao .env.
        </p>
      )}

      <CardPadrao
        titulo="Cota mensal de notas Focus"
        descricao="Notas novas puxadas da Focus neste mês (por empresa). Ao esgotar, o BUSCAR ainda atualiza dados locais e pergunta antes de liberar extras."
      >
        {!cotaFocus ? (
          <p className="text-sm text-muted-foreground">Não foi possível carregar a cota.</p>
        ) : !cotaFocus.habilitada ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              Cota desligada no .env (<code>FOCUS_NFE_COTA_HABILITADA=false</code> ou{' '}
              <code>FOCUS_NFE_COTA_MENSAL=0</code>).
            </p>
            {cotaFocus.emissao?.habilitada ? (
              <p className="text-xs text-muted-foreground">
                Emissão: reserva {cotaFocus.emissao.cota} no mês {cotaFocus.emissao.mesReferencia}{' '}
                (emissão em homologação).
              </p>
            ) : null}
            {cotaFocus.circuitBreaker?.aberto && cotaFocus.circuitBreaker.mensagem ? (
              <p className="rounded-md bg-amber-500/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
                {cotaFocus.circuitBreaker.mensagem}
              </p>
            ) : null}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <span>
                <strong>
                  {Math.min(cotaFocus.usados, cotaFocus.cota)}/{cotaFocus.cota}
                </strong>{' '}
                notas em {cotaFocus.mesReferencia}
                {cotaFocus.usados > cotaFocus.cota
                  ? ` (+${cotaFocus.usados - cotaFocus.cota} extras)`
                  : ''}
              </span>
              <span className="text-xs text-muted-foreground">
                {cotaFocus.restantes > 0
                  ? `${cotaFocus.restantes} restantes`
                  : 'Cota esgotada'}
                {' · '}
                Extra: {formatarCustoExtraCentavos(cotaFocus.custoExtraCentavos)}
              </span>
            </div>
            <div
              className="h-2.5 w-full overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={cotaFocus.cota}
              aria-valuenow={Math.min(cotaFocus.usados, cotaFocus.cota)}
              aria-label="Uso da cota mensal Focus"
            >
              <div
                className={
                  cotaFocus.restantes <= 0
                    ? 'h-full rounded-full bg-destructive transition-[width]'
                    : cotaFocus.usados / cotaFocus.cota >= 0.8
                      ? 'h-full rounded-full bg-amber-500 transition-[width]'
                      : 'h-full rounded-full bg-primary transition-[width]'
                }
                style={{
                  width: `${Math.min(100, (cotaFocus.usados / Math.max(1, cotaFocus.cota)) * 100)}%`,
                }}
              />
            </div>
            {cotaFocus.emissao?.habilitada ? (
              <p className="text-xs text-muted-foreground">
                Emissão: reserva {cotaFocus.emissao.cota} no mês {cotaFocus.emissao.mesReferencia}{' '}
                (emissão em homologação).
              </p>
            ) : null}
            {cotaFocus.circuitBreaker?.aberto && cotaFocus.circuitBreaker.mensagem ? (
              <p className="rounded-md bg-amber-500/15 px-3 py-2 text-sm text-amber-900 dark:text-amber-100">
                {cotaFocus.circuitBreaker.mensagem}
              </p>
            ) : null}
          </div>
        )}
      </CardPadrao>

      {mensagemSalvo && (
        <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">{mensagemSalvo}</p>
      )}
      {erroSalvo && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{erroSalvo}</p>
      )}

      <CardPadrao
        titulo="Credenciais Focus NFe (emissão)"
        descricao="Preferível salvar por empresa (banco). Por enquanto só homologação: cole o token de homologação (token_homologacao) do painel da Focus."
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="focus-token">
              Token{temConfigSalva ? ' (salvo — informe novo para alterar)' : ''}
            </Label>
            <div className="flex gap-2">
              <input
                id="focus-token"
                name="focus-token"
                type={mostrarToken ? 'text' : 'password'}
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={
                  temConfigSalva
                    ? config.apiTokenMascarado ?? 'Token salvo'
                    : 'Cole o token_homologacao aqui'
                }
                className={classesCampoLista}
                autoComplete="off"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setMostrarToken((v) => !v)}
                className="shrink-0"
              >
                {mostrarToken ? 'Ocultar' : 'Mostrar'}
              </Button>
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="focus-homologacao" className="flex items-center gap-2 text-sm">
              <input id="focus-homologacao" name="focus-homologacao" type="checkbox" checked={homologacao} disabled readOnly />
              Ambiente de homologação (teste, sem valor fiscal)
            </label>
            <p className="text-xs text-muted-foreground">
              Produção bloqueada: nenhuma nota real é emitida por enquanto. Use o token de homologação da Focus.
            </p>
          </div>

          {config && (
            <p className="text-xs text-muted-foreground">
              Fonte: {config.fonte}
              {config.apiTokenMascarado ? ` · fingerprint ${config.apiTokenMascarado}` : ''} · Ambiente:{' '}
              {config.homologacao ? 'homologação' : 'produção'} · Última versão DistDFe:{' '}
              {config.ultimaVersaoNfeRecebida}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <BotaoPrimario type="button" onClick={salvar} disabled={salvando}>
              {salvando ? 'Salvando…' : 'Salvar'}
            </BotaoPrimario>
            <Button type="button" variant="outline" onClick={testar} disabled={testando}>
              {testando ? 'Testando…' : 'Testar conexão'}
            </Button>
          </div>

          {resultadoTeste && (
            <p
              className={
                resultadoTeste.sucesso
                  ? 'rounded-md bg-primary/10 px-3 py-2 text-sm text-primary'
                  : 'rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive'
              }
            >
              {resultadoTeste.mensagem}
              {!resultadoTeste.sucesso &&
              /manifestação|habilita_manifestacao|não autorizado|nao autorizado/i.test(
                resultadoTeste.mensagem
              ) ? (
                <span className="mt-1 block text-xs opacity-90">
                  Checklist: (1) Focus → Documentos fiscais → ligar Recebimento de NFes (em homolog:
                  habilita_manifestacao_homologacao); (2) Salvar na Focus; (3) re-copiar token; (4)
                  Salvar neste painel; (5) Testar de novo.
                </span>
              ) : null}
              {resultadoTeste.fonte || resultadoTeste.cnpjMascarado ? (
                <span className="mt-1 block text-xs opacity-80">
                  {[
                    resultadoTeste.fonte ? `fonte=${resultadoTeste.fonte}` : null,
                    resultadoTeste.ambiente ? `ambiente=${resultadoTeste.ambiente}` : null,
                    resultadoTeste.cnpjMascarado
                      ? `cnpj=${resultadoTeste.cnpjMascarado}`
                      : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              ) : null}
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            Documentação:{' '}
            <a
              href="https://doc.focusnfe.com.br/reference/introducao"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              Focus NFe API
            </a>
            {' · '}
            Manual interno: <code>MANUAL-FOCUS-NFE.md</code>
          </p>
        </div>
      </CardPadrao>

      <ConfiguracaoBuscaNotas />

      <BuscaDeCtes />
      <BuscaDeNfses />

      <CardPadrao
        titulo="Formato do DANFE"
        descricao="O formato de impressão da nota é uma configuração da empresa na Focus e vale para todas as notas emitidas depois da troca (venda, devolução, entrega e retirada)."
      >
        <div className="space-y-4">
          <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
            Esta função fala com o endereço de <strong>produção</strong> da Focus, e só para ler ou
            trocar o formato. O token de produção é usado nesta chamada e <strong>não fica salvo</strong>. Nota emitida em
            um formato não pode ser gerada depois em outro.
          </p>

          <p className="text-sm" id="formato-danfe-ultima-troca">
            {config?.formatoDanfe?.formato
              ? `Última troca feita por aqui: ${ROTULO_FORMATO[config.formatoDanfe.formato] ?? config.formatoDanfe.formato}, em ${dataEHora(config.formatoDanfe.aplicadoEm)}.`
              : 'Nenhuma troca feita por aqui ainda. Use “Consultar na Focus” para ver o formato atual.'}
          </p>

          <div className="space-y-2">
            <Label htmlFor="formato-danfe">Formato</Label>
            <select
              id="formato-danfe"
              name="formato-danfe"
              value={formatoDanfe}
              onChange={(e) => setFormatoDanfe(e.target.value as FormatoDanfe)}
              className={classesCampoLista}
            >
              {(Object.keys(ROTULO_FORMATO) as FormatoDanfe[]).map((f) => (
                <option key={f} value={f}>
                  {ROTULO_FORMATO[f]}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <Label htmlFor="focus-token-producao">Token de produção da Focus (não fica salvo)</Label>
            <input
              id="focus-token-producao"
              name="focus-token-producao"
              type="password"
              value={tokenProducao}
              onChange={(e) => setTokenProducao(e.target.value)}
              placeholder="Cole o token de produção do Painel da Focus"
              className={classesCampoLista}
              autoComplete="off"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <BotaoPrimario type="button" name="aplicar-formato-danfe" onClick={() => setConfirmarFormato(true)} disabled={formatoOcupado !== null}>
              {formatoOcupado === 'aplicar' ? 'Aplicando…' : 'Aplicar na Focus'}
            </BotaoPrimario>
            <Button type="button" variant="outline" name="consultar-formato-danfe" onClick={() => void enviarFormato(false)} disabled={formatoOcupado !== null}>
              {formatoOcupado === 'consultar' ? 'Consultando…' : 'Consultar na Focus'}
            </Button>
          </div>

          {confirmarFormato && (
            <div className="space-y-2 rounded-md border border-border px-3 py-2 text-sm" role="group" aria-label="Confirmar a troca do formato do DANFE">
              <p>
                Trocar o formato do DANFE na Focus para <strong>{ROTULO_FORMATO[formatoDanfe]}</strong>? Vale para todas as
                notas emitidas a partir de agora.
              </p>
              <div className="flex flex-wrap gap-2">
                <BotaoPrimario type="button" name="confirmar-formato-danfe" onClick={() => void enviarFormato(true)}>
                  Confirmar troca
                </BotaoPrimario>
                <Button type="button" variant="outline" name="desistir-formato-danfe" onClick={() => setConfirmarFormato(false)}>
                  Voltar
                </Button>
              </div>
            </div>
          )}

          {mensagemFormato && (
            <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary" role="status" id="formato-danfe-resultado">
              {mensagemFormato}
            </p>
          )}
          {erroFormato && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert" id="formato-danfe-erro">
              {erroFormato}
            </p>
          )}
        </div>
      </CardPadrao>

      <CardPadrao
        titulo="Análise fiscal (Entrada de Notas)"
        descricao="Documento Entrada de Notas: mantenha ativo com os três checks. Divergência NCM/origem → importar da NF (ou senha gerente). CST/CFOP ausente → só desconhecimento/devolução (não libera por senha). Não se aplica a NFS-e."
      >
        <div className="space-y-4">
          {!podeSalvarFiscal && (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">
              Salve o token Focus desta empresa (fonte=banco) antes de gravar as regras fiscais.
            </p>
          )}

          <label className="flex items-center gap-2 text-sm font-medium">
            <input
              type="checkbox"
              checked={fiscalAtivo}
              onChange={(e) => setFiscalAtivo(e.target.checked)}
              disabled={!podeSalvarFiscal}
            />
            Ativar análise fiscal
          </label>

          <div className="space-y-2">
            <p className="text-sm font-medium">Verificações</p>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={fiscalChecks.includes('ncm')}
                onChange={(e) => alternarCheck('ncm', e.target.checked)}
                disabled={!podeSalvarFiscal}
              />
              NCM (NF × produto) — divergência bloqueia; dá para importar da NF na nota
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={fiscalChecks.includes('origem')}
                onChange={(e) => alternarCheck('origem', e.target.checked)}
                disabled={!podeSalvarFiscal}
              />
              Código de origem — divergência bloqueia; dá para importar da NF na nota
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={fiscalChecks.includes('cst_cfop')}
                onChange={(e) => alternarCheck('cst_cfop', e.target.checked)}
                disabled={!podeSalvarFiscal}
              />
              CST/CFOP — item sem CST ou CFOP na NF bloqueia (desconhecimento da operação ou
              devolução)
            </label>
          </div>

          <div className="space-y-2">
            <Label htmlFor="fiscal-obs">Observação (interna)</Label>
            <textarea
              id="fiscal-obs"
              rows={2}
              value={fiscalObs}
              onChange={(e) => setFiscalObs(e.target.value)}
              disabled={!podeSalvarFiscal}
              placeholder="Ex.: conferência NCM/origem/CST-CFOP na entrada"
              className={cn(classesCampoBase, 'min-h-[4.5rem] resize-y py-2')}
            />
          </div>

          {mensagemFiscal && (
            <p className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
              {mensagemFiscal}
            </p>
          )}
          {erroFiscal && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {erroFiscal}
            </p>
          )}

          <BotaoPrimario
            type="button"
            onClick={salvarRegrasFiscais}
            disabled={salvandoFiscal || !podeSalvarFiscal}
          >
            {salvandoFiscal ? 'Salvando…' : 'Salvar regras fiscais'}
          </BotaoPrimario>
        </div>
      </CardPadrao>
    </div>
  )
}
