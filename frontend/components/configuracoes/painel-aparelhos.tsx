'use client'

/** Configurações › Logística › Aparelhos: totem de retirada, TV do cliente e coletores. */
import Link from 'next/link'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPainelCliente } from '@/components/entregas/card-painel-cliente'
import { ColetoresDaEquipe } from '@/components/logistica/coletores-da-equipe'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'

export function PainelAparelhos() {
  const { perfil } = useSessaoDoUsuario()
  const tem = (chave: string) => !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === chave))
  const mostra = { totem: tem('totem-retirada'), tv: tem('entregas'), coletores: tem('indicadores-separacao') }
  return (
    <div className="space-y-4">
      {mostra.totem ? (
        <CardPadrao titulo="Totem de retirada" descricao="O cliente digita o número do pedido ou o CPF/CNPJ e a separação começa. Abra no aparelho do balcão.">
          <Button asChild variant="outline">
            <Link href="/totem-retirada">Abrir o totem</Link>
          </Button>
        </CardPadrao>
      ) : null}
      {mostra.tv ? <CardPainelCliente /> : null}
      {mostra.coletores ? <ColetoresDaEquipe /> : null}
      {!mostra.totem && !mostra.tv && !mostra.coletores ? <p className="text-sm text-muted-foreground">Seu cargo não tem as telas Totem de retirada, Pedidos nem Painel da logística, que cuidam dos aparelhos.</p> : null}
    </div>
  )
}
