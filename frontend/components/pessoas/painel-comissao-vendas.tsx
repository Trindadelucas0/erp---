'use client'

/**
 * Pessoas › Salários › aba "Comissão de vendas" — regras de comissionamento dos vendedores.
 * Lista de regras (cada uma editada numa janela própria: nome, percentual ou faixas, produtos
 * com percentual próprio, vendedores), configurações gerais (ligar, quando a venda conta,
 * devoluções) com salvar próprio, e simulador. Só produtos marcados "Gera comissão" pagam.
 * O relatório Relatórios › Comissão calcula o valor de cada vendedor com esta regra.
 */
import { FormEvent, useEffect, useMemo, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { LinhaTabelaClicavel } from '@/components/compartilhado/linha-tabela-clicavel'
import { Modal } from '@/components/ui/modal'
import { cargosDaRegra, type RegraSalario } from '@/lib/rh/folha'
import { clienteHttp } from '@/services/api'
import {
  calcularComissaoVendedor,
  descreverRegra,
  percentualEspecial,
  validarConfigComissao,
  type ConfigComissaoVendas,
  type ProdutoComissaoEspecial,
  type RegraComissaoNomeada,
  type RegraComissaoVenda,
} from '@/lib/vendas/comissao'
import { Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CampoDecimal } from '@/components/ui/campo-decimal'
import { lerNumeroBr } from '@/lib/numero-brasileiro'

type Funcionario = { id: string; nome: string; cargo?: string; externo?: boolean; dataDesligamento?: string | null }
type Produto = { id: string; sku: string; nomeVenda: string; flagComissao?: boolean }

const numero = (v: string) => lerNumeroBr(v) ?? 0

function EditorRegra({ prefixo, regra, aoMudar }: { prefixo: string; regra: RegraComissaoVenda; aoMudar: (r: RegraComissaoVenda) => void }) {
  return (
    <div className="space-y-3">
      <fieldset className="flex flex-wrap gap-4">
        <legend className="mb-1 text-sm font-medium">Tipo de cálculo</legend>
        {(
          [
            ['percentual', 'Percentual fixo sobre as vendas'],
            ['faixas', 'Faixas progressivas (quanto mais vende, maior o percentual)'],
          ] as const
        ).map(([valor, rotulo]) => (
          <div key={valor} className="flex items-center gap-2">
            <input
              id={`${prefixo}-tipo-${valor}`}
              name={`${prefixo}-tipo`}
              type="radio"
              className="size-4"
              checked={regra.tipo === valor}
              onChange={() => aoMudar({ ...regra, tipo: valor, faixas: valor === 'faixas' && !regra.faixas.length ? [{ ate: 50000, percentual: 1 }, { ate: null, percentual: 2 }] : regra.faixas })}
            />
            <label htmlFor={`${prefixo}-tipo-${valor}`} className="text-sm">
              {rotulo}
            </label>
          </div>
        ))}
      </fieldset>
      {regra.tipo === 'percentual' ? (
        <div className="max-w-xs space-y-1">
          <label htmlFor={`${prefixo}-percentual`} className="text-sm font-medium">
            Percentual de comissão (%)
          </label>
          <CampoDecimal id={`${prefixo}-percentual`} name={`${prefixo}-percentual`} className={classesCampo} valor={regra.percentual} aoMudar={(v) => aoMudar({ ...regra, percentual: v ?? 0 })} />
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Cada parte do valor vendido paga o percentual da sua faixa. A última faixa vale para tudo o que passar do limite anterior.</p>
          {regra.faixas.map((f, i) => {
            const ultima = i === regra.faixas.length - 1
            return (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <label htmlFor={`${prefixo}-faixa-${i}-ate`} className="text-xs font-medium">
                    {ultima ? 'Acima do limite anterior' : `Faixa ${i + 1}: vendas até (R$)`}
                  </label>
                  {ultima ? (
                    <input id={`${prefixo}-faixa-${i}-ate`} name={`${prefixo}-faixa-${i}-ate`} className={classesCampo} disabled value="sem limite" readOnly />
                  ) : (
                    <CampoDecimal
                      id={`${prefixo}-faixa-${i}-ate`}
                      name={`${prefixo}-faixa-${i}-ate`}
                      className={classesCampo}
                      valor={f.ate}
                      aoMudar={(v) => aoMudar({ ...regra, faixas: regra.faixas.map((x, j) => (j === i ? { ...x, ate: v } : x)) })}
                    />
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor={`${prefixo}-faixa-${i}-percentual`} className="text-xs font-medium">
                    Percentual (%)
                  </label>
                  <CampoDecimal
                    id={`${prefixo}-faixa-${i}-percentual`}
                    name={`${prefixo}-faixa-${i}-percentual`}
                    className={classesCampo}
                    valor={f.percentual}
                    aoMudar={(v) => aoMudar({ ...regra, faixas: regra.faixas.map((x, j) => (j === i ? { ...x, percentual: v ?? 0 } : x)) })}
                  />
                </div>
                {regra.faixas.length > 1 && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    name={`${prefixo}-remover-faixa-${i}`}
                    onClick={() => {
                      const faixas = regra.faixas.filter((_, j) => j !== i)
                      faixas[faixas.length - 1] = { ...faixas[faixas.length - 1], ate: null }
                      aoMudar({ ...regra, faixas })
                    }}
                  >
                    Remover faixa
                  </Button>
                )}
              </div>
            )
          })}
          <Button
            type="button"
            variant="outline"
            size="sm"
            name={`${prefixo}-adicionar-faixa`}
            onClick={() => {
              const faixas = [...regra.faixas]
              const anterior = faixas.length > 1 ? Number(faixas[faixas.length - 2].ate ?? 0) : 0
              faixas.splice(faixas.length - 1, 0, { ate: anterior + 50000, percentual: faixas[faixas.length - 1]?.percentual ?? 1 })
              aoMudar({ ...regra, faixas })
            }}
          >
            + Adicionar faixa
          </Button>
        </div>
      )}
      <p className="text-xs text-muted-foreground">Resumo: {descreverRegra(regra)}</p>
    </div>
  )
}

/** Escolha de vendedores da regra: todos ou alguns. */
function EscolhaVendedores({ prefixo, regra, vendedores, aoMudar }: { prefixo: string; regra: RegraComissaoNomeada; vendedores: Funcionario[]; aoMudar: (ids: string[]) => void }) {
  const todos = !regra.vendedorIds.length
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Vendedores</legend>
      <div className="flex flex-wrap gap-4">
        <div className="flex items-center gap-2">
          <input id={`${prefixo}-vendedores-todos`} name={`${prefixo}-vendedores-modo`} type="radio" className="size-4" checked={todos} onChange={() => aoMudar([])} />
          <label htmlFor={`${prefixo}-vendedores-todos`} className="text-sm">Todos os vendedores</label>
        </div>
        <div className="flex items-center gap-2">
          <input
            id={`${prefixo}-vendedores-alguns`}
            name={`${prefixo}-vendedores-modo`}
            type="radio"
            className="size-4"
            checked={!todos}
            onChange={() => !regra.vendedorIds.length && vendedores[0] && aoMudar([vendedores[0].id])}
          />
          <label htmlFor={`${prefixo}-vendedores-alguns`} className="text-sm">Só alguns vendedores</label>
        </div>
      </div>
      {!todos && (
        <div className="flex flex-wrap gap-2">
          {vendedores.map((v) => {
            const marcado = regra.vendedorIds.includes(v.id)
            return (
              <label key={v.id} htmlFor={`${prefixo}-vendedor-${v.id}`} className={cn('flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm', marcado ? 'border-primary bg-primary/5' : 'border-border')}>
                <input
                  id={`${prefixo}-vendedor-${v.id}`}
                  name={`${prefixo}-vendedores`}
                  value={v.id}
                  type="checkbox"
                  className="size-4"
                  checked={marcado}
                  onChange={() => aoMudar(marcado ? regra.vendedorIds.filter((x) => x !== v.id) : [...regra.vendedorIds, v.id])}
                />
                {v.nome}
                {v.cargo ? <span className="text-xs text-muted-foreground">({v.cargo})</span> : null}
              </label>
            )
          })}
        </div>
      )}
    </fieldset>
  )
}

/**
 * Produtos com comissão diferente da regra (maior ou menor). O resto dos produtos segue o
 * percentual/faixas da regra.
 */
function ProdutosEspeciais({
  prefixo,
  regra,
  produtos,
  aoMudar,
}: {
  prefixo: string
  regra: RegraComissaoNomeada
  produtos: Produto[]
  aoMudar: (lista: ProdutoComissaoEspecial[]) => void
}) {
  const [busca, setBusca] = useState('')
  const termo = busca.trim().toLowerCase()
  const escolhidos = new Set(regra.produtosEspeciais.map((p) => p.produtoId))
  const encontrados = termo ? produtos.filter((p) => !escolhidos.has(p.id) && `${p.sku} ${p.nomeVenda}`.toLowerCase().includes(termo)).slice(0, 8) : []
  const padrao = regra.tipo === 'percentual' ? regra.percentual : 0
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Produtos com comissão diferente (opcional)</legend>
      <p className="text-xs text-muted-foreground">
        Todos os produtos seguem o percentual da regra. Aqui você escolhe alguns para pagar um percentual próprio, maior ou menor.
      </p>
      {regra.produtosEspeciais.length > 0 && (
        <ul className="max-w-2xl divide-y divide-border rounded-md border border-border" aria-label="Produtos com comissão diferente">
          {regra.produtosEspeciais.map((esp, i) => {
            const p = produtos.find((x) => x.id === esp.produtoId)
            const idCampo = `${prefixo}-especial-${esp.produtoId}`
            return (
              <li key={esp.produtoId} className="grid grid-cols-[1fr_8rem_auto] items-center gap-2 px-3 py-2 text-sm">
                <label htmlFor={idCampo}>
                  {p ? `${p.sku} – ${p.nomeVenda}` : 'Produto removido do cadastro'}
                  {p && !p.flagComissao && <span className="block text-xs text-destructive">Sem “Gera comissão” no cadastro: não paga comissão.</span>}
                </label>
                <div className="flex items-center gap-1">
                  <CampoDecimal
                    id={idCampo}
                    name={idCampo}
                    aria-label={`Comissão (%) de ${p?.nomeVenda ?? 'produto'}`}
                    className={cn(classesCampo, 'text-right')}
                    valor={esp.percentual}
                    aoMudar={(v) => aoMudar(regra.produtosEspeciais.map((x, j) => (j === i ? { ...x, percentual: v ?? 0 } : x)))}
                  />
                  <span className="text-muted-foreground">%</span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground hover:text-destructive"
                  name={`${prefixo}-remover-especial-${esp.produtoId}`}
                  aria-label={`Tirar ${p?.nomeVenda ?? 'produto'} da lista (volta para o % da regra)`}
                  title="Tirar da lista (volta para o % da regra)"
                  onClick={() => aoMudar(regra.produtosEspeciais.filter((x) => x.produtoId !== esp.produtoId))}
                >
                  <Trash2 className="size-4" aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="max-w-md space-y-1">
        <label htmlFor={`${prefixo}-busca-produto`} className="text-sm">
          Adicionar produto com comissão diferente (código ou nome)
        </label>
        <input id={`${prefixo}-busca-produto`} name={`${prefixo}-busca-produto`} className={classesCampo} value={busca} placeholder="Ex.: furadeira" onChange={(e) => setBusca(e.target.value)} />
      </div>
      {encontrados.length > 0 && (
        <ul className="max-w-md divide-y divide-border rounded-md border border-border">
          {encontrados.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                name={`${prefixo}-adicionar-produto-${p.id}`}
                className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted"
                onClick={() => {
                  aoMudar([...regra.produtosEspeciais, { produtoId: p.id, percentual: padrao }])
                  setBusca('')
                }}
              >
                <span>
                  {p.sku} – {p.nomeVenda}
                </span>
                {!p.flagComissao && <span className="text-xs text-destructive">sem “Gera comissão”</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {termo && !encontrados.length && <p className="text-xs text-muted-foreground">Nenhum produto encontrado.</p>}
    </fieldset>
  )
}

const DESCRICAO_PAINEL = 'Como a comissão dos vendedores é calculada. O valor de cada um sai em Relatórios › Comissão e no contracheque.'

/** Com `embutido`, o painel aparece dentro de outra caixa (aba de Pessoas › Salários), sem cartão próprio. */
function Moldura({ embutido, children }: { embutido?: boolean; children: ReactNode }) {
  if (!embutido) return <CardPadrao titulo="Comissão de vendas" descricao={DESCRICAO_PAINEL}>{children}</CardPadrao>
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{DESCRICAO_PAINEL}</p>
      {children}
    </div>
  )
}

type CargoResumo = { id: string; nome: string }

const novaRegra = (): RegraComissaoNomeada => ({
  id: `regra-${Date.now()}`,
  nome: '',
  vendedorIds: [],
  produtosEspeciais: [],
  tipo: 'percentual',
  percentual: 0,
  faixas: [],
  momento: 'pago',
  observacoes: '',
})

const TEXTO_MOMENTO = { pago: 'Quando o cliente paga', fechado: 'Quando o pedido é fechado' } as const

export function PainelComissaoVendas({ aoSalvar, embutido }: { aoSalvar?: () => void; embutido?: boolean } = {}) {
  /** Configuração como está salva no servidor. */
  const [config, setConfig] = useState<ConfigComissaoVendas | null>(null)
  const [vendedores, setVendedores] = useState<Funcionario[]>([])
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [regrasSalario, setRegrasSalario] = useState<RegraSalario[]>([])
  const [cargos, setCargos] = useState<CargoResumo[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  // Janela de uma regra: rascunho em edição (null = fechada) e se é nova.
  const [rascunho, setRascunho] = useState<RegraComissaoNomeada | null>(null)
  const [ehNova, setEhNova] = useState(false)
  const [erroRegra, setErroRegra] = useState('')
  const [salvandoRegra, setSalvandoRegra] = useState(false)
  const [simVendedor, setSimVendedor] = useState('')
  const [simProduto, setSimProduto] = useState('')
  const [simValor, setSimValor] = useState('80000')

  useEffect(() => {
    Promise.all([
      clienteHttp.get<{ config: ConfigComissaoVendas }>('/comissao-vendas'),
      clienteHttp.get<{ funcionarios: Funcionario[] }>('/funcionarios'),
      clienteHttp.get<{ produtos: Produto[] }>('/produtos'),
    ])
      .then(([c, f, p]) => {
        setConfig(c.data.config)
        setVendedores(f.data.funcionarios.filter((x) => !x.externo && !x.dataDesligamento).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')))
        setProdutos((p.data.produtos ?? []).sort((a, b) => String(a.nomeVenda).localeCompare(String(b.nomeVenda), 'pt-BR')))
      })
      .catch((e) => setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar as regras de comissão.') }))
    // Só para mostrar em quais cargos cada regra é usada (não impede a tela de abrir).
    Promise.all([clienteHttp.get<{ regras: RegraSalario[] }>('/regras-salario'), clienteHttp.get<{ cargos: CargoResumo[] }>('/cargos')])
      .then(([r, c]) => {
        setRegrasSalario(r.data.regras ?? [])
        setCargos(c.data.cargos ?? [])
      })
      .catch(() => undefined)
  }, [])

  /** Nomes dos cargos cuja regra de salário usa esta regra de comissão. */
  const cargosQueUsam = (regraId: string) =>
    regrasSalario
      .filter((r) => r.regraComissaoId === regraId)
      .flatMap((r) => cargosDaRegra(r).map((id) => cargos.find((c) => c.id === id)?.nome ?? r.nome))

  // Configuração com o rascunho aplicado (para validar e salvar a regra aberta).
  const configComRascunho = useMemo(() => {
    if (!config || !rascunho) return null
    const regras = ehNova ? [...config.regras, rascunho] : config.regras.map((r) => (r.id === rascunho.id ? rascunho : r))
    return { ...config, regras }
  }, [config, rascunho, ehNova])
  const [tentouRegra, setTentouRegra] = useState(false)
  const erroValidacaoRegra = useMemo(() => {
    if (!configComRascunho || !rascunho) return ''
    if (!rascunho.nome.trim()) return 'Dê um nome à regra.'
    return validarConfigComissao(configComRascunho)
  }, [configComRascunho, rascunho])

  const simulacao = useMemo(() => {
    if (!config) return null
    const valor = numero(simValor)
    const produto = produtos.find((p) => p.id === simProduto)
    const r = calcularComissaoVendedor(config, simVendedor, [{ valor, geraComissao: produto ? !!produto.flagComissao : true, produtoId: simProduto || null }], [])
    const proprio = r.regra ? percentualEspecial(r.regra, simProduto || null) : null
    return { ...r, proprio, semFlag: !!produto && !produto.flagComissao }
  }, [config, simValor, simVendedor, simProduto, produtos])

  if (!config) {
    return <Moldura embutido={embutido}>{mensagem ? <Aviso tipo="erro">{mensagem.texto}</Aviso> : <p className="text-sm text-muted-foreground">Carregando...</p>}</Moldura>
  }

  async function gravar(nova: ConfigComissaoVendas, textoSucesso: string) {
    const { data } = await clienteHttp.put<{ config: ConfigComissaoVendas }>('/comissao-vendas', nova)
    setConfig(data.config)
    setMensagem({ tipo: 'sucesso', texto: textoSucesso })
    aoSalvar?.()
  }

  function abrirRegra(r?: RegraComissaoNomeada) {
    setRascunho(r ? { ...r, vendedorIds: [...r.vendedorIds], produtosEspeciais: r.produtosEspeciais.map((p) => ({ ...p })), faixas: r.faixas.map((f) => ({ ...f })) } : novaRegra())
    setEhNova(!r)
    setTentouRegra(false)
    setErroRegra('')
    setMensagem(null)
  }

  function fecharRegra() {
    if (salvandoRegra) return
    setRascunho(null)
  }

  async function salvarRegra(e: FormEvent) {
    e.preventDefault()
    if (!configComRascunho || !rascunho) return
    setTentouRegra(true)
    if (erroValidacaoRegra) return setErroRegra(erroValidacaoRegra)
    setSalvandoRegra(true)
    setErroRegra('')
    try {
      await gravar(configComRascunho, `Regra “${rascunho.nome.trim()}” salva. O relatório de comissão e os contracheques já usam a regra nova.`)
      setRascunho(null)
    } catch (err) {
      setErroRegra(mensagemDeErroApi(err, 'Não foi possível salvar a regra.'))
    } finally {
      setSalvandoRegra(false)
    }
  }

  async function excluirRegra() {
    if (!config || !rascunho || ehNova) return
    const usados = cargosQueUsam(rascunho.id)
    if (usados.length) return setErroRegra(`Esta regra é usada nos cargos: ${usados.join(', ')}. Troque a comissão desses cargos na aba “Regras de salário” antes de excluir.`)
    if (config.regras.length === 1) return setErroRegra('É preciso ter pelo menos uma regra de comissão.')
    setSalvandoRegra(true)
    try {
      await gravar({ ...config, regras: config.regras.filter((r) => r.id !== rascunho.id) }, `Regra “${rascunho.nome}” excluída.`)
      setRascunho(null)
    } catch (err) {
      setErroRegra(mensagemDeErroApi(err, 'Não foi possível excluir a regra.'))
    } finally {
      setSalvandoRegra(false)
    }
  }

  const nomeVendedores = (r: RegraComissaoNomeada) =>
    r.vendedorIds.length ? r.vendedorIds.map((id) => vendedores.find((v) => v.id === id)?.nome ?? 'Vendedor desligado').join(', ') : 'Todos os vendedores'

  return (
    <Moldura embutido={embutido}>
      <div className="space-y-6">
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}

        <section aria-labelledby="titulo-regras" className="space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="max-w-3xl space-y-1">
              <h3 id="titulo-regras" className="text-sm font-semibold">
                Regras de comissão ({config.regras.length})
              </h3>
              <p className="text-xs text-muted-foreground">
                Cadastre quantas regras precisar (ex.: “Balcão 2%”, “Externos 3%”, “Ferramentas”). Cada cargo escolhe a sua na aba “Regras de salário”, campo
                “Comissão de vendas”. Se o cargo não tiver regra de salário, vale a escolha de vendedores da regra. Clique numa regra para editar.
              </p>
            </div>
            <BotaoPrimario type="button" name="nova-regra-comissao" onClick={() => abrirRegra()}>
              + Nova regra de comissão
            </BotaoPrimario>
          </div>
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[760px] text-sm">
              <caption className="sr-only">Regras de comissão de vendas</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Regra</Th>
                  <Th>Cálculo</Th>
                  <Th>A venda conta</Th>
                  <Th>Produtos com % próprio</Th>
                  <Th>Usada nos cargos</Th>
                  <Th>Vendedores (sem regra de salário)</Th>
                </tr>
              </thead>
              <tbody>
                {!config.regras.length && <LinhaVazia colunas={6}>Nenhuma regra. Clique em “+ Nova regra de comissão”.</LinhaVazia>}
                {config.regras.map((r) => {
                  const usados = cargosQueUsam(r.id)
                  return (
                    <LinhaTabelaClicavel key={r.id} aoClicar={() => abrirRegra(r)} ariaLabel={`Editar regra de comissão ${r.nome}`}>
                      <td className="px-2 py-2 font-medium">{r.nome}</td>
                      <td className="px-2 py-2 text-muted-foreground">{descreverRegra({ ...r, produtosEspeciais: [] })}</td>
                      <td className="px-2 py-2 text-muted-foreground">{TEXTO_MOMENTO[r.momento]}</td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {r.produtosEspeciais.length
                          ? r.produtosEspeciais
                              .map((esp) => `${produtos.find((p) => p.id === esp.produtoId)?.nomeVenda ?? 'Produto removido'} ${esp.percentual}%`)
                              .join(' · ')
                          : '—'}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">{usados.length ? usados.join(', ') : 'Nenhum cargo'}</td>
                      <td className="px-2 py-2 text-muted-foreground">{nomeVendedores(r)}</td>
                    </LinhaTabelaClicavel>
                  )
                })}
              </tbody>
            </table>
          </div>
        </section>

        <section aria-labelledby="titulo-sempre" className="space-y-1 rounded-md border border-border bg-muted/30 p-4 text-xs text-muted-foreground">
          <h3 id="titulo-sempre" className="text-sm font-semibold text-foreground">
            Vale para todas as regras
          </h3>
          <p>
            As devoluções do período são sempre descontadas da base; se passarem das vendas do mês, o desconto que sobra vai para o mês seguinte. Só entram os produtos marcados “Gera comissão” no cadastro de produtos. Vendas para
            cliente marcado “Calcula comissão sobre este cliente?: não” ficam de fora, com as devoluções dele. O frete não entra: só o valor dos produtos, já
            com desconto.
          </p>
          {config.atualizadoEm && (
            <p>
              Última alteração: {new Date(config.atualizadoEm).toLocaleString('pt-BR')} por {config.atualizadoPor}
            </p>
          )}
        </section>

        <section aria-labelledby="titulo-simulador" className="space-y-3 rounded-md border border-dashed border-border p-4">
          <h3 id="titulo-simulador" className="text-sm font-semibold">
            Simular (com as regras salvas)
          </h3>
          <div className="flex flex-wrap gap-3">
            <div className="space-y-1">
              <label htmlFor="simular-vendedor" className="text-sm font-medium">
                Vendedor
              </label>
              <select id="simular-vendedor" name="simular-vendedor" className={classesCampo} value={simVendedor} onChange={(e) => setSimVendedor(e.target.value)}>
                <option value="">Qualquer vendedor</option>
                {vendedores.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.nome}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="simular-produto" className="text-sm font-medium">
                Produto
              </label>
              <select id="simular-produto" name="simular-produto" className={classesCampo} value={simProduto} onChange={(e) => setSimProduto(e.target.value)}>
                <option value="">Qualquer produto</option>
                {produtos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} – {p.nomeVenda}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label htmlFor="simular-valor" className="text-sm font-medium">
                Vendas no mês (R$)
              </label>
              <input id="simular-valor" name="simular-valor" inputMode="decimal" className={classesCampo} value={simValor} onChange={(e) => setSimValor(e.target.value)} />
            </div>
          </div>
          <p className="text-sm" role="status">
            {simulacao?.semFlag
              ? 'Comissão: R$ 0,00 — este produto não está marcado “Gera comissão” no cadastro.'
              : `Comissão: R$ ${(simulacao?.comissao ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}${
                  simulacao?.regra
                    ? ` (regra “${simulacao.regra.nome}”${simulacao.proprio != null ? `, produto com ${simulacao.proprio}% próprio` : ''})`
                    : ' (nenhuma regra para este vendedor)'
                }`}
          </p>
          <p className="text-xs text-muted-foreground">O simulador usa a escolha de vendedores da regra. Para o vendedor de um cargo com regra de salário, vale a regra escolhida no cargo.</p>
        </section>
      </div>

      <Modal
        aberto={!!rascunho}
        aoFechar={fecharRegra}
        titulo={ehNova ? 'Nova regra de comissão' : `Editar regra — ${rascunho?.nome ?? ''}`}
        largura="2xl"
        rodape={
          <>
            {!ehNova && (
              <Button type="button" variant="outline" name="excluir-regra-comissao" className="mr-auto text-destructive" onClick={() => void excluirRegra()} disabled={salvandoRegra}>
                Excluir regra
              </Button>
            )}
            <Button type="button" variant="outline" name="cancelar-regra-comissao" onClick={fecharRegra} disabled={salvandoRegra}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-regra-comissao" name="salvar-regra-comissao" disabled={salvandoRegra}>
              {salvandoRegra ? 'Salvando...' : 'Salvar regra'}
            </BotaoPrimario>
          </>
        }
      >
        {rascunho && (
          <form id="form-regra-comissao" onSubmit={(e) => void salvarRegra(e)} noValidate className="space-y-5">
            {erroRegra && <Aviso tipo="erro">{erroRegra}</Aviso>}
            <div className="space-y-1">
              <label htmlFor="regra-edicao-nome" className="text-sm font-medium">
                Nome da regra<span className="ml-0.5 text-destructive">*</span>
              </label>
              <input
                id="regra-edicao-nome"
                name="regra-edicao-nome"
                className={classesCampo}
                value={rascunho.nome}
                placeholder="Ex.: Balcão 2%, Vendedores externos, Ferramentas"
                onChange={(e) => setRascunho({ ...rascunho, nome: e.target.value })}
              />
            </div>
            <EditorRegra prefixo="regra-edicao" regra={rascunho} aoMudar={(nova) => setRascunho({ ...rascunho, ...nova })} />
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">A venda conta para a comissão quando</legend>
              {(
                [
                  ['pago', 'O cliente paga o pedido (recomendado: não paga comissão de venda não recebida)'],
                  ['fechado', 'O pedido é fechado (conta na data do fechamento, depois que o cliente paga)'],
                ] as const
              ).map(([valor, rotulo]) => (
                <div key={valor} className="flex items-center gap-2">
                  <input
                    id={`regra-edicao-momento-${valor}`}
                    name="regra-edicao-momento"
                    type="radio"
                    className="size-4"
                    checked={rascunho.momento === valor}
                    onChange={() => setRascunho({ ...rascunho, momento: valor })}
                  />
                  <label htmlFor={`regra-edicao-momento-${valor}`} className="text-sm">
                    {rotulo}
                  </label>
                </div>
              ))}
            </fieldset>
            <ProdutosEspeciais prefixo="regra-edicao" regra={rascunho} produtos={produtos} aoMudar={(lista) => setRascunho({ ...rascunho, produtosEspeciais: lista })} />
            <div className="space-y-1 rounded-md border border-border p-3">
              <EscolhaVendedores prefixo="regra-edicao" regra={rascunho} vendedores={vendedores} aoMudar={(ids) => setRascunho({ ...rascunho, vendedorIds: ids })} />
              <p className="text-xs text-muted-foreground">
                Só vale para vendedores cujo cargo não tem regra de salário. Quem tem regra de salário usa a comissão escolhida no cargo. Se mais de uma regra
                servir para o mesmo vendedor, vale a primeira da lista.
              </p>
            </div>
            <div className="space-y-1">
              <label htmlFor="regra-edicao-observacoes" className="text-sm font-medium">
                Observações (aparece para quem confere a comissão)
              </label>
              <textarea
                id="regra-edicao-observacoes"
                name="regra-edicao-observacoes"
                rows={2}
                maxLength={500}
                className={classesCampo + ' h-auto'}
                value={rascunho.observacoes}
                onChange={(e) => setRascunho({ ...rascunho, observacoes: e.target.value })}
              />
            </div>
            {!ehNova && cargosQueUsam(rascunho.id).length > 0 && (
              <p className="text-xs text-muted-foreground">Usada nos cargos: {cargosQueUsam(rascunho.id).join(', ')}.</p>
            )}
            {tentouRegra && erroRegra !== erroValidacaoRegra && erroValidacaoRegra && <Aviso tipo="alerta">{erroValidacaoRegra}</Aviso>}
          </form>
        )}
      </Modal>
    </Moldura>
  )
}
