'use client'

import { useEffect, useRef, useState } from 'react'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { clienteHttp } from '@/services/api'

export const baseBeneficios = '/beneficios-rh'
export const diaBrBeneficio = (data: string) => data.slice(0, 10).split('-').reverse().join('/')

export function EscolherFuncionarioBeneficios({ id, selecionar, erro }: { id: string; selecionar: (id: string) => void; erro: (texto: string) => void }) {
  const [busca, setBusca] = useState('')
  const [funcionarios, setFuncionarios] = useState<{ id: string; ativo: boolean; pessoa: { nome: string } }[]>([])
  const [nomeSelecionado, setNomeSelecionado] = useState('')
  useEffect(() => {
    const controle = new AbortController()
    const timer = setTimeout(() => {
      clienteHttp.get<typeof funcionarios>(baseBeneficios + '/funcionarios', { params: { q: busca }, signal: controle.signal })
        .then(({ data }) => { if (!controle.signal.aborted) setFuncionarios(data) })
        .catch((falha) => { if (!controle.signal.aborted) erro(extrairMensagemApi(falha, 'Não foi possível buscar os funcionários.')) })
    }, 200)
    return () => { controle.abort(); clearTimeout(timer) }
  }, [busca, erro])
  const opcoes = funcionarios.map((f) => ({ value: f.id, label: f.pessoa.nome + (f.ativo ? '' : ' · Inativo') }))
  if (id && !opcoes.some((o) => o.value === id) && nomeSelecionado) opcoes.unshift({ value: id, label: nomeSelecionado })
  return <div className="grid gap-3 sm:grid-cols-2">
    <InputPadrao rotulo="Buscar funcionário pelo nome" value={busca} maxLength={120} onChange={(e) => setBusca(e.target.value)} />
    <SelectPadrao rotulo="Funcionário" obrigatorio valor={id} opcoes={opcoes} aoMudar={(valor) => {
      selecionar(valor)
      setNomeSelecionado(opcoes.find((o) => o.value === valor)?.label ?? '')
    }} />
  </div>
}

export function useAlteracaoBeneficios() {
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')
  const [revisao, setRevisao] = useState(0)
  const bloqueio = useRef(false)
  const comando = useRef<{ corpo: string; operacaoId: string } | null>(null)

  async function gravar(rota: string, corpo: Record<string, unknown>, mensagem: string, metodo: 'put' | 'post' = 'post', idempotente = false) {
    if (bloqueio.current) return false
    bloqueio.current = true
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      if (idempotente) {
        const conteudo = JSON.stringify([rota, corpo])
        if (comando.current?.corpo !== conteudo) comando.current = { corpo: conteudo, operacaoId: crypto.randomUUID() }
        corpo = { ...corpo, operacaoId: comando.current.operacaoId }
      }
      await clienteHttp[metodo](baseBeneficios + rota, corpo)
      comando.current = null
      setAviso(mensagem)
      setRevisao((valor) => valor + 1)
      return true
    } catch (falha) {
      setErro(extrairMensagemApi(falha, 'Não foi possível salvar a alteração.'))
      return false
    } finally {
      bloqueio.current = false
      setOcupado(false)
    }
  }
  return { ocupado, erro, setErro, aviso, revisao, gravar }
}
