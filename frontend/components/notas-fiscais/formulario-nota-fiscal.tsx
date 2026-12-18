'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'
import { rotuloFormaPagamento } from '@/lib/receber-pagamento-desenvolvimento'

export const apiFiscal = '/notas-fiscais'
export const moedaFiscal = (valor: string | number | null) =>
  valor === null ? '—' : Number(valor).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const listaUfs = 'AC AL AP AM BA CE DF ES GO MA MT MS PA PB PR PE PI RJ RN RS RO RR SC SP SE TO'.split(' ')
  .map((sigla) => ({ label: sigla, value: sigla }))
const opcoes = (itens: string[]) => itens.map((valor) => ({ label: valor, value: valor }))
const formas = [
  { value: '90', label: 'Sem pagamento' }, { value: '01', label: 'Dinheiro' }, { value: '03', label: 'Cartão de crédito' },
  { value: '04', label: 'Cartão de débito' }, { value: '15', label: 'Boleto' },
  { value: '17', label: 'Pix dinâmico' }, { value: '20', label: 'Pix estático' },
]
const camposDestinatario = [
  ['destinatario', 'Nome ou razão social', 120], ['documento', 'CPF ou CNPJ', 22], ['ieDestinatario', 'Inscrição estadual', 20],
  ['logradouro', 'Logradouro', 60], ['numeroEndereco', 'Número', 60], ['bairro', 'Bairro', 60],
  ['municipio', 'Município', 60], ['codigoMunicipio', 'Código IBGE do município', 7], ['cep', 'CEP', 9],
] as const

type Fiscal = { cfop: string; cstIcms: string; cstPis: string; cstCofins: string }
const fiscalInicial: Fiscal = { cfop: '', cstIcms: '', cstPis: '', cstCofins: '' }
const camposAvulsos = [
  ['codigo','Código do produto'], ['descricao','Descrição'], ['ncm','NCM'], ['unidade','Unidade'],
  ['quantidade','Quantidade'], ['preco','Preço unitário'], ['desconto','Desconto'],
] as const
export type PedidoFiscal = {
  id: string; numero: string; clienteNome: string; total: string
  orcamento: { cnpj: string; logradouro: string; numeroEndereco: string; bairro: string; cidade: string; uf: string; cep: string }
  venda?: { formaPagamento: string | null; pagamentos: { forma: string; valor: string; valorEntregue: string | null }[] }
  itens: { codigo: string; descricao: string; quantidade: string; precoUnitario: string; produto: { ncm?: string | null } | null }[]
}
type Item = { id: number; fiscal: Fiscal; origem: string }

