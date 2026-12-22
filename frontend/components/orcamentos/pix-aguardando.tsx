'use client'

import { useState } from 'react'
import Link from 'next/link'
import { QrCode } from 'lucide-react'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { LIBERACAO_RECEBER_VENDEDOR } from '@/lib/financeiro/recebimento-vendedor'
import { atualizarPixAguardando, baixarPixSemVenda, cancelarPixAguardando, concluirPixDoVendedor, usePixAguardando, type PixAguardando } from '@/lib/pix-aguardando'
import { formatarMoeda } from '@/lib/receber-pagamento-orcamento'

/** Quem recebe Pix e cartão na tela do orçamento (liberação do cargo; vale em qualquer tela). */
export function usePodeReceberNoOrcamento(): boolean {
  const { perfil } = useSessaoDoUsuario()
  if (!perfil) return false
  if (perfil.ehAdmin) return true
  return (
    perfil.permissoesEfetivas.includes('vendas:create') &&
    perfil.paginasPermitidas.some((p) => p.chave === 'orcamentos') &&
    !(perfil.bloqueiosEfetivos ?? []).includes(LIBERACAO_RECEBER_VENDEDOR)
  )
}

const dataHora = (iso: string) => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

const emAberto = (i: PixAguardando) => i.situacao === 'ativa' || i.situacao === 'paga'

/** Aviso no alto de qualquer tela: quantos Pix o vendedor ainda espera, os que caíram e os com pendência. */
export function AvisoPixAguardando() {
  const pode = usePodeReceberNoOrcamento()
  const { itens } = usePixAguardando(pode)
  const aguardando = itens.filter((i) => i.situacao === 'ativa').length
  const recebidos = itens.filter((i) => i.situacao === 'concluida').length
  const comPendencia = itens.filter((i) => i.situacao === 'paga' && i.pendencia).length
  if (!pode || (!aguardando && !recebidos && !comPendencia)) return null
  const partes = [
    aguardando ? `Pix aguardando: ${aguardando}` : '',
    recebidos ? `${recebidos} recebido${recebidos > 1 ? 's' : ''}` : '',
    comPendencia ? `${comPendencia} pago${comPendencia > 1 ? 's' : ''} com pendência` : '',
  ].filter(Boolean)
  return (
    <Link
      href="/orcamentos#pix-aguardando"
      id="aviso-pix-aguardando"
      role="status"
      className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-border px-2 text-xs font-medium hover:bg-accent sm:text-sm"
    >
      <QrCode className="size-4 shrink-0" aria-hidden />
      {partes.join(' · ')}
    </Link>
  )
}

