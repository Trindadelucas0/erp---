'use client'

/**
 * Logística › Confirmar devolução. O cliente entrega a mercadoria; aqui aparece só
 * o que volta (sem valores). Bipa cada unidade pelo código de barras, registra a condição
 * com foto e dá a baixa (com senha): sai a nota de entrada, o estoque volta e é gerada a
 * requisição de guardar — que outra pessoa precisa executar.
 */
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ModalConfirmacaoComSenha } from '@/components/compartilhado/modal-confirmacao-com-senha'
import { cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { ConferenciaQualidadeForm, RegistroQualidade, type DadosQualidade } from '@/components/compartilhado/conferencia-qualidade'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { ROTULO_STATUS_DEVOLUCAO, type ConferenciaQualidade, type StatusDevolucao } from '@/lib/devolucoes'
import { cn } from '@/lib/utils'

type ItemConferencia = {
  itemId: string
  codigo: string
  descricao: string
  unidade: string
  quantidade: number
  codigoBarras: string | null
  conferida: number
  qualidade: ConferenciaQualidade | null
}

type Pendente = {
  id: string
  numero: string
  data: string
  pedidoNumero: string
  clienteNome: string
  solicitadaPor: string
  itens: ItemConferencia[]
  pendencia: string
}

type Recente = {
  id: string
  numero: string
  clienteNome: string
  status: StatusDevolucao
  recebimento: { pessoaNome: string; em: string } | null
  notaFiscal: { numero: number } | null
  avisoNota: string | null
  requisicoesGuardar: number[]
}

const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })
const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

