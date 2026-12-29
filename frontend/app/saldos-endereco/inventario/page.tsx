'use client'

/** Logística › Estoque e endereços › Inventário: primeiro o que espera decisão, depois as contagens e a avaria. */
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { ContagensPorGiro } from '@/components/estoque/inventario/contagens'
import { DecisoesDoSupervisor, type DadosAjustes, type DadosAvaria } from '@/components/estoque/inventario/decisoes-do-supervisor'
import { PainelNaAvaria } from '@/components/estoque/inventario/na-avaria'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { Button } from '@/components/ui/button'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { useLiberacao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { abreParametrosDaLogistica } from '@/lib/filtrar-abas-pagina'
import { clienteHttp } from '@/services/api'

function ConteudoInventario() {
  const { perfil } = useSessaoDoUsuario()
  const podeGravar = useLiberacao('saldos-endereco', 'edit')
  const [versao, setVersao] = useState(0)
  const [dados, setDados] = useState<{ ajustes: DadosAjustes; avaria: DadosAvaria } | null>(null)
  const [erro, setErro] = useState('')
  const [prazosAbertos, setPrazosAbertos] = useState(false)
  const mudou = useCallback(() => setVersao((v) => v + 1), [])

  useEffect(() => {
    let valida = true
    Promise.all([clienteHttp.get<DadosAjustes>('/estoque-enderecos/ajustes-inventario'), clienteHttp.get<DadosAvaria>('/estoque-enderecos/avaria')])
      .then(([ajustes, avaria]) => {
        if (!valida) return
        setDados({ ajustes: ajustes.data, avaria: avaria.data })
        setErro('')
      })
      .catch((falha) => valida && setErro(extrairMensagemApi(falha, 'Não foi possível carregar as decisões e a avaria.')))
    return () => {
      valida = false
    }
  }, [versao])

  // Quem chega por "Ver avaria" (#avaria) espera o painel existir para rolar até ele.
  const carregou = dados != null
  useEffect(() => {
    if (carregou && window.location.hash === '#avaria') document.getElementById('avaria')?.scrollIntoView()
  }, [carregou])

  return (
    <div className="w-full space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TituloPagina>Inventário</TituloPagina>
        {/* Os prazos moram em Configurações; quem não abre Configurações ajusta aqui mesmo. */}
        {abreParametrosDaLogistica(perfil) ? (
          <Button asChild variant="outline" className="h-11">
            <Link href="/configuracoes?aba=logistica&secao=inventario">Prazos de contagem</Link>
          </Button>
        ) : (
          <Button type="button" name="prazos-de-contagem" variant="outline" className="h-11" aria-expanded={prazosAbertos} onClick={() => setPrazosAbertos((a) => !a)}>
            {prazosAbertos ? 'Fechar os prazos' : 'Prazos de contagem'}
          </Button>
        )}
      </div>
      {prazosAbertos ? <PainelOperacoesWms partes={['prazos']} podeGravar={podeGravar} aoMudar={mudou} /> : null}
      {erro ? <p role="alert" className="text-sm text-destructive">{erro}</p> : null}
      {dados ? <DecisoesDoSupervisor ajustes={dados.ajustes} avaria={dados.avaria} aoMudar={mudou} /> : erro ? null : <p className="text-sm text-muted-foreground">Carregando…</p>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_25rem]">
        <ContagensPorGiro versao={versao} podeGravar={podeGravar} aoMudar={mudou} />
        {dados ? <PainelNaAvaria dados={dados.avaria} podeGravar={podeGravar} aoMudar={mudou} /> : null}
      </div>
    </div>
  )
}

export default function PaginaInventario() {
  return (
    <ProtegerRota chaveDaPagina="saldos-endereco">
      <ConteudoInventario />
    </ProtegerRota>
  )
}
