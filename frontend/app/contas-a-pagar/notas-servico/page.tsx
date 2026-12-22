'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { classesCampo, classesCampoLista } from '@/components/ui/classes-campo'
import type { PlanoFinanceiroOpcao } from '@/lib/contas-a-pagar'

type Situacao = 'conferir' | 'lancar' | 'lendo' | 'lancada' | 'dispensada' | 'fora'

type Nota = {
  id: string
  chave: string
  numero: string
  prestadorNome: string
  prestadorDocumento: string
  dataEmissao: string | null
  competencia: string | null
  descricao: string
  valorServico: number
  valorLiquido: number | null
  totalRetido: number
  retencoes: { imposto: string; valor: number }[]
  situacao: Situacao
  explicacao: string
  contaCodigo: string | null
  sugestao: {
    vencimento: string
    planoFinanceiroId: string
    recorrencia: string | null
    prestadorCadastrado: boolean
    parecidas: { codigo: string; valor: number; vencimento: string }[]
  } | null
}

type Dados = { ligada: boolean; ultimaEm: string | null; erro: string; planos: PlanoFinanceiroOpcao[]; totais: Record<Situacao, number>; notas: Nota[] }

const GRUPOS: { situacao: Situacao; titulo: string; aberto: boolean }[] = [
  { situacao: 'conferir', titulo: 'Com problema', aberto: true },
  { situacao: 'lancar', titulo: 'Para conferir e lançar', aberto: true },
  { situacao: 'lendo', titulo: 'Esperando o arquivo da nota', aberto: false },
  { situacao: 'lancada', titulo: 'Já em contas a pagar', aberto: false },
  { situacao: 'dispensada', titulo: 'Marcadas para não lançar', aberto: false },
  { situacao: 'fora', titulo: 'Fora: canceladas, substituídas ou de outra empresa', aberto: false },
]

const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = (iso: string | null) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : 'sem data')
const documento = (d: string) =>
  d.length === 14 ? d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4') : d

type Enviar = (nota: Nota, acao: string, corpo: object) => Promise<void>

