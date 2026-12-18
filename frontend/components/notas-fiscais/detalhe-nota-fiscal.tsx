'use client'

import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { usePermissao } from '@/hooks/use-permissao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'
import { apiFiscal, moedaFiscal } from './formulario-nota-fiscal'

export const statusFiscal: Record<string, string> = {
  rascunho: 'Rascunho', enviando: 'Enviando', processando: 'Em processamento',
  autorizada: 'Autorizada em homologação', rejeitada: 'Rejeitada', cancelada: 'Cancelada', erro_envio: 'Envio precisa de conferência',
}
type Nota = {
  natureza: string; status: string; destinatario: string; total: string; chaveAutorizada: string | null
  numeroAutorizado: string | null; serieAutorizada: string | null; ultimoCodigo: string | null
  itens: { ordem: number; descricao: string; bruto: string; desconto: string; frete: string; ncm: string; cfop: string; icms: string; pis: string; cofins: string }[]
  tentativas: { iniciadaEm: string; encerradaEm: string | null; tipo: string; status: string | null; codigo: string | null; codigoHttp: number | null }[]
}

export function DetalheNotaFiscal({ id, voltar }: { id: string; voltar: () => void }) {
  const aprova = usePermissao('fiscal-emissao:approve')
  const edita = usePermissao('fiscal-emissao:edit')
  const [nota, setNota] = useState<Nota>()
  const [erro, setErro] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [revisao, setRevisao] = useState(0)
  const [confirma, setConfirma] = useState(false)
  const enviando = useRef(false)
  const url = apiFiscal + '/emissao/' + id
  useEffect(() => {
    const controle = new AbortController()
    clienteHttp.get<Nota>(url, { signal: controle.signal })
      .then(({ data }) => { if (!controle.signal.aborted) setNota(data) })
      .catch((falha) => { if (!controle.signal.aborted) setErro(extrairMensagemApi(falha, 'Não foi possível consultar a nota.')) })
    return () => controle.abort()
  }, [url, revisao])
  async function executar(acao: 'enviar' | 'consultar' | 'descartar') {
    if (enviando.current) return
    enviando.current = true
    setOcupado(true)
    setErro('')
    setConfirma(false)
    try {
      await clienteHttp.post(url + '/' + acao, {})
      if (acao === 'descartar') voltar()
      else setRevisao((v) => v + 1)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível concluir a operação.'))
    } finally {
      enviando.current = false
      setOcupado(false)
    }
  }
  return <div className="space-y-4">
    {erro && <p role="alert" className="text-destructive">{erro}</p>}
    <Button variant="outline" disabled={ocupado} onClick={voltar}>Voltar</Button>
    {!nota && !erro && <p role="status">Carregando nota…</p>}
    {nota && <CardPadrao titulo={nota.natureza} descricao={statusFiscal[nota.status]}>
      <p className="break-words">{nota.destinatario} · Total {moedaFiscal(nota.total)}</p>
      {nota.numeroAutorizado && <p>Número {nota.numeroAutorizado} · Série {nota.serieAutorizada}</p>}
      {nota.chaveAutorizada && <p className="break-all">Chave autorizada: {nota.chaveAutorizada}</p>}
      {nota.ultimoCodigo && <p>Código de retorno: {nota.ultimoCodigo}</p>}
      <ul className="my-3 space-y-2">{nota.itens.map((i) => <li key={i.ordem} className="rounded border border-border p-3">
        <p className="break-words font-medium">{i.descricao}</p>
        <p>NCM {i.ncm} · CFOP {i.cfop} · Produtos {moedaFiscal(i.bruto)} · Desconto {moedaFiscal(i.desconto)} · Frete {moedaFiscal(i.frete)}</p>
        <p>ICMS {moedaFiscal(i.icms)} · PIS {moedaFiscal(i.pis)} · COFINS {moedaFiscal(i.cofins)}</p>
      </li>)}</ul>
      <div className="flex flex-wrap gap-2">
        {aprova && nota.status === 'rascunho' && <Button disabled={ocupado} onClick={() => void executar('enviar')}>Enviar em homologação</Button>}
        {aprova && ['processando', 'enviando', 'erro_envio', 'autorizada'].includes(nota.status) &&
          <Button variant="outline" disabled={ocupado} onClick={() => void executar('consultar')}>Consultar situação na Focus</Button>}
        {edita && ['rascunho', 'rejeitada'].includes(nota.status) && <Button variant="outline" disabled={ocupado}
          onClick={() => setConfirma(true)}>Descartar nota</Button>}
      </div>
      {confirma && <div className="mt-3 flex flex-wrap gap-2">
        <Button disabled={ocupado} onClick={() => void executar('descartar')}>Confirmar descarte</Button>
        <Button variant="outline" disabled={ocupado} onClick={() => setConfirma(false)}>Manter nota</Button>
      </div>}
      {nota.tentativas.length > 0 && <div className="mt-4"><h3 className="font-semibold">Tentativas na Focus</h3>
        <ul className="space-y-1">{nota.tentativas.map((t, indice) => <li key={t.iniciadaEm + indice}>
          {new Date(t.iniciadaEm).toLocaleString('pt-BR')} · {t.tipo === 'enviar' ? 'Envio' : 'Consulta'} · {t.status ? statusFiscal[t.status] ?? t.status : 'Em andamento'}
          {t.codigoHttp && ' · HTTP ' + t.codigoHttp}{t.codigo && ' · ' + t.codigo}
        </li>)}</ul>
      </div>}
    </CardPadrao>}
  </div>
}
