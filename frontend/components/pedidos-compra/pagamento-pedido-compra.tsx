'use client'

/**
 * Pagamento do pedido de compra: os prazos são digitados num campo só ("28 / 56 / 84") e as
 * parcelas aparecem calculadas ao lado. O crédito do fornecedor é aplicado com um clique.
 */
import { useEffect, useState } from 'react'
import { CampoNumeroCompra } from '@/components/pedidos-compra/campo-numero-compra'
import type { PrazoPagamento } from '@/components/pedidos-compra/bloco-pagamento-prazos'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampoBase, classesCampoCompacto } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import { distribuirParcelasIguais, parseValorParcela, somarParcelasManual, TOLERANCIA_PARCELAS } from '@/lib/parcelas-pagamento-pedido'
import { formatarMoeda } from '@/lib/pedido-compra-shared'
import { lerPrazosDigitados, MAXIMO_DE_PARCELAS, prazosDeDias, textoDosPrazos } from '@/lib/pedido-compra-tela'
import { calcularDiasEntreDatas, formatarDataBr } from '@/lib/prazos-pagamento'

type Credito = { id: string; saldo: number; origem: string | null }

type Props = {
  prazos: PrazoPagamento[]
  rateioParcelas: string
  dataFaturamento: string
  totalLiquido: number
  /** Prazos do cadastro do fornecedor (para o texto de ajuda e o botão de voltar a eles). */
  prazosDoFornecedor: number[]
  creditos: Credito[]
  creditoFornecedorId: string
  creditoAplicado: string
  saldoMaxCredito: number
  creditoValido: boolean
  avisoBaixaCredito: string
  somenteLeitura: boolean
  podeCadastrarCredito: boolean
  aoMudarPrazos: (prazos: PrazoPagamento[]) => void
  aoMudarRateio: (rateio: string) => void
  aoUsarCredito: (id: string) => void
  aoMudarCreditoAplicado: (valor: string) => void
  aoTirarCredito: () => void
  aoCadastrarCredito: () => void
}

