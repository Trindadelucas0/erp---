'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useRouterComTransicao as useRouter } from '@/components/compartilhado/provedor-transicao-telas'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import {
  BadgePrioridadeRequisicao,
  BadgeStatusRequisicao,
} from '@/components/requisicoes-wms/badges-requisicao'
import { TelaExecucaoRequisicao } from '@/components/requisicoes-wms/tela-execucao-requisicao'
import { ConferenciaQualidadeForm, RegistroQualidade, type DadosQualidade } from '@/components/compartilhado/conferencia-qualidade'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { erroDaLeitura } from '@/hooks/use-leitura-coletor'
import {
  caminhoExecucaoRequisicao,
  formatarNumeroRequisicao,
  type EtapaConferencia,
  type RequisicaoWms,
} from '@/lib/requisicoes-wms'

export default function PaginaExecutarRequisicao() {
  return (
    <ProtegerRota chaveDaPagina="requisicoes" chavesDaPagina={['guardar-mercadorias']}>
      <ConteudoExecutar />
    </ProtegerRota>
  )
}

function ConteudoExecutar() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const { perfil } = useSessaoDoUsuario()
  const [item, setItem] = useState<RequisicaoWms | null>(null)
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ requisicao: RequisicaoWms }>(`/requisicoes/${id}`)
      setItem(data.requisicao)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível abrir a execução.'))
      setItem(null)
    }
  }, [id])

  useEffect(() => {
    void carregar()
  }, [carregar])

  useEffect(() => {
    if (item?.tipoOperacao === 'separacao') {
      router.replace(caminhoExecucaoRequisicao(item))
    }
  }, [item, router])

  /** Uma leitura (ou a quantidade digitada) por vez: a fila é da tela de execução, que mostra o erro. */
  async function conferir(etapa: EtapaConferencia, valor: string): Promise<RequisicaoWms> {
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ requisicao: RequisicaoWms }>(`/requisicoes/${id}/conferir`, { etapa, valor })
      setItem(data.requisicao)
      return data.requisicao
    } catch (e) {
      throw erroDaLeitura(e, extrairMensagemApi(e, 'Conferência recusada.'))
    }
  }

  async function registrarQualidade(dados: DadosQualidade) {
    try {
      const { data } = await clienteHttp.post<{ requisicao: RequisicaoWms }>(`/requisicoes/${id}/qualidade`, dados)
      setItem(data.requisicao)
    } catch (e) {
      throw new Error(extrairMensagemApi(e, 'Não foi possível registrar a conferência.'))
    }
  }

  async function acao(nome: 'pausar' | 'retomar' | 'concluir') {
    setOcupado(nome)
    setErro('')
    try {
      const { data } = await clienteHttp.post<{ requisicao: RequisicaoWms; aviso?: string }>(
        `/requisicoes/${id}/${nome}`
      )
      setItem(data.requisicao)
      // Ainda não concluiu (ex.: o destino mudou para a área de avaria): fica na tela e diz o que falta.
      if (data.aviso) setErro(data.aviso)
      else if (nome === 'concluir') {
        // Veio da convocação (Minha missão): volta para lá, onde a próxima tarefa aparece.
        const veioDaMissao = new URLSearchParams(window.location.search).get('voltar') === 'missao'
        router.push(
          veioDaMissao
            ? '/separacao/missao'
            : data.requisicao.tipoOperacao === 'armazenagem'
              ? '/guardar-mercadorias'
              : `/requisicoes/${id}`
        )
      }
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível executar a ação.'))
    } finally {
      setOcupado(null)
    }
  }

  return (
    <div className="space-y-4">
      <TituloPagina
        caminho={<Link href={`/requisicoes/${id}`}>Requisição</Link>}
        subtitulo={
          item?.tipoOperacao === 'armazenagem'
            ? 'Bipa o produto (EAN-13 ou DUN-14) e o endereço de destino. Guardar não relança estoque.'
            : 'Confirme origem, produto, quantidade e destino. Concluir só libera com os passos gravados.'
        }
        aoLadoDoTitulo={
          item ? (
            <span className="flex flex-wrap items-center gap-2">
              <BadgePrioridadeRequisicao prioridade={item.prioridade} />
              <BadgeStatusRequisicao status={item.status} />
            </span>
          ) : null
        }
      >
        {item ? `Executar ${formatarNumeroRequisicao(item.numero)}` : 'Executar requisição'}
      </TituloPagina>

      {erro && !item ? (
        <div className="space-y-2">
          <p className="text-sm text-destructive">{erro}</p>
        </div>
      ) : null}

      {!item ? (
        !erro ? <p className="text-sm text-muted-foreground">Carregando…</p> : null
      ) : item.tipoOperacao === 'separacao' ? (
        <p className="text-sm text-muted-foreground">Abrindo a separação…</p>
      ) : item.status !== 'em_execucao' && item.status !== 'pausada' ? (
        <p className="text-sm text-muted-foreground">
          Esta requisição não está em execução.{' '}
          <Link className="underline" href={`/requisicoes/${id}`}>
            Voltar à ficha
          </Link>
        </p>
      ) : (
        <>
          {item.devolucaoId && (
            <section className="space-y-2 rounded-lg border-2 border-amber-500/60 bg-card p-4" aria-label="Conferência de qualidade da devolução">
              <h2 className="font-semibold">Mercadoria de devolução nº {item.devolucaoNumero}</h2>
              <p className="text-sm text-muted-foreground">
                Antes de concluir, confira a condição da mercadoria e tire a foto. {item.bloqueadoParaNome ? `Quem deu a baixa (${item.bloqueadoParaNome}) não pode guardar.` : ''}
              </p>
              {item.destinoSugerido === 'avaria' ? (
                <p role="status" className="rounded-md border border-amber-500/60 bg-amber-500/10 px-3 py-2 text-sm font-medium">
                  Mercadoria com problema: o destino é a área de avaria ({item.destinoCodigo}). Ela não volta à venda.
                </p>
              ) : item.destinoSugerido === 'avaria_sem_area' ? (
                <p role="alert" className="rounded-md border border-destructive/60 bg-destructive/10 px-3 py-2 text-sm font-medium">
                  Mercadoria com problema, mas não há área de avaria em uso. Ela nasce junto com o local: cadastre o local (ou
                  desbloqueie a avaria) em{' '}
                  <Link className="underline" href="/enderecos-wms">
                    Endereços
                  </Link>{' '}
                  e não guarde junto com a mercadoria de venda.
                </p>
              ) : null}
              {item.qualidade ? (
                <RegistroQualidade registro={item.qualidade} />
              ) : (
                <ConferenciaQualidadeForm
                  idBase={`qualidade-req-${item.id}`}
                  descricao={item.produtoNome ?? 'mercadoria'}
                  desabilitado={item.status !== 'em_execucao' || item.responsavelId !== perfil?.usuario.id}
                  aoRegistrar={registrarQualidade}
                />
              )}
            </section>
          )}
          <TelaExecucaoRequisicao
            item={item}
            usuarioId={perfil?.usuario.id ?? ''}
            ocupado={ocupado}
            erro={erro}
            onConferir={conferir}
            onPausar={() => void acao('pausar')}
            onRetomar={() => void acao('retomar')}
            onConcluir={() => void acao('concluir')}
          />
        </>
      )}
    </div>
  )
}
