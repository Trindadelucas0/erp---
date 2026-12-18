'use client'

import { useCallback, useEffect, useState } from 'react'
import { clienteHttp } from '@/services/api'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { usePermissao } from '@/hooks/use-permissao'
import { ModalConfirmacaoComSenha } from '@/components/compartilhado/modal-confirmacao-com-senha'
import { cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { Button } from '@/components/ui/button'
import { InputPadrao } from '@/components/ui/input-padrao'
import { LinhasSkeletonTabela } from '@/components/ui/linhas-skeleton-tabela'
import { Modal } from '@/components/ui/modal'
import {
  BadgeOrigemContaReceber,
  BadgeStatusContaReceber,
} from '@/components/contas-a-receber/badges-conta-receber'
import {
  ContaReceberLista,
  HistoricoBaixaLista,
  formatarCodigoContaReceber,
  formatarDataBr,
  formatarMoedaBr,
  rotuloFormaRecebimento,
} from '@/lib/contas-a-receber'

type Props = {
  /** Incrementar para forçar recarga (ex.: após nova baixa). */
  recarregarToken?: number
}

const TH = 'px-3 py-2 font-medium whitespace-nowrap'
const TD = 'px-3 py-2 whitespace-nowrap'
// O pagador ocupa a sobra e corta o nome com reticências; as demais só aparecem quando a
// tabela tem largura para elas (medida da própria tabela).
const COL_PAGADOR = 'w-full min-w-[8rem] max-w-0 truncate'
const COL_ACRESCIMOS = 'hidden @[59rem]:table-cell'
const COL_FORMA = 'hidden @[67rem]:table-cell'
const COL_DOCUMENTO = 'hidden @[74rem]:table-cell'

export function TelaHistoricoBaixasContasAReceber({ recarregarToken = 0 }: Props) {
  const [linhas, setLinhas] = useState<HistoricoBaixaLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState<string | null>(null)
  const [pagoEmDe, setPagoEmDe] = useState('')
  const [pagoEmAte, setPagoEmAte] = useState('')
  const [q, setQ] = useState('')
  const [detalhe, setDetalhe] = useState<ContaReceberLista | null>(null)
  const [carregandoDetalhe, setCarregandoDetalhe] = useState(false)
  const podeEditar = usePermissao('financeiro:edit')
  const [estornando, setEstornando] = useState<HistoricoBaixaLista | null>(null)
  const [enviandoEstorno, setEnviandoEstorno] = useState(false)
  const [aviso, setAviso] = useState<string | null>(null)

  async function confirmarEstorno(tokenConfirmacao: string) {
    if (!estornando) return
    setEnviandoEstorno(true)
    try {
      await clienteHttp.post(`/contas-a-receber/baixas/${estornando.id}/cancelar`, {}, cabecalhoConfirmacao(tokenConfirmacao))
      setAviso(
        `Recebimento de ${formatarMoedaBr(estornando.valorTotalPago)} do título ${
          estornando.codigoExibicao ?? formatarCodigoContaReceber(estornando.codigo)
        } estornado. O título voltou a ter saldo em aberto.`
      )
      setEstornando(null)
      await carregar()
    } catch (e) {
      // A janela de confirmação mostra o motivo (limite do cargo, baixa conciliada, baixa do caixa…).
      throw new Error(extrairMensagemApi(e, 'Não foi possível estornar o recebimento.'))
    } finally {
      setEnviandoEstorno(false)
    }
  }

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro(null)
    try {
      const params: Record<string, string> = {}
      if (pagoEmDe) params.pagoEmDe = pagoEmDe
      if (pagoEmAte) params.pagoEmAte = pagoEmAte
      if (q.trim()) params.q = q.trim()
      const { data } = await clienteHttp.get<{ baixas: HistoricoBaixaLista[] }>(
        '/contas-a-receber/historico-baixas',
        { params }
      )
      setLinhas(data.baixas ?? [])
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao listar recebimentos.'))
    } finally {
      setCarregando(false)
    }
  }, [pagoEmDe, pagoEmAte, q])

  useEffect(() => {
    void carregar()
  }, [carregar, recarregarToken])

  async function abrirDetalhe(contaReceberId: string) {
    setCarregandoDetalhe(true)
    setErro(null)
    try {
      const { data } = await clienteHttp.get<{ conta: ContaReceberLista }>(
        `/contas-a-receber/${contaReceberId}`
      )
      setDetalhe(data.conta)
    } catch (e) {
      setErro(extrairMensagemApi(e, 'Falha ao abrir o título.'))
    } finally {
      setCarregandoDetalhe(false)
    }
  }

  return (
    <div className="min-w-0 space-y-4">
      <p className="text-sm text-muted-foreground">
        Histórico do que já foi recebido. Clique em uma linha para ver o
        título completo: valor original, o que já recebeu e o que ainda falta. Use{' '}
        <strong className="text-foreground">Estornar</strong> para desfazer um recebimento lançado na aba
        Baixas; o que foi recebido no caixa se desfaz pela devolução da venda.
      </p>

      {aviso && (
        <p className="rounded-md border border-emerald-600/30 bg-emerald-500/10 px-3 py-2 text-sm" role="status">
          {aviso}
        </p>
      )}

      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <InputPadrao
          rotulo="Pago de"
          type="date"
          value={pagoEmDe}
          onChange={(e) => setPagoEmDe(e.target.value)}
        />
        <InputPadrao
          rotulo="Pago até"
          type="date"
          value={pagoEmAte}
          onChange={(e) => setPagoEmAte(e.target.value)}
        />
        <InputPadrao
          rotulo="Busca"
          placeholder="Código, documento ou cliente"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="flex items-end gap-2">
          <Button type="button" onClick={() => void carregar()} disabled={carregando}>
            Filtrar
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setPagoEmDe('')
              setPagoEmAte('')
              setQ('')
              void (async () => {
                setCarregando(true)
                setErro(null)
                try {
                  const { data } = await clienteHttp.get<{ baixas: HistoricoBaixaLista[] }>(
                    '/contas-a-receber/historico-baixas'
                  )
                  setLinhas(data.baixas ?? [])
                } catch (e) {
                  setErro(extrairMensagemApi(e, 'Falha ao listar recebimentos.'))
                } finally {
                  setCarregando(false)
                }
              })()
            }}
          >
            Limpar
          </Button>
        </div>
      </div>

      {erro && (
        <p className="text-sm text-destructive" role="alert">
          {erro}
        </p>
      )}

      {/* Uma linha por recebimento, só com o principal: documento, forma e acréscimos somem quando a
          tabela fica estreita; clicar na linha abre o título com saldo e situação. */}
      <div className="@container min-w-0 overflow-x-auto rounded-md border">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted/50 text-muted-foreground">
            <tr>
              <th className={TH}>Pago em</th>
              <th className={TH}>Código</th>
              <th className={`${TH} ${COL_PAGADOR}`}>Pagador / cliente</th>
              <th className={`${TH} ${COL_DOCUMENTO}`}>Documento</th>
              <th className={`${TH} ${COL_FORMA}`}>Forma</th>
              <th className={`${TH} text-right`}>Principal</th>
              <th className={`${TH} text-right ${COL_ACRESCIMOS}`}>Juros e multa</th>
              <th className={`${TH} text-right ${COL_ACRESCIMOS}`}>Desconto</th>
              <th className={`${TH} text-right`}>Recebido</th>
              <th className={TH}>Situação</th>
            </tr>
          </thead>
          <tbody>
            {carregando ? (
              <LinhasSkeletonTabela colunas={8} linhas={6} />
            ) : linhas.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-3 py-8 text-center text-muted-foreground">
                  Nenhum recebimento encontrado.
                </td>
              </tr>
            ) : (
              linhas.map((linha) => {
                const codigo = linha.codigoExibicao ?? formatarCodigoContaReceber(linha.codigo)
                const pagador = [linha.pessoa?.nome ?? '—', linha.cartao?.clienteNome].filter(Boolean).join(' · ')
                const acrescimos = Number(linha.valorJuros || 0) + Number(linha.valorMulta || 0)
                return (
                  <tr
                    key={linha.id}
                    className={`cursor-pointer border-t hover:bg-muted/40 ${linha.canceladaEm ? 'text-muted-foreground' : ''}`}
                    onClick={() => void abrirDetalhe(linha.contaReceberId)}
                  >
                    <td className={TD}>{formatarDataBr(linha.pagoEm)}</td>
                    <td className={`${TD} font-medium`}>{codigo}</td>
                    <td className={`${TD} ${COL_PAGADOR}`} title={pagador}>
                      {pagador}
                    </td>
                    <td className={`${TD} ${COL_DOCUMENTO}`}>
                      <span className="block max-w-[8rem] truncate" title={linha.numeroDocumento || undefined}>
                        {linha.numeroDocumento || '—'}
                      </span>
                    </td>
                    <td className={`${TD} ${COL_FORMA}`}>{rotuloFormaRecebimento(linha.formaRecebimento)}</td>
                    <td className={`${TD} text-right tabular-nums`}>{formatarMoedaBr(linha.valorPrincipal)}</td>
                    <td
                      className={`${TD} text-right tabular-nums ${COL_ACRESCIMOS}`}
                      title={`Juros ${formatarMoedaBr(linha.valorJuros)} · multa ${formatarMoedaBr(linha.valorMulta)}`}
                    >
                      {acrescimos > 0 ? formatarMoedaBr(acrescimos) : '—'}
                    </td>
                    <td className={`${TD} text-right tabular-nums ${COL_ACRESCIMOS}`}>
                      {Number(linha.valorDesconto) > 0 ? formatarMoedaBr(linha.valorDesconto ?? 0) : '—'}
                    </td>
                    <td
                      className={`${TD} text-right font-medium tabular-nums`}
                      title={linha.conta?.nome ? `Entrou na conta ${linha.conta.nome}` : undefined}
                    >
                      {formatarMoedaBr(linha.valorTotalPago)}
                    </td>
                    <td className={TD}>
                      {linha.canceladaEm ? (
                        <span className="text-xs font-medium">Estornado em {formatarDataBr(linha.canceladaEm)}</span>
                      ) : linha.doCaixa ? (
                        <span className="text-xs text-muted-foreground">Recebido no caixa</span>
                      ) : podeEditar ? (
                        <Button
                          type="button"
                          name="estornar-recebimento"
                          size="sm"
                          variant="outline"
                          className="h-7"
                          aria-label={`Estornar recebimento do título ${codigo}`}
                          onClick={(e) => {
                            e.stopPropagation()
                            setAviso(null)
                            setEstornando(linha)
                          }}
                        >
                          Estornar
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">Válido</span>
                      )}
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>

      <ModalConfirmacaoComSenha
        aberto={Boolean(estornando)}
        titulo="Estornar recebimento?"
        mensagem={
          estornando
            ? `Estornar o recebimento de ${formatarDataBr(estornando.pagoEm)} do título ${
                estornando.codigoExibicao ?? formatarCodigoContaReceber(estornando.codigo)
              }${estornando.numeroDocumento ? ` (${estornando.numeroDocumento})` : ''}${
                estornando.pessoa?.nome ? `, de ${estornando.pessoa.nome}` : ''
              }. Voltam ${formatarMoedaBr(estornando.valorPrincipal)} ao saldo do título e saem ${formatarMoedaBr(
                estornando.valorTotalPago
              )} da conta ${estornando.conta?.nome ?? '—'}. O estorno fica no histórico e não pode ser desfeito: para receber de novo, lance outra baixa. Digite sua senha para confirmar.`
            : ''
        }
        aoCancelar={() => {
          if (!enviandoEstorno) setEstornando(null)
        }}
        aoConfirmar={confirmarEstorno}
        ocupado={enviandoEstorno}
      />

      <Modal
        aberto={Boolean(detalhe) || carregandoDetalhe}
        aoFechar={() => setDetalhe(null)}
        titulo={
          detalhe
            ? `Título ${detalhe.codigoExibicao ?? formatarCodigoContaReceber(detalhe.codigo)}`
            : 'Carregando…'
        }
        descricao="Resumo do documento: valor, recebimentos feitos e saldo em aberto."
        largura="3xl"
        rodape={
          <Button type="button" variant="outline" onClick={() => setDetalhe(null)}>
            Fechar
          </Button>
        }
      >
        {detalhe && (
          <div className="space-y-4 text-sm">
            <div className="flex flex-wrap gap-2">
              <BadgeStatusContaReceber status={detalhe.status} />
              <BadgeOrigemContaReceber origem={detalhe.origem} />
            </div>

            <div className="grid gap-2 rounded-md border bg-muted/20 p-3 sm:grid-cols-2">
              <div>
                <div className="text-muted-foreground">Cliente</div>
                <div className="font-medium">{detalhe.pessoa?.nome ?? '—'}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Documento</div>
                <div className="font-medium">{detalhe.numeroDocumento || '—'}</div>
              </div>
              <div>
                <div className="text-muted-foreground">Valor do título</div>
                <div className="font-medium tabular-nums">
                  {formatarMoedaBr(detalhe.valorTotal)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Já recebido (principal)</div>
                <div className="font-medium tabular-nums text-emerald-700">
                  {formatarMoedaBr(detalhe.valorPagoPrincipal ?? 0)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Juros recebidos (baixas)</div>
                <div className="tabular-nums">
                  {formatarMoedaBr(detalhe.totalJurosBaixas ?? 0)}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Multas recebidas (baixas)</div>
                <div className="tabular-nums">
                  {formatarMoedaBr(detalhe.totalMultaBaixas ?? 0)}
                </div>
              </div>
              <div className="sm:col-span-2">
                <div className="text-muted-foreground">Ainda falta (saldo)</div>
                <div
                  className={`text-base font-semibold tabular-nums ${
                    (detalhe.saldoDevedor ?? 0) > 0.009 ? 'text-destructive' : 'text-emerald-700'
                  }`}
                >
                  {formatarMoedaBr(detalhe.saldoDevedor ?? 0)}
                </div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-medium">Recebimentos feitos</h3>
              {(detalhe.baixas?.length ?? 0) === 0 ? (
                <p className="text-muted-foreground">Nenhuma baixa neste título.</p>
              ) : (
                <div className="overflow-x-auto rounded-md border">
                  <table className="w-full text-left text-sm">
                    <thead className="bg-muted/40 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2">Data</th>
                        <th className="px-3 py-2">Parc.</th>
                        <th className="px-3 py-2">Principal</th>
                        <th className="px-3 py-2">Juros</th>
                        <th className="px-3 py-2">Multa</th>
                        <th className="px-3 py-2">Total</th>
                        <th className="px-3 py-2">Usuário</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detalhe.baixas!.map((b) => (
                        <tr key={b.id} className="border-t">
                          <td className="px-3 py-2">{formatarDataBr(b.pagoEm)}</td>
                          <td className="px-3 py-2">{b.numeroParcela ?? '—'}</td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatarMoedaBr(b.valorPrincipal)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatarMoedaBr(b.valorJuros)}
                          </td>
                          <td className="px-3 py-2 tabular-nums">
                            {formatarMoedaBr(b.valorMulta)}
                          </td>
                          <td className="px-3 py-2 tabular-nums font-medium">
                            {formatarMoedaBr(b.valorTotalPago)}
                          </td>
                          <td className="px-3 py-2">{b.usuario?.name ?? '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
