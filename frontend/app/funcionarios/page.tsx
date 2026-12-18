'use client'

import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { normalizarCpf, validarCpf } from '@/lib/documentos'

type Funcionario = {
  id: string
  ativo: boolean
  cargoId: string
  jornadaId: string | null
  dataAdmissao: string
  contratoExperiencia: string | null
  dataDesligamento: string | null
  tipoDesligamento: 'indenizado' | 'trabalhado' | null
  pessoa: { cpf: string; nome: string }
  cargo: { nome: string }
  jornada: { nome: string } | null
}
type Opcao = { id: string; nome: string; ativo: boolean }
type Formulario = {
  cpf: string; nome: string; cargoId: string; jornadaId: string; dataAdmissao: string
  contratoExperiencia: string; dataDesligamento: string; tipoDesligamento: string; ativo: boolean
}
const vazio: Formulario = {
  cpf: '', nome: '', cargoId: '', jornadaId: '', dataAdmissao: '', contratoExperiencia: '',
  dataDesligamento: '', tipoDesligamento: '', ativo: true,
}

function Conteudo() {
  const [funcionarios, setFuncionarios] = useState<Funcionario[]>([])
  const [cargos, setCargos] = useState<Opcao[]>([])
  const [jornadas, setJornadas] = useState<Opcao[]>([])
  const [form, setForm] = useState<Formulario>(vazio)
  const [edicaoId, setEdicaoId] = useState<string | null>(null)
  const [aberto, setAberto] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [cpfExistente, setCpfExistente] = useState(false)

  const carregar = useCallback(async () => {
    try {
      const [rf, rc, rj] = await Promise.all([
        clienteHttp.get<{ funcionarios: Funcionario[] }>('/funcionarios'),
        clienteHttp.get<{ cargos: Opcao[] }>('/cargos'),
        clienteHttp.get<{ jornadas: Opcao[] }>('/jornadas'),
      ])
      setFuncionarios(rf.data.funcionarios ?? [])
      setCargos(rc.data.cargos ?? [])
      setJornadas(rj.data.jornadas ?? [])
      setErro('')
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar o cadastro.'))
    }
  }, [])

  useEffect(() => { void carregar() }, [carregar])

  function alterar<K extends keyof Formulario>(campo: K, valor: Formulario[K]) {
    setForm((atual) => ({ ...atual, [campo]: valor }))
  }

  function novo() {
    setForm(vazio)
    setEdicaoId(null)
    setCpfExistente(false)
    setErro('')
    setAberto(true)
  }

  function editar(funcionario: Funcionario) {
    setEdicaoId(funcionario.id)
    setForm({
      cpf: funcionario.pessoa.cpf, nome: funcionario.pessoa.nome, cargoId: funcionario.cargoId,
      jornadaId: funcionario.jornadaId ?? '', dataAdmissao: funcionario.dataAdmissao.slice(0, 10),
      contratoExperiencia: funcionario.contratoExperiencia ?? '',
      dataDesligamento: funcionario.dataDesligamento?.slice(0, 10) ?? '',
      tipoDesligamento: funcionario.tipoDesligamento ?? '', ativo: funcionario.ativo,
    })
    setCpfExistente(false)
    setErro('')
    setAberto(true)
  }

  async function conferirCpf() {
    if (edicaoId || !validarCpf(normalizarCpf(form.cpf))) return
    try {
      const { data } = await clienteHttp.get<{ pessoa: { nome: string; funcionarioId: string | null } | null }>('/funcionarios/por-documento', { params: { cpf: normalizarCpf(form.cpf) } })
      setCpfExistente(!!data.pessoa?.funcionarioId)
      if (data.pessoa?.nome && !data.pessoa.funcionarioId) alterar('nome', data.pessoa.nome)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível consultar o CPF.'))
    }
  }

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault()
    if (cpfExistente) { setErro('CPF já vinculado a um funcionário.'); return }
    if (!validarCpf(normalizarCpf(form.cpf))) { setErro('Informe um CPF válido.'); return }
    if (!form.cargoId || !form.dataAdmissao || form.nome.trim().length < 2) { setErro('Preencha nome, cargo e data de admissão.'); return }
    if (Boolean(form.dataDesligamento) !== Boolean(form.tipoDesligamento)) { setErro('Informe data e tipo de desligamento juntos.'); return }
    setOcupado(true)
    setErro('')
    const corpo = {
      cpf: normalizarCpf(form.cpf), nome: form.nome.trim(), cargoId: form.cargoId,
      jornadaId: form.jornadaId || null, dataAdmissao: form.dataAdmissao,
      contratoExperiencia: form.contratoExperiencia.trim() || null,
      dataDesligamento: form.dataDesligamento || null,
      tipoDesligamento: form.tipoDesligamento || null, ativo: form.ativo,
    }
    try {
      if (edicaoId) await clienteHttp.put(`/funcionarios/${edicaoId}`, corpo)
      else await clienteHttp.post('/funcionarios', corpo)
      setAberto(false)
      setMensagem(edicaoId ? 'Funcionário atualizado.' : 'Funcionário cadastrado.')
      await carregar()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível salvar o funcionário.'))
    } finally {
      setOcupado(false)
    }
  }

  return <div className="space-y-6">
    <TituloPagina caminho="Cadastros > Funcionários">Funcionários</TituloPagina>
    {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
    {erro && <Aviso tipo="erro">{erro}</Aviso>}
    <CardPadrao titulo="Cadastro de funcionários" acoes={<Button type="button" onClick={novo}>Novo funcionário</Button>}>
      <div className="space-y-2">
        {funcionarios.length === 0 && <p className="text-sm text-muted-foreground">Nenhum funcionário cadastrado nesta empresa.</p>}
        {funcionarios.map((funcionario) => <button key={funcionario.id} type="button" onClick={() => editar(funcionario)} className="flex w-full flex-wrap items-center justify-between gap-2 rounded-md border p-3 text-left hover:bg-muted/50">
          <span><strong>{funcionario.pessoa.nome}</strong><span className="block text-sm text-muted-foreground">{funcionario.cargo.nome} · {funcionario.pessoa.cpf}</span></span>
          <span className="text-sm">{funcionario.ativo ? 'Ativo' : 'Inativo'}</span>
        </button>)}
      </div>
    </CardPadrao>
    {aberto && <CardPadrao titulo={edicaoId ? 'Editar funcionário' : 'Novo funcionário'} descricao="O cadastro pertence à empresa ativa. O acesso ao ERP é gerenciado em Configurações → Geral → Usuários.">
      <form onSubmit={(evento) => void salvar(evento)} className="grid gap-4 sm:grid-cols-2">
        <label className="space-y-1 text-sm">CPF *<input className={classesCampo} value={form.cpf} disabled={!!edicaoId} onChange={(e) => { alterar('cpf', e.target.value); setCpfExistente(false) }} onBlur={() => void conferirCpf()} required /></label>
        <label className="space-y-1 text-sm">Nome *<input className={classesCampo} value={form.nome} disabled={!!edicaoId} onChange={(e) => alterar('nome', e.target.value)} required /></label>
        {cpfExistente && <Aviso tipo="erro">CPF já vinculado a um funcionário.</Aviso>}
        <SelectPadrao rotulo="Cargo" valor={form.cargoId} aoMudar={(v) => alterar('cargoId', v)} opcoes={cargos.filter((c) => c.ativo || c.id === form.cargoId).map((c) => ({ value: c.id, label: c.nome }))} obrigatorio />
        <SelectPadrao rotulo="Jornada" valor={form.jornadaId} aoMudar={(v) => alterar('jornadaId', v)} opcoes={jornadas.filter((j) => j.ativo || j.id === form.jornadaId).map((j) => ({ value: j.id, label: j.nome }))} />
        <label className="space-y-1 text-sm">Data de admissão *<input type="date" className={classesCampo} value={form.dataAdmissao} onChange={(e) => alterar('dataAdmissao', e.target.value)} required /></label>
        <label className="space-y-1 text-sm">Contrato de experiência (dias)<input className={classesCampo} placeholder="30/60" value={form.contratoExperiencia} onChange={(e) => alterar('contratoExperiencia', e.target.value)} /></label>
        <label className="space-y-1 text-sm">Data de desligamento<input type="date" className={classesCampo} value={form.dataDesligamento} onChange={(e) => alterar('dataDesligamento', e.target.value)} /></label>
        <SelectPadrao rotulo="Tipo de desligamento" valor={form.tipoDesligamento} aoMudar={(v) => alterar('tipoDesligamento', v)} opcoes={[{ value: 'indenizado', label: 'Indenizado' }, { value: 'trabalhado', label: 'Trabalhado' }]} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.ativo} onChange={(e) => alterar('ativo', e.target.checked)} />Ativo</label>
        <div className="flex gap-2 sm:col-span-2"><Button type="submit" disabled={ocupado || cpfExistente}>{ocupado ? 'Salvando...' : 'Salvar funcionário'}</Button><Button type="button" variant="outline" onClick={() => setAberto(false)} disabled={ocupado}>Cancelar</Button></div>
      </form>
    </CardPadrao>}
  </div>
}

export default function PaginaFuncionarios() {
  return <ProtegerRota chaveDaPagina="funcionarios"><Conteudo /></ProtegerRota>
}
