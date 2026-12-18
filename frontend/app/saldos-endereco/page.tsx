'use client'

/**
 * Logística › Saldo por endereço — quanto de cada produto está em cada endereço (picking e
 * pulmão), o que já está prometido a separações, o que está na expedição e o que ainda não
 * tem endereço. O ajuste lança a contagem de um endereço (inventário ou guarda inicial).
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { AbasEnderecos } from '@/components/estoque/abas-enderecos'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { PainelAjustesInventario } from '@/components/estoque/painel-ajustes-inventario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { LinhaSaldoProduto } from '@/lib/contratos-interface-wms'
import { cn } from '@/lib/utils'

type Movimento = {
  id: string
  produtoId: string
  produtoNome?: string
  endereco: string
  delta: number
  saldo: number
  motivo: string
  usuarioNome: string
  em: string
}

type SaldoApi = {
  id: string; nomeVenda: string; sku: string | null; unidade: string; fisico: number
  reservado: number; enderecado: number; semEndereco: number
  enderecosEstoque: { endereco: string }[]
  posicoes: { id: string; lote: string; quantidade: string; endereco: {
    codigoCompleto: string; area: string; tipoEndereco: string; status: string; ativo: boolean
  } }[]
}
type MovimentoApi = {
  id: string; anterior: string; quantidade: string; motivo: string; createdAt: string
  produto: string; endereco: string; operador: string
}

function saldoParaTela(l: SaldoApi): LinhaSaldoProduto {
  return {
    produtoId: l.id, produtoNome: l.nomeVenda, sku: l.sku, unidade: l.unidade,
    estoque: l.fisico, controlaEndereco: l.posicoes.length > 0,
    enderecado: l.enderecado, emExpedicao: l.reservado, semEndereco: l.semEndereco,
    enderecos: l.posicoes.map((p) => ({
      endereco: p.endereco.codigoCompleto, area: p.endereco.area || null,
      bloqueadoAteContagem: !p.endereco.ativo || p.endereco.status !== 'ativo',
      tipo: p.endereco.tipoEndereco === 'PP' ? 'picking' : 'pulmao',
      minimo: 0, capacidade: 0,
      noCadastro: l.enderecosEstoque.some((e) => e.endereco === p.endereco.codigoCompleto),
      quantidade: Number(p.quantidade), reservado: 0,
    })),
  }
}

const ROTULO_TIPO: Record<string, string> = { picking: 'Picking', pulmao: 'Pulmão' }
const ROTULO_AREA: Record<string, string> = { recebimento: 'recebimento', expedicao: 'expedição', avaria: 'avaria (não vende)', quarentena: 'quarentena (não vende)' }

function dataHora(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function ConteudoSaldos() {
  const [busca, setBusca] = useState('')
  const [termo, setTermo] = useState('')
  const [linhas, setLinhas] = useState<LinhaSaldoProduto[] | null>(null)
  const [movimentos, setMovimentos] = useState<Movimento[]>([])
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [produtoId, setProdutoId] = useState('')
  const [loteAjuste, setLoteAjuste] = useState('')
  const [saldosApi, setSaldosApi] = useState<SaldoApi[]>([])
  const [endereco, setEndereco] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [guardando, setGuardando] = useState('')
  const [avisoGuarda, setAvisoGuarda] = useState<{ produtoId: string; tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [versaoPainel, setVersaoPainel] = useState(0)

  const carregar = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([
        clienteHttp.get<{ linhas: SaldoApi[] }>('/estoque-enderecos', { params: { q: termo || undefined } }),
        clienteHttp.get<{ movimentos: MovimentoApi[] }>('/estoque-enderecos/movimentos'),
      ])
      setSaldosApi(s.data.linhas)
      setLinhas(s.data.linhas.map(saldoParaTela))
      setMovimentos(m.data.movimentos.map((registro) => ({
        id: registro.id, produtoId: '', produtoNome: registro.produto, endereco: registro.endereco,
        delta: Number(registro.quantidade) - Number(registro.anterior),
        saldo: Number(registro.quantidade), motivo: registro.motivo,
        usuarioNome: registro.operador, em: registro.createdAt,
      })))
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar os saldos por endereço.'))
    }
  }, [termo])

  useEffect(() => {
    void carregar()
  }, [carregar])

  function preparar(l: LinhaSaldoProduto, codigo: string, atual: number) {
    setProdutoId(l.produtoId)
    setEndereco(codigo)
    setQuantidade(String(atual).replace('.', ','))
    const posicoes = saldosApi.find((s) => s.id === l.produtoId)?.posicoes.filter((p) => p.endereco.codigoCompleto === codigo) ?? []
    setLoteAjuste(posicoes.length === 1 ? posicoes[0]!.lote : '')
    setAviso(null)
    document.getElementById('ajuste-quantidade')?.focus()
  }

  async function ajustar(e: FormEvent) {
    e.preventDefault()
    setSalvando(true)
    setAviso(null)
    try {
      const posicoes = saldosApi.find((s) => s.id === produtoId)?.posicoes.filter((p) => p.endereco.codigoCompleto.toUpperCase() === endereco.trim().toUpperCase()) ?? []
      if (posicoes.length > 1) throw new Error('Há vários lotes neste endereço. Faça o ajuste na operação de estoque por lote.')
      const posicao = posicoes[0]
      await clienteHttp.post('/estoque-enderecos/ajuste', {
        produtoId, endereco, lote: posicao?.lote ?? loteAjuste,
        quantidade, saldoEsperado: posicao?.quantidade ?? '0', operacaoId: crypto.randomUUID(), motivo,
      })
      setAviso({ tipo: 'ok', texto: `Saldo de ${endereco.toUpperCase()} ajustado para ${quantidade}.` })
      setQuantidade('')
      setMotivo('')
      await carregar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível ajustar o saldo.') })
    } finally {
      setSalvando(false)
    }
  }

  async function gerarGuarda(l: LinhaSaldoProduto) {
    setGuardando(l.produtoId)
    setAvisoGuarda(null)
    try {
      const { data } = await clienteHttp.post<{ requisicoes: { numero: number; destinoCodigo: string | null; quantidade: number | null }[] }>(
        '/estoque-enderecos/guardar',
        { produtoId: l.produtoId }
      )
      const ordens = data.requisicoes
        .map((r) => `nº ${r.numero}: ${formatarQtd(Number(r.quantidade ?? 0))} para ${r.destinoCodigo ?? 'endereço a definir'}`)
        .join('; ')
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'ok', texto: `Guarda criada (${ordens}). Está em Logística › Requisições.` })
      await carregar()
      setVersaoPainel((v) => v + 1)
    } catch (falha) {
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível gerar a guarda.') })
    } finally {
      setGuardando('')
    }
  }

  const nomeProduto = (id: string) => linhas?.find((l) => l.produtoId === id)?.produtoNome ?? id

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div>
        <h1 className="text-lg font-bold">Saldo por endereço</h1>
        <p className="text-sm text-muted-foreground">
          A separação tira primeiro do picking e depois do pulmão. Quando o picking fica abaixo do mínimo, o sistema cria uma
          reposição. O estoque total (físico) só baixa na expedição.
        </p>
      </div>

      <AbasEnderecos atual="saldos" />

      <PainelOperacoesWms key={versaoPainel} podeGravar aoMudar={() => void carregar()} />

      <PainelAjustesInventario aoMudar={() => void carregar()} />

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault()
          setTermo(busca.trim())
        }}
      >
        <div className="space-y-1">
          <label htmlFor="busca-saldos" className="text-sm font-medium">
            Buscar produto, SKU ou endereço
          </label>
          <input id="busca-saldos" name="busca-saldos" className={classesCampo} value={busca} onChange={(e) => setBusca(e.target.value)} />
        </div>
        <Button type="submit" variant="outline">
          Buscar
        </Button>
      </form>

      {erro ? (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}

      <section aria-labelledby="titulo-ajuste" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
        <h2 id="titulo-ajuste" className="font-semibold">
          Ajustar saldo de um endereço
        </h2>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5 lg:items-end" onSubmit={(e) => void ajustar(e)}>
          <div className="space-y-1 lg:col-span-2">
            <label htmlFor="ajuste-produto" className="text-sm font-medium">
              Produto
            </label>
            <select id="ajuste-produto" name="ajuste-produto" className={classesCampo} value={produtoId} onChange={(e) => setProdutoId(e.target.value)}>
              <option value="">Escolha…</option>
              {(linhas ?? []).map((l) => (
                <option key={l.produtoId} value={l.produtoId}>
                  {l.produtoNome}
                  {l.sku ? ` (${l.sku})` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="ajuste-endereco" className="text-sm font-medium">
              Endereço
            </label>
            <input id="ajuste-endereco" name="ajuste-endereco" className={classesCampo} value={endereco} onChange={(e) => setEndereco(e.target.value)} />
          </div>
          <div className="space-y-1">
            <label htmlFor="ajuste-quantidade" className="text-sm font-medium">
              Quantidade contada
            </label>
            <input
              id="ajuste-quantidade"
              name="ajuste-quantidade"
              inputMode="decimal"
              className={classesCampo}
              value={quantidade}
              onChange={(e) => setQuantidade(e.target.value)}
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="ajuste-motivo" className="text-sm font-medium">
              Motivo
            </label>
            <input
              id="ajuste-motivo"
              name="ajuste-motivo"
              className={classesCampo}
              placeholder="Ex.: inventário"
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
            />
          </div>
          <div className="sm:col-span-2 lg:col-span-5">
            <Button type="submit" disabled={salvando || !produtoId || !endereco.trim() || !quantidade.trim() || !motivo.trim()}>
              Gravar saldo do endereço
            </Button>
          </div>
        </form>
        {aviso ? (
          <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', aviso.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}>
            {aviso.texto}
          </p>
        ) : null}
      </section>

      <section aria-labelledby="titulo-saldos" className="space-y-2">
        <h2 id="titulo-saldos" className="font-semibold">
          Produtos ({linhas?.length ?? 0})
        </h2>
        {linhas == null && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        {linhas?.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum produto encontrado.</p> : null}
        <ul className="space-y-3">
          {(linhas ?? []).map((l) => (
            <li key={l.produtoId} className="rounded-lg border-2 border-border bg-card p-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className="font-semibold">
                  {l.produtoNome}
                  <span className="text-sm font-normal text-muted-foreground"> · SKU {l.sku ?? '—'}</span>
                </p>
                <p className="text-sm">
                  Físico {formatarQtd(l.estoque)} {l.unidade} · em endereços {formatarQtd(l.enderecado)} · na expedição{' '}
                  {formatarQtd(l.emExpedicao)} ·{' '}
                  <span className={cn(l.controlaEndereco && Math.abs(l.semEndereco) > 1e-9 && 'font-semibold text-amber-700')}>
                    sem endereço {formatarQtd(l.semEndereco)}
                  </span>
                </p>
              </div>
              {l.semEndereco > 1e-9 ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={guardando === l.produtoId} onClick={() => void gerarGuarda(l)}>
                    Gerar guarda de {l.produtoNome}
                  </Button>
                  <span className="text-xs text-muted-foreground">
                    O sistema escolhe o endereço: picking com espaço, depois pulmão, depois endereço livre.
                  </span>
                </div>
              ) : null}
              {avisoGuarda && avisoGuarda.produtoId === l.produtoId ? (
                <p
                  role={avisoGuarda.tipo === 'erro' ? 'alert' : 'status'}
                  className={cn('mt-1 text-sm', avisoGuarda.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}
                >
                  {avisoGuarda.texto}
                </p>
              ) : null}
              {!l.controlaEndereco ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  Sem controle por endereço ainda: a separação usa o primeiro endereço do cadastro. Grave o saldo de um endereço para
                  começar a controlar.
                </p>
              ) : null}
              {l.enderecos.length ? (
                <div className="mt-2 overflow-x-auto">
                  <table className="w-full min-w-[40rem] text-sm">
                    <caption className="sr-only">Endereços de {l.produtoNome}</caption>
                    <thead>
                      <tr className="border-b border-border text-left text-muted-foreground">
                        <th className="px-2 py-1">Endereço</th>
                        <th className="px-2 py-1">Tipo</th>
                        <th className="px-2 py-1 text-right">Saldo</th>
                        <th className="px-2 py-1 text-right">Prometido a separações</th>
                        <th className="px-2 py-1 text-right">Mínimo / capacidade</th>
                        <th className="px-2 py-1">Situação</th>
                        <th className="px-2 py-1">Ação</th>
                      </tr>
                    </thead>
                    <tbody>
                      {l.enderecos.map((e) => {
                        const abaixo = e.tipo === 'picking' && e.minimo > 0 && e.quantidade < e.minimo
                        return (
                          <tr key={e.endereco} className="border-b border-border last:border-0">
                            <td className="px-2 py-1 font-mono">{e.endereco}</td>
                            <td className="px-2 py-1">
                              {e.area ? `Área de ${ROTULO_AREA[e.area] ?? e.area}` : e.tipo ? ROTULO_TIPO[e.tipo] : 'Fora do cadastro'}
                            </td>
                            <td className="px-2 py-1 text-right tabular-nums">{formatarQtd(e.quantidade)}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{formatarQtd(e.reservado)}</td>
                            <td className="px-2 py-1 text-right tabular-nums">
                              {e.minimo ? formatarQtd(e.minimo) : '—'} / {e.capacidade ? formatarQtd(e.capacidade) : '—'}
                            </td>
                            <td className="px-2 py-1">
                              {e.bloqueadoAteContagem ? (
                                <span className="font-semibold text-destructive">Bloqueado até contagem</span>
                              ) : abaixo ? (
                                <span className="font-semibold text-amber-700">Abaixo do mínimo</span>
                              ) : (
                                'OK'
                              )}
                            </td>
                            <td className="px-2 py-1">
                              <Button type="button" size="sm" variant="outline" onClick={() => preparar(l, e.endereco, e.quantidade)}>
                                Ajustar {e.endereco}
                              </Button>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="mt-1 text-xs text-muted-foreground">Nenhum endereço no cadastro do produto.</p>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="titulo-movimentos" className="space-y-2">
        <h2 id="titulo-movimentos" className="font-semibold">
          Últimas movimentações
        </h2>
        {movimentos.length ? (
          <div className="overflow-x-auto rounded-lg border-2 border-border bg-card">
            <table className="w-full min-w-[48rem] text-sm">
              <thead>
                <tr className="border-b border-border text-left text-muted-foreground">
                  <th className="px-3 py-2">Quando</th>
                  <th className="px-3 py-2">Produto</th>
                  <th className="px-3 py-2">Endereço</th>
                  <th className="px-3 py-2 text-right">Movimento</th>
                  <th className="px-3 py-2 text-right">Saldo depois</th>
                  <th className="px-3 py-2">Motivo</th>
                  <th className="px-3 py-2">Quem</th>
                </tr>
              </thead>
              <tbody>
                {movimentos.slice(0, 50).map((m) => (
                  <tr key={m.id} className="border-b border-border last:border-0">
                    <td className="px-3 py-2">{dataHora(m.em)}</td>
                    <td className="px-3 py-2">{m.produtoNome ?? nomeProduto(m.produtoId)}</td>
                    <td className="px-3 py-2 font-mono">{m.endereco}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {m.delta > 0 ? '+' : ''}
                      {formatarQtd(m.delta)}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{formatarQtd(m.saldo)}</td>
                    <td className="px-3 py-2">{m.motivo}</td>
                    <td className="px-3 py-2">{m.usuarioNome}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhuma movimentação ainda.</p>
        )}
      </section>
    </div>
  )
}

export default function PaginaSaldosEndereco() {
  return (
    <ProtegerRota chaveDaPagina="saldos-endereco">
      <ConteudoSaldos />
    </ProtegerRota>
  )
}
