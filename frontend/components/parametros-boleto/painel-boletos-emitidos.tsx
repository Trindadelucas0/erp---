'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { clienteHttp } from '@/services/api'
import { CardPadrao } from '@/components/ui/card-padrao'
import { Button } from '@/components/ui/button'
import { extrairMensagemApi } from '@/lib/extrair-mensagem-api'
import { formatarMoeda } from '@/lib/receber-pagamento-orcamento'
import { rotuloAmbienteParametro, rotuloBancoParametro, rotuloSituacaoBoleto, type BoletoDaLista } from '@/lib/parametros-boleto'

const FILTROS = [
  { value: '', label: 'Todas as situações' },
  { value: 'pendente', label: 'Aguardando envio ao banco' },
  { value: 'processando', label: 'Em processamento' },
  { value: 'emitido', label: 'Emitidos (em aberto)' },
  { value: 'pago', label: 'Pagos' },
  { value: 'falha', label: 'Com falha' },
  { value: 'cancelado', label: 'Cancelados' },
]

const dataBr = (iso: string) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—')

const COR_SITUACAO: Record<string, string> = {
  emitido: 'text-foreground',
  pago: 'text-green-700 dark:text-green-400',
  falha: 'text-destructive',
  cancelado: 'text-muted-foreground',
  pendente: 'text-amber-700 dark:text-amber-300',
  processando: 'text-amber-700 dark:text-amber-300',
}

