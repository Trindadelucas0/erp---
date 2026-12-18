'use client'

/**
 * Pedido de venda › Nota fiscal: mostra quando a nota sai (no ato → no pagamento;
 * entregar/retirar/encomenda → na saída do estoque), a nota emitida e o botão de
 * registrar a saída do estoque, que emite a nota.
 */
import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Modal } from '@/components/ui/modal'
import { Aviso, mensagemDeErroApi } from '@/components/pessoas/comum'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { ROTULO_MOMENTO_NOTA, momentoDaNota, type NotaFiscal } from '@/lib/notas-fiscais'
import { ROTULO_ETAPA, ROTULO_MODALIDADE, etapaDoPedido, modalidadeDoPedido } from '@/lib/logistica'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'

export type InfoNotaPedido = {
  id: string
  numero: string
  prazoEntrega?: string | null
  pagamento?: { recebidoEm?: string } | null
  saidaEstoque?: { em: string; por?: string } | null
  notaFiscal?: { id: string; numero: number } | null
  status?: string | null
  /** Já teve ordem de separação (a saída só libera depois de separar). */
  temSeparacao?: boolean
}

const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

/** `parte`: tipo de entrega, quando o pedido tem mais de um (cada um com a sua nota e a sua saída). */
export function CardNotaPedido({ pedido, aoMudar, parte }: { pedido: InfoNotaPedido; aoMudar: () => void; parte?: string }) {
  const podeEstoque = usePermissao('estoque:edit')
  const podeVendas = usePermissao('vendas:edit')
  const { perfil } = useSessaoDoUsuario()
  const podeEntregas = !!perfil?.ehAdmin || !!perfil?.paginasPermitidas.some((p) => p.chave === 'entregas')
  const momento = momentoDaNota(pedido.prazoEntrega)
  const modalidade = modalidadeDoPedido(pedido.prazoEntrega)
  const etapa = etapaDoPedido(pedido)
  // Sai do estoque depois da separação (vendas antigas sem separação também podem sair).
  const podeSair = etapa === 'separado' || (etapa === 'aguardando_separacao' && !pedido.temSeparacao)
  const [nota, setNota] = useState<NotaFiscal | null>(null)
  const [vendo, setVendo] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [erro, setErro] = useState('')
  const [aviso, setAviso] = useState('')

  useEffect(() => {
    if (!pedido.notaFiscal?.id) {
      setNota(null)
      return
    }
    clienteHttp
      .get<{ nota: NotaFiscal }>(`/notas-fiscais/${pedido.notaFiscal.id}`)
      .then(({ data }) => setNota(data.nota))
      .catch(() => setNota(null))
  }, [pedido.notaFiscal?.id])

  async function registrarSaida() {
    setOcupado(true)
    setErro('')
    setAviso('')
    try {
      const { data } = await clienteHttp.post<{ nota: NotaFiscal | null; avisoNota: string | null }>(`/pedidos-venda/${pedido.id}/saida-estoque`)
      if (data.nota) {
        setNota(data.nota)
        setVendo(true)
      } else if (data.avisoNota) {
        setAviso(data.avisoNota)
      }
      aoMudar()
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível registrar a saída.'))
    } finally {
      setOcupado(false)
    }
  }

  return (
    <CardPadrao compacto titulo={parte ? `Nota fiscal e saída — ${parte}` : 'Nota fiscal'}>
      <div className="space-y-3 text-sm">
        <p>
          <span className="text-muted-foreground">{parte ? `A nota dos itens "${parte}" sai: ` : 'A nota deste pedido sai: '}</span>
          <strong>{ROTULO_MOMENTO_NOTA[momento]}</strong>
        </p>
        {pedido.saidaEstoque && (
          <p>
            Saída do estoque registrada em {dataHora(pedido.saidaEstoque.em)}
            {pedido.saidaEstoque.por ? ` por ${pedido.saidaEstoque.por}` : ''}.
          </p>
        )}
        <p>
          <span className="text-muted-foreground">Logística ({ROTULO_MODALIDADE[modalidade]}): </span>
          <strong>{ROTULO_ETAPA[etapa]}</strong>
        </p>
        {erro && <Aviso tipo="erro">{erro}</Aviso>}
        {aviso && <Aviso tipo="alerta">{aviso}</Aviso>}
        {pedido.notaFiscal && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-emerald-700">Nota fiscal nº {pedido.notaFiscal.numero} emitida.</span>
            <Button type="button" variant="outline" size="sm" disabled={!nota} onClick={() => setVendo(true)}>
              Ver e imprimir nota
            </Button>
          </div>
        )}
        {parte && (etapa === 'devolvido' || etapa === 'cancelado') ? (
          <p className="text-muted-foreground">{etapa === 'devolvido' ? 'Itens devolvidos: nada mais sai do estoque neste tipo de entrega.' : 'Pedido cancelado.'}</p>
        ) : etapa === 'aguardando_pagamento' ? (
          <p className="text-muted-foreground">Aguardando o cliente pagar em Vendas › Receber pagamento. O estoque já está reservado.</p>
        ) : !pedido.saidaEstoque && podeSair ? (
          <div className="space-y-2">
            <p className="text-muted-foreground">
              {modalidade === 'entregar'
                ? 'Quando a mercadoria sair para entrega, registre aqui: o estoque físico baixa agora'
                : 'Quando entregar a mercadoria ao cliente, registre aqui: o estoque físico baixa agora'}
              {pedido.notaFiscal ? '.' : ' e a nota é emitida.'}
            </p>
            <BotaoPrimario type="button" name={parte ? `registrar-saida-${pedido.prazoEntrega}` : 'registrar-saida'} onClick={() => void registrarSaida()} disabled={ocupado || !(podeEstoque || podeVendas || podeEntregas)}>
              {ocupado ? 'Registrando...' : modalidade === 'entregar' ? 'Saiu para entrega' : 'Entregue ao cliente'}
            </BotaoPrimario>
            {!(podeEstoque || podeVendas || podeEntregas) && <p className="text-xs text-destructive">Sem permissão (Estoque: editar).</p>}
          </div>
        ) : !pedido.saidaEstoque ? (
          <p className="text-muted-foreground">
            {etapa === 'em_separacao'
              ? 'Em separação: a saída fica liberada quando a separação terminar.'
              : modalidade === 'entregar'
                ? 'A separação sai no dia agendado da entrega (Logística › Entregas e retiradas).'
                : modalidade === 'no_ato'
                  ? 'Aguardando a separação.'
                  : 'A separação sai quando o cliente pedir a retirada no totem.'}
          </p>
        ) : null}
        {!pedido.notaFiscal && etapa !== 'aguardando_pagamento' && pedido.saidaEstoque && (
          <p className="text-amber-700">Nota ainda não emitida. Emita em Notas Fiscais › Emissão de nota fiscal.</p>
        )}
      </div>
      <Modal
        aberto={vendo && !!nota}
        aoFechar={() => setVendo(false)}
        titulo={nota ? `Nota fiscal nº ${nota.numero}` : 'Nota fiscal'}
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button type="button" onClick={() => setVendo(false)}>
              Fechar
            </Button>
          </>
        }
      >
        {nota && <DetalheNota nota={nota} />}
      </Modal>
    </CardPadrao>
  )
}
