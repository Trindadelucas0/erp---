import { CardPadrao } from '@/components/ui/card-padrao'

/**
 * Portal do fornecedor fora do ar: as páginas de login e de pedido existem, mas a API delas ainda
 * não. Em vez de um formulário que sempre dá erro, quem abrir o endereço lê este aviso.
 * Quando a API existir, basta apagar este arquivo.
 */
export default function LayoutPortalFornecedor() {
  return (
    <main className="mx-auto w-full max-w-lg p-4">
      <CardPadrao titulo="Portal do fornecedor" descricao="Indisponível no momento">
        <p className="text-sm">
          O portal ainda não está em funcionamento. Para receber ou responder um pedido de compra, fale
          diretamente com o comprador.
        </p>
      </CardPadrao>
    </main>
  )
}