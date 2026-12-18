'use client'

import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { calcularRecebiveisCartao, rotuloCartao, tipoCartaoDaForma, type ConfigCartao } from '@/lib/financeiro/recebimento-cartao'
import {
  FORMAS_PAGAMENTO_UI,
  FORMA_CREDITO_CLIENTE,
  ROTULO_CREDITO_CLIENTE,
  type FormaParteUi,
} from '@/lib/receber-pagamento-desenvolvimento'
import { formatarMoeda } from '@/lib/receber-pagamento-orcamento'

export const MAXIMO_PARTES = 3

export type ParteTela = {
  forma: FormaParteUi
  valor: string
  cartaoId: string
  numeroParcelas: number
  valorRecebido: string
}

export function parteVazia(forma: FormaParteUi): ParteTela {
  return { forma, valor: '', cartaoId: '', numeroParcelas: 1, valorRecebido: '' }
}

export function lerReais(texto: string): number {
  const limpo = texto.trim().replace(/\s|R\$/g, '')
  if (!limpo) return NaN
  return Number(limpo.includes(',') ? limpo.replace(/\./g, '').replace(',', '.') : limpo)
}

const arred = (v: number) => Math.round(v * 100) / 100
const valorBr = (v: number) => v.toFixed(2).replace('.', ',')

/** Cartão da parte: o escolhido, ou o primeiro ativo do tipo. */
export function cartaoDaParte(parte: ParteTela, cartoes: ConfigCartao[]): ConfigCartao | null {
  const tipo = tipoCartaoDaForma(parte.forma)
  if (!tipo) return null
  const doTipo = cartoes.filter((c) => c.tipo === tipo && c.ativo !== false)
  return doTipo.find((c) => c.id === parte.cartaoId) ?? doTipo[0] ?? null
}

/** Confere na tela o que o servidor também confere; devolve os problemas escritos. */
export function conferirPartesNaTela(
  partes: ParteTela[],
  total: number,
  cartoes: ConfigCartao[],
  turnoAberto: boolean,
  hoje: string,
  /** Crédito do cliente disponível (devoluções). */
  creditoDisponivel = 0,
  /** Regra de custo da forma: texto da recusa se a forma/parcelas custa mais que a negociada. */
  recusaDaForma?: (forma: string, parcelas: number | null) => string
): { problemas: string[]; soma: number } {
  const problemas: string[] = []
  let soma = 0
  partes.forEach((p, i) => {
    const valor = lerReais(p.valor)
    if (!Number.isFinite(valor) || valor <= 0) {
      problemas.push(`Informe o valor da parte ${i + 1}.`)
      return
    }
    soma = arred(soma + valor)
    const maisCara = recusaDaForma?.(p.forma, p.forma === 'cartao_credito' ? p.numeroParcelas : null) ?? ''
    if (maisCara) problemas.push(`Parte ${i + 1}: ${maisCara}`)
    if (tipoCartaoDaForma(p.forma)) {
      const cartao = cartaoDaParte(p, cartoes)
      if (!cartao) problemas.push(`Parte ${i + 1}: nenhum cartão ${p.forma === 'cartao_debito' ? 'de débito' : 'de crédito'} ativo.`)
      else {
        const r = calcularRecebiveisCartao(cartao, valor, p.numeroParcelas, hoje)
        if ('erro' in r) problemas.push(`Parte ${i + 1}: ${r.erro}`)
      }
    }
    if (p.forma === 'dinheiro') {
      if (!turnoAberto) problemas.push('Abra o turno do caixa (no alto da tela) para receber em dinheiro.')
      const recebido = p.valorRecebido.trim() ? lerReais(p.valorRecebido) : valor
      if (!Number.isFinite(recebido) || recebido + 0.0001 < valor) problemas.push(`Parte ${i + 1}: o dinheiro recebido é menor que o valor da parte.`)
    }
  })
  for (const forma of ['dinheiro', 'pix', 'boleto'] as const) {
    if (partes.filter((p) => p.forma === forma).length > 1) {
      problemas.push(`Use ${forma === 'pix' ? 'o Pix' : forma === 'boleto' ? 'o boleto' : 'o dinheiro'} em uma parte só.`)
    }
  }
  const partesCredito = partes.filter((p) => p.forma === FORMA_CREDITO_CLIENTE)
  if (partesCredito.length > 1) problemas.push('Use o crédito do cliente em uma parte só.')
  const valorCredito = partesCredito.reduce((s, p) => s + (Number.isFinite(lerReais(p.valor)) ? lerReais(p.valor) : 0), 0)
  if (valorCredito > creditoDisponivel + 0.005) {
    problemas.push(`O cliente tem ${formatarMoeda(creditoDisponivel)} de crédito; a parte em crédito passa disso.`)
  }
  const falta = arred(total - soma)
  if (Math.abs(falta) > 0.005 && !problemas.some((t) => t.startsWith('Informe o valor'))) {
    problemas.push(falta > 0 ? `Faltam ${formatarMoeda(falta)} para fechar o total.` : `As formas passam ${formatarMoeda(-falta)} do total.`)
  }
  return { problemas, soma }
}

