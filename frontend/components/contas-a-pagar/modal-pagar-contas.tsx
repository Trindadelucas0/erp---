'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoCompacto } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import { type ContaPagarLista, formatarDataBr, formatarMoedaBr, saldoDaConta } from '@/lib/contas-a-pagar'
import { type ContaEmpresaLista, rotuloOpcaoContaEmpresa } from '@/lib/contas-empresa'

type Linha = { principal: string; juros: string; multa: string; desconto: string }

type Props = {
  aberto: boolean
  contas: ContaPagarLista[]
  contasEmpresa: ContaEmpresaLista[]
  contaEmpresaId: string
  pagoEm: string
  aoMudarContaEmpresa: (id: string) => void
  aoMudarPagoEm: (data: string) => void
  aoFechar: () => void
  /** Pagamento gravado: quantas contas e quanto saiu. */
  aoPagar: (quantidade: number, total: number) => void
}

const paraNumero = (texto: string) => {
  const n = Number(texto.trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const paraTexto = (valor: number) => valor.toFixed(2).replace('.', ',')
const centavos = (v: number) => Math.round(v * 100)

/** Conferência antes de pagar: valor de cada conta, com juros, multa e desconto, e de onde sai o dinheiro. */
export function ModalPagarContas({ aberto, contas, contasEmpresa, contaEmpresaId, pagoEm, aoMudarContaEmpresa, aoMudarPagoEm, aoFechar, aoPagar }: Props) {
  const [linhas, setLinhas] = useState<Record<string, Linha>>({})
  const [erro, setErro] = useState<string | null>(null)
  const [pagando, setPagando] = useState(false)

  const chave = contas.map((c) => c.id).join('|')
  useEffect(() => {
    if (!aberto) return
    setErro(null)
    setLinhas(Object.fromEntries(contas.map((c) => [c.id, { principal: paraTexto(saldoDaConta(c)), juros: '0,00', multa: '0,00', desconto: '0,00' }])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, chave])

  const totais = useMemo(() => {
    let principal = 0, juros = 0, multa = 0, desconto = 0
    for (const c of contas) {
      const l = linhas[c.id]
      if (!l) continue
      principal += centavos(paraNumero(l.principal))
      juros += centavos(paraNumero(l.juros))
      multa += centavos(paraNumero(l.multa))
      desconto += centavos(paraNumero(l.desconto))
    }
    return { principal: principal / 100, acrescimos: (juros + multa) / 100, desconto: desconto / 100, total: (principal + juros + multa - desconto) / 100 }
  }, [contas, linhas])

  function mudar(id: string, campo: keyof Linha, valor: string) {
    setLinhas((atual) => ({ ...atual, [id]: { ...atual[id], [campo]: valor } }))
  }

  async function confirmar() {
    for (const c of contas) {
      const l = linhas[c.id]
      const nome = c.codigoExibicao ?? c.codigo
      const principal = paraNumero(l?.principal ?? '')
      if (principal <= 0) return setErro(`Informe o valor a pagar da conta ${nome}.`)
      if (principal > saldoDaConta(c) + 0.009) return setErro(`O valor da conta ${nome} passa do saldo (${formatarMoedaBr(saldoDaConta(c))}).`)
      if (paraNumero(l.juros) < 0 || paraNumero(l.multa) < 0 || paraNumero(l.desconto) < 0) return setErro(`Juros, multa e desconto da conta ${nome} não podem ser negativos.`)
      if (paraNumero(l.desconto) > principal + paraNumero(l.juros) + paraNumero(l.multa) + 0.004) return setErro(`O desconto da conta ${nome} passa do valor do pagamento.`)
    }
    if (!contaEmpresaId) return setErro('Escolha de qual conta sai o dinheiro.')
    if (!pagoEm) return setErro('Informe a data do pagamento.')
    setPagando(true)
    setErro(null)
    try {
      await clienteHttp.post('/contas-a-pagar/baixas', {
        contaId: contaEmpresaId,
        pagoEm,
        itens: contas.map((c) => ({
          parcelaId: c.id,
          valorPrincipal: paraNumero(linhas[c.id].principal),
          valorJuros: paraNumero(linhas[c.id].juros),
          valorMulta: paraNumero(linhas[c.id].multa),
          valorDesconto: paraNumero(linhas[c.id].desconto),
        })),
      })
      aoPagar(contas.length, totais.total)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível registrar o pagamento.'))
    } finally {
      setPagando(false)
    }
  }

  const n = contas.length
  const campoValor = cn(classesCampoCompacto, 'w-[5.5rem] text-right font-mono tabular-nums')

  return (
    <Modal
      aberto={aberto}
      aoFechar={() => { if (!pagando) aoFechar() }}
      titulo={n === 1 ? 'Pagar conta' : `Pagar ${n} contas`}
      descricao="Confira os valores. Para pagar só uma parte, diminua o valor a pagar; juros e multa somam, desconto diminui."
      largura="4xl"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={pagando}>Cancelar</Button>
          <Button type="button" name="confirmar-pagamento" onClick={() => void confirmar()} disabled={pagando || n === 0}>
            {pagando ? 'Pagando…' : `Confirmar pagamento de ${formatarMoedaBr(totais.total)}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="pagamento-conta-saida"><span>Sai de qual conta<span className="ml-0.5 text-destructive">*</span></span></Label>
            <select id="pagamento-conta-saida" name="pagamento-conta-saida" className={classesCampo} value={contaEmpresaId} onChange={(e) => aoMudarContaEmpresa(e.target.value)} disabled={pagando || contasEmpresa.length === 0}>
              <option value="">Selecione a conta</option>
              {contasEmpresa.map((c) => <option key={c.id} value={c.id}>{rotuloOpcaoContaEmpresa(c)}</option>)}
            </select>
            {contasEmpresa.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhuma conta bancária ou caixa ativo. <Link href="/contas" className="text-primary underline-offset-2 hover:underline">Cadastre em Contas</Link>.</p>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="pagamento-data"><span>Data do pagamento<span className="ml-0.5 text-destructive">*</span></span></Label>
            <input id="pagamento-data" name="pagamento-data" type="date" className={classesCampo} value={pagoEm} onChange={(e) => aoMudarPagoEm(e.target.value)} disabled={pagando} />
          </div>
        </div>

        <div className="rounded-lg border border-border/70">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border/70">
                <th className="w-full px-3 py-2 font-medium">Conta</th>
                <th className="px-2 py-2 text-right font-medium whitespace-nowrap">Saldo</th>
                <th className="px-1.5 py-2 text-right font-medium whitespace-nowrap">Valor a pagar</th>
                <th className="px-1.5 py-2 text-right font-medium">Juros</th>
                <th className="px-1.5 py-2 text-right font-medium">Multa</th>
                <th className="px-1.5 py-2 pr-3 text-right font-medium">Desconto</th>
              </tr>
            </thead>
            <tbody>
              {contas.map((c) => {
                const l = linhas[c.id] ?? { principal: '', juros: '', multa: '', desconto: '' }
                const nome = c.codigoExibicao ?? c.codigo
                return (
                  <tr key={c.id} className="border-b border-border/70 last:border-b-0">
                    <td className="w-full max-w-0 min-w-[9rem] px-3 py-2">
                      <span className="block truncate font-medium" title={c.pessoa?.nome ?? ''}>{c.pessoa?.nome ?? 'Sem fornecedor'}</span>
                      <span className="block truncate text-xs text-muted-foreground">{nome} · vence {formatarDataBr(c.vencimento)}</span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatarMoedaBr(saldoDaConta(c))}</td>
                    {(['principal', 'juros', 'multa', 'desconto'] as const).map((campo) => (
                      <td key={campo} className={cn('px-1.5 py-2 text-right', campo === 'desconto' && 'pr-3')}>
                        <input
                          name={`pagamento-${campo}`}
                          aria-label={`${campo === 'principal' ? 'Valor a pagar' : campo[0].toUpperCase() + campo.slice(1)} da conta ${nome}`}
                          inputMode="decimal"
                          className={campoValor}
                          value={l[campo]}
                          disabled={pagando}
                          onChange={(e) => mudar(c.id, campo, e.target.value)}
                          onFocus={(e) => e.target.select()}
                        />
                      </td>
                    ))}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <dl className="ml-auto grid max-w-xs grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted-foreground">Valor das contas</dt><dd className="text-right font-mono tabular-nums">{formatarMoedaBr(totais.principal)}</dd>
          <dt className="text-muted-foreground">Juros e multa</dt><dd className="text-right font-mono tabular-nums">{formatarMoedaBr(totais.acrescimos)}</dd>
          <dt className="text-muted-foreground">Desconto</dt><dd className="text-right font-mono tabular-nums">− {formatarMoedaBr(totais.desconto)}</dd>
          <dt className="border-t border-border/70 pt-1.5 font-medium">Sai da conta</dt><dd className="border-t border-border/70 pt-1.5 text-right font-mono text-base font-medium tabular-nums">{formatarMoedaBr(totais.total)}</dd>
        </dl>

        {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}
      </div>
    </Modal>
  )
}
