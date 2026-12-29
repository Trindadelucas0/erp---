'use client'

/**
 * Operações do WMS, usadas por partes em Indicadores, Endereços, Inventário e nos parâmetros:
 *  - indicadores (acurácia do inventário, ocupação, a endereçar, guarda, entregas no prazo);
 *  - caminho da separação (serpentina);
 *  - prazos das contagens por curva ABC.
 */
import { FormEvent, useCallback, useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarQtd } from '@/lib/missoes-separacao'
import type { IndicadoresWms, ParametrosCiclico } from '@/lib/servidor/wms-operacoes'
import { clienteHttp } from '@/services/api'
import { cn } from '@/lib/utils'

type Aviso = { tipo: 'ok' | 'erro'; texto: string } | null
type Caminho = { parametros: { serpentina: boolean }; total: number; amostra: string[] }

const CAMPOS_CICLICO: { campo: keyof ParametrosCiclico; rotulo: string; ajuda: string }[] = [
  { campo: 'diasA', rotulo: 'Classe A: contar a cada (dias)', ajuda: 'Produtos que mais saem' },
  { campo: 'diasB', rotulo: 'Classe B: contar a cada (dias)', ajuda: 'Giro médio' },
  { campo: 'diasC', rotulo: 'Classe C: contar a cada (dias)', ajuda: 'Pouco giro ou sem venda' },
  { campo: 'porVez', rotulo: 'Contagens geradas por vez', ajuda: 'Quantos endereços entram na fila' },
]

const pct = (v: number | null) => (v == null ? 'sem dados' : `${v.toLocaleString('pt-BR')}%`)
export type ParteWms = 'indicadores' | 'caminho' | 'prazos'