export function PagamentoDividido({
  partes,
  aoMudar,
  total,
  cartoes,
  parcelasMaximas,
  hoje,
  creditoDisponivel = 0,
}: {
  partes: ParteTela[]
  aoMudar: (partes: ParteTela[]) => void
  total: number
  cartoes: ConfigCartao[]
  /** Máximo de parcelas no crédito da condição do orçamento (0 = sem limite). */
  parcelasMaximas: number
  hoje: string
  /** Crédito do cliente disponível: com saldo, aparece a forma "Crédito do cliente". */
  creditoDisponivel?: number
}) {
  const soma = arred(partes.reduce((s, p) => s + (Number.isFinite(lerReais(p.valor)) ? lerReais(p.valor) : 0), 0))
  const falta = arred(total - soma)

  function mudar(i: number, patch: Partial<ParteTela>) {
    aoMudar(partes.map((p, j) => (j === i ? { ...p, ...patch } : p)))
  }

  function usarRestante(i: number) {
    const outras = arred(partes.reduce((s, p, j) => (j === i ? s : s + (Number.isFinite(lerReais(p.valor)) ? lerReais(p.valor) : 0)), 0))
    const resto = arred(total - outras)
    if (resto > 0) mudar(i, { valor: valorBr(resto) })
  }

  return (
    <div className="mt-3 space-y-3">
      {partes.map((parte, i) => {
        const n = i + 1
        const tipo = tipoCartaoDaForma(parte.forma)
        const doTipo = tipo ? cartoes.filter((c) => c.tipo === tipo && c.ativo !== false) : []
        const cartao = cartaoDaParte(parte, cartoes)
        const valor = lerReais(parte.valor)
        // Com condição, as parcelas vêm dela (1x até o máximo), não da bandeira; sem condição
        // (orçamento antigo), das taxas cadastradas no cartão.
        const parcelasDoCartao =
          parte.forma !== 'cartao_credito' || !cartao
            ? []
            : parcelasMaximas
              ? Array.from({ length: parcelasMaximas }, (_, k) => k + 1)
              : cartao.taxas
                  .map((t) => t.numeroParcelas)
                  .filter((x) => cartao.permitirParcelamento || x === 1)
                  .sort((a, b) => a - b)
        const previa = cartao && Number.isFinite(valor) && valor > 0 ? calcularRecebiveisCartao(cartao, valor, parte.numeroParcelas, hoje) : null
        const recebido = parte.valorRecebido.trim() ? lerReais(parte.valorRecebido) : NaN
        return (
          <fieldset key={i} className="rounded-md border border-border p-3">
            <legend className="px-1 text-sm font-medium">Parte {n}</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <label htmlFor={`parte-${n}-forma`} className="text-sm font-medium">
                  Forma da parte {n}
                </label>
                <select
                  id={`parte-${n}-forma`}
                  name={`parte-${n}-forma`}
                  className={classesCampo}
                  value={parte.forma}
                  onChange={(e) => mudar(i, { forma: e.target.value as FormaParteUi, cartaoId: '', numeroParcelas: 1 })}
                >
                  {FORMAS_PAGAMENTO_UI.map((f) => (
                    <option key={f.valor} value={f.valor}>
                      {f.rotulo}
                    </option>
                  ))}
                  {creditoDisponivel > 0 || parte.forma === FORMA_CREDITO_CLIENTE ? (
                    <option value={FORMA_CREDITO_CLIENTE}>
                      {ROTULO_CREDITO_CLIENTE} (disponível {formatarMoeda(creditoDisponivel)})
                    </option>
                  ) : null}
                </select>
              </div>
              <div className="space-y-1">
                <label htmlFor={`parte-${n}-valor`} className="text-sm font-medium">
                  Valor da parte {n} (R$)
                </label>
                <div className="flex gap-2">
                  <input
                    id={`parte-${n}-valor`}
                    name={`parte-${n}-valor`}
                    inputMode="decimal"
                    className={classesCampo}
                    value={parte.valor}
                    onChange={(e) => mudar(i, { valor: e.target.value })}
                    placeholder="0,00"
                  />
                  <Button type="button" variant="outline" size="sm" className="shrink-0" onClick={() => usarRestante(i)}>
                    Usar o que falta
                  </Button>
                </div>
              </div>
              {tipo && doTipo.length ? (
                <div className="space-y-1">
                  <label htmlFor={`parte-${n}-cartao`} className="text-sm font-medium">
                    Cartão da parte {n}
                  </label>
                  <select
                    id={`parte-${n}-cartao`}
                    name={`parte-${n}-cartao`}
                    className={classesCampo}
                    value={cartao?.id ?? ''}
                    onChange={(e) => mudar(i, { cartaoId: e.target.value, numeroParcelas: 1 })}
                  >
                    {doTipo.map((c) => (
                      <option key={c.id} value={c.id}>
                        {rotuloCartao(c)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {parcelasDoCartao.length ? (
                <div className="space-y-1">
                  <label htmlFor={`parte-${n}-parcelas`} className="text-sm font-medium">
                    Parcelas da parte {n}
                  </label>
                  <select
                    id={`parte-${n}-parcelas`}
                    name={`parte-${n}-parcelas`}
                    className={classesCampo}
                    value={String(parte.numeroParcelas)}
                    onChange={(e) => mudar(i, { numeroParcelas: Number(e.target.value) })}
                  >
                    {parcelasDoCartao.map((x) => (
                      <option key={x} value={String(x)}>
                        {x}x{Number.isFinite(valor) && valor > 0 ? ` de ${formatarMoeda(arred(valor / x))}` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
              {parte.forma === 'dinheiro' ? (
                <div className="space-y-1">
                  <label htmlFor={`parte-${n}-recebido`} className="text-sm font-medium">
                    Dinheiro recebido na parte {n} (R$)
                  </label>
                  <input
                    id={`parte-${n}-recebido`}
                    name={`parte-${n}-recebido`}
                    inputMode="decimal"
                    className={classesCampo}
                    value={parte.valorRecebido}
                    onChange={(e) => mudar(i, { valorRecebido: e.target.value })}
                    placeholder="igual ao valor da parte"
                  />
                  {Number.isFinite(recebido) && Number.isFinite(valor) && recebido > valor ? (
                    <p className="text-sm text-muted-foreground">Troco: {formatarMoeda(arred(recebido - valor))}</p>
                  ) : null}
                </div>
              ) : null}
            </div>
            {previa && !('erro' in previa) ? (
              <p className="mt-2 text-sm text-muted-foreground" role="status">
                Retenção: {formatarMoeda(previa.totalRetido)}; a adquirente paga {formatarMoeda(previa.totalLiquido)} (
                {previa.parcelas.map((p) => `${p.vencimento.split('-').reverse().join('/')} ${formatarMoeda(p.valorLiquido)}`).join('; ')}).
                {previa.aviso ? <span className="mt-1 block text-amber-700 dark:text-amber-400">Atenção: {previa.aviso}</span> : null}
              </p>
            ) : null}
            {partes.length > 2 ? (
              <Button type="button" variant="outline" size="sm" className="mt-2" onClick={() => aoMudar(partes.filter((_, j) => j !== i))}>
                Remover parte {n}
              </Button>
            ) : null}
          </fieldset>
        )
      })}
      <div className="flex flex-wrap items-center gap-3">
        {partes.length < MAXIMO_PARTES ? (
          <Button type="button" variant="outline" size="sm" onClick={() => aoMudar([...partes, parteVazia('pix')])}>
            Adicionar forma
          </Button>
        ) : null}
        <p className="text-sm" role="status">
          Soma das formas: {formatarMoeda(soma)} de {formatarMoeda(total)}
          {Math.abs(falta) <= 0.005 ? ' (fechou).' : falta > 0 ? ` (faltam ${formatarMoeda(falta)}).` : ` (passou ${formatarMoeda(-falta)}).`}
        </p>
      </div>
    </div>
  )
}