/** Boletos dos títulos a receber: situação no banco, PDF, nova tentativa e cancelamento. */
export function PainelBoletosEmitidos({ podeGerir }: { podeGerir: boolean }) {
  const [boletos, setBoletos] = useState<BoletoDaLista[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [filtro, setFiltro] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [cancelando, setCancelando] = useState<BoletoDaLista | null>(null)
  const [motivo, setMotivo] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    try {
      const { data } = await clienteHttp.get<{ boletos: BoletoDaLista[] }>('/boletos')
      setBoletos(data.boletos ?? [])
      setErro('')
    } catch (err) {
      setErro(extrairMensagemApi(err, 'Não foi possível carregar os boletos.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  const visiveis = useMemo(() => (filtro ? boletos.filter((b) => b.situacao === filtro) : boletos), [boletos, filtro])

  async function executar(chave: string, acao: () => Promise<string>) {
    setOcupado(chave)
    setErro('')
    setMensagem('')
    try {
      setMensagem(await acao())
      await carregar()
    } catch (err) {
      setErro(extrairMensagemApi(err, 'O banco não respondeu. Tente de novo.'))
      await carregar()
    } finally {
      setOcupado(null)
    }
  }

  const conferirTodos = () =>
    executar('todos', async () => {
      const { data } = await clienteHttp.post<{ conferidos: number; pagos: number; cancelados: number; enviados: number; erros: string[] }>('/boletos/sincronizar')
      const partes = [`${data.conferidos} boleto(s) conferido(s) no banco`, `${data.pagos} pago(s)`, `${data.cancelados} cancelado(s)`]
      if (data.enviados) partes.push(`${data.enviados} pendente(s) enviado(s)`)
      return `${partes.join(', ')}.${data.erros.length ? ` Erros: ${data.erros.join(' | ')}` : ''}`
    })

  const atualizar = (b: BoletoDaLista) =>
    executar(`atualizar-${b.contaId}`, async () => {
      const { data } = await clienteHttp.post<{ boleto: BoletoDaLista | null }>(`/boletos/${b.contaId}/atualizar`)
      return `Boleto do título ${b.codigo}: ${rotuloSituacaoBoleto(data.boleto?.situacao)}.`
    })

  const emitir = (b: BoletoDaLista) =>
    executar(`emitir-${b.contaId}`, async () => {
      const { data } = await clienteHttp.post<{ boleto: BoletoDaLista | null }>(`/boletos/${b.contaId}/emitir`)
      const novo = data.boleto
      if (novo?.situacao === 'falha') throw new Error(novo.erro || 'O banco não emitiu o boleto.')
      return `Boleto do título ${b.codigo}: ${rotuloSituacaoBoleto(novo?.situacao)}.`
    })

  const baixarPdf = (b: BoletoDaLista) =>
    executar(`pdf-${b.contaId}`, async () => {
      const { data } = await clienteHttp.get<{ nome: string; base64: string }>(`/boletos/${b.contaId}/pdf`)
      const bytes = Uint8Array.from(atob(data.base64), (c) => c.charCodeAt(0))
      const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }))
      const link = document.createElement('a')
      link.href = url
      link.download = data.nome
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
      return `PDF do boleto ${b.codigo} baixado (${data.nome}).`
    })

  const confirmarCancelamento = () => {
    const alvo = cancelando
    if (!alvo) return
    void executar(`cancelar-${alvo.contaId}`, async () => {
      await clienteHttp.post(`/boletos/${alvo.contaId}/cancelar`, { motivo })
      setCancelando(null)
      setMotivo('')
      return `Boleto do título ${alvo.codigo} cancelado.`
    })
  }

  async function copiar(texto: string, oQue: string) {
    try {
      await navigator.clipboard.writeText(texto)
      setMensagem(`${oQue} copiado(a).`)
    } catch {
      setErro('Não foi possível copiar. Selecione o texto e copie manualmente.')
    }
  }

  return (
    <CardPadrao
      titulo="Boletos emitidos"
      descricao="Boletos dos títulos a receber: situação no banco, PDF, nova tentativa e cancelamento."
      acoes={
        podeGerir ? (
          <Button type="button" name="conferir-boletos-no-banco" variant="outline" disabled={ocupado !== null} onClick={() => void conferirTodos()}>
            <RefreshCw className="h-4 w-4" aria-hidden />
            {ocupado === 'todos' ? 'Conferindo…' : 'Conferir no banco'}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-4">
        <div className="max-w-xs space-y-1.5">
          <label htmlFor="filtro-situacao-boleto" className="text-sm font-medium">
            Situação
          </label>
          <select
            id="filtro-situacao-boleto"
            name="situacaoBoleto"
            value={filtro}
            onChange={(e) => setFiltro(e.target.value)}
            className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
          >
            {FILTROS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        {mensagem && (
          <p role="status" className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">
            {mensagem}
          </p>
        )}
        {erro && (
          <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {erro}
          </p>
        )}

        {cancelando && (
          <div className="space-y-2 rounded-md border border-destructive/30 bg-destructive/5 p-3">
            <p className="text-sm font-medium">
              Cancelar o boleto do título {cancelando.codigo} ({cancelando.cliente}, {formatarMoeda(cancelando.valor)})
            </p>
            <label htmlFor="motivo-cancelamento-boleto" className="text-sm">
              Motivo do cancelamento
            </label>
            <input
              id="motivo-cancelamento-boleto"
              name="motivoCancelamentoBoleto"
              value={motivo}
              maxLength={50}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: cliente pagou por Pix"
              className="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" name="confirmar-cancelamento-boleto" variant="destructive" disabled={ocupado !== null || motivo.trim().length < 5} onClick={confirmarCancelamento}>
                {ocupado?.startsWith('cancelar-') ? 'Cancelando…' : 'Confirmar cancelamento'}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setCancelando(null)
                  setMotivo('')
                }}
              >
                Voltar
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">O título continua em aberto no Contas a Receber; só o boleto é cancelado no banco.</p>
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[980px] text-sm">
            <thead className="bg-muted/50">
              <tr className="border-b border-border text-left">
                <th className="px-3 py-3 font-medium">Título</th>
                <th className="px-3 py-3 font-medium">Cliente</th>
                <th className="px-3 py-3 font-medium">Vencimento</th>
                <th className="px-3 py-3 font-medium">Valor</th>
                <th className="px-3 py-3 font-medium">Banco</th>
                <th className="px-3 py-3 font-medium">Situação</th>
                <th className="px-3 py-3 font-medium">Ações</th>
              </tr>
            </thead>
            <tbody>
              {carregando && !boletos.length ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                    Carregando…
                  </td>
                </tr>
              ) : visiveis.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                    {boletos.length ? 'Nenhum boleto nesta situação.' : 'Nenhum boleto emitido ainda. Eles aparecem aqui quando uma venda é recebida no boleto.'}
                  </td>
                </tr>
              ) : (
                visiveis.map((b) => {
                  const real = !b.simulado
                  const tituloAberto = b.statusConta === 'aberto' || b.statusConta === 'parcial'
                  return (
                    <tr key={b.contaId} className="border-b border-border align-top last:border-0">
                      <td className="px-3 py-3 font-medium">
                        {b.codigo}
                        {b.documento && <span className="block text-xs font-normal text-muted-foreground">{b.documento}</span>}
                      </td>
                      <td className="px-3 py-3">{b.cliente || '—'}</td>
                      <td className="px-3 py-3">{dataBr(b.vencimento)}</td>
                      <td className="px-3 py-3 whitespace-nowrap">{formatarMoeda(b.valor)}</td>
                      <td className="px-3 py-3">
                        {rotuloBancoParametro(b.banco)}
                        <span className="block text-xs text-muted-foreground">{real ? rotuloAmbienteParametro(b.ambiente) : 'Boleto de teste'}</span>
                      </td>
                      <td className="max-w-[320px] px-3 py-3">
                        <span className={`font-medium ${COR_SITUACAO[b.situacao] ?? ''}`}>{rotuloSituacaoBoleto(b.situacao)}</span>
                        {b.pagoEm && <span className="block text-xs text-muted-foreground">Pago em {dataBr(b.pagoEm)}</span>}
                        {b.nossoNumero && <span className="block text-xs text-muted-foreground">Nosso número {b.nossoNumero}</span>}
                        {b.linhaDigitavel && <span className="block break-all text-xs text-muted-foreground">Linha: {b.linhaDigitavel}</span>}
                        {b.erro && <span className="block text-xs text-destructive">Erro: {b.erro}</span>}
                        {b.aviso && <span className="block text-xs text-amber-700 dark:text-amber-300">Atenção: {b.aviso}</span>}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex flex-wrap gap-2">
                          {b.linhaDigitavel && (
                            <Button type="button" variant="outline" size="sm" aria-label={`Copiar a linha digitável do título ${b.codigo}`} onClick={() => void copiar(b.linhaDigitavel, 'Linha digitável')}>
                              Copiar linha
                            </Button>
                          )}
                          {b.pixCopiaECola && (
                            <Button type="button" variant="outline" size="sm" aria-label={`Copiar o Pix do título ${b.codigo}`} onClick={() => void copiar(b.pixCopiaECola, 'Pix copia e cola')}>
                              Copiar Pix
                            </Button>
                          )}
                          {real && (b.situacao === 'emitido' || b.situacao === 'pago') && (
                            <Button type="button" variant="outline" size="sm" disabled={ocupado !== null} aria-label={`Baixar o PDF do boleto do título ${b.codigo}`} onClick={() => void baixarPdf(b)}>
                              {ocupado === `pdf-${b.contaId}` ? 'Buscando…' : 'Baixar PDF'}
                            </Button>
                          )}
                          {podeGerir && real && (b.situacao === 'emitido' || b.situacao === 'processando') && (
                            <Button type="button" variant="outline" size="sm" disabled={ocupado !== null} aria-label={`Atualizar a situação do boleto do título ${b.codigo}`} onClick={() => void atualizar(b)}>
                              {ocupado === `atualizar-${b.contaId}` ? 'Consultando…' : 'Atualizar'}
                            </Button>
                          )}
                          {podeGerir && real && tituloAberto && (b.situacao === 'falha' || b.situacao === 'pendente') && (
                            <Button type="button" variant="outline" size="sm" disabled={ocupado !== null} aria-label={`Tentar emitir de novo o boleto do título ${b.codigo}`} onClick={() => void emitir(b)}>
                              {ocupado === `emitir-${b.contaId}` ? 'Enviando…' : 'Tentar de novo'}
                            </Button>
                          )}
                          {podeGerir && tituloAberto && b.situacao === 'cancelado' && (
                            <Button type="button" variant="outline" size="sm" disabled={ocupado !== null} aria-label={`Emitir um novo boleto para o título ${b.codigo}`} onClick={() => void emitir(b)}>
                              {ocupado === `emitir-${b.contaId}` ? 'Enviando…' : 'Emitir novo boleto'}
                            </Button>
                          )}
                          {podeGerir && b.situacao !== 'pago' && b.situacao !== 'cancelado' && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Cancelar o boleto do título ${b.codigo}`}
                              onClick={() => {
                                setCancelando(b)
                                setMotivo('')
                              }}
                            >
                              Cancelar boleto
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </CardPadrao>
  )
}
