'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type Contexto = 'missao' | 'conferencia'
type Venda = { id: string; numero: number; status: string; minha: boolean; loteId?: string | null; caixaLote?: number | null }
type Item = {
  id: string; produto: string; quantidade: string; separada: string; enderecoLido: boolean
  endereco?: string; lote?: string
}
type Detalhe = {
  status: string; numero: number; area?: string; volumes?: number; itens?: Item[]
  loteId?: string; caixaLote?: number
  contagem?: { produtoId: string; produto: string; quantidade: string }[]
}
type Fila = { vendas: Venda[]; total: number; tamanho: number }
type Convocacao = { id: string; venceEm: string; venda: { id: string; numero: number }; outrosPedidos: { venda: { id: string; numero: number } }[] }
type Corpo = { acao: string; itemId?: string; codigo?: string; quantidade?: string; motivo?: string; area?: string; volumes?: number }
export const estadosMissao: Record<string, string> = {
  disponivel: 'Disponível', separando: 'Em separação', pausada: 'Pausada', falta: 'Falta registrada',
  conferencia: 'Aguardando conferência', conferindo: 'Em conferência', divergencia: 'Com divergência',
  liberada: 'Liberada para expedição', expedida: 'Expedida',
}
const titulos = { missao: 'Minha missão', conferencia: 'Conferência de separação' }
const formato = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 4 })

function FormularioLeitura({ acao, itemId, bloqueado, executar }: {
  acao: 'endereco' | 'separar' | 'conferir'; itemId?: string; bloqueado: boolean; executar: (corpo: Corpo) => Promise<boolean>
}) {
  const [codigo, setCodigo] = useState('')
  const [quantidade, setQuantidade] = useState('1')
  const input = useRef<HTMLInputElement>(null)
  const leEndereco = acao === 'endereco'

  async function enviar(evento: FormEvent) {
    evento.preventDefault()
    const aceito = await executar({ acao, itemId, codigo: codigo.trim(),
      ...(leEndereco ? {} : { quantidade: quantidade.trim().replace(',', '.') }) })
    if (aceito) setCodigo('')
    requestAnimationFrame(() => input.current?.focus())
  }

  return <form onSubmit={enviar} className="flex flex-wrap items-end gap-3">
    <InputPadrao ref={input} rotulo={leEndereco ? 'Código do endereço' : 'SKU, barras do produto ou da embalagem'} required
      autoComplete="off" maxLength={128} value={codigo} onChange={(e) => setCodigo(e.target.value)} />
    {!leEndereco && <InputPadrao rotulo="Quantidade lida" required inputMode="decimal" className="max-w-32"
      pattern="[0-9]+([,.][0-9]{1,4})?" maxLength={14} value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />}
    <Button disabled={bloqueado || !codigo.trim()} type="submit">{leEndereco ? 'Confirmar endereço' : 'Registrar leitura'}</Button>
  </form>
}

function FormularioMotivo({ acao, itemId, bloqueado, executar, cancelar }: {
  acao: 'pausar' | 'falta' | 'reabrir'; itemId?: string; bloqueado: boolean
  executar: (corpo: Corpo) => Promise<boolean>; cancelar: () => void
}) {
  const [motivo, setMotivo] = useState('')
  const rotulos = { pausar: 'Confirmar pausa', falta: 'Registrar falta', reabrir: 'Reiniciar separação' }
  return <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
    e.preventDefault()
    void executar({ acao, itemId, motivo }).then((ok) => { if (ok) cancelar() })
  }}>
    <InputPadrao rotulo="Motivo" required minLength={3} maxLength={300} value={motivo} onChange={(e) => setMotivo(e.target.value)} />
    <Button type="submit" disabled={bloqueado || motivo.trim().length < 3}>{rotulos[acao]}</Button>
    <Button type="button" variant="outline" disabled={bloqueado} onClick={cancelar}>Cancelar</Button>
  </form>
}

function Encaminhar({ bloqueado, executar }: { bloqueado: boolean; executar: (corpo: Corpo) => Promise<boolean> }) {
  const [volumes, setVolumes] = useState('')
  const [area, setArea] = useState('')
  return <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
    e.preventDefault()
    void executar({ acao: 'encaminhar', volumes: Number(volumes), area })
  }}>
    <InputPadrao rotulo="Volumes" type="number" required min={1} max={10000} step={1}
      value={volumes} onChange={(e) => setVolumes(e.target.value)} />
    <InputPadrao rotulo="Área de expedição" required maxLength={80} value={area} onChange={(e) => setArea(e.target.value)} />
    <Button disabled={bloqueado} type="submit">Enviar para conferência</Button>
  </form>
}

