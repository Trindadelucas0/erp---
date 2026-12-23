'use client'

/** Configurações › Logística › Separação e conferência: metas de tempo, pedidos juntos, conferência e expedição. */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CAMPOS_NUMERICOS_METAS, CUSTO_HORA_MAX, MODOS_CONFERENCIA, formatarDuracao, type MetasSeparacao, type ModoConferencia } from '@/lib/missoes-separacao'
import { lerNumeroBr, numeroIlegivel, numeroRecebido, textoDoNumero } from '@/lib/numero-brasileiro'
import { clienteHttp } from '@/services/api'

type Form = { numeros: Record<string, string>; conferencia: ModoConferencia; acimaDe: string; areas: string; custoHora: string }

/** O prazo para aceitar é um só para todo o trabalho: fica em Quem o sistema chama. */
const CAMPOS = CAMPOS_NUMERICOS_METAS.filter((c) => c.campo !== 'prazoAceiteSeg')

const paraForm = (m: MetasSeparacao): Form => ({
  numeros: Object.fromEntries(CAMPOS.map(({ campo }) => [campo, textoDoNumero(m[campo] as number)])),
  conferencia: m.conferencia,
  acimaDe: m.conferenciaAcimaDe ? textoDoNumero(m.conferenciaAcimaDe) : '',
  areas: (m.areasExpedicao ?? []).join(', '),
  custoHora: m.custoHoraSeparacao ? textoDoNumero(m.custoHoraSeparacao) : '',
})

export function PainelMetasSeparacao({ podeAlterar }: { podeAlterar: boolean }) {
  const [form, setForm] = useState<Form | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [salvando, setSalvando] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ metas: MetasSeparacao }>('/missoes-separacao/metas')
      setForm(paraForm(data.metas))
      setErro('')
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as metas da separação.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const mudar = (parte: Partial<Form>) => {
    setForm((f) => (f ? { ...f, ...parte } : f))
    setMensagem('')
  }
  const numero = (campo: keyof MetasSeparacao) => lerNumeroBr(form?.numeros[campo]) ?? 0

  async function salvar(e: FormEvent) {
    e.preventDefault()
    if (!form) return
    setMensagem('')
    if (numeroIlegivel(form.custoHora)) return setErro('Custo da hora: use só números (ex.: 14,50).')
    if (form.conferencia === 'acima_valor' && !(lerNumeroBr(form.acimaDe) ?? 0)) return setErro('Informe a partir de que valor o pedido é conferido.')
    setSalvando(true)
    setErro('')
    try {
      const corpo: Record<string, unknown> = Object.fromEntries(CAMPOS.map(({ campo }) => [campo, numeroRecebido(form.numeros[campo] || '0')]))
      corpo.conferencia = form.conferencia
      if (form.conferencia === 'acima_valor') corpo.conferenciaAcimaDe = lerNumeroBr(form.acimaDe)
      corpo.areasExpedicao = form.areas
      corpo.custoHoraSeparacao = lerNumeroBr(form.custoHora) ?? 0
      const { data } = await clienteHttp.put<{ metas: MetasSeparacao }>('/missoes-separacao/metas', corpo)
      setForm(paraForm(data.metas))
      setMensagem('Salvo. Vale para as próximas separações.')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível salvar.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <CardPadrao titulo="Separação e conferência" descricao="Quem confere, como os pedidos são agrupados e o tempo esperado de cada separação.">
      {!form && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      <form className="space-y-4" onSubmit={(e) => void salvar(e)}>
        {form ? (
          <fieldset disabled={!podeAlterar || salvando} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <legend className="sr-only">Separação e conferência</legend>
            <div className="space-y-1">
              <label htmlFor="meta-conferencia" className="block text-sm font-medium">
                Conferência por outra pessoa
              </label>
              <select id="meta-conferencia" name="meta-conferencia" className={classesCampo} value={form.conferencia} onChange={(e) => mudar({ conferencia: e.target.value as ModoConferencia })}>
                {MODOS_CONFERENCIA.map((m) => (
                  <option key={m.valor} value={m.valor}>
                    {m.rotulo}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">Quem separou nunca confere o próprio pedido.</p>
            </div>
            {form.conferencia === 'acima_valor' ? (
              <div className="space-y-1">
                <label htmlFor="meta-conferenciaAcimaDe" className="block text-sm font-medium">
                  Conferir pedidos a partir de (R$)
                </label>
                <input id="meta-conferenciaAcimaDe" name="meta-conferenciaAcimaDe" inputMode="decimal" className={classesCampo} placeholder="Ex.: 1.000,00" value={form.acimaDe} onChange={(e) => mudar({ acimaDe: e.target.value })} />
              </div>
            ) : null}
            <div className="space-y-1">
              <label htmlFor="meta-areasExpedicao" className="block text-sm font-medium">
                Áreas de expedição
              </label>
              <input id="meta-areasExpedicao" name="meta-areasExpedicao" className={classesCampo} placeholder="Ex.: BALCAO, DOCA-1" value={form.areas} onChange={(e) => mudar({ areas: e.target.value })} />
              <p className="text-xs text-muted-foreground">Separe por vírgula. Vazio: não pede a área ao terminar.</p>
            </div>
            {CAMPOS.map(({ campo, rotulo, unidade, min, max }) => (
              <div key={campo} className="space-y-1">
                <label htmlFor={`meta-${campo}`} className="block text-sm font-medium">
                  {rotulo} ({unidade})
                </label>
                <input id={`meta-${campo}`} name={`meta-${campo}`} inputMode="numeric" className={classesCampo} value={form.numeros[campo] ?? ''} onChange={(e) => mudar({ numeros: { ...form.numeros, [campo]: e.target.value } })} />
                <p className="text-xs text-muted-foreground">
                  De {min} a {max}.
                </p>
              </div>
            ))}
            <div className="space-y-1">
              <label htmlFor="meta-custoHoraSeparacao" className="block text-sm font-medium">
                Custo da hora da separação (R$)
              </label>
              <input id="meta-custoHoraSeparacao" name="meta-custoHoraSeparacao" inputMode="decimal" className={classesCampo} placeholder="Ex.: 14,50" value={form.custoHora} onChange={(e) => mudar({ custoHora: e.target.value })} />
              <p className="text-xs text-muted-foreground">Salário com encargos ÷ horas do mês, de 0 a {CUSTO_HORA_MAX}. Vazio: não calcula o custo.</p>
            </div>
          </fieldset>
        ) : null}
        {form ? (
          <p className="text-sm text-muted-foreground">
            Tempo esperado = base + itens + unidades. Exemplo com 3 itens e 10 unidades: {formatarDuracao(numero('tempoBaseSeg') + 3 * numero('tempoPorItemSeg') + 10 * numero('tempoPorUnidadeSeg'))}.
          </p>
        ) : null}
        {erro ? (
          <p role="alert" className="text-sm text-destructive">
            {erro}
          </p>
        ) : null}
        {mensagem ? (
          <p role="status" className="text-sm text-emerald-700">
            {mensagem}
          </p>
        ) : null}
        {form && podeAlterar ? (
          <BotaoPrimario type="submit" name="salvar-metas" disabled={salvando}>
            {salvando ? 'Salvando...' : 'Salvar separação e conferência'}
          </BotaoPrimario>
        ) : null}
      </form>
    </CardPadrao>
  )
}