/** Vencimento e plano de uma nota, com os botões de lançar e de não lançar. */
function Conferencia({ nota, planos, podeCriar, podeEditar, ocupado, enviar }: { nota: Nota; planos: PlanoFinanceiroOpcao[]; podeCriar: boolean; podeEditar: boolean; ocupado: boolean; enviar: Enviar }) {
  const s = nota.sugestao
  const [vencimento, setVencimento] = useState(s?.vencimento ?? '')
  const [plano, setPlano] = useState(s?.planoFinanceiroId ?? '')
  const [outraDespesa, setOutraDespesa] = useState(false)
  const [motivo, setMotivo] = useState('')
  const repetida = (s?.parecidas.length ?? 0) > 0

  return (
    <div className="mt-2 space-y-3">
      {s?.recorrencia && <p>É a nota da despesa recorrente “{s.recorrencia}”: o vencimento veio dela.</p>}
      {s && !s.prestadorCadastrado && <p className="text-muted-foreground">Prestador sem cadastro em Fornecedores: a conta usa o nome e o documento da nota.</p>}
      {s && podeCriar && (
        <>
          {repetida && (
            <div className="rounded-md bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-400">
              <p>
                Atenção: já existe conta deste prestador com o mesmo valor: {s.parecidas.map((c) => `${c.codigo} (${reais(c.valor)}, vencimento ${dia(c.vencimento)})`).join('; ')}. Se for a mesma despesa, use “Não lançar”.
              </p>
              <label htmlFor={`outra-despesa-${nota.id}`} className="flex min-h-10 items-center gap-2">
                <input id={`outra-despesa-${nota.id}`} name={`outra-despesa-${nota.numero}`} type="checkbox" className="size-5" checked={outraDespesa} onChange={(e) => setOutraDespesa(e.target.checked)} />
                Não é a mesma despesa
              </label>
            </div>
          )}
          <div className="flex flex-wrap items-end gap-2">
            <div className="space-y-1">
              <Label htmlFor={`vencimento-${nota.id}`}>Vencimento</Label>
              <input id={`vencimento-${nota.id}`} name={`vencimento-nfse-${nota.numero}`} type="date" value={vencimento} onChange={(e) => setVencimento(e.target.value)} className={classesCampoLista} />
            </div>
            <div className="min-w-0 flex-1 basis-56 space-y-1">
              <Label htmlFor={`plano-${nota.id}`}>Plano financeiro</Label>
              <select id={`plano-${nota.id}`} name={`plano-nfse-${nota.numero}`} value={plano} onChange={(e) => setPlano(e.target.value)} className={classesCampo}>
                <option value="">Escolha o plano</option>
                {planos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.codigo ? `${p.codigo} ${p.nome}` : p.nome}
                  </option>
                ))}
              </select>
            </div>
            <Button
              type="button"
              name={`lancar-nfse-${nota.numero}`}
              className="min-h-10"
              disabled={ocupado || !vencimento || !plano || (repetida && !outraDespesa)}
              onClick={() => void enviar(nota, 'lancar', { vencimento, planoFinanceiroId: plano, confirmarRepetida: outraDespesa })}
            >
              Criar conta a pagar de {reais(nota.valorLiquido ?? 0)}
            </Button>
          </div>
        </>
      )}
      {podeEditar && (
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-56 space-y-1">
            <Label htmlFor={`motivo-${nota.id}`}>{nota.contaCodigo ? 'O que foi feito com a conta' : 'Motivo para não lançar'}</Label>
            <input id={`motivo-${nota.id}`} name={`motivo-nfse-${nota.numero}`} type="text" maxLength={300} placeholder={nota.contaCodigo ? 'Ex.: já paga, prestador vai devolver' : 'Ex.: já lançada à mão'} value={motivo} onChange={(e) => setMotivo(e.target.value)} className={classesCampo} />
          </div>
          <Button type="button" variant="outline" name={`dispensar-nfse-${nota.numero}`} className="min-h-10" disabled={ocupado || motivo.trim().length < 5} onClick={() => void enviar(nota, 'dispensar', { motivo })}>
            {nota.contaCodigo ? 'Marcar como conferida' : 'Não lançar'}
          </Button>
        </div>
      )}
    </div>
  )
}

