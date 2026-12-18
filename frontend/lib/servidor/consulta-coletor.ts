/**
 * Consulta rápida do coletor: a pessoa bipa um produto ou um endereço e vê o que há ali.
 *   GET /consulta-coletor?codigo=...
 * Só leitura. Um código que é endereço e produto ao mesmo tempo é tratado como endereço.
 */
import { lerCodigoProduto, normalizarCodigo } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { saldosDoProduto } from '@/lib/servidor/estoque'
import { ErroLogistica } from '@/lib/servidor/logistica'

const soLetrasENumeros = (v: unknown) => normalizarCodigo(v).replace(/[^A-Z0-9]/g, '')

export type ConsultaColetor =
  | {
      tipo: 'produto'
      produtoId: string
      nome: string
      sku: string | null
      unidade: string
      fotoUrl: string | null
      /** Código lido era de caixa fechada: quantas unidades ela tem. */
      caixaCom: number | null
      fisico: number
      reservado: number
      disponivel: number
      enderecos: { endereco: string; quantidade: number }[]
    }
  | {
      tipo: 'endereco'
      endereco: string
      itens: { produtoId: string; nome: string; sku: string | null; unidade: string; quantidade: number }[]
    }

export function consultaRapida(banco: Banco, codigoLido: unknown): ConsultaColetor {
  const codigo = normalizarCodigo(codigoLido)
  if (!codigo) throw new ErroLogistica('Bipe ou digite o código de um produto ou de um endereço.')
  const produtos = colecao(banco, 'produtos')
  const saldos = colecao(banco, 'saldosEndereco')
  const nomeDe = (p: Registro | undefined) => String(p?.nomeVenda ?? p?.nome ?? p?.descricao ?? 'Produto')

  const chave = soLetrasENumeros(codigo)
  const noEndereco = saldos.filter((s) => soLetrasENumeros(s.endereco) === chave)
  if (noEndereco.length) {
    return {
      tipo: 'endereco',
      endereco: String(noEndereco[0].endereco),
      itens: noEndereco
        .filter((s) => (Number(s.quantidade) || 0) !== 0)
        .map((s) => {
          const p = produtos.find((x) => x.id === s.produtoId)
          return { produtoId: String(s.produtoId), nome: nomeDe(p), sku: (p?.sku as string) ?? null, unidade: String(p?.unidade ?? 'UN'), quantidade: Number(s.quantidade) || 0 }
        })
        .sort((a, b) => a.nome.localeCompare(b.nome)),
    }
  }

  for (const p of produtos) {
    const leitura = lerCodigoProduto(codigo, p)
    if (!leitura) continue
    const id = String(p.id)
    const saldo = saldosDoProduto(banco, id)
    return {
      tipo: 'produto',
      produtoId: id,
      nome: nomeDe(p),
      sku: (p.sku as string) ?? null,
      unidade: String(p.unidade ?? 'UN'),
      fotoUrl: (p.urlFotoMiniatura as string | null | undefined) ?? null,
      caixaCom: leitura.embalagem ? leitura.fator : null,
      fisico: saldo.qtdFisica,
      reservado: saldo.qtdReservada,
      disponivel: saldo.qtdDisponivel,
      enderecos: saldos
        .filter((s) => s.produtoId === id && (Number(s.quantidade) || 0) !== 0)
        .map((s) => ({ endereco: String(s.endereco), quantidade: Number(s.quantidade) || 0 }))
        .sort((a, b) => a.endereco.localeCompare(b.endereco)),
    }
  }
  throw new ErroLogistica(`Nenhum produto ou endereço com o código "${String(codigoLido).trim()}".`, 404)
}