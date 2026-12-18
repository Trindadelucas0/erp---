'use client'
import { useState, type FormEvent } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { CamposDestinatario, CamposFiscalItem, destinatarioVazio, fiscalValido, fiscalVazio, type DestinatarioEmissao, type FiscalItemEmissao } from '@/components/notas-fiscais/campos-emissao'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { clienteHttp } from '@/services/api'
import { usePermissao } from '@/hooks/use-permissao'

type Item = { id: string; codigo: string; descricao: string; ncm: string; unidade: string; origem: string; quantidade: string; preco: string; desconto: string; fiscal: FiscalItemEmissao }
const novoItem = (): Item => ({ id: crypto.randomUUID(), codigo: '', descricao: '', ncm: '', unidade: 'UN', origem: '0', quantidade: '1', preco: '', desconto: '0', fiscal: fiscalVazio() })
const pagamentos = [{ value: '90', label: 'Sem pagamento' }, { value: '01', label: 'Dinheiro' }, { value: '03', label: 'Cartão de crédito' }, { value: '04', label: 'Cartão de débito' }, { value: '15', label: 'Boleto' }, { value: '17', label: 'Pix dinâmico' }, { value: '20', label: 'Pix estático' }]
function Conteudo() {
  const podeCriar = usePermissao('fiscal-emissao:create')
  const [tipo, setTipo] = useState<'entrada' | 'saida'>('saida')
  const [natureza, setNatureza] = useState('')
  const [destinatario, setDestinatario] = useState<DestinatarioEmissao>(destinatarioVazio())
  const [frete, setFrete] = useState('0')
  const [formaPagamento, setFormaPagamento] = useState('90')
  const [chaveReferenciada, setChaveReferenciada] = useState('')
  const [itens, setItens] = useState<Item[]>([novoItem()])
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [xml, setXml] = useState('')
  function alterar(id: string, campos: Partial<Item>) { setItens((atual) => atual.map((item) => item.id === id ? { ...item, ...campos } : item)) }
  async function criar(e: FormEvent) {
    e.preventDefault(); setErro(''); setMensagem('')
    if (itens.some((i) => !fiscalValido(i.fiscal))) { setErro('Confira CFOP e alíquotas de todos os itens.'); return }
    if (chaveReferenciada && formaPagamento !== '90') { setErro('Uma nota referenciada deve usar Sem pagamento.'); return }
    setOcupado(true)
    try {
      await clienteHttp.post('/notas-fiscais/emissao', {
        origem: 'avulsa', tipo, natureza, destinatario, frete, formaPagamento,
        chaveReferenciada: chaveReferenciada || null, operacaoId: crypto.randomUUID(),
        itens: itens.map(({ id: _id, ...item }) => item),
      })
      setMensagem('Rascunho criado. Confira em Emissão de nota fiscal antes de enviar.')
      setItens([novoItem()])
    } catch (err) { setErro(mensagemDeErroApi(err, 'Não foi possível criar a nota avulsa.')) } finally { setOcupado(false) }
  }
  async function importarXml(e: FormEvent) {
    e.preventDefault(); setErro(''); setMensagem(''); setOcupado(true)
    try {
      await clienteHttp.post('/notas-fiscais/entrada-manual', { xml })
      setMensagem('XML de entrada importado para análise.'); setXml('')
    } catch (err) { setErro(mensagemDeErroApi(err, 'Não foi possível importar o XML.')) } finally { setOcupado(false) }
  }
  return <div className="space-y-5"><TituloPagina caminho="Notas Fiscais > Gerar nota manual">Gerar nota manual</TituloPagina>
    <Aviso tipo="info">Preencha os dados fiscais conferidos pela contabilidade. Esta ação salva um rascunho e não transmite a nota.</Aviso>
    {erro && <Aviso tipo="erro">{erro}</Aviso>}{mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
    {podeCriar && <CardPadrao titulo="Nota avulsa"><form onSubmit={(e) => void criar(e)} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <SelectPadrao rotulo="Tipo de operação" valor={tipo} aoMudar={(v) => setTipo(v as 'entrada' | 'saida')} opcoes={[{ value: 'entrada', label: 'Entrada' }, { value: 'saida', label: 'Saída' }]} />
        <label>Natureza da operação<input required maxLength={60} value={natureza} onChange={(e) => setNatureza(e.target.value)} className="block w-full rounded border p-2" /></label>
        <SelectPadrao rotulo="Forma de pagamento" valor={formaPagamento} aoMudar={setFormaPagamento} opcoes={pagamentos} />
      </div>
      <CamposDestinatario valor={destinatario} aoMudar={setDestinatario} />
      <div className="grid gap-3 sm:grid-cols-2">
        <label>Frete (R$)<input required inputMode="decimal" value={frete} onChange={(e) => setFrete(e.target.value)} className="block w-full rounded border p-2" /></label>
        <label>Chave da NF-e referenciada, se houver<input value={chaveReferenciada} onChange={(e) => setChaveReferenciada(e.target.value.replace(/\D/g, ''))} maxLength={44} className="block w-full rounded border p-2" /></label>
      </div>
      <h2 className="font-semibold">Itens</h2>
      {itens.map((item, indice) => <section key={item.id} className="space-y-3 rounded border p-3">
        <div className="flex justify-between"><h3>Item {indice + 1}</h3><Button type="button" variant="outline" disabled={itens.length === 1} onClick={() => setItens((atual) => atual.filter((i) => i.id !== item.id))}>Remover</Button></div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{([
          ['codigo', 'Código'], ['descricao', 'Descrição'], ['ncm', 'NCM (8 dígitos)'], ['unidade', 'Unidade'],
          ['origem', 'Origem (0 a 8)'], ['quantidade', 'Quantidade'], ['preco', 'Preço unitário'], ['desconto', 'Desconto'],
        ] as const).map(([chave, rotulo]) => <label key={chave}>{rotulo}<input required value={item[chave]} onChange={(e) => alterar(item.id, { [chave]: e.target.value })} className="block w-full rounded border p-2" /></label>)}</div>
        <CamposFiscalItem valor={item.fiscal} aoMudar={(fiscal) => alterar(item.id, { fiscal })} />
      </section>)}
      <div className="flex gap-3"><Button type="button" variant="outline" onClick={() => setItens((atual) => [...atual, novoItem()])}>Adicionar item</Button><Button type="submit" disabled={ocupado}>Criar rascunho</Button></div>
    </form></CardPadrao>}
    {podeCriar && <CardPadrao titulo="Importar XML de entrada"><form onSubmit={(e) => void importarXml(e)} className="space-y-3">
      <p className="text-sm">Use uma NF-e modelo 55 autorizada, destinada à empresa ativa. A nota entra no fluxo de Entrada de Notas.</p>
      <label>Arquivo XML<input type="file" accept=".xml,text/xml,application/xml" onChange={(e) => { const arquivo = e.target.files?.[0]; if (arquivo) void arquivo.text().then(setXml) }} className="block w-full" /></label>
      <Button type="submit" disabled={ocupado || !xml}>Importar XML</Button>
    </form></CardPadrao>}
  </div>
}
export default function PaginaNotaManual() { return <ProtegerRota chaveDaPagina="nota-fiscal-manual"><Conteudo /></ProtegerRota> }
