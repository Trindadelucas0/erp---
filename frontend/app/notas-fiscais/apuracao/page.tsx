'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'

const campos = [
  ['icmsDebito', 'ICMS — débito'], ['icmsCredito', 'ICMS — crédito'],
  ['pisDebito', 'PIS — débito'], ['pisCredito', 'PIS — crédito'],
  ['cofinsDebito', 'COFINS — débito'], ['cofinsCredito', 'COFINS — crédito'],
  ['irpj', 'IRPJ'], ['csll', 'CSLL'],
] as const
type Campo = (typeof campos)[number][0]
type Valores = Record<Campo, string> & { fonte: string }
type Resposta = { salvo: (Valores & { atualizadoEm: string }) | null; saldos: { tributo: string; debito: string; credito: string; aRecolher: string; saldoCredor: string }[];
  notasDeEntrada: number; valorDeEntrada: string | null; notasDeTeste: number }
const vazios = (): Valores => ({ icmsDebito: '', icmsCredito: '', pisDebito: '', pisCredito: '', cofinsDebito: '', cofinsCredito: '', irpj: '', csll: '', fonte: '' })
const moeda = (n: string | null) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

function ConteudoApuracao() {
  const podeEditar = usePermissao('fiscal-emissao:edit')
  const [competencia, setCompetencia] = useState(new Date().toISOString().slice(0, 7))
  const [valores, setValores] = useState<Valores>(vazios)
  const [resumo, setResumo] = useState<Resposta | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<Resposta>(`/notas-fiscais/apuracao/${competencia}`)
      setResumo(data)
      setValores(data.salvo ? Object.fromEntries([...campos.map(([chave]) => [chave, String(data.salvo?.[chave] ?? '')]), ['fonte', data.salvo.fonte]]) as Valores : vazios())
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível consultar a apuração.'))
    } finally {
      setCarregando(false)
    }
  }, [competencia])

  useEffect(() => { void carregar() }, [carregar])

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErro('')
    setMensagem('')
    const normalizados = Object.fromEntries(campos.map(([chave]) => [chave, valores[chave].trim().replace(',', '.')]))
    if (Object.values(normalizados).some((v) => !/^\d{1,12}(\.\d{1,2})?$/.test(v)) || valores.fonte.trim().length < 3) {
      setErro('Preencha todos os valores e informe a origem dos números conferidos.')
      return
    }
    setSalvando(true)
    try {
      await clienteHttp.put(`/notas-fiscais/apuracao/${competencia}`, { ...normalizados, fonte: valores.fonte.trim() })
      setMensagem('Valores da competência salvos. Confira o resumo antes de usar na escrituração.')
      await carregar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível salvar a apuração.'))
    } finally {
      setSalvando(false)
    }
  }

  return <CardPadrao titulo="Apuração fiscal" descricao="Registro manual dos valores conferidos por competência. Não substitui a escrituração contábil.">
    <label className="mb-4 block space-y-1 text-sm">Competência<input type="month" value={competencia} onChange={(e) => setCompetencia(e.target.value)} className="block rounded-md border px-3 py-2" /></label>
    {erro && <p role="alert" className="mb-3 text-sm text-destructive">{erro}</p>}
    {mensagem && <p role="status" className="mb-3 text-sm">{mensagem}</p>}
    {carregando ? <p>Carregando apuração…</p> : <>
      {resumo && <p className="mb-4 text-sm">Notas de entrada consolidadas: {resumo.notasDeEntrada} ({moeda(resumo.valorDeEntrada)}) · NF-e de teste: {resumo.notasDeTeste}</p>}
      {podeEditar && <form onSubmit={(e) => void salvar(e)} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{campos.map(([chave, rotulo]) => <label key={chave} className="space-y-1 text-sm">{rotulo}<input inputMode="decimal" required value={valores[chave]} onChange={(e) => setValores((atual) => ({ ...atual, [chave]: e.target.value }))} className="block w-full rounded-md border px-3 py-2" /></label>)}</div>
        <label className="block space-y-1 text-sm">Fonte dos valores<input required value={valores.fonte} onChange={(e) => setValores((atual) => ({ ...atual, fonte: e.target.value }))} className="block w-full rounded-md border px-3 py-2" /></label>
        <Button type="submit" disabled={salvando}>Salvar competência</Button>
      </form>}
      {resumo?.saldos.length ? <section className="mt-5"><h2 className="font-semibold">Saldos salvos</h2>{resumo.saldos.map((s) => <p key={s.tributo} className="text-sm">{s.tributo}: a recolher {moeda(s.aRecolher)} · saldo credor {moeda(s.saldoCredor)}</p>)}</section> : null}
    </>}
  </CardPadrao>
}

export default function PaginaApuracaoFiscal() {
  return <ProtegerRota chaveDaPagina="apuracao-fiscal"><ConteudoApuracao /></ProtegerRota>
}
