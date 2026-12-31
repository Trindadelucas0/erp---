'use client'

/**
 * Etiquetas com código de barras, num lugar só: a mesma janela abre em Onde está e em Endereços,
 * já preenchida com o produto, o endereço ou a rua de onde a pessoa veio.
 */
import { useEffect, useMemo, useState } from 'react'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { Modal } from '@/components/ui/modal'
import { AvisoDaTela, EscolhaEmBotoes, type AvisoTela } from '@/components/estoque/pecas-estoque'
import {
  LIMITE_DE_ETIQUETAS,
  LIMITES_ETIQUETA,
  TAMANHO_PADRAO,
  etiquetasDeEndereco,
  guardarTamanhoEtiqueta,
  lerTamanhoEtiqueta,
  medidaValida,
  tentarImprimir,
  type Etiqueta,
  type TamanhoEtiqueta,
} from '@/lib/imprimir-etiquetas'
import { useLocaisDoDeposito } from '@/hooks/use-locais-do-deposito'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { lerEnderecoDigitado } from '@/lib/legenda-endereco'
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
  const [guardado] = useState(lerTamanhoEtiqueta)
  const [papel, setPapel] = useState<'padrao' | 'outro' | 'folha'>(
    guardado === 'folha' ? 'folha' : guardado.largura === TAMANHO_PADRAO.largura && guardado.altura === TAMANHO_PADRAO.altura ? 'padrao' : 'outro'
  )
  const [largura, setLargura] = useState(String(guardado === 'folha' ? TAMANHO_PADRAO.largura : guardado.largura).replace('.', ','))
  const [altura, setAltura] = useState(String(guardado === 'folha' ? TAMANHO_PADRAO.altura : guardado.altura).replace('.', ','))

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
  const locais = useLocaisDoDeposito(inicio, tipo === 'endereco')
  const problemaNoLocal = !!lerEnderecoDigitado(inicio, { locais })?.problema
  const quantas = Math.min(escolhidos.length, LIMITE_DE_ETIQUETAS)

  function tamanhoEscolhido(): TamanhoEtiqueta | null {
    if (papel === 'folha') return 'folha'
    if (papel === 'padrao') return TAMANHO_PADRAO
    const numero = (t: string) => (t.trim() ? Number(t.trim().replace(',', '.')) : NaN)
    const medida = { largura: numero(largura), altura: numero(altura) }
    return medidaValida(medida) ? medida : null
  }

  /** Imprime e guarda o tamanho: as outras telas deste computador passam a usar o mesmo. */
  function mandar(etiquetas: Etiqueta[]) {
    const tamanho = tamanhoEscolhido()
    if (!tamanho) {
      const { largura: l, altura: a } = LIMITES_ETIQUETA
      return setAviso({ tipo: 'erro', texto: `Informe a largura de ${l.min} a ${l.max} mm e a altura de ${a.min} a ${a.max} mm.` })
    }
    const resultado = tentarImprimir(etiquetas, tamanho)
    if (resultado.tipo === 'ok') guardarTamanhoEtiqueta(tamanho)
    setAviso(resultado)
  }

  function imprimir() {
    if (tipo === 'endereco') return mandar(etiquetasDeEndereco(escolhidos.slice(0, LIMITE_DE_ETIQUETAS)))
    const p = buscados?.produtos.find((x) => x.id === produtoId)
    if (!p) return setAviso({ tipo: 'erro', texto: 'Escolha o produto.' })
    const codigo = (p.codigoBarras || p.sku || '').trim()
    if (!codigo) return setAviso({ tipo: 'erro', texto: `${p.nome} não tem código de barras nem SKU no cadastro.` })
    const n = Number(copias)
    if (!Number.isInteger(n) || n < 1 || n > 200) return setAviso({ tipo: 'erro', texto: 'Informe de 1 a 200 cópias.' })
    mandar(Array.from({ length: n }, () => ({ codigo, titulo: p.nome, detalhe: `SKU ${p.sku ?? '—'} · ${p.unidade}` })))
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
            <LegendaEndereco texto={inicio} locais={locais} aoTrocar={setInicio} />
            <p className={problemaNoLocal ? 'hidden' : 'text-sm text-muted-foreground'}>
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
        <div className="space-y-1.5">
          <label htmlFor="etiqueta-tamanho" className="text-sm font-medium">
            Tamanho da etiqueta
          </label>
          <select
            id="etiqueta-tamanho"
            name="etiqueta-tamanho"
            className={classesCampo}
            value={papel}
            onChange={(e) => {
              setPapel(e.target.value as typeof papel)
              setAviso(null)
            }}
          >
            <option value="padrao">
              Etiqueta de {TAMANHO_PADRAO.largura} x {TAMANHO_PADRAO.altura} mm (Zebra)
            </option>
            <option value="outro">Etiqueta de outro tamanho</option>
            <option value="folha">Folha comum, 2 colunas</option>
          </select>
          {papel === 'outro' ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="etiqueta-largura" className="text-sm font-medium">
                  Largura (mm)
                </label>
                <input id="etiqueta-largura" name="etiqueta-largura" inputMode="decimal" className={classesCampo} value={largura} onChange={(e) => setLargura(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="etiqueta-altura" className="text-sm font-medium">
                  Altura (mm)
                </label>
                <input id="etiqueta-altura" name="etiqueta-altura" inputMode="decimal" className={classesCampo} value={altura} onChange={(e) => setAltura(e.target.value)} />
              </div>
            </div>
          ) : null}
          <p className="text-sm text-muted-foreground">
            {papel === 'folha' ? 'Para impressora comum, em papel A4.' : 'Sai uma etiqueta por vez. Na janela de impressão, use margens "Nenhuma" e escala 100%.'} Ao imprimir, este computador guarda o tamanho, que vale
            também para as etiquetas de entregas e de notas.
          </p>
        </div>
        <AvisoDaTela aviso={aviso} />
      </div>
    </Modal>
  )
}
