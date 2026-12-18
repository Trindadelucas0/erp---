'use client'
import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { InputPadrao } from '@/components/ui/input-padrao'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
type Papel = { id: string; name: string }; type Agente = { id: string; nome: string; habilitado: boolean; somenteConsulta: boolean; temChave: boolean; chaveFinal?: string; role: Papel }
export function PainelAgentesMcp() {
  const [papeis, setPapeis] = useState<Papel[]>([]); const [agentes, setAgentes] = useState<Agente[]>([]); const [nome, setNome] = useState(''); const [roleId, setRoleId] = useState(''); const [segredo, setSegredo] = useState(''); const [aviso, setAviso] = useState('')
  async function carregar() { const [r, a] = await Promise.all([clienteHttp.get('/roles'), clienteHttp.get('/agente-claude')]); setPapeis(r.data.papeis); setAgentes(a.data.agentes); if (!roleId) setRoleId(r.data.papeis[0]?.id ?? '') }
  useEffect(() => { void carregar().catch(() => setAviso('Não foi possível carregar os agentes.')) }, [])
  async function criar() { await clienteHttp.post('/agente-claude', { nome, roleId, habilitado: false, somenteConsulta: true }); setNome(''); await carregar() }
  async function chave(id: string) { const { data } = await clienteHttp.post(`/agente-claude/${id}/chave`); setSegredo(data.chave); await carregar() }
  return <CardPadrao titulo="Agentes MCP" descricao="Cada agente usa um Papel da empresa. A chave é mostrada somente ao gerar."><div className="space-y-4"><div className="grid gap-3 md:grid-cols-2"><InputPadrao rotulo="Nome do agente" value={nome} onChange={(e) => setNome(e.target.value)} /><SelectPadrao rotulo="Papel" valor={roleId} aoMudar={setRoleId} opcoes={papeis.map((p) => ({ value: p.id, label: p.name }))} /></div><BotaoPrimario disabled={!roleId || nome.trim().length < 2} onClick={() => void criar().catch(() => setAviso('Não foi possível criar o agente.'))}>Criar agente em modo consulta</BotaoPrimario>{segredo && <div className="rounded-md border border-amber-500 bg-amber-50 p-3 text-sm text-amber-950"><strong>Copie agora:</strong><code className="ml-2 break-all">{segredo}</code></div>}{aviso && <p className="text-sm text-muted-foreground">{aviso}</p>}<div className="divide-y rounded-md border">{agentes.map((a) => <div key={a.id} className="flex items-center justify-between gap-3 p-3 text-sm"><span><strong>{a.nome}</strong> · {a.role.name} · {a.somenteConsulta ? 'consulta' : 'escrita'} · {a.habilitado ? 'ativo' : 'desligado'}</span><Button variant="outline" size="sm" onClick={() => void chave(a.id)}>{a.temChave ? 'Girar chave' : 'Gerar chave'}</Button></div>)}</div></div></CardPadrao>
}
