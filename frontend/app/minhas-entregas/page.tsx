'use client'

/**
 * Minhas entregas: a tela do motorista no celular. O sistema chama quando a carga está pronta; aqui
 * ele sai com ela, vê a próxima parada, abre o mapa e registra o resultado de cada entrega.
 */
import { ChangeEvent, FormEvent, useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { FormularioNaoEntregue } from '@/components/entregas/formulario-nao-entregue'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { reduzirFoto } from '@/lib/foto-baixa'
import type { CargaNaTela } from '@/lib/servidor/cargas'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

type Parada = CargaNaTela['paradas'][number]
type Resposta = { cargas: CargaNaTela[]; avulsas: Parada[]; pedeFoto: boolean }
const botao = 'min-h-14 w-full text-base'

function horario(p: Parada) {
  const a = p.agendamento
  return a?.hora ? `Combinado: ${a.hora}` : a?.periodo === 'manha' ? 'Combinado: de manhã' : a?.periodo === 'tarde' ? 'Combinado: à tarde' : ''
}

/** Quem recebeu e a foto. */
function FormularioEntregue({ parada, pedeFoto, enviando, aoEnviar, aoCancelar }: { parada: Parada; pedeFoto: boolean; enviando: boolean; aoEnviar: (nome: string, foto: string) => void; aoCancelar: () => void }) {
  const [nome, setNome] = useState('')
  const [foto, setFoto] = useState('')
  const [erro, setErro] = useState('')

  async function escolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0]
    e.target.value = ''
    if (!arquivo) return
    setErro('')
    try {
      setFoto(await reduzirFoto(arquivo))
    } catch (falha) {
      setErro(falha instanceof Error ? falha.message : 'Não foi possível ler a foto. Tire de novo.')
    }
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e: FormEvent) => {
        e.preventDefault()
        aoEnviar(nome.trim(), foto)
      }}
    >
      <div className="space-y-1">
        <label htmlFor="entrega-recebido-por" className="block text-sm font-medium">
          Nome de quem recebeu
        </label>
        <input id="entrega-recebido-por" name="entrega-recebido-por" autoComplete="off" maxLength={80} className={cn(classesCampo, 'min-h-12 text-base')} value={nome} onChange={(e) => setNome(e.target.value)} />
      </div>
      <div className="space-y-2">
        <label htmlFor="entrega-foto" className="block text-sm font-medium">
          Foto da entrega {pedeFoto ? '(obrigatória)' : '(opcional)'}
        </label>
        <input id="entrega-foto" name="entrega-foto" type="file" accept="image/*" capture="environment" className="block w-full text-sm file:mr-3 file:min-h-12 file:rounded-md file:border file:border-border file:bg-card file:px-4 file:text-base file:font-medium" onChange={(e) => void escolher(e)} />
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={foto} alt={`Foto da entrega do ${parada.nome}`} className="max-h-48 rounded-md border border-border" />
        ) : null}
        {erro ? (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        ) : null}
      </div>
      <Button type="submit" className={botao} disabled={enviando || nome.trim().length < 2 || (pedeFoto && !foto)}>
        {enviando ? 'Registrando...' : 'Confirmar entrega'}
      </Button>
      <Button type="button" variant="outline" className={botao} onClick={aoCancelar}>
        Voltar
      </Button>
    </form>
  )
}

