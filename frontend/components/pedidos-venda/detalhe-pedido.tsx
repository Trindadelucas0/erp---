'use client'

/**
 * Pedido de venda › visão completa: resumo, andamento, blocos (cliente, venda, pagamento, nota,
 * entrega, separação), itens, devoluções e histórico. Só leitura; os dados vêm prontos de
 * GET /pedidos-venda/:id/detalhe, que não traz custo, margem nem comissão.
 */
import type { ReactNode } from 'react'
import { CardPadrao } from '@/components/ui/card-padrao'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import type { DetalhePedidoVenda, EtapaDoAndamento } from '@/lib/servidor/pedido-venda-detalhe'

const dataHora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—')
const dataCivil = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—')
const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

type Tom = 'ok' | 'aviso' | 'neutro' | 'erro'
const CLASSE_TOM: Record<Tom, string> = {
  ok: 'border-emerald-600/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
  aviso: 'border-amber-600/40 bg-amber-500/10 text-amber-800 dark:text-amber-300',
  neutro: 'border-border bg-muted text-foreground',
  erro: 'border-destructive/40 bg-destructive/10 text-destructive',
}

export function Selo({ tom, children }: { tom: Tom; children: ReactNode }) {
  return <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${CLASSE_TOM[tom]}`}>{children}</span>
}

export function tomDaEtapa(etapa: DetalhePedidoVenda['etapa']): Tom {
  if (etapa === 'entregue') return 'ok'
  if (etapa === 'cancelado' || etapa === 'devolvido') return 'erro'
  if (etapa === 'aguardando_pagamento') return 'neutro'
  return 'aviso'
}

function Linhas({ linhas }: { linhas: Array<[string, ReactNode] | null | false> }) {
  return (
    <dl className="grid grid-cols-[minmax(7rem,38%)_1fr] gap-x-3 gap-y-1.5 text-sm">
      {linhas.map((l) =>
        l ? (
          <div key={l[0]} className="contents">
            <dt className="text-muted-foreground">{l[0]}</dt>
            <dd className="font-medium break-words">{l[1] || '—'}</dd>
          </div>
        ) : null
      )}
    </dl>
  )
}

const MARCA_SITUACAO: Record<EtapaDoAndamento['situacao'], { texto: string; classe: string }> = {
  feita: { texto: 'Feito', classe: 'border-emerald-600' },
  atual: { texto: 'Agora', classe: 'border-primary' },
  pendente: { texto: 'Falta', classe: 'border-border' },
}

export function ResumoPedido({ d }: { d: DetalhePedidoVenda }) {
  const pagamento = d.pagamento.pago ? `Pago${d.pagamento.forma ? ` · ${d.pagamento.forma}` : ''}` : d.etapa === 'cancelado' ? 'Não recebido' : 'Aguardando pagamento'
  const quadros: [string, string][] = [
    ['Cliente', d.cliente.nome || '—'],
    ['Vendedor', d.vendedor ?? '—'],
    ['Tipo de entrega', d.modalidadeRotulo],
    ['Pagamento', pagamento],
    ['Material', d.material],
    ['Total', formatarMoeda(d.totais.total)],
  ]
  return (
    <CardPadrao compacto titulo="Resumo">
      <div id="pedido-resumo" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {quadros.map(([rotulo, valor]) => (
          <div key={rotulo} className="rounded-md bg-muted/60 p-3">
            <span className="block text-xs text-muted-foreground">{rotulo}</span>
            <strong className="text-base">{valor}</strong>
          </div>
        ))}
      </div>
      {d.cancelamento ? (
        <p role="status" className="mt-3 text-sm font-medium text-destructive">
          Pedido cancelado{d.cancelamento.em ? ` em ${dataHora(d.cancelamento.em)}` : ''}
          {d.cancelamento.por ? ` por ${d.cancelamento.por}` : ''}
          {d.cancelamento.motivo ? `: ${d.cancelamento.motivo}` : '.'}
        </p>
      ) : null}
      {d.avisoLogistica ? (
        <p role="status" className="mt-3 text-sm font-medium text-amber-700 dark:text-amber-400">
          Aviso da logística: {d.avisoLogistica}
        </p>
      ) : null}
    </CardPadrao>
  )
}

export function AndamentoPedido({ d }: { d: DetalhePedidoVenda }) {
  return (
    <CardPadrao compacto titulo="Andamento">
      <ol id="pedido-andamento" className="grid gap-3 sm:grid-cols-5">
        {d.andamento.map((e) => (
          <li key={e.chave} data-situacao={e.situacao} className={`border-l-4 pl-3 text-sm sm:border-l-0 sm:border-t-4 sm:pl-0 sm:pt-2 ${MARCA_SITUACAO[e.situacao].classe}`}>
            <span className="block text-xs font-semibold text-muted-foreground">{MARCA_SITUACAO[e.situacao].texto}</span>
            <strong className="block">{e.rotulo}</strong>
            <span className="block">{e.em ? dataHora(e.em) : '—'}</span>
            <span className="block text-xs text-muted-foreground">{e.detalhe}</span>
          </li>
        ))}
      </ol>
    </CardPadrao>
  )
}

export function BlocosPedido({ d }: { d: DetalhePedidoVenda }) {
  const pg = d.pagamento
  const ent = d.entrega
  const entrega = d.modalidade === 'entregar'
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <CardPadrao compacto titulo="Cliente">
        <Linhas
          linhas={[
            ['Nome', d.cliente.nome],
            ['CPF/CNPJ', d.cliente.documento],
            ['Telefone', d.cliente.telefone],
            ['E-mail', d.cliente.email],
            ['Cidade', d.cliente.cidade],
          ]}
        />
      </CardPadrao>

      <CardPadrao compacto titulo="Venda">
        <Linhas
          linhas={[
            ['Vendedor', d.vendedor],
            ['Orçamento', d.orcamentoNumero ? `nº ${d.orcamentoNumero}` : null],
            ['Vendido em', d.criadoEm ? dataHora(d.criadoEm) : dataCivil(d.data)],
            ['Condição', [d.condicao.nome, d.condicao.formas.length ? `(${d.condicao.formas.join(', ')})` : '', d.condicao.parcelasCredito ? `· crédito até ${d.condicao.parcelasCredito}x` : ''].filter(Boolean).join(' ')],
            d.condicao.boleto ? ['Boleto', d.condicao.boleto] : null,
            d.desconto ? ['Desconto liberado', `${d.desconto.percentual != null ? `até ${d.desconto.percentual}% ` : ''}por ${d.desconto.liberadoPor ?? 'supervisor'}`] : null,
            ['Observações', d.observacoes],
          ]}
        />
      </CardPadrao>

      <CardPadrao compacto titulo="Pagamento" acoes={<Selo tom={pg.pago ? 'ok' : 'neutro'}>{pg.pago ? 'Pago' : 'Não recebido'}</Selo>}>
        {pg.pago ? (
          <>
            <Linhas
              linhas={[
                ['Forma', pg.forma],
                pg.cartao ? ['Cartão', pg.cartao] : null,
                pg.numeroParcelas && pg.numeroParcelas > 1 ? ['Parcelas', `${pg.numeroParcelas}x`] : null,
                ['Valor recebido', pg.valorRecebido != null ? formatarMoeda(pg.valorRecebido) : null],
                pg.troco > 0 ? ['Troco', formatarMoeda(pg.troco)] : null,
                ['Recebido em', dataHora(pg.recebidoEm)],
                ['Recebido por', pg.recebidoPor],
                ['Onde', pg.onde ? `Recebido ${pg.onde}` : null],
                pg.observacao ? ['Observação', pg.observacao] : null,
              ]}
            />
            {pg.partes.length > 1 ? (
              <ul className="mt-2 space-y-1 border-t pt-2 text-sm">
                {pg.partes.map((p, i) => (
                  <li key={i} className="flex justify-between gap-2">
                    <span>{p.forma}</span>
                    <strong>{formatarMoeda(p.valor)}</strong>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Ainda não foi recebido. O pagamento é feito em Vendas › Receber pagamento.</p>
        )}
      </CardPadrao>

      <CardPadrao compacto titulo="Dados da nota fiscal" acoes={d.nota ? <Selo tom={d.nota.cancelada ? 'erro' : 'ok'}>{d.nota.situacao}</Selo> : <Selo tom="neutro">Não emitida</Selo>}>
        {d.nota ? (
          <Linhas
            linhas={[
              ['Número / série', `${d.nota.numero}${d.nota.serie ? ` / ${d.nota.serie}` : ''} (NF-e modelo 55)`],
              ['Emitida em', dataHora(d.nota.emitidaEm)],
              ['Situação', d.nota.situacao],
              d.nota.ambiente ? ['Ambiente', d.nota.ambiente] : null,
              ['Chave de acesso', d.nota.chave],
              ['Valor', formatarMoeda(d.nota.valor)],
            ]}
          />
        ) : (
          <p className="text-sm text-muted-foreground">A nota deste pedido ainda não foi emitida.</p>
        )}
      </CardPadrao>

      <CardPadrao compacto titulo={entrega ? 'Entrega' : 'Retirada'} acoes={<Selo tom={tomDaEtapa(d.etapa)}>{d.material}</Selo>}>
        <Linhas
          linhas={[
            ['Tipo', d.modalidadeRotulo],
            ent.agendadaPara ? [entrega ? 'Agendada para' : 'Combinada para', `${dataCivil(ent.agendadaPara)}${ent.periodo ? ` · ${ent.periodo}` : ''}`] : null,
            ent.retirarAte ? ['Retirar até', dataCivil(ent.retirarAte)] : null,
            entrega ? ['Frete', formatarMoeda(d.totais.frete)] : null,
            ['Saída do estoque', ent.saidaEm ? `${dataHora(ent.saidaEm)}${ent.saidaPor ? ` · ${ent.saidaPor}` : ''}` : 'Ainda não saiu'],
            entrega ? ['Entregador', ent.entregador] : null,
            entrega ? ['Saiu para entrega', ent.saiuParaEntregaEm ? dataHora(ent.saiuParaEntregaEm) : null] : null,
            [entrega ? 'Entregue em' : 'Retirado em', ent.entregueEm ? dataHora(ent.entregueEm) : d.etapa === 'entregue' && ent.saidaEm ? dataHora(ent.saidaEm) : 'Ainda não confirmado'],
            ['Quem recebeu', ent.recebidoPor],
            ent.confirmadoPor ? ['Confirmado por', ent.confirmadoPor] : null,
          ]}
        />
      </CardPadrao>

      <CardPadrao compacto titulo="Separação" acoes={<Selo tom={d.separacao.concluidaEm ? 'ok' : d.separacao.missoes.length ? 'aviso' : 'neutro'}>{d.separacao.concluidaEm ? 'Concluída' : d.separacao.missoes.length ? 'Em andamento' : 'Não iniciada'}</Selo>}>
        {d.separacao.missoes.length ? (
          <div className="space-y-3">
            {d.separacao.missoes.map((m) => (
              <div key={m.numero}>
                <Linhas
                  linhas={[
                    ['Missão', `nº ${m.numero} · ${m.situacao}`],
                    ['Separado por', m.responsavel],
                    ['Início e fim', m.aceitaEm ? `${dataHora(m.aceitaEm)} → ${m.concluidaEm ? dataHora(m.concluidaEm) : 'em andamento'}` : null],
                    ['Volumes', m.volumes != null ? String(m.volumes) : null],
                    ['Área de expedição', [m.area, m.caixa ? `caixa ${m.caixa}` : ''].filter(Boolean).join(' · ')],
                    ['Conferido por', m.conferidoPor ? `${m.conferidoPor} · ${dataHora(m.conferidoEm)}` : null],
                    ['Faltas', m.faltas.length ? `${m.faltas.length} item(ns)` : 'Nenhuma'],
                  ]}
                />
                {m.faltas.length ? (
                  <ul className="mt-1 list-disc pl-5 text-sm text-amber-700 dark:text-amber-400">
                    {m.faltas.map((f, i) => (
                      <li key={i}>
                        {f.produto}: separado {qtd(f.separada)} de {qtd(f.pedida)}
                        {f.motivo ? ` (${f.motivo})` : ''}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>
            ))}
          </div>
        ) : d.separacao.concluidaEm ? (
          <Linhas linhas={[['Concluída em', dataHora(d.separacao.concluidaEm)], ['Por', d.separacao.concluidaPor]]} />
        ) : (
          <p className="text-sm text-muted-foreground">A separação deste pedido ainda não começou.</p>
        )}
      </CardPadrao>
    </div>
  )
}

export function ItensPedido({ d }: { d: DetalhePedidoVenda }) {
  const temSeparado = d.itens.some((i) => i.separado != null)
  const temDevolvido = d.itens.some((i) => i.devolvido > 0)
  return (
    <CardPadrao compacto titulo={`Itens (${d.itens.length})`}>
      <div className="overflow-x-auto">
        <table id="pedido-itens" className="w-full text-sm">
          <thead>
            <tr className="border-b text-left text-muted-foreground">
              <th className="p-2">Produto</th>
              <th className="p-2 text-right">Pedido</th>
              {temSeparado ? <th className="p-2 text-right">Separado</th> : null}
              {temDevolvido ? <th className="p-2 text-right">Devolvido</th> : null}
              <th className="p-2 text-right">Preço</th>
              <th className="p-2 text-right">Desc.</th>
              <th className="p-2 text-right">ST</th>
              <th className="p-2 text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {d.itens.map((item) => (
              <tr key={item.id} className="border-b">
                <td className="p-2">
                  <strong>{item.descricao}</strong>
                  <br />
                  <span className="text-xs text-muted-foreground">
                    {item.codigo}
                    {item.marca ? ` · ${item.marca}` : ''}
                  </span>
                </td>
                <td className="p-2 text-right">
                  {qtd(item.quantidade)} {item.unidade}
                </td>
                {temSeparado ? <td className="p-2 text-right">{item.separado != null ? qtd(item.separado) : '—'}</td> : null}
                {temDevolvido ? <td className="p-2 text-right">{item.devolvido > 0 ? qtd(item.devolvido) : '—'}</td> : null}
                <td className="p-2 text-right">{formatarMoeda(item.precoUnitario)}</td>
                <td className="p-2 text-right">{item.percentualDesconto}%</td>
                <td className="p-2 text-right">{formatarMoeda(item.valorSt)}</td>
                <td className="p-2 text-right">{formatarMoeda(item.total)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap justify-end gap-x-6 gap-y-1 border-t pt-3 text-sm">
        <span>Produtos: {formatarMoeda(d.totais.produtos)}</span>
        <span>Frete: {formatarMoeda(d.totais.frete)}</span>
        <span>ST (já no total): {formatarMoeda(d.totais.st)}</span>
        <strong className="text-base">Total: {formatarMoeda(d.totais.total)}</strong>
      </div>
    </CardPadrao>
  )
}

export function DevolucoesPedido({ d }: { d: DetalhePedidoVenda }) {
  return (
    <CardPadrao compacto titulo="Devoluções">
      {d.devolucoes.length ? (
        <ul className="space-y-2 text-sm">
          {d.devolucoes.map((v) => (
            <li key={v.id} className="flex flex-wrap justify-between gap-2 border-b pb-2 last:border-b-0 last:pb-0">
              <span>
                <strong>Devolução nº {v.numero}</strong> · {dataCivil(v.data)} · {v.situacao}
                {v.motivo ? ` · Motivo: ${v.motivo}` : ''}
              </span>
              <strong>{formatarMoeda(v.total)}</strong>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nenhuma devolução neste pedido.</p>
      )}
    </CardPadrao>
  )
}

export function HistoricoPedido({ d }: { d: DetalhePedidoVenda }) {
  return (
    <CardPadrao compacto titulo="Histórico do pedido">
      {d.historico.length ? (
        <ul id="pedido-historico" className="text-sm">
          {d.historico.map((h, i) => (
            <li key={i} className="grid grid-cols-[7.5rem_1fr] gap-3 border-b py-1.5 last:border-b-0">
              <time dateTime={h.em} className="text-muted-foreground">
                {dataHora(h.em)}
              </time>
              <span>{h.texto}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Sem registros.</p>
      )}
    </CardPadrao>
  )
}
