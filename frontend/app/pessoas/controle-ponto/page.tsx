'use client'

import { FormEvent, useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'

type Funcionario = { id: string; ativo: boolean; pessoa: { nome: string }; acesso: { userId: string } | null }
type Usuario = { user: { id: string; name: string; email: string } }
type Dia = {
  data: string; feriado: boolean; previsto: number | null; trabalhado: number; incompleto: boolean; horas: string[]
  originais: { id: string; numero: number; hora: string; desconsiderada: boolean }[]
  ajustes: { id: string; hora: string; tipo: string; motivo: string; operador: string; criadoEm: string }[]
}
type Espelho = { funcionario: string; jornada: string | null; dias: Dia[] }

const dataLocal = () => new Date().toLocaleDateString('en-CA')
const inicioMes = () => dataLocal().slice(0, 7) + '-01'

function Conteudo() {
  const [funcionarios, setFuncionarios] = useState<Funcionario[]>([])
  const [funcionarioId, setFuncionarioId] = useState('')
  const [inicio, setInicio] = useState(inicioMes)
  const [fim, setFim] = useState(dataLocal)
  const [espelho, setEspelho] = useState<Espelho | null>(null)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [dataAjuste, setDataAjuste] = useState(dataLocal)
  const [horaAjuste, setHoraAjuste] = useState('')
  const [motivo, setMotivo] = useState('')
  const [usuarios, setUsuarios] = useState<Usuario[]>([])
  const [usuarioId, setUsuarioId] = useState('')

  useEffect(() => {
    clienteHttp.get<Funcionario[]>('/ponto/funcionarios')
      .then(({ data }) => setFuncionarios(data))
      .catch((falha) => setErro(mensagemDeErroApi(falha, 'Não foi possível carregar os funcionários.')))
  }, [])

  const consultar = useCallback(async () => {
    if (!funcionarioId) return
    setOcupado(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<Espelho>(`/ponto/funcionarios/${funcionarioId}/espelho`, { params: { inicio, fim } })
      setEspelho(data)
    } catch (falha) {
      setEspelho(null)
      setErro(mensagemDeErroApi(falha, 'Não foi possível consultar o espelho de ponto.'))
    } finally {
      setOcupado(false)
    }
  }, [funcionarioId, inicio, fim])

  async function incluir(evento: FormEvent) {
    evento.preventDefault()
    if (!funcionarioId || !horaAjuste || motivo.trim().length < 3) { setErro('Selecione funcionário, hora e motivo de ao menos 3 caracteres.'); return }
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post(`/ponto/funcionarios/${funcionarioId}/ajustes`, {
        tipo: 'inclusao', data: dataAjuste, hora: horaAjuste, motivo: motivo.trim(), operacaoId: crypto.randomUUID(),
      })
      setMensagem('Marcação incluída no espelho com motivo e auditoria.')
      setHoraAjuste('')
      setMotivo('')
      await consultar()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível incluir a marcação.'))
    } finally {
      setOcupado(false)
    }
  }

  async function desconsiderar(marcacaoId: string) {
    const justificativa = window.prompt('Motivo para desconsiderar a marcação original:')?.trim()
    if (!justificativa) return
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post(`/ponto/funcionarios/${funcionarioId}/ajustes`, {
        tipo: 'desconsiderada', marcacaoId, motivo: justificativa, operacaoId: crypto.randomUUID(),
      })
      setMensagem('Marcação desconsiderada no espelho. O registro original foi preservado.')
      await consultar()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível desconsiderar a marcação.'))
    } finally {
      setOcupado(false)
    }
  }

  async function buscarUsuarios() {
    setErro('')
    try {
      const { data } = await clienteHttp.get<Usuario[]>('/ponto/usuarios-disponiveis')
      setUsuarios(data)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'A consulta de usuários exige perfil administrador.'))
    }
  }

  async function vincular() {
    if (!funcionarioId || !usuarioId) return
    setOcupado(true)
    setErro('')
    try {
      await clienteHttp.post(`/ponto/funcionarios/${funcionarioId}/vinculo`, { userId: usuarioId })
      setMensagem('Acesso do funcionário vinculado.')
      setFuncionarios((atual) => atual.map((f) => f.id === funcionarioId ? { ...f, acesso: { userId: usuarioId } } : f))
      setUsuarioId('')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível vincular o acesso.'))
    } finally {
      setOcupado(false)
    }
  }

  const selecionado = funcionarios.find((f) => f.id === funcionarioId)
  return <div className="space-y-6">
    <TituloPagina caminho="Pessoas > Controle de ponto">Controle de ponto</TituloPagina>
    {erro && <Aviso tipo="erro">{erro}</Aviso>}
    {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
    <CardPadrao titulo="Espelho de ponto" descricao="Consulte as marcações da empresa ativa em um período de até 62 dias.">
      <div className="flex flex-wrap items-end gap-3">
        <SelectPadrao rotulo="Funcionário" valor={funcionarioId} aoMudar={(valor) => { setFuncionarioId(valor); setEspelho(null) }}
          opcoes={funcionarios.map((f) => ({ value: f.id, label: f.pessoa.nome + (f.ativo ? '' : ' (inativo)') }))} />
        <label className="space-y-1 text-sm">Data inicial<input type="date" className={classesCampo} value={inicio} onChange={(e) => setInicio(e.target.value)} /></label>
        <label className="space-y-1 text-sm">Data final<input type="date" className={classesCampo} value={fim} onChange={(e) => setFim(e.target.value)} /></label>
        <Button type="button" disabled={!funcionarioId || ocupado} onClick={() => void consultar()}>Consultar</Button>
      </div>
      {espelho && <div className="mt-4 space-y-3">
        <p className="font-medium">{espelho.funcionario} · Jornada: {espelho.jornada ?? 'sem jornada'}</p>
        {espelho.dias.map((dia) => <div key={dia.data} className="rounded-md border p-3 text-sm">
          <p className="font-medium">{dia.data.split('-').reverse().join('/')} {dia.feriado ? '· Feriado' : ''} {dia.incompleto ? '· Marcação incompleta' : ''}</p>
          <p>Previsto: {dia.previsto == null ? '—' : `${dia.previsto} min`} · Trabalhado: {dia.trabalhado} min</p>
          <p>Horários considerados: {dia.horas.join(' · ') || '—'}</p>
          {dia.originais.map((m) => <div key={m.id} className="mt-1 flex items-center gap-2">
            <span>NSR {m.numero} · {m.hora}{m.desconsiderada ? ' · desconsiderada' : ''}</span>
            {!m.desconsiderada && <Button type="button" variant="outline" size="sm" disabled={ocupado} onClick={() => void desconsiderar(m.id)}>Desconsiderar</Button>}
          </div>)}
          {dia.ajustes.map((a) => <p key={a.id} className="mt-1 text-muted-foreground">Ajuste {a.tipo}: {a.hora} · {a.motivo} · {a.operador}</p>)}
        </div>)}
      </div>}
    </CardPadrao>
    <CardPadrao titulo="Incluir marcação" descricao="O ajuste exige motivo e preserva as marcações originais.">
      <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => void incluir(e)}>
        <label className="space-y-1 text-sm">Data<input type="date" className={classesCampo} value={dataAjuste} onChange={(e) => setDataAjuste(e.target.value)} required /></label>
        <label className="space-y-1 text-sm">Hora<input type="time" className={classesCampo} value={horaAjuste} onChange={(e) => setHoraAjuste(e.target.value)} required /></label>
        <label className="space-y-1 text-sm">Motivo<input className={classesCampo} value={motivo} onChange={(e) => setMotivo(e.target.value)} minLength={3} maxLength={400} required /></label>
        <Button type="submit" disabled={!funcionarioId || ocupado}>Incluir</Button>
      </form>
    </CardPadrao>
    {selecionado && !selecionado.acesso && <CardPadrao titulo="Vincular acesso do funcionário" descricao="Esta ação exige perfil administrador.">
      <div className="flex flex-wrap items-end gap-3">
        <Button type="button" variant="outline" onClick={() => void buscarUsuarios()}>Buscar usuários disponíveis</Button>
        {usuarios.length > 0 && <SelectPadrao rotulo="Usuário" valor={usuarioId} aoMudar={setUsuarioId}
          opcoes={usuarios.map((item) => ({ value: item.user.id, label: `${item.user.name} · ${item.user.email}` }))} />}
        <Button type="button" disabled={!usuarioId || ocupado} onClick={() => void vincular()}>Vincular acesso</Button>
      </div>
    </CardPadrao>}
  </div>
}

export default function PaginaControlePonto() {
  return <ProtegerRota chaveDaPagina="controle-ponto"><Conteudo /></ProtegerRota>
}
