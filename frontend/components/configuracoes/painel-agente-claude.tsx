'use client'

/**
 * Configurações › Integrações › Agentes Claude (IA): liga o Claude ao sistema sem navegador.
 * Cada agente (Financeiro, Compras…) usa o servidor MCP (mcp/erp-mcp.mjs) com a sua chave e tem o
 * cargo escolhido aqui: valem as telas e permissões desse cargo. O agente não é funcionário (não
 * precisa de CPF). Só o Administrador configura.
 */
import { useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type Agente = {
  id: string
  nome: string
  habilitado: boolean
  cargoId: string | null
  somenteConsulta: boolean
  temChave: boolean
  chaveFinal: string | null
  chaveCriadaEm: string | null
  chaveCriadaPor: string | null
  ultimoUsoEm: string | null
  cargoNome: string | null
  cargoAdministrador: boolean
}
type Conexao = { enderecoApi: string; caminhoServidorMcp: string }
type RespostaAgentes = { agentes: Agente[]; conexao: Conexao; chave?: string; agenteId?: string }
type Cargo = { id: string; nome?: string; ativo?: boolean; acesso?: { administrador?: boolean } }
type Mensagem = { texto: string; erro: boolean }

const dataHora = (iso: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '')
const botaoSecundario =
  'inline-flex h-9 items-center rounded-md border border-border bg-background px-3 text-sm font-medium hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50'

/** Nome do servidor MCP no Claude: "erp-financeiro", "erp-compras"… */
export function nomeDoServidorMcp(nomeAgente: string): string {
  const parte = nomeAgente
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return parte ? `erp-${parte}` : 'erp'
}

function situacaoDoAgente(a: Agente): string {
  if (!a.habilitado) return 'Desligado: este agente não entra no sistema.'
  if (!a.temChave) return 'Ligado, mas sem chave: gere a chave para o Claude conseguir entrar.'
  return a.somenteConsulta
    ? 'Ligado em modo só consulta: lê os dados e não grava nada.'
    : 'Ligado com ações: lê e grava o que o cargo dele permite.'
}

function OpcoesDeCargo({ cargos }: { cargos: Cargo[] }) {
  return (
    <>
      <option value="">Escolha o cargo…</option>
      {cargos.map((c) => (
        <option key={c.id} value={c.id}>
          {c.nome ?? 'Sem nome'}
          {c.acesso?.administrador ? ' (acesso total)' : ''}
        </option>
      ))}
    </>
  )
}

function CartaoAgente({
  agente,
  conexao,
  cargos,
  chaveNova,
  aoAtualizar,
}: {
  agente: Agente
  conexao: Conexao
  cargos: Cargo[]
  /** A chave só existe na tela logo depois de gerada; o sistema guarda apenas o hash. */
  chaveNova: string
  aoAtualizar: (data: RespostaAgentes) => void
}) {
  const [rascunho, setRascunho] = useState(agente)
  const [ocupado, setOcupado] = useState(false)
  const [mensagem, setMensagem] = useState<Mensagem | null>(null)
  const [confirmando, setConfirmando] = useState<'gerar' | 'revogar' | 'excluir' | null>(null)
  const [copiado, setCopiado] = useState('')
  const p = `agente-${agente.id}`

  // Depois de salvar ou gerar a chave, a tela mostra o que ficou gravado.
  useEffect(() => setRascunho(agente), [agente])
  const mudar = (parte: Partial<Agente>) => setRascunho((a) => ({ ...a, ...parte }))

  async function executar(acao: () => Promise<{ data: RespostaAgentes }>, sucesso: string, falhaPadrao: string) {
    setOcupado(true)
    setMensagem(null)
    try {
      const { data } = await acao()
      aoAtualizar(data)
      setMensagem({ texto: sucesso, erro: false })
    } catch (e) {
      setMensagem({ texto: extrairMensagemApi(e, falhaPadrao), erro: true })
    } finally {
      setOcupado(false)
      setConfirmando(null)
    }
  }

  const salvar = () =>
    executar(
      () =>
        clienteHttp.put<RespostaAgentes>(`/agente-claude/${agente.id}`, {
          nome: rascunho.nome,
          habilitado: rascunho.habilitado,
          cargoId: rascunho.cargoId,
          somenteConsulta: rascunho.somenteConsulta,
        }),
      'Agente salvo.',
      'Não foi possível salvar o agente.'
    )
  const gerarChave = () =>
    executar(() => clienteHttp.post<RespostaAgentes>(`/agente-claude/${agente.id}/chave`, {}), 'Chave gerada. Copie agora: ela não aparece de novo.', 'Não foi possível gerar a chave.')
  const confirmar = () => {
    if (confirmando === 'gerar') return gerarChave()
    if (confirmando === 'revogar') {
      return executar(() => clienteHttp.delete<RespostaAgentes>(`/agente-claude/${agente.id}/chave`), 'Chave revogada. Este agente não entra mais até você gerar outra.', 'Não foi possível revogar a chave.')
    }
    return executar(() => clienteHttp.delete<RespostaAgentes>(`/agente-claude/${agente.id}`), 'Agente excluído.', 'Não foi possível excluir o agente.')
  }

  async function copiar(nome: string, texto: string) {
    try {
      await navigator.clipboard.writeText(texto)
      setCopiado(nome)
    } catch {
      setCopiado('')
      setMensagem({ texto: 'Não consegui copiar sozinho. Selecione o texto e copie com Ctrl+C.', erro: true })
    }
  }

  const servidor = nomeDoServidorMcp(agente.nome)
  const chaveNoTexto = chaveNova || 'COLE_A_CHAVE_AQUI'
  const comandoClaudeCode = `claude mcp add ${servidor} --env ERP_URL=${conexao.enderecoApi} --env ERP_CHAVE=${chaveNoTexto} -- node "${conexao.caminhoServidorMcp}"`
  const jsonClaudeDesktop = JSON.stringify(
    { mcpServers: { [servidor]: { command: 'node', args: [conexao.caminhoServidorMcp], env: { ERP_URL: conexao.enderecoApi, ERP_CHAVE: chaveNoTexto } } } },
    null,
    2
  )
  // Ligação pela internet: o endereço é o mesmo por onde a pessoa abriu esta tela.
  const origem = typeof window === 'undefined' ? '' : window.location.origin
  const enderecoMcp = `${origem}/api/mcp`
  const publicado = origem.startsWith('https://') && !/\/\/(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(origem)
  const comandoRemoto = `claude mcp add --transport http ${servidor} ${enderecoMcp} --header "Authorization: Bearer ${chaveNoTexto}"`
  const textoConfirmacao =
    confirmando === 'gerar'
      ? 'Gerar uma chave nova invalida a chave atual deste agente: o Claude para de entrar até você trocar a chave na configuração dele. Continuar?'
      : confirmando === 'revogar'
        ? 'Revogar a chave faz este agente parar de entrar no sistema. Continuar?'
        : `Excluir o agente “${agente.nome}”? A chave dele para de funcionar. O que ele já fez continua na Auditoria.`
  const rotuloConfirmacao = confirmando === 'gerar' ? 'Sim, gerar chave nova' : confirmando === 'revogar' ? 'Sim, revogar a chave' : 'Sim, excluir o agente'

  return (
    <CardPadrao titulo={`Agente: ${agente.nome}`}>
      <div className="max-w-3xl space-y-5">
        <p className="rounded-md border border-border bg-muted/40 p-3 text-sm" role="status">
          <span className="font-medium">Situação: </span>
          {situacaoDoAgente(agente)}
          {agente.ultimoUsoEm ? ` Último uso: ${dataHora(agente.ultimoUsoEm)}.` : agente.temChave ? ' Ainda não foi usado com esta chave.' : ''}
        </p>

        <fieldset className="space-y-3" disabled={ocupado}>
          <legend className="sr-only">Configuração do agente {agente.nome}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <InputPadrao
              rotulo="Nome do agente (área)"
              id={`${p}-nome`}
              name={`${p}-nome`}
              maxLength={40}
              value={rascunho.nome}
              onChange={(e) => mudar({ nome: e.target.value })}
            />
            <div className="space-y-1">
              <label htmlFor={`${p}-cargo`} className="text-sm font-medium">
                Cargo do agente (o que ele pode ver e fazer)
              </label>
              <select id={`${p}-cargo`} name={`${p}-cargo`} className={classesCampo} value={rascunho.cargoId ?? ''} onChange={(e) => mudar({ cargoId: e.target.value || null })}>
                <OpcoesDeCargo cargos={cargos} />
              </select>
            </div>
          </div>
          <p className="text-sm text-muted-foreground" role="status">
            {agente.cargoId
              ? `Cargo gravado: ${agente.cargoNome || 'sem nome'}. O agente só faz o que este cargo permite.`
              : 'Cargo gravado: nenhum. Sem cargo o agente não entra no sistema.'}
          </p>
          {agente.cargoId && agente.cargoAdministrador ? (
            <p className="text-sm text-amber-700 dark:text-amber-400" role="alert">
              Atenção: o cargo {agente.cargoNome} tem acesso total. Este agente poderá mexer em quase tudo, não só na área dele. Prefira um
              cargo só com as telas da área.
            </p>
          ) : null}

          <label htmlFor={`${p}-habilitado`} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
            <input type="checkbox" id={`${p}-habilitado`} name={`${p}-habilitado`} className="mt-0.5 h-4 w-4" checked={rascunho.habilitado} onChange={(e) => mudar({ habilitado: e.target.checked })} />
            <span>
              <span className="font-medium">Permitir que este agente entre no sistema</span>
              <span className="block text-muted-foreground">Desligado, a chave dele para de funcionar na hora (sem precisar revogar).</span>
            </span>
          </label>

          <label htmlFor={`${p}-somente-consulta`} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-3 text-sm">
            <input
              type="checkbox"
              id={`${p}-somente-consulta`}
              name={`${p}-somente-consulta`}
              className="mt-0.5 h-4 w-4"
              checked={rascunho.somenteConsulta}
              onChange={(e) => mudar({ somenteConsulta: e.target.checked })}
            />
            <span>
              <span className="font-medium">Só consulta (o agente não grava nada)</span>
              <span className="block text-muted-foreground">
                Desmarque para ele também cadastrar, alterar e disparar ações. Mesmo assim nunca muda acessos ou senhas, nem faz o que pede a
                senha de uma pessoa (estornar baixa, excluir título, cancelar nota, registrar devolução).
              </span>
            </span>
          </label>
        </fieldset>

        <div className="space-y-2 border-t border-border pt-4 text-sm">
          <p role="status">
            <span className="font-medium">Chave: </span>
            {agente.temChave
              ? `ativa, terminada em “${agente.chaveFinal}”, gerada em ${dataHora(agente.chaveCriadaEm)} por ${agente.chaveCriadaPor || 'alguém'}.`
              : 'nenhuma chave ativa.'}
          </p>
          {chaveNova ? (
            <div className="space-y-2 rounded-md border border-amber-500/60 bg-amber-50 p-3 dark:bg-amber-950/30">
              <label htmlFor={`${p}-chave-nova`} className="text-sm font-medium">
                Chave nova — copie agora, ela não aparece de novo
              </label>
              <input id={`${p}-chave-nova`} name={`${p}-chave-nova`} readOnly value={chaveNova} className={`${classesCampo} font-mono text-xs`} onFocus={(e) => e.target.select()} />
              <button type="button" name={`${p}-copiar-chave`} className={botaoSecundario} onClick={() => void copiar('chave', chaveNova)}>
                {copiado === 'chave' ? 'Chave copiada' : 'Copiar chave'}
              </button>
            </div>
          ) : null}
        </div>

        {confirmando ? (
          <div className="space-y-2 rounded-md border border-border p-3 text-sm" role="alertdialog" aria-label={`Confirmar ação no agente ${agente.nome}`}>
            <p>{textoConfirmacao}</p>
            <div className="flex flex-wrap gap-2">
              <BotaoPrimario type="button" name={`${p}-confirmar`} disabled={ocupado} onClick={() => void confirmar()}>
                {rotuloConfirmacao}
              </BotaoPrimario>
              <button type="button" name={`${p}-cancelar`} className={botaoSecundario} disabled={ocupado} onClick={() => setConfirmando(null)}>
                Não
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <BotaoPrimario type="button" name={`${p}-salvar`} onClick={() => void salvar()} disabled={ocupado}>
              {ocupado ? 'Aguarde…' : 'Salvar agente'}
            </BotaoPrimario>
            <button
              type="button"
              name={`${p}-gerar-chave`}
              className={botaoSecundario}
              disabled={ocupado}
              // Sem chave ainda não há o que invalidar: gera direto, sem perguntar.
              onClick={() => (agente.temChave ? setConfirmando('gerar') : void gerarChave())}
            >
              {agente.temChave ? 'Gerar chave nova' : 'Gerar chave'}
            </button>
            {agente.temChave ? (
              <button type="button" name={`${p}-revogar-chave`} className={botaoSecundario} disabled={ocupado} onClick={() => setConfirmando('revogar')}>
                Revogar chave
              </button>
            ) : null}
            <button type="button" name={`${p}-excluir`} className={`${botaoSecundario} text-destructive`} disabled={ocupado} onClick={() => setConfirmando('excluir')}>
              Excluir agente
            </button>
          </div>
        )}
        {mensagem ? (
          <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-emerald-600 dark:text-emerald-400'}>
            {mensagem.texto}
          </p>
        ) : null}

        <details className="rounded-md border border-border p-3 text-sm" open={!!chaveNova}>
          <summary className="cursor-pointer font-medium">Como ligar o Claude a este agente</summary>
          <div className="mt-3 space-y-4">
            <p className="text-muted-foreground">
              No Claude este agente aparece como “{servidor}”. {chaveNova ? 'Os textos abaixo já estão com a chave nova.' : 'Troque COLE_A_CHAVE_AQUI pela chave deste agente.'}
            </p>
            <div className="space-y-2 rounded-md border border-border p-3">
              <p className="font-medium">Pela internet (claude.ai no site e no celular) — sem programa no computador</p>
              <p className="text-muted-foreground" role="status">
                {publicado
                  ? 'No Claude, abra Conectores › Adicionar conector personalizado e preencha com os dados abaixo.'
                  : 'Só funciona com o ERP publicado na internet com HTTPS. Você está abrindo o sistema por um endereço local, então o endereço abaixo ainda não serve para o claude.ai: abra esta tela pelo endereço público para ver o certo.'}
              </p>
              <label htmlFor={`${p}-mcp-url`} className="block font-medium">
                Endereço do servidor (URL)
              </label>
              <input id={`${p}-mcp-url`} name={`${p}-mcp-url`} readOnly value={enderecoMcp} className={`${classesCampo} font-mono text-xs`} onFocus={(e) => e.target.select()} />
              <button type="button" name={`${p}-copiar-mcp-url`} className={botaoSecundario} onClick={() => void copiar('mcp-url', enderecoMcp)}>
                {copiado === 'mcp-url' ? 'Endereço copiado' : 'Copiar endereço'}
              </button>
              <label htmlFor={`${p}-mcp-cabecalho`} className="block font-medium">
                Entrada: escolha “Chave de API” (API key) enviada no cabeçalho Authorization, com este valor
              </label>
              <input id={`${p}-mcp-cabecalho`} name={`${p}-mcp-cabecalho`} readOnly value={`Bearer ${chaveNoTexto}`} className={`${classesCampo} font-mono text-xs`} onFocus={(e) => e.target.select()} />
              <button type="button" name={`${p}-copiar-mcp-cabecalho`} className={botaoSecundario} onClick={() => void copiar('mcp-cabecalho', `Bearer ${chaveNoTexto}`)}>
                {copiado === 'mcp-cabecalho' ? 'Valor copiado' : 'Copiar valor'}
              </button>
              <p className="text-muted-foreground">
                Se a janela não mostrar “Chave de API”, escolha “Sem login” e adicione em “Cabeçalhos da requisição” o cabeçalho Authorization com
                o mesmo valor. Não escolha OAuth.
              </p>
              <label htmlFor={`${p}-comando-remoto`} className="block font-medium">
                Claude Code pela internet — rode este comando no terminal, uma vez
              </label>
              <textarea id={`${p}-comando-remoto`} name={`${p}-comando-remoto`} readOnly rows={3} value={comandoRemoto} className={`${classesCampo} h-auto font-mono text-xs`} />
              <button type="button" name={`${p}-copiar-comando-remoto`} className={botaoSecundario} onClick={() => void copiar('comando-remoto', comandoRemoto)}>
                {copiado === 'comando-remoto' ? 'Comando copiado' : 'Copiar comando'}
              </button>
            </div>
            <p className="font-medium">No mesmo computador do ERP (sem internet)</p>
            <div className="space-y-2">
              <label htmlFor={`${p}-comando`} className="font-medium">
                Claude Code — rode este comando no terminal, uma vez
              </label>
              <textarea id={`${p}-comando`} name={`${p}-comando`} readOnly rows={3} value={comandoClaudeCode} className={`${classesCampo} h-auto font-mono text-xs`} />
              <button type="button" name={`${p}-copiar-comando`} className={botaoSecundario} onClick={() => void copiar('comando', comandoClaudeCode)}>
                {copiado === 'comando' ? 'Comando copiado' : 'Copiar comando'}
              </button>
            </div>
            <div className="space-y-2">
              <label htmlFor={`${p}-json`} className="font-medium">
                Claude Desktop — em Configurações › Desenvolvedor › Editar configuração, junte ao arquivo claude_desktop_config.json e reabra o
                aplicativo
              </label>
              <textarea id={`${p}-json`} name={`${p}-json`} readOnly rows={12} value={jsonClaudeDesktop} className={`${classesCampo} h-auto font-mono text-xs`} />
              <button type="button" name={`${p}-copiar-json`} className={botaoSecundario} onClick={() => void copiar('json', jsonClaudeDesktop)}>
                {copiado === 'json' ? 'Configuração copiada' : 'Copiar configuração'}
              </button>
              <p className="text-muted-foreground">Com mais de um agente, ponha todos dentro do mesmo “mcpServers”, cada um com o seu nome e a sua chave.</p>
            </div>
          </div>
        </details>
      </div>
    </CardPadrao>
  )
}

export function PainelAgenteClaude() {
  const [agentes, setAgentes] = useState<Agente[]>([])
  const [conexao, setConexao] = useState<Conexao | null>(null)
  const [cargos, setCargos] = useState<Cargo[]>([])
  const [carregando, setCarregando] = useState(true)
  const [criando, setCriando] = useState(false)
  const [mensagem, setMensagem] = useState<Mensagem | null>(null)
  const [nomeNovo, setNomeNovo] = useState('')
  const [cargoNovo, setCargoNovo] = useState('')
  // Chaves recém-geradas, por agente: somem ao sair da tela.
  const [chavesNovas, setChavesNovas] = useState<Record<string, string>>({})

  function aplicar(data: RespostaAgentes) {
    setAgentes(data.agentes ?? [])
    setConexao(data.conexao)
    if (data.chave && data.agenteId) setChavesNovas((c) => ({ ...c, [data.agenteId as string]: data.chave as string }))
  }

  useEffect(() => {
    Promise.all([clienteHttp.get<RespostaAgentes>('/agente-claude'), clienteHttp.get<{ cargos?: Cargo[] }>('/cargos')])
      .then(([config, lista]) => {
        aplicar(config.data)
        setCargos((lista.data.cargos ?? []).filter((c) => c.ativo !== false).sort((a, b) => String(a.nome ?? '').localeCompare(String(b.nome ?? ''), 'pt-BR')))
      })
      .catch((e) => setMensagem({ texto: extrairMensagemApi(e, 'Não foi possível carregar os agentes.'), erro: true }))
      .finally(() => setCarregando(false))
  }, [])

  async function criar() {
    if (!nomeNovo.trim()) {
      setMensagem({ texto: 'Dê um nome ao agente (ex.: Financeiro, Compras).', erro: true })
      return
    }
    setCriando(true)
    setMensagem(null)
    try {
      const { data } = await clienteHttp.post<RespostaAgentes>('/agente-claude', { nome: nomeNovo, cargoId: cargoNovo || null, habilitado: false, somenteConsulta: true })
      aplicar(data)
      setMensagem({ texto: `Agente “${nomeNovo.trim()}” criado, desligado e em só consulta. Confira o cargo, ligue e gere a chave no cartão dele, abaixo.`, erro: false })
      setNomeNovo('')
      setCargoNovo('')
    } catch (e) {
      setMensagem({ texto: extrairMensagemApi(e, 'Não foi possível criar o agente.'), erro: true })
    } finally {
      setCriando(false)
    }
  }

  return (
    <div className="space-y-4">
      <CardPadrao titulo="Agentes Claude (IA)">
        <div className="max-w-3xl space-y-4">
          <p className="text-sm text-muted-foreground">
            Liga o Claude (claude.ai, Claude Desktop ou Claude Code) direto ao sistema, sem abrir o navegador. Crie um agente para cada área — Financeiro,
            Compras, Vendas… Cada agente tem a sua chave e um cargo: vale o que o cargo permite, e tudo o que o agente grava aparece na Auditoria como
            “Agente Claude: nome do agente”.
          </p>
          <p className="text-sm text-muted-foreground">
            O agente não é funcionário: não precisa de CPF e não aparece no ponto nem na folha. O melhor é criar em Pessoas › Cargos um cargo
            para cada agente (ex.: “Agente Financeiro”), só com as telas daquela área. O ERP precisa estar no ar para o Claude conseguir
            trabalhar; publicado na internet, o Claude liga direto nele, sem computador no meio.
          </p>

          <fieldset className="space-y-3 rounded-md border border-border p-3" disabled={carregando || criando}>
            <legend className="px-1 text-sm font-medium">Novo agente</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <InputPadrao
                rotulo="Nome do agente (área)"
                id="agente-novo-nome"
                name="agente-novo-nome"
                placeholder="Ex.: Financeiro"
                maxLength={40}
                value={nomeNovo}
                onChange={(e) => setNomeNovo(e.target.value)}
              />
              <div className="space-y-1">
                <label htmlFor="agente-novo-cargo" className="text-sm font-medium">
                  Cargo do agente (o que ele pode ver e fazer)
                </label>
                <select id="agente-novo-cargo" name="agente-novo-cargo" className={classesCampo} value={cargoNovo} onChange={(e) => setCargoNovo(e.target.value)}>
                  <OpcoesDeCargo cargos={cargos} />
                </select>
              </div>
            </div>
            <BotaoPrimario type="button" name="agente-novo-criar" onClick={() => void criar()} disabled={carregando || criando}>
              {criando ? 'Criando…' : 'Criar agente'}
            </BotaoPrimario>
          </fieldset>
          {mensagem ? (
            <p role={mensagem.erro ? 'alert' : 'status'} className={mensagem.erro ? 'text-sm text-destructive' : 'text-sm text-emerald-600 dark:text-emerald-400'}>
              {mensagem.texto}
            </p>
          ) : null}
          {!carregando && !agentes.length ? (
            <p className="text-sm" role="status">
              Nenhum agente cadastrado ainda.
            </p>
          ) : null}
        </div>
      </CardPadrao>

      {conexao
        ? agentes.map((a) => (
            <CartaoAgente key={a.id} agente={a} conexao={conexao} cargos={cargos} chaveNova={chavesNovas[a.id] ?? ''} aoAtualizar={aplicar} />
          ))
        : null}
    </div>
  )
}