function LinhaPix({ pix, falha, ocupado, ehAdmin }: { pix: PixAguardando; falha: string; ocupado: boolean; ehAdmin: boolean }) {
  const [copiado, setCopiado] = useState(false)
  const [erroCopia, setErroCopia] = useState('')
  // Cancelar e dar baixa pedem um segundo clique: o código enviado ao cliente deixa de valer.
  const [confirmando, setConfirmando] = useState<'cancelar' | 'baixar' | null>(null)

  async function copiar() {
    try {
      await navigator.clipboard.writeText(pix.copiaECola)
      setCopiado(true)
      setErroCopia('')
    } catch {
      setErroCopia('Não deu para copiar sozinho. Abra o orçamento e copie o código de lá.')
    }
  }

  const podeConcluir = !pix.doCaixa && (pix.meu || ehAdmin)
  const situacao =
    pix.situacao === 'ativa'
      ? `Aguardando o cliente pagar. O QR Code vale até ${dataHora(pix.expiraEm)}. Enquanto isso o orçamento fica travado para alteração.`
      : pix.situacao === 'paga'
        ? ocupado
          ? 'Pago. Concluindo o recebimento…'
          : pix.pendencia
            ? `Pago no ${pix.bancoNome}, mas a venda não foi concluída: ${pix.pendencia}${pix.doCaixa ? '' : ' O sistema tenta de novo sozinho a cada 5 minutos.'}`
            : 'Pago. O sistema conclui o recebimento em instantes.'
        : pix.situacao === 'expirada'
          ? 'Venceu sem pagamento. Abra o orçamento e gere outro QR Code.'
          : 'Cancelado: o código enviado ao cliente não vale mais. Para cobrar de novo, abra o orçamento e gere outro QR Code.'

  return (
    <li className="space-y-2 rounded-md border border-border p-3 text-sm" data-pix-aguardando={pix.id} data-pix-situacao={pix.situacao}>
      <p className="font-medium">
        Orçamento nº {pix.orcamentoNumero} · {pix.clienteNome || 'Cliente não informado'} · {formatarMoeda(pix.valor)}
      </p>
      <p role="status" className={pix.situacao === 'ativa' ? 'text-muted-foreground' : pix.pendencia || pix.situacao !== 'paga' ? 'text-destructive' : 'text-foreground'}>
        {situacao}
      </p>
      <p className="text-xs text-muted-foreground">
        Gerado em {dataHora(pix.criadoEm)}
        {pix.meu ? '' : ` por ${pix.criadoPor}`}.{pix.aviso ? ` ${pix.aviso}` : ''}
      </p>
      <div className="flex flex-wrap gap-2">
        {pix.situacao === 'ativa' ? (
          <Button type="button" variant="outline" name={`pix-aguardando-copiar-${pix.id}`} className="min-h-11" onClick={() => void copiar()}>
            {copiado ? 'Código copiado' : 'Copiar Pix copia e cola'}
          </Button>
        ) : null}
        {pix.situacao === 'ativa' && confirmando !== 'cancelar' ? (
          <Button type="button" variant="outline" name={`pix-aguardando-cancelar-${pix.id}`} className="min-h-11" disabled={ocupado} onClick={() => setConfirmando('cancelar')}>
            Cancelar o Pix
          </Button>
        ) : null}
        {pix.situacao === 'paga' && pix.pendencia && podeConcluir && !ocupado ? (
          <Button type="button" name={`pix-aguardando-concluir-${pix.id}`} className="min-h-11" onClick={() => void concluirPixDoVendedor(pix)}>
            Tentar concluir agora
          </Button>
        ) : null}
        {pix.situacao === 'paga' && pix.pendencia && ehAdmin && confirmando !== 'baixar' ? (
          <Button type="button" variant="outline" name={`pix-aguardando-baixar-${pix.id}`} className="min-h-11" disabled={ocupado} onClick={() => setConfirmando('baixar')}>
            Dar baixa sem venda (Pix devolvido)
          </Button>
        ) : null}
        <Link href={`/orcamentos/${pix.orcamentoId}`} className="inline-flex min-h-11 items-center rounded-md border border-input px-3 font-medium underline">
          Abrir o orçamento
        </Link>
      </div>
      {confirmando ? (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3" data-pix-confirmar={confirmando}>
          <p>
            {confirmando === 'cancelar'
              ? 'O código enviado ao cliente deixa de valer e o orçamento volta a poder ser alterado. Cancelar o Pix?'
              : 'Use só depois de devolver o Pix ao cliente pelo banco: este Pix sai da lista sem virar venda e o orçamento é destravado. Dar baixa?'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant="destructive"
              name={`pix-aguardando-confirmar-${pix.id}`}
              className="min-h-11"
              disabled={ocupado}
              onClick={() => {
                const acao = confirmando
                setConfirmando(null)
                void (acao === 'cancelar' ? cancelarPixAguardando(pix.id) : baixarPixSemVenda(pix.id))
              }}
            >
              {confirmando === 'cancelar' ? 'Sim, cancelar o Pix' : 'Sim, dar baixa sem venda'}
            </Button>
            <Button type="button" variant="outline" name={`pix-aguardando-desistir-${pix.id}`} className="min-h-11" onClick={() => setConfirmando(null)}>
              Voltar
            </Button>
          </div>
        </div>
      ) : null}
      {falha || erroCopia ? (
        <p role="alert" className="text-destructive">
          {falha || erroCopia}
        </p>
      ) : null}
    </li>
  )
}

/** Quadro "Pix aguardando" na lista de orçamentos: acompanha os QR Codes enviados e o que já caiu. */
export function QuadroPixAguardando() {
  const pode = usePodeReceberNoOrcamento()
  const { perfil } = useSessaoDoUsuario()
  const { carregado, erro, itens, falhas, ocupados } = usePixAguardando(pode)
  if (!pode || !carregado || (!itens.length && !erro)) return null
  const concluidos = itens.filter((i) => i.situacao === 'concluida')
  const outros = itens.filter((i) => i.situacao !== 'concluida')
  return (
    <div id="pix-aguardando" className="scroll-mt-20">
      <CardPadrao
        titulo={`Pix aguardando (${itens.filter(emAberto).length})`}
        descricao="QR Codes que você gerou no orçamento. O sistema confere no banco e conclui o recebimento sozinho quando o Pix cai, mesmo com esta tela fechada; você pode continuar vendendo."
        acoes={
          <Button type="button" variant="outline" name="pix-aguardando-atualizar" onClick={() => void atualizarPixAguardando()}>
            Conferir agora
          </Button>
        }
      >
        <div className="space-y-3">
          {erro ? (
            <p role="alert" className="text-sm text-destructive">
              {erro}
            </p>
          ) : null}
          {concluidos.map((c) => (
            <p key={c.id} role="status" className="rounded-md border border-emerald-600/40 bg-emerald-50 p-3 text-sm dark:bg-emerald-950/30" data-pix-concluido={c.id}>
              Pix de {formatarMoeda(c.valor)} recebido — orçamento nº {c.orcamentoNumero}
              {c.clienteNome ? ` (${c.clienteNome})` : ''}.{c.venda?.numero ? ` Pedido de venda nº ${c.venda.numero}.` : ''}
              {c.venda?.nota ? ` Nota fiscal nº ${c.venda.nota.numero} emitida.` : ''}
              {c.concluidaPeloSistema ? ' Concluído pelo sistema.' : ''}
              {c.meu ? '' : ` Gerado por ${c.criadoPor}.`}{' '}
              {c.venda?.id ? (
                <Link href={`/pedidos-venda/${c.venda.id}`} className="font-medium underline">
                  Abrir o pedido
                </Link>
              ) : null}
            </p>
          ))}
          {outros.length ? (
            <ul className="space-y-2">
              {outros.map((pix) => (
                <LinhaPix key={pix.id} pix={pix} falha={falhas[pix.id] ?? ''} ocupado={ocupados.includes(pix.id)} ehAdmin={perfil?.ehAdmin === true} />
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Nenhum Pix em aberto.</p>
          )}
        </div>
      </CardPadrao>
    </div>
  )
}