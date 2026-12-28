'use client'

/**
 * Avaria: o que está parado nas áreas de avaria e as três saídas possíveis (devolver ao
 * fornecedor, dar baixa como perda ou voltar para a venda). Qualquer pessoa da tela pede a
 * saída; só o supervisor aprova, e é a aprovação que mexe no estoque.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { SaidaAvaria } from '@/lib/servidor/estoque-enderecos'

type NaAvaria = { produtoId: string; produtoNome: string; sku: string | null; unidade: string; endereco: string; quantidade: number; comSaidaPedida: number }
type Dados = { naAvaria: NaAvaria[]; pendentes: SaidaAvaria[]; decididas: SaidaAvaria[]; tipos: { valor: string; rotulo: string }[]; podeDecidir: boolean }
type Pedido = { produtoId: string; endereco: string; tipo: string; quantidade: string; motivo: string }

const dataHora = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—')
const EFEITO: Record<string, string> = {
  fornecedor: 'Aprovada, a mercadoria sai da avaria e do estoque. A nota de devolução ao fornecedor é emitida à parte.',
  perda: 'Aprovada, a mercadoria sai da avaria e do estoque como perda.',
  venda: 'Aprovada, o sistema cria a guarda da avaria para a prateleira. Só volta a vender depois de guardada.',
}

export function PainelAvaria({ aoMudar }: { aoMudar: () => void }) {
  const [dados, setDados] = useState<Dados | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [pedido, setPedido] = useState<Pedido | null>(null)
  const [motivos, setMotivos] = useState<Record<string, string>>({})
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<Dados>('/estoque-enderecos/avaria')
      setDados(data)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar a avaria.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const rotulo = (tipo: string) => dados?.tipos.find((t) => t.valor === tipo)?.rotulo ?? tipo

  async function pedir(e: FormEvent) {
    e.preventDefault()
    if (!pedido) return
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      await clienteHttp.post('/estoque-enderecos/avaria', pedido)
      setMensagem(`Saída pedida (${rotulo(pedido.tipo).toLowerCase()}). Ela só acontece quando o supervisor aprovar.`)
      setPedido(null)
      await carregar()
      aoMudar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível pedir a saída da avaria.'))
    } finally {
      setSalvando(false)
    }
  }

  async function decidir(s: SaidaAvaria, acao: 'aprovar' | 'recusar') {
    setSalvando(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ saida: SaidaAvaria }>(`/estoque-enderecos/avaria/${s.id}/${acao}`, { motivo: motivos[s.id] ?? '' })
      setMensagem(
        acao === 'recusar'
          ? `Saída de ${s.produtoNome} recusada. A mercadoria continua na avaria.`
          : data.saida.guardas?.length
            ? `Saída aprovada. Guarda criada (tarefa nº ${data.saida.guardas.join(', nº ')}) para levar ${s.produtoNome} de volta à prateleira.`
            : `Saída aprovada: ${formatarQtd(s.quantidade)} ${s.unidade} de ${s.produtoNome} saíram da avaria e do estoque.`
      )
      await carregar()
      aoMudar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível gravar a decisão.'))
    } finally {
      setSalvando(false)
    }
  }

  if (!dados && !erro) return null
  if (dados && !dados.naAvaria.length && !dados.pendentes.length && !dados.decididas.length && !erro) return null

  return (
    <section aria-labelledby="titulo-avaria" className="space-y-3 rounded-lg border-2 border-border bg-card p-4">
      <h2 id="titulo-avaria" className="font-semibold">
        Avaria ({dados?.pendentes.length ?? 0} saída(s) aguardando decisão)
      </h2>
      <p className="text-sm text-muted-foreground">
        O que está na avaria não é vendido. Para sair de lá, peça uma das três saídas. O supervisor aprova, e só então o estoque muda.
      </p>
      {erro ? (
        <p className="rounded-md border-2 border-destructive bg-destructive/10 p-2 text-sm text-destructive" role="alert">
          {erro}
        </p>
      ) : null}
      {mensagem ? (
        <p className="text-sm text-emerald-700" role="status">
          {mensagem}
        </p>
      ) : null}

      {dados?.naAvaria.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <caption className="sr-only">Mercadoria nas áreas de avaria</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-1">Produto</th>
                <th className="px-2 py-1">Área</th>
                <th className="px-2 py-1 text-right">Na avaria</th>
                <th className="px-2 py-1 text-right">Com saída pedida</th>
                <th className="px-2 py-1">Ação</th>
              </tr>
            </thead>
            <tbody>
              {dados.naAvaria.map((x) => (
                <tr key={`${x.produtoId}-${x.endereco}`} className="border-b border-border last:border-0">
                  <td className="px-2 py-1">
                    {x.produtoNome}
                    <span className="text-muted-foreground"> · SKU {x.sku ?? '—'}</span>
                  </td>
                  <td className="px-2 py-1 font-mono">{x.endereco}</td>
                  <td className="px-2 py-1 text-right tabular-nums">
                    {formatarQtd(x.quantidade)} {x.unidade}
                  </td>
                  <td className="px-2 py-1 text-right tabular-nums">{formatarQtd(x.comSaidaPedida)}</td>
                  <td className="px-2 py-1">
                    {x.quantidade - x.comSaidaPedida > 1e-9 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        aria-label={`Dar saída de ${x.produtoNome} em ${x.endereco}`}
                        onClick={() => {
                          setMensagem('')
                          setPedido({ produtoId: x.produtoId, endereco: x.endereco, tipo: '', quantidade: String(Math.round((x.quantidade - x.comSaidaPedida) * 1000) / 1000).replace('.', ','), motivo: '' })
                        }}
                      >
                        Dar saída
                      </Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">Aguardando o supervisor</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Nenhuma mercadoria na avaria.</p>
      )}

      {pedido ? (
        <form className="grid gap-3 rounded-md border-2 border-border p-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={(e) => void pedir(e)}>
          <p className="text-sm font-medium sm:col-span-2 lg:col-span-4">
            Saída de {dados?.naAvaria.find((x) => x.produtoId === pedido.produtoId && x.endereco === pedido.endereco)?.produtoNome} em{' '}
            <span className="font-mono">{pedido.endereco}</span>
          </p>
          <div className="space-y-1">
            <label htmlFor="saida-avaria-tipo" className="text-sm font-medium">
              O que fazer
            </label>
            <select id="saida-avaria-tipo" name="saida-avaria-tipo" className={classesCampo} value={pedido.tipo} onChange={(e) => setPedido({ ...pedido, tipo: e.target.value })}>
              <option value="">Escolha…</option>
              {(dados?.tipos ?? []).map((t) => (
                <option key={t.valor} value={t.valor}>
                  {t.rotulo}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label htmlFor="saida-avaria-quantidade" className="text-sm font-medium">
              Quantidade
            </label>
            <input
              id="saida-avaria-quantidade"
              name="saida-avaria-quantidade"
              inputMode="decimal"
              className={classesCampo}
              value={pedido.quantidade}
              onChange={(e) => setPedido({ ...pedido, quantidade: e.target.value })}
            />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label htmlFor="saida-avaria-motivo" className="text-sm font-medium">
              Motivo
            </label>
            <input
              id="saida-avaria-motivo"
              name="saida-avaria-motivo"
              className={classesCampo}
              maxLength={300}
              placeholder="Ex.: quebrado sem conserto"
              value={pedido.motivo}
              onChange={(e) => setPedido({ ...pedido, motivo: e.target.value })}
            />
          </div>
          {pedido.tipo ? <p className="text-sm text-muted-foreground sm:col-span-2 lg:col-span-4">{EFEITO[pedido.tipo]}</p> : null}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" disabled={salvando || !pedido.tipo || !pedido.quantidade.trim() || !pedido.motivo.trim()}>
              Pedir a saída
            </Button>
            <Button type="button" variant="outline" onClick={() => setPedido(null)}>
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}

      {dados?.pendentes.length ? (
        <div className="space-y-2">
          <h3 className="text-sm font-semibold">Saídas aguardando o supervisor</h3>
          {!dados.podeDecidir ? <p className="text-sm">Você pode ver os pedidos, mas só o supervisor ou o Administrador decide.</p> : null}
          <ul className="space-y-3">
            {dados.pendentes.map((s) => (
              <li key={s.id} className="space-y-2 rounded-md border-2 border-border p-3">
                <p className="font-medium">
                  {rotulo(s.tipo)}: {formatarQtd(s.quantidade)} {s.unidade} de {s.produtoNome}
                  <span className="font-normal text-muted-foreground"> · SKU {s.sku ?? '—'} · área </span>
                  <span className="font-mono">{s.endereco}</span>
                </p>
                <p className="text-sm">
                  Pedido por {s.pedidoPor} em {dataHora(s.criadoEm)} · motivo: {s.motivo}
                </p>
                {dados.podeDecidir ? (
                  <div className="flex flex-wrap items-end gap-2">
                    <div className="min-w-[min(16rem,100%)] flex-1 space-y-1">
                      <label htmlFor={`motivo-saida-${s.id}`} className="text-sm font-medium">
                        Motivo (obrigatório para recusar)
                      </label>
                      <input
                        id={`motivo-saida-${s.id}`}
                        name={`motivo-saida-${s.id}`}
                        className={classesCampo}
                        maxLength={300}
                        value={motivos[s.id] ?? ''}
                        onChange={(e) => setMotivos((m) => ({ ...m, [s.id]: e.target.value }))}
                      />
                    </div>
                    <Button type="button" disabled={salvando} onClick={() => void decidir(s, 'aprovar')} aria-label={`Aprovar a saída de ${s.produtoNome} em ${s.endereco}`}>
                      Aprovar a saída
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={salvando || !(motivos[s.id] ?? '').trim()}
                      onClick={() => void decidir(s, 'recusar')}
                      aria-label={`Recusar a saída de ${s.produtoNome} em ${s.endereco}`}
                    >
                      Recusar
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {dados?.decididas.length ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Últimas decisões ({dados.decididas.length})</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {dados.decididas.map((s) => (
              <li key={s.id}>
                {dataHora(s.decididoEm)} — {rotulo(s.tipo).toLowerCase()}, {formatarQtd(s.quantidade)} {s.unidade} de {s.produtoNome} em {s.endereco}:{' '}
                {s.status === 'aprovada' ? 'aprovada' : 'recusada'} por {s.decididoPor}
                {s.motivoDecisao ? ` (${s.motivoDecisao})` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  )
}
