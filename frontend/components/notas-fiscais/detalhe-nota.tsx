'use client'

/** Espelho da nota fiscal (dados, itens com impostos e totais) para conferir ou imprimir. */
import { formatarMoeda } from '@/lib/rh/folha'
import { dataBr } from '@/components/pessoas/comum'
import { rotuloSefaz, type NotaFiscal, type ParticipanteNota } from '@/lib/notas-fiscais'

const pct = (n: number) => `${n.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}%`
const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

function Bloco({ titulo, p }: { titulo: string; p: ParticipanteNota }) {
  return (
    <div className="rounded-md border border-border p-2 text-sm">
      <p className="text-xs font-semibold uppercase text-muted-foreground">{titulo}</p>
      <p className="font-medium">{p.nome || '—'}</p>
      <p>
        CPF/CNPJ: {p.documento || '—'}
        {p.ie ? ` · IE: ${p.ie}` : ''}
      </p>
      <p className="text-muted-foreground">{[p.endereco, p.cidade, p.uf].filter(Boolean).join(' · ') || '—'}</p>
    </div>
  )
}

export function DetalheNota({ nota }: { nota: NotaFiscal }) {
  const t = nota.totais
  // A situação de verdade na SEFAZ: esta tela também é impressa.
  const naSefaz = nota.sefaz ? `SEFAZ: ${rotuloSefaz(nota.sefaz)}${nota.sefaz.ambiente === 'homologacao' ? ' (homologação, sem valor fiscal)' : ''}` : 'não transmitida à SEFAZ'
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
        <span>
          <strong>Nota nº {nota.numero}</strong> · série {nota.serie}
        </span>
        <span>{nota.tipo === 'saida' ? 'Saída' : 'Entrada'}</span>
        <span>Emissão: {dataBr(nota.dataEmissao)}</span>
        <span>
          {nota.naturezaRotulo} · CFOP {nota.cfop}
        </span>
        <span className={nota.status === 'cancelada' ? 'font-semibold text-destructive' : 'font-semibold text-emerald-700'}>
          {nota.status === 'cancelada' ? 'CANCELADA' : `Gerada — ${naSefaz}`}
        </span>
      </div>
      {nota.sefaz?.chave && <p className="break-all text-sm">Chave de acesso: {nota.sefaz.chave}</p>}
      {nota.status === 'cancelada' && nota.motivoCancelamento && (
        <p className="text-sm text-destructive">Motivo do cancelamento: {nota.motivoCancelamento}</p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <Bloco titulo={nota.tipo === 'saida' ? 'Emitente' : 'Destinatário (nós)'} p={nota.emitente} />
        <Bloco titulo={nota.tipo === 'saida' ? 'Destinatário' : 'Remetente'} p={nota.destinatario} />
      </div>
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[900px] text-sm">
          <caption className="sr-only">Itens da nota</caption>
          <thead>
            <tr className="border-b border-border bg-muted/50 text-left">
              <th className="px-2 py-2 font-medium">#</th>
              <th className="px-2 py-2 font-medium">Produto</th>
              <th className="px-2 py-2 font-medium">NCM</th>
              <th className="px-2 py-2 font-medium">CFOP</th>
              <th className="px-2 py-2 text-right font-medium">Qtd.</th>
              <th className="px-2 py-2 text-right font-medium">Valor unit.</th>
              <th className="px-2 py-2 text-right font-medium">Total</th>
              <th className="px-2 py-2 text-right font-medium">ICMS</th>
              <th className="px-2 py-2 text-right font-medium">PIS</th>
              <th className="px-2 py-2 text-right font-medium">COFINS</th>
            </tr>
          </thead>
          <tbody>
            {nota.itens.map((i) => (
              <tr key={i.numeroItem} className="border-b border-border last:border-0">
                <td className="px-2 py-1.5">{i.numeroItem}</td>
                <td className="px-2 py-1.5">
                  {i.descricao}
                  {i.codigo && <span className="block text-xs text-muted-foreground">Cód. {i.codigo}</span>}
                </td>
                <td className="px-2 py-1.5">
                  {i.ncm}
                  {i.cstIcms && (
                    <span className="block text-xs text-muted-foreground">
                      CST ICMS {i.cstIcms} · PIS/COFINS {i.cstPisCofins}
                    </span>
                  )}
                </td>
                <td className="px-2 py-1.5">{i.cfop}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {qtd(i.quantidade)} {i.unidade}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatarMoeda(i.valorUnitario)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatarMoeda(i.valorTotal)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">
                  {formatarMoeda(i.valorIcms)}
                  <span className="block text-xs text-muted-foreground">
                    {pct(i.aliquotaIcms)}
                    {i.baseIcms != null && i.baseIcms < i.valorTotal && i.baseIcms > 0 ? ` · base ${formatarMoeda(i.baseIcms)}` : ''}
                  </span>
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatarMoeda(i.valorPis)}</td>
                <td className="px-2 py-1.5 text-right tabular-nums">{formatarMoeda(i.valorCofins)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">Produtos</dt>
          <dd className="tabular-nums">{formatarMoeda(t.valorProdutos)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Frete</dt>
          <dd className="tabular-nums">{formatarMoeda(t.valorFrete)}</dd>
        </div>
        {t.valorOutrasDespesas ? (
          <div>
            <dt className="text-xs text-muted-foreground">Outras despesas (inclui ST)</dt>
            <dd className="tabular-nums">{formatarMoeda(t.valorOutrasDespesas)}</dd>
          </div>
        ) : null}
        {t.valorIpiDevolvido ? (
          <div>
            <dt className="text-xs text-muted-foreground">IPI devolvido</dt>
            <dd className="tabular-nums">{formatarMoeda(t.valorIpiDevolvido)}</dd>
          </div>
        ) : null}
        <div>
          <dt className="text-xs text-muted-foreground">Base ICMS / ICMS</dt>
          <dd className="tabular-nums">
            {formatarMoeda(t.baseIcms)} / {formatarMoeda(t.valorIcms)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">PIS / COFINS</dt>
          <dd className="tabular-nums">
            {formatarMoeda(t.valorPis)} / {formatarMoeda(t.valorCofins)}
          </dd>
        </div>
        <div className="sm:col-span-4">
          <dt className="text-xs text-muted-foreground">Valor total da nota</dt>
          <dd className="text-base font-semibold tabular-nums">{formatarMoeda(t.valorNota)}</dd>
        </div>
      </dl>
      {nota.informacoesComplementares && (
        <p className="text-sm">
          <span className="text-muted-foreground">Informações complementares: </span>
          {nota.informacoesComplementares}
        </p>
      )}
    </div>
  )
}
