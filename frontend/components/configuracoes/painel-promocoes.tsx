'use client'

/**
 * Configurações › Vendas › Promoções — preço especial de produtos por período.
 * No orçamento, o produto em promoção vigente já entra com o preço promocional.
 * O preço promocional nunca fica abaixo do custo do produto.
 */
import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { BadgeStatus } from '@/components/ui/badge-status'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, dataBr, hojeIsoLocal, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { PROMOCAO_VAZIA, precoNaPromocao, validarPromocao, type Promocao, type ProdutoPreco, type SituacaoPromocao } from '@/lib/vendas/promocoes'
import { CampoDecimal } from '@/components/ui/campo-decimal'

type PromocaoLista = Promocao & { situacao: SituacaoPromocao }
type Produto = { id: string; sku?: string; nomeVenda?: string; precoVenda?: number; precoCusto?: number; ativo?: boolean }

const ROTULO_SITUACAO: Record<SituacaoPromocao, string> = { vigente: 'Vigente', agendada: 'Agendada', encerrada: 'Encerrada', desativada: 'Desativada' }
const VARIANTE: Record<SituacaoPromocao, 'sucesso' | 'info' | 'inativo' | 'pendente'> = { vigente: 'sucesso', agendada: 'info', encerrada: 'inativo', desativada: 'inativo' }
const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

