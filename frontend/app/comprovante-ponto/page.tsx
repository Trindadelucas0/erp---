'use client'

/**
 * Meus comprovantes de ponto — o colaborador vê, imprime ou salva em PDF o comprovante
 * de cada marcação (Portaria 671/2021). Sem layout, para imprimir só o comprovante.
 */
import Link from 'next/link'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Suspense } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { ComprovantePonto, type ComprovanteTela } from '@/components/pessoas/comprovante-ponto'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'

type ItemLista = { nsr: number; data: string; hora: string; metodo: string; duplicada: boolean }

function Conteudo() {
  const parametros = useSearchParams()
  const nsr = parametros.get('nsr')
  const daGestao = parametros.get('origem') === 'gestao'
  const [lista, setLista] = useState<ItemLista[] | null>(null)
  const [comprovante, setComprovante] = useState<ComprovanteTela | null>(null)
  const [erro, setErro] = useState('')

  useEffect(() => {
    setErro('')
    if (nsr) {
      const rota = daGestao ? `/ponto/comprovantes/${nsr}` : `/meu-ponto/comprovantes/${nsr}`
      clienteHttp
        .get<{ comprovante: ComprovanteTela }>(rota)
        .then(({ data }) => setComprovante(data.comprovante))
        .catch((e) => setErro(extrairMensagemApi(e, 'Comprovante não encontrado.')))
    } else {
      setComprovante(null)
      clienteHttp
        .get<{ comprovantes: ItemLista[] }>('/meu-ponto/comprovantes')
        .then(({ data }) => setLista(data.comprovantes))
        .catch((e) => setErro(extrairMensagemApi(e, 'Não foi possível carregar os comprovantes.')))
    }
  }, [nsr, daGestao])

  return (
    <main className="mx-auto max-w-2xl space-y-4 bg-background p-4 sm:p-8">
      <nav className="flex flex-wrap gap-2 print:hidden">
        <Button asChild variant="outline" size="sm">
          <Link href={daGestao ? '/pessoas/controle-ponto' : '/inicio'}>Voltar ao sistema</Link>
        </Button>
        {nsr && !daGestao && (
          <Button asChild variant="outline" size="sm">
            <Link href="/comprovante-ponto">Todos os meus comprovantes</Link>
          </Button>
        )}
        {comprovante && (
          <Button type="button" size="sm" name="imprimir-comprovante" onClick={() => window.print()}>
            Imprimir ou salvar em PDF
          </Button>
        )}
      </nav>

      {erro && (
        <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {erro}
        </p>
      )}

      {nsr ? (
        comprovante ? <ComprovantePonto comprovante={comprovante} /> : !erro && <p className="text-sm text-muted-foreground">Carregando comprovante...</p>
      ) : (
        <section aria-labelledby="titulo-meus-comprovantes" className="space-y-3">
          <h1 id="titulo-meus-comprovantes" className="text-xl font-semibold">
            Meus comprovantes de ponto
          </h1>
          <p className="text-sm text-muted-foreground">Cada marcação gera um comprovante. Abra para imprimir ou salvar em PDF.</p>
          {lista === null && !erro && <p className="text-sm text-muted-foreground">Carregando...</p>}
          {lista?.length === 0 && <p className="text-sm">Você ainda não tem marcações de ponto.</p>}
          {!!lista?.length && (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="px-2 py-2 font-medium">Data</th>
                  <th className="px-2 py-2 font-medium">Hora</th>
                  <th className="px-2 py-2 font-medium">NSR</th>
                  <th className="px-2 py-2 font-medium">Identificação</th>
                  <th className="px-2 py-2 font-medium">Comprovante</th>
                </tr>
              </thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.nsr} className="border-b border-border">
                    <td className="px-2 py-2">{c.data.split('-').reverse().join('/')}</td>
                    <td className="px-2 py-2">
                      {c.hora}
                      {c.duplicada ? ' (repetida)' : ''}
                    </td>
                    <td className="px-2 py-2 font-mono">{String(c.nsr).padStart(9, '0')}</td>
                    <td className="px-2 py-2">{c.metodo}</td>
                    <td className="px-2 py-2">
                      <Button asChild variant="outline" size="sm">
                        <Link href={`/comprovante-ponto?nsr=${c.nsr}`} aria-label={`Abrir comprovante NSR ${c.nsr}`}>
                          Abrir
                        </Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      )}
    </main>
  )
}

export default function PaginaComprovantePonto() {
  return (
    <ProtegerRota>
      <Suspense fallback={<p className="p-4 text-sm text-muted-foreground">Carregando...</p>}>
        <Conteudo />
      </Suspense>
    </ProtegerRota>
  )
}
