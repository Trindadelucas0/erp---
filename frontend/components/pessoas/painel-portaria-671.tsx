'use client'

/**
 * Controle de ponto › Portaria 671 (REP-P): configuração do registro de ponto,
 * arquivos para a fiscalização (AFD e AEJ), integridade das marcações, hora legal,
 * chave do programa do leitor e cadastro das digitais dos colaboradores.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, dataBr, hojeIsoLocal, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import type { ConfigRepP } from '@/lib/rh/rep-p'
import type { Funcionario } from '@/lib/funcionarios'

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

function Marcador({ id, rotulo, marcado, aoMudar, dica }: { id: string; rotulo: string; marcado: boolean; aoMudar: (v: boolean) => void; dica?: string }) {
  return (
    <div className="flex items-start gap-2">
      <input id={id} name={id} type="checkbox" className="mt-1 size-4" checked={marcado} onChange={(e) => aoMudar(e.target.checked)} />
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

export function PainelPortaria671({ funcionarios, competencia }: { funcionarios: Funcionario[]; competencia: string }) {
  const [dados, setDados] = useState<RespostaConfig | null>(null)
  const [form, setForm] = useState<ConfigRepP | null>(null)
  const [empresas, setEmpresas] = useState<Empresa[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [inicio, setInicio] = useState(`${competencia}-01`)
  const [fim, setFim] = useState(hojeIsoLocal())
  const [integridade, setIntegridade] = useState<Integridade | null>(null)
  const [horaLegal, setHoraLegal] = useState<HoraLegal | null>(null)
  const [servidorLeitor, setServidorLeitor] = useState('http://localhost:3333')

  const carregar = useCallback(async () => {
    try {
      const [{ data }, empresasResp] = await Promise.all([
        clienteHttp.get<RespostaConfig>('/ponto/config'),
        clienteHttp.get<{ empresas: Empresa[] }>('/companies'),
      ])
      setDados(data)
      setForm(data.config)
      setEmpresas(empresasResp.data.empresas ?? [])
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar a configuração do ponto.') })
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  useEffect(() => {
    setInicio(`${competencia}-01`)
  }, [competencia])

  function alterar<K extends keyof ConfigRepP>(chave: K, valor: ConfigRepP[K]) {
    setForm((f) => (f ? { ...f, [chave]: valor } : f))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setSalvando(true)
    setMensagem(null)
    try {
      await clienteHttp.put('/ponto/config', form)
      setMensagem({ tipo: 'sucesso', texto: 'Configuração do registro de ponto salva.' })
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível salvar.') })
    } finally {
      setSalvando(false)
    }
  }

  async function gerarArquivo(tipo: 'afd' | 'aej') {
    setMensagem(null)
    try {
      const { data } = await clienteHttp.get<{ nome: string; conteudoBase64: string }>(`/ponto/${tipo}`, { params: { inicio, fim } })
      baixar(data.nome, data.conteudoBase64)
      setMensagem({ tipo: 'sucesso', texto: `Arquivo ${data.nome} gerado (sem assinatura digital: falta o certificado e-CNPJ).` })
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar o arquivo.') })
    }
  }

  async function conferirIntegridade() {
    try {
      const { data } = await clienteHttp.get<Integridade>('/ponto/integridade')
      setIntegridade(data)
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível conferir.') })
    }
  }

  async function conferirHora() {
    setHoraLegal(null)
    try {
      const { data } = await clienteHttp.get<HoraLegal>('/ponto/hora-legal')
      setHoraLegal(data)
    } catch (e) {
      setHoraLegal({ ok: false, mensagem: mensagemDeErroApi(e, 'Não foi possível consultar a hora legal.') })
    }
  }

  async function gerarChave() {
    if (dados?.leitor.configurado && !window.confirm('Já existe uma chave. Gerar outra desliga o leitor até ele ser reiniciado. Continuar?')) return
    try {
      await clienteHttp.post('/ponto/chave-leitor', { servidor: servidorLeitor })
      setMensagem({ tipo: 'sucesso', texto: 'Chave do leitor gerada. Abra (ou reinicie) o programa do leitor neste computador.' })
      await carregar()
    } catch (e) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível gerar a chave.') })
    }
  }

  const diferenca = horaLegal?.diferencaMs ?? 0

  return (
    <CardPadrao>
      <section aria-labelledby="titulo-portaria" className="space-y-6">
        <div className="space-y-1">
          <h2 id="titulo-portaria" className="text-lg font-semibold">
            Portaria 671 — registro de ponto (REP-P)
          </h2>
          <p className="text-sm text-muted-foreground">
            Dados do empregador, arquivos para a fiscalização, conferência das marcações e leitor de digital.{' '}
            <Link href="/terminal-ponto" className="underline" target="_blank">
              Abrir o terminal de ponto
            </Link>
          </p>
        </div>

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
          <form className="space-y-4" onSubmit={(e) => void salvar(e)}>
            <fieldset className="grid gap-4 sm:grid-cols-2">
              <legend className="mb-2 text-sm font-semibold">Empregador e programa</legend>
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
            </fieldset>
            <fieldset className="space-y-3">
              <legend className="mb-2 text-sm font-semibold">Como o colaborador pode marcar</legend>
              <Marcador id="rep-senha-terminal" rotulo="CPF e senha no terminal, quando a digital não for lida" marcado={form.permitirSenhaNoTerminal} aoMudar={(v) => alterar('permitirSenhaNoTerminal', v)} />
              <Marcador id="rep-simulador" rotulo="Permitir leitor simulado (somente para testes)" marcado={form.permitirSimulador} aoMudar={(v) => alterar('permitirSimulador', v)} dica="As marcações simuladas ficam identificadas. Desligue antes de usar o ponto de verdade." />
            </fieldset>
            <BotaoPrimario type="submit" name="salvar-config-ponto" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar configuração do ponto'}
            </BotaoPrimario>
            {dados?.config.atualizadoEm && (
              <p className="text-xs text-muted-foreground">
                Última alteração: {new Date(dados.config.atualizadoEm).toLocaleString('pt-BR')} por {dados.config.atualizadoPor}
              </p>
            )}
          </form>
        )}

        <section aria-labelledby="titulo-arquivos" className="space-y-3 border-t border-border pt-4">
          <h3 id="titulo-arquivos" className="text-sm font-semibold">
            Arquivos para a fiscalização
          </h3>
          <div className="flex flex-wrap items-end gap-3">
            <Campo id="arquivo-inicio" rotulo="Data inicial" tipo="date" valor={inicio} aoMudar={setInicio} />
            <Campo id="arquivo-fim" rotulo="Data final" tipo="date" valor={fim} aoMudar={setFim} />
            <Button type="button" variant="outline" name="gerar-afd" onClick={() => void gerarArquivo('afd')}>
              Gerar AFD (marcações)
            </Button>
            <Button type="button" variant="outline" name="gerar-aej" onClick={() => void gerarArquivo('aej')}>
              Gerar AEJ (jornada tratada)
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            Período de {dataBr(inicio)} a {dataBr(fim)}. {dados ? `${dados.totalMarcacoes} marcação(ões) no registro de ponto.` : ''} Os arquivos saem sem assinatura digital até o certificado e-CNPJ ser ligado.
          </p>
        </section>

        <section aria-labelledby="titulo-integridade" className="space-y-3 border-t border-border pt-4">
          <h3 id="titulo-integridade" className="text-sm font-semibold">
            Integridade e hora legal
          </h3>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" name="conferir-integridade" onClick={() => void conferirIntegridade()}>
              Conferir integridade das marcações
            </Button>
            <Button type="button" variant="outline" name="conferir-hora-legal" onClick={() => void conferirHora()}>
              Conferir relógio com a hora legal (ntp.br)
            </Button>
          </div>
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

        <section aria-labelledby="titulo-leitor-config" className="space-y-3 border-t border-border pt-4">
          <h3 id="titulo-leitor-config" className="text-sm font-semibold">
            Programa do leitor de digital
          </h3>
          <p className="text-sm">
            Situação: <strong>{dados?.leitor.configurado ? `chave gerada em ${new Date(dados.leitor.geradoEm!).toLocaleString('pt-BR')}` : 'chave ainda não gerada'}</strong>
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <Campo id="leitor-servidor" rotulo="Endereço do ERP visto pelo computador do leitor" valor={servidorLeitor} aoMudar={setServidorLeitor} dica="No mesmo computador do ERP: http://localhost:3333" />
            <Button type="button" variant="outline" name="gerar-chave-leitor" onClick={() => void gerarChave()}>
              {dados?.leitor.configurado ? 'Gerar nova chave do leitor' : 'Gerar chave do leitor'}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            A chave fica em {dados?.leitor.arquivo ?? 'frontend/dados/agente-biometria.json'}. Para abrir o programa do leitor, use “Leitor de digital.bat” na pasta
            frontend/scripts/agente-biometria. Se o leitor estiver em outro computador, copie esse arquivo para lá.
          </p>
        </section>

        <PainelDigitais funcionarios={funcionarios} simuladorLiberado={!!dados?.config.permitirSimulador} />
      </section>
    </CardPadrao>
  )
}

function PainelDigitais({ funcionarios, simuladorLiberado }: { funcionarios: Funcionario[]; simuladorLiberado: boolean }) {
  const [cadastros, setCadastros] = useState<CadastroDigital[]>([])
  const [funcionarioId, setFuncionarioId] = useState('')
  const [termo, setTermo] = useState(false)
  const [capturadas, setCapturadas] = useState<string[]>([])
  const [modo, setModo] = useState<'nitgen' | 'simulador'>('nitgen')
  const [lendo, setLendo] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)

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

  async function capturar() {
    setMensagem(null)
    setLendo(true)
    try {
      const r = await fetch(`http://localhost:${PORTA_LEITOR}/cadastrar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const dados = (await r.json()) as { ok?: boolean; modo?: 'nitgen' | 'simulador'; digitais?: string[]; mensagem?: string }
      if (!r.ok || !dados.digitais?.length) throw new Error(dados.mensagem ?? 'A digital não foi capturada.')
      setModo(dados.modo ?? 'nitgen')
      setCapturadas((c) => [...c, ...dados.digitais!])
    } catch (e) {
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

  return (
    <section aria-labelledby="titulo-digitais" className="space-y-3 border-t border-border pt-4">
      <h3 id="titulo-digitais" className="text-sm font-semibold">
        Digitais dos colaboradores
      </h3>
      <p className="text-xs text-muted-foreground">
        A digital é dado sensível (LGPD): o sistema guarda só o código gerado pelo leitor, criptografado, nunca a imagem. Peça ao colaborador que assine o termo de ciência
        antes do cadastro e exclua as digitais no desligamento.
      </p>
      {mensagem && <Aviso tipo={mensagem.tipo === 'erro' ? 'erro' : 'sucesso'}>{mensagem.texto}</Aviso>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <label htmlFor="digital-colaborador" className="text-sm font-medium">
            Colaborador
          </label>
          <select id="digital-colaborador" name="digital-colaborador" className={classesCampo} value={funcionarioId} onChange={(e) => setFuncionarioId(e.target.value)}>
            <option value="">Escolha o colaborador</option>
            {funcionarios.map((f) => (
              <option key={f.id} value={f.id}>
                {f.nome}
              </option>
            ))}
          </select>
        </div>
        <div className="flex items-end">
          <Marcador id="digital-termo" rotulo="O colaborador leu e assinou o termo de ciência do uso da digital" marcado={termo} aoMudar={setTermo} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="outline" name="capturar-digital" onClick={() => void capturar()} disabled={lendo}>
          {lendo ? 'Coloque o dedo no leitor...' : capturadas.length ? 'Capturar outro dedo' : 'Capturar digital no leitor'}
        </Button>
        <BotaoPrimario type="button" name="salvar-digitais" onClick={() => void salvar()} disabled={lendo || !capturadas.length}>
          Salvar digitais
        </BotaoPrimario>
        <span className="text-sm" role="status">
          {capturadas.length ? `${capturadas.length} digital(is) capturada(s)${modo === 'simulador' ? ' no simulador' : ''}.` : 'Nenhuma digital capturada.'}
        </span>
      </div>
      {modo === 'simulador' && capturadas.length > 0 && !simuladorLiberado && (
        <p className="text-xs text-destructive">O leitor simulado está desligado na configuração: estas digitais não serão aceitas.</p>
      )}
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-border text-left">
            <th className="px-2 py-2 font-medium">Colaborador</th>
            <th className="px-2 py-2 font-medium">Digitais</th>
            <th className="px-2 py-2 font-medium">Termo aceito em</th>
            <th className="px-2 py-2 font-medium">Cadastrado por</th>
            <th className="px-2 py-2 font-medium">Ações</th>
          </tr>
        </thead>
        <tbody>
          {cadastros.length === 0 && (
            <tr>
              <td colSpan={5} className="px-2 py-4 text-center text-muted-foreground">
                Nenhuma digital cadastrada.
              </td>
            </tr>
          )}
          {cadastros.map((c) => (
            <tr key={c.funcionarioId} className="border-b border-border">
              <td className="px-2 py-2">{nomeDe(c.funcionarioId)}</td>
              <td className="px-2 py-2">
                {c.quantidade}
                {c.modo === 'simulador' ? ' (simulador)' : ''}
              </td>
              <td className="px-2 py-2">{new Date(c.termoAceitoEm).toLocaleString('pt-BR')}</td>
              <td className="px-2 py-2">{c.cadastradoPor}</td>
              <td className="px-2 py-2">
                <Button type="button" variant="outline" size="sm" name={`excluir-digitais-${c.funcionarioId}`} onClick={() => void excluir(c.funcionarioId, nomeDe(c.funcionarioId))}>
                  Excluir digitais
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
