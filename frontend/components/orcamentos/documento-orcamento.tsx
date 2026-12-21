import type { DocumentoOrcamento as Dados } from '@/lib/orcamento-documento'
import { formatarDataCivil, formatarQuantidade } from '@/lib/orcamento-layout'
import { formatarMoeda } from '@/lib/pedido-compra-shared'

/**
 * Orçamento no formato de folha A4 (fundo branco, texto escuro), igual na impressão
 * e na página que o cliente abre pelo link. Não usa as cores do tema escuro.
 */
export function DocumentoOrcamento({ dados }: { dados: Dados }) {
  const linhasTotais: Array<[string, number]> = [
    ['Subtotal dos produtos', dados.subtotal],
    ...(dados.descontoTotal > 0 ? ([['Desconto', -dados.descontoTotal]] as Array<[string, number]>) : []),
    ...(dados.frete > 0 ? ([['Frete', dados.frete]] as Array<[string, number]>) : []),
    ...(dados.outrasDespesas > 0 ? ([['Outras despesas', dados.outrasDespesas]] as Array<[string, number]>) : []),
    ...(dados.totalSt > 0 ? ([['Substituição tributária (ST)', dados.totalSt]] as Array<[string, number]>) : []),
  ]
  const algumDesconto = dados.itens.some((i) => i.percentualDesconto > 0)

  return (
    <article className="documento-orcamento mx-auto w-full max-w-[210mm] bg-white p-8 text-[13px] leading-snug text-neutral-900 max-sm:p-4 max-sm:wrap-anywhere print:max-w-none print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-neutral-900 pb-4">
        <div className="min-w-0">
          <p className="text-xl font-bold">{dados.empresa.nome || 'Orçamento'}</p>
          {dados.empresa.cnpj ? <p className="text-neutral-600">CNPJ {dados.empresa.cnpj}</p> : null}
          {dados.empresa.endereco ? <p className="text-neutral-600">{dados.empresa.endereco}</p> : null}
          <p className="text-neutral-600">{[dados.empresa.telefone, dados.empresa.email].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="text-right max-sm:text-left">
          <h1 className="text-2xl font-bold tracking-tight">Orçamento nº {dados.numero}</h1>
          <p>Data: {formatarDataCivil(dados.data)}</p>
          {dados.validade ? <p className="font-semibold">Válido até {formatarDataCivil(dados.validade)}</p> : null}
        </div>
      </header>

      <section className="grid gap-4 border-b border-neutral-300 py-4 sm:grid-cols-2 print:grid-cols-2" aria-label="Cliente e condições">
        <div>
          <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Cliente</h2>
          <p className="font-semibold">{dados.cliente.nome || '—'}</p>
          {dados.cliente.documento ? <p>{dados.cliente.documento}</p> : null}
          {dados.cliente.contato ? <p>Contato: {dados.cliente.contato}</p> : null}
          <p>{[dados.cliente.telefone, dados.cliente.email].filter(Boolean).join(' · ')}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 self-start">
          <dt className="text-neutral-500">Pagamento</dt>
          <dd className="font-medium">{dados.condicaoPagamento}</dd>
          <dt className="text-neutral-500">Entrega</dt>
          <dd className="font-medium">{dados.tipoEntrega || '—'}</dd>
          {dados.entregaAgendada ? (
            <>
              <dt className="text-neutral-500">Data da entrega</dt>
              <dd className="font-medium">{dados.entregaAgendada}</dd>
            </>
          ) : null}
          {dados.enderecoEntrega ? (
            <>
              <dt className="text-neutral-500">Endereço</dt>
              <dd>{dados.enderecoEntrega}</dd>
            </>
          ) : null}
          {dados.vendedor ? (
            <>
              <dt className="text-neutral-500">Vendedor</dt>
              <dd>{dados.vendedor}</dd>
            </>
          ) : null}
        </dl>
      </section>

      <table className="mt-4 w-full border-collapse">
        <caption className="sr-only">Itens do orçamento</caption>
        <thead>
          <tr className="border-b-2 border-neutral-900 text-left text-[11px] uppercase tracking-wide text-neutral-600">
            <th className="py-1.5 pr-2 font-semibold">Código</th>
            <th className="py-1.5 pr-2 font-semibold">Produto</th>
            <th className="py-1.5 pr-2 text-right font-semibold">Qtd.</th>
            <th className="py-1.5 pr-2 text-right font-semibold">Preço unit.</th>
            {algumDesconto ? <th className="py-1.5 pr-2 text-right font-semibold">Desc.</th> : null}
            <th className="py-1.5 text-right font-semibold">Total</th>
          </tr>
        </thead>
        <tbody>
          {dados.itens.map((item, indice) => (
            <tr key={`${item.codigo}-${indice}`} className="break-inside-avoid border-b border-neutral-200 align-top">
              <td className="py-1.5 pr-2 tabular-nums text-neutral-600">{item.codigo || '—'}</td>
              <td className="py-1.5 pr-2">
                <span className="font-medium">{item.descricao}</span>
                {item.marca ? <span className="text-neutral-500"> · {item.marca}</span> : null}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                {Number.isInteger(item.quantidade) ? item.quantidade.toLocaleString('pt-BR') : formatarQuantidade(item.quantidade)}{' '}
                {item.unidade}
              </td>
              <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">{formatarMoeda(item.precoUnitario)}</td>
              {algumDesconto ? (
                <td className="whitespace-nowrap py-1.5 pr-2 text-right tabular-nums">
                  {item.percentualDesconto > 0 ? `${item.percentualDesconto.toLocaleString('pt-BR')}%` : '—'}
                </td>
              ) : null}
              <td className="whitespace-nowrap py-1.5 text-right font-medium tabular-nums">{formatarMoeda(item.total)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <section className="mt-4 flex justify-end break-inside-avoid" aria-label="Totais">
        <dl className="grid min-w-64 grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          {linhasTotais.map(([rotulo, valor]) => (
            <div key={rotulo} className="contents">
              <dt className="text-neutral-600">{rotulo}</dt>
              <dd className="text-right tabular-nums">{formatarMoeda(valor)}</dd>
            </div>
          ))}
          <dt className="border-t-2 border-neutral-900 pt-1 text-base font-bold">Total</dt>
          <dd className="border-t-2 border-neutral-900 pt-1 text-right text-base font-bold tabular-nums">{formatarMoeda(dados.total)}</dd>
        </dl>
      </section>

      {dados.mensagem ? (
        <section className="mt-6 break-inside-avoid rounded border border-neutral-300 p-3" aria-label="Mensagem">
          <h2 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Observações</h2>
          <p className="whitespace-pre-line">{dados.mensagem}</p>
        </section>
      ) : null}

      <footer className="mt-8 border-t border-neutral-300 pt-2 text-center text-[11px] text-neutral-500">
        Orçamento sujeito à disponibilidade de estoque{dados.validade ? ` e válido até ${formatarDataCivil(dados.validade)}` : ''}.
      </footer>
    </article>
  )
}