export function PainelOperacoesWms({ partes, podeGravar, aoMudar }: { partes: readonly ParteWms[]; podeGravar: boolean; aoMudar?: () => void }) {
  const lista = partes.join(',')
  const mostra = (p: ParteWms) => partes.includes(p)
  const [indicadores, setIndicadores] = useState<IndicadoresWms | null>(null)
  const [parametros, setParametros] = useState<Record<keyof ParametrosCiclico, string>>({ diasA: '', diasB: '', diasC: '', porVez: '' })
  const [caminho, setCaminho] = useState<Caminho | null>(null)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState<Aviso>(null)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    const usa = (p: ParteWms) => lista.split(',').includes(p)
    try {
      const [i, c, rota] = await Promise.all([
        usa('indicadores') ? clienteHttp.get<{ indicadores: IndicadoresWms }>('/estoque-enderecos/indicadores') : null,
        // Só os prazos: a lista de contagens fica em Inventário.
        usa('prazos') ? clienteHttp.get<{ parametros: ParametrosCiclico }>('/estoque-enderecos/inventario-ciclico', { params: { limite: 1 } }) : null,
        usa('caminho') ? clienteHttp.get<Caminho>('/estoque-enderecos/caminho') : null,
      ])
      if (rota) setCaminho(rota.data)
      if (i) setIndicadores(i.data.indicadores)
      if (c) {
        const p = c.data.parametros
        setParametros({ diasA: String(p.diasA), diasB: String(p.diasB), diasC: String(p.diasC), porVez: String(p.porVez) })
      }
      setErro('')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível carregar o painel do WMS.'))
    }
  }, [lista])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function executar(acao: () => Promise<string>) {
    setOcupado(true)
    setAviso(null)
    try {
      const texto = await acao()
      setAviso({ tipo: 'ok', texto })
      await carregar()
      aoMudar?.()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }

  function mudarSerpentina(serpentina: boolean) {
    void executar(async () => {
      await clienteHttp.put('/estoque-enderecos/caminho', { serpentina })
      return serpentina ? 'Caminho em serpentina ligado. Vale para as próximas missões e tarefas.' : 'Caminho em serpentina desligado.'
    })
  }

  function salvarParametros(e: FormEvent) {
    e.preventDefault()
    void executar(async () => {
      await clienteHttp.put('/estoque-enderecos/inventario-ciclico', parametros)
      return 'Prazos do inventário cíclico salvos.'
    })
  }

  const cartoes = indicadores
    ? [
        {
          id: 'acuracia',
          rotulo: 'Acurácia do inventário',
          valor: pct(indicadores.acuraciaInventario.percentual),
          detalhe: `${indicadores.acuraciaInventario.certas} de ${indicadores.acuraciaInventario.contagens} contagens bateram (90 dias)`,
        },
        {
          id: 'ocupacao',
          rotulo: 'Ocupação dos endereços',
          valor: pct(indicadores.ocupacao.percentual),
          detalhe: `${indicadores.ocupacao.ocupados} de ${indicadores.ocupacao.enderecosAtivos} endereços ativos com saldo`,
        },
        {
          id: 'sem-endereco',
          rotulo: 'Mercadoria a endereçar',
          valor: `${indicadores.aEnderecar.produtos} produto(s)`,
          detalhe: `${formatarQtd(indicadores.aEnderecar.unidades)} unidade(s) esperando guarda`,
          alerta: indicadores.aEnderecar.produtos > 0,
        },
        {
          id: 'guarda',
          rotulo: 'Guarda',
          valor: `${indicadores.guarda.abertas} aberta(s)`,
          detalhe:
            indicadores.guarda.tempoMedioHoras == null
              ? 'Sem guarda concluída em 30 dias'
              : `Tempo médio ${indicadores.guarda.tempoMedioHoras.toLocaleString('pt-BR')} h (${indicadores.guarda.concluidas30Dias} em 30 dias)`,
        },
        {
          id: 'picking',
          rotulo: 'Pickings abaixo do mínimo',
          valor: String(indicadores.pickingsAbaixoDoMinimo),
          detalhe: `${indicadores.reposicoesAbertas} reposição(ões) aberta(s)`,
          alerta: indicadores.pickingsAbaixoDoMinimo > 0,
        },
        {
          id: 'contagens',
          rotulo: 'Contagens vencidas',
          valor: String(indicadores.contagensVencidas),
          detalhe: `${indicadores.contagensAbertas} em aberto · ${indicadores.enderecosBloqueados} endereço(s) bloqueado(s)`,
          alerta: indicadores.contagensVencidas > 0,
        },
        {
          id: 'entregas',
          rotulo: 'Entregas no prazo',
          valor: pct(indicadores.entregasNoPrazo.percentual),
          detalhe: `${indicadores.entregasNoPrazo.noPrazo} de ${indicadores.entregasNoPrazo.entregas} entregas agendadas (30 dias)`,
        },
        {
          id: 'curva',
          rotulo: 'Endereços por curva ABC',
          valor: `A ${indicadores.enderecosPorClasse.A} · B ${indicadores.enderecosPorClasse.B} · C ${indicadores.enderecosPorClasse.C}`,
          detalhe: 'Pelo valor que saiu nos últimos 90 dias',
        },
      ]
    : []

  return (
    <div className="space-y-4">
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}

      {mostra('indicadores') ? (
<section aria-labelledby="titulo-indicadores-wms" className="space-y-2">
        <h2 id="titulo-indicadores-wms" className="font-semibold">
          Indicadores do depósito
        </h2>
        {!indicadores && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
        <dl className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {cartoes.map((c) => (
            <div key={c.id} id={`indicador-wms-${c.id}`} className="rounded-lg border-2 border-border bg-card p-3">
              <dt className="text-sm text-muted-foreground">{c.rotulo}</dt>
              <dd className={cn('text-lg font-bold', c.alerta && 'text-amber-700')}>
                {c.valor}
                {c.alerta ? <span className="ml-1 text-xs font-semibold">(atenção)</span> : null}
              </dd>
              <dd className="text-xs text-muted-foreground">{c.detalhe}</dd>
            </div>
          ))}
        </dl>
      </section>
) : null}

      {aviso ? (
        <p role={aviso.tipo === 'erro' ? 'alert' : 'status'} className={cn('text-sm', aviso.tipo === 'erro' ? 'text-destructive' : 'text-emerald-700')}>
          {aviso.texto}
        </p>
      ) : null}

      {mostra('caminho') ? (
<section aria-labelledby="titulo-caminho" className="space-y-2 rounded-lg border-2 border-border bg-card p-4">
        <h2 id="titulo-caminho" className="font-semibold">
          Caminho da separação
        </h2>
        <p className="text-sm text-muted-foreground">
          A missão de separação segue a ordem dos endereços em Estoque e endereços › Endereços (arraste as ruas e os prédios para a ordem em
          que a pessoa anda). Em serpentina, as ruas alternam o sentido: sobe uma, desce a outra, sem voltar vazio.
        </p>
        <div className="flex items-center gap-2">
          <input
            id="caminho-serpentina"
            name="caminho-serpentina"
            type="checkbox"
            className="size-5"
            checked={caminho?.parametros.serpentina ?? false}
            disabled={ocupado || !podeGravar || !caminho}
            onChange={(e) => mudarSerpentina(e.target.checked)}
          />
          <label htmlFor="caminho-serpentina" className="text-sm font-medium">
            Caminho em serpentina: {caminho?.parametros.serpentina ? 'ligado' : 'desligado'}
          </label>
        </div>
        {caminho?.amostra.length ? (
          <p id="caminho-amostra" className="text-sm">
            Ordem atual ({caminho.total} endereços): <span className="font-mono">{caminho.amostra.slice(0, 24).join(' → ')}</span>
            {caminho.total > 24 ? ' → …' : ''}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Nenhum endereço cadastrado ainda.</p>
        )}
      </section>
) : null}

      {mostra('prazos') ? (
        <section aria-labelledby="titulo-prazos-contagem" className="space-y-3 rounded-lg border-2 border-border bg-card p-4">
          <div>
            <h2 id="titulo-prazos-contagem" className="font-semibold">
              De quanto em quanto tempo contar cada endereço
            </h2>
            <p className="text-sm text-muted-foreground">O prazo segue o giro do produto (curva ABC, pelo valor que saiu em 90 dias).</p>
          </div>
        <form className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:items-end" onSubmit={salvarParametros}>
          {CAMPOS_CICLICO.map(({ campo, rotulo, ajuda }) => (
            <div key={campo} className="space-y-1">
              <label htmlFor={`ciclico-${campo}`} className="text-sm font-medium">
                {rotulo}
              </label>
              <input
                id={`ciclico-${campo}`}
                name={`ciclico-${campo}`}
                inputMode="numeric"
                className={classesCampo}
                value={parametros[campo]}
                disabled={!podeGravar}
                aria-describedby={`ciclico-${campo}-ajuda`}
                onChange={(e) => setParametros((p) => ({ ...p, [campo]: e.target.value }))}
              />
              <p id={`ciclico-${campo}-ajuda`} className="text-xs text-muted-foreground">
                {ajuda}
              </p>
            </div>
          ))}
          <div className="flex flex-wrap gap-2 sm:col-span-2 lg:col-span-4">
            <Button type="submit" variant="outline" disabled={ocupado || !podeGravar}>
              Salvar prazos
            </Button>
          </div>
        </form>
        </section>
      ) : null}
    </div>
  )
}
