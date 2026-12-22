'use client'

/**
 * Notas Fiscais › Gerar nota manual — nota avulsa, sem pedido (devolução a fornecedor,
 * remessa para conserto, bonificação, devolução de venda...). O destinatário vem do
 * cadastro (cliente/fornecedor) ou é digitado; os itens vêm do cadastro de produtos ou
 * são avulsos. Os impostos aparecem calculados antes de gerar.
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { AreaTexto, Aviso, SelectNativo, Th, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { ListaNotas } from '@/components/notas-fiscais/lista-notas'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'
import { formatarNcm, type Ncm } from '@/lib/ncm'
import {
  CONFIG_FISCAL_PADRAO,
  NATUREZAS,
  calcularNota,
  cfopDaOperacao,
  naturezaPorCodigo,
  validarNota,
  type ConfigFiscal,
  type ItemEntradaNota,
  type NotaFiscal,
  type ParticipanteNota,
} from '@/lib/notas-fiscais'
import { lerNumeroBr, numeroIlegivel, textoDoNumero } from '@/lib/numero-brasileiro'

type Pessoa = {
  id: string
  nome?: string
  razaoSocial?: string
  nomeFantasia?: string
  cnpj?: string | null
  cpf?: string | null
  ie?: string | null
  estado?: string
  cidade?: string
  logradouro?: string
  numero?: string
  complemento?: string
  bairro?: string
  cep?: string
  codigoIbge?: string
  indicadorIe?: string
  email?: string
}
type Produto = { id: string; sku?: string; nomeVenda?: string; ncm?: string; codigoOrigem?: string; unidade?: string; precoVenda?: number; precoCusto?: number }
type Empresa = { id: string; name: string; cnpj: string; estado?: string; cidade?: string; active?: boolean }
type LinhaItem = { chave: string; produtoId: string | null; codigo: string; descricao: string; ncm: string; origem: string; unidade: string; quantidade: string; valorUnitario: string }

const DESTINATARIO_VAZIO: ParticipanteNota = {
  nome: '',
  documento: '',
  ie: '',
  indicadorIe: '',
  uf: '',
  cidade: '',
  endereco: '',
  logradouro: '',
  numero: '',
  complemento: '',
  bairro: '',
  cep: '',
  codigoMunicipio: '',
  email: '',
}
const normalizar = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
const num = (v: string) => lerNumeroBr(v) ?? 0
let seq = 0
const novaChave = () => `l-${Date.now()}-${seq++}`

function ConteudoNotaManual() {
  const clientes = useColecao<Pessoa>('/clientes', 'clientes')
  const fornecedores = useColecao<Pessoa>('/fornecedores', 'fornecedores')
  const produtos = useColecao<Produto>('/produtos', 'produtos')
  const empresas = useColecao<Empresa>('/companies', 'empresas')
  const notas = useColecao<NotaFiscal>('/notas-fiscais', 'notas')
  const [config, setConfig] = useState<ConfigFiscal>(CONFIG_FISCAL_PADRAO)

  const [natureza, setNatureza] = useState('devolucao-compra')
  const [destinatario, setDestinatario] = useState<ParticipanteNota>(DESTINATARIO_VAZIO)
  const [buscaPessoa, setBuscaPessoa] = useState('')
  const [buscaProduto, setBuscaProduto] = useState('')
  const [itens, setItens] = useState<LinhaItem[]>([])
  const [frete, setFrete] = useState('')
  const [info, setInfo] = useState('')
  const [chaveReferenciada, setChaveReferenciada] = useState('')
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigFiscal }>('/notas-fiscais/config')
      .then(({ data }) => setConfig(data.config))
      .catch(() => undefined)
    clienteHttp
      .get<{ ncms: Ncm[] }>('/ncms', { params: { ativos: 1 } })
      .then(({ data }) => setNcms(data.ncms ?? []))
      .catch(() => undefined)
  }, [])

  // NCMs cadastrados: a nota só aceita estes, e a prévia calcula com os parâmetros deles.
  const [ncms, setNcms] = useState<Ncm[]>([])
  const parametrosNcm = useMemo(() => Object.fromEntries(ncms.map((n) => [n.codigo, n])), [ncms])
  const codigosNcm = useMemo(() => new Set(ncms.map((n) => n.codigo)), [ncms])

  const nat = naturezaPorCodigo(natureza)
  // A SEFAZ só aceita devolução que cita a nota original.
  const ehDevolucao = natureza === 'devolucao-compra' || natureza === 'devolucao-venda'
  const empresa = empresas.itens.find((e) => e.active !== false)
  const emitente: ParticipanteNota = { nome: empresa?.name ?? '', documento: empresa?.cnpj ?? '', uf: empresa?.estado ?? '', cidade: empresa?.cidade ?? '' }

  const pessoasEncontradas = useMemo(() => {
    const termo = normalizar(buscaPessoa.trim())
    const dig = buscaPessoa.replace(/\D/g, '')
    if (termo.length < 2) return []
    const todas = [
      ...clientes.itens.map((p) => ({ ...p, papel: 'Cliente' })),
      ...fornecedores.itens.map((p) => ({ ...p, papel: 'Fornecedor' })),
    ]
    return todas
      .filter(
        (p) =>
          normalizar(p.nome ?? p.razaoSocial).includes(termo) ||
          normalizar(p.nomeFantasia).includes(termo) ||
          (dig.length >= 3 && String(p.cnpj ?? p.cpf ?? '').replace(/\D/g, '').includes(dig))
      )
      .slice(0, 8)
  }, [buscaPessoa, clientes.itens, fornecedores.itens])

  const produtosEncontrados = useMemo(() => {
    const termo = normalizar(buscaProduto.trim())
    if (termo.length < 2) return []
    return produtos.itens.filter((p) => normalizar(p.nomeVenda).includes(termo) || String(p.sku ?? '').includes(buscaProduto.trim())).slice(0, 8)
  }, [buscaProduto, produtos.itens])

  function usarPessoa(p: Pessoa) {
    setDestinatario({
      nome: String(p.nome ?? p.razaoSocial ?? ''),
      documento: String(p.cnpj ?? p.cpf ?? ''),
      ie: p.ie ?? '',
      indicadorIe: String(p.indicadorIe ?? ''),
      uf: String(p.estado ?? ''),
      cidade: String(p.cidade ?? ''),
      endereco: [p.logradouro, p.numero, p.bairro].filter(Boolean).join(', '),
      logradouro: String(p.logradouro ?? ''),
      numero: String(p.numero ?? ''),
      complemento: String(p.complemento ?? ''),
      bairro: String(p.bairro ?? ''),
      cep: String(p.cep ?? ''),
      codigoMunicipio: String(p.codigoIbge ?? ''),
      email: String(p.email ?? ''),
    })
    setBuscaPessoa('')
  }

  function adicionarProduto(p: Produto) {
    // Devolução de compra e entradas usam o custo; o resto, o preço de venda.
    const usaCusto = nat?.codigo === 'devolucao-compra' || nat?.tipo === 'entrada'
    const valor = (usaCusto ? p.precoCusto : p.precoVenda) ?? 0
    setItens((l) => [
      ...l,
      {
        chave: novaChave(),
        produtoId: p.id,
        codigo: p.sku ?? '',
        descricao: p.nomeVenda ?? '',
        ncm: p.ncm ?? '',
        origem: p.codigoOrigem ?? '0',
        unidade: p.unidade ?? 'UN',
        quantidade: '1',
        valorUnitario: textoDoNumero(valor),
      },
    ])
    setBuscaProduto('')
  }

  function adicionarAvulso() {
    setItens((l) => [...l, { chave: novaChave(), produtoId: null, codigo: '', descricao: '', ncm: '', origem: '0', unidade: 'UN', quantidade: '1', valorUnitario: '' }])
  }

  function alterarItem(chave: string, mudanca: Partial<LinhaItem>) {
    setItens((l) => l.map((i) => (i.chave === chave ? { ...i, ...mudanca } : i)))
  }

  const itensNota: ItemEntradaNota[] = itens.map((i) => ({
    produtoId: i.produtoId,
    codigo: i.codigo,
    descricao: i.descricao,
    ncm: i.ncm.replace(/\D/g, ''),
    origem: i.origem,
    unidade: i.unidade,
    quantidade: num(i.quantidade),
    valorUnitario: num(i.valorUnitario),
  }))
  const erros = validarNota({ natureza: nat, destinatario, itens: itensNota, ncmsCadastrados: ncms.length ? codigosNcm : undefined })
  const previa =
    nat && itensNota.length
      ? calcularNota({ natureza: nat, emitente, destinatario, itens: itensNota, valorFrete: num(frete), config, ncms: parametrosNcm })
      : null

  async function gerar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    setMensagem('')
    if (erros.length) {
      setErro(erros[0])
      return
    }
    if (numeroIlegivel(frete)) return setErro('Confira o valor do frete: use só números (ex.: 1.500,00).')
    setSalvando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ nota: NotaFiscal; transmissao?: { ok: boolean; mensagem: string } }>('/notas-fiscais/manual', {
        natureza,
        destinatario,
        itens: itensNota,
        valorFrete: num(frete),
        informacoesComplementares: info,
        chaveReferenciada: ehDevolucao ? chaveReferenciada : undefined,
      })
      const gerada = `Nota nº ${data.nota.numero} gerada (${data.nota.naturezaRotulo}, CFOP ${data.nota.cfop}): ${formatarMoeda(data.nota.totais.valorNota)}.`
      setMensagem(data.transmissao?.ok ? ` SEFAZ: ${data.transmissao.mensagem}` : gerada)
      if (data.transmissao && !data.transmissao.ok) setErro(`SEFAZ: ${data.transmissao.mensagem}`)
      setItens([])
      setFrete('')
      setInfo('')
      setChaveReferenciada('')
      setDestinatario(DESTINATARIO_VAZIO)
      setTentou(false)
      await notas.recarregar()
    } catch (err) {
      setErro(mensagemDeErroApi(err, 'Não foi possível gerar a nota.'))
    } finally {
      setSalvando(false)
    }
  }

  const manuais = notas.itens.filter((n) => n.origem === 'manual')

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Notas Fiscais > Gerar nota manual">Gerar nota manual</TituloPagina>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}

      <form onSubmit={gerar} noValidate className="space-y-6">
        <CardPadrao titulo="1. Operação">
          <div className="grid gap-3 sm:grid-cols-2">
            <SelectNativo
              rotulo="Natureza da operação"
              name="natureza-operacao"
              obrigatorio
              valor={natureza}
              aoMudar={(v) => {
                setNatureza(v)
                // A chave é da nota original daquela operação: não passa de uma devolução para a outra.
                setChaveReferenciada('')
              }}
              opcoes={NATUREZAS.map((n) => ({ valor: n.codigo, rotulo: `${n.rotulo} (${n.tipo === 'saida' ? 'saída' : 'entrada'})` }))}
            />
            {nat && (
              <div className="space-y-1 self-end text-sm">
                <p>
                  CFOP: <strong>{cfopDaOperacao(nat, emitente.uf, destinatario.uf)}</strong>{' '}
                  <span className="text-muted-foreground">({nat.cfopInterno} no estado / {nat.cfopInterestadual} fora)</span>
                </p>
                <p className="text-muted-foreground">
                  {nat.tributaIcms ? 'Com ICMS' : 'Sem ICMS'} · {nat.tributaPisCofins ? 'com PIS/COFINS' : 'sem PIS/COFINS'}
                </p>
              </div>
            )}
          </div>
        </CardPadrao>

        <CardPadrao titulo={nat?.tipo === 'entrada' ? '2. Remetente' : '2. Destinatário'} descricao="Busque no cadastro de clientes e fornecedores ou preencha à mão.">
          <div className="space-y-3">
            <div className="max-w-md space-y-1.5">
              <label htmlFor="busca-destinatario" className="text-sm font-medium">
                Buscar cliente ou fornecedor
              </label>
              <input
                id="busca-destinatario"
                name="busca-destinatario"
                type="search"
                autoComplete="off"
                placeholder="Nome ou CNPJ/CPF"
                value={buscaPessoa}
                onChange={(e) => setBuscaPessoa(e.target.value)}
                className={classesCampo}
              />
            </div>
            {buscaPessoa.trim().length >= 2 && (
              <ul className="max-w-2xl divide-y divide-border rounded-md border border-border text-sm">
                {pessoasEncontradas.length === 0 && <li className="px-3 py-2 text-muted-foreground">Nenhum cadastro encontrado.</li>}
                {pessoasEncontradas.map((p) => (
                  <li key={`${p.papel}-${p.id}`} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>
                      {p.nome ?? p.razaoSocial} <span className="text-muted-foreground">· {p.papel} · {p.cnpj ?? p.cpf} · {p.estado}</span>
                    </span>
                    <Button type="button" size="sm" variant="outline" aria-label={`Usar ${p.nome ?? p.razaoSocial} como destinatário`} onClick={() => usarPessoa(p)}>
                      Usar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="grid gap-3 sm:grid-cols-3">
              <InputPadrao rotulo="Nome / razão social" name="destinatario-nome" obrigatorio value={destinatario.nome} onChange={(e) => setDestinatario((d) => ({ ...d, nome: e.target.value }))} />
              <InputPadrao rotulo="CPF/CNPJ" name="destinatario-documento" obrigatorio value={destinatario.documento} onChange={(e) => setDestinatario((d) => ({ ...d, documento: e.target.value }))} />
              <InputPadrao rotulo="Inscrição estadual" name="destinatario-ie" value={destinatario.ie ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, ie: e.target.value }))} />
              <InputPadrao
                rotulo="UF"
                name="destinatario-uf"
                obrigatorio
                maxLength={2}
                value={destinatario.uf}
                onChange={(e) => setDestinatario((d) => ({ ...d, uf: e.target.value.toUpperCase() }))}
              />
              <SelectNativo
                rotulo="Contribuinte de ICMS"
                name="destinatario-indicador-ie"
                valor={destinatario.indicadorIe ?? ''}
                aoMudar={(v) => setDestinatario((d) => ({ ...d, indicadorIe: v }))}
                opcoes={[
                  { valor: '', rotulo: 'Deduzir pela inscrição estadual' },
                  { valor: '1', rotulo: 'Contribuinte (tem IE)' },
                  { valor: '2', rotulo: 'Contribuinte isento de IE' },
                  { valor: '9', rotulo: 'Não contribuinte' },
                ]}
              />
              <InputPadrao rotulo="CEP" name="destinatario-cep" inputMode="numeric" value={destinatario.cep ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, cep: e.target.value }))} />
              <InputPadrao rotulo="Logradouro" name="destinatario-logradouro" value={destinatario.logradouro ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, logradouro: e.target.value }))} />
              <InputPadrao rotulo="Número" name="destinatario-numero" value={destinatario.numero ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, numero: e.target.value }))} />
              <InputPadrao rotulo="Complemento" name="destinatario-complemento" value={destinatario.complemento ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, complemento: e.target.value }))} />
              <InputPadrao rotulo="Bairro" name="destinatario-bairro" value={destinatario.bairro ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, bairro: e.target.value }))} />
              <InputPadrao rotulo="Cidade" name="destinatario-cidade" value={destinatario.cidade ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, cidade: e.target.value }))} />
              <InputPadrao
                rotulo="Código IBGE do município"
                name="destinatario-codigo-municipio"
                inputMode="numeric"
                maxLength={7}
                value={destinatario.codigoMunicipio ?? ''}
                onChange={(e) => setDestinatario((d) => ({ ...d, codigoMunicipio: e.target.value.replace(/\D/g, '') }))}
              />
              <InputPadrao rotulo="E-mail (recebe a nota)" name="destinatario-email" type="email" value={destinatario.email ?? ''} onChange={(e) => setDestinatario((d) => ({ ...d, email: e.target.value }))} />
            </div>
            <p className="text-xs text-muted-foreground">Para transmitir à SEFAZ, o endereço precisa de CEP, logradouro, bairro, cidade e UF.</p>
            {ehDevolucao && (
              <InputPadrao
                rotulo={natureza === 'devolucao-venda' ? 'Chave da nota de venda devolvida (44 dígitos)' : 'Chave da nota do fornecedor (44 dígitos)'}
                name="chave-nota-referenciada"
                inputMode="numeric"
                maxLength={44}
                value={chaveReferenciada}
                onChange={(e) => setChaveReferenciada(e.target.value.replace(/\D/g, ''))}
              />
            )}
          </div>
        </CardPadrao>

        <CardPadrao titulo="3. Itens">
          <div className="space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-full max-w-md space-y-1.5">
                <label htmlFor="busca-produto-nota" className="text-sm font-medium">
                  Adicionar produto do cadastro
                </label>
                <input
                  id="busca-produto-nota"
                  name="busca-produto-nota"
                  type="search"
                  autoComplete="off"
                  placeholder="Nome ou código"
                  value={buscaProduto}
                  onChange={(e) => setBuscaProduto(e.target.value)}
                  className={classesCampo}
                />
              </div>
              <Button type="button" variant="outline" onClick={adicionarAvulso}>
                + Item avulso
              </Button>
            </div>
            {buscaProduto.trim().length >= 2 && (
              <ul className="max-w-2xl divide-y divide-border rounded-md border border-border text-sm">
                {produtosEncontrados.length === 0 && <li className="px-3 py-2 text-muted-foreground">Nenhum produto encontrado.</li>}
                {produtosEncontrados.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span>
                      {p.nomeVenda} <span className="text-muted-foreground">· cód. {p.sku} · NCM {p.ncm || '—'}</span>
                    </span>
                    <Button type="button" size="sm" variant="outline" aria-label={`Adicionar ${p.nomeVenda}`} onClick={() => adicionarProduto(p)}>
                      Adicionar
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[900px] text-sm">
                <caption className="sr-only">Itens da nota</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>#</Th>
                    <Th>Descrição</Th>
                    <Th>NCM</Th>
                    <Th>Un.</Th>
                    <Th>Quantidade</Th>
                    <Th>Valor unit. (R$)</Th>
                    <Th className="text-right">Total</Th>
                    <Th className="text-right">ICMS</Th>
                    <Th className="sr-only">Ação</Th>
                  </tr>
                </thead>
                <tbody>
                  {itens.length === 0 && (
                    <tr>
                      <td colSpan={9} className="px-4 py-6 text-center text-muted-foreground">
                        Nenhum item. Busque um produto acima ou clique em “+ Item avulso”.
                      </td>
                    </tr>
                  )}
                  {itens.map((i, n) => {
                    const calc = previa?.itens[n]
                    const p = `item-${n + 1}`
                    const ncmItem = i.ncm.replace(/\D/g, '')
                    const ncmRuim = tentou && (!/^\d{8}$/.test(ncmItem) || (ncms.length > 0 && !codigosNcm.has(ncmItem)))
                    return (
                      <tr key={i.chave} className="border-b border-border align-top last:border-0">
                        <td className="px-2 py-2">{n + 1}</td>
                        <td className="px-2 py-2">
                          <label htmlFor={`${p}-descricao`} className="sr-only">Descrição do item {n + 1}</label>
                          <input id={`${p}-descricao`} name={`${p}-descricao`} value={i.descricao} onChange={(e) => alterarItem(i.chave, { descricao: e.target.value })} className={cn(classesCampo, 'min-w-56')} />
                        </td>
                        <td className="px-2 py-2">
                          <label htmlFor={`${p}-ncm`} className="sr-only">NCM do item {n + 1}</label>
                          <select
                            id={`${p}-ncm`}
                            name={`${p}-ncm`}
                            aria-invalid={ncmRuim}
                            value={ncmItem}
                            onChange={(e) => alterarItem(i.chave, { ncm: e.target.value })}
                            className={cn(classesCampo, 'w-36', ncmRuim && 'border-destructive')}
                          >
                            <option value="">Escolha…</option>
                            {ncmItem && !codigosNcm.has(ncmItem) && <option value={ncmItem}>{formatarNcm(ncmItem)} (não cadastrado)</option>}
                            {ncms.map((n) => (
                              <option key={n.codigo} value={n.codigo}>
                                {formatarNcm(n.codigo)} — {n.descricao}
                              </option>
                            ))}
                          </select>
                          {calc?.cstIcms && <span className="block text-xs text-muted-foreground">ICMS CST {calc.cstIcms} · PIS/COFINS {calc.cstPisCofins}</span>}
                        </td>
                        <td className="px-2 py-2">
                          <label htmlFor={`${p}-unidade`} className="sr-only">Unidade do item {n + 1}</label>
                          <input id={`${p}-unidade`} name={`${p}-unidade`} value={i.unidade} onChange={(e) => alterarItem(i.chave, { unidade: e.target.value.toUpperCase() })} className={cn(classesCampo, 'w-16')} />
                        </td>
                        <td className="px-2 py-2">
                          <label htmlFor={`${p}-quantidade`} className="sr-only">Quantidade do item {n + 1}</label>
                          <input id={`${p}-quantidade`} name={`${p}-quantidade`} inputMode="decimal" value={i.quantidade} onChange={(e) => alterarItem(i.chave, { quantidade: e.target.value })} className={cn(classesCampo, 'w-24')} />
                        </td>
                        <td className="px-2 py-2">
                          <label htmlFor={`${p}-valor`} className="sr-only">Valor unitário do item {n + 1}</label>
                          <input id={`${p}-valor`} name={`${p}-valor`} inputMode="decimal" value={i.valorUnitario} onChange={(e) => alterarItem(i.chave, { valorUnitario: e.target.value })} className={cn(classesCampo, 'w-28')} />
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{calc ? formatarMoeda(calc.valorTotal) : '—'}</td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {calc ? formatarMoeda(calc.valorIcms) : '—'}
                          {calc && <span className="block text-xs text-muted-foreground">{calc.aliquotaIcms.toLocaleString('pt-BR')}%</span>}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <Button type="button" variant="ghost" size="sm" aria-label={`Remover item ${n + 1}`} onClick={() => setItens((l) => l.filter((x) => x.chave !== i.chave))}>
                            Remover
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </CardPadrao>

        <CardPadrao titulo="4. Totais e geração">
          <div className="space-y-4">
            <div className="grid max-w-2xl gap-3 sm:grid-cols-2">
              <InputPadrao rotulo="Frete (R$)" name="nota-frete" inputMode="decimal" mensagemDeErro={numeroIlegivel(frete) ? 'Use só números (ex.: 1.500,00).' : undefined} value={frete} onChange={(e) => setFrete(e.target.value)} />
            </div>
            <AreaTexto
              rotulo="Informações complementares"
              name="nota-informacoes-complementares"
              valor={info}
              aoMudar={setInfo}
              placeholder="Ex.: Devolução referente à NF 1234 do fornecedor"
            />
            {previa && (
              <dl className="grid gap-x-6 gap-y-1 rounded-md bg-muted/40 p-3 text-sm sm:grid-cols-5">
                <div>
                  <dt className="text-xs text-muted-foreground">Produtos</dt>
                  <dd className="tabular-nums">{formatarMoeda(previa.totais.valorProdutos)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">ICMS</dt>
                  <dd className="tabular-nums">{formatarMoeda(previa.totais.valorIcms)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">PIS</dt>
                  <dd className="tabular-nums">{formatarMoeda(previa.totais.valorPis)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">COFINS</dt>
                  <dd className="tabular-nums">{formatarMoeda(previa.totais.valorCofins)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Total da nota</dt>
                  <dd className="font-semibold tabular-nums">{formatarMoeda(previa.totais.valorNota)}</dd>
                </div>
              </dl>
            )}
            {tentou && erros.length > 0 && (
              <Aviso tipo="erro">
                <p>Corrija antes de gerar:</p>
                <ul className="list-disc pl-5">
                  {erros.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </Aviso>
            )}
            {erro && !(tentou && erros.length) && <Aviso tipo="erro">{erro}</Aviso>}
            <BotaoPrimario type="submit" disabled={salvando}>
              {salvando ? 'Gerando...' : 'Gerar nota fiscal'}
            </BotaoPrimario>
          </div>
        </CardPadrao>
      </form>

      <CardPadrao titulo="Notas manuais geradas">
        <ListaNotas
          notas={manuais}
          carregando={notas.carregando}
          vazio="Nenhuma nota manual gerada ainda."
          aoMudar={(m, ok) => {
            if (ok === false) {
              setErro(m)
              setMensagem('')
            } else {
              setErro('')
              setMensagem(m)
            }
            void notas.recarregar()
          }}
        />
      </CardPadrao>
    </div>
  )
}

export default function PaginaNotaManual() {
  return (
    <ProtegerRota chaveDaPagina="nota-manual">
      <ConteudoNotaManual />
    </ProtegerRota>
  )
}
