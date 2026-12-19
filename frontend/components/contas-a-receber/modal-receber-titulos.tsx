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
import { saldoDaConta } from '@/lib/contas-a-pagar'
import { type ContaReceberLista, formatarDataBr, formatarMoedaBr, nomeDoPagador, repartirDesconto, totaisDoRepasse } from '@/lib/contas-a-receber'
import { type ContaEmpresaLista, rotuloOpcaoContaEmpresa } from '@/lib/contas-empresa'

type Linha = { principal: string; juros: string; multa: string; desconto: string }

type Props = {
  aberto: boolean
  titulos: ContaReceberLista[]
  contasEmpresa: ContaEmpresaLista[]
  contaEmpresaId: string
  pagoEm: string
  aoMudarContaEmpresa: (id: string) => void
  aoMudarPagoEm: (data: string) => void
  aoFechar: () => void
  /** Recebimento gravado: quantos títulos e quanto entrou. */
  aoReceber: (quantidade: number, total: number) => void
}

const paraNumero = (texto: string) => {
  const n = Number(texto.trim().replace(/\./g, '').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const paraTexto = (valor: number) => valor.toFixed(2).replace('.', ',')
const centavos = (v: number) => Math.round(v * 100)

/**
 * Conferência antes de receber: valor de cada título, com juros, multa e desconto, e em qual
 * conta o dinheiro entra. Quando todos são de cartão, basta informar o que o banco creditou:
 * a diferença para o previsto vira desconto (taxa a mais da adquirente).
 */
export function ModalReceberTitulos({ aberto, titulos, contasEmpresa, contaEmpresaId, pagoEm, aoMudarContaEmpresa, aoMudarPagoEm, aoFechar, aoReceber }: Props) {
  const [linhas, setLinhas] = useState<Record<string, Linha>>({})
  const [creditado, setCreditado] = useState('')
  const [avisoRepasse, setAvisoRepasse] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [recebendo, setRecebendo] = useState(false)

  const soCartao = titulos.length > 0 && titulos.every((c) => !!c.cartao)
  const previsto = useMemo(() => totaisDoRepasse(titulos), [titulos])
  const chave = titulos.map((c) => c.id).join('|')

  useEffect(() => {
    if (!aberto) return
    setErro(null)
    setAvisoRepasse(null)
    setCreditado(soCartao ? paraTexto(previsto.liquido) : '')
    setLinhas(Object.fromEntries(titulos.map((c) => [c.id, { principal: paraTexto(saldoDaConta(c)), juros: '0,00', multa: '0,00', desconto: '0,00' }])))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aberto, chave])

  const totais = useMemo(() => {
    let principal = 0, juros = 0, multa = 0, desconto = 0
    for (const c of titulos) {
      const l = linhas[c.id]
      if (!l) continue
      principal += centavos(paraNumero(l.principal))
      juros += centavos(paraNumero(l.juros))
      multa += centavos(paraNumero(l.multa))
      desconto += centavos(paraNumero(l.desconto))
    }
    return { principal: principal / 100, acrescimos: (juros + multa) / 100, desconto: desconto / 100, total: (principal + juros + multa - desconto) / 100 }
  }, [titulos, linhas])

  function mudar(id: string, campo: keyof Linha, valor: string) {
    setLinhas((atual) => ({ ...atual, [id]: { ...atual[id], [campo]: valor } }))
  }

  /** O banco creditou menos que o previsto: a diferença é repartida em desconto entre as parcelas. */
  function aoMudarCreditado(texto: string) {
    setCreditado(texto)
    const valor = paraNumero(texto)
    if (!texto.trim() || valor <= 0) return setAvisoRepasse(null)
    const principais = titulos.map((c) => saldoDaConta(c))
    const diferenca = (centavos(previsto.liquido) - centavos(valor)) / 100
    if (diferenca < 0) {
      setLinhas(Object.fromEntries(titulos.map((c) => [c.id, { principal: paraTexto(saldoDaConta(c)), juros: '0,00', multa: '0,00', desconto: '0,00' }])))
      return setAvisoRepasse(`O banco creditou ${formatarMoedaBr(-diferenca)} a mais que o previsto. Confira se há outra venda neste crédito; se for mesmo a mais, lance a diferença em Juros.`)
    }
    const partes = repartirDesconto(principais, diferenca)
    setLinhas(Object.fromEntries(titulos.map((c, i) => [c.id, { principal: paraTexto(principais[i]), juros: '0,00', multa: '0,00', desconto: paraTexto(partes[i] ?? 0) }])))
    setAvisoRepasse(
      diferenca === 0
        ? 'Confere com o previsto: nenhuma diferença.'
        : diferenca > previsto.liquido
          ? null
          : `Veio ${formatarMoedaBr(diferenca)} a menos que o previsto: a diferença foi lançada como desconto (taxa a mais) nas parcelas.`
    )
  }

  async function confirmar() {
    for (const c of titulos) {
      const l = linhas[c.id]
      const nome = c.codigoExibicao ?? c.codigo
      const principal = paraNumero(l?.principal ?? '')
      if (principal <= 0) return setErro(`Informe o valor a receber do título ${nome}.`)
      if (principal > saldoDaConta(c) + 0.009) return setErro(`O valor do título ${nome} passa do saldo (${formatarMoedaBr(saldoDaConta(c))}).`)
      if (paraNumero(l.juros) < 0 || paraNumero(l.multa) < 0 || paraNumero(l.desconto) < 0) return setErro(`Juros, multa e desconto do título ${nome} não podem ser negativos.`)
      if (paraNumero(l.desconto) > principal + paraNumero(l.juros) + paraNumero(l.multa) + 0.004) return setErro(`O desconto do título ${nome} passa do valor recebido.`)
    }
    if (!contaEmpresaId) return setErro('Escolha em qual conta o dinheiro entra.')
    if (!pagoEm) return setErro('Informe a data do recebimento.')
    if (soCartao && creditado.trim() && Math.abs(centavos(paraNumero(creditado)) - centavos(totais.total)) > 0) {
      return setErro(`O valor creditado (${formatarMoedaBr(paraNumero(creditado))}) não bate com a soma das parcelas (${formatarMoedaBr(totais.total)}). Ajuste as parcelas ou o valor creditado.`)
    }
    setRecebendo(true)
    setErro(null)
    try {
      await clienteHttp.post('/contas-a-receber/baixas', {
        contaId: contaEmpresaId,
        pagoEm,
        itens: titulos.map((c) => ({
          parcelaId: c.id,
          valorPrincipal: paraNumero(linhas[c.id].principal),
          valorJuros: paraNumero(linhas[c.id].juros),
          valorMulta: paraNumero(linhas[c.id].multa),
          valorDesconto: paraNumero(linhas[c.id].desconto),
        })),
      })
      aoReceber(titulos.length, totais.total)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível registrar o recebimento.'))
    } finally {
      setRecebendo(false)
    }
  }

  const n = titulos.length
  const campoValor = cn(classesCampoCompacto, 'w-[5.5rem] text-right font-mono tabular-nums')

  return (
    <Modal
      aberto={aberto}
      aoFechar={() => { if (!recebendo) aoFechar() }}
      titulo={soCartao ? `Conferir repasse de cartão (${n} ${n === 1 ? 'parcela' : 'parcelas'})` : n === 1 ? 'Receber título' : `Receber ${n} títulos`}
      descricao={
        soCartao
          ? 'Digite o valor que o banco creditou. Se vier menos que o previsto, a diferença entra como desconto nas parcelas.'
          : 'Confira os valores. Para receber só uma parte, diminua o valor a receber; juros e multa somam, desconto diminui.'
      }
      largura="4xl"
      rodape={
        <>
          <Button type="button" variant="outline" onClick={aoFechar} disabled={recebendo}>Cancelar</Button>
          <Button type="button" name="confirmar-recebimento" onClick={() => void confirmar()} disabled={recebendo || n === 0}>
            {recebendo ? 'Recebendo…' : `Confirmar recebimento de ${formatarMoedaBr(totais.total)}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className={cn('grid gap-3', soCartao ? 'sm:grid-cols-3' : 'sm:grid-cols-2')}>
          {soCartao && (
            <div className="min-w-0 space-y-1.5">
              <Label htmlFor="recebimento-creditado">Valor que o banco creditou</Label>
              <input id="recebimento-creditado" name="recebimento-creditado" inputMode="decimal" className={cn(classesCampo, 'text-right font-mono tabular-nums')} value={creditado} disabled={recebendo} onChange={(e) => aoMudarCreditado(e.target.value)} onFocus={(e) => e.target.select()} />
            </div>
          )}
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="recebimento-conta-entrada"><span>Entra em qual conta<span className="ml-0.5 text-destructive">*</span></span></Label>
            <select id="recebimento-conta-entrada" name="recebimento-conta-entrada" className={classesCampo} value={contaEmpresaId} onChange={(e) => aoMudarContaEmpresa(e.target.value)} disabled={recebendo || contasEmpresa.length === 0}>
              <option value="">Selecione a conta</option>
              {contasEmpresa.map((c) => <option key={c.id} value={c.id}>{rotuloOpcaoContaEmpresa(c)}</option>)}
            </select>
            {contasEmpresa.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhuma conta bancária ou caixa ativo. <Link href="/contas" className="text-primary underline-offset-2 hover:underline">Cadastre em Contas</Link>.</p>
            )}
          </div>
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="recebimento-data"><span>Data do recebimento<span className="ml-0.5 text-destructive">*</span></span></Label>
            <input id="recebimento-data" name="recebimento-data" type="date" className={classesCampo} value={pagoEm} onChange={(e) => aoMudarPagoEm(e.target.value)} disabled={recebendo} />
          </div>
        </div>

        {soCartao && (
          <p className="text-sm text-muted-foreground" role="status">
            Vendido <span className="font-mono tabular-nums">{formatarMoedaBr(previsto.bruto)}</span> · taxa prevista <span className="font-mono tabular-nums">{formatarMoedaBr(previsto.taxa)}</span> · previsto na conta <span className="font-mono tabular-nums">{formatarMoedaBr(previsto.liquido)}</span>
            {avisoRepasse ? <span className="mt-1 block text-foreground">{avisoRepasse}</span> : null}
          </p>
        )}

        <div className="rounded-lg border border-border/70">
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border/70">
                <th className="w-full px-3 py-2 font-medium">Título</th>
                <th className="px-2 py-2 text-right font-medium whitespace-nowrap">Saldo</th>
                <th className="px-1.5 py-2 text-right font-medium whitespace-nowrap">Valor a receber</th>
                <th className="px-1.5 py-2 text-right font-medium">Juros</th>
                <th className="px-1.5 py-2 text-right font-medium">Multa</th>
                <th className="px-1.5 py-2 pr-3 text-right font-medium">Desconto</th>
              </tr>
            </thead>
            <tbody>
              {titulos.map((c) => {
                const l = linhas[c.id] ?? { principal: '', juros: '', multa: '', desconto: '' }
                const nome = c.codigoExibicao ?? c.codigo
                const quem = c.cartao?.clienteNome || nomeDoPagador(c)
                return (
                  <tr key={c.id} className="border-b border-border/70 last:border-b-0">
                    <td className="w-full max-w-0 min-w-[9rem] px-3 py-2">
                      <span className="block truncate font-medium" title={quem}>{quem}</span>
                      <span className="block truncate text-xs text-muted-foreground">{[nome, c.numeroDocumento, `vence ${formatarDataBr(c.vencimento)}`].filter(Boolean).join(' · ')}</span>
                    </td>
                    <td className="px-2 py-2 text-right font-mono tabular-nums whitespace-nowrap">{formatarMoedaBr(saldoDaConta(c))}</td>
                    {(['principal', 'juros', 'multa', 'desconto'] as const).map((campo) => (
                      <td key={campo} className={cn('px-1.5 py-2 text-right', campo === 'desconto' && 'pr-3')}>
                        <input
                          name={`recebimento-${campo}`}
                          aria-label={`${campo === 'principal' ? 'Valor a receber' : campo[0].toUpperCase() + campo.slice(1)} do título ${nome}`}
                          inputMode="decimal"
                          className={campoValor}
                          value={l[campo]}
                          disabled={recebendo}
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
          <dt className="text-muted-foreground">Valor dos títulos</dt><dd className="text-right font-mono tabular-nums">{formatarMoedaBr(totais.principal)}</dd>
          <dt className="text-muted-foreground">Juros e multa</dt><dd className="text-right font-mono tabular-nums">{formatarMoedaBr(totais.acrescimos)}</dd>
          <dt className="text-muted-foreground">Desconto</dt><dd className="text-right font-mono tabular-nums">− {formatarMoedaBr(totais.desconto)}</dd>
          <dt className="border-t border-border/70 pt-1.5 font-medium">Entra na conta</dt><dd className="border-t border-border/70 pt-1.5 text-right font-mono text-base font-medium tabular-nums">{formatarMoedaBr(totais.total)}</dd>
        </dl>

        {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}
      </div>
    </Modal>
  )
}
