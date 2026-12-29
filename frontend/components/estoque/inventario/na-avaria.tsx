'use client'

/** O que está parado na avaria e o pedido de saída. Quem aprova é o supervisor, na lista de decisões. */
import { useState, type FormEvent } from 'react'
import type { DadosAvaria, NaAvaria } from '@/components/estoque/inventario/decisoes-do-supervisor'
import { AvisoDaTela, Situacao, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import { clienteHttp } from '@/services/api'

const EFEITO: Record<string, string> = {
  fornecedor: 'Aprovada, a mercadoria sai da avaria e do estoque. A nota de devolução ao fornecedor é emitida à parte.',
  perda: 'Aprovada, a mercadoria sai da avaria e do estoque como perda.',
  venda: 'Aprovada, o sistema cria a guarda da avaria para a prateleira. Só volta a vender depois de guardada.',
}
const semPedido = (x: NaAvaria) => Math.round((x.quantidade - x.comSaidaPedida) * 1000) / 1000

export function PainelNaAvaria({ dados, podeGravar, aoMudar }: { dados: DadosAvaria; podeGravar: boolean; aoMudar: () => void }) {
  const [pedido, setPedido] = useState<{ item: NaAvaria; tipo: string; quantidade: string; motivo: string } | null>(null)
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [salvando, setSalvando] = useState(false)

  async function pedir(e: FormEvent) {
    e.preventDefault()
    if (!pedido) return
    setSalvando(true)
    setAviso(null)
    try {
      const { item, tipo, quantidade, motivo } = pedido
      await clienteHttp.post('/estoque-enderecos/avaria', { produtoId: item.produtoId, endereco: item.endereco, tipo, quantidade, motivo })
      setAviso({ tipo: 'ok', texto: 'Saída pedida. Ela só acontece quando o supervisor aprovar.' })
      setPedido(null)
      aoMudar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível pedir a saída da avaria.') })
    } finally {
      setSalvando(false)
    }
  }

  return (
    <section id="avaria" aria-labelledby="titulo-avaria" className="min-w-0 scroll-mt-20 space-y-3 rounded-lg border border-border bg-card p-4 sm:p-6">
      <h2 id="titulo-avaria" className="text-lg font-semibold">
        Na avaria
      </h2>
      <p className="text-sm text-muted-foreground">Fica fora da venda até alguém pedir a saída e o supervisor aprovar.</p>
      <AvisoDaTela aviso={aviso} />
      {!dados.naAvaria.length ? <p className="border-t border-border pt-3 text-sm">Nenhuma mercadoria na avaria.</p> : null}
      <ul className="divide-y divide-border border-t border-border empty:hidden">
        {dados.naAvaria.map((x) => {
          const aberto = pedido?.item.produtoId === x.produtoId && pedido.item.endereco === x.endereco
          return (
            <li key={`${x.produtoId}-${x.endereco}`} className="space-y-3 py-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="font-semibold">{x.produtoNome}</h3>
                  <p className="text-sm text-muted-foreground">
                    {formatarQtd(x.quantidade)} {x.unidade} em <span className="font-mono">{x.endereco}</span>
                  </p>
                </div>
                {x.comSaidaPedida > 0 ? <Situacao tom="atencao">{semPedido(x) > 0 ? `${formatarQtd(x.comSaidaPedida)} esperando o supervisor` : 'Esperando o supervisor'}</Situacao> : null}
                {podeGravar && semPedido(x) > 0 && !aberto ? (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-11"
                    aria-label={`Pedir saída de ${x.produtoNome} em ${x.endereco}`}
                    onClick={() => {
                      setAviso(null)
                      setPedido({ item: x, tipo: '', quantidade: String(semPedido(x)).replace('.', ','), motivo: '' })
                    }}
                  >
                    Pedir saída
                  </Button>
                ) : null}
              </div>
              {aberto && pedido ? (
                <form className="space-y-3" onSubmit={(e) => void pedir(e)}>
                  <div className="space-y-1.5">
                    <label htmlFor="saida-avaria-tipo" className="text-sm font-medium">
                      O que fazer
                    </label>
                    <select id="saida-avaria-tipo" name="saida-avaria-tipo" autoFocus className={classesCampo} value={pedido.tipo} onChange={(e) => setPedido({ ...pedido, tipo: e.target.value })}>
                      <option value="">Escolha…</option>
                      {dados.tipos.map((t) => (
                        <option key={t.valor} value={t.valor}>
                          {t.rotulo}
                        </option>
                      ))}
                    </select>
                    {pedido.tipo ? <p className="text-sm text-muted-foreground">{EFEITO[pedido.tipo]}</p> : null}
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="saida-avaria-quantidade" className="text-sm font-medium">
                      Quantidade ({x.unidade})
                    </label>
                    <input id="saida-avaria-quantidade" name="saida-avaria-quantidade" inputMode="decimal" className={classesCampo} value={pedido.quantidade} onChange={(e) => setPedido({ ...pedido, quantidade: e.target.value })} />
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="saida-avaria-motivo" className="text-sm font-medium">
                      Motivo
                    </label>
                    <input id="saida-avaria-motivo" name="saida-avaria-motivo" maxLength={300} className={classesCampo} placeholder="Ex.: quebrado sem conserto" value={pedido.motivo} onChange={(e) => setPedido({ ...pedido, motivo: e.target.value })} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button type="submit" name="pedir-saida" className="h-11 flex-1" disabled={salvando || !pedido.tipo || !pedido.quantidade.trim() || !pedido.motivo.trim()}>
                      Pedir a saída
                    </Button>
                    <Button type="button" variant="outline" className="h-11" onClick={() => setPedido(null)}>
                      Cancelar
                    </Button>
                  </div>
                </form>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