export function PagamentoPedidoCompra({
  prazos,
  rateioParcelas,
  dataFaturamento,
  totalLiquido,
  prazosDoFornecedor,
  creditos,
  creditoFornecedorId,
  creditoAplicado,
  saldoMaxCredito,
  creditoValido,
  avisoBaixaCredito,
  somenteLeitura,
  podeCadastrarCredito,
  aoMudarPrazos,
  aoMudarRateio,
  aoUsarCredito,
  aoMudarCreditoAplicado,
  aoTirarCredito,
  aoCadastrarCredito,
}: Props) {
  const rateioIgual = rateioParcelas !== 'manual'
  const textoAtual = textoDosPrazos(prazos)
  const [digitando, setDigitando] = useState<string | null>(null)

  // Prazos trocados por fora (fornecedor escolhido, pedido copiado): o campo mostra o novo valor.
  useEffect(() => {
    setDigitando(null)
  }, [textoAtual])

  const comDias = prazos.filter((p) => String(p.dias ?? '').trim() !== '' || p.vencimento?.trim())
  const iguais = distribuirParcelasIguais(comDias.length, totalLiquido)
  const somaManual = somarParcelasManual(prazos)
  const somaDiverge = !rateioIgual && comDias.length > 0 && Math.abs(somaManual - totalLiquido) > TOLERANCIA_PARCELAS
  const temPrazoZero = comDias.some((p) => String(p.dias ?? '').trim() === '0')
  const textoFornecedor = prazosDoFornecedor.join(' / ')

  function aplicarPrazos(texto: string) {
    const dias = lerPrazosDigitados(texto)
    setDigitando(null)
    if (dias.join('/') === lerPrazosDigitados(textoAtual).join('/')) return
    aoMudarPrazos(prazosDeDias(dias, dataFaturamento))
  }

  function mudarVencimento(numero: number, vencimento: string) {
    aoMudarPrazos(prazos.map((p) => (p.numero === numero ? { ...p, vencimento, dias: calcularDiasEntreDatas(dataFaturamento, vencimento) } : p)))
  }

  function mudarValor(numero: number, valor: string) {
    aoMudarPrazos(prazos.map((p) => (p.numero === numero ? { ...p, valor } : p)))
  }

  const creditoUsado = creditos.find((c) => c.id === creditoFornecedorId)

  return (
    <div className="grid grid-cols-1 items-start gap-x-6 gap-y-4 lg:grid-cols-12">
      <div className="space-y-3 lg:col-span-4">
        <div className="space-y-1.5">
          <Label htmlFor="pedido-prazos-dias">Prazos em dias</Label>
          {somenteLeitura ? (
            <p id="pedido-prazos-dias" className="flex h-10 items-center text-sm">
              {textoAtual || 'Não informados'}
            </p>
          ) : (
            <input
              id="pedido-prazos-dias"
              name="prazos-dias"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="Ex.: 28 / 56 / 84"
              className={cn(classesCampoBase, 'h-10')}
              value={digitando ?? textoAtual}
              onChange={(evento) => setDigitando(evento.target.value.replace(/[^\d\s/,;.-]/g, ''))}
              onBlur={(evento) => aplicarPrazos(evento.target.value)}
              onKeyDown={(evento) => {
                if (evento.key !== 'Enter') return
                evento.preventDefault()
                aplicarPrazos(evento.currentTarget.value)
              }}
            />
          )}
          {!somenteLeitura ? (
            <p className="text-xs text-muted-foreground">
              Digite os dias separados por barra (até {MAXIMO_DE_PARCELAS} parcelas). As datas contam a partir do faturamento.
            </p>
          ) : null}
          {textoFornecedor && !somenteLeitura && textoFornecedor !== textoAtual ? (
            <p className="text-xs text-muted-foreground">
              Cadastro do fornecedor: {textoFornecedor}.{' '}
              <button type="button" name="usar-prazos-do-fornecedor" className="font-semibold text-primary hover:underline" onClick={() => aoMudarPrazos(prazosDeDias(prazosDoFornecedor, dataFaturamento))}>
                Usar estes prazos
              </button>
            </p>
          ) : null}
          {temPrazoZero ? (
            <p id="aviso-prazo-zero" role="status" className="rounded-md bg-amber-500/10 px-2 py-1.5 text-xs text-amber-800 dark:text-amber-300">
              Prazo de 0 dia: o pagamento é antes do faturamento. Depois da aprovação do pedido é gerada uma conta a pagar.
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <p id="rotulo-divisao-valor" className="text-sm font-medium leading-none">
            Divisão do valor
          </p>
          <div role="radiogroup" aria-labelledby="rotulo-divisao-valor" className="flex h-10 overflow-hidden rounded-md border border-input">
            {[
              { valor: 'igual', rotulo: 'Parcelas iguais' },
              { valor: 'manual', rotulo: 'Valores à mão' },
            ].map((opcao) => {
              const marcado = (opcao.valor === 'igual') === rateioIgual
              return (
                <button
                  key={opcao.valor}
                  type="button"
                  role="radio"
                  name={`divisao-${opcao.valor}`}
                  aria-checked={marcado}
                  disabled={somenteLeitura}
                  className={cn(
                    'flex-auto whitespace-nowrap border-r border-input px-3 text-sm font-medium last:border-r-0 disabled:cursor-not-allowed',
                    marcado ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent disabled:opacity-60'
                  )}
                  onClick={() => aoMudarRateio(opcao.valor)}
                >
                  {opcao.rotulo}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      <div className="min-w-0 lg:col-span-5">
        {comDias.length === 0 ? (
          <p className="rounded-md border border-dashed border-border px-3 py-5 text-center text-sm text-muted-foreground">
            As parcelas aparecem aqui quando os prazos forem informados.
          </p>
        ) : (
          <>
            <table className="w-full text-sm" aria-label="Parcelas do pedido">
              <thead>
                <tr className="border-b border-border text-left text-xs text-muted-foreground">
                  <th className="w-16 px-2 py-2 font-medium">Parcela</th>
                  <th className="w-14 px-2 py-2 font-medium">Dias</th>
                  <th className="px-2 py-2 font-medium">Vencimento</th>
                  <th className="px-2 py-2 text-right font-medium">Valor</th>
                </tr>
              </thead>
              <tbody>
                {comDias.map((prazo, posicao) => (
                  <tr key={prazo.numero} className="border-b border-border">
                    <td className="px-2 py-2 whitespace-nowrap">
                      {posicao + 1} de {comDias.length}
                    </td>
                    <td className="px-2 py-2 tabular-nums">{prazo.dias || '—'}</td>
                    <td className="px-2 py-1.5">
                      {somenteLeitura ? (
                        <span className="tabular-nums">{prazo.vencimento ? formatarDataBr(prazo.vencimento) : '—'}</span>
                      ) : (
                        <input
                          id={`vencimento-parcela-${posicao + 1}`}
                          name={`vencimento-parcela-${posicao + 1}`}
                          type="date"
                          aria-label={`Vencimento da parcela ${posicao + 1}`}
                          aria-invalid={!prazo.vencimento && !!dataFaturamento}
                          className={cn(classesCampoCompacto, 'h-9 w-40 max-w-full')}
                          value={prazo.vencimento}
                          onChange={(evento) => mudarVencimento(prazo.numero, evento.target.value)}
                        />
                      )}
                    </td>
                    <td className="px-2 py-1.5 text-right">
                      {rateioIgual || somenteLeitura ? (
                        <span className="tabular-nums">{formatarMoeda(rateioIgual ? iguais[posicao] ?? 0 : parseValorParcela(prazo.valor) ?? 0)}</span>
                      ) : (
                        <CampoNumeroCompra
                          id={`valor-parcela-${posicao + 1}`}
                              dinheiro
                          name={`valor-parcela-${posicao + 1}`}
                          aria-label={`Valor da parcela ${posicao + 1}`}
                          placeholder="0,00"
                          className={cn(classesCampoCompacto, 'ml-auto h-9 w-28 text-right tabular-nums')}
                          valor={String(prazo.valor ?? '')}
                          aoMudar={(valor) => mudarValor(prazo.numero, valor)}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {!dataFaturamento && !somenteLeitura ? (
              <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">Informe a data de faturamento para calcular os vencimentos.</p>
            ) : null}
            {!rateioIgual ? (
              <p id="soma-das-parcelas" role="status" className={cn('mt-2 text-xs tabular-nums', somaDiverge ? 'text-destructive' : 'text-muted-foreground')}>
                Soma das parcelas: {formatarMoeda(somaManual)} · Total do pedido: {formatarMoeda(totalLiquido)}
                {somaDiverge ? ` · diferença de ${formatarMoeda(Math.abs(somaManual - totalLiquido))}: ajuste as parcelas.` : ' · confere.'}
              </p>
            ) : null}
          </>
        )}
      </div>

      <div className="lg:col-span-3">
        <div className={cn('space-y-2 rounded-md border p-3 text-sm', creditoUsado ? 'border-emerald-500/40 bg-emerald-500/5' : 'border-border')}>
          <p className="font-medium">Crédito com este fornecedor</p>
          {creditos.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhum crédito com saldo.</p>
          ) : (
            <ul className="space-y-1.5">
              {creditos.map((credito, posicao) => {
                const usado = credito.id === creditoFornecedorId
                return (
                  <li key={credito.id} className="flex items-center justify-between gap-2">
                    <span className="min-w-0">
                      <strong className="tabular-nums">{formatarMoeda(credito.saldo)}</strong>
                      {usado ? <span className="ml-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">Em uso</span> : null}
                      <span className="block truncate text-xs text-muted-foreground">{credito.origem || 'Sem origem informada'}</span>
                    </span>
                    {!usado && !somenteLeitura ? (
                      <Button type="button" size="sm" variant="outline" name={`usar-credito-${posicao + 1}`} onClick={() => aoUsarCredito(credito.id)}>
                        Usar
                      </Button>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {creditoFornecedorId ? (
            <div className="space-y-1.5 border-t border-border pt-2">
              <Label htmlFor="pedido-credito-valor">Valor a usar (R$)</Label>
              <CampoNumeroCompra
                id="pedido-credito-valor"
                              dinheiro
                name="credito-valor"
                disabled={somenteLeitura}
                aria-invalid={!creditoValido}
                aria-describedby="ajuda-credito-pedido"
                placeholder={`Até ${formatarMoeda(saldoMaxCredito)}`}
                className={cn(classesCampoBase, 'h-9 text-right tabular-nums')}
                valor={creditoAplicado}
                aoMudar={aoMudarCreditoAplicado}
              />
              {!creditoValido ? <p className="text-xs text-destructive">O valor passa do saldo ({formatarMoeda(saldoMaxCredito)}) ou está zerado.</p> : null}
              <p id="ajuda-credito-pedido" className="text-xs text-muted-foreground">
                {avisoBaixaCredito}
              </p>
              {!somenteLeitura ? (
                <Button type="button" size="sm" variant="ghost" name="tirar-credito" className="-ml-2" onClick={aoTirarCredito}>
                  Não usar o crédito
                </Button>
              ) : null}
            </div>
          ) : null}
          {podeCadastrarCredito && !somenteLeitura ? (
            <Button type="button" size="sm" variant="outline" name="cadastrar-credito" className="w-full" onClick={aoCadastrarCredito}>
              Cadastrar crédito
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  )
}
