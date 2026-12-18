'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

const api = '/devolucoes-venda'
const hojeLocal = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
const moeda = (valor: string) => Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const status: Record<string, string> = { solicitada: 'Solicitada', recebida: 'Recebida', cancelada: 'Cancelada' }
type Venda = { numero: number; clienteNome: string }
type Linha = { id: string; status: string; valorTotal?: string; venda: Venda }
type Fila = { lista: Linha[]; total: number; porPagina: number }
type Item = { id: string; descricao: string; codigo: string; unidade: string; quantidade: string; conferida: string
  controlaEstoque: boolean; temFoto: boolean; condicao: 'revenda' | 'avariada' | null; destinoCodigo: string | null; lote: string | null }
type Detalhe = Linha & { motivo: string; contaPagarId?: string; creditoRestituido?: string; itens: Item[]
  eventos: { id: string; acao: string; criadaEm: string; observacao: string | null }[] }
type Executar = (path: string, corpo: Record<string, unknown>, mensagem: string, idempotente?: boolean) => Promise<boolean>

function Solicitar({ executar, voltar, ocupado }: { executar: Executar; voltar: () => void; ocupado: boolean }) {
  const [busca, setBusca] = useState('')
  const [vendas, setVendas] = useState<(Venda & { id: string; orcamento: { pedidoVenda: { numero: string } | null } | null })[]>([])
  const [vendaId, setVendaId] = useState('')
  const [itens, setItens] = useState<{ id: string; codigo: string; descricao: string; unidade: string; disponivel: string }[]>([])
  const [erro, setErro] = useState('')
  useEffect(() => {
    const controle = new AbortController()
    const timer = setTimeout(() => {
      clienteHttp.get<typeof vendas>(api + '/vendas', { params: { q: busca }, signal: controle.signal })
        .then(({ data }) => { if (!controle.signal.aborted) setVendas(data) })
        .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar as vendas expedidas.')) })
    }, 200)
    return () => { controle.abort(); clearTimeout(timer) }
  }, [busca])
  useEffect(() => {
    if (!vendaId) return
    const controle = new AbortController()
    clienteHttp.get<typeof itens>(api + '/vendas/' + vendaId + '/itens', { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setItens(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar os itens disponíveis.')) })
    return () => controle.abort()
  }, [vendaId])
  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const linhas = itens.map((i) => ({ pedidoItemId: i.id, quantidade: String(form.get(i.id) ?? '').replace(',', '.') }))
      .filter((i) => Number(i.quantidade) > 0)
    if (!linhas.length) { setErro('Informe a quantidade de pelo menos um item.'); return }
    setErro('')
    void executar('', { vendaId, motivo: form.get('motivo'), itens: linhas }, 'Devolução solicitada.', true).then((ok) => { if (ok) voltar() })
  }
  return <CardPadrao titulo="Solicitar devolução">
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    <form className="space-y-3" onSubmit={enviar}>
      <div className="grid gap-3 sm:grid-cols-2">
        <InputPadrao rotulo="Cliente da venda expedida" maxLength={100} value={busca} onChange={(e) => setBusca(e.target.value)} />
        <SelectPadrao rotulo="Venda" obrigatorio valor={vendaId} aoMudar={(v) => { setVendaId(v); setItens([]); setErro('') }}
          opcoes={vendas.map((v) => ({ value: v.id, label: (v.orcamento?.pedidoVenda?.numero ?? v.numero) + ' · ' + v.clienteNome }))} />
      </div>
      {itens.filter((i) => Number(i.disponivel) > 0).map((i) => <div key={i.id} className="space-y-1 rounded border border-border p-3">
        <p className="break-words font-medium">{i.descricao}</p><p>Disponível: {i.disponivel} {i.unidade}</p>
        <InputPadrao rotulo="Quantidade a devolver" name={i.id} inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,4})?" maxLength={14} />
      </div>)}
      <InputPadrao rotulo="Motivo da devolução" name="motivo" required minLength={3} maxLength={300} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!vendaId || ocupado || !itens.some((i) => Number(i.disponivel) > 0)}>Solicitar</Button>
        <Button type="button" variant="outline" disabled={ocupado} onClick={voltar}>Voltar</Button>
      </div>
    </form>
  </CardPadrao>
}

