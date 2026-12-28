'use client'

/**
 * Logística › Estoque e endereços › Onde está: quanto de cada produto está em cada lugar (picking,
 * pulmão, recebimento, expedição, avaria e em trânsito entre galpões), o que já está prometido a
 * separações e o que falta endereçar. O ajuste lança a contagem de um endereço; com mais de um
 * galpão, "Transferir" manda a mercadoria de um para o outro.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { LinhaSaldoProduto } from '@/lib/servidor/estoque-enderecos'
import { cn } from '@/lib/utils'

type Movimento = {
  id: string
  produtoId: string
  endereco: string
  delta: number
  saldo: number
  motivo: string
  usuarioNome: string
  em: string
}

const ROTULO_TIPO: Record<string, string> = { picking: 'Picking', pulmao: 'Pulmão' }
const ROTULO_AREA: Record<string, string> = { recebimento: 'Área de recebimento', expedicao: 'Área de expedição', avaria: 'Área de avaria (não vende)', transito: 'Em trânsito entre galpões' }
type Galpao = { id: string; nome: string }
type Transferencia = { produtoId: string; origem: string; galpaoId: string; quantidade: string }

function dataHora(iso: string) {
  return new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function ConteudoSaldos() {
  const { perfil } = useSessaoDoUsuario()
  const [busca, setBusca] = useState('')
  const [termo, setTermo] = useState('')
  const [linhas, setLinhas] = useState<LinhaSaldoProduto[] | null>(null)
  const [movimentos, setMovimentos] = useState<Movimento[]>([])
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [produtoId, setProdutoId] = useState('')
  const [endereco, setEndereco] = useState('')
  const [quantidade, setQuantidade] = useState('')
  const [motivo, setMotivo] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [guardando, setGuardando] = useState('')
  const [avisoGuarda, setAvisoGuarda] = useState<{ produtoId: string; tipo: 'ok' | 'erro'; texto: string } | null>(null)
  const [versaoPainel, setVersaoPainel] = useState(0)
  const [galpoes, setGalpoes] = useState<Galpao[]>([])
  const [transferencia, setTransferencia] = useState<Transferencia | null>(null)

  const carregar = useCallback(async () => {
    try {
      const [s, m] = await Promise.all([
        clienteHttp.get<{ linhas: LinhaSaldoProduto[]; galpoes?: Galpao[] }>('/estoque-enderecos', { params: { q: termo || undefined } }),
        clienteHttp.get<{ movimentos: Movimento[] }>('/estoque-enderecos/movimentos'),
      ])
      setLinhas(s.data.linhas)
      setGalpoes(s.data.galpoes ?? [])
      setMovimentos(m.data.movimentos)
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
    setAviso(null)
    document.getElementById('ajuste-quantidade')?.focus()
  }

  async function ajustar(e: FormEvent) {
    e.preventDefault()
    setSalvando(true)
    setAviso(null)
    try {
      await clienteHttp.post('/estoque-enderecos/ajuste', { produtoId, endereco, quantidade, motivo })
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
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'ok', texto: `Guarda criada (${ordens}). Está em Painel › Todas as tarefas.` })
      await carregar()
      setVersaoPainel((v) => v + 1)
    } catch (falha) {
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível gerar a guarda.') })
    } finally {
      setGuardando('')
    }
  }

  async function contar(l: LinhaSaldoProduto, codigo: string) {
    setGuardando(l.produtoId)
    setAvisoGuarda(null)
    try {
      const { data } = await clienteHttp.post<{ requisicao: { numero: number } }>('/estoque-enderecos/contar', { produtoId: l.produtoId, endereco: codigo })
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'ok', texto: `Contagem de ${codigo} pedida (tarefa nº ${data.requisicao.numero}). O sistema chama quem vai contar.` })
      setVersaoPainel((v) => v + 1)
    } catch (falha) {
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível pedir a contagem.') })
    } finally {
      setGuardando('')
    }
  }

  async function encerrarAEnderecar(l: LinhaSaldoProduto) {
    setGuardando(l.produtoId)
    setAvisoGuarda(null)
    try {
      await clienteHttp.post('/estoque-enderecos/encerrar-a-enderecar', { produtoId: l.produtoId })
      setAvisoGuarda({
        produtoId: l.produtoId,
        tipo: 'ok',
        texto: `Pedido enviado ao supervisor: baixar ${formatarQtd(l.aEnderecar)} ${l.unidade} que não foram achados. O estoque só muda quando ele aprovar, em Inventário.`,
      })
    } catch (falha) {
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível encerrar o que falta endereçar.') })
    } finally {
      setGuardando('')
    }
  }

  async function transferir(e: FormEvent, l: LinhaSaldoProduto) {
    e.preventDefault()
    if (!transferencia) return
    setGuardando(l.produtoId)
    setAvisoGuarda(null)
    try {
      const { data } = await clienteHttp.post<{ requisicao: { numero: number; destinoCodigo: string | null; quantidade: number | null } }>('/estoque-enderecos/transferir', transferencia)
      setAvisoGuarda({
        produtoId: l.produtoId,
        tipo: 'ok',
        texto: `Transferência criada (tarefa nº ${data.requisicao.numero}): ${formatarQtd(Number(data.requisicao.quantidade ?? 0))} ${l.unidade} de ${transferencia.origem} para ${data.requisicao.destinoCodigo}. Está em Painel › Todas as tarefas.`,
      })
      setTransferencia(null)
      await carregar()
      setVersaoPainel((v) => v + 1)
    } catch (falha) {
      setAvisoGuarda({ produtoId: l.produtoId, tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível criar a transferência.') })
    } finally {
      setGuardando('')
    }
  }

  const nomeGalpao = (id: string | null) => galpoes.find((g) => g.id === id)?.nome ?? ''
  const criaTarefa = !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === 'requisicoes'))
  const nomeProduto = (id: string) => linhas?.find((l) => l.produtoId === id)?.produtoNome ?? id

  return (
    <div className="mx-auto w-full max-w-6xl space-y-4">
      <div>
        <h1 className="text-lg font-bold">Onde está cada produto</h1>
        <p className="text-sm text-muted-foreground">
          A separação tira primeiro do picking, depois do pulmão (qualquer outra posição onde o produto está) e, em último caso,
          do recebimento. Quando o picking fica abaixo do mínimo, o sistema cria uma reposição. O estoque do produto é a soma do que está
          em cada lugar mais o que falta endereçar; ele só baixa quando a mercadoria sai da expedição.
        </p>
      </div>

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
                  Estoque {formatarQtd(l.estoque)} {l.unidade} · em endereços {formatarQtd(l.enderecado)} · na expedição{' '}
                  {formatarQtd(l.emExpedicao)}
                  {l.emTransito > 1e-9 ? ` · em trânsito ${formatarQtd(l.emTransito)}` : ''} ·{' '}
                  <span className={cn(l.controlaEndereco && Math.abs(l.aEnderecar) > 1e-9 && 'font-semibold text-amber-700')}>
                    a endereçar {formatarQtd(l.aEnderecar)}
                  </span>
                </p>
              </div>
              {l.porGalpao.length ? (
                <p className="mt-1 text-sm text-muted-foreground">
                  Para vender em cada galpão: {l.porGalpao.map((g) => `${g.nome} ${formatarQtd(g.quantidade)}`).join(' · ')}
                </p>
              ) : null}
              {l.aEnderecar > 1e-9 ? (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <Button type="button" size="sm" variant="outline" disabled={guardando === l.produtoId} onClick={() => void gerarGuarda(l)}>
                    Gerar guarda de {l.produtoNome}
                  </Button>
                  {l.controlaEndereco ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={guardando === l.produtoId}
                      aria-label={`Não achei o que falta endereçar de ${l.produtoNome}`}
                      onClick={() => void encerrarAEnderecar(l)}
                    >
                      Não achei: pedir baixa ao supervisor
                    </Button>
                  ) : null}
                  <span className="text-xs text-muted-foreground">
                    A guarda leva para o picking até o máximo, depois o pulmão (onde o produto já está), depois uma posição livre. Se a mercadoria
                    não existe, peça a baixa: o supervisor decide em Inventário.
                  </span>
                </div>
              ) : null}
              {l.controlaEndereco && l.aEnderecar < -1e-9 ? (
                <p className="mt-1 text-sm font-semibold text-amber-700">
                  Os lugares somam {formatarQtd(-l.aEnderecar)} {l.unidade} a mais que o estoque do produto. Peça a contagem dos endereços para acertar.
                </p>
              ) : null}
              {transferencia?.produtoId === l.produtoId ? (
                <form className="mt-2 flex flex-wrap items-end gap-2 rounded-md border-2 border-border p-3" onSubmit={(e) => void transferir(e, l)}>
                  <p className="w-full text-sm font-medium">
                    Transferir de <span className="font-mono">{transferencia.origem}</span> para outro galpão
                  </p>
                  <div className="space-y-1">
                    <label htmlFor="transferir-galpao" className="text-sm font-medium">
                      Galpão de destino
                    </label>
                    <select
                      id="transferir-galpao"
                      name="transferir-galpao"
                      className={classesCampo}
                      value={transferencia.galpaoId}
                      onChange={(e) => setTransferencia({ ...transferencia, galpaoId: e.target.value })}
                    >
                      <option value="">Escolha…</option>
                      {galpoes
                        .filter((g) => g.id !== l.enderecos.find((x) => x.endereco === transferencia.origem)?.galpaoId)
                        .map((g) => (
                          <option key={g.id} value={g.id}>
                            {g.nome}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="transferir-quantidade" className="text-sm font-medium">
                      Quantidade ({l.unidade})
                    </label>
                    <input
                      id="transferir-quantidade"
                      name="transferir-quantidade"
                      inputMode="decimal"
                      className={classesCampo}
                      value={transferencia.quantidade}
                      onChange={(e) => setTransferencia({ ...transferencia, quantidade: e.target.value })}
                    />
                  </div>
                  <Button type="submit" disabled={guardando === l.produtoId || !transferencia.galpaoId || !transferencia.quantidade.trim()}>
                    Criar transferência
                  </Button>
                  <Button type="button" variant="outline" onClick={() => setTransferencia(null)}>
                    Cancelar
                  </Button>
                  <p className="w-full text-xs text-muted-foreground">
                    A mercadoria fica “em trânsito” quando sai do endereço e entra no recebimento do outro galpão quando chega. Lá o sistema cria a guarda.
                  </p>
                </form>
              ) : null}
              {avisoGuarda?.produtoId === l.produtoId ? (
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
                        {galpoes.length > 1 ? <th className="px-2 py-1">Galpão</th> : null}
                        <th className="px-2 py-1 text-right">Saldo</th>
                        <th className="px-2 py-1 text-right">Prometido a separações</th>
                        <th className="px-2 py-1 text-right">Mínimo / máximo</th>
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
                              {e.area ? ROTULO_AREA[e.area] ?? e.area : e.tipo ? ROTULO_TIPO[e.tipo] : '—'}
                            </td>
                            {galpoes.length > 1 ? <td className="px-2 py-1">{nomeGalpao(e.galpaoId) || '—'}</td> : null}
                            <td className="px-2 py-1 text-right tabular-nums">{formatarQtd(e.quantidade)}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{formatarQtd(e.reservado)}</td>
                            <td className="px-2 py-1 text-right tabular-nums">
                              {e.minimo ? formatarQtd(e.minimo) : '—'} / {e.maximo ? formatarQtd(e.maximo) : '—'}
                            </td>
                            <td className="px-2 py-1">
                              {e.foraDeUso ? (
                                <span className="font-semibold text-destructive">Endereço bloqueado (não vende)</span>
                              ) : e.bloqueadoAteContagem ? (
                                <span className="font-semibold text-destructive">Bloqueado até contagem</span>
                              ) : abaixo ? (
                                <span className="font-semibold text-amber-700">Abaixo do mínimo</span>
                              ) : (
                                'OK'
                              )}
                            </td>
                            <td className="px-2 py-1">
                              {e.area === 'transito' ? (
                                <span className="text-xs text-muted-foreground">Conclua a transferência na chegada</span>
                              ) : (
                              <div className="flex flex-wrap gap-2">
                                <Button type="button" size="sm" variant="outline" aria-label={`Ajustar ${e.endereco}`} onClick={() => preparar(l, e.endereco, e.quantidade)}>
                                  Ajustar
                                </Button>
                                <Button type="button" size="sm" variant="outline" disabled={guardando === l.produtoId} aria-label={`Contar ${e.endereco}`} onClick={() => void contar(l, e.endereco)}>
                                  Contar
                                </Button>
                                {criaTarefa && e.quantidade > 0 && e.area !== 'expedicao' && e.area !== 'avaria' ? (
                                  <Button asChild size="sm" variant="outline">
                                    <Link href={`/requisicoes/nova?tipo=movimentacao&produtoId=${encodeURIComponent(l.produtoId)}&origem=${encodeURIComponent(e.endereco)}`} aria-label={`Mover de ${e.endereco}`}>
                                      Mover
                                    </Link>
                                  </Button>
                                ) : null}
                                {criaTarefa && galpoes.length > 1 && e.quantidade > 0 && !e.foraDeUso && (e.area === null || e.area === 'recebimento') ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="outline"
                                    aria-label={`Transferir de ${e.endereco} para outro galpão`}
                                    onClick={() => {
                                      setAvisoGuarda(null)
                                      setTransferencia({ produtoId: l.produtoId, origem: e.endereco, galpaoId: '', quantidade: '' })
                                    }}
                                  >
                                    Transferir
                                  </Button>
                                ) : null}
                              </div>
                              )}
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

      <PainelOperacoesWms key={versaoPainel} partes={['reposicao', 'etiquetas']} podeGravar aoMudar={() => void carregar()} />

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
                    <td className="px-3 py-2">{nomeProduto(m.produtoId)}</td>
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
