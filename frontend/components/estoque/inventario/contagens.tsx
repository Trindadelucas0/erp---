'use client'

/** Contagens por giro: o que venceu, o que está sendo contado e o que vence logo. */
import { useCallback, useEffect, useRef, useState } from 'react'
import { AvisoDaTela, EscolhaEmBotoes, Situacao, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { LinhaCiclico, ParametrosCiclico } from '@/lib/servidor/wms-operacoes'
import { clienteHttp } from '@/services/api'

type Filtro = 'vencidas' | 'contando' | 'proximas' | 'todas'
type Dados = { parametros: ParametrosCiclico; plano: LinhaCiclico[]; total: number; resumo: { enderecos: number; vencidos: number; emContagem: number; proximas: number } }
const dias = (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'}`

function SituacaoDaContagem({ linha: l }: { linha: LinhaCiclico }) {
  if (l.contagemAberta) return <Situacao tom="andamento">{l.contando ? 'Contando agora' : 'Na fila para contar'}</Situacao>
  if (l.bloqueado) return <Situacao tom="problema">Bloqueado até contagem</Situacao>
  if (l.diasSemContar == null) return <Situacao tom="problema">Nunca contado</Situacao>
  const falta = l.intervaloDias - l.diasSemContar
  if (!l.vencido) return <Situacao>Vence em {dias(falta)}</Situacao>
  return <Situacao tom="problema">{falta < 0 ? `Venceu há ${dias(-falta)}` : 'Vence hoje'}</Situacao>
}

export function ContagensPorGiro({ versao, podeGravar, aoMudar }: { versao: number; podeGravar: boolean; aoMudar: () => void }) {
  const [filtro, setFiltro] = useState<Filtro>('vencidas')
  const [limite, setLimite] = useState(15)
  const [dados, setDados] = useState<Dados | null>(null)
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [ocupado, setOcupado] = useState(false)

  const pedidoAtual = useRef(0)

  const carregar = useCallback(async () => {
    // Trocou de filtro antes da resposta: só a última vale.
    const pedido = ++pedidoAtual.current
    try {
      const { data } = await clienteHttp.get<Dados>('/estoque-enderecos/inventario-ciclico', { params: { situacao: filtro, limite } })
      if (pedido === pedidoAtual.current) setDados(data)
    } catch (falha) {
      if (pedido === pedidoAtual.current) setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível carregar as contagens.') })
    }
  }, [filtro, limite])
  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  async function gerar() {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ requisicoes: { numero: number }[] }>('/estoque-enderecos/inventario-ciclico', {})
      const n = data.requisicoes.map((r) => r.numero)
      setAviso({ tipo: 'ok', texto: n.length ? `${n.length === 1 ? 'Contagem criada: tarefa' : `${n.length} contagens criadas: tarefas`} nº ${n.join(', ')}. O sistema chama quem vai contar.` : 'Nenhuma contagem vencida sem tarefa aberta.' })
      aoMudar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível gerar as contagens.') })
    } finally {
      setOcupado(false)
    }
  }

  const r = dados?.resumo
  const agora = dados ? Math.min(dados.resumo.vencidos, dados.parametros.porVez) : 0
  return (
    <section aria-labelledby="titulo-contagens" className="min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="titulo-contagens" className="text-lg font-semibold">
            Contagens
          </h2>
          <p className="text-sm text-muted-foreground">Quem conta não vê o saldo do sistema. A tarefa chega pela Minha missão.</p>
        </div>
        {podeGravar && r?.vencidos ? (
          <Button type="button" name="gerar-contagens" className="h-11" disabled={ocupado} onClick={() => void gerar()}>
            {agora < r.vencidos ? `Gerar ${agora} das ${r.vencidos} vencidas` : agora === 1 ? 'Gerar a contagem vencida' : `Gerar as ${agora} contagens vencidas`}
          </Button>
        ) : null}
      </div>
      <AvisoDaTela aviso={aviso} />
      <EscolhaEmBotoes
        nome="contagens"
        rotulo="Mostrar contagens"
        opcoes={[
          { valor: 'vencidas', rotulo: `Vencidas (${r?.vencidos ?? 0})` },
          { valor: 'contando', rotulo: `Em contagem (${r?.emContagem ?? 0})` },
          { valor: 'proximas', rotulo: `Próximos 7 dias (${r?.proximas ?? 0})` },
          { valor: 'todas', rotulo: `Todas (${r?.enderecos ?? 0})` },
        ]}
        valor={filtro}
        aoMudar={(v) => {
          setFiltro(v)
          setLimite(15)
        }}
      />
      {!dados && !aviso ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {dados && !dados.plano.length ? <p className="rounded-lg border border-border bg-card px-4 py-6 text-sm">{r?.enderecos ? 'Nenhuma contagem nesta situação.' : 'Nenhum endereço com saldo lançado ainda.'}</p> : null}
      {dados?.plano.length ? (
        <>
          <div className="overflow-hidden rounded-lg border border-border bg-card">
            <table className="w-full text-sm">
              <caption className="sr-only">Endereços na ordem de contagem</caption>
              <thead>
                <tr className="border-b border-border bg-muted text-left text-muted-foreground">
                  <th className="px-3 py-2.5 font-semibold">Endereço</th>
                  <th className="px-3 py-2.5 font-semibold">Produto</th>
                  <th className="px-3 py-2.5 font-semibold">Giro e prazo</th>
                  <th className="px-3 py-2.5 font-semibold">Situação</th>
                  <th className="px-3 py-2.5 font-semibold">Com quem</th>
                </tr>
              </thead>
              <tbody>
                {dados.plano.map((l) => (
                  <tr key={`${l.produtoId}-${l.endereco}`} className="border-b border-border last:border-0">
                    <td data-cartao="titulo" className="px-3 py-2.5 font-mono font-semibold whitespace-nowrap">{l.endereco}</td>
                    <td className="px-3 py-2.5">{l.produtoNome}</td>
                    <td className="px-3 py-2.5">
                      {l.classe}, a cada {dias(l.intervaloDias)}
                    </td>
                    <td className="px-3 py-2.5">
                      <SituacaoDaContagem linha={l} />
                    </td>
                    <td className="px-3 py-2.5">{l.responsavelNome ?? (l.contagemAberta ? 'O sistema vai chamar' : 'Ninguém ainda')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p role="status" className="text-sm text-muted-foreground">
              Mostrando {dados.plano.length} de {dados.total} {dados.total === 1 ? 'endereço' : 'endereços'}
            </p>
            {dados.total > dados.plano.length && limite < 200 ? (
              <Button type="button" name="mostrar-mais" variant="outline" className="h-11" onClick={() => setLimite((n) => Math.min(200, n + 50))}>
                Mostrar mais
              </Button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  )
}