function ConteudoNotasServico() {
  const podeCriar = usePermissao('financeiro:create')
  const podeEditar = usePermissao('financeiro:edit')
  const [dados, setDados] = useState<Dados | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')

  const carregar = useCallback(async () => {
    try {
      setDados((await clienteHttp.get<Dados>('/notas-servico')).data)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível carregar as notas de serviço.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const enviar: Enviar = async (nota, acao, corpo) => {
    setErro('')
    setMensagem('')
    setOcupado(true)
    try {
      const { data } = await clienteHttp.post<Dados & { mensagem: string }>(`/notas-servico/${nota.id}/${acao}`, corpo)
      setDados(data)
      setMensagem(data.mensagem)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível concluir.'))
    } finally {
      setOcupado(false)
      window.scrollTo({ top: 0 })
    }
  }

  return (
    <div className="mx-auto min-w-0 max-w-[80rem] space-y-4 pb-16 text-sm">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">Notas de serviço</h1>
          <p className="text-muted-foreground">NFS-e emitidas contra a empresa. Confira cada uma para criar a conta a pagar.</p>
        </div>
        <Button asChild variant="outline">
          <Link href="/contas-a-pagar">Voltar para Contas a pagar</Link>
        </Button>
      </header>

      {dados && !dados.ligada && (
        <p className="rounded-md bg-amber-500/10 px-3 py-2 text-amber-700 dark:text-amber-400">
          A busca de NFS-e está desligada: nenhuma nota nova chega. O Administrador liga em Configurações › Integrações › Buscador de NF.
        </p>
      )}
      {dados?.erro && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-destructive">
          A última busca falhou: {dados.erro}
        </p>
      )}
      {mensagem && (
        <p role="status" id="notas-servico-resultado" className="rounded-md bg-primary/10 px-3 py-2 text-primary">
          {mensagem}
        </p>
      )}
      {erro && (
        <p role="alert" id="notas-servico-erro" className="rounded-md bg-destructive/10 px-3 py-2 text-destructive">
          {erro}
        </p>
      )}

      {!dados && !erro && <p className="text-muted-foreground">Carregando…</p>}
      {dados && dados.notas.length === 0 && <p className="text-muted-foreground">Nenhuma nota de serviço encontrada.</p>}
      {dados &&
        GRUPOS.filter((g) => dados.totais[g.situacao] > 0).map((g) => {
          const doGrupo = dados.notas.filter((n) => n.situacao === g.situacao)
          return (
            <details key={g.situacao} open={g.aberto} className="rounded-md border border-border px-3 py-2">
              <summary className="cursor-pointer py-1 font-medium">
                {g.titulo}: {dados.totais[g.situacao]}
              </summary>
              <ul className="divide-y divide-border">
                {doGrupo.map((n) => (
                  <li key={n.id} className="space-y-1 py-3">
                    <p className="font-medium">
                      {n.numero ? `NFS-e ${n.numero} · ` : ''}
                      {n.prestadorNome}
                      {n.prestadorDocumento && <span className="font-normal text-muted-foreground"> · {documento(n.prestadorDocumento)}</span>}
                    </p>
                    <p className="text-muted-foreground">
                      Emitida em {dia(n.dataEmissao)}
                      {n.competencia ? ` · competência ${dia(n.competencia)}` : ''}
                    </p>
                    {n.descricao && <p className="whitespace-pre-line break-words">{n.descricao}</p>}
                    <p>
                      Valor do serviço: {reais(n.valorServico)}
                      {n.totalRetido > 0 && ` · Impostos retidos: ${reais(n.totalRetido)} (${n.retencoes.map((x) => `${x.imposto} ${reais(x.valor)}`).join(', ')})`}
                      {n.valorLiquido != null && (
                        <>
                          {' · '}
                          <strong>A pagar ao prestador: {reais(n.valorLiquido)}</strong>
                        </>
                      )}
                    </p>
                    {n.totalRetido > 0 && n.situacao === 'lancar' && <p className="text-muted-foreground">Os impostos retidos são recolhidos à parte: o sistema não cria conta para eles.</p>}
                    {n.explicacao && <p>{n.explicacao}</p>}
                    <a
                      href={`https://www.nfse.gov.br/ConsultaPublica/?tpc=1&chave=${n.chave}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex min-h-8 items-center underline"
                    >
                      Ver a nota no portal nacional (abre em outra aba)
                    </a>
                    {(n.situacao === 'lancar' || n.situacao === 'conferir') && (podeCriar || podeEditar) && (
                      <Conferencia key={n.sugestao?.recorrencia ?? ''} nota={n} planos={dados.planos} podeCriar={podeCriar} podeEditar={podeEditar} ocupado={ocupado} enviar={enviar} />
                    )}
                    {n.situacao === 'dispensada' && podeEditar && (
                      <Button type="button" variant="outline" name={`reabrir-nfse-${n.numero}`} className="min-h-10" disabled={ocupado} onClick={() => void enviar(n, 'reabrir', {})}>
                        Voltar para conferir
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {doGrupo.length < dados.totais[g.situacao] && (
                <p className="py-1 text-muted-foreground">
                  Mostrando {doGrupo.length} de {dados.totais[g.situacao]}.
                </p>
              )}
            </details>
          )
        })}
    </div>
  )
}

export default function PaginaNotasServico() {
  return (
    <ProtegerRota chaveDaPagina="contas-a-pagar">
      <ConteudoNotasServico />
    </ProtegerRota>
  )
}
