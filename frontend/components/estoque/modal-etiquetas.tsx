'use client'

/**
 * Etiquetas com código de barras, num lugar só: a mesma janela abre em Onde está e em Endereços,
 * já preenchida com o produto, o endereço ou a rua de onde a pessoa veio.
 */
import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { Modal } from '@/components/ui/modal'
import { AvisoDaTela, EscolhaEmBotoes, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { LIMITE_DE_ETIQUETAS, etiquetasDeEndereco, tentarImprimir } from '@/lib/imprimir-etiquetas'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

type ProdutoEtiqueta = { id: string; nome: string; sku: string | null; codigoBarras: string | null; unidade: string }
export type PedidoDeEtiquetas = { tipo: 'endereco'; inicio?: string } | { tipo: 'produto'; produtoId: string }

type Props = {
  pedido: PedidoDeEtiquetas
  /** Códigos já carregados pela tela Endereços; sem eles, a janela busca. */
  enderecos?: string[]
  /** Etiqueta de produto pede a tela Onde está no cargo. */
  comProdutos: boolean
  aoFechar: () => void
}

export function ModalEtiquetas({ pedido, enderecos: enderecosDaTela, comProdutos, aoFechar }: Props) {
  const [tipo, setTipo] = useState<'endereco' | 'produto'>(pedido.tipo)
  const [inicio, setInicio] = useState(pedido.tipo === 'endereco' ? pedido.inicio ?? '' : '')
  const [produtoId, setProdutoId] = useState(pedido.tipo === 'produto' ? pedido.produtoId : '')
  const [copias, setCopias] = useState('1')
  const [buscados, setBuscados] = useState<{ enderecos: string[]; produtos: ProdutoEtiqueta[] } | null>(null)
  const [aviso, setAviso] = useState<AvisoTela>(null)

  useEffect(() => {
    if (!comProdutos) return
    clienteHttp
      .get<{ enderecos: string[]; produtos: ProdutoEtiqueta[] }>('/estoque-enderecos/etiquetas')
      .then(({ data }) => setBuscados(data))
      .catch((falha) => setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível carregar as etiquetas.') }))
  }, [comProdutos])

  const enderecos = enderecosDaTela ?? buscados?.enderecos ?? null
  const escolhidos = useMemo(() => {
    const termo = inicio.trim().toUpperCase()
    return (enderecos ?? []).filter((c) => c.toUpperCase().startsWith(termo))
  }, [enderecos, inicio])
  const quantas = Math.min(escolhidos.length, LIMITE_DE_ETIQUETAS)

  function imprimir() {
    if (tipo === 'endereco') return setAviso(tentarImprimir(etiquetasDeEndereco(escolhidos.slice(0, LIMITE_DE_ETIQUETAS))))
    const p = buscados?.produtos.find((x) => x.id === produtoId)
    if (!p) return setAviso({ tipo: 'erro', texto: 'Escolha o produto.' })
    const codigo = (p.codigoBarras || p.sku || '').trim()
    if (!codigo) return setAviso({ tipo: 'erro', texto: `${p.nome} não tem código de barras nem SKU no cadastro.` })
    const n = Number(copias)
    if (!Number.isInteger(n) || n < 1 || n > 200) return setAviso({ tipo: 'erro', texto: 'Informe de 1 a 200 cópias.' })
    setAviso(tentarImprimir(Array.from({ length: n }, () => ({ codigo, titulo: p.nome, detalhe: `SKU ${p.sku ?? '—'} · ${p.unidade}` }))))
  }

  const carregando = tipo === 'endereco' ? enderecos == null : buscados == null
  return (
    <Modal
      aberto
      aoFechar={aoFechar}
      titulo="Imprimir etiquetas"
      largura="lg"
      rodape={
        <>
          <Button type="button" variant="outline" className="h-11" onClick={aoFechar}>
            Fechar
          </Button>
          <Button type="button" name="imprimir-etiquetas" className="h-11" disabled={carregando || (tipo === 'endereco' ? !quantas : !produtoId)} onClick={imprimir}>
            {tipo === 'produto' ? 'Imprimir etiqueta do produto' : `Imprimir ${quantas} ${quantas === 1 ? 'etiqueta' : 'etiquetas'}`}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {comProdutos ? (
          <EscolhaEmBotoes
            nome="tipo-etiqueta"
            rotulo="Etiqueta de"
            opcoes={[
              { valor: 'endereco', rotulo: 'Endereços' },
              { valor: 'produto', rotulo: 'Produto' },
            ]}
            valor={tipo}
            aoMudar={(v) => {
              setTipo(v)
              setAviso(null)
            }}
          />
        ) : null}
        {tipo === 'endereco' ? (
          <div className="space-y-1.5">
            <label htmlFor="etiqueta-inicio-endereco" className="text-sm font-medium">
              Endereços que começam com
            </label>
            <input id="etiqueta-inicio-endereco" name="etiqueta-inicio-endereco" className={classesCampo} placeholder="Ex.: A-01 (vazio = todos)" value={inicio} onChange={(e) => setInicio(e.target.value)} />
            <p className="text-sm text-muted-foreground">
              {enderecos == null
                ? 'Carregando os endereços…'
                : escolhidos.length > LIMITE_DE_ETIQUETAS
                  ? `São ${escolhidos.length} endereços. Saem as ${LIMITE_DE_ETIQUETAS} primeiras; imprima o resto por rua.`
                  : escolhidos.length
                    ? `De ${escolhidos[0]} a ${escolhidos[escolhidos.length - 1]}.`
                    : 'Nenhum endereço começa assim.'}
            </p>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-[1fr_7rem]">
            <div className="min-w-0 space-y-1.5">
              <label htmlFor="etiqueta-produto" className="text-sm font-medium">
                Produto
              </label>
              <select id="etiqueta-produto" name="etiqueta-produto" className={classesCampo} value={produtoId} onChange={(e) => setProdutoId(e.target.value)}>
                <option value="">{buscados ? 'Escolha…' : 'Carregando…'}</option>
                {(buscados?.produtos ?? []).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                    {p.sku ? ` (${p.sku})` : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label htmlFor="etiqueta-copias" className="text-sm font-medium">
                Cópias
              </label>
              <input id="etiqueta-copias" name="etiqueta-copias" inputMode="numeric" className={classesCampo} value={copias} onChange={(e) => setCopias(e.target.value)} />
            </div>
          </div>
        )}
        <AvisoDaTela aviso={aviso} />
      </div>
    </Modal>
  )
}
