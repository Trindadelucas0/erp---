'use client'
import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
type Funcao = { id: string; nome: string; atividades: string[]; ativa: boolean }
export function PainelDistribuicaoLogistica() {
  const [funcoes, setFuncoes] = useState<Funcao[]>([]); const [nome, setNome] = useState(''); const [atividades, setAtividades] = useState('separacao'); const [prazo, setPrazo] = useState('180'); const [aviso, setAviso] = useState('')
  async function carregar() { const [f, r] = await Promise.all([clienteHttp.get('/funcoes-logistica'), clienteHttp.get('/regras-convocacao')]); setFuncoes(f.data.funcoes); setPrazo(String(r.data.regras.prazoInterrupcaoSeg ?? 180)) }
  useEffect(() => { void carregar().catch(() => setAviso('Não foi possível carregar a distribuição.')) }, [])
  async function criar() { await clienteHttp.post('/funcoes-logistica', { nome, descricao: null, atividades: atividades.split(',').map((v) => v.trim()).filter(Boolean), ativa: true, cargos: [] }); setNome(''); await carregar() }
  async function salvarPrazo() { await clienteHttp.put('/regras-convocacao', { interrupcaoAtiva: true, prazoInterrupcaoSeg: Number(prazo), atividades: {}, prioridadeSeparacao: {} }); setAviso('Regras de convocação salvas.') }
  return <CardPadrao titulo="Distribuição de trabalho" descricao="Funções, disponibilidade e interrupção crítica ficam persistidas por empresa."><div className="space-y-4"><div className="grid gap-3 md:grid-cols-2"><InputPadrao rotulo="Nome da função" value={nome} onChange={(e) => setNome(e.target.value)} /><InputPadrao rotulo="Atividades (separadas por vírgula)" value={atividades} onChange={(e) => setAtividades(e.target.value)} /></div><BotaoPrimario disabled={nome.trim().length < 2} onClick={() => void criar().catch(() => setAviso('Confira as atividades informadas.'))}>Adicionar função</BotaoPrimario><div className="flex max-w-md items-end gap-3"><InputPadrao rotulo="Prazo da interrupção crítica (segundos)" type="number" value={prazo} onChange={(e) => setPrazo(e.target.value)} /><BotaoPrimario onClick={() => void salvarPrazo()}>Salvar</BotaoPrimario></div>{aviso && <p className="text-sm text-muted-foreground">{aviso}</p>}<div className="divide-y rounded-md border">{funcoes.map((f) => <div key={f.id} className="p-3 text-sm"><strong>{f.nome}</strong> · {f.atividades.join(', ')} · {f.ativa ? 'ativa' : 'inativa'}</div>)}</div></div></CardPadrao>
}
