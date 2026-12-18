'use client'

/**
 * Controle de ponto › Portaria 671 (REP-P), dividido pelas abas da tela:
 *  - Configuração: empregador, formas de marcar, local da empresa e programa do leitor;
 *  - Fiscalização: arquivos AFD e AEJ, integridade das marcações e hora legal;
 *  - Digitais: cadastro das digitais dos colaboradores.
 * Cada bloco só deixa mexer no que o cargo libera (hooks/use-liberacoes-ponto); o servidor confere de novo.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, dataBr, hojeIsoLocal, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import type { ConfigRepP } from '@/lib/rh/rep-p'
import type { Funcionario } from '@/lib/funcionarios'
import { localizarAparelho } from '@/lib/rh/passkey-navegador'
import type { LiberacoesPonto } from '@/hooks/use-liberacoes-ponto'

const PORTA_LEITOR = 3335

type Empresa = { id: string; name: string; cnpj?: string }
type RespostaConfig = {
  config: ConfigRepP
  pendencias: string[]
  leitor: { configurado: boolean; porta: number; geradoEm: string | null; arquivo: string }
  totalMarcacoes: number
}
type Integridade = { total: number; problemas: { nsr: number; problema: string }[]; conferidoEm: string }
type HoraLegal = { ok: boolean; servidor?: string; diferencaMs?: number; mensagem?: string }
type CadastroDigital = { funcionarioId: string; quantidade: number; modo: string; termoAceitoEm: string; cadastradoPor: string }
type Mensagem = { tipo: 'sucesso' | 'erro'; texto: string } | null

/** Escrito na tela onde o cargo não libera a ação (o estado não fica só no botão apagado). */
export function SoConsulta({ children }: { children: string }) {
  return (
    <p className="text-sm text-muted-foreground" data-so-consulta>
      Só consulta: seu cargo não libera {children}.
    </p>
  )
}

function Campo({ id, rotulo, valor, aoMudar, dica, tipo = 'text' }: { id: string; rotulo: string; valor: string; aoMudar: (v: string) => void; dica?: string; tipo?: string }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="text-sm font-medium">
        {rotulo}
      </label>
      <input id={id} name={id} type={tipo} className={classesCampo} value={valor} onChange={(e) => aoMudar(e.target.value)} />
      {dica && <p className="text-xs text-muted-foreground">{dica}</p>}
    </div>
  )
}

function Marcador({ id, rotulo, marcado, aoMudar, dica, desligado }: { id: string; rotulo: string; marcado: boolean; aoMudar: (v: boolean) => void; dica?: string; desligado?: boolean }) {
  return (
    <div className="flex items-start gap-2">
      <input id={id} name={id} type="checkbox" className="mt-1 size-4" checked={marcado} disabled={desligado} onChange={(e) => aoMudar(e.target.checked)} />
      <label htmlFor={id} className="text-sm">
        {rotulo}
        {dica && <span className="block text-xs text-muted-foreground">{dica}</span>}
      </label>
    </div>
  )
}

function baixar(nome: string, base64: string) {
  const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
  const url = URL.createObjectURL(new Blob([bytes], { type: 'text/plain;charset=iso-8859-1' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  URL.revokeObjectURL(url)
}

function baixarTexto(nome: string, texto: string) {
  const url = URL.createObjectURL(new Blob([texto], { type: 'application/json;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = nome
  a.click()
  URL.revokeObjectURL(url)
}

// ─── Configuração carregada uma vez e dividida entre as abas ─────────────────

export type EstadoConfigPonto = { dados: RespostaConfig | null; erro: string; recarregar: () => Promise<void> }

export function useConfigPonto(): EstadoConfigPonto {
  const [dados, setDados] = useState<RespostaConfig | null>(null)
  const [erro, setErro] = useState('')

  const recarregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<RespostaConfig>('/ponto/config')
      setDados(data)
      setErro('')
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível carregar a configuração do ponto.'))
    }
  }, [])

  useEffect(() => {
    void recarregar()
  }, [recarregar])

  return { dados, erro, recarregar }
}

// ─── Aba Configuração ────────────────────────────────────────────────────────

export function PainelConfiguracaoPonto({ estado, pode }: { estado: EstadoConfigPonto; pode: LiberacoesPonto }) {
  const { dados, recarregar } = estado
  const [form, setForm] = useState<ConfigRepP | null>(null)
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [mensagem, setMensagem] = useState<Mensagem>(null)
  const [salvando, setSalvando] = useState(false)
  const [servidorLeitor, setServidorLeitor] = useState('http://localhost:3333')
  // Local da empresa (texto nos campos; o servidor confere e converte).
  const [localCelular, setLocalCelular] = useState({ latitude: '', longitude: '', raio: '200' })
  const [localizando, setLocalizando] = useState(false)
  const podeSalvar = pode.configEmpregador || pode.configMarcacao || pode.configLocal

  useEffect(() => {
    if (!dados) return
    setForm(dados.config)
    setLocalCelular({
      latitude: dados.config.celularLatitude === null ? '' : String(dados.config.celularLatitude),
      longitude: dados.config.celularLongitude === null ? '' : String(dados.config.celularLongitude),
      raio: String(dados.config.celularRaioMetros),
    })
  }, [dados])

  useEffect(() => {
    clienteHttp
      .get<{ empresas: Empresa[] }>('/companies')
      .then(({ data }) => setEmpresas(data.empresas ?? []))
      .catch(() => setEmpresas([]))
  }, [])

  // O leitor fala com o ERP pelo mesmo endereço em que esta tela foi aberta.
  useEffect(() => {
    setServidorLeitor(window.location.origin)
  }, [])

  async function usarLocalDesteAparelho() {
    setLocalizando(true)
    setMensagem(null)
    const local = await localizarAparelho()
    setLocalizando(false)
    if (!local) return setMensagem({ tipo: 'erro', texto: 'Este aparelho não informou a localização. Permita a localização no navegador ou digite a latitude e a longitude.' })
    setLocalCelular((l) => ({ ...l, latitude: local.latitude.toFixed(6), longitude: local.longitude.toFixed(6) }))
    setMensagem({ tipo: 'sucesso', texto: `Local preenchido (precisão de ${Math.round(local.precisaoMetros)} m). Confira e clique em "Salvar configuração do ponto".` })
  }

  function alterar<K extends keyof ConfigRepP>(chave: K, valor: ConfigRepP[K]) {
    setForm((f) => (f ? { ...f, [chave]: valor } : f))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setSalvando(true)
    setMensagem(null)
    try {
      await clienteHttp.put('/ponto/config', { ...form, celularLatitude: localCelular.latitude, celularLongitude: localCelular.longitude, celularRaioMetros: localCelular.raio })
      setMensagem({ tipo: 'sucesso', texto: 'Configuração do registro de ponto salva.' })
      await recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível salvar.') })
    } finally {
      setSalvando(false)
    }
  }

  async function gerarChave() {
    if (
      dados?.leitor.configurado &&
      !window.confirm('Já existe uma chave. Gerar outra desliga o leitor até o arquivo novo ser colocado no computador dele e o programa ser reiniciado. Continuar?')
    )
      return
    try {
      const { data } = await clienteHttp.post<{ nomeArquivo: string; conteudo: string }>('/ponto/chave-leitor', { servidor: servidorLeitor.trim().replace(/\/+$/, '') })
      baixarTexto(data.nomeArquivo, data.conteudo)
      setMensagem({
        tipo: 'sucesso',
        texto: `Chave gerada e arquivo ${data.nomeArquivo} baixado. Salve-o na pasta do programa do leitor, ao lado do “Leitor de digital.bat”, e abra (ou reinicie) o programa. O arquivo só é baixado agora: guarde-o.`,
      })
      await recarregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar a chave.') })
    }
  }

  async function baixarPrograma() {
    setMensagem(null)
    try {
      const { data } = await clienteHttp.get<{ arquivos: { nome: string; conteudoBase64: string }[] }>('/ponto/programa-leitor')
      // Um por vez, com intervalo: o navegador bloqueia vários downloads disparados juntos.
      for (const arquivo of data.arquivos) {
        baixar(arquivo.nome, arquivo.conteudoBase64)
        await new Promise((r) => setTimeout(r, 600))
      }
      setMensagem({
        tipo: 'sucesso',
        texto: `${data.arquivos.length} arquivos baixados (${data.arquivos.map((a) => a.nome).join(', ')}). Coloque todos na mesma pasta no computador do leitor. Se o navegador perguntar, permita baixar vários arquivos.`,
      })
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível baixar o programa do leitor.') })
    }
  }

  return (
    <section aria-labelledby="titulo-config-ponto" className="space-y-6">
      <div className="space-y-1">
        <h2 id="titulo-config-ponto" className="text-base font-semibold">
          Configuração do registro de ponto (Portaria 671 — REP-P)
        </h2>
        <p className="text-sm text-muted-foreground">Dados do empregador, como o colaborador pode marcar, local da empresa e o programa do leitor de digital.</p>
      </div>

      {estado.erro && <Aviso tipo="erro">{estado.erro}</Aviso>}
      {mensagem && <Aviso tipo={mensagem.tipo === 'erro' ? 'erro' : 'sucesso'}>{mensagem.texto}</Aviso>}

      {dados && dados.pendencias.length > 0 && (
        <Aviso tipo="alerta">
          <p className="font-medium">Para atender à Portaria ainda falta:</p>
          <ul className="list-disc pl-5">
            {dados.pendencias.map((p) => (
              <li key={p}>{p}</li>
            ))}
            <li>Certificado digital e-CNPJ (ICP-Brasil) para assinar o AFD, o AEJ e os comprovantes — ainda não ligado no sistema.</li>
            <li>Conferir os leiautes do AFD e do AEJ com o texto oficial vigente da Portaria antes de entregar à fiscalização.</li>
          </ul>
        </Aviso>
      )}

      {form && (
        <form className="space-y-5" onSubmit={(e) => void salvar(e)}>
          <fieldset className="space-y-3 rounded-md border border-border p-4" disabled={!pode.configEmpregador}>
            <legend className="px-1 text-sm font-semibold">Empregador e programa</legend>
            {!pode.configEmpregador && <SoConsulta>alterar os dados do empregador e do programa</SoConsulta>}
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor="rep-empresa" className="text-sm font-medium">
                  Empresa (empregador)
                </label>
                <select id="rep-empresa" name="rep-empresa" className={classesCampo} value={form.empresaId} onChange={(e) => alterar('empresaId', e.target.value)}>
                  <option value="">Escolha a empresa</option>
                  {empresas.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} {e.cnpj ? `(${e.cnpj})` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <Campo id="rep-local" rotulo="Local de prestação do serviço" valor={form.localPrestacao} aoMudar={(v) => alterar('localPrestacao', v)} dica="Endereço onde o ponto é registrado; sai no comprovante." />
              <Campo id="rep-cno" rotulo="CNO ou CAEPF (se houver)" valor={form.cnoCaepf} aoMudar={(v) => alterar('cnoCaepf', v)} />
              <Campo id="rep-inpi" rotulo="Número do registro do programa no INPI" valor={form.numeroInpi} aoMudar={(v) => alterar('numeroInpi', v)} dica="Obrigatório para o REP-P. Sai no AFD e no comprovante." />
              <Campo id="rep-dev-doc" rotulo="CNPJ ou CPF de quem desenvolve o programa" valor={form.desenvolvedorDocumento} aoMudar={(v) => alterar('desenvolvedorDocumento', v)} />
              <Campo id="rep-dev-razao" rotulo="Nome ou razão social de quem desenvolve" valor={form.desenvolvedorRazao} aoMudar={(v) => alterar('desenvolvedorRazao', v)} />
              <Campo id="rep-dev-email" rotulo="E-mail de quem desenvolve" tipo="email" valor={form.desenvolvedorEmail} aoMudar={(v) => alterar('desenvolvedorEmail', v)} />
            </div>
          </fieldset>

          <fieldset className="space-y-3 rounded-md border border-border p-4" disabled={!pode.configMarcacao}>
            <legend className="px-1 text-sm font-semibold">Como o colaborador pode marcar</legend>
            {!pode.configMarcacao && <SoConsulta>alterar as formas de marcar</SoConsulta>}
            <Marcador id="rep-senha-terminal" rotulo="CPF e senha no terminal, quando a digital não for lida" marcado={form.permitirSenhaNoTerminal} aoMudar={(v) => alterar('permitirSenhaNoTerminal', v)} />
            <Marcador id="rep-simulador" rotulo="Permitir leitor simulado (somente para testes)" marcado={form.permitirSimulador} aoMudar={(v) => alterar('permitirSimulador', v)} dica="As marcações simuladas ficam identificadas. Desligue antes de usar o ponto de verdade." />
            <Marcador
              id="rep-celular"
              rotulo="Celular do próprio colaborador (digital, rosto ou bloqueio de tela do aparelho)"
              marcado={form.permitirCelular}
              aoMudar={(v) => alterar('permitirCelular', v)}
              dica="Cada colaborador ativa o aparelho pelo link gerado na aba Celulares."
            />
          </fieldset>

          <fieldset className="space-y-3 rounded-md border border-border p-4" disabled={!pode.configLocal}>
            <legend className="px-1 text-sm font-semibold">Local da empresa (marcações pelo celular)</legend>
            {!pode.configLocal && <SoConsulta>alterar o local da empresa</SoConsulta>}
            <p className="text-xs text-muted-foreground">
              Serve para avisar quando uma marcação pelo celular for feita longe da empresa. É só um aviso para o gestor: a marcação nunca é recusada por causa do lugar.
              Deixe em branco para registrar a localização sem comparar.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Campo id="rep-celular-latitude" rotulo="Latitude" valor={localCelular.latitude} aoMudar={(v) => setLocalCelular((l) => ({ ...l, latitude: v }))} dica="Ex.: -15.793889" />
              <Campo id="rep-celular-longitude" rotulo="Longitude" valor={localCelular.longitude} aoMudar={(v) => setLocalCelular((l) => ({ ...l, longitude: v }))} dica="Ex.: -47.882778" />
              <Campo id="rep-celular-raio" rotulo="Raio aceito (metros)" tipo="number" valor={localCelular.raio} aoMudar={(v) => setLocalCelular((l) => ({ ...l, raio: v }))} dica="De 20 a 50000. Padrão: 200." />
            </div>
            <Button type="button" variant="outline" name="usar-local-deste-aparelho" onClick={() => void usarLocalDesteAparelho()} disabled={localizando}>
              {localizando ? 'Buscando a localização...' : 'Usar a localização deste aparelho'}
            </Button>
          </fieldset>

          {podeSalvar && (
            <BotaoPrimario type="submit" name="salvar-config-ponto" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar configuração do ponto'}
            </BotaoPrimario>
          )}
          {dados?.config.atualizadoEm && (
            <p className="text-xs text-muted-foreground">
              Última alteração: {new Date(dados.config.atualizadoEm).toLocaleString('pt-BR')} por {dados.config.atualizadoPor}
            </p>
          )}
        </form>
      )}

      <section aria-labelledby="titulo-leitor-config" className="space-y-3 rounded-md border border-border p-4">
        <h3 id="titulo-leitor-config" className="text-sm font-semibold">
          Programa do leitor de digital
        </h3>
        <p className="text-sm">
          Situação: <strong>{dados?.leitor.configurado ? `chave gerada em ${new Date(dados.leitor.geradoEm!).toLocaleString('pt-BR')}` : 'chave ainda não gerada'}</strong>
        </p>
        <ol className="list-decimal space-y-1 pl-5 text-sm">
          <li>No computador do leitor, instale o driver do Hamster e o kit eNBSP da Nitgen, e o Node.js (versão LTS, em nodejs.org).</li>
          <li>Baixe o programa do leitor (botão abaixo) e coloque os arquivos em uma pasta, por exemplo C:\LeitorDigital.</li>
          <li>Gere a chave do leitor (botão abaixo) e salve o arquivo baixado nessa mesma pasta.</li>
          <li>Abra o “Leitor de digital.bat” e deixe a janela aberta.</li>
          <li>
            No navegador desse computador, abra a tela de bater ponto:{' '}
            <Link href="/terminal-ponto" className="underline" target="_blank">
              {servidorLeitor.replace(/\/+$/, '')}/terminal-ponto
            </Link>
          </li>
        </ol>
        {pode.leitor ? (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Campo id="leitor-servidor" rotulo="Endereço do ERP visto pelo computador do leitor" valor={servidorLeitor} aoMudar={setServidorLeitor} dica="É o endereço que aparece no navegador ao usar o sistema." />
              <Button type="button" variant="outline" name="baixar-programa-leitor" onClick={() => void baixarPrograma()}>
                Baixar programa do leitor
              </Button>
              <Button type="button" variant="outline" name="gerar-chave-leitor" onClick={() => void gerarChave()}>
                {dados?.leitor.configurado ? 'Gerar nova chave do leitor' : 'Gerar chave do leitor'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              A chave é um arquivo (agente-biometria.json) baixado só no momento em que é gerada: quem tiver esse arquivo consegue registrar ponto, então guarde-o apenas no
              computador do leitor. Se ele se perder, gere outra.
            </p>
          </>
        ) : (
          <SoConsulta>baixar o programa nem gerar a chave do leitor</SoConsulta>
        )}
      </section>
    </section>
  )
}

// ─── Aba Fiscalização ────────────────────────────────────────────────────────

export function PainelFiscalizacao({ estado, competencia, pode }: { estado: EstadoConfigPonto; competencia: string; pode: LiberacoesPonto }) {
  const { dados } = estado
  const [mensagem, setMensagem] = useState<Mensagem>(null)
  const [inicio, setInicio] = useState(`${competencia}-01`)
  const [fim, setFim] = useState(hojeIsoLocal())
  const [integridade, setIntegridade] = useState<Integridade | null>(null)
  const [horaLegal, setHoraLegal] = useState<HoraLegal | null>(null)
  const [ocupado, setOcupado] = useState('')

  useEffect(() => {
    setInicio(`${competencia}-01`)
  }, [competencia])

  async function gerarArquivo(tipo: 'afd' | 'aej') {
    setMensagem(null)
    setOcupado(tipo)
    try {
      const { data } = await clienteHttp.get<{ nome: string; conteudoBase64: string }>(`/ponto/${tipo}`, { params: { inicio, fim } })
      baixar(data.nome, data.conteudoBase64)
      setMensagem({ tipo: 'sucesso', texto: `Arquivo ${data.nome} gerado (sem assinatura digital: falta o certificado e-CNPJ).` })
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar o arquivo.') })
    } finally {
      setOcupado('')
    }
  }

  async function conferirIntegridade() {
    setOcupado('integridade')
    try {
      const { data } = await clienteHttp.get<Integridade>('/ponto/integridade')
      setIntegridade(data)
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível conferir.') })
    } finally {
      setOcupado('')
    }
  }

  async function conferirHora() {
    setHoraLegal(null)
    setOcupado('hora')
    try {
      const { data } = await clienteHttp.get<HoraLegal>('/ponto/hora-legal')
      setHoraLegal(data)
    } catch (e) {
      setHoraLegal({ ok: false, mensagem: mensagemDeErroApi(e, 'Não foi possível consultar a hora legal.') })
    } finally {
      setOcupado('')
    }
  }

  const diferenca = horaLegal?.diferencaMs ?? 0

  return (
    <section aria-labelledby="titulo-fiscalizacao" className="space-y-6">
      <div className="space-y-1">
        <h2 id="titulo-fiscalizacao" className="text-base font-semibold">
          Fiscalização (Portaria 671)
        </h2>
        <p className="text-sm text-muted-foreground">Arquivos que o fiscal pede e a conferência de que as marcações não foram alteradas.</p>
      </div>

      {mensagem && <Aviso tipo={mensagem.tipo === 'erro' ? 'erro' : 'sucesso'}>{mensagem.texto}</Aviso>}
      {dados && dados.pendencias.length > 0 && (
        <Aviso tipo="alerta">Ainda há {dados.pendencias.length} pendência(s) da Portaria na aba Configuração. Os arquivos saem incompletos até elas serem resolvidas.</Aviso>
      )}

      <section aria-labelledby="titulo-arquivos" className="space-y-3 rounded-md border border-border p-4">
        <h3 id="titulo-arquivos" className="text-sm font-semibold">
          Arquivos para a fiscalização
        </h3>
        {pode.exportar ? (
          <>
            <div className="flex flex-wrap items-end gap-3">
              <Campo id="arquivo-inicio" rotulo="Data inicial" tipo="date" valor={inicio} aoMudar={setInicio} />
              <Campo id="arquivo-fim" rotulo="Data final" tipo="date" valor={fim} aoMudar={setFim} />
              <Button type="button" variant="outline" name="gerar-afd" onClick={() => void gerarArquivo('afd')} disabled={!!ocupado}>
                {ocupado === 'afd' ? 'Gerando...' : 'Gerar AFD (marcações)'}
              </Button>
              <Button type="button" variant="outline" name="gerar-aej" onClick={() => void gerarArquivo('aej')} disabled={!!ocupado}>
                {ocupado === 'aej' ? 'Gerando...' : 'Gerar AEJ (jornada tratada)'}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Período de {dataBr(inicio)} a {dataBr(fim)}. {dados ? `${dados.totalMarcacoes} marcação(ões) no registro de ponto.` : ''} Os arquivos saem sem assinatura digital até o certificado e-CNPJ ser ligado.
            </p>
          </>
        ) : (
          <SoConsulta>exportar o AFD e o AEJ</SoConsulta>
        )}
      </section>

      <section aria-labelledby="titulo-integridade" className="space-y-3 rounded-md border border-border p-4">
        <h3 id="titulo-integridade" className="text-sm font-semibold">
          Integridade e hora legal
        </h3>
        {pode.integridade ? (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" name="conferir-integridade" onClick={() => void conferirIntegridade()} disabled={!!ocupado}>
              {ocupado === 'integridade' ? 'Conferindo...' : 'Conferir integridade das marcações'}
            </Button>
            <Button type="button" variant="outline" name="conferir-hora-legal" onClick={() => void conferirHora()} disabled={!!ocupado}>
              {ocupado === 'hora' ? 'Consultando...' : 'Conferir relógio com a hora legal (ntp.br)'}
            </Button>
          </div>
        ) : (
          <SoConsulta>conferir a integridade nem a hora legal</SoConsulta>
        )}
        {integridade && (
          <Aviso tipo={integridade.problemas.length ? 'erro' : 'sucesso'}>
            {integridade.problemas.length ? (
              <>
                <p className="font-medium">
                  {integridade.problemas.length} problema(s) em {integridade.total} marcação(ões):
                </p>
                <ul className="list-disc pl-5">
                  {integridade.problemas.slice(0, 20).map((p, i) => (
                    <li key={i}>
                      NSR {String(p.nsr).padStart(9, '0')}: {p.problema}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              `Íntegro: ${integridade.total} marcação(ões) conferidas, nenhuma alterada ou removida.`
            )}
          </Aviso>
        )}
        {horaLegal && (
          <Aviso tipo={!horaLegal.ok ? 'erro' : Math.abs(diferenca) > 30_000 ? 'alerta' : 'sucesso'}>
            {horaLegal.ok
              ? `Relógio do servidor ${Math.abs(diferenca) < 1000 ? 'certo' : `${diferenca > 0 ? 'atrasado' : 'adiantado'} ${(Math.abs(diferenca) / 1000).toFixed(1)} s`} em relação à hora legal (${horaLegal.servidor}).${Math.abs(diferenca) > 30_000 ? ' Acerte o relógio do Windows (Data e hora › Sincronizar agora, servidor a.ntp.br).' : ''}`
              : horaLegal.mensagem}
          </Aviso>
        )}
      </section>
    </section>
  )
}

// ─── Aba Digitais ────────────────────────────────────────────────────────────

type SituacaoLeitor = 'conferindo' | 'aberto' | 'fechado'

export function PainelDigitais({ funcionarios, simuladorLiberado, pode }: { funcionarios: Funcionario[]; simuladorLiberado: boolean; pode: LiberacoesPonto }) {
  const [cadastros, setCadastros] = useState<CadastroDigital[]>([])
  const [funcionarioId, setFuncionarioId] = useState('')
  const [termo, setTermo] = useState(false)
  const [capturadas, setCapturadas] = useState<string[]>([])
  const [modo, setModo] = useState<'nitgen' | 'simulador'>('nitgen')
  const [lendo, setLendo] = useState(false)
  const [mensagem, setMensagem] = useState<Mensagem>(null)
  const [leitor, setLeitor] = useState<SituacaoLeitor>('conferindo')
  const [aparelho, setAparelho] = useState('')

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ digitais: CadastroDigital[] }>('/ponto/digitais')
      setCadastros(data.digitais)
    } catch {
      setCadastros([])
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  // O programa do leitor roda no computador onde o leitor está ligado e diz se o aparelho responde.
  const conferirLeitor = useCallback(async () => {
    setLeitor('conferindo')
    setAparelho('')
    try {
      const r = await fetch(`http://localhost:${PORTA_LEITOR}/status`)
      const dados = (await r.json().catch(() => ({}))) as { leitorOk?: boolean; leitor?: string; modo?: string; mensagem?: string }
      setLeitor('aberto')
      setAparelho(!r.ok ? (dados.mensagem ?? 'o programa respondeu com erro') : dados.leitorOk ? (dados.modo === 'simulador' ? 'leitor simulado' : 'leitor conectado') : `leitor com problema: ${dados.leitor ?? 'sem resposta'}`)
    } catch {
      setLeitor('fechado')
    }
  }, [])

  useEffect(() => {
    if (pode.digitaisCadastrar) void conferirLeitor()
  }, [pode.digitaisCadastrar, conferirLeitor])

  async function capturar() {
    setMensagem(null)
    setLendo(true)
    try {
      const r = await fetch(`http://localhost:${PORTA_LEITOR}/cadastrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const dados = (await r.json()) as { ok?: boolean; modo?: 'nitgen' | 'simulador'; digitais?: string[]; mensagem?: string }
      setLeitor('aberto')
      if (!r.ok || !dados.digitais?.length) throw new Error(dados.mensagem ?? 'A digital não foi capturada.')
      setModo(dados.modo ?? 'nitgen')
      setCapturadas((c) => [...c, ...dados.digitais!])
    } catch (e) {
      if (e instanceof TypeError) setLeitor('fechado')
      const texto = e instanceof TypeError ? 'O programa do leitor não está aberto neste computador.' : e instanceof Error ? e.message : 'Falha na captura.'
      setMensagem({ tipo: 'erro', texto })
    } finally {
      setLendo(false)
    }
  }

  async function salvar() {
    setMensagem(null)
    if (!funcionarioId) return setMensagem({ tipo: 'erro', texto: 'Escolha o colaborador.' })
    if (!termo) return setMensagem({ tipo: 'erro', texto: 'Confirme o termo de ciência do uso da digital.' })
    if (!capturadas.length) return setMensagem({ tipo: 'erro', texto: 'Capture pelo menos uma digital.' })
    try {
      await clienteHttp.post('/ponto/digitais', { funcionarioId, digitais: capturadas, modo, termoAceito: true })
      setMensagem({ tipo: 'sucesso', texto: `${capturadas.length} digital(is) salva(s).` })
      setCapturadas([])
      setTermo(false)
      setFuncionarioId('')
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível salvar as digitais.') })
    }
  }

  async function excluir(id: string, nome: string) {
    if (!window.confirm(`Excluir as digitais de ${nome}? Ele(a) precisará cadastrar de novo para usar o leitor.`)) return
    try {
      await clienteHttp.delete(`/ponto/digitais/${id}`)
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível excluir.') })
    }
  }

  const nomeDe = (id: string) => funcionarios.find((f) => f.id === id)?.nome ?? 'Colaborador removido'
  const semDigital = funcionarios.filter((f) => !cadastros.some((c) => c.funcionarioId === f.id))
  const passo = !funcionarioId ? 1 : !termo ? 2 : !capturadas.length ? 3 : 4

  return (
    <section aria-labelledby="titulo-digitais" className="space-y-6">
      <div className="space-y-1">
        <h2 id="titulo-digitais" className="text-base font-semibold">
          Digitais dos colaboradores
        </h2>
        <p className="text-sm text-muted-foreground">
          {cadastros.length} colaborador(es) com digital cadastrada, {semDigital.length} sem digital. A digital é dado sensível (LGPD): o sistema guarda só o código gerado pelo
          leitor, criptografado, nunca a imagem. Exclua as digitais no desligamento.
        </p>
      </div>

      {mensagem && <Aviso tipo={mensagem.tipo === 'erro' ? 'erro' : 'sucesso'}>{mensagem.texto}</Aviso>}

      <section aria-labelledby="titulo-nova-digital" className="space-y-4 rounded-md border border-border p-4">
        <h3 id="titulo-nova-digital" className="text-sm font-semibold">
          Cadastrar digital
        </h3>
        {!pode.digitaisCadastrar ? (
          <SoConsulta>cadastrar digitais</SoConsulta>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-muted/30 px-3 py-2 text-sm" role="status">
              <span>
                Leitor neste computador:{' '}
                <strong>{leitor === 'conferindo' ? 'conferindo...' : leitor === 'aberto' ? `programa aberto${aparelho ? ` — ${aparelho}` : ''}` : 'programa não encontrado'}</strong>
              </span>
              <Button type="button" variant="outline" size="sm" name="conferir-leitor" onClick={() => void conferirLeitor()} disabled={leitor === 'conferindo'}>
                Conferir de novo
              </Button>
            </div>
            {leitor === 'fechado' && (
              <Aviso tipo="alerta">
                Abra o “Leitor de digital.bat” neste computador e deixe a janela aberta. O cadastro precisa ser feito no computador onde o leitor está ligado. A instalação fica
                na aba Configuração.
              </Aviso>
            )}
            <p className="text-sm text-muted-foreground" role="status">
              Passo {passo} de 4: {passo === 1 ? 'escolha o colaborador' : passo === 2 ? 'confirme o termo de ciência' : passo === 3 ? 'capture a digital no leitor' : 'salve as digitais'}.
            </p>
            {/* Quatro passos em duas colunas: rótulo em cima, controle de mesma altura embaixo. */}
            <div className="grid gap-x-4 gap-y-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label htmlFor="digital-colaborador" className="block text-sm font-medium">
                  1. Colaborador
                </label>
                <select id="digital-colaborador" name="digital-colaborador" className={classesCampo} value={funcionarioId} onChange={(e) => setFuncionarioId(e.target.value)}>
                  <option value="">Escolha o colaborador</option>
                  {funcionarios.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.nome}
                      {cadastros.some((c) => c.funcionarioId === f.id) ? ' (já tem digital: será substituída)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">2. Termo de ciência</p>
                <label htmlFor="digital-termo" className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-input bg-background px-3 py-2 text-sm">
                  <input id="digital-termo" name="digital-termo" type="checkbox" className="size-4 shrink-0" checked={termo} onChange={(e) => setTermo(e.target.checked)} />
                  O colaborador leu e assinou o termo de uso da digital
                </label>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">3. Captura no leitor</p>
                <Button type="button" variant="outline" className="h-10 w-full" name="capturar-digital" onClick={() => void capturar()} disabled={lendo}>
                  {lendo ? 'Coloque o dedo no leitor...' : capturadas.length ? 'Capturar outro dedo' : 'Capturar digital no leitor'}
                </Button>
                <p className="text-sm text-muted-foreground" role="status">
                  {capturadas.length ? `${capturadas.length} digital(is) capturada(s)${modo === 'simulador' ? ' no simulador' : ''}.` : 'Nenhuma digital capturada.'}
                </p>
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-medium">4. Salvar</p>
                <div className="flex gap-2">
                  <BotaoPrimario type="button" className="h-10 flex-1 sm:w-full" name="salvar-digitais" onClick={() => void salvar()} disabled={lendo || !capturadas.length}>
                    Salvar digitais
                  </BotaoPrimario>
                  {capturadas.length > 0 && (
                    <Button type="button" variant="outline" className="h-10" name="descartar-digitais" onClick={() => setCapturadas([])} disabled={lendo}>
                      Descartar capturas
                    </Button>
                  )}
                </div>
                {!capturadas.length && <p className="text-sm text-muted-foreground">Fica disponível depois da captura.</p>}
              </div>
            </div>
            {modo === 'simulador' && capturadas.length > 0 && !simuladorLiberado && (
              <p className="text-xs text-destructive">O leitor simulado está desligado na configuração: estas digitais não serão aceitas.</p>
            )}
          </>
        )}
      </section>

      <div className="space-y-2">
        <h3 className="text-sm font-semibold">Quem já tem digital ({cadastros.length})</h3>
        {!pode.digitaisExcluir && cadastros.length > 0 && <SoConsulta>excluir digitais</SoConsulta>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-3 py-2 font-medium">Colaborador</th>
                <th className="px-3 py-2 font-medium">Digitais</th>
                <th className="px-3 py-2 font-medium">Termo aceito em</th>
                <th className="px-3 py-2 font-medium">Cadastrado por</th>
                {pode.digitaisExcluir && <th className="px-3 py-2 font-medium">Ações</th>}
              </tr>
            </thead>
            <tbody>
              {cadastros.length === 0 && (
                <tr>
                  <td colSpan={pode.digitaisExcluir ? 5 : 4} className="px-3 py-6 text-center text-muted-foreground">
                    Nenhuma digital cadastrada.
                  </td>
                </tr>
              )}
              {cadastros.map((c) => (
                <tr key={c.funcionarioId} className="border-b border-border last:border-0">
                  <td className="px-3 py-2 font-medium">{nomeDe(c.funcionarioId)}</td>
                  <td className="px-3 py-2">
                    {c.quantidade}
                    {c.modo === 'simulador' ? ' (simulador)' : ''}
                  </td>
                  <td className="px-3 py-2">{new Date(c.termoAceitoEm).toLocaleString('pt-BR')}</td>
                  <td className="px-3 py-2">{c.cadastradoPor}</td>
                  {pode.digitaisExcluir && (
                    <td className="px-3 py-2">
                      <Button type="button" variant="outline" size="sm" name={`excluir-digitais-${c.funcionarioId}`} onClick={() => void excluir(c.funcionarioId, nomeDe(c.funcionarioId))}>
                        Excluir digitais
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {semDigital.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Sem digital: {semDigital.slice(0, 12).map((f) => f.nome).join(', ')}
            {semDigital.length > 12 ? ` e mais ${semDigital.length - 12}` : ''}.
          </p>
        )}
      </div>
    </section>
  )
}