function Conteudo() {
  const [dados, setDados] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [enviando, setEnviando] = useState(false)
  /** Parada escolhida fora da ordem, e o formulário aberto nela. */
  const [escolhida, setEscolhida] = useState<string | null>(null)
  const [formulario, setFormulario] = useState<'entregue' | 'nao-entregue' | null>(null)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Resposta>('/cargas/minhas')
      setDados(data)
      return true
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Sem conexão. As entregas aparecem quando o sinal voltar.'))
      return false
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar().then((ok) => ok && setErro((x) => (x.startsWith('Sem conexão') ? '' : x))), 20_000)
    return () => clearInterval(t)
  }, [carregar])

  async function executar(acao: () => Promise<string>) {
    setEnviando(true)
    setErro('')
    setMensagem('')
    try {
      setMensagem(await acao())
      setFormulario(null)
      setEscolhida(null)
      await carregar()
      window.scrollTo({ top: 0 })
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível registrar. Confira o sinal e tente de novo.'))
    } finally {
      setEnviando(false)
    }
  }

  const naRua = dados?.cargas.filter((c) => c.status === 'na_rua') ?? []
  const prontas = dados?.cargas.filter((c) => c.status === 'carregada') ?? []
  const paradas = [...naRua.flatMap((c) => c.paradas), ...(dados?.avulsas ?? [])]
  const pendentes = paradas.filter((p) => p.status === 'pendente')
  const atual = pendentes.find((p) => p.pedidoId === escolhida) ?? pendentes[0]
  // A parada aberta foi registrada por outra pessoa: não deixa o formulário cair no próximo cliente.
  const perdeu = !!formulario && !!dados && !enviando && !pendentes.some((p) => p.pedidoId === escolhida)
  useEffect(() => {
    if (!perdeu) return
    setFormulario(null)
    setEscolhida(null)
    setErro('Esta parada já foi registrada por outra pessoa. Confira a próxima.')
  }, [perdeu])

  function abrirFormulario(qual: 'entregue' | 'nao-entregue') {
    setErro('')
    setEscolhida(atual?.pedidoId ?? null)
    setFormulario(qual)
  }

  const outras = pendentes.filter((p) => p !== atual)
  const feitas = paradas.filter((p) => p.status !== 'pendente')
  const paraEncerrar = naRua.filter((c) => c.paradas.every((p) => p.status !== 'pendente'))

  return (
    <div className="mx-auto w-full max-w-xl space-y-4">
      <h1 className="text-lg font-bold">Minhas entregas</h1>
      {erro ? (
        <p role="alert" className="rounded-lg border-2 border-destructive bg-destructive/10 px-3 py-2 text-base font-medium">
          {erro}
        </p>
      ) : null}
      {mensagem ? (
        <p role="status" className="rounded-lg border-2 border-emerald-600 bg-emerald-600/10 px-3 py-2 text-base font-medium">
          {mensagem}
        </p>
      ) : null}
      {!dados && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {dados && !paradas.length && !prontas.length ? <p className="rounded-lg border-2 border-border bg-card px-3 py-8 text-center">Nenhuma entrega com você agora. O sistema avisa quando houver uma carga pronta.</p> : null}

      {atual ? (
        <section aria-labelledby="titulo-proxima" className="space-y-3 rounded-lg border-2 border-primary bg-card p-4">
          <p className="text-sm text-muted-foreground">
            Próxima parada: {feitas.length + 1} de {paradas.length}
          </p>
          <div className="space-y-1">
            <h2 id="titulo-proxima" className="text-xl font-bold">
              {atual.clienteNome}
            </h2>
            <p className="text-base">{atual.endereco || 'Sem endereço no pedido'}</p>
            {atual.referencia ? <p className="text-sm">Referência: {atual.referencia}</p> : null}
            <p className="text-sm text-muted-foreground">
              {[atual.nome.charAt(0).toUpperCase() + atual.nome.slice(1), `${atual.volumes} volume(s)`, horario(atual)].filter(Boolean).join(' · ')}
            </p>
            {atual.observacoes ? <p className="text-sm">Observação: {atual.observacoes}</p> : null}
          </div>
          {formulario === 'entregue' && !perdeu ? (
            <FormularioEntregue
              key={atual.pedidoId}
              parada={atual}
              pedeFoto={dados!.pedeFoto}
              enviando={enviando}
              aoCancelar={() => setFormulario(null)}
              aoEnviar={(recebidoPor, foto) =>
                void executar(async () => {
                  await clienteHttp.post(`/cargas/entregas/${atual.pedidoId}/entregue`, { recebidoPor, foto: foto || undefined })
                  return `Entrega para ${atual.clienteNome} registrada.`
                })
              }
            />
          ) : formulario === 'nao-entregue' && !perdeu ? (
            <FormularioNaoEntregue
              key={atual.pedidoId}
              id={atual.pedidoId}
              enviando={enviando}
              aoCancelar={() => setFormulario(null)}
              aoEnviar={(motivo, detalhe) =>
                void executar(async () => {
                  await clienteHttp.post(`/cargas/entregas/${atual.pedidoId}/nao-entregue`, { motivo, detalhe })
                  return `Registrado. Traga a mercadoria do ${atual.nome} de volta para a loja.`
                })
              }
            />
          ) : (
            <div className="grid gap-2">
              {atual.mapa ? (
                <Button asChild variant="outline" className={botao}>
                  <a href={atual.mapa} target="_blank" rel="noreferrer">
                    Abrir no mapa
                  </a>
                </Button>
              ) : null}
              {atual.telefone ? (
                <Button asChild variant="outline" className={botao}>
                  <a href={`tel:${atual.telefone.replace(/[^\d+]/g, '')}`}>Ligar para o cliente</a>
                </Button>
              ) : null}
              <Button type="button" className={botao} onClick={() => abrirFormulario('entregue')}>
                Entreguei
              </Button>
              <Button type="button" variant="outline" className={botao} onClick={() => abrirFormulario('nao-entregue')}>
                Não consegui entregar
              </Button>
            </div>
          )}
        </section>
      ) : null}

      {paraEncerrar.map((c) => (
        <section key={c.id} className="space-y-2 rounded-lg border-2 border-primary bg-card p-4">
          <h2 className="font-bold">Carga nº {c.numero}: todas as entregas têm resultado</h2>
          <Button
            type="button"
            className={botao}
            disabled={enviando}
            onClick={() =>
              void executar(async () => {
                await clienteHttp.post(`/cargas/${c.id}/voltei`)
                return `Carga nº ${c.numero} encerrada. O sistema volta a chamar você para o próximo trabalho.`
              })
            }
          >
            Voltei para a loja
          </Button>
        </section>
      ))}

      {prontas.map((c) => (
        <section key={c.id} aria-labelledby={`titulo-carga-${c.numero}`} className="space-y-3 rounded-lg border-2 border-primary bg-card p-4">
          <h2 id={`titulo-carga-${c.numero}`} className="text-lg font-bold">
            Carga nº {c.numero} pronta{c.veiculo ? `: ${[c.veiculo.tipo, c.veiculo.placa].filter(Boolean).join(' ')}` : ''}
          </h2>
          <p className="text-sm text-muted-foreground">
            {c.paradas.length} entrega(s), {c.volumes} volume(s)
          </p>
          {c.aviso ? (
            <p role="alert" className="font-medium text-destructive">
              {c.aviso}
            </p>
          ) : null}
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            {c.paradas.map((p) => (
              <li key={p.pedidoId}>
                {p.clienteNome}, {p.bairro || p.cidade || 'sem endereço'}
              </li>
            ))}
          </ol>
          <Button
            type="button"
            className={botao}
            disabled={enviando}
            onClick={() =>
              void executar(async () => {
                const { data } = await clienteHttp.post<{ avisos: string[] }>(`/cargas/${c.id}/sair`)
                return [`Boa viagem. A carga nº ${c.numero} saiu.`, ...data.avisos].join(' ')
              })
            }
          >
            Sair com a carga
          </Button>
        </section>
      ))}

      {outras.length ? (
        <section aria-labelledby="titulo-outras" className="space-y-2">
          <h2 id="titulo-outras" className="font-semibold">
            Depois
          </h2>
          <ul className="divide-y divide-border rounded-lg border-2 border-border bg-card">
            {outras.map((p) => (
              <li key={p.pedidoId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <p className="font-medium">{p.clienteNome}</p>
                  <p className="text-muted-foreground">{[p.bairro || p.cidade, `${p.volumes} volume(s)`, horario(p)].filter(Boolean).join(' · ')}</p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  className="min-h-11"
                  aria-label={`Ir agora para ${p.clienteNome}`}
                  onClick={() => {
                    setEscolhida(p.pedidoId)
                    setFormulario(null)
                    window.scrollTo({ top: 0 })
                  }}
                >
                  Ir agora
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {feitas.length ? (
        <section aria-labelledby="titulo-feitas" className="space-y-2">
          <h2 id="titulo-feitas" className="font-semibold">
            Já registradas
          </h2>
          <ul className="divide-y divide-border rounded-lg border-2 border-border bg-card text-sm">
            {feitas.map((p) => (
              <li key={p.pedidoId} className="px-3 py-2">
                <span className="font-medium">{p.clienteNome}</span>: {p.status === 'entregue' ? 'entregue' : `não entregue (${p.motivo ?? 'sem motivo'}). Traga a mercadoria de volta.`}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  )
}

export default function PaginaMinhasEntregas() {
  return (
    <ProtegerRota chaveDaPagina="minhas-entregas">
      <Conteudo />
    </ProtegerRota>
  )
}
