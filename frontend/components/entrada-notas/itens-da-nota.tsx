'use client'

import { useEffect, useRef, useState } from 'react'
import { ItemVinculoCadastroGrid } from '@/components/entrada-notas/item-vinculo-cadastro-grid'
import { ModalConciliarProduto, type ProdutoBuscaConciliar } from '@/components/entrada-notas/modal-conciliar-produto'
import type { ExecutarNaNota, ItemDaNota, NotaAberta } from '@/components/entrada-notas/tipos-da-nota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { clienteHttp } from '@/services/api'

const falta = (i: ItemDaNota) => !i.produtoId || !!i.conversaoPendente

/** Começo da descrição, sem medidas nem códigos: a busca exige todas as palavras, e mais que duas quase nunca acham. */
const primeirasPalavras = (descricao: string | null) => (descricao?.match(/[\p{L}]{3,}/gu) ?? []).slice(0, 2).join(' ')

type Janela = { itemId: string; produto: ProdutoBuscaConciliar | null; fator: number | null }

export function ItensDaNota({ nota, ocupado, executar }: { nota: NotaAberta; ocupado: boolean; executar: ExecutarNaNota }) {
  const revenda = nota.destino === 'revenda'
  const podeLigar = nota.situacaoCompra === 'vinculo' && revenda
  const pendentes = podeLigar ? nota.itens.filter(falta) : []
  // Uso e consumo, recusada ou já recebida antes: a nota não entra no estoque e o item pode ficar sem produto.
  const semLigar = !podeLigar && nota.itens.some(falta)
  const [soPendentes, setSoPendentes] = useState(false)
  const [janela, setJanela] = useState<Janela | null>(null)
  const [busca, setBusca] = useState('')
  const [marca, setMarca] = useState('')
  const [produtos, setProdutos] = useState<ProdutoBuscaConciliar[]>([])
  const [buscando, setBuscando] = useState(false)
  const [erro, setErro] = useState('')
  const pedido = useRef(0)
  const aberta = !!janela

  function abrir(item: ItemDaNota, produto: ProdutoBuscaConciliar | null = null, fator: number | null = null) {
    setJanela({ itemId: item.id, produto, fator })
    setBusca(primeirasPalavras(item.descricao))
    setMarca('')
    setProdutos([])
    setErro('')
  }

  useEffect(() => {
    const q = busca.trim()
    const daMarca = marca.trim()
    const meu = ++pedido.current
    if (!aberta || (q.length < 2 && daMarca.length < 2)) {
      setProdutos([])
      setBuscando(false)
      return
    }
    setBuscando(true)
    const relogio = setTimeout(async () => {
      try {
        const { data } = await clienteHttp.get<{ produtos?: ProdutoBuscaConciliar[] }>('/produtos', {
          params: { pagina: 1, limite: 20, resumo: 'true', ...(q.length >= 2 ? { q } : {}), ...(daMarca.length >= 2 ? { marca: daMarca } : {}) },
        })
        if (meu !== pedido.current) return
        setProdutos(data.produtos ?? [])
        setErro('')
      } catch {
        if (meu === pedido.current) setErro('Não foi possível buscar produtos. Tente de novo.')
      } finally {
        if (meu === pedido.current) setBuscando(false)
      }
    }, 250)
    return () => clearTimeout(relogio)
  }, [busca, marca, aberta])

  async function resolver(caminho: string, corpo: Record<string, unknown>, mensagem: string) {
    const falhou = await executar(caminho, { itemId: janela!.itemId, ...corpo }, mensagem)
    if (falhou) setErro(falhou)
    else setJanela(null)
  }

  const visiveis = soPendentes && pendentes.length ? pendentes : nota.itens
  return (
    <CardPadrao
      titulo={`Itens da nota (${nota.itens.length})`}
      descricao={
        !revenda
          ? 'Esta nota não entra no estoque: os itens não precisam ser ligados a produtos.'
          : pendentes.length
            ? `${pendentes.length} de ${nota.itens.length} ainda precisam de você. A resposta fica guardada para as próximas notas deste fornecedor.`
            : semLigar
              ? 'Esta nota não entra no estoque: ficaram itens sem produto ligado.'
              : 'Todos os itens estão ligados a produtos da loja.'
      }
      acoes={
        pendentes.length > 0 && pendentes.length < nota.itens.length ? (
          <Button type="button" variant="outline" size="lg" aria-pressed={soPendentes} onClick={() => setSoPendentes((v) => !v)}>
            {soPendentes ? 'Mostrar todos os itens' : 'Mostrar só os que faltam'}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        {visiveis.map((item) => (
          <ItemVinculoCadastroGrid
            key={item.id}
            item={item}
            finalizada={!podeLigar}
            acao={ocupado}
            permitirAcoesVinculo={podeLigar}
            vinculoNaoExigido={!revenda || semLigar}
            onAbrirBusca={() => abrir(item)}
            onInformarConversao={() => {
              // Ligado sozinho em outra unidade: o 1 é só um palpite e não aparece preenchido.
              const palpite = item.conversaoPendente && (item.itensPorEmbalagem ?? 1) === 1
              abrir(item, item.produto, palpite ? null : item.itensPorEmbalagem ?? 1)
            }}
            onConfirmarSugestao={() => abrir(item, item.sugestaoProduto ?? null)}
            onDesvincular={() => void executar('/desvincular-item', { itemId: item.id }, 'Item desligado do produto.')}
          />
        ))}
      </div>
      <ModalConciliarProduto
        aberto={aberta}
        item={nota.itens.find((i) => i.id === janela?.itemId) ?? null}
        fornecedorId={nota.fornecedor?.id ?? null}
        produtoInicial={janela?.produto ?? null}
        fatorInicial={janela?.fator ?? null}
        buscaProduto={busca}
        buscaMarca={marca}
        produtos={produtos}
        carregando={buscando}
        acao={ocupado}
        erroBusca={erro}
        onBuscaProdutoChange={setBusca}
        onBuscaMarcaChange={setMarca}
        onVincular={(produtoId, itensPorEmbalagem) => resolver('/vincular-item', { produtoId, ...(itensPorEmbalagem ? { itensPorEmbalagem } : {}) }, 'Item ligado ao produto.')}
        onCriar={(produto) => void resolver('/criar-produto', produto, 'Produto criado e ligado ao item. Complete o preço de venda em Precificação.')}
        onFechar={() => setJanela(null)}
      />
    </CardPadrao>
  )
}
