'use client'

/** Logística › Indicadores › Processo: cada etapa, o resultado dela e a meta. */
import { useEffect, useState } from 'react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import type { LinhaDoProcesso } from '@/lib/servidor/painel-logistica'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

const numero = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 })

export function ProcessoDaLogistica() {
  const { perfil } = useSessaoDoUsuario()
  const [linhas, setLinhas] = useState<LinhaDoProcesso[] | null>(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    clienteHttp
      .get<{ linhas: LinhaDoProcesso[] }>('/painel-logistica/processo')
      .then(({ data }) => setLinhas(data.linhas))
      .catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível carregar os indicadores do processo.')))
  }, [])

  const vePorEndereco = perfil?.ehAdmin || perfil?.paginasPermitidas.some((p) => p.chave === 'saldos-endereco')

  return (
    <div role="tabpanel" id="painel-indicadores-processo" aria-labelledby="aba-indicadores-processo" className="space-y-5">
      {erro ? (
        <p role="alert" className="text-sm text-destructive">
          {erro}
        </p>
      ) : null}
      {!linhas && !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null}
      {linhas ? (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <table className="w-full min-w-[40rem] text-sm">
            <caption className="sr-only">Etapas da logística</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50 text-left">
                <th className="px-3 py-2 font-medium">Etapa</th>
                <th className="px-3 py-2 font-medium">Medida</th>
                <th className="px-3 py-2 font-medium">Resultado</th>
                <th className="px-3 py-2 font-medium">Meta</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((l) => {
                const abaixo = l.resultado != null && (l.menorMelhor ? l.resultado > l.meta : l.resultado < l.meta)
                return (
                  <tr key={l.etapa} className="border-b border-border last:border-0">
                    <td className="px-3 py-3 font-medium">{l.etapa}</td>
                    <td className="px-3 py-3">
                      {l.medida}
                      <span className="block text-xs text-muted-foreground">{l.base}</span>
                    </td>
                    <td className={cn('px-3 py-3 font-semibold tabular-nums', abaixo && 'text-destructive')}>
                      {l.resultado == null ? 'Sem dados ainda' : `${numero(l.resultado)}${l.unidade}`}
                      {l.resultado != null ? <span className="block text-xs font-normal">{abaixo ? 'Fora da meta' : 'Na meta'}</span> : null}
                    </td>
                    <td className="px-3 py-3 tabular-nums">
                      {l.menorMelhor ? 'até ' : 'a partir de '}
                      {numero(l.meta)}
                      {l.unidade}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {vePorEndereco ? <PainelOperacoesWms partes={['indicadores']} podeGravar={false} /> : null}
    </div>
  )
}
