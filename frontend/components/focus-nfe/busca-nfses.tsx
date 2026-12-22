'use client'

import Link from 'next/link'
import { Button } from '@/components/ui/button'
import { QuadroBuscaFocus, type SituacaoDaBusca } from '@/components/focus-nfe/quadro-busca-focus'

type Dados = SituacaoDaBusca & { totais: { lancar: number; conferir: number; lendo: number; lancada: number } }

/** Busca de NFS-e (serviço tomado) na Focus. A conferência fica em Contas a pagar › Notas de serviço. */
export function BuscaDeNfses() {
  return (
    <QuadroBuscaFocus<Dados>
      id="nfses"
      nome="NFS-e"
      titulo="Busca automática de NFS-e (notas de serviço)"
      descricao="O sistema consulta sozinho as notas de serviço emitidas contra a empresa. Cada uma só vira conta a pagar depois que alguém confere."
      aviso={
        <>
          Vêm <strong>só as notas do padrão Nacional</strong>: a do prestador que emite apenas no sistema da prefeitura continua chegando por fora. No painel da
          Focus, o recebimento de NFS-e Nacional precisa estar ligado e pede o certificado digital da empresa; confira antes o preço. A data inicial definida lá
          não pode ser mudada depois.
        </>
      }
    >
      {(dados) => (
        <div className="space-y-2 text-sm">
          <p>
            Para conferir: {dados.totais.lancar + dados.totais.conferir} · Já em contas a pagar: {dados.totais.lancada} · Esperando o arquivo: {dados.totais.lendo}
          </p>
          <Button asChild variant="outline" className="min-h-10">
            <Link href="/contas-a-pagar/notas-servico">Abrir notas de serviço</Link>
          </Button>
        </div>
      )}
    </QuadroBuscaFocus>
  )
}
