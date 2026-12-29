'use client'

/** O endereço escolhido no mapa ou na lista: o que há nele e o que dá para fazer. */
import Link from 'next/link'
import { useState } from 'react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { AvisoDaTela, Situacao, type AvisoTela } from '@/components/estoque/pecas-estoque'
import { Button } from '@/components/ui/button'
import { useLiberacao } from '@/hooks/use-permissao'
import { segmentosCodigoEnderecoWms } from '@/lib/endereco-wms'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { posicaoBloqueada, usoDaPosicao } from '@/lib/mapa-enderecos'
import { formatarQtd } from '@/lib/missoes-separacao'
import { pickingAbaixoDoMinimo } from '@/lib/saldo-endereco'
import type { PosicaoDoMapa, ProdutoNoEndereco } from '@/lib/servidor/wms'
import { clienteHttp } from '@/services/api'

type Ordem = { numero: number; quantidade: number | null }
type Props = {
  posicao: PosicaoDoMapa
  podeEditar: boolean
  aoMudar: () => void
  aoVoltar: () => void
  aoEditar: () => void
  aoBloquear: (status: 'ativo' | 'bloqueado') => void
  aoExcluir: () => void
  aoImprimir: () => void
}

export function PainelEndereco({ posicao: p, podeEditar, aoMudar, aoVoltar, aoEditar, aoBloquear, aoExcluir, aoImprimir }: Props) {
  const { perfil } = useSessaoDoUsuario()
  const temTela = (chave: string) => !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((x) => x.chave === chave))
  const gravaSaldo = useLiberacao('saldos-endereco', 'edit')
  const [aviso, setAviso] = useState<AvisoTela>(null)
  const [ocupado, setOcupado] = useState(false)

  const partes = segmentosCodigoEnderecoWms(p.codigoCompleto)
  const bloqueada = posicaoBloqueada(p)
  const uso = usoDaPosicao(p)

  async function pedir<T>(rota: string, corpo: object, dizer: (dados: T) => string) {
    setOcupado(true)
    setAviso(null)
    try {
      const { data } = await clienteHttp.post<T>(rota, corpo)
      setAviso({ tipo: 'ok', texto: dizer(data) })
      aoMudar()
    } catch (falha) {
      setAviso({ tipo: 'erro', texto: extrairMensagemApi(falha, 'Não foi possível concluir a ação.') })
    } finally {
      setOcupado(false)
    }
  }
  const repor = (x: ProdutoNoEndereco) =>
    void pedir<{ requisicoes: Ordem[] }>('/estoque-enderecos/repor', { produtoId: x.produtoId }, ({ requisicoes }) =>
      requisicoes.length
        ? `Reposição criada: ${requisicoes.map((r) => `tarefa nº ${r.numero}, ${formatarQtd(Number(r.quantidade ?? 0))} ${x.unidade}`).join('; ')}. O sistema chama quem vai repor.`
        : 'Nenhuma reposição criada: não há saldo livre no pulmão, ou a mercadoria já está vindo de outro galpão.'
    )
  const contar = (x: ProdutoNoEndereco) =>
    void pedir<{ requisicao: { numero: number } }>('/estoque-enderecos/contar', { produtoId: x.produtoId, endereco: p.codigoCompleto }, (d) => `Contagem pedida (tarefa nº ${d.requisicao.numero}). O sistema chama quem vai contar.`)

  return (
    <div className="space-y-4">
      <Button type="button" variant="outline" className="h-11 lg:hidden" onClick={aoVoltar}>
        Voltar ao mapa
      </Button>
      <div className="space-y-2">
        <h2 className="font-mono text-xl font-semibold">{p.codigoCompleto}</h2>
        {partes ? (
          <p className="text-sm text-muted-foreground">
            Local {partes.departamento}, rua {partes.rua}, prédio {partes.predio}, nível {partes.nivel}
            {Number(partes.nivel) === 1 ? ' (chão)' : ''}, posição {partes.apartamento}
          </p>
        ) : null}
        {bloqueada ? (
          <Situacao tom="problema">{p.status === 'bloqueado' ? 'Bloqueado: não vende nem separa daqui' : 'Bloqueado pela rua, prédio, nível ou local acima'}</Situacao>
        ) : uso === 'repor' ? (
          <Situacao tom="atencao">Picking abaixo do mínimo</Situacao>
        ) : (
          <Situacao>{uso === 'livre' ? 'Livre' : 'Em uso'}</Situacao>
        )}
      </div>
      <AvisoDaTela aviso={aviso} />

      {p.produtos.length ? (
        <ul aria-label="Produtos neste endereço">
          {p.produtos.map((x) => {
            const abaixo = pickingAbaixoDoMinimo(x)
            const dados = [
              ['Quantidade', `${formatarQtd(x.quantidade)} ${x.unidade}`],
              ['Uso', x.tipo === 'picking' ? 'Picking' : 'Pulmão'],
              ...(x.minimo || x.maximo ? [['Mínimo e máximo', `${x.minimo ? formatarQtd(x.minimo) : 'sem mínimo'} e ${x.maximo ? formatarQtd(x.maximo) : 'sem máximo'}`]] : []),
              ['Última contagem', x.contadoEm ? new Date(x.contadoEm).toLocaleDateString('pt-BR') : 'Nunca contado'],
            ]
            return (
              <li key={x.produtoId} className="space-y-3 border-t border-border py-4">
                <div>
                  <h3 className="font-semibold">{x.nome}</h3>
                  <p className="text-sm text-muted-foreground">{x.sku ?? 'Sem SKU'}</p>
                </div>
                <dl className="divide-y divide-border text-sm">
                  {dados.map(([rotulo, valor]) => (
                    <div key={rotulo} className="flex justify-between gap-3 py-2">
                      <dt className="text-muted-foreground">{rotulo}</dt>
                      <dd className="text-right font-semibold">{valor}</dd>
                    </div>
                  ))}
                </dl>
                {x.contagemAberta != null ? <Situacao tom="andamento">Em contagem (tarefa nº {x.contagemAberta})</Situacao> : null}
                {abaixo && x.reposicaoAberta != null ? <Situacao tom="andamento">Reposição a caminho (tarefa nº {x.reposicaoAberta})</Situacao> : null}
                {abaixo && x.reposicaoAberta == null && gravaSaldo && !bloqueada ? (
                  <Button type="button" name="criar-reposicao" className="h-11 w-full" disabled={ocupado} onClick={() => repor(x)}>
                    Criar reposição
                  </Button>
                ) : null}
                <div className="grid grid-cols-2 gap-2">
                  {temTela('requisicoes') && x.quantidade > 0 ? (
                    <Button asChild variant="outline" className="h-11">
                      <Link href={`/requisicoes/nova?tipo=movimentacao&produtoId=${encodeURIComponent(x.produtoId)}&origem=${encodeURIComponent(p.codigoCompleto)}`} aria-label={`Mover ${x.nome}`}>
                        Mover produto
                      </Link>
                    </Button>
                  ) : null}
                  {gravaSaldo && x.contagemAberta == null ? (
                    <Button type="button" variant="outline" className="h-11" disabled={ocupado} aria-label={`Pedir contagem de ${x.nome}`} onClick={() => contar(x)}>
                      Pedir contagem
                    </Button>
                  ) : null}
                  {temTela('saldos-endereco') ? (
                    <Button asChild variant="outline" className="h-11">
                      <Link href={`/saldos-endereco?produtoId=${encodeURIComponent(x.produtoId)}`} aria-label={`Ver ${x.nome} em Onde está`}>
                        Ver produto
                      </Link>
                    </Button>
                  ) : null}
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <p className="border-t border-border pt-4 text-sm text-muted-foreground">{bloqueada ? 'Nenhum produto aqui.' : 'Nenhum produto aqui. O sistema pode mandar guardar mercadoria nesta posição.'}</p>
      )}

      <div className="grid grid-cols-2 gap-2 border-t border-border pt-4">
        <Button type="button" variant="outline" className="h-11" onClick={aoImprimir}>
          Imprimir etiqueta
        </Button>
        {podeEditar ? (
          <>
            <Button type="button" variant="outline" className="h-11" onClick={aoEditar}>
              Editar endereço
            </Button>
            <Button type="button" name={p.status === 'bloqueado' ? 'desbloquear-endereco' : 'bloquear-endereco'} variant="outline" className="h-11" onClick={() => aoBloquear(p.status === 'bloqueado' ? 'ativo' : 'bloqueado')}>
              {p.status === 'bloqueado' ? 'Desbloquear' : 'Bloquear'}
            </Button>
            <Button type="button" variant="outline" className="h-11" onClick={aoExcluir}>
              Excluir endereço
            </Button>
          </>
        ) : null}
      </div>
    </div>
  )
}
