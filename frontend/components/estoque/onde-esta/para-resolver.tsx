'use client'

/** Faixa "Para resolver agora": o que espera uma ação, com o botão que resolve. Zerou, some da faixa. */
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { AvisoDaTela, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { ParaResolver } from '@/lib/servidor/estoque-enderecos'
import { clienteHttp } from '@/services/api'

type Props = { versao: number; podeGravar: boolean; aoVerSemLugar: () => void; aoVerAbaixo: () => void; aoMudar: () => void }

export function FaixaParaResolver({ versao, podeGravar, aoVerSemLugar, aoVerAbaixo, aoMudar }: Props) {
  const [dados, setDados] = useState<ParaResolver | null>(null)
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    try {
      setDados((await clienteHttp.get<ParaResolver>('/estoque-enderecos/para-resolver')).data)
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível ver o que falta resolver.') })
    }
  }, [])
  useEffect(() => {
    void carregar()
  }, [carregar, versao])

  async function executar(rota: string, dizer: (numeros: number[]) => string) {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<{ requisicoes: { numero: number }[] }>(rota, {})
      setAviso({ tipo: 'ok', texto: dizer(data.requisicoes.map((r) => r.numero)) })
      aoMudar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }
  const tarefas = (n: number[]) => (n.length === 1 ? `tarefa nº ${n[0]}` : `tarefas nº ${n.join(', ')}`)

  const contagensAgora = dados ? Math.min(dados.contagensVencidas, dados.porVez) : 0
  const classeAcao = 'h-9 justify-start px-0 font-semibold text-foreground underline'
  const itens = !dados
    ? []
    : [
        {
          id: 'sem-lugar',
          quantos: dados.semLugar,
          texto: dados.semLugar === 1 ? 'produto com mercadoria sem lugar' : 'produtos com mercadoria sem lugar',
          acao: (
            <Button type="button" variant="link" className={classeAcao} onClick={aoVerSemLugar}>
              Dar endereço
            </Button>
          ),
        },
        {
          id: 'picking',
          quantos: dados.abaixoDoMinimo,
          texto: dados.abaixoDoMinimo === 1 ? 'picking abaixo do mínimo, sem reposição' : 'pickings abaixo do mínimo, sem reposição',
          acao: podeGravar ? (
            <Button
              type="button"
              variant="link"
              className={classeAcao}
              disabled={ocupado}
              onClick={() =>
                void executar('/estoque-enderecos/repor', (n) =>
                  n.length ? `Reposição criada: ${tarefas(n)}. O sistema chama quem vai repor.` : 'Nenhuma reposição criada: não há saldo livre no pulmão desses produtos, ou a mercadoria já está vindo de outro galpão.'
                )
              }
            >
              Criar reposições
            </Button>
          ) : (
            <Button type="button" variant="link" className={classeAcao} onClick={aoVerAbaixo}>
              Ver produtos
            </Button>
          ),
        },
        {
          id: 'contagens',
          quantos: dados.contagensVencidas,
          texto: dados.contagensVencidas === 1 ? 'contagem vencida' : 'contagens vencidas',
          acao: podeGravar ? (
            <Button
              type="button"
              variant="link"
              className={classeAcao}
              disabled={ocupado}
              onClick={() => void executar('/estoque-enderecos/inventario-ciclico', (n) => (n.length ? `Contagem criada: ${tarefas(n)}. O sistema chama quem vai contar.` : 'Nenhuma contagem vencida sem tarefa aberta.'))}
            >
              Gerar {contagensAgora} {contagensAgora === 1 ? 'contagem' : 'contagens'}
            </Button>
          ) : (
            <Link href="/saldos-endereco/inventario" className="inline-flex min-h-9 items-center text-sm font-semibold underline">
              Ver contagens
            </Link>
          ),
        },
        {
          id: 'decisoes',
          quantos: dados.decisoes,
          texto: dados.decisoes === 1 ? 'decisão do supervisor' : 'decisões do supervisor',
          acao: (
            <Link href="/saldos-endereco/inventario" className="inline-flex min-h-9 items-center text-sm font-semibold underline underline-offset-4">
              Abrir decisões
            </Link>
          ),
        },
      ].filter((i) => i.quantos > 0)

  return (
    <section aria-labelledby="titulo-para-resolver" className="space-y-2">
      <h2 id="titulo-para-resolver" className="text-lg font-semibold">
        Para resolver agora
      </h2>
      {dados && !itens.length ? (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm">Tudo em dia: nada esperando ação no estoque.</p>
      ) : !dados && !aviso ? (
        <p className="rounded-lg border border-border bg-card px-4 py-3 text-sm text-muted-foreground">Conferindo o estoque…</p>
      ) : itens.length ? (
        <ul className="grid gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-flow-col sm:auto-cols-fr max-lg:sm:grid-flow-row max-lg:sm:grid-cols-2">
          {itens.map((i) => (
            <li key={i.id} id={`resolver-${i.id}`} className="flex items-center gap-3 bg-card px-4 py-2.5">
              <span className="min-w-6 text-2xl font-semibold tabular-nums">{i.quantos}</span>
              <span className="min-w-0">
                <span className="block text-sm">{i.texto}</span>
                {i.acao}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <AvisoDaTela aviso={aviso} />
    </section>
  )
}
