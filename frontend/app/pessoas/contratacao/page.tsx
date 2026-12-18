'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { validarCpf } from '@/lib/documentos'
import { urlPublicaDoApp } from '@/lib/url-publica'

type AdmissaoResumo = {
  id: string
  nome: string | null
  status: string
  statusAcesso: string | null
  dataAdmissao: string
  tokenExpiraEm: string | null
  cargo: { nome: string }
  jornada: { nome: string } | null
}

type AdmissaoDetalhe = AdmissaoResumo & {
  cpf: string
  email: string | null
  telefone: string | null
  motivoRevisao: string | null
  arquivos: { id: string; tipoDocumento: string; nomeOriginal: string }[]
  eventos: { id: string; acao: string; motivo: string | null; criadoEm: string }[]
}

type Opcao = { id: string; nome: string }

const rotulos: Record<string, string> = {
  aguardando_contratado: 'Aguardando contratado',
  em_conferencia: 'Em conferência',
  concluida: 'Concluída',
  cancelada: 'Cancelada',
}

function ConteudoContratacao() {
  const [lista, setLista] = useState<AdmissaoResumo[]>([])
  const [total, setTotal] = useState(0)
  const [pagina, setPagina] = useState(1)
  const [cargos, setCargos] = useState<Opcao[]>([])
  const [jornadas, setJornadas] = useState<Opcao[]>([])
  const [detalhe, setDetalhe] = useState<AdmissaoDetalhe | null>(null)
  const [cpf, setCpf] = useState('')
  const [cargoId, setCargoId] = useState('')
  const [jornadaId, setJornadaId] = useState('')
  const [dataAdmissao, setDataAdmissao] = useState('')
  const [motivo, setMotivo] = useState('')
  const [link, setLink] = useState('')
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [carregando, setCarregando] = useState(true)
  const [ocupado, setOcupado] = useState(false)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const [{ data: admissoes }, { data: opcoes }] = await Promise.all([
        clienteHttp.get<{ lista: AdmissaoResumo[]; total: number }>('/admissoes-rh', { params: { pagina } }),
        clienteHttp.get<{ cargos: Opcao[]; jornadas: Opcao[] }>('/admissoes-rh/opcoes'),
      ])
      setLista(admissoes.lista)
      setTotal(admissoes.total)
      setCargos(opcoes.cargos)
      setJornadas(opcoes.jornadas)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível carregar as admissões.'))
    } finally {
      setCarregando(false)
    }
  }, [pagina])

  useEffect(() => { void carregar() }, [carregar])

  async function abrir(id: string) {
    setErro('')
    try {
      const { data } = await clienteHttp.get<AdmissaoDetalhe>(`/admissoes-rh/${id}`)
      setDetalhe(data)
      setMotivo('')
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível abrir a admissão.'))
    }
  }

  async function criar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setErro('')
    setMensagem('')
    if (!validarCpf(cpf.replace(/\D/g, ''))) return setErro('Informe um CPF válido.')
    if (!cargoId || !dataAdmissao) return setErro('Informe cargo e data de admissão.')
    setOcupado(true)
    try {
      const { data } = await clienteHttp.post<{ registro: AdmissaoResumo; token: string }>('/admissoes-rh', {
        cpf: cpf.replace(/\D/g, ''), cargoId, jornadaId: jornadaId || null, dataAdmissao,
      })
      setLink(`${urlPublicaDoApp()}/admissao/${data.token}`)
      setMensagem('Convite criado. Copie o link e envie ao contratado. Ele vale por 15 dias.')
      setCpf('')
      setPagina(1)
      await carregar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível criar o convite.'))
    } finally {
      setOcupado(false)
    }
  }

  async function acao(tipo: 'aprovar' | 'devolver' | 'renovar' | 'cancelar') {
    if (!detalhe) return
    if ((tipo === 'devolver' || tipo === 'cancelar') && motivo.trim().length < 3) {
      setErro('Informe um motivo com pelo menos três caracteres.')
      return
    }
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ token?: string }>(`/admissoes-rh/${detalhe.id}/acoes`, {
        acao: tipo, ...(tipo === 'devolver' || tipo === 'cancelar' ? { motivo: motivo.trim() } : {}),
      })
      if (data.token) setLink(`${urlPublicaDoApp()}/admissao/${data.token}`)
      setMensagem(tipo === 'aprovar' ? 'Admissão aprovada. O acesso aguarda decisão em Aprovações pendentes.' :
        tipo === 'cancelar' ? 'Admissão cancelada.' : 'Novo link gerado. Envie ao contratado.')
      setDetalhe(null)
      await carregar()
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível concluir a ação.'))
    } finally {
      setOcupado(false)
    }
  }

  async function baixarArquivo(arquivo: AdmissaoDetalhe['arquivos'][number]) {
    if (!detalhe) return
    try {
      const { data } = await clienteHttp.get<Blob>(`/admissoes-rh/${detalhe.id}/arquivos/${arquivo.id}`, { responseType: 'blob' })
      const url = URL.createObjectURL(data)
      const destino = document.createElement('a')
      destino.href = url
      destino.download = arquivo.nomeOriginal
      destino.click()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível baixar o documento.'))
    }
  }

  return (
    <div className="space-y-4">
      <CardPadrao titulo="Contratação" descricao="Crie o convite, confira a ficha enviada pelo contratado e aprove o vínculo.">
        {erro && <p role="alert" className="mb-3 text-sm text-destructive">{erro}</p>}
        {mensagem && <p role="status" className="mb-3 text-sm">{mensagem}</p>}
        {link && <div className="mb-4 space-y-2">
          <label htmlFor="link-admissao" className="text-sm font-medium">Link do contratado</label>
          <input id="link-admissao" readOnly value={link} onFocus={(e) => e.target.select()} className="w-full rounded-md border px-3 py-2 text-sm" />
          <Button type="button" variant="outline" onClick={() => void navigator.clipboard.writeText(link)}>Copiar link</Button>
        </div>}
        <form onSubmit={(e) => void criar(e)} className="mb-5 grid gap-3 rounded-md border p-4 md:grid-cols-2">
          <h2 className="md:col-span-2 font-semibold">Nova contratação</h2>
          <label className="space-y-1 text-sm">CPF<input required value={cpf} onChange={(e) => setCpf(e.target.value)} className="w-full rounded-md border px-3 py-2" /></label>
          <label className="space-y-1 text-sm">Data de admissão<input required type="date" value={dataAdmissao} onChange={(e) => setDataAdmissao(e.target.value)} className="w-full rounded-md border px-3 py-2" /></label>
          <SelectPadrao rotulo="Cargo" valor={cargoId} aoMudar={setCargoId} opcoes={cargos.map((c) => ({ value: c.id, label: c.nome }))} obrigatorio />
          <SelectPadrao rotulo="Jornada" valor={jornadaId} aoMudar={setJornadaId} opcoes={jornadas.map((j) => ({ value: j.id, label: j.nome }))} placeholder="Sem jornada" />
          <Button type="submit" disabled={ocupado} className="md:col-span-2">Gerar link de admissão</Button>
        </form>
        {carregando ? <p>Carregando admissões…</p> : lista.length === 0 && !erro ? <p>Nenhuma admissão cadastrada.</p> :
          <div className="space-y-2">{lista.map((item) => <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-sm">
            <div><strong>{item.nome || 'Aguardando ficha'}</strong><p>{item.cargo.nome} · {new Date(item.dataAdmissao).toLocaleDateString('pt-BR')} · {rotulos[item.status] ?? item.status}</p></div>
            <Button type="button" variant="outline" onClick={() => void abrir(item.id)}>Conferir</Button>
          </div>)}</div>}
        {total > 30 && <div className="mt-3 flex items-center gap-3"><Button type="button" variant="outline" disabled={pagina === 1} onClick={() => setPagina(pagina - 1)}>Anterior</Button><span>Página {pagina} de {Math.ceil(total / 30)}</span><Button type="button" variant="outline" disabled={pagina * 30 >= total} onClick={() => setPagina(pagina + 1)}>Próxima</Button></div>}
      </CardPadrao>
      {detalhe && <CardPadrao titulo={`Conferir admissão — ${detalhe.nome || detalhe.cpf}`}>
        <div className="space-y-2 text-sm">
          <p>CPF: {detalhe.cpf} · Cargo: {detalhe.cargo.nome} · Jornada: {detalhe.jornada?.nome || 'Não informada'}</p>
          <p>E-mail: {detalhe.email || 'Não informado'} · Telefone: {detalhe.telefone || 'Não informado'}</p>
          <p>Situação: {rotulos[detalhe.status] ?? detalhe.status}</p>
          {detalhe.motivoRevisao && <p>Correção solicitada: {detalhe.motivoRevisao}</p>}
          <h3 className="font-semibold">Documentos</h3>
          {detalhe.arquivos.length ? detalhe.arquivos.map((arquivo) => <Button key={arquivo.id} type="button" variant="outline" onClick={() => void baixarArquivo(arquivo)}>{arquivo.tipoDocumento}: {arquivo.nomeOriginal}</Button>) : <p>Nenhum documento enviado.</p>}
          <h3 className="font-semibold">Histórico</h3>
          {detalhe.eventos.map((evento) => <p key={evento.id}>{new Date(evento.criadoEm).toLocaleString('pt-BR')}: {evento.acao}{evento.motivo ? ` — ${evento.motivo}` : ''}</p>)}
          {detalhe.status !== 'concluida' && detalhe.status !== 'cancelada' && <div className="space-y-2">
            <label className="block">Motivo para devolver ou cancelar<input value={motivo} onChange={(e) => setMotivo(e.target.value)} className="mt-1 w-full rounded-md border px-3 py-2" /></label>
            <div className="flex flex-wrap gap-2">
              {detalhe.status === 'em_conferencia' && <><Button type="button" disabled={ocupado} onClick={() => void acao('aprovar')}>Aprovar admissão</Button><Button type="button" variant="outline" disabled={ocupado} onClick={() => void acao('devolver')}>Devolver para correção</Button></>}
              {detalhe.status === 'aguardando_contratado' && <Button type="button" variant="outline" disabled={ocupado} onClick={() => void acao('renovar')}>Gerar novo link</Button>}
              <Button type="button" variant="outline" disabled={ocupado} onClick={() => void acao('cancelar')}>Cancelar admissão</Button>
            </div>
          </div>}
          <Button type="button" variant="outline" onClick={() => setDetalhe(null)}>Fechar</Button>
        </div>
      </CardPadrao>}
    </div>
  )
}

export default function PaginaContratacao() {
  return <ProtegerRota chaveDaPagina="contratacao"><ConteudoContratacao /></ProtegerRota>
}
