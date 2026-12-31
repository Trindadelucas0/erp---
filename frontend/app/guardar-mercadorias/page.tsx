'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Button } from '@/components/ui/button'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { ControlesPaginacao, type ItensPorPagina } from '@/components/ui/controles-paginacao'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import {
  barrasArmazenagemTexto,
  podeIniciarGuardar,
  rotuloNfDaRequisicao,
  statusUiArmazenagem,
  type ListaRequisicoes,
  type RequisicaoWms,
} from '@/lib/requisicoes-wms'
import { cn } from '@/lib/utils'

function ConteudoLista() {
  const router = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const [fila, setFila] = useState<'minha' | 'todas'>('todas')
  const [q, setQ] = useState('')
  const [itens, setItens] = useState<RequisicaoWms[]>([])
  const [total, setTotal] = useState(0)
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [pagina, setPagina] = useState(1)
  const [porPagina, setPorPagina] = useState<ItensPorPagina>(50)
  const ultimaConsulta = useRef(0)
  /** Mudou o filtro: volta para a primeira página. */
  const filtrar =
    <T,>(mudar: (valor: T) => void) =>
    (valor: T) => {
      mudar(valor)
      setPagina(1)
    }
  const [ocupadoId, setOcupadoId] = useState<string | null>(null)


  const carregar = useCallback(async () => {
    const vez = ++ultimaConsulta.current
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<ListaRequisicoes>('/requisicoes', {
        params: {
          tipo: 'armazenagem',
          fila,
          ...(q.trim() ? { q: q.trim() } : {}),
          pagina,
          limite: porPagina,
        },
      })
      // Chegou depois de uma busca mais nova: não troca a lista pela antiga.
      if (vez !== ultimaConsulta.current) return
      setItens(data.itens)
      setTotal(data.total)
    } catch (e) {
      if (vez !== ultimaConsulta.current) return
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as mercadorias a guardar.'))
      setItens([])
      setTotal(0)
    } finally {
      if (vez === ultimaConsulta.current) setCarregando(false)
    }
  }, [pagina, porPagina, fila, q])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function guardar(item: RequisicaoWms) {
    if (!podeIniciarGuardar(item) || item.bloqueadoParaId === perfil?.usuario.id) return
    setOcupadoId(item.id)
    setErro('')
    try {
      if (item.status === 'em_execucao' || item.status === 'pausada') {
        router.push(`/requisicoes/${item.id}/executar`)
        return
      }
      await clienteHttp.post(`/requisicoes/${item.id}/iniciar`)
      router.push(`/requisicoes/${item.id}/executar`)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível iniciar o guardar.'))
    } finally {
      setOcupadoId(null)
    }
  }

  return (
    <div className="space-y-4">
      <TituloPagina subtitulo="Acompanhe as mercadorias a guardar. O estoque já entrou na consolidação da nota.">
        Guardar mercadorias
      </TituloPagina>

      <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm" role="note">
        A guarda é entregue pelo sistema, na ordem de prioridade, na tela{' '}
        <Link href="/separacao/missao" className="font-medium text-primary underline">
          Minha missão
        </Link>
        . Aqui você continua a guarda que já está com você e acompanha as demais. Para passar uma na frente, mude a prioridade em{' '}
        <Link href="/requisicoes" className="font-medium text-primary underline">
          Requisições
        </Link>
        .
      </p>

      <CardPadrao
        titulo="Fila"
        descricao="Uma ordem por produto da nota consolidada."
      >
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="min-w-[12rem] flex-1">
            <CampoBuscaLista
              nomeCampo="busca-lista-guardar-mercadorias"
              rotulo="Busca"
              value={q}
              onChange={(e) => filtrar(setQ)(e.target.value)}
              placeholder="Produto, endereço, barras…"
            />
          </div>
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant={fila === 'minha' ? 'default' : 'outline'}
              onClick={() => filtrar(setFila)('minha')}
            >
              Comigo ou livres
            </Button>
            <Button
              type="button"
              size="sm"
              variant={fila === 'todas' ? 'default' : 'outline'}
              onClick={() => filtrar(setFila)('todas')}
            >
              Todas
            </Button>
          </div>
          <LegendaEndereco misto texto={q} aoTrocar={filtrar(setQ)} />
        </div>

        {erro ? (
          <div className="mb-3 space-y-2">
            <p className="text-sm text-destructive" role="alert">
              {erro}
            </p>
            <Button type="button" size="sm" variant="outline" onClick={() => void carregar()}>
              Tentar de novo
            </Button>
          </div>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th className="px-2 py-2">Produto</th>
                <th className="px-2 py-2">Quantidade</th>
                <th className="px-2 py-2">Código de barras</th>
                <th className="px-2 py-2">Endereço de armazenagem</th>
                <th className="px-2 py-2">Status da armazenagem</th>
                <th className="px-2 py-2">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {carregando ? (
                <LinhasSkeletonTabela linhas={5} colunas={6} />
              ) : itens.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-2 py-8 text-center text-muted-foreground">
                    Nenhuma mercadoria pendente de armazenagem.
                  </td>
                </tr>
              ) : (
                itens.map((item) => {
                  const status = statusUiArmazenagem(item)
                  const bloqueado = !!item.bloqueadoParaId && item.bloqueadoParaId === perfil?.usuario.id
                  const pode = podeIniciarGuardar(item) && !bloqueado
                  const nf = rotuloNfDaRequisicao(item.nfeRecebidaChave)
                  return (
                    <tr key={item.id} className="border-b border-border">
                      <td className="px-2 py-2">
                        <p className="font-medium">{item.produtoNome || '—'}</p>
                        <p className="text-xs text-muted-foreground">
                          {item.produtoSku || '—'}
                          {nf ? ` · ${nf}` : ''}
                          {item.devolucaoNumero ? ` · Devolução nº ${item.devolucaoNumero}` : ''}
                        </p>
                        {bloqueado && (
                          <p className="text-xs text-destructive">Você deu a baixa desta devolução: outra pessoa precisa guardar.</p>
                        )}
                      </td>
                        <td className="px-2 py-2">
                          {item.quantidade ?? '—'} {item.produtoUnidade ?? ''}
                        </td>
                        <td className="px-2 py-2 break-all">
                          {barrasArmazenagemTexto(item) || '—'}
                        </td>
                        <td className="px-2 py-2 break-all">{item.destinoCodigo || '—'}</td>
                        <td className="px-2 py-2">
                          <span
                            className={cn(
                              'inline-block rounded-md border-2 px-2 py-0.5 text-xs font-medium',
                              status.chave === 'ok' && 'border-emerald-600 text-emerald-800',
                              status.chave === 'em_execucao' && 'border-amber-600 text-amber-800',
                              (status.chave === 'sem_endereco' || status.chave === 'sem_barras') &&
                                'border-destructive text-destructive',
                              status.chave === 'pendente' && 'border-border'
                            )}
                          >
                            {status.rotulo}
                          </span>
                        </td>
                        <td className="px-2 py-2">
                          {item.responsavelId === perfil?.usuario.id ? (
                            <Button type="button" size="sm" disabled={!pode || ocupadoId === item.id} onClick={() => void guardar(item)}>
                              {item.status === 'atribuida' ? 'Começar a guarda' : 'Continuar a guarda'}
                            </Button>
                          ) : item.responsavelId ? (
                            <span className="text-xs text-muted-foreground">Com {item.responsavelNome ?? 'outra pessoa'}</span>
                          ) : (
                            <span className="text-xs text-muted-foreground">Na fila da convocação</span>
                          )}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>
        <ControlesPaginacao total={total} pagina={pagina} itensPorPagina={porPagina} onPaginaChange={setPagina} onItensPorPaginaChange={filtrar(setPorPagina)} />
      </CardPadrao>
    </div>
  )
}

export default function PaginaGuardarMercadorias() {
  return (
    <ProtegerRota chaveDaPagina="guardar-mercadorias">
      <ConteudoLista />
    </ProtegerRota>
  )
}