function Conteudo() {
  const [pendentes, setPendentes] = useState<Pendente[]>([])
  const [recentes, setRecentes] = useState<Recente[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [selecionadaId, setSelecionadaId] = useState<string | null>(null)
  const [codigo, setCodigo] = useState('')
  const [erroBip, setErroBip] = useState('')
  const [okBip, setOkBip] = useState('')
  const [bipando, setBipando] = useState(false)
  const [qualidadeItem, setQualidadeItem] = useState<string | null>(null)
  const [confirmando, setConfirmando] = useState(false)
  const [baixando, setBaixando] = useState(false)
  const campoBip = useRef<HTMLInputElement>(null)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const { data } = await clienteHttp.get<{ pendentes: Pendente[]; recentes: Recente[] }>('/devolucoes-venda/conferencia')
      setPendentes(data.pendentes)
      setRecentes(data.recentes)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar as devoluções.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const atual = pendentes.find((p) => p.id === selecionadaId) ?? null

  function abrir(id: string) {
    setSelecionadaId(id)
    setCodigo('')
    setErroBip('')
    setOkBip('')
    setQualidadeItem(null)
    setMensagem('')
    setTimeout(() => campoBip.current?.focus(), 50)
  }

  async function bipar(e: FormEvent) {
    e.preventDefault()
    if (!atual) return
    const valor = codigo.trim()
    if (!valor) return
    setCodigo('')
    setBipando(true)
    setErroBip('')
    setOkBip('')
    try {
      const { data } = await clienteHttp.post<{ itemId: string }>(`/devolucoes-venda/${atual.id}/bipar`, { valor })
      await carregar()
      const item = atual.itens.find((i) => i.itemId === data.itemId)
      setOkBip(item ? `${item.descricao}: conferido +1.` : 'Conferido.')
    } catch (falha) {
      setErroBip(mensagemDeErroApi(falha, 'Código não aceito.'))
    } finally {
      setBipando(false)
      campoBip.current?.focus()
    }
  }

  async function registrarQualidade(itemId: string, dados: DadosQualidade) {
    if (!atual) return
    try {
      await clienteHttp.post(`/devolucoes-venda/${atual.id}/qualidade`, { itemId, ...dados })
    } catch (falha) {
      throw new Error(mensagemDeErroApi(falha, 'Não foi possível registrar a conferência.'))
    }
    setQualidadeItem(null)
    await carregar()
  }

  async function darBaixa(tokenConfirmacao: string) {
    if (!atual) return
    setBaixando(true)
    try {
      const { data } = await clienteHttp.post<{ devolucao: { numero: string; notaFiscal?: { numero: number } | null; avisoNota?: string | null; requisicoesGuardar?: number[] } }>(
        `/devolucoes-venda/${atual.id}/receber`,
        {},
        cabecalhoConfirmacao(tokenConfirmacao)
      )
      const d = data.devolucao
      setConfirmando(false)
      setSelecionadaId(null)
      setMensagem(
        `Devolução nº ${d.numero} recebida.` +
          (d.notaFiscal ? ` Nota de entrada nº ${d.notaFiscal.numero} gerada.` : d.avisoNota ? ` ${d.avisoNota}` : '') +
          ` ${d.requisicoesGuardar?.length ?? 0} requisição(ões) de guardar criada(s) — outra pessoa precisa guardar.`
      )
      await carregar()
    } catch (falha) {
      throw new Error(mensagemDeErroApi(falha, 'Não foi possível dar baixa.'))
    } finally {
      setBaixando(false)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina caminho="Logística > Confirmar devolução">Confirmar devolução</TituloPagina>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <CardPadrao
        titulo="1. Devoluções aguardando a mercadoria"
        descricao="Solicitadas pelo vendedor. Escolha a do cliente que está entregando."
        acoes={
          <Button type="button" variant="outline" size="sm" onClick={() => void carregar()} disabled={carregando}>
            Atualizar
          </Button>
        }
      >
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">Devoluções aguardando a mercadoria</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Devolução</Th>
                <Th>Cliente</Th>
                <Th>Produtos</Th>
                <Th>Situação</Th>
                <Th className="sr-only">Ações</Th>
              </tr>
            </thead>
            <tbody>
              {carregando && pendentes.length === 0 && <LinhasCarregando colunas={5} />}
              {!carregando && pendentes.length === 0 && <LinhaVazia colunas={5}>Nenhuma devolução aguardando a mercadoria.</LinhaVazia>}
              {pendentes.map((p) => (
                <tr key={p.id} className={cn('border-b border-border align-top last:border-0', p.id === selecionadaId && 'bg-primary/5')}>
                  <td className="px-2 py-2 font-medium">
                    nº {p.numero}
                    <span className="block text-xs font-normal text-muted-foreground">
                      {dataBr(p.data)} · pedido nº {p.pedidoNumero}
                    </span>
                  </td>
                  <td className="px-2 py-2">{p.clienteNome}</td>
                  <td className="px-2 py-2">
                    {p.itens.map((i) => (
                      <span key={i.itemId} className="block">
                        {qtd(i.quantidade)} {i.unidade} · {i.descricao}
                      </span>
                    ))}
                  </td>
                  <td className="px-2 py-2 text-xs">{p.pendencia ? <span className="text-amber-700">{p.pendencia}</span> : <span className="text-emerald-700">Pronta para a baixa</span>}</td>
                  <td className="px-2 py-2 text-right">
                    <Button type="button" size="sm" variant={p.id === selecionadaId ? 'default' : 'outline'} onClick={() => abrir(p.id)} aria-label={`Conferir devolução ${p.numero}`}>
                      {p.id === selecionadaId ? 'Conferindo' : 'Conferir'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      {atual && (
        <CardPadrao
          titulo={`2. Conferência da devolução nº ${atual.numero} — ${atual.clienteNome}`}
          descricao="Bipe cada unidade pelo código de barras e registre a condição de cada produto com foto. Só aparece o que o cliente está devolvendo."
        >
          <form onSubmit={(e) => void bipar(e)} className="mb-4 flex flex-col gap-2 sm:flex-row sm:items-end">
            <div className="min-w-0 flex-1 space-y-1.5">
              <label htmlFor="devolucao-codigo-barras" className="text-sm font-medium">
                Bipe o código de barras do produto devolvido
              </label>
              <input
                ref={campoBip}
                id="devolucao-codigo-barras"
                name="devolucao-codigo-barras"
                autoComplete="off"
                value={codigo}
                onChange={(e) => setCodigo(e.target.value)}
                disabled={bipando}
                className={cn(classesCampo, 'min-h-12 text-base')}
              />
            </div>
            <Button type="submit" className="min-h-12" disabled={bipando || !codigo.trim()}>
              Conferir código
            </Button>
          </form>
          {okBip && (
            <p className="mb-3 rounded-md border-2 border-primary bg-primary/10 px-3 py-2 text-sm font-medium" role="status">
              {okBip}
            </p>
          )}
          {erroBip && (
            <div className="mb-3 rounded-md border-2 border-destructive bg-destructive/10 px-3 py-2" role="alert">
              {erroBip.startsWith('PRODUTO INCORRETO') && <p className="font-bold">PRODUTO INCORRETO</p>}
              <p className="text-sm">{erroBip.replace(/^PRODUTO INCORRETO:\s*/, '')}</p>
            </div>
          )}

          <div className="space-y-3">
            {atual.itens.map((i) => {
              const completo = i.conferida >= i.quantidade
              return (
                <div key={i.itemId} className="space-y-2 rounded-md border border-border p-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-medium">{i.descricao}</p>
                      <p className="text-xs text-muted-foreground">
                        Código {i.codigo || '—'} · Barras {i.codigoBarras || '—'}
                      </p>
                    </div>
                    <p className={cn('text-sm font-semibold', completo ? 'text-emerald-700' : 'text-amber-700')}>
                      Conferido {qtd(i.conferida)} de {qtd(i.quantidade)} {i.unidade} {completo ? '✓' : ''}
                    </p>
                  </div>
                  {i.qualidade ? (
                    <RegistroQualidade registro={i.qualidade} />
                  ) : qualidadeItem === i.itemId ? (
                    <ConferenciaQualidadeForm idBase={`qualidade-${i.itemId}`} descricao={i.descricao} aoRegistrar={(dados) => registrarQualidade(i.itemId, dados)} />
                  ) : (
                    <Button type="button" variant="outline" size="sm" onClick={() => setQualidadeItem(i.itemId)} aria-label={`Conferir qualidade de ${i.descricao}`}>
                      Conferir qualidade e tirar foto
                    </Button>
                  )}
                </div>
              )
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3">
            <p className={cn('text-sm', atual.pendencia ? 'text-amber-700' : 'text-emerald-700')}>
              {atual.pendencia || 'Tudo conferido. A baixa gera a nota de entrada, volta o estoque e cria a requisição de guardar.'}
            </p>
            <Button type="button" disabled={!!atual.pendencia || baixando} onClick={() => setConfirmando(true)}>
              Confirmar recebimento e dar baixa
            </Button>
          </div>
        </CardPadrao>
      )}

      <CardPadrao titulo="Recebidas recentemente" descricao="Baixas feitas e o andamento do guardar.">
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[640px] text-sm">
            <caption className="sr-only">Devoluções recebidas recentemente</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Devolução</Th>
                <Th>Baixa</Th>
                <Th>Nota de entrada</Th>
                <Th>Guardar</Th>
                <Th>Situação</Th>
              </tr>
            </thead>
            <tbody>
              {!carregando && recentes.length === 0 && <LinhaVazia colunas={5}>Nenhuma devolução recebida ainda.</LinhaVazia>}
              {recentes.map((r) => (
                <tr key={r.id} className="border-b border-border last:border-0">
                  <td className="px-2 py-2">
                    nº {r.numero} · {r.clienteNome}
                  </td>
                  <td className="px-2 py-2">{r.recebimento ? `${r.recebimento.pessoaNome}, ${dataHora(r.recebimento.em)}` : '—'}</td>
                  <td className="px-2 py-2">{r.notaFiscal ? `nº ${r.notaFiscal.numero}` : <span className="text-amber-700">{r.avisoNota ?? 'Não gerada'}</span>}</td>
                  <td className="px-2 py-2">{r.requisicoesGuardar.length ? r.requisicoesGuardar.map((n) => `REQ-${String(n).padStart(5, '0')}`).join(', ') : '—'}</td>
                  <td className="px-2 py-2">{ROTULO_STATUS_DEVOLUCAO[r.status]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>

      <ModalConfirmacaoComSenha
        aberto={confirmando && !!atual}
        titulo={atual ? `Dar baixa na devolução nº ${atual.numero}` : 'Dar baixa'}
        mensagem="A baixa não se desfaz: gera a nota de entrada, volta o estoque, mexe no financeiro e cria a requisição de guardar (que você não poderá executar). Digite sua senha para confirmar."
        aoConfirmar={darBaixa}
        aoCancelar={() => !baixando && setConfirmando(false)}
        ocupado={baixando}
      />
    </div>
  )
}

export default function PaginaConfirmarDevolucao() {
  return (
    <ProtegerRota chaveDaPagina="confirmar-devolucao">
      <Conteudo />
    </ProtegerRota>
  )
}
