'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { LegendaEndereco } from '@/components/compartilhado/legenda-endereco'
import { clienteHttp } from '@/services/api'
import { resolverUrlUpload } from '@/lib/resolver-url-upload'
import { useOuvirLeitor } from '@/hooks/use-leitura-coletor'
import { avisarLeitura } from '@/lib/som-leitura'
import type { ConsultaColetor } from '@/lib/servidor/consulta-coletor'

const formatarQtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

function mensagemDoErro(e: unknown): string {
  const resposta = (e as { response?: { data?: { mensagem?: string; message?: string } } })?.response
  if (!resposta) return 'Sem conexão com o servidor. Confira o Wi-Fi e bipe de novo.'
  return resposta.data?.mensagem || resposta.data?.message || 'Não foi possível consultar.'
}

/** Consulta rápida: bipa um produto ou um endereço e mostra o saldo e onde está. Só leitura. */
export default function PaginaConsultaRapida() {
  const campo = useRef<HTMLInputElement>(null)
  const [codigo, setCodigo] = useState('')
  const [tecladoNaTela, setTecladoNaTela] = useState(false)
  const [buscando, setBuscando] = useState(false)
  const [erro, setErro] = useState('')
  const [lido, setLido] = useState('')
  const [resultado, setResultado] = useState<ConsultaColetor | null>(null)

  useEffect(() => {
    campo.current?.focus()
  }, [])

  // Bipou outro antes da resposta: vale o último.
  const vez = useRef(0)
  async function consultar(valor: string) {
    const limpo = valor.trim()
    if (!limpo) return
    const minha = ++vez.current
    setCodigo('')
    setBuscando(true)
    setErro('')
    setLido(limpo)
    try {
      const { data } = await clienteHttp.get<ConsultaColetor>('/consulta-coletor', { params: { codigo: limpo } })
      if (minha !== vez.current) return
      setResultado(data)
      avisarLeitura(true)
    } catch (e) {
      if (minha !== vez.current) return
      avisarLeitura(false)
      setResultado(null)
      setErro(mensagemDoErro(e))
    } finally {
      if (minha === vez.current) {
        setBuscando(false)
        campo.current?.focus()
      }
    }
  }
  useOuvirLeitor(true, (valor) => void consultar(valor))

  function aoEnviar(e: FormEvent) {
    e.preventDefault()
    void consultar(codigo)
  }

  return (
    <div className="mx-auto w-full max-w-3xl space-y-3">
      <h1 className="text-lg font-bold">Consulta rápida</h1>
      <form onSubmit={aoEnviar} className="space-y-2 rounded-xl border-2 border-border bg-card p-3">
        <label htmlFor="codigo-consulta" className="block text-base font-semibold">
          Bipe um produto ou um endereço
        </label>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <input
            ref={campo}
            id="codigo-consulta"
            name="codigo-consulta"
            data-leitura-principal=""
            autoComplete="off"
            inputMode={tecladoNaTela ? 'text' : 'none'}
            className="min-h-12 w-full rounded-md border border-input bg-background px-3 text-base"
            value={codigo}
            onChange={(e) => setCodigo(e.target.value)}
          />
          <button type="submit" name="consultar" disabled={!codigo.trim()} className="min-h-12 rounded-md bg-primary px-4 text-base font-semibold text-primary-foreground disabled:opacity-50">
            {buscando ? 'Consultando…' : 'Consultar'}
          </button>
        </div>
        <LegendaEndereco misto texto={codigo} aoTrocar={setCodigo} className="text-base" />
        <button
          type="button"
          name="alternar-teclado"
          aria-pressed={tecladoNaTela}
          className="min-h-11 w-full rounded-md border border-border px-3 text-sm font-semibold"
          onClick={() => {
            setTecladoNaTela((v) => !v)
            campo.current?.focus()
          }}
        >
          {tecladoNaTela ? 'Esconder o teclado da tela' : 'Digitar o código (abrir o teclado da tela)'}
        </button>
      </form>

      {erro ? (
        <p role="alert" className="rounded-xl border-2 border-destructive bg-destructive/10 p-3 text-base font-semibold">
          {erro}
        </p>
      ) : null}

      {resultado?.tipo === 'produto' ? (
        <section id="consulta-resultado" aria-labelledby="titulo-consulta-produto" className="space-y-3 rounded-xl border-2 border-border bg-card p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Produto · código lido: {lido}</p>
          <div className="flex items-center gap-3">
            {resultado.fotoUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={resolverUrlUpload(resultado.fotoUrl) ?? undefined} alt={`Foto de ${resultado.nome}`} className="size-20 shrink-0 rounded-md border border-border bg-white object-contain" />
            ) : null}
            <div className="min-w-0">
              <h2 id="titulo-consulta-produto" className="text-xl font-bold leading-snug">
                {resultado.nome}
              </h2>
              <p className="text-sm text-muted-foreground">SKU {resultado.sku ?? '—'}</p>
            </div>
          </div>
          {resultado.caixaCom ? (
            <p className="text-base font-semibold">
              Código de caixa fechada: {formatarQtd(resultado.caixaCom)} {resultado.unidade} por caixa.
            </p>
          ) : null}
          <dl className="grid grid-cols-3 gap-2 text-center">
            {(
              [
                ['Disponível', resultado.disponivel],
                ['Físico', resultado.fisico],
                ['Reservado', resultado.reservado],
              ] as const
            ).map(([rotulo, valor]) => (
              <div key={rotulo} className="rounded-md border border-border p-2">
                <dt className="text-xs text-muted-foreground">{rotulo}</dt>
                <dd className="text-2xl font-bold tabular-nums">{formatarQtd(valor)}</dd>
                <dd className="text-xs">{resultado.unidade}</dd>
              </div>
            ))}
          </dl>
          <div>
            <h3 className="mb-1 text-base font-semibold">Onde está</h3>
            {resultado.enderecos.length ? (
              <ul className="space-y-1">
                {resultado.enderecos.map((e) => (
                  <li key={e.endereco} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                    <span className="font-mono text-xl font-bold">{e.endereco}</span>
                    <span className="text-lg font-semibold tabular-nums">
                      {formatarQtd(e.quantidade)} {resultado.unidade}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Sem saldo lançado em endereço para este produto.</p>
            )}
          </div>
        </section>
      ) : null}

      {resultado?.tipo === 'endereco' ? (
        <section id="consulta-resultado" aria-labelledby="titulo-consulta-endereco" className="space-y-3 rounded-xl border-2 border-border bg-card p-3">
          <p className="text-xs uppercase tracking-wide text-muted-foreground">Endereço</p>
          <h2 id="titulo-consulta-endereco" className="font-mono text-4xl font-bold">
            {resultado.endereco}
          </h2>
          {resultado.itens.length ? (
            <ul className="space-y-1">
              {resultado.itens.map((i) => (
                <li key={i.produtoId} className="flex items-center justify-between gap-3 rounded-md border border-border px-3 py-2">
                  <span className="min-w-0">
                    <span className="block text-base font-semibold leading-snug">{i.nome}</span>
                    <span className="block text-sm text-muted-foreground">SKU {i.sku ?? '—'}</span>
                  </span>
                  <span className="shrink-0 text-lg font-semibold tabular-nums">
                    {formatarQtd(i.quantidade)} {i.unidade}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-base">Endereço vazio: nenhum produto com saldo aqui.</p>
          )}
        </section>
      ) : null}

      {!resultado && !erro ? <p className="px-1 text-sm text-muted-foreground">O resultado aparece aqui. Esta tela só consulta: não muda nada no estoque.</p> : null}
    </div>
  )
}