'use client'

/**
 * Parcelas da nota que não trouxe duplicatas: quem dá a entrada informa em quantas vezes, as datas e os
 * valores. A soma tem de fechar com a nota (o servidor confere de novo). O sistema não sugere data.
 */
import { useState, type FormEvent } from 'react'
import type { ParcelaEntrada } from '@/components/entrada-notas/vencimentos-da-nota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { dataBr, moeda } from '@/lib/entrada-notas'
import { lerNumeroBr } from '@/lib/numero-brasileiro'

const MAXIMO = 60
type Linha = { vencimento: string; valor: string }
const centavos = (v: number) => Math.round(v * 100)
const texto = (c: number) => (c / 100).toFixed(2).replace('.', ',')

/** Divide o total em partes iguais; a sobra dos centavos vai na última. */
function dividir(total: number, vezes: number, antes: Linha[]): Linha[] {
  const parte = Math.floor(centavos(total) / vezes)
  return Array.from({ length: vezes }, (_, i) => ({ vencimento: antes[i]?.vencimento ?? '', valor: texto(i === vezes - 1 ? centavos(total) - parte * (vezes - 1) : parte) }))
}

type Props = {
  parcelas: ParcelaEntrada[]
  total: number
  emissao: string | null
  /** Frase de cima, quando há algo a explicar (nota de venda escrita "sem pagamento"). */
  explicacao?: string
  /** Nota com itens de bonificação: a soma pode ser menor que o total. */
  comBonificacao: boolean
  ocupado: boolean
  aoSalvar: (parcelas: { vencimento: string; valor: number }[]) => Promise<boolean>
}

export function ParcelasAPagar({ parcelas, total, emissao, explicacao, comBonificacao, ocupado, aoSalvar }: Props) {
  const [linhas, setLinhas] = useState<Linha[]>(() => parcelas.map((p) => ({ vencimento: p.vencimento ?? '', valor: texto(centavos(p.valor)) })))
  const [vezes, setVezes] = useState(String(parcelas.length))
  const [conferido, setConferido] = useState(false)

  const minimo = /^\d{4}-\d{2}-\d{2}/.test(emissao ?? '') ? emissao!.slice(0, 10) : ''
  const erroDaData = (l: Linha) => (!l.vencimento ? 'Preencha a data de vencimento.' : minimo && l.vencimento < minimo ? `O vencimento não pode ser antes da emissão da nota (${dataBr(minimo)}).` : '')
  const erroDoValor = (l: Linha) => ((lerNumeroBr(l.valor) ?? 0) > 0 ? '' : 'Informe um valor maior que zero.')
  const falta = centavos(total) - linhas.reduce((s, l) => s + centavos(lerNumeroBr(l.valor) ?? 0), 0)
  const somaErrada = falta < 0 || (falta > 0 && !comBonificacao)
  const vezesErrado = !/^\d+$/.test(vezes.trim()) || Number(vezes) < 1 || Number(vezes) > MAXIMO
  const salvas = parcelas.every((p) => p.vencimento)

  const mudar = (i: number, parte: Partial<Linha>) => setLinhas((ls) => ls.map((l, n) => (n === i ? { ...l, ...parte } : l)))

  function mudarVezes(v: string) {
    setVezes(v)
    const n = Number(v)
    if (/^\d+$/.test(v.trim()) && n >= 1 && n <= MAXIMO) setLinhas((ls) => dividir(total, n, ls))
  }

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setConferido(true)
    if (vezesErrado || somaErrada || linhas.some((l) => erroDaData(l) || erroDoValor(l))) return
    await aoSalvar(linhas.map((l) => ({ vencimento: l.vencimento, valor: lerNumeroBr(l.valor)! })))
  }

  return (
    <CardPadrao titulo="Parcelas a pagar">
      <form onSubmit={salvar} noValidate className="space-y-4 text-sm">
        {explicacao && <p>{explicacao}</p>}
        <p role="status">
          {salvas ? 'Parcelas informadas. As contas a pagar nascem com estas datas e valores quando a nota for concluída. Para corrigir, mude e salve de novo.' : 'A nota veio sem as parcelas. Informe as datas e os valores para continuar.'}
          {comBonificacao && ' Esta nota também tem itens de bonificação: tire o valor deles, se não forem cobrados.'}
        </p>
        <div className="max-w-xs space-y-1">
          <label htmlFor="quantidade-parcelas" className="block font-medium">
            Quantidade de parcelas (de 1 a {MAXIMO})
          </label>
          <input id="quantidade-parcelas" name="quantidade-parcelas" type="number" inputMode="numeric" min={1} max={MAXIMO} step={1} className={classesCampo} value={vezes} onChange={(e) => mudarVezes(e.target.value)} aria-invalid={vezesErrado} aria-describedby="quantidade-parcelas-ajuda" />
          <p id="quantidade-parcelas-ajuda" className={vezesErrado ? 'text-destructive' : 'text-muted-foreground'}>
            {vezesErrado ? `Informe um número inteiro de 1 a ${MAXIMO}.` : 'Ao mudar, o valor da nota é dividido em partes iguais. Depois, ajuste o que precisar.'}
          </p>
        </div>
        <ol className="divide-y divide-border border-y border-border">
          {linhas.map((l, i) => {
            const erros = conferido ? { data: erroDaData(l), valor: erroDoValor(l) } : { data: '', valor: '' }
            return (
              <li key={i} className="grid gap-3 py-3 sm:max-w-xl sm:grid-cols-2">
                <div className="space-y-1">
                  <label htmlFor={`parcela-${i + 1}-vencimento`} className="block font-medium">
                    Parcela {i + 1}: vencimento
                  </label>
                  <input id={`parcela-${i + 1}-vencimento`} name={`parcela-${i + 1}-vencimento`} type="date" min={minimo || undefined} className={classesCampo} value={l.vencimento} onChange={(e) => mudar(i, { vencimento: e.target.value })} aria-invalid={!!erros.data} aria-describedby={erros.data ? `parcela-${i + 1}-vencimento-erro` : undefined} />
                  {erros.data && (
                    <p id={`parcela-${i + 1}-vencimento-erro`} role="alert" className="text-destructive">
                      {erros.data}
                    </p>
                  )}
                </div>
                <div className="space-y-1">
                  <label htmlFor={`parcela-${i + 1}-valor`} className="block font-medium">
                    Parcela {i + 1}: valor (R$)
                  </label>
                  <input id={`parcela-${i + 1}-valor`} name={`parcela-${i + 1}-valor`} type="text" inputMode="decimal" autoComplete="off" className={classesCampo} value={l.valor} onChange={(e) => mudar(i, { valor: e.target.value })} aria-invalid={!!erros.valor} aria-describedby={erros.valor ? `parcela-${i + 1}-valor-erro` : undefined} />
                  {erros.valor && (
                    <p id={`parcela-${i + 1}-valor-erro`} role="alert" className="text-destructive">
                      {erros.valor}
                    </p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
        <p id="soma-parcelas" role="status" className={somaErrada ? 'font-medium text-destructive' : 'font-medium'}>
          Soma: {moeda((centavos(total) - falta) / 100)} de {moeda(total)}.{falta > 0 ? ` Faltam ${moeda(falta / 100)}.` : falta < 0 ? ` Passou ${moeda(-falta / 100)}.` : ' Fecha com a nota.'}
          {somaErrada && ' Corrija os valores para salvar.'}
        </p>
        <BotaoPrimario type="submit" name="salvar-parcelas" disabled={ocupado}>
          Salvar parcelas
        </BotaoPrimario>
      </form>
    </CardPadrao>
  )
}
