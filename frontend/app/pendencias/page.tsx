'use client'

import { useCallback, useEffect, useMemo, useState, Suspense } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import {
  ROTULO_TIPO_PENDENCIA,
  SETORES_PENDENCIA,
  classeUrgenciaPendencia,
  type ItemPendencia,
  type ListaPendencias,
} from '@/lib/pendencias'
import { cn } from '@/lib/utils'

const ROTULO_URGENCIA: Record<ItemPendencia['urgencia'], string> = {
  vencido: 'Atrasado',
  hoje: 'Para hoje',
  semana: 'Esta semana',
  fila: 'Na fila',
}

const LIMITE_POR_PAGINA = 100

function ConteudoPendencias() {
  const searchParams = useSearchParams()
  const tela = searchParams.get('tela')?.trim() || undefined
  const [itens, setItens] = useState<ItemPendencia[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [setor, setSetor] = useState(() => searchParams.get('setor')?.trim() || '')
  const [porSetor, setPorSetor] = useState<Record<string, number>>({})
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<ListaPendencias>('/pendencias', {
        params: {
          ...(tela ? { tela } : {}),
          ...(setor ? { setor } : {}),
          limite: LIMITE_POR_PAGINA,
          pagina,
        },
      })
      setItens(data.itens)
      setTotal(data.total)
      setPorSetor(data.porSetor ?? {})
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as pendências.'))
      setItens([])
      setTotal(0)
    } finally {
      setCarregando(false)
    }
  }, [tela, setor, pagina])

  useEffect(() => {
    void carregar()
  }, [carregar])

  /** Setor › tipo › itens, na ordem dos setores. */
  const porSetorETipo = useMemo(() => {
    const setores = new Map<string, Map<string, ItemPendencia[]>>()
    for (const item of itens) {
      const chave = item.setor ?? 'outros'
      const tipos = setores.get(chave) ?? new Map<string, ItemPendencia[]>()
      tipos.set(item.tipo, [...(tipos.get(item.tipo) ?? []), item])
      setores.set(chave, tipos)
    }
    const ordem: string[] = [...SETORES_PENDENCIA.map((s) => s.valor), 'outros']
    return [...setores.entries()]
      .sort((a, b) => ordem.indexOf(a[0]) - ordem.indexOf(b[0]))
      .map(([chave, tipos]) => ({
        chave,
        rotulo: SETORES_PENDENCIA.find((s) => s.valor === chave)?.rotulo ?? 'Outros',
        quantidade: [...tipos.values()].reduce((n, lista) => n + lista.length, 0),
        tipos: [...tipos.entries()],
      }))
  }, [itens])
  const totalGeral = Object.values(porSetor).reduce((n, q) => n + q, 0)

  return (
    <div className="space-y-4">
      <TituloPagina>Pendências</TituloPagina>
      <CardPadrao
        titulo="O que precisa da sua atenção"
        descricao={
          tela
            ? `Filtrado pela tela ${tela}. Itens somem sozinhos quando a ação for concluída.`
            : 'Estado vivo do sistema — sem marcar como lida. Fechar o card na tela só esconde nesta visita.'
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()}>
            Atualizar
          </Button>
          {tela && (
            <Link href="/pendencias" className="text-sm text-primary hover:underline">
              Ver todas as telas
            </Link>
          )}
          {!carregando && (
            <span className="text-sm text-muted-foreground">{total} item(ns)</span>
          )}
        </div>

        <div role="group" aria-label="Filtrar por setor" className="mb-3 flex flex-wrap gap-2">
          <Button type="button" size="sm" variant={setor ? 'outline' : 'default'} aria-pressed={!setor} onClick={() => { setSetor(''); setPagina(1) }}>
            Todos os setores ({totalGeral})
          </Button>
          {SETORES_PENDENCIA.filter((s) => (porSetor[s.valor] ?? 0) > 0 || s.valor === setor).map((s) => (
            <Button
              key={s.valor}
              type="button"
              size="sm"
              variant={setor === s.valor ? 'default' : 'outline'}
              aria-pressed={setor === s.valor}
              onClick={() => { setSetor(s.valor); setPagina(1) }}
            >
              {s.rotulo} ({porSetor[s.valor] ?? 0})
            </Button>
          ))}
        </div>

        {erro && <p className="mb-3 text-sm text-destructive">{erro}</p>}
        {carregando && (
          <p className="text-sm text-muted-foreground">Carregando pendências…</p>
        )}
        {!carregando && itens.length === 0 && !erro && (
          <p className="text-sm text-muted-foreground">Nenhuma pendência no momento.</p>
        )}

        <div className="space-y-8">
          {porSetorETipo.map((s) => (
            <section key={s.chave} aria-label={`Pendências do setor ${s.rotulo}`} className="space-y-4">
              <h2 className="border-b pb-1 text-base font-semibold">
                {s.rotulo} <span className="font-normal text-muted-foreground">({s.quantidade})</span>
              </h2>
          {s.tipos.map(([tipo, grupo]) => (
            <section key={tipo} className="space-y-2">
              <h3 className="text-sm font-semibold">
                {ROTULO_TIPO_PENDENCIA[tipo] ?? tipo}{' '}
                <span className="font-normal text-muted-foreground">({grupo.length})</span>
              </h3>
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {grupo.map((item) => (
                  <Card
                    key={item.id}
                    size="sm"
                    className={cn('border-2', classeUrgenciaPendencia(item.urgencia))}
                  >
                    <CardHeader className="pb-1">
                      <CardTitle className="text-sm leading-snug">
                        <Link href={item.href} className="hover:underline">
                          {item.titulo}
                        </Link>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="pt-0">
                      <p className="text-xs font-semibold">{ROTULO_URGENCIA[item.urgencia]}</p>
                      <p className="text-xs text-muted-foreground">{item.descricao}</p>
                      <Link
                        href={item.href}
                        className="mt-2 inline-block text-xs font-medium text-primary hover:underline"
                      >
                        Abrir
                      </Link>
                    </CardContent>
                  </Card>
                ))}
              </div>
            </section>
          ))}
            </section>
          ))}
        </div>
        {total > LIMITE_POR_PAGINA && <nav aria-label="Páginas de pendências" className="mt-4 flex items-center gap-3">
          <Button type="button" variant="outline" size="sm" disabled={pagina === 1} onClick={() => setPagina((atual) => atual - 1)}>Anterior</Button>
          <span className="text-sm">Página {pagina} de {Math.ceil(total / LIMITE_POR_PAGINA)}</span>
          <Button type="button" variant="outline" size="sm" disabled={pagina >= Math.ceil(total / LIMITE_POR_PAGINA)} onClick={() => setPagina((atual) => atual + 1)}>Próxima</Button>
        </nav>}
      </CardPadrao>
    </div>
  )
}

export default function PaginaPendencias() {
  return (
    <ProtegerRota chaveDaPagina="pendencias">
      <Suspense
        fallback={<p className="text-sm text-muted-foreground">Carregando Pendências…</p>}
      >
        <ConteudoPendencias />
      </Suspense>
    </ProtegerRota>
  )
}
