'use client'

/** Logística › Estoque e endereços › Inventário: diferenças para decidir, saídas da avaria e o plano de contagem por giro. */
import { useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { PainelAvaria } from '@/components/estoque/painel-avaria'
import { PainelAjustesInventario } from '@/components/estoque/painel-ajustes-inventario'
import { PainelOperacoesWms } from '@/components/estoque/painel-operacoes-wms'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { abreParametrosDaLogistica } from '@/lib/filtrar-abas-pagina'

export default function PaginaInventario() {
  const [versao, setVersao] = useState(0)
  const { perfil } = useSessaoDoUsuario()
  // Os prazos moram em Configurações; quem não abre Configurações continua ajustando aqui.
  const prazosAqui = !!perfil && !abreParametrosDaLogistica(perfil)
  return (
    <ProtegerRota chaveDaPagina="saldos-endereco">
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <TituloPagina subtitulo={`A contagem é às cegas e chega a cada pessoa pela Minha missão. ${prazosAqui ? 'Os prazos ficam no fim desta tela.' : 'Os prazos ficam em Configurações › Logística › Estoque e inventário.'}`}>Inventário</TituloPagina>
        <PainelAjustesInventario aoMudar={() => setVersao((v) => v + 1)} />
        <PainelAvaria aoMudar={() => setVersao((v) => v + 1)} />
        <PainelOperacoesWms key={versao} partes={['plano']} podeGravar />
        {prazosAqui ? <PainelOperacoesWms partes={['prazos']} podeGravar aoMudar={() => setVersao((v) => v + 1)} /> : null}
      </div>
    </ProtegerRota>
  )
}
