'use client'

import { useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { Label } from '@/components/ui/label'
import { classesCampo } from '@/components/ui/classes-campo'
import { cn } from '@/lib/utils'
import { diasDoVencimento, saldoDaConta, textoDoPrazo } from '@/lib/contas-a-pagar'
import { montarUrlWhatsapp } from '@/lib/whatsapp-portal'
import { type ContaReceberLista, formatarDataBr, formatarMoedaBr, mensagemDeCobranca, rotuloMeioDeContato } from '@/lib/contas-a-receber'

export type ClienteDaCobranca = { id: string; nome: string; telefone: string | null; whatsapp: boolean }

type Props = {
  cliente: ClienteDaCobranca | null
  /** Títulos vencidos e em aberto do cliente, do mais antigo ao mais novo. */
  vencidos: ContaReceberLista[]
  hoje: string
  empresa?: string | null
  aoFechar: () => void
  /** Contato anotado nos títulos: a lista precisa recarregar. */
  aoAnotar: (mensagem: string) => void
}

/** Cobrança do cliente: o que está vencido, a mensagem pronta e a anotação do contato. */
export function ModalCobrarCliente({ cliente, vencidos, hoje, empresa, aoFechar, aoAnotar }: Props) {
  const [texto, setTexto] = useState('')
  const [meio, setMeio] = useState<'whatsapp' | 'telefone' | 'outro'>('whatsapp')
  const [aviso, setAviso] = useState<string | null>(null)
  const [erro, setErro] = useState<string | null>(null)
  const [gravando, setGravando] = useState(false)

  const clienteId = cliente?.id
  const chave = vencidos.map((c) => c.id).join('|')
  useEffect(() => {
    if (!clienteId) return
    setTexto(mensagemDeCobranca(vencidos, empresa))
    setMeio('whatsapp')
    setAviso(null)
    setErro(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteId, chave])

  if (!cliente) return null

  const total = vencidos.reduce((s, c) => s + Math.round(saldoDaConta(c) * 100), 0) / 100
  const ultimo = vencidos.flatMap((c) => c.contatosCobranca ?? []).sort((a, b) => String(b.data).localeCompare(String(a.data)))[0]
  let urlWhatsapp: string | null = null
  if (cliente.telefone) {
    try {
      urlWhatsapp = montarUrlWhatsapp(cliente.telefone, texto)
    } catch {
      urlWhatsapp = null
    }
  }

  async function copiar() {
    try {
      await navigator.clipboard.writeText(texto)
      setAviso('Mensagem copiada. Depois de enviar, clique em “Anotar que cobrei”.')
    } catch {
      setAviso('Não foi possível copiar: selecione o texto e copie à mão.')
    }
  }

  async function anotar() {
    setGravando(true)
    setErro(null)
    try {
      await clienteHttp.post('/contas-a-receber/contatos', { tituloIds: vencidos.map((c) => c.id), meio })
      aoAnotar(`Cobrança de ${cliente!.nome} anotada em ${vencidos.length === 1 ? '1 título' : `${vencidos.length} títulos`} (${rotuloMeioDeContato(meio)}).`)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Não foi possível anotar o contato.'))
    } finally {
      setGravando(false)
    }
  }

  return (
    <Modal
      aberto
      aoFechar={() => { if (!gravando) aoFechar() }}
      titulo={`Cobrar ${cliente.nome}`}
      descricao={
        [cliente.telefone ? `Telefone ${cliente.telefone}` : 'Sem telefone no cadastro do cliente', ultimo ? `última cobrança em ${formatarDataBr(ultimo.data)}` : 'nenhuma cobrança anotada ainda'].join(' · ')
      }
      largura="2xl"
      rodape={
        <div className="flex w-full flex-wrap items-end justify-between gap-2">
          <div className="min-w-0 space-y-1.5">
            <Label htmlFor="cobranca-meio">Cobrei por</Label>
            <select id="cobranca-meio" name="cobranca-meio" className={cn(classesCampo, 'w-40')} value={meio} disabled={gravando} onChange={(e) => setMeio(e.target.value as typeof meio)}>
              <option value="whatsapp">WhatsApp</option>
              <option value="telefone">Telefone</option>
              <option value="outro">Outro meio</option>
            </select>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={aoFechar} disabled={gravando}>Fechar</Button>
            <Button type="button" name="anotar-cobranca" disabled={gravando || vencidos.length === 0} onClick={() => void anotar()}>{gravando ? 'Anotando…' : 'Anotar que cobrei'}</Button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {vencidos.length === 0 ? (
          <p className="text-sm text-muted-foreground">Este cliente não tem título vencido em aberto.</p>
        ) : (
          <>
            <div>
              <p className="font-mono text-3xl font-medium tracking-tight text-destructive tabular-nums">{formatarMoedaBr(total)}</p>
              <p className="text-sm text-muted-foreground">{vencidos.length === 1 ? '1 título vencido' : `${vencidos.length} títulos vencidos`}</p>
            </div>
            <ul className="divide-y divide-border/70 rounded-lg border border-border/70 text-sm" aria-label="Títulos vencidos">
              {vencidos.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="min-w-0 truncate">
                    <span className="font-mono tabular-nums">{formatarDataBr(c.vencimento)}</span>
                    <span className="ml-2 text-destructive">{textoDoPrazo(diasDoVencimento(c.vencimento, hoje))}</span>
                    <span className="ml-2 text-muted-foreground">{c.numeroDocumento || c.codigoExibicao || c.codigo}</span>
                  </span>
                  <span className="shrink-0 font-mono font-medium tabular-nums">{formatarMoedaBr(saldoDaConta(c))}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-1.5">
              <Label htmlFor="cobranca-mensagem">Mensagem (ajuste antes de enviar, se quiser)</Label>
              <textarea id="cobranca-mensagem" name="cobranca-mensagem" className={cn(classesCampo, 'h-auto min-h-[10rem] py-2')} value={texto} onChange={(e) => setTexto(e.target.value)} />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {urlWhatsapp ? (
                <Button asChild variant="outline">
                  <a href={urlWhatsapp} target="_blank" rel="noopener noreferrer" onClick={() => { setMeio('whatsapp'); setAviso('WhatsApp aberto em outra aba. Depois de enviar, clique em “Anotar que cobrei”.') }}>Abrir no WhatsApp</a>
                </Button>
              ) : (
                <span className="text-sm text-muted-foreground">Sem telefone válido no cadastro: copie a mensagem e envie por onde preferir.</span>
              )}
              <Button type="button" variant="outline" name="copiar-mensagem-cobranca" onClick={() => void copiar()}>Copiar mensagem</Button>
            </div>
            <p role="status" className="text-sm text-muted-foreground">{aviso ?? ''}</p>
          </>
        )}
        {erro && <p className="text-sm text-destructive" role="alert">{erro}</p>}
      </div>
    </Modal>
  )
}