export function FormularioNotaFiscal({ pedido, aoCriar, aoCancelar }: {
  pedido?: PedidoFiscal; aoCriar: (id: string) => void; aoCancelar: () => void
}) {
  const [tipo, setTipo] = useState('saida')
  const [pagamento, setPagamento] = useState('90')
  const [tipoPix, setTipoPix] = useState('')
  const [uf, setUf] = useState(pedido?.orcamento.uf ?? '')
  const [ie, setIe] = useState('')
  const [itens, setItens] = useState<Item[]>(() => Array.from({ length: pedido?.itens.length ?? 1 }, (_, id) => ({
    id, fiscal: fiscalInicial, origem: '',
  })))
  const [cfops, setCfops] = useState<{ codigo: string; nome: string }[]>([])
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const envio = useRef(false)
  const contador = useRef(itens.length)
  const operacao = useRef<{ corpo: string; id: string } | null>(null)
  const modelo = pedido?.orcamento
  const pagamentos = pedido?.venda?.pagamentos ?? []
  const existePix = pagamentos.some((p) => p.forma === 'pix')
  const padrao: Record<string, string | undefined> = {
    destinatario: pedido?.clienteNome, documento: modelo?.cnpj, logradouro: modelo?.logradouro,
    numeroEndereco: modelo?.numeroEndereco, bairro: modelo?.bairro, municipio: modelo?.cidade, cep: modelo?.cep,
  }

  useEffect(() => {
    const controller = new AbortController()
    clienteHttp.get<typeof cfops>(apiFiscal + '/cfops', { signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setCfops(data) })
      .catch((falha) => { if (!controller.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível carregar os CFOPs cadastrados.')) })
    return () => controller.abort()
  }, [])

  function editarFiscal(id: number, chave: keyof Fiscal, valor: string) {
    setItens((lista) => lista.map((i) => i.id === id ? { ...i, fiscal: { ...i.fiscal, [chave]: valor } } : i))
  }

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (envio.current) return
    setErro('')
    if (existePix && !tipoPix) {
      setErro('Informe se o Pix foi estático ou dinâmico.')
      return
    }
    if (!uf || !ie || itens.some(({ fiscal, origem }) => !Object.values(fiscal).every(Boolean) || (!pedido && !origem))) {
      setErro('Confira a UF, o indicador de inscrição estadual, o CFOP, a origem e os CST de cada item.')
      return
    }
    const campos = new FormData(e.currentTarget)
    const valor = (nome: string) => String(campos.get(nome) ?? '').trim()
    const destinatario = {
      ...Object.fromEntries(camposDestinatario.map(([nome]) => [nome, valor(nome)])),
      uf, indicadorIe: ie, ieDestinatario: valor('ieDestinatario') || null,
    }
    const fiscais = itens.map(({ id, fiscal }) => ({
      ...fiscal, aliquotaIcms: valor('icms-' + id), aliquotaPis: valor('pis-' + id), aliquotaCofins: valor('cofins-' + id),
    }))
    const corpo = pedido ? {
      origem: 'pedido', pedidoId: pedido.id, destinatario, fiscais, ...(existePix ? { tipoPix } : {}),
    } : {
      origem: 'avulsa', tipo, natureza: valor('natureza'), destinatario, frete: valor('frete'),
      formaPagamento: pagamento, chaveReferenciada: valor('chaveReferenciada') || null,
      itens: itens.map(({ id, origem }, indice) => ({
        ...Object.fromEntries(camposAvulsos.map(([nome]) => [nome, valor(nome + '-' + id)])),
        origem, fiscal: fiscais[indice],
      })),
    }
    const conteudo = JSON.stringify(corpo)
    if (operacao.current?.corpo !== conteudo) operacao.current = { corpo: conteudo, id: crypto.randomUUID() }
    envio.current = true
    setOcupado(true)
    try {
      const { data } = await clienteHttp.post<{ id: string }>(apiFiscal + '/emissao', { ...corpo, operacaoId: operacao.current.id })
      aoCriar(data.id)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível preparar a nota.'))
    } finally {
      setOcupado(false)
      envio.current = false
    }
  }

  return <form className="space-y-4" onSubmit={(e) => void salvar(e)}>
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    {!pedido && <CardPadrao titulo="Operação">
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectPadrao rotulo="Tipo de documento" valor={tipo} aoMudar={setTipo} opcoes={[{ value: 'saida', label: 'Saída' }, { value: 'entrada', label: 'Entrada' }]} />
        <InputPadrao name="natureza" rotulo="Natureza da operação" maxLength={60} required />
        <InputPadrao name="frete" rotulo="Frete" inputMode="decimal" defaultValue="0" required />
        <SelectPadrao rotulo="Forma de pagamento" valor={pagamento} aoMudar={setPagamento} opcoes={formas} />
        <InputPadrao rotulo="Chave da NF-e referenciada, se houver devolução" name="chaveReferenciada" maxLength={44} inputMode="numeric" />
      </div>
    </CardPadrao>}
    {pagamentos.length > 0 && <CardPadrao titulo="Pagamentos registrados no Caixa">
      <ul className="mb-3 divide-y divide-border">{pagamentos.map((p) => <li key={p.forma} className="flex flex-wrap justify-between gap-2 py-2">
        <span>{rotuloFormaPagamento(p.forma)}</span><span>{moedaFiscal(p.valor)}</span>
      </li>)}</ul>
      {existePix && <SelectPadrao rotulo="Tipo de Pix" valor={tipoPix} aoMudar={setTipoPix} obrigatorio
        opcoes={formas.filter((f) => f.value === '17' || f.value === '20')} />}
    </CardPadrao>}
    <CardPadrao titulo={pedido ? 'Destinatário · Pedido ' + pedido.numero : 'Destinatário'}>
      <div className="grid gap-3 sm:grid-cols-2">
        {camposDestinatario.map(([nome, rotulo, max]) => <InputPadrao key={nome} name={nome} rotulo={rotulo}
          maxLength={max} required={nome !== 'ieDestinatario' || ie === '1'} defaultValue={padrao[nome] ?? ''} />)}
        <SelectPadrao rotulo="UF" valor={uf} aoMudar={setUf} opcoes={listaUfs} obrigatorio />
        <SelectPadrao rotulo="Indicador de inscrição estadual" valor={ie} aoMudar={setIe} obrigatorio opcoes={[
          { value: '1', label: 'Contribuinte' }, { value: '2', label: 'Contribuinte isento' }, { value: '9', label: 'Não contribuinte' },
        ]} />
      </div>
    </CardPadrao>
    <CardPadrao titulo="Itens e tributação">
      <div className="space-y-3">{itens.map((item, indice) => <section key={item.id} className="space-y-3 rounded-md border border-border p-3">
        <h2 className="font-semibold">{pedido?.itens[indice]?.descricao ?? 'Item ' + (indice + 1)}</h2>
        {pedido && <p className="break-words">
          {pedido.itens[indice].codigo} · NCM {pedido.itens[indice].produto?.ncm ?? 'sem cadastro'} · {pedido.itens[indice].quantidade} × {moedaFiscal(pedido.itens[indice].precoUnitario)}
        </p>}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {!pedido && <>
            {camposAvulsos.map(([nome, rotulo]) => <InputPadrao key={nome} name={nome + '-' + item.id} rotulo={rotulo} required
              defaultValue={nome === 'desconto' ? '0' : undefined}
              maxLength={nome === 'ncm' ? 8 : nome === 'unidade' ? 6 : nome === 'descricao' ? 120 : 60} />)}
            <SelectPadrao rotulo="Origem da mercadoria" id={'origem-' + item.id} valor={item.origem}
              aoMudar={(origem) => setItens((lista) => lista.map((i) => i.id === item.id ? { ...i, origem } : i))}
              opcoes={opcoes(['0','1','2','3','4','5','6','7','8'])} obrigatorio />
          </>}
          <SelectPadrao rotulo="CFOP" id={'cfop-' + item.id} valor={item.fiscal.cfop} aoMudar={(v) => editarFiscal(item.id, 'cfop', v)}
            opcoes={cfops.map((c) => ({ value: c.codigo, label: c.codigo + ' · ' + c.nome }))} obrigatorio />
          <SelectPadrao rotulo="CST ICMS" id={'icms-cst-' + item.id} valor={item.fiscal.cstIcms}
            aoMudar={(v) => editarFiscal(item.id, 'cstIcms', v)} opcoes={opcoes(['00','40','41'])} obrigatorio />
          <InputPadrao rotulo="Alíquota ICMS (%)" name={'icms-' + item.id} inputMode="decimal" required />
          <SelectPadrao rotulo="CST PIS" id={'pis-cst-' + item.id} valor={item.fiscal.cstPis}
            aoMudar={(v) => editarFiscal(item.id, 'cstPis', v)} opcoes={opcoes(['01','07','08','09'])} obrigatorio />
          <InputPadrao rotulo="Alíquota PIS (%)" name={'pis-' + item.id} inputMode="decimal" required />
          <SelectPadrao rotulo="CST COFINS" id={'cofins-cst-' + item.id} valor={item.fiscal.cstCofins}
            aoMudar={(v) => editarFiscal(item.id, 'cstCofins', v)} opcoes={opcoes(['01','07','08','09'])} obrigatorio />
          <InputPadrao rotulo="Alíquota COFINS (%)" name={'cofins-' + item.id} inputMode="decimal" required />
        </div>
        {!pedido && itens.length > 1 && <Button type="button" variant="outline" disabled={ocupado}
          onClick={() => setItens((lista) => lista.filter((i) => i.id !== item.id))}>Remover item</Button>}
      </section>)}</div>
      {!pedido && <Button type="button" variant="outline" className="mt-3" disabled={ocupado || itens.length >= 100}
        onClick={() => setItens((lista) => [...lista, { id: contador.current++, fiscal: fiscalInicial, origem: '' }])}>Adicionar item</Button>}
    </CardPadrao>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={ocupado}>Preparar rascunho</Button>
      <Button type="button" variant="outline" disabled={ocupado} onClick={aoCancelar}>Voltar</Button>
    </div>
  </form>
}
