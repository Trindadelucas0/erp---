'use client'

/**
 * Parcelas da nota de compra que vieram sem vencimento: quem dá a entrada preenche a data. Sem ela a
 * nota não é liberada nem entra no estoque (o servidor confere de novo). O sistema não sugere data.
 */
import { useState, type FormEvent } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'

export type ParcelaEntrada = { indice: number; numero: string | null; valor: number; vencimento: string | null; faltouNoXml: boolean }

const moeda = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string) => iso.split('-').reverse().join('/')

export function VencimentosDaNota({
  parcelas,
  emissao,
  ocupado,
  aoSalvar,
}: {
  parcelas: ParcelaEntrada[]
  emissao: string | null
  ocupado: boolean
  aoSalvar: (parcelas: { indice: number; vencimento: string }[]) => Promise<boolean>
}) {
  const [datas, setDatas] = useState<Record<number, string>>({})
  const [conferido, setConferido] = useState(false)
  const semData = parcelas.filter((p) => p.faltouNoXml)
  if (!semData.length) return null

  const minimo = /^\d{4}-\d{2}-\d{2}/.test(emissao ?? '') ? emissao!.slice(0, 10) : ''
  const valorDe = (p: ParcelaEntrada) => datas[p.indice] ?? p.vencimento ?? ''
  const erroDe = (p: ParcelaEntrada) => {
    const v = valorDe(p)
    if (!v) return 'Preencha a data de vencimento.'
    return minimo && v < minimo ? `O vencimento não pode ser antes da emissão da nota (${dia(minimo)}).` : ''
  }
  const faltam = semData.filter((p) => !p.vencimento).length

  async function salvar(e: FormEvent) {
    e.preventDefault()
    setConferido(true)
    if (semData.some(erroDe)) return
    if (await aoSalvar(semData.map((p) => ({ indice: p.indice, vencimento: valorDe(p) })))) {
      setDatas({})
      setConferido(false)
    }
  }

  return (
    <CardPadrao titulo="Vencimento das parcelas">
      <form onSubmit={salvar} noValidate className="space-y-4">
        <p role="status" className="text-sm">
          {faltam
            ? `A nota veio sem o vencimento de ${faltam === 1 ? '1 parcela' : `${faltam} parcelas`}. Preencha para continuar: sem a data, a nota não é liberada para contagem nem entra no estoque.`
            : 'Vencimentos preenchidos. As contas a pagar nascem com estas datas quando a mercadoria entrar.'}
        </p>
        <ul className="space-y-3">
          {parcelas.map((p) => {
            const nome = `Parcela ${p.numero ?? p.indice + 1} de ${moeda(p.valor)}`
            if (!p.faltouNoXml) {
              return (
                <li key={p.indice} className="text-sm">
                  {nome}: vence em {p.vencimento ? dia(p.vencimento) : '—'} (data da nota)
                </li>
              )
            }
            const campo = `vencimento-parcela-${p.indice}`
            const erro = conferido ? erroDe(p) : ''
            return (
              <li key={p.indice} className="max-w-xs space-y-1">
                <label htmlFor={campo} className="block text-sm font-medium">
                  {nome}: vencimento (obrigatório)
                </label>
                <input
                  id={campo}
                  name={campo}
                  type="date"
                  min={minimo || undefined}
                  className={classesCampo}
                  value={valorDe(p)}
                  onChange={(e) => setDatas((d) => ({ ...d, [p.indice]: e.target.value }))}
                  aria-invalid={!!erro}
                  aria-describedby={erro ? `${campo}-erro` : undefined}
                />
                {erro && (
                  <p id={`${campo}-erro`} role="alert" className="text-sm text-destructive">
                    {erro}
                  </p>
                )}
              </li>
            )
          })}
        </ul>
        <BotaoPrimario type="submit" name="salvar-vencimentos" disabled={ocupado}>
          Salvar vencimento
        </BotaoPrimario>
      </form>
    </CardPadrao>
  )
}