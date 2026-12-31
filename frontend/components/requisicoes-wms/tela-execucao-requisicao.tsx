'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { CampoLeitura, RetornoDaLeitura } from '@/components/logistica/campo-leitura'
import { useLeituraColetor } from '@/hooks/use-leitura-coletor'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import {
  etapaJaConferida,
  esperadoDaEtapa,
  podeConcluirExecucao,
  rotuloDoCampoDaEtapa,
  ROTULO_ETAPA_CONFERENCIA,
  rotuloDaTarefa,
  type EtapaConferencia,
  type RequisicaoWms,
} from '@/lib/requisicoes-wms'

type Props = {
  item: RequisicaoWms
  usuarioId: string
  ocupado: string | null
  erro: string
  onConferir: (etapa: EtapaConferencia, valor: string) => Promise<RequisicaoWms>
  onPausar: () => void
  onRetomar: () => void
  onConcluir: () => void
}

export function TelaExecucaoRequisicao({
  item,
  usuarioId,
  ocupado,
  erro,
  onConferir,
  onPausar,
  onRetomar,
  onConcluir,
}: Props) {
  const passos = item.passosExigidos ?? []
  // Digitou a quantidade errada: dá para informar de novo antes de concluir.
  const [corrigindo, setCorrigindo] = useState(false)
  const proximo = corrigindo && passos.includes('quantidade') ? 'quantidade' : passos.find((p) => !etapaJaConferida(item, p))
  const [valor, setValor] = useState('')
  const ehResponsavel = item.responsavelId === usuarioId
  const emExecucao = item.status === 'em_execucao'
  const pausada = item.status === 'pausada'
  const podeBipar = ehResponsavel && emExecucao && Boolean(proximo)

  // Leituras em sequência: cada uma vale para o passo em que a tarefa estiver na vez dela.
  const itemRef = useRef(item)
  const corrigindoRef = useRef(corrigindo)
  useEffect(() => {
    itemRef.current = item
  }, [item])
  useEffect(() => {
    corrigindoRef.current = corrigindo
  }, [corrigindo])
  const leitura = useLeituraColetor({
    ativo: ehResponsavel && emExecucao && passos.length > 0,
    enviar: async (lido, _, digitado) => {
      const agora = itemRef.current
      const exigidos = agora.passosExigidos ?? []
      const etapa = corrigindoRef.current && exigidos.includes('quantidade') ? 'quantidade' : exigidos.find((p) => !etapaJaConferida(agora, p))
      if (!etapa) throw new Error('Todos os passos já foram confirmados. Conclua a tarefa.')
      if (etapa === 'quantidade' && !digitado) throw new Error(`Agora é a quantidade: digite quanto foi. O código ${lido} não foi usado.`)
      itemRef.current = await onConferir(etapa, lido)
      corrigindoRef.current = false
    },
  })
  const enviandoLeitura = leitura.pendentes > 0

  useEffect(() => {
    setValor('')
  }, [proximo, podeBipar, item.id])

  // Quantidade gravada (de novo): volta para o próximo passo.
  useEffect(() => {
    setCorrigindo(false)
  }, [item.conferidoQuantidadeEm, item.id])

  function enviar(e: FormEvent) {
    e.preventDefault()
    if (!valor.trim()) return
    // Só o que foi escrito no campo da quantidade pode valer como quantidade.
    leitura.ler(valor, proximo === 'quantidade')
    setValor('')
  }

  if (!ehResponsavel) {
    return (
      <p className="text-sm text-destructive">
        Só o responsável desta requisição pode executar os passos.
      </p>
    )
  }

  return (
    <div className="mx-auto w-full max-w-[480px] space-y-4">
      <RetornoDaLeitura {...leitura} />
      <div className="rounded-lg border-2 border-border p-4 text-sm">
        <p className="font-medium">
          {item.tipoOperacao === 'armazenagem' ? 'Guardar' : rotuloDaTarefa(item)}
          {item.produtoSku ? ` · ${item.produtoSku}` : ''}
          {item.produtoNome ? ` · ${item.produtoNome}` : ''}
        </p>
        <p className="mt-1 text-muted-foreground">
          Pedido: {item.quantidade ?? '—'} {item.produtoUnidade ?? 'UN'}
          {item.qtdDisponivel != null ? ` · Disponível: ${item.qtdDisponivel} UN` : ''}
        </p>
        {item.tipoOperacao === 'armazenagem' ? (
          <>
            <p className="mt-2 break-all text-base font-semibold">Destino: {item.destinoCodigo || '—'}</p>
            {item.destinoSugeridoCodigo && item.destinoSugeridoCodigo !== item.destinoCodigo ? (
              <p role="status" className="mt-1 text-sm font-medium text-amber-700">
                Destino trocado pelo bipe. O sugerido era {item.destinoSugeridoCodigo}.
              </p>
            ) : item.destinoCodigo && item.destinoSugerido !== 'avaria' && item.destinoSugerido !== 'expedicao' && !item.conferidoDestinoEm ? (
              <p className="mt-1 text-xs text-muted-foreground">Vai guardar em outra posição? Bipe a etiqueta dela e o destino muda.</p>
            ) : null}
          </>
        ) : (
          <p className="mt-1 break-all text-muted-foreground">
            {(item.origemCodigo || '—') + ' → ' + (item.destinoCodigo || '—')}
          </p>
        )}
        {item.transferencia ? (
          <p role="status" className="mt-1 text-sm font-medium">
            {(item.emTransito ?? 0) > 0
              ? `Em trânsito: ${item.emTransito} ${item.produtoUnidade ?? 'UN'}. Na chegada, bipe a etiqueta do recebimento (${item.destinoCodigo || '—'}) e conclua.`
              : 'Depois de conferir a quantidade, a mercadoria fica em trânsito até você bipar o recebimento do outro galpão.'}
          </p>
        ) : null}
      </div>

      {item.faltaDestino ? (
        <p role="alert" className="text-sm text-destructive">
          {item.faltaDestino} Peça para preencherem o destino na ficha da requisição, em Painel › Todas as tarefas.
        </p>
      ) : null}
      {pausada ? (
        <p className="text-sm text-muted-foreground">Pausada. Retome para continuar a conferência.</p>
      ) : null}

      <ol className="space-y-3">
        {passos.map((etapa, idx) => {
          const ok = etapaJaConferida(item, etapa)
          const ativo = etapa === proximo && emExecucao
          return (
            <li
              key={etapa}
              className="rounded-lg border-2 border-border p-4"
            >
              <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                Passo {idx + 1}/{passos.length} · {ROTULO_ETAPA_CONFERENCIA[etapa]}
                {ok ? ' · OK' : ''}
              </p>
              <p className="mt-1 text-sm">Esperado: {esperadoDaEtapa(item, etapa) || '—'}</p>
              {etapa === 'quantidade' && ok && !ativo ? (
                <div className="mt-2 flex flex-wrap items-center gap-3">
                  <p className="text-sm font-medium">
                    Informado: {(item.qtdExecutada ?? 0).toLocaleString('pt-BR')} {item.produtoUnidade ?? 'UN'}
                    {item.tipoOperacao === 'armazenagem' && item.quantidade != null && (item.qtdExecutada ?? 0) < item.quantidade
                      ? ' (menos que o pedido: o restante fica em outra ordem)'
                      : ''}
                  </p>
                  {emExecucao ? (
                    <Button type="button" variant="outline" className="min-h-11" disabled={ocupado !== null} onClick={() => setCorrigindo(true)}>
                      Corrigir quantidade
                    </Button>
                  ) : null}
                </div>
              ) : null}
              {ativo ? (
                <form className="mt-3 space-y-3" onSubmit={enviar}>
                  {etapa === 'quantidade' ? (
                    <InputPadrao
                      rotulo={rotuloDoCampoDaEtapa(item, etapa)}
                      id={`conferencia-${etapa}`}
                      name={`conferencia-${etapa}`}
                      value={valor}
                      onChange={(ev) => setValor(ev.target.value)}
                      className="min-h-12 text-base"
                      autoFocus
                      autoComplete="off"
                      inputMode="decimal"
                    />
                  ) : (
                    <CampoLeitura
                      rotulo={rotuloDoCampoDaEtapa(item, etapa)}
                      id={`conferencia-${etapa}`}
                      value={valor}
                      onChange={(ev) => setValor(ev.target.value)}
                      autoFocus
                    />
                  )}
                  {etapa === 'origem' || etapa === 'destino' ? <LegendaEndereco texto={valor} /> : null}
                  <Button
                    type="submit"
                    className="min-h-12 w-full"
                    disabled={ocupado !== null || !valor.trim()}
                  >
                    Confirmar {ROTULO_ETAPA_CONFERENCIA[etapa].toLowerCase()}
                  </Button>
                </form>
              ) : null}
            </li>
          )
        })}
      </ol>

      {passos.length === 0 && emExecucao ? (
        <p className="text-sm text-muted-foreground">Nenhum bip exigido nesta ordem. Pode concluir.</p>
      ) : null}

      {erro ? <p className="text-sm text-destructive">{erro}</p> : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        {emExecucao ? (
          <Button
            type="button"
            variant="outline"
            className="min-h-12 flex-1"
            disabled={ocupado !== null || enviandoLeitura}
            onClick={onPausar}
          >
            Pausar
          </Button>
        ) : null}
        {pausada ? (
          <Button
            type="button"
            className="min-h-12 flex-1"
            disabled={ocupado !== null}
            onClick={onRetomar}
          >
            Retomar
          </Button>
        ) : null}
        <Button
          type="button"
          className="min-h-12 flex-1"
          disabled={ocupado !== null || enviandoLeitura || !podeConcluirExecucao(item, usuarioId)}
          onClick={onConcluir}
        >
          {item.tipoOperacao === 'armazenagem' ? 'Guardar' : 'Concluir'}
        </Button>
      </div>
    </div>
  )
}