export function PainelPromocoes() {
  const [promocoes, setPromocoes] = useState<PromocaoLista[] | null>(null)
  const [produtos, setProdutos] = useState<Produto[]>([])
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [edicao, setEdicao] = useState<(Omit<Promocao, 'id'> & { id?: string }) | null>(null)
  const [erroForm, setErroForm] = useState('')
  const [buscaProduto, setBuscaProduto] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const [p, pr] = await Promise.all([
        clienteHttp.get<{ promocoes: PromocaoLista[] }>('/promocoes'),
        clienteHttp.get<{ produtos: Produto[] }>('/produtos'),
      ])
      setPromocoes(p.data.promocoes.sort((a, b) => b.inicio.localeCompare(a.inicio)))
      setProdutos(pr.data.produtos.filter((x) => x.ativo !== false))
    } catch (e) {
      setPromocoes([])
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(e, 'Não foi possível carregar as promoções.') })
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const precos: ProdutoPreco[] = useMemo(
    () => produtos.map((p) => ({ id: p.id, nome: String(p.nomeVenda ?? p.sku ?? p.id), precoVenda: Number(p.precoVenda) || 0, precoCusto: Number(p.precoCusto) || 0 })),
    [produtos]
  )

  function abrir(p?: PromocaoLista) {
    const hoje = hojeIsoLocal()
    setEdicao(p ? { ...p } : { ...PROMOCAO_VAZIA, inicio: hoje, fim: hoje })
    setErroForm('')
    setBuscaProduto('')
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!edicao) return
    const { id, ...dados } = edicao
    const erro = validarPromocao(dados, precos)
    if (erro) return setErroForm(erro)
    setSalvando(true)
    try {
      if (id) await clienteHttp.put(`/promocoes/${id}`, dados)
      else await clienteHttp.post('/promocoes', dados)
      setMensagem({ tipo: 'sucesso', texto: `Promoção “${dados.nome}” salva.` })
      setEdicao(null)
      await carregar()
    } catch (err) {
      setErroForm(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  async function excluir(p: PromocaoLista) {
    if (!window.confirm(`Excluir a promoção “${p.nome}”? Orçamentos já feitos não mudam.`)) return
    try {
      await clienteHttp.delete(`/promocoes/${p.id}`)
      setMensagem({ tipo: 'sucesso', texto: `Promoção “${p.nome}” excluída.` })
      await carregar()
    } catch (err) {
      setMensagem({ tipo: 'erro', texto: mensagemDeErroApi(err, 'Não foi possível excluir.') })
    }
  }

  const filtrados = precos.filter((p) => !buscaProduto.trim() || p.nome.toLowerCase().includes(buscaProduto.trim().toLowerCase()))

  return (
    <CardPadrao
      titulo="Promoções"
      descricao="Preço especial de produtos por período. No orçamento, o produto em promoção já entra com o preço promocional."
      acoes={
        <BotaoPrimario type="button" name="nova-promocao" onClick={() => abrir()}>
          + Nova promoção
        </BotaoPrimario>
      }
    >
      <div className="space-y-3">
        {mensagem && <Aviso tipo={mensagem.tipo}>{mensagem.texto}</Aviso>}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <caption className="sr-only">Promoções cadastradas</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-2 font-medium">Promoção</th>
                <th className="px-2 py-2 font-medium">Período</th>
                <th className="px-2 py-2 font-medium">Desconto</th>
                <th className="px-2 py-2 font-medium">Produtos</th>
                <th className="px-2 py-2 font-medium">Situação</th>
                <th className="px-2 py-2 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {promocoes === null && (
                <tr>
                  <td colSpan={6} className="px-2 py-4 text-muted-foreground">
                    Carregando...
                  </td>
                </tr>
              )}
              {promocoes?.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-2 py-4 text-muted-foreground">
                    Nenhuma promoção. Clique em “+ Nova promoção”.
                  </td>
                </tr>
              )}
              {promocoes?.map((p) => (
                <tr key={p.id} className="border-b border-border/70">
                  <td className="px-2 py-2 font-medium">{p.nome}</td>
                  <td className="px-2 py-2">
                    {dataBr(p.inicio)} a {dataBr(p.fim)}
                  </td>
                  <td className="px-2 py-2">{p.tipo === 'percentual' ? `${p.valor}% off` : `Preço fixo ${moeda(p.valor)}`}</td>
                  <td className="px-2 py-2">{p.produtoIds.length}</td>
                  <td className="px-2 py-2">
                    <BadgeStatus variante={VARIANTE[p.situacao]}>{ROTULO_SITUACAO[p.situacao]}</BadgeStatus>
                  </td>
                  <td className="px-2 py-2">
                    <div className="flex gap-2">
                      <Button type="button" variant="outline" size="sm" name={`editar-promocao-${p.id}`} onClick={() => abrir(p)}>
                        Editar
                      </Button>
                      <Button type="button" variant="outline" size="sm" className="text-destructive" name={`excluir-promocao-${p.id}`} onClick={() => void excluir(p)}>
                        Excluir
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        aberto={!!edicao}
        aoFechar={() => !salvando && setEdicao(null)}
        titulo={edicao?.id ? `Promoção — ${edicao.nome}` : 'Nova promoção'}
        largura="3xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setEdicao(null)} disabled={salvando}>
              Cancelar
            </Button>
            <BotaoPrimario type="submit" form="form-promocao" name="salvar-promocao" disabled={salvando}>
              {salvando ? 'Salvando...' : 'Salvar promoção'}
            </BotaoPrimario>
          </>
        }
      >
        {edicao && (
          <form id="form-promocao" className="space-y-4" onSubmit={(e) => void salvar(e)} noValidate>
            {erroForm && <Aviso tipo="erro">{erroForm}</Aviso>}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1 sm:col-span-2">
                <label htmlFor="promo-nome" className="text-sm font-medium">
                  Nome da promoção
                </label>
                <input id="promo-nome" name="promo-nome" className={classesCampo} value={edicao.nome} onChange={(e) => setEdicao({ ...edicao, nome: e.target.value })} placeholder="Ex.: Semana do cimento" />
              </div>
              <div className="space-y-1">
                <label htmlFor="promo-inicio" className="text-sm font-medium">
                  Início
                </label>
                <input id="promo-inicio" name="promo-inicio" type="date" className={classesCampo} value={edicao.inicio} onChange={(e) => setEdicao({ ...edicao, inicio: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label htmlFor="promo-fim" className="text-sm font-medium">
                  Fim (inclusive)
                </label>
                <input id="promo-fim" name="promo-fim" type="date" className={classesCampo} value={edicao.fim} onChange={(e) => setEdicao({ ...edicao, fim: e.target.value })} />
              </div>
              <div className="space-y-1">
                <label htmlFor="promo-tipo" className="text-sm font-medium">
                  Tipo
                </label>
                <select id="promo-tipo" name="promo-tipo" className={classesCampo} value={edicao.tipo} onChange={(e) => setEdicao({ ...edicao, tipo: e.target.value as Promocao['tipo'] })}>
                  <option value="percentual">Desconto em % sobre o preço de venda</option>
                  <option value="preco_fixo">Preço fixo promocional (um só produto ou mesmo preço)</option>
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor="promo-valor" className="text-sm font-medium">
                  {edicao.tipo === 'percentual' ? 'Desconto (%)' : 'Preço promocional (R$)'}
                </label>
                <CampoDecimal id="promo-valor" name="promo-valor" className={classesCampo} valor={edicao.valor} aoMudar={(valor) => setEdicao({ ...edicao, valor: valor ?? 0 })} />
              </div>
            </div>
            <div className="flex items-start gap-2">
              <input id="promo-ativa" name="promo-ativa" type="checkbox" className="mt-1 size-4" checked={edicao.ativo} onChange={(e) => setEdicao({ ...edicao, ativo: e.target.checked })} />
              <label htmlFor="promo-ativa" className="text-sm">
                Promoção ativa
              </label>
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Produtos da promoção ({edicao.produtoIds.length} escolhido(s))</legend>
              <label htmlFor="promo-busca-produto" className="sr-only">
                Buscar produto
              </label>
              <input id="promo-busca-produto" name="promo-busca-produto" className={classesCampo} placeholder="Buscar produto pelo nome" value={buscaProduto} onChange={(e) => setBuscaProduto(e.target.value)} />
              <div className="max-h-64 overflow-y-auto rounded-md border border-border">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-muted-foreground">
                      <th className="px-2 py-1 font-medium">Incluir</th>
                      <th className="px-2 py-1 font-medium">Produto</th>
                      <th className="px-2 py-1 text-right font-medium">Preço</th>
                      <th className="px-2 py-1 text-right font-medium">Na promoção</th>
                      <th className="px-2 py-1 text-right font-medium">Custo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtrados.map((p) => {
                      const marcado = edicao.produtoIds.includes(p.id)
                      const promo = precoNaPromocao(edicao, p.precoVenda)
                      const abaixo = p.precoCusto > 0 && promo < p.precoCusto
                      return (
                        <tr key={p.id} className="border-b border-border/60">
                          <td className="px-2 py-1">
                            <input
                              id={`promo-produto-${p.id}`}
                              name={`promo-produto-${p.id}`}
                              type="checkbox"
                              className="size-4"
                              checked={marcado}
                              onChange={() => setEdicao({ ...edicao, produtoIds: marcado ? edicao.produtoIds.filter((x) => x !== p.id) : [...edicao.produtoIds, p.id] })}
                            />
                          </td>
                          <td className="px-2 py-1">
                            <label htmlFor={`promo-produto-${p.id}`}>{p.nome}</label>
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">{moeda(p.precoVenda)}</td>
                          <td className={`px-2 py-1 text-right tabular-nums ${abaixo ? 'text-destructive' : ''}`}>
                            {moeda(promo)}
                            {abaixo ? ' (abaixo do custo)' : ''}
                          </td>
                          <td className="px-2 py-1 text-right tabular-nums">{moeda(p.precoCusto)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            </fieldset>
            <div className="space-y-1">
              <label htmlFor="promo-observacoes" className="text-sm font-medium">
                Observações
              </label>
              <textarea id="promo-observacoes" name="promo-observacoes" rows={2} className={classesCampo + ' h-auto'} value={edicao.observacoes} onChange={(e) => setEdicao({ ...edicao, observacoes: e.target.value })} />
            </div>
          </form>
        )}
      </Modal>
    </CardPadrao>
  )
}