function Conteudo({ contexto }: { contexto: Contexto }) {
  const conferencia = contexto === 'conferencia'
  const supervisor = usePermissao('missoes:edit')
  const [fila, setFila] = useState<Fila>()
  const [aberta, setAberta] = useState<Venda>()
  const [detalhe, setDetalhe] = useState<Detalhe>()
  const [pagina, setPagina] = useState(1)
  const [revisao, setRevisao] = useState(0)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [disponivel, setDisponivel] = useState(false)
  const [agrupar, setAgrupar] = useState(false)
  const [convocacao, setConvocacao] = useState<Convocacao | null>(null)
  const [selecionadasLote, setSelecionadasLote] = useState<string[]>([])
  const [avisoLote, setAvisoLote] = useState('')
  const tentativaLote = useRef<{ assinatura: string; id: string } | null>(null)
  const [motivo, setMotivo] = useState<{ acao: 'pausar' | 'falta' | 'reabrir'; itemId?: string }>()
  const envio = useRef(false)
  const leituraPendente = useRef<{ corpo: string; operacaoId: string } | null>(null)
  const base = '/missoes-wms/' + contexto
  const id = aberta?.id

  useEffect(() => {
    const controle = new AbortController()
    clienteHttp.get<Fila>(base, { params: { pagina }, signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setFila(data) })
      .catch((e) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(e, 'Não foi possível carregar a fila.')) })
    return () => controle.abort()
  }, [base, pagina, revisao])

  useEffect(() => {
    if (!id) return
    const controle = new AbortController()
    clienteHttp.get<Detalhe>(base + '/' + id, { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setDetalhe(data) })
      .catch((e) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(e, 'Não foi possível carregar a missão.')) })
    return () => controle.abort()
  }, [base, id, revisao])

  useEffect(() => {
    if (!disponivel || conferencia || id) return
    const controle = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    async function consultar() {
      try {
        const { data } = await clienteHttp.post<{ convocacao: Convocacao | null }>(
          base + '/convocacoes', { agrupar }, { signal: controle.signal },
        )
        if (!controle.signal.aborted && !envio.current) setConvocacao(data.convocacao)
      } catch (falha) {
        if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar a próxima missão.'))
      } finally {
        if (!controle.signal.aborted) timer = setTimeout(() => void consultar(), 10000)
      }
    }
    void consultar()
    return () => { controle.abort(); clearTimeout(timer) }
  }, [disponivel, conferencia, base, id, agrupar])

  function selecionar(venda?: Venda) {
    setAberta(venda)
    setDetalhe(undefined)
    setMotivo(undefined)
    leituraPendente.current = null
  }

  async function responder(aceitar: boolean) {
    if (envio.current || !convocacao) return
    envio.current = true
    setOcupado(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<Convocacao['venda']>(base + '/convocacoes/' + convocacao.id, { aceitar })
      setConvocacao(null)
      if (aceitar) selecionar({ ...data, status: 'separando', minha: true })
      setRevisao((r) => r + 1)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível responder à convocação.'))
    } finally {
      envio.current = false
      setOcupado(false)
    }
  }

  async function iniciarLote() {
    if (envio.current || selecionadasLote.length < 2) return
    const assinatura = selecionadasLote.join(',')
    if (tentativaLote.current?.assinatura !== assinatura) tentativaLote.current = { assinatura, id: crypto.randomUUID() }
    envio.current = true
    setOcupado(true)
    setErro('')
    setAvisoLote('')
    try {
      await clienteHttp.post(base + '/lotes', { operacaoId: tentativaLote.current.id, vendasIds: selecionadasLote })
      tentativaLote.current = null
      setAvisoLote('Lote iniciado. Abra cada pedido e mantenha os produtos na caixa indicada.')
      setSelecionadasLote([])
      setPagina(1)
      setRevisao((r) => r + 1)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível iniciar a separação em lote.'))
    } finally {
      envio.current = false
      setOcupado(false)
    }
  }

  async function executar(corpo: Corpo, venda = aberta): Promise<boolean> {
    if (envio.current || !venda) return false
    envio.current = true
    setOcupado(true)
    setErro('')
    try {
      if (corpo.acao === 'separar' || corpo.acao === 'conferir') {
        const serializado = JSON.stringify([venda.id, corpo])
        if (leituraPendente.current?.corpo !== serializado) {
          leituraPendente.current = { corpo: serializado, operacaoId: crypto.randomUUID() }
        }
      }
      const operacaoId = ['separar', 'conferir'].includes(corpo.acao) ? leituraPendente.current?.operacaoId : undefined
      await clienteHttp.post(base + '/' + venda.id, { ...corpo, operacaoId })
      leituraPendente.current = null
      if (corpo.acao === 'assumir' || corpo.acao === 'iniciar-conferencia') selecionar({ ...venda, minha: true })
      setRevisao((valor) => valor + 1)
      return true
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível registrar a ação.'))
      return false
    } finally {
      envio.current = false
      setOcupado(false)
    }
  }

  const itens = detalhe?.itens ?? []
  const controle = aberta?.minha && detalhe?.status === 'separando'
  const podeReabrir = supervisor && ['pausada', 'falta', 'divergencia'].includes(detalhe?.status ?? '')
  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho={'Separação > ' + titulos[contexto]}>{titulos[contexto]}</TituloPagina>
    {erro && <p role="alert" className="break-words text-destructive">{erro}</p>}
    {avisoLote && <p role="status">{avisoLote}</p>}
    <div className="flex flex-wrap gap-2">
      <Button variant="outline" disabled={ocupado} onClick={() => { setErro(''); setRevisao((r) => r + 1) }}>Atualizar</Button>
      {!conferencia && !aberta && <>
        <Button type="button" variant="outline" disabled={ocupado}
          aria-pressed={disponivel} onClick={() => { setErro(''); setDisponivel((v) => !v) }}>
          {disponivel ? 'Pausar convocação' : 'Receber convocação'}
        </Button>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={agrupar} disabled={ocupado || disponivel || !!convocacao}
            onChange={(e) => setAgrupar(e.target.checked)} /> Agrupar pedidos pequenos na convocação
        </label>
      </>}
      {aberta && <Button variant="outline" disabled={ocupado} onClick={() => selecionar()}>Voltar à fila</Button>}
    </div>
    {!conferencia && !aberta && convocacao && <CardPadrao titulo="Convocação de separação">
      <p>Venda {convocacao.venda.numero} · responda até {new Date(convocacao.venceEm).toLocaleTimeString('pt-BR')}</p>
      {convocacao.outrosPedidos.length > 0 && <p>
        O lote inclui também {convocacao.outrosPedidos.map(({ venda }) => 'venda ' + venda.numero).join(', ')}.
      </p>}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button type="button" disabled={ocupado} onClick={() => void responder(true)}>Aceitar missão</Button>
        <Button type="button" variant="outline" disabled={ocupado} onClick={() => void responder(false)}>Recusar missão</Button>
      </div>
    </CardPadrao>}
    {!conferencia && !aberta && disponivel && !convocacao && <p role="status">Buscando missão disponível…</p>}
    {!aberta && <CardPadrao titulo={conferencia ? 'Fila de conferência' : 'Fila de separação'}>
      {!conferencia && !!fila?.vendas.some((v) => v.status === 'disponivel') && !disponivel && !convocacao &&
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button type="button" disabled={ocupado || selecionadasLote.length < 2} onClick={() => void iniciarLote()}>
            Iniciar lote ({selecionadasLote.length}/5)
          </Button>
          <span className="text-sm">Selecione entre dois e cinco pedidos disponíveis.</span>
        </div>}
      {!fila && <p role="status">Carregando fila…</p>}
      {fila?.vendas.length === 0 && <p>Nenhum pedido nesta fila.</p>}
      <ul className="space-y-2">
        {fila?.vendas.map((venda) => <li key={venda.id} className="flex flex-wrap items-center justify-between gap-2 border-b border-border py-2">
          <div>
            <p className="font-medium">Venda {venda.numero}</p>
            <p className="text-sm">{estadosMissao[venda.status]}
              {venda.loteId && venda.caixaLote && ` · Lote ${venda.loteId.slice(0, 8)} · Caixa ${venda.caixaLote}`}
            </p>
          </div>
          {!conferencia && venda.status === 'disponivel' && !disponivel && !convocacao && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={selecionadasLote.includes(venda.id)}
              aria-label={'Incluir venda ' + venda.numero + ' no lote'}
              disabled={ocupado || (selecionadasLote.length >= 5 && !selecionadasLote.includes(venda.id))}
              onChange={(e) => setSelecionadasLote((ids) => e.target.checked ? [...ids, venda.id] : ids.filter((id) => id !== venda.id))} />
            Incluir no lote
          </label>}
          <Button disabled={ocupado} onClick={() => {
            if (venda.status === 'disponivel') void executar({ acao: 'assumir' }, venda)
            else if (venda.status === 'conferencia') void executar({ acao: 'iniciar-conferencia' }, venda)
            else selecionar(venda)
          }}>{venda.status === 'disponivel' ? 'Assumir missão' : venda.status === 'conferencia' ? 'Iniciar conferência' : 'Abrir'}</Button>
        </li>)}
      </ul>
      {!!fila && (pagina > 1 || pagina * fila.tamanho < fila.total) && <nav aria-label="Páginas da fila" className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={pagina === 1 || ocupado} onClick={() => setPagina(pagina - 1)}>Anterior</Button>
        <span>Página {pagina}</span>
        <Button variant="outline" disabled={pagina * fila.tamanho >= fila.total || ocupado} onClick={() => setPagina(pagina + 1)}>Próxima</Button>
      </nav>}
    </CardPadrao>}
    {aberta && !detalhe && !erro && <p role="status">Carregando pedido…</p>}
    {detalhe && <CardPadrao titulo={'Venda ' + detalhe.numero} descricao={estadosMissao[detalhe.status]}>
      {detalhe.loteId && detalhe.caixaLote && <p className="font-medium">Lote {detalhe.loteId.slice(0, 8)} · Caixa {detalhe.caixaLote}</p>}
      {detalhe.area && <p>{detalhe.area} · {detalhe.volumes} {detalhe.volumes === 1 ? 'volume' : 'volumes'}</p>}
      {conferencia && detalhe.status === 'conferindo' && <div className="space-y-4">
        <FormularioLeitura acao="conferir" bloqueado={ocupado} executar={executar} />
        <ul className="space-y-2" aria-label="Leituras registradas">
          {detalhe.contagem?.map((linha) => <li key={linha.produtoId}>{linha.produto} · {formato.format(Number(linha.quantidade))}</li>)}
        </ul>
        <Button variant="outline" disabled={ocupado} onClick={() => void executar({ acao: 'concluir-conferencia' })}>Concluir conferência</Button>
      </div>}
      {!conferencia && <div className="space-y-4">
        <ul className="space-y-2">
          {itens.map((item) => {
            const completo = Number(item.separada) === Number(item.quantidade)
            return <li key={item.id} className="space-y-2 rounded-md border border-border p-3">
              <p className="break-words font-semibold">{item.produto}</p>
              {item.endereco && <p>{item.endereco}{item.lote ? ' · Lote ' + item.lote : ''}</p>}
              <p>{formato.format(Number(item.separada))} / {formato.format(Number(item.quantidade))} separados</p>
              {controle && !completo && <>
                <FormularioLeitura key={item.enderecoLido ? 'produto' : 'endereco'}
                  acao={item.enderecoLido ? 'separar' : 'endereco'} itemId={item.id} bloqueado={ocupado} executar={executar} />
                <Button variant="outline" disabled={ocupado} onClick={() => setMotivo({ acao: 'falta', itemId: item.id })}>Informar falta</Button>
              </>}
            </li>
          })}
        </ul>
        <div className="flex flex-wrap gap-2">
          {controle && <Button variant="outline" disabled={ocupado} onClick={() => setMotivo({ acao: 'pausar' })}>Pausar</Button>}
          {aberta?.minha && detalhe.status === 'pausada' && <Button disabled={ocupado} onClick={() => void executar({ acao: 'retomar' })}>Retomar</Button>}
          {podeReabrir && <Button variant="outline" disabled={ocupado} onClick={() => setMotivo({ acao: 'reabrir' })}>Reabrir ocorrência</Button>}
        </div>
        {motivo && <FormularioMotivo key={motivo.acao + String(motivo.itemId)} {...motivo} bloqueado={ocupado}
          executar={executar} cancelar={() => setMotivo(undefined)} />}
        {controle && itens.length > 0 && itens.every((item) => Number(item.quantidade) === Number(item.separada)) &&
          <Encaminhar bloqueado={ocupado} executar={executar} />}
      </div>}
    </CardPadrao>}
  </main>
}

export function FluxoMissao({ contexto }: { contexto: Contexto }) {
  return <ProtegerRota chaveDaPagina={'separacao-' + contexto}><Conteudo contexto={contexto} /></ProtegerRota>
}