function ItemConferencia({ item, id, executar, ocupado }: { item: Item; id: string; executar: Executar; ocupado: boolean }) {
  const [condicao, setCondicao] = useState(item.condicao ?? '')
  const [erro, setErro] = useState('')
  const [mostrar, setMostrar] = useState(false)
  const refCodigo = useRef<HTMLInputElement>(null)
  const completa = Number(item.quantidade) === Number(item.conferida)
  const rota = '/conferencia/' + id

  function bipar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    void executar(rota + '/bipar', {
      itemId: item.id, codigo: form.get('codigo'), quantidade: String(form.get('quantidade')).replace(',', '.'),
    }, 'Quantidade conferida.', true).then((ok) => {
      if (ok && refCodigo.current) { refCodigo.current.value = ''; refCodigo.current.focus() }
    })
  }
  async function classificar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const foto = form.get('foto')
    if (!(foto instanceof File) || !['image/jpeg', 'image/png'].includes(foto.type) || foto.size > 3145728) {
      setErro('Selecione uma foto JPG ou PNG de até 3 MB.')
      return
    }
    setErro('')
    const leitor = new FileReader()
    leitor.onerror = () => setErro('Não foi possível abrir a foto.')
    leitor.onload = () => {
      const base64 = String(leitor.result).split(',')[1]
      void executar(rota + '/qualidade', {
        itemId: item.id, condicao, destinoCodigo: form.get('destino') || null, lote: form.get('lote') || null,
        foto: { mimeType: foto.type, base64 },
      }, 'Qualidade e foto registradas.').then((ok) => { if (ok) setMostrar(false) })
    }
    leitor.readAsDataURL(foto)
  }
  return <div className="space-y-2">
    {!completa && <form className="flex flex-wrap items-end gap-2" onSubmit={bipar}>
      <InputPadrao ref={refCodigo} name="codigo" id={'codigo-' + item.id} rotulo="Código de barras ou SKU" required autoComplete="off" />
      <InputPadrao name="quantidade" id={'qtd-' + item.id} rotulo="Quantidade lida" defaultValue="1" required inputMode="decimal" pattern="[0-9]+([,.][0-9]{1,4})?" />
      <Button disabled={ocupado} type="submit">Confirmar leitura</Button>
    </form>}
    {completa && !mostrar && <Button variant="outline" disabled={ocupado} onClick={() => setMostrar(true)}>
      {item.temFoto ? 'Revisar qualidade' : 'Registrar qualidade e foto'}
    </Button>}
    {mostrar && completa && <form className="space-y-2" onSubmit={(e) => void classificar(e)}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectPadrao rotulo="Condição" id={'condicao-' + item.id} valor={condicao} aoMudar={(v) => setCondicao(v as typeof condicao)}
          opcoes={[{ value: 'revenda', label: 'Apta para revenda' }, { value: 'avariada', label: 'Avariada' }]} obrigatorio />
        <InputPadrao type="file" rotulo="Foto do item" id={'foto-' + item.id} name="foto" accept=".jpg,.jpeg,.png" required />
        {item.controlaEstoque && <>
          <InputPadrao rotulo={condicao === 'avariada' ? 'Endereço bloqueado de quarentena' : 'Endereço WMS de destino'}
            id={'destino-' + item.id} name="destino" required maxLength={120} defaultValue={item.destinoCodigo ?? ''} />
          <InputPadrao rotulo="Lote" id={'lote-' + item.id} name="lote" maxLength={80} defaultValue={item.lote ?? ''} />
        </>}
      </div>
      {erro && <p role="alert" className="text-destructive">{erro}</p>}
      <Button type="submit" disabled={ocupado || !condicao}>Salvar qualidade</Button>
    </form>}
  </div>
}

export function FluxoDevolucao({ logistica }: { logistica: boolean }) {
  const cria = usePermissao('devolucao-venda:create')
  const edita = usePermissao('devolucao-venda:edit')
  const aprova = usePermissao('conferir-devolucao:approve')
  const [fila, setFila] = useState<Fila>()
  const [detalhe, setDetalhe] = useState<Detalhe>()
  const [id, setId] = useState('')
  const [pagina, setPagina] = useState(1)
  const [revisao, setRevisao] = useState(0)
  const [novo, setNovo] = useState(false)
  const [cancelar, setCancelar] = useState(false)
  const [planos, setPlanos] = useState<{ id: string; nome: string }[]>([])
  const [plano, setPlano] = useState('')
  const [restituicao, setRestituicao] = useState('reembolso')
  const [previa, setPrevia] = useState<{ id: string; usaCreditoDaVenda: boolean; credito: string; financeiro: string }>()
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const emAndamento = useRef(false)
  const pendente = useRef<{ corpo: string; id: string } | null>(null)
  const base = api + (logistica ? '/conferencia' : '')
  const titulo = logistica ? 'Confirmar devolução' : 'Devoluções de venda'

  useEffect(() => {
    const controle = new AbortController()
    clienteHttp.get<Fila>(base, { params: { pagina }, signal: controle.signal })
      .then(({ data }) => {
        if (controle.signal.aborted) return
        if (!data || !Array.isArray(data.lista) || !Number.isFinite(data.total) ||
            !Number.isFinite(data.porPagina) || data.porPagina < 1) {
          throw new Error('A lista de devoluções veio em um formato inesperado. Atualize a página.')
        }
        setFila(data)
      })
      .catch((falha) => {
        if (controle.signal.aborted) return
        setFila(undefined)
        setErro(extrairMensagemApi(falha, 'Não foi possível carregar as devoluções.'))
      })
    return () => controle.abort()
  }, [base, pagina, revisao])
  useEffect(() => {
    if (!id) return
    const controle = new AbortController()
    clienteHttp.get<Detalhe>(base + '/' + id, { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setDetalhe(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível carregar a ficha.')) })
    return () => controle.abort()
  }, [base, id, revisao])
  useEffect(() => {
    if (!logistica || !aprova || !id) return
    const controle = new AbortController()
    clienteHttp.get<typeof planos>(api + '/conferencia/planos', { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setPlanos(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível carregar o plano financeiro.')) })
    return () => controle.abort()
  }, [aprova, id, logistica])
  useEffect(() => {
    if (!logistica || !aprova || !id) return
    const controle = new AbortController()
    clienteHttp.get<Omit<NonNullable<typeof previa>, 'id'>>(base + '/' + id + '/restituicao', { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setPrevia({ ...data, id }) })
      .catch((falha) => { if (!controle.signal.aborted) {
        setPrevia(undefined)
        setErro(extrairMensagemApi(falha, 'Não foi possível conferir a restituição.'))
      } })
    return () => controle.abort()
  }, [aprova, base, id, logistica, revisao])

  const executar: Executar = async (caminho, corpo, mensagem, idempotente) => {
    if (emAndamento.current) return false
    emAndamento.current = true
    setOcupado(true); setErro(''); setAviso('')
    try {
      if (idempotente) {
        const chave = JSON.stringify([caminho, corpo])
        if (pendente.current?.corpo !== chave) pendente.current = { corpo: chave, id: crypto.randomUUID() }
        corpo = { ...corpo, operacaoId: pendente.current.id }
      }
      await clienteHttp.post(api + caminho, corpo)
      pendente.current = null
      setAviso(mensagem)
      setRevisao((valor) => valor + 1)
      return true
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível registrar a alteração.'))
      if (caminho.endsWith('/receber')) setRevisao((valor) => valor + 1)
      return false
    } finally {
      emAndamento.current = false
      setOcupado(false)
    }
  }

  function abrir(id: string) {
    setId(id); setDetalhe(undefined); setPrevia(undefined); setCancelar(false); setPlano(''); setRestituicao('reembolso'); setErro(''); setNovo(false)
  }

  async function baixarFoto(item: Item) {
    try {
      const { data } = await clienteHttp.get<Blob>(api + '/' + id + '/fotos/' + item.id, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const link = document.createElement('a')
      link.href = url
      link.download = data.type === 'image/png' ? 'foto.png' : 'foto.jpg'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível abrir a foto.'))
    }
  }

  return <main className="min-w-0 space-y-4">
    <TituloPagina caminho={(logistica ? 'Logística > ' : 'Vendas > ') + titulo}>{titulo}</TituloPagina>
    {erro && <p role="alert" className="break-words text-destructive">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
    {novo && <Solicitar executar={executar} ocupado={ocupado} voltar={() => setNovo(false)} />}
    {!novo && !id && <CardPadrao titulo={logistica ? 'Devoluções para conferência' : 'Solicitações'}>
      {!logistica && cria && <Button className="mb-3" onClick={() => { setNovo(true); setAviso(''); setErro('') }}>Nova devolução</Button>}
      {!fila && !erro && <p role="status">Carregando devoluções…</p>}
      {fila?.lista.length === 0 && <p>Nenhuma devolução nesta fila.</p>}
      <ul className="space-y-2">{fila?.lista.map((l) => <li key={l.id} className="flex flex-wrap justify-between gap-2 border-b border-border py-2">
        <div className="min-w-0"><p className="break-words font-medium">Venda {l.venda.numero} · {l.venda.clienteNome}</p>
          <p>{status[l.status]}{l.valorTotal && ' · ' + moeda(l.valorTotal)}</p>
        </div>
        <Button variant="outline" onClick={() => abrir(l.id)}>Abrir</Button>
      </li>)}</ul>
      {fila && (pagina > 1 || pagina * fila.porPagina < fila.total) && <nav aria-label="Páginas de devoluções" className="mt-3 flex flex-wrap gap-2">
        <Button variant="outline" disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Anterior</Button>
        <Button variant="outline" disabled={pagina * fila.porPagina >= fila.total} onClick={() => setPagina(pagina + 1)}>Próxima</Button>
      </nav>}
    </CardPadrao>}
    {id && <Button variant="outline" disabled={ocupado} onClick={() => abrir('')}>Voltar à fila</Button>}
    {id && !detalhe && !erro && <p role="status">Carregando ficha…</p>}
    {detalhe && <CardPadrao titulo={'Venda ' + detalhe.venda.numero} descricao={status[detalhe.status]}>
      <p className="break-words">{detalhe.venda.clienteNome} · Motivo: {detalhe.motivo}</p>
      {detalhe.valorTotal && <p>Valor dos itens: {moeda(detalhe.valorTotal)}</p>}
      {detalhe.contaPagarId && <p>Restituição registrada em Contas a Pagar.</p>}
      {Number(detalhe.creditoRestituido) > 0 && <p>Crédito restituído: {moeda(detalhe.creditoRestituido!)}</p>}
      <ul className="my-3 space-y-3">{detalhe.itens.map((item) => <li key={item.id} className="space-y-2 rounded border border-border p-3">
        <p className="break-words font-medium">{item.descricao} · {item.codigo}</p>
        <p>{item.conferida} de {item.quantidade} {item.unidade} conferidos</p>
        {item.condicao && <p>{item.condicao === 'revenda' ? 'Apta para revenda' : 'Avariada'}{item.destinoCodigo && ' · ' + item.destinoCodigo}</p>}
        {item.temFoto && <Button variant="outline" size="sm" onClick={() => void baixarFoto(item)}>Baixar foto</Button>}
        {logistica && aprova && detalhe.status === 'solicitada' && <ItemConferencia item={item} id={id} executar={executar} ocupado={ocupado} />}
      </li>)}</ul>
      {!logistica && edita && detalhe.status === 'solicitada' && <Button variant="outline" onClick={() => setCancelar(true)}>Cancelar solicitação</Button>}
      {cancelar && <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => {
        e.preventDefault()
        void executar('/' + id + '/cancelar', { motivo: new FormData(e.currentTarget).get('motivo') }, 'Devolução cancelada.')
          .then((ok) => { if (ok) setCancelar(false) })
      }}>
        <InputPadrao name="motivo" rotulo="Motivo do cancelamento" required minLength={3} maxLength={300} />
        <Button type="submit" disabled={ocupado}>Confirmar cancelamento</Button>
      </form>}
      {logistica && aprova && previa?.id === id && detalhe.status === 'solicitada' && detalhe.itens.every((i) => i.condicao && i.temFoto) && <form
        className="flex flex-wrap items-end gap-3" onSubmit={(e) => {
          e.preventDefault()
          void executar('/conferencia/' + id + '/receber', {
            ...(Number(previa.financeiro) > 0 ? { planoFinanceiroId: plano, vencimento: new FormData(e.currentTarget).get('vencimento') } : {}),
            ...(previa.usaCreditoDaVenda ? { creditoConferido: previa.credito } : restituicao === 'credito' ? { restituicao } : {}),
          },
            'Recebimento registrado.', true)
        }}>
        {previa.usaCreditoDaVenda && <dl className="w-full space-y-1">
          <div><dt className="inline">Crédito a restituir </dt><dd className="inline font-medium">{moeda(previa.credito)}</dd></div>
          <div><dt className="inline">Valor do reembolso </dt><dd className="inline font-medium">{moeda(previa.financeiro)}</dd></div>
        </dl>}
        {Number(previa.financeiro) > 0 && <>
          <SelectPadrao rotulo="Plano financeiro de despesa" obrigatorio valor={plano} aoMudar={setPlano}
            opcoes={planos.map((p) => ({ label: p.nome, value: p.id }))} />
          {!previa.usaCreditoDaVenda && <SelectPadrao rotulo="Destino da restituição" valor={restituicao} aoMudar={setRestituicao}
            opcoes={[{ value: 'reembolso', label: 'Reembolso' }, { value: 'credito', label: 'Crédito para próxima compra' }]} />}
          <InputPadrao rotulo="Vencimento da restituição" name="vencimento" type="date" min={hojeLocal()} required />
        </>}
        <Button type="submit" disabled={ocupado || (Number(previa.financeiro) > 0 && !plano)}>Confirmar recebimento</Button>
      </form>}
    </CardPadrao>}
  </main>
}

export function TelaDevolucao({ logistica = false }: { logistica?: boolean }) {
  return <ProtegerRota chaveDaPagina={logistica ? 'confirmar-devolucao' : 'devolucoes-venda'}><FluxoDevolucao logistica={logistica} /></ProtegerRota>
}
