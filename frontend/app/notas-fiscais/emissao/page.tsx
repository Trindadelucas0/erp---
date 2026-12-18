'use client'
import { useEffect, useState, type FormEvent } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CamposDestinatario, CamposFiscalItem, destinatarioVazio, fiscalValido, fiscalVazio, type DestinatarioEmissao, type FiscalItemEmissao } from '@/components/notas-fiscais/campos-emissao'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { clienteHttp } from '@/services/api'
import { usePermissao } from '@/hooks/use-permissao'

type Pedido = { id: string; numero: number; clienteNome: string; total: string }
type Detalhe = Pedido & { itens: { descricao: string; quantidade: string; produto: { ncm: string | null } | null }[]; orcamento: { cnpj: string | null; logradouro: string | null; numeroEndereco: string | null; bairro: string | null; cidade: string | null; uf: string | null; cep: string | null }; venda: { pagamentos: { forma: string }[] } }
type Nota = { id: string; status: string; destinatario: string; total: string; natureza: string; numeroAutorizado: number | null }
type Config = { config: { inscricaoEstadual: string; codigoMunicipio: string; serie: number } | null; homologacaoDisponivel: boolean }

function Conteudo() {
  const podeCriar = usePermissao('fiscal-emissao:create')
  const podeEditar = usePermissao('fiscal-emissao:edit')
  const podeAprovar = usePermissao('fiscal-emissao:approve')
  const [pedidos, setPedidos] = useState<Pedido[]>([])
  const [notas, setNotas] = useState<Nota[]>([])
  const [config, setConfig] = useState<Config | null>(null)
  const [pagina, setPagina] = useState(1)
  const [total, setTotal] = useState(0)
  const [ie, setIe] = useState('')
  const [municipio, setMunicipio] = useState('')
  const [serie, setSerie] = useState('1')
  const [pedido, setPedido] = useState<Detalhe | null>(null)
  const [destinatario, setDestinatario] = useState<DestinatarioEmissao>(destinatarioVazio())
  const [fiscais, setFiscais] = useState<FiscalItemEmissao[]>([])
  const [tipoPix, setTipoPix] = useState<'17' | '20'>('17')
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  async function carregar() {
    try {
      const [p, n, c] = await Promise.all([
        clienteHttp.get<Pedido[]>('/notas-fiscais/pedidos'),
        clienteHttp.get<{ lista: Nota[]; total: number }>('/notas-fiscais/emissao', { params: { pagina } }),
        clienteHttp.get<Config>('/notas-fiscais/config'),
      ])
      setPedidos(p.data); setNotas(n.data.lista); setTotal(n.data.total); setConfig(c.data)
      setIe(c.data.config?.inscricaoEstadual ?? ''); setMunicipio(c.data.config?.codigoMunicipio ?? ''); setSerie(String(c.data.config?.serie ?? 1))
    } catch (e) { setErro(mensagemDeErroApi(e, 'Não foi possível carregar as notas.')) }
  }
  useEffect(() => { void carregar() }, [pagina])
  async function selecionar(id: string) {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Detalhe>(`/notas-fiscais/pedidos/${id}`)
      setPedido(data); setFiscais(data.itens.map(fiscalVazio))
      setDestinatario({ ...destinatarioVazio(), destinatario: data.clienteNome, documento: data.orcamento.cnpj ?? '',
        logradouro: data.orcamento.logradouro ?? '', numeroEndereco: data.orcamento.numeroEndereco ?? '',
        bairro: data.orcamento.bairro ?? '', municipio: data.orcamento.cidade ?? '', uf: data.orcamento.uf ?? '', cep: data.orcamento.cep ?? '' })
    } catch (e) { setErro(mensagemDeErroApi(e, 'Não foi possível abrir o pedido.')) }
  }
  async function salvarConfig(e: FormEvent) {
    e.preventDefault(); setErro(''); setOcupado(true)
    try {
      await clienteHttp.put('/notas-fiscais/config', { inscricaoEstadual: ie.replace(/\D/g, ''), codigoMunicipio: municipio.replace(/\D/g, ''), serie: Number(serie), regimeNormal: true })
      setMensagem('Configuração fiscal salva.'); await carregar()
    } catch (err) { setErro(mensagemDeErroApi(err, 'Não foi possível salvar a configuração.')) } finally { setOcupado(false) }
  }
  async function criar(e: FormEvent) {
    e.preventDefault()
    if (!pedido || fiscais.some((item) => !fiscalValido(item))) { setErro('Confira o CFOP e as alíquotas de todos os itens.'); return }
    setErro(''); setOcupado(true)
    try {
      await clienteHttp.post('/notas-fiscais/emissao', { origem: 'pedido', pedidoId: pedido.id, destinatario, fiscais,
        ...(pedido.venda.pagamentos.some((p) => p.forma === 'pix') ? { tipoPix } : {}), operacaoId: crypto.randomUUID() })
      setMensagem('Rascunho criado. Confira antes de enviar à homologação.'); setPedido(null); await carregar()
    } catch (err) { setErro(mensagemDeErroApi(err, 'Não foi possível criar o rascunho.')) } finally { setOcupado(false) }
  }
  async function acao(id: string, tipo: 'enviar' | 'consultar' | 'descartar') {
    setErro(''); setOcupado(true)
    try { await clienteHttp.post(`/notas-fiscais/emissao/${id}/${tipo}`); setMensagem('Nota atualizada.'); await carregar() }
    catch (err) { setErro(mensagemDeErroApi(err, 'Não foi possível atualizar a nota.')) } finally { setOcupado(false) }
  }
  return <div className="space-y-5">
    <TituloPagina caminho="Notas Fiscais > Emissão de nota fiscal">Emissão de nota fiscal</TituloPagina>
    <Aviso tipo="info">A emissão cria um rascunho. O envio à Focus NFe em homologação exige uma ação separada.</Aviso>
    {erro && <Aviso tipo="erro">{erro}</Aviso>}{mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
    {podeEditar && <CardPadrao titulo="Configuração da emissão"><form onSubmit={(e) => void salvarConfig(e)} className="grid gap-3 sm:grid-cols-4">
      <label>Inscrição estadual<input required value={ie} onChange={(e) => setIe(e.target.value)} className="block w-full rounded border p-2" /></label>
      <label>Código IBGE do município<input required value={municipio} onChange={(e) => setMunicipio(e.target.value)} className="block w-full rounded border p-2" /></label>
      <label>Série<input required type="number" min="1" max="999" value={serie} onChange={(e) => setSerie(e.target.value)} className="block w-full rounded border p-2" /></label>
      <Button disabled={ocupado} type="submit">Salvar configuração</Button>
    </form></CardPadrao>}
    <p className="text-sm">Focus em homologação: {config?.homologacaoDisponivel ? 'disponível' : 'indisponível'}</p>
    {podeCriar && <CardPadrao titulo="Pedidos pagos sem nota">{pedidos.length === 0 && <p>Nenhum pedido disponível.</p>}{pedidos.map((p) => <div key={p.id} className="flex items-center justify-between gap-3 border-b py-2"><span>Pedido {p.numero} · {p.clienteNome} · R$ {p.total}</span><Button type="button" variant="outline" onClick={() => void selecionar(p.id)}>Conferir</Button></div>)}</CardPadrao>}
    {podeCriar && pedido && <CardPadrao titulo={`Conferir pedido ${pedido.numero}`}><form onSubmit={(e) => void criar(e)} className="space-y-4">
      <CamposDestinatario valor={destinatario} aoMudar={setDestinatario} />
      {pedido.itens.map((item, indice) => <section key={indice} className="space-y-2 rounded border p-3"><h3 className="font-medium">{item.descricao} · {item.quantidade} {item.produto?.ncm ? `· NCM ${item.produto.ncm}` : '· NCM ausente'}</h3><CamposFiscalItem valor={fiscais[indice]} aoMudar={(novo) => setFiscais((atual) => atual.map((valor, i) => i === indice ? novo : valor))} /></section>)}
      {pedido.venda.pagamentos.some((p) => p.forma === 'pix') && <SelectPadrao rotulo="Tipo de Pix" valor={tipoPix} aoMudar={(v) => setTipoPix(v as '17' | '20')} opcoes={[{ value: '17', label: 'Dinâmico' }, { value: '20', label: 'Estático' }]} />}
      <Button disabled={ocupado} type="submit">Criar rascunho</Button>
    </form></CardPadrao>}
    <CardPadrao titulo="Notas fiscais">{notas.map((n) => <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2"><span>{n.destinatario} · {n.natureza} · {n.status} · R$ {n.total}{n.numeroAutorizado ? ` · nº ${n.numeroAutorizado}` : ''}</span><div className="flex gap-2">{podeAprovar && config?.homologacaoDisponivel && n.status === 'rascunho' && <Button disabled={ocupado} type="button" onClick={() => void acao(n.id, 'enviar')}>Enviar à homologação</Button>}{podeAprovar && config?.homologacaoDisponivel && ['enviando', 'processando', 'erro_envio', 'autorizada'].includes(n.status) && <Button disabled={ocupado} type="button" variant="outline" onClick={() => void acao(n.id, 'consultar')}>Consultar</Button>}{podeEditar && ['rascunho', 'rejeitada'].includes(n.status) && <Button disabled={ocupado} type="button" variant="outline" onClick={() => void acao(n.id, 'descartar')}>Descartar</Button>}</div></div>)}{notas.length === 0 && <p>Nenhuma nota.</p>}<div className="mt-3 flex gap-2"><Button type="button" variant="outline" disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Anterior</Button><span>Página {pagina}</span><Button type="button" variant="outline" disabled={pagina * 25 >= total} onClick={() => setPagina(pagina + 1)}>Próxima</Button></div></CardPadrao>
  </div>
}
export default function PaginaEmissaoNota() { return <ProtegerRota chaveDaPagina="emissao-fiscal"><Conteudo /></ProtegerRota> }
