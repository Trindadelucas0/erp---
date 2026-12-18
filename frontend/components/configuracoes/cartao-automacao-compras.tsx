'use client'

/**
 * Configurações › Compras › Cálculo automático: gera o limite (Open-to-Buy) e as metas pelo
 * histórico do sistema, mostra a memória de cálculo e aplica. Pode recalcular sozinho todo mês.
 * Regras em lib/compras-automacao.ts.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, Th, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { DEFINICAO_METAS, type ConfigCompras } from '@/lib/compras-gestao'
import { PARAMETROS_AUTOMACAO_PADRAO, validarParametrosAutomacao, type ParametrosAutomacao, type PropostaAutomatica } from '@/lib/compras-automacao'

const rotuloMes = (mes: string) => {
  const [a, m] = mes.split('-').map(Number)
  return new Date(a, m - 1, 1).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '')
}

export function CartaoAutomacaoCompras({ config, podeAlterar, aoAplicar }: { config: ConfigCompras; podeAlterar: boolean; aoAplicar: (c: ConfigCompras) => void }) {
  const salvos = config.automacao?.parametros ?? PARAMETROS_AUTOMACAO_PADRAO
  const [form, setForm] = useState({
    mesesHistorico: String(salvos.mesesHistorico),
    crescimento: String(salvos.crescimento).replace('.', ','),
    coberturaAlvoDias: String(salvos.coberturaAlvoDias),
    melhoriaNegociacao: String(salvos.melhoriaNegociacao).replace('.', ','),
    limitesPorMarca: salvos.limitesPorMarca,
  })
  const [recalcularTodoMes, setRecalcularTodoMes] = useState(config.automacao?.ativo ?? false)
  const [proposta, setProposta] = useState<PropostaAutomatica | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)

  function parametros(): ParametrosAutomacao | null {
    const { parametros: p, erro: problema } = validarParametrosAutomacao(form as unknown as Partial<ParametrosAutomacao>)
    if (problema) {
      setErro(problema)
      return null
    }
    return p
  }

  async function verProposta() {
    const p = parametros()
    if (!p) return
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ proposta: PropostaAutomatica }>('/configuracoes-compras/proposta', { parametros: p })
      setProposta(data.proposta)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível calcular a proposta.'))
    } finally {
      setOcupado(false)
    }
  }

  async function aplicar() {
    const p = parametros()
    if (!p) return
    if (!window.confirm('Aplicar a proposta? Substitui os limites por mês, os limites por marca e as metas atuais (a política, a alçada e os limites por fornecedor continuam).')) return
    setOcupado(true)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ config: ConfigCompras; proposta: PropostaAutomatica }>('/configuracoes-compras/aplicar-proposta', { parametros: p, recalcularTodoMes })
      setProposta(data.proposta)
      setMensagem(
        `Proposta aplicada e salva.${recalcularTodoMes ? ' O cálculo automático fica ligado: no início de cada mês o limite e as metas são recalculados sozinhos.' : ''}`
      )
      aoAplicar(data.config)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível aplicar.'))
    } finally {
      setOcupado(false)
    }
  }

  const auto = config.automacao
  return (
    <CardPadrao
      titulo="Cálculo automático pelo histórico"
      descricao="O sistema calcula o limite do mês (orçamento de compras: custo das vendas previstas + estoque desejado − estoque atual − a receber) e as metas a partir das vendas, do estoque e dos pedidos de compra. Veja a proposta e aplique."
    >
      <div className="space-y-4">
        {auto?.ativo ? (
          <Aviso tipo="sucesso">
            Cálculo automático ligado. Último cálculo: {auto.ultimoCalculo ? rotuloMes(auto.ultimoCalculo) : '—'}
            {auto.calculadoEm ? ` (${new Date(auto.calculadoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })})` : ''}. No início de cada mês, o limite e as metas são
            recalculados sozinhos — ajustes feitos à mão valem até lá.
          </Aviso>
        ) : (
          <p className="text-sm text-muted-foreground">Cálculo automático desligado: o limite e as metas são os que estão salvos abaixo.</p>
        )}
        {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        <fieldset className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" disabled={!podeAlterar || ocupado}>
          <div className="space-y-1.5">
            <label htmlFor="auto-meses" className="text-sm font-medium">
              Histórico
            </label>
            <select id="auto-meses" name="auto-meses" value={form.mesesHistorico} onChange={(e) => setForm((f) => ({ ...f, mesesHistorico: e.target.value }))} className={classesCampo}>
              <option value="3">Últimos 3 meses</option>
              <option value="6">Últimos 6 meses</option>
              <option value="12">Últimos 12 meses</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="auto-crescimento" className="text-sm font-medium">
              Crescimento esperado (%)
            </label>
            <input id="auto-crescimento" name="auto-crescimento" inputMode="decimal" value={form.crescimento} onChange={(e) => setForm((f) => ({ ...f, crescimento: e.target.value.replace(/[^\d,.-]/g, '') }))} className={classesCampo} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="auto-cobertura" className="text-sm font-medium">
              Cobertura alvo (dias de estoque)
            </label>
            <input id="auto-cobertura" name="auto-cobertura" inputMode="numeric" value={form.coberturaAlvoDias} onChange={(e) => setForm((f) => ({ ...f, coberturaAlvoDias: e.target.value.replace(/\D/g, '') }))} className={classesCampo} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="auto-melhoria" className="text-sm font-medium">
              Melhoria na negociação (%)
            </label>
            <input id="auto-melhoria" name="auto-melhoria" inputMode="decimal" value={form.melhoriaNegociacao} onChange={(e) => setForm((f) => ({ ...f, melhoriaNegociacao: e.target.value.replace(/[^\d,.]/g, '') }))} className={classesCampo} />
          </div>
          <label htmlFor="auto-por-marca" className="flex items-center gap-2 text-sm sm:col-span-2">
            <input id="auto-por-marca" name="auto-por-marca" type="checkbox" className="size-4" checked={form.limitesPorMarca} onChange={(e) => setForm((f) => ({ ...f, limitesPorMarca: e.target.checked }))} />
            Gerar também limites por marca
          </label>
          <label htmlFor="auto-todo-mes" className="flex items-center gap-2 text-sm sm:col-span-2">
            <input id="auto-todo-mes" name="auto-todo-mes" type="checkbox" className="size-4" checked={recalcularTodoMes} onChange={(e) => setRecalcularTodoMes(e.target.checked)} />
            Recalcular sozinho no início de cada mês
          </label>
        </fieldset>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => void verProposta()} disabled={ocupado}>
            {ocupado && !proposta ? 'Calculando...' : 'Ver proposta'}
          </Button>
          {podeAlterar && (
            <BotaoPrimario type="button" onClick={() => void aplicar()} disabled={ocupado}>
              Aplicar e salvar
            </BotaoPrimario>
          )}
        </div>

        {proposta && (
          <div className="space-y-3">
            {proposta.avisos.map((a) => (
              <Aviso key={a} tipo="alerta">
                {a}
              </Aviso>
            ))}
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <caption className="sr-only">Memória de cálculo</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Item</Th>
                    <Th>Proposta</Th>
                    <Th>Como foi calculado</Th>
                  </tr>
                </thead>
                <tbody>
                  {proposta.memoria.map((m) => (
                    <tr key={m.rotulo} className="border-b border-border align-top last:border-0">
                      <td className="px-2 py-2 font-medium">{m.rotulo}</td>
                      <td className="px-2 py-2 whitespace-nowrap tabular-nums">{m.valor}</td>
                      <td className="px-2 py-2 text-muted-foreground">{m.explicacao}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid gap-2 text-sm sm:grid-cols-4 lg:grid-cols-6" aria-label="Limite proposto por mês">
              {Object.entries(proposta.limitesPorMes).map(([mes, valor]) => (
                <div key={mes} className="rounded-md border border-border px-2 py-1.5">
                  <p className="text-xs capitalize text-muted-foreground">{rotuloMes(mes)}</p>
                  <p className="font-semibold tabular-nums">{formatarMoeda(valor)}</p>
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Metas propostas:{' '}
              {DEFINICAO_METAS.map((d) => `${d.rotulo} ${proposta.metas[d.chave] == null ? '—' : `${d.sentido === 'minimo' ? '≥' : '≤'} ${proposta.metas[d.chave]?.toLocaleString('pt-BR')} ${d.unidade}`}`).join(' · ')}
              {proposta.metasVolumeFornecedor.length ? ` · Volume: ${proposta.metasVolumeFornecedor.map((v) => `${v.fornecedorNome} ≥ ${formatarMoeda(v.valorMensal)}`).join(', ')}` : ''}
            </p>
          </div>
        )}
      </div>
    </CardPadrao>
  )
}
