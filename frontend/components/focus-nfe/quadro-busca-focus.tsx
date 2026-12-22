'use client'

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampoLista } from '@/components/ui/classes-campo'

export type SituacaoDaBusca = {
  ligada: boolean
  desde: string
  impedimento: string
  buscando: boolean
  ultimaEm: string | null
  ultimoResumo: string
  erro: string
  intervaloMinutos: number
  /** Nenhuma nota esperando: a busca automática fica parada até aparecer uma. */
  semEspera: boolean
}

type Props<T> = {
  /** Último pedaço da rota (/focus-nfe/recebidas/<id>) e dos nomes dos campos. */
  id: 'ctes' | 'nfses'
  nome: string
  titulo: string
  descricao: string
  aviso: ReactNode
  /** Configuração própria, no lugar da data e do liga e desliga. `aoSalvar` atualiza o quadro. */
  configuracao?: (dados: T, aoSalvar: (novos: T) => void) => ReactNode
  /** O que vem depois da configuração. `enviar` faz um POST, mostra o resultado e devolve true se deu certo. */
  children?: (dados: T, enviar: (caminho: string, corpo: object, falha: string) => Promise<boolean>) => ReactNode
}

/** Quadro de busca automática na Focus (CT-e e NFS-e): liga, escolhe a data, busca agora e mostra a situação. */
export function QuadroBuscaFocus<T extends SituacaoDaBusca>({ id, nome, titulo, descricao, aviso, configuracao, children }: Props<T>) {
  const rota = `/focus-nfe/recebidas/${id}`
  const [dados, setDados] = useState<T | null>(null)
  const [ligada, setLigada] = useState(false)
  const [desde, setDesde] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const preenchido = useRef(false)

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<T>(rota)
      setDados(data)
      // Só na primeira vez: a atualização sozinha não desfaz o que a pessoa está preenchendo.
      if (!preenchido.current) {
        preenchido.current = true
        setLigada(data.ligada)
        setDesde(data.desde)
      }
    } catch (e) {
      setErro(extrairMensagemApi(e, `Não foi possível carregar a busca de ${nome}.`))
    }
  }, [rota, nome])

  const buscando = dados?.buscando === true
  useEffect(() => {
    void carregar()
    const relogio = window.setInterval(() => void carregar(), buscando ? 3_000 : 60_000)
    return () => window.clearInterval(relogio)
  }, [carregar, buscando])

  async function enviar(caminho: string, corpo: object, falha: string): Promise<boolean> {
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<T & { mensagem: string }>(caminho, corpo)
      setDados(data)
      setMensagem(data.mensagem)
      return true
    } catch (e) {
      setErro(extrairMensagemApi(e, falha))
      return false
    }
  }

  async function salvar() {
    setSalvando(true)
    await enviar(rota, { ligada, desde }, `Não foi possível salvar a busca de ${nome}.`)
    setSalvando(false)
  }

  async function buscarAgora() {
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ mensagem: string }>(`${rota}/buscar`)
      setMensagem(data.mensagem)
      await carregar()
    } catch (e) {
      setErro(extrairMensagemApi(e, `Não foi possível buscar: ${nome}.`))
    }
  }

  return (
    <CardPadrao titulo={titulo} descricao={descricao}>
      <div className="space-y-4">
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-700 dark:text-amber-400">{aviso}</p>

        {dados && (
          <p className="text-sm" id={`busca-${id}-situacao`} role="status">
            {dados.buscando
              ? 'Situação: buscando agora…'
              : dados.impedimento
                ? `Situação: parada. ${dados.impedimento}`
                : `Situação: ${dados.semEspera ? `ligada, mas sem consultar: nenhuma nota espera ${nome}. A busca volta sozinha quando houver uma` : `ligada, a cada ${dados.intervaloMinutos} minutos`}. ${dados.ultimaEm ? `Última consulta em ${new Date(dados.ultimaEm).toLocaleString('pt-BR')}. ${dados.erro ? '' : dados.ultimoResumo}` : dados.semEspera ? '' : 'A primeira consulta começa em até um minuto.'}`}
          </p>
        )}
        {dados?.erro && !dados.buscando && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            A última busca falhou: {dados.erro}
          </p>
        )}

        {configuracao ? (
          dados && configuracao(dados, setDados)
        ) : (
        <>
        <div className="space-y-2">
          <Label htmlFor={`busca-${id}-desde`}>Buscar {nome} com emissão a partir de</Label>
          <input id={`busca-${id}-desde`} name={`busca-${id}-desde`} type="date" value={desde} onChange={(e) => setDesde(e.target.value)} className={classesCampoLista} />
        </div>

        <label htmlFor={`busca-${id}-ligada`} className="flex min-h-10 items-center gap-2 text-sm">
          <input id={`busca-${id}-ligada`} name={`busca-${id}-ligada`} type="checkbox" className="size-5" checked={ligada} onChange={(e) => setLigada(e.target.checked)} />
          Buscar {nome} automaticamente
        </label>
        </>
        )}

        <div className="flex flex-wrap gap-2">
          {!configuracao && (
            <BotaoPrimario type="button" name={`salvar-busca-${id}`} onClick={() => void salvar()} disabled={salvando || !dados}>
              {salvando ? 'Conferindo na Focus…' : `Salvar busca de ${nome}`}
            </BotaoPrimario>
          )}
          <Button type="button" variant="outline" name={`buscar-${id}-agora`} className="min-h-10" onClick={() => void buscarAgora()} disabled={!dados || !!dados.impedimento || buscando}>
            {buscando ? 'Buscando…' : `Buscar ${nome} agora`}
          </Button>
        </div>

        {mensagem && (
          <p role="status" id={`busca-${id}-resultado`} className="rounded-md bg-primary/10 px-3 py-2 text-sm text-primary">
            {mensagem}
          </p>
        )}
        {erro && (
          <p role="alert" id={`busca-${id}-erro`} className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}

        {dados && children?.(dados, enviar)}
      </div>
    </CardPadrao>
  )
}
