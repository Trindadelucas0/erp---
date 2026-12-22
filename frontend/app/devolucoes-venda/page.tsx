'use client'

/**
 * Vendas › Devolução de vendas — o vendedor busca o pedido pelo cliente, escolhe o que volta e
 * solicita. Cada devolução consome o saldo dos itens do pedido (vendeu 3, devolveu 1 →
 * sobram 2 para devolver). Frete só volta se marcado (padrão: não devolver).
 * A logística confere e dá a baixa em Logística › Confirmar devolução.
 */
import { FormEvent, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { ConfirmacaoComSenha, cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { Modal } from '@/components/ui/modal'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { AreaTexto, Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { usePermissao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { cn } from '@/lib/utils'
import {
  freteDisponivel,
  impedimentoDaDevolucao,
  montarDevolucao,
  pedidoTotalmenteDevolvido,
  ROTULO_STATUS_DEVOLUCAO,
  saldoDosItens,
  statusDaDevolucao,
  valorUnitarioLiquido,
  type DevolucaoVenda,
  type PedidoParaDevolucao,
} from '@/lib/devolucoes'
import { lerNumeroBr, numeroIlegivel, textoDoNumero } from '@/lib/numero-brasileiro'

type Pedido = PedidoParaDevolucao & { data?: string; total?: number }
type Cliente = { id: string; razaoSocial?: string; nomeFantasia?: string; nome?: string; cnpj?: string; cpf?: string; documento?: string }

const normalizar = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
/** Vazio = 0 (não devolve); ilegível = -1, que a conferência recusa com aviso na linha. */
const quantidadeDigitada = (texto: string | undefined) => (numeroIlegivel(texto) ? -1 : (lerNumeroBr(texto) ?? 0))
const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '')
const qtd = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 })

function ConteudoDevolucoes() {
  const podeRegistrar = usePermissao('vendas:create')
  const pedidos = useColecao<Pedido>('/pedidos-venda', 'pedidos')
  const devolucoes = useColecao<DevolucaoVenda>('/devolucoes-venda', 'devolucoes')
  const clientes = useColecao<Cliente>('/clientes', 'clientes')

  const [busca, setBusca] = useState('')
  const [pedidoId, setPedidoId] = useState<string | null>(null)
  const [quantidades, setQuantidades] = useState<Record<string, string>>({})
  const [devolverFrete, setDevolverFrete] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [tentou, setTentou] = useState(false)
  const [salvando, setSalvando] = useState(false)
  const [erroSalvar, setErroSalvar] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [avisoNota, setAvisoNota] = useState('')
  const [pedindoSenha, setPedindoSenha] = useState(false)
  const [cancelando, setCancelando] = useState<DevolucaoVenda | null>(null)
  const [motivoCancel, setMotivoCancel] = useState('')
  const [erroCancel, setErroCancel] = useState('')

  const documentoDoCliente = useMemo(() => {
    const mapa = new Map<string, string>()
    for (const c of clientes.itens) mapa.set(c.id, digitos(c.cnpj ?? c.cpf ?? c.documento))
    return mapa
  }, [clientes.itens])

  const encontrados = useMemo(() => {
    const termo = busca.trim()
    if (termo.length < 2) return []
    const n = normalizar(termo)
    const d = digitos(termo)
    return pedidos.itens
      .filter((p) => {
        if (normalizar(p.clienteNome).includes(n)) return true
        if (d && String(p.numero) === d) return true
        return d.length >= 3 && !!p.clienteId && (documentoDoCliente.get(p.clienteId) ?? '').includes(d)
      })
      .sort((a, b) => String(b.data ?? '').localeCompare(String(a.data ?? '')))
  }, [busca, pedidos.itens, documentoDoCliente])

  const pedido = pedidos.itens.find((p) => p.id === pedidoId) ?? null
  const saldos = pedido ? saldoDosItens(pedido, devolucoes.itens) : {}
  const frete = pedido ? freteDisponivel(pedido, devolucoes.itens) : 0

  const calculo = useMemo(() => {
    if (!pedido) return null
    return montarDevolucao(pedido, devolucoes.itens, {
      itens: pedido.itens.map((i) => ({ itemId: i.id, quantidade: quantidadeDigitada(quantidades[i.id]) })),
      devolverFrete,
    })
  }, [pedido, devolucoes.itens, quantidades, devolverFrete])

  function escolherPedido(id: string) {
    setPedidoId(id)
    setQuantidades({})
    setDevolverFrete(false)
    setMotivo('')
    setTentou(false)
    setErroSalvar('')
    setMensagem('')
    setAvisoNota('')
  }

  /** 1º passo: confere a devolução e pede a senha (a devolução não se desfaz). */
  function registrar(e: FormEvent) {
    e.preventDefault()
    setTentou(true)
    if (!pedido || !calculo) return
    if (calculo.erros.length) {
      setErroSalvar(calculo.erros[0])
      return
    }
    setErroSalvar('')
    setPedindoSenha(true)
  }

  /** 2º passo: senha conferida — grava com o token de confirmação. */
  async function registrarComSenha(tokenConfirmacao: string) {
    if (!pedido || !calculo) return
    setSalvando(true)
    try {
      const { data } = await clienteHttp.post<{ devolucao: DevolucaoVenda }>(
        '/devolucoes-venda',
        {
          pedidoId: pedido.id,
          itens: calculo.itens.map((i) => ({ itemId: i.itemId, quantidade: i.quantidade })),
          devolverFrete,
          motivo,
        },
        cabecalhoConfirmacao(tokenConfirmacao)
      )
      setPedindoSenha(false)
      const d = data.devolucao
      setMensagem(
        statusDaDevolucao(d) === 'solicitada'
          ? `Solicitação de devolução nº ${d.numero} registrada (${formatarMoeda(d.total)}, pedido nº ${d.pedidoNumero}). O cliente entrega a mercadoria na logística, que confere e dá a baixa em Logística › Confirmar devolução; a nota de entrada sai na baixa.`
          : `Devolução nº ${d.numero} registrada: ${formatarMoeda(d.total)} do pedido nº ${d.pedidoNumero} (${d.clienteNome}). O pedido ainda não tinha saído do estoque, então vale na hora.` +
              (d.notaFiscal ? ` Nota de entrada nº ${d.notaFiscal.numero} gerada.` : '')
      )
      setAvisoNota(d.avisoNota ?? '')
      setPedidoId(null)
      setQuantidades({})
      setDevolverFrete(false)
      setMotivo('')
      setTentou(false)
      await devolucoes.recarregar()
    } catch (err) {
      throw new Error(mensagemDeErroApi(err, 'Não foi possível registrar a devolução.'))
    } finally {
      setSalvando(false)
    }
  }

  function abrirCancelamento(d: DevolucaoVenda) {
    setCancelando(d)
    setMotivoCancel('')
    setErroCancel('')
  }

  async function confirmarCancelamento() {
    if (!cancelando) return
    if (!motivoCancel.trim()) return setErroCancel('Informe o motivo do cancelamento.')
    setSalvando(true)
    try {
      await clienteHttp.post(`/devolucoes-venda/${cancelando.id}/cancelar`, { motivo: motivoCancel.trim() })
      setMensagem(`Solicitação de devolução nº ${cancelando.numero} cancelada.`)
      setCancelando(null)
      await devolucoes.recarregar()
    } catch (err) {
      setErroCancel(mensagemDeErroApi(err, 'Não foi possível cancelar.'))
    } finally {
      setSalvando(false)
    }
  }

  const ordenadas = [...devolucoes.itens].sort((a, b) => Number(b.numero) - Number(a.numero))

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Vendas > Devolução de vendas">Devolução de vendas</TituloPagina>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {avisoNota && <Aviso tipo="alerta">{avisoNota}</Aviso>}

      <Modal
        aberto={pedindoSenha && !!pedido && !!calculo}
        aoFechar={() => !salvando && setPedindoSenha(false)}
        titulo="Confirmar devolução"
        descricao={
          pedido && calculo
            ? `Pedido nº ${pedido.numero} (${pedido.clienteNome}) — devolver ${formatarMoeda(calculo.total)}.`
            : undefined
        }
        largura="lg"
      >
        <ConfirmacaoComSenha
          mensagem="Registra a solicitação de devolução em seu nome. Se a mercadoria já saiu, o cliente entrega na logística, que confere e dá a baixa (é aí que saem a nota, o estoque e o financeiro). Se o pedido ainda não saiu, a devolução vale na hora. Digite sua senha para confirmar."
          onConfirmar={registrarComSenha}
          onCancelar={() => setPedindoSenha(false)}
          carregandoExterno={salvando}
        />
      </Modal>

      <CardPadrao titulo="1. Buscar o pedido" descricao="Digite o nome do cliente, o CNPJ/CPF ou o número do pedido.">
        <div className="space-y-3">
          <div className="max-w-md space-y-1.5">
            <label htmlFor="busca-pedido-devolucao" className="text-sm font-medium">
              Cliente ou nº do pedido
            </label>
            <input
              id="busca-pedido-devolucao"
              name="busca-pedido-devolucao"
              type="search"
              autoComplete="off"
              placeholder="Ex.: Padaria Pão Quente"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              className={classesCampo}
            />
          </div>
          {pedidos.erro && <Aviso tipo="erro">{pedidos.erro}</Aviso>}
          {busca.trim().length >= 2 && (
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[680px] text-sm">
                <caption className="sr-only">Pedidos encontrados</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Pedido</Th>
                    <Th>Data</Th>
                    <Th>Cliente</Th>
                    <Th className="text-right">Total</Th>
                    <Th>Devolução</Th>
                    <Th className="sr-only">Ação</Th>
                  </tr>
                </thead>
                <tbody>
                  {pedidos.carregando && <LinhasCarregando colunas={6} linhas={2} />}
                  {!pedidos.carregando && encontrados.length === 0 && (
                    <LinhaVazia colunas={6}>Nenhum pedido de venda para “{busca.trim()}”.</LinhaVazia>
                  )}
                  {encontrados.map((p) => {
                    const tudo = pedidoTotalmenteDevolvido(p, devolucoes.itens)
                    const impedimento = impedimentoDaDevolucao(p)
                    const qtdDev = devolucoes.itens.filter((d) => d.pedidoId === p.id).length
                    const selecionado = p.id === pedidoId
                    return (
                      <tr key={p.id} className={cn('border-b border-border last:border-0', selecionado && 'bg-primary/5')}>
                        <td className="px-2 py-2 font-medium">nº {p.numero}</td>
                        <td className="px-2 py-2">{dataBr(p.data)}</td>
                        <td className="px-2 py-2">{p.clienteNome}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(Number(p.total) || 0)}</td>
                        <td className="px-2 py-2 text-muted-foreground">
                          {impedimento || (tudo ? 'Todo devolvido' : qtdDev ? `${qtdDev} devolução(ões) parcial(is)` : 'Nenhuma')}
                        </td>
                        <td className="px-2 py-2 text-right">
                          <Button
                            type="button"
                            variant={selecionado ? 'default' : 'outline'}
                            size="sm"
                            disabled={tudo || !!impedimento}
                            aria-label={`Selecionar pedido ${p.numero} de ${p.clienteNome}`}
                            onClick={() => escolherPedido(p.id)}
                          >
                            {selecionado ? 'Selecionado' : impedimento ? 'Não se devolve' : tudo ? 'Sem saldo' : 'Selecionar'}
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </CardPadrao>

      {pedido && calculo && (
        <CardPadrao
          titulo={`2. O que volta do pedido nº ${pedido.numero}`}
          descricao={`${pedido.clienteNome} · informe a quantidade devolvida de cada item (em branco = não devolve).`}
        >
          <form onSubmit={registrar} noValidate className="space-y-4">
            <div className="overflow-x-auto rounded-md border border-border">
              <table className="w-full min-w-[820px] text-sm">
                <caption className="sr-only">Itens do pedido e quantidades a devolver</caption>
                <thead>
                  <tr className="border-b border-border bg-muted/50">
                    <Th>Produto</Th>
                    <Th className="text-right">Vendido</Th>
                    <Th className="text-right">Já devolvido</Th>
                    <Th className="text-right">Saldo</Th>
                    <Th className="text-right">Valor unit.</Th>
                    <Th>Devolver agora</Th>
                    <Th className="text-right">Valor</Th>
                  </tr>
                </thead>
                <tbody>
                  {pedido.itens.map((item) => {
                    const s = saldos[item.id]
                    const id = `devolver-${item.id}`
                    const erroLinha = calculo.errosPorItem[item.id]
                    const devolvido = calculo.itens.find((i) => i.itemId === item.id)
                    return (
                      <tr key={item.id} className="border-b border-border align-top last:border-0">
                        <td className="px-2 py-2">
                          <span className="font-medium">{item.descricao}</span>
                          {item.codigo && <span className="block text-xs text-muted-foreground">Cód. {item.codigo}</span>}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">
                          {qtd(s.vendida)} {item.unidade}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{qtd(s.devolvida)}</td>
                        <td className="px-2 py-2 text-right font-medium tabular-nums">{qtd(s.saldo)}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(valorUnitarioLiquido(item))}</td>
                        <td className="px-2 py-2">
                          <label htmlFor={id} className="sr-only">
                            Quantidade a devolver de {item.descricao}
                          </label>
                          <div className="flex items-center gap-2">
                            <input
                              id={id}
                              name={id}
                              inputMode="decimal"
                              placeholder="0"
                              disabled={s.saldo <= 0 || salvando}
                              aria-invalid={!!erroLinha}
                              aria-describedby={erroLinha ? `${id}-erro` : undefined}
                              value={quantidades[item.id] ?? ''}
                              onChange={(e) => setQuantidades((q) => ({ ...q, [item.id]: e.target.value }))}
                              className={cn(classesCampo, 'w-28', erroLinha && 'border-destructive')}
                            />
                            {s.saldo > 0 && (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                aria-label={`Devolver todo o saldo de ${item.descricao}`}
                                onClick={() => setQuantidades((q) => ({ ...q, [item.id]: textoDoNumero(s.saldo) }))}
                              >
                                Tudo
                              </Button>
                            )}
                          </div>
                          {s.saldo <= 0 && <p className="mt-1 text-xs text-muted-foreground">Já devolvido por inteiro.</p>}
                          {erroLinha && (
                            <p id={`${id}-erro`} className="mt-1 text-xs text-destructive">
                              {erroLinha}
                            </p>
                          )}
                        </td>
                        <td className="px-2 py-2 text-right tabular-nums">{devolvido ? formatarMoeda(devolvido.total) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {Number(pedido.valorFrete) > 0 && (
              <div className="rounded-md border border-border p-3 text-sm">
                {frete > 0 ? (
                  <label htmlFor="devolver-frete" className="flex cursor-pointer items-start gap-2">
                    <input
                      id="devolver-frete"
                      name="devolver-frete"
                      type="checkbox"
                      className="mt-0.5 size-4"
                      checked={devolverFrete}
                      disabled={salvando}
                      onChange={(e) => setDevolverFrete(e.target.checked)}
                    />
                    <span>
                      <strong>Devolver também o frete</strong> ({formatarMoeda(frete)}). Por padrão o frete não é devolvido.
                    </span>
                  </label>
                ) : (
                  <p className="text-muted-foreground">O frete deste pedido ({formatarMoeda(Number(pedido.valorFrete))}) já foi devolvido.</p>
                )}
              </div>
            )}

            <AreaTexto
              rotulo="Motivo da devolução (opcional)"
              name="motivo-devolucao"
              valor={motivo}
              aoMudar={setMotivo}
              disabled={salvando}
              placeholder="Ex.: produto com defeito, cliente comprou a mais"
            />

            <div className="space-y-1 rounded-md bg-muted/40 p-3 text-sm">
              <p>
                Itens: <strong>{formatarMoeda(calculo.totalItens)}</strong>
                {calculo.valorFrete > 0 && (
                  <>
                    {' '}· Frete: <strong>{formatarMoeda(calculo.valorFrete)}</strong>
                  </>
                )}
              </p>
              <p className="text-base">
                Total a devolver ao cliente: <strong>{formatarMoeda(calculo.total)}</strong>
              </p>
            </div>

            {(erroSalvar || (tentou && calculo.erros.length > 0)) && <Aviso tipo="erro">{erroSalvar || calculo.erros[0]}</Aviso>}
            {!podeRegistrar && <Aviso tipo="alerta">Você não tem permissão para registrar devoluções (Vendas: criar).</Aviso>}

            <div className="flex flex-wrap gap-2">
              <BotaoPrimario type="submit" disabled={salvando || !podeRegistrar}>
                {salvando ? 'Registrando...' : 'Registrar devolução'}
              </BotaoPrimario>
              <Button type="button" variant="outline" disabled={salvando} onClick={() => setPedidoId(null)}>
                Cancelar
              </Button>
            </div>
          </form>
        </CardPadrao>
      )}

      <Modal
        aberto={!!cancelando}
        aoFechar={() => !salvando && setCancelando(null)}
        titulo={cancelando ? `Cancelar a solicitação nº ${cancelando.numero}` : 'Cancelar solicitação'}
        descricao="Só dá para cancelar antes de a logística dar a baixa. O saldo do pedido volta."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setCancelando(null)} disabled={salvando}>
              Voltar
            </Button>
            <Button type="button" variant="destructive" onClick={() => void confirmarCancelamento()} disabled={salvando}>
              Cancelar solicitação
            </Button>
          </>
        }
      >
        <div className="space-y-1.5">
          {erroCancel && (
            <p className="text-sm text-destructive" role="alert">
              {erroCancel}
            </p>
          )}
          <label htmlFor="motivo-cancelar-devolucao" className="text-sm font-medium">
            Motivo do cancelamento
          </label>
          <textarea
            id="motivo-cancelar-devolucao"
            name="motivo-cancelar-devolucao"
            rows={2}
            value={motivoCancel}
            onChange={(e) => setMotivoCancel(e.target.value)}
            className={classesCampo + ' h-auto py-2'}
          />
        </div>
      </Modal>

      <CardPadrao titulo="Devoluções registradas">
        {devolucoes.erro && <Aviso tipo="erro" className="mb-3">{devolucoes.erro}</Aviso>}
        <div className="overflow-x-auto rounded-md border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <caption className="sr-only">Devoluções registradas</caption>
            <thead>
              <tr className="border-b border-border bg-muted/50">
                <Th>Nº</Th>
                <Th>Data</Th>
                <Th>Pedido</Th>
                <Th>Cliente</Th>
                <Th>Itens devolvidos</Th>
                <Th className="text-right">Frete</Th>
                <Th className="text-right">Total</Th>
                <Th>Situação</Th>
                <Th>Nota de entrada</Th>
              </tr>
            </thead>
            <tbody>
              {devolucoes.carregando && <LinhasCarregando colunas={9} />}
              {!devolucoes.carregando && ordenadas.length === 0 && <LinhaVazia colunas={9}>Nenhuma devolução registrada.</LinhaVazia>}
              {ordenadas.map((d) => (
                <tr key={d.id} className="border-b border-border align-top last:border-0">
                  <td className="px-2 py-2 font-medium">{d.numero}</td>
                  <td className="px-2 py-2">{dataBr(d.data)}</td>
                  <td className="px-2 py-2">nº {d.pedidoNumero}</td>
                  <td className="px-2 py-2">{d.clienteNome}</td>
                  <td className="px-2 py-2">
                    {d.itens.map((i) => `${qtd(i.quantidade)} ${i.unidade} ${i.descricao}`).join(' · ') || '—'}
                    {d.motivo && <span className="block text-xs text-muted-foreground">Motivo: {d.motivo}</span>}
                  </td>
                  <td className="px-2 py-2 text-right tabular-nums">{d.devolveuFrete ? formatarMoeda(d.valorFrete) : '—'}</td>
                  <td className="px-2 py-2 text-right font-medium tabular-nums">{formatarMoeda(d.total)}</td>
                  <td className="px-2 py-2">
                    <span className={statusDaDevolucao(d) === 'solicitada' ? 'text-amber-700' : statusDaDevolucao(d) === 'cancelada' ? 'text-muted-foreground' : ''}>
                      {ROTULO_STATUS_DEVOLUCAO[statusDaDevolucao(d)]}
                    </span>
                    {d.recebimento && <span className="block text-xs text-muted-foreground">Baixa: {d.recebimento.pessoaNome}</span>}
                    {d.motivoCancelamento && <span className="block text-xs text-muted-foreground">Motivo: {d.motivoCancelamento}</span>}
                    {statusDaDevolucao(d) === 'solicitada' && podeRegistrar && (
                      <Button type="button" variant="outline" size="sm" className="mt-1" onClick={() => abrirCancelamento(d)} aria-label={`Cancelar solicitação da devolução ${d.numero}`}>
                        Cancelar solicitação
                      </Button>
                    )}
                  </td>
                  <td className="px-2 py-2">
                    {d.notaFiscal ? (
                      <span>nº {d.notaFiscal.numero}</span>
                    ) : statusDaDevolucao(d) === 'solicitada' ? (
                      <span className="text-xs text-muted-foreground">Sai na baixa da logística</span>
                    ) : (
                      <span className="text-xs text-amber-700">{d.avisoNota ? 'Não gerada — ' + d.avisoNota.replace(/^Nota de entrada não gerada: /, '') : '—'}</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardPadrao>
    </div>
  )
}

export default function PaginaDevolucoesVenda() {
  return (
    <ProtegerRota chaveDaPagina="devolucoes-venda">
      <ConteudoDevolucoes />
    </ProtegerRota>
  )
}
