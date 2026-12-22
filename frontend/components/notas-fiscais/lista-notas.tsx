'use client'

/**
 * Lista de notas fiscais com "Ver" (espelho da nota), "Transmitir"/"Consultar" na SEFAZ
 * (Focus NFe, homologação), DANFE/XML da nota autorizada e "Cancelar" (motivo obrigatório,
 * mínimo 15 caracteres; nota autorizada é cancelada na SEFAZ antes). Usada na Emissão e na Nota manual.
 */
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Modal } from '@/components/ui/modal'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { DetalheNota } from '@/components/notas-fiscais/detalhe-nota'
import { ConfirmacaoComSenha, cabecalhoConfirmacao } from '@/components/compartilhado/confirmacao-com-senha'
import { useLiberacao } from '@/hooks/use-permissao'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { ROTULO_STATUS_SEFAZ, envioIncerto, validarMotivoCancelamento, type NotaFiscal } from '@/lib/notas-fiscais'

export function ListaNotas({
  notas,
  carregando,
  vazio,
  aoMudar,
}: {
  notas: NotaFiscal[]
  carregando: boolean
  vazio: string
  /** ok = false: a mensagem é de erro (mostrar como erro). */
  aoMudar: (mensagem: string, ok?: boolean) => void
}) {
  const alteraNotas = useLiberacao('emissao-nf', 'edit')
  const podeTransmitir = useLiberacao('emissao-nf', 'transmitir') && alteraNotas
  const podeCancelar = useLiberacao('emissao-nf', 'cancelar') && alteraNotas
  const [vendo, setVendo] = useState<NotaFiscal | null>(null)
  const [cancelando, setCancelando] = useState<NotaFiscal | null>(null)
  const [motivo, setMotivo] = useState('')
  const [tentou, setTentou] = useState(false)
  const [erro, setErro] = useState('')
  const [salvando, setSalvando] = useState(false)
  const [pedindoSenha, setPedindoSenha] = useState(false)
  const [enviandoId, setEnviandoId] = useState<string | null>(null)

  /** Transmite (ou reenvia) a nota à SEFAZ, ou consulta a situação na Focus. */
  async function falarComSefaz(n: NotaFiscal, acao: 'transmitir' | 'consultar') {
    setEnviandoId(n.id)
    try {
      const { data } = await clienteHttp.post<{ transmissao: { ok: boolean; mensagem: string } }>(`/notas-fiscais/${n.id}/${acao}`)
      aoMudar(data.transmissao.mensagem, data.transmissao.ok)
    } catch (e) {
      aoMudar(mensagemDeErroApi(e, `Não foi possível ${acao === 'transmitir' ? 'transmitir' : 'consultar'} a nota nº ${n.numero}.`), false)
    } finally {
      setEnviandoId(null)
    }
  }

  function abrirCancelamento(n: NotaFiscal) {
    setCancelando(n)
    setPedindoSenha(false)
    setMotivo('')
    setTentou(false)
    setErro('')
  }

  /** 1º passo: confere o motivo e pede a senha. */
  function pedirSenha() {
    if (!cancelando) return
    setTentou(true)
    const problema = validarMotivoCancelamento(motivo)
    if (problema) return setErro(problema)
    setErro('')
    setPedindoSenha(true)
  }

  /** 2º passo: senha conferida — cancela com o token de confirmação. */
  async function cancelarComSenha(tokenConfirmacao: string) {
    if (!cancelando) return
    setSalvando(true)
    try {
      await clienteHttp.post(`/notas-fiscais/${cancelando.id}/cancelar`, { motivo }, cabecalhoConfirmacao(tokenConfirmacao))
      aoMudar(`Nota nº ${cancelando.numero} cancelada.`)
      setCancelando(null)
    } catch (e) {
      throw new Error(mensagemDeErroApi(e, 'Não foi possível cancelar a nota.'))
    } finally {
      setSalvando(false)
    }
  }

  return (
    <>
      {(!podeTransmitir || !podeCancelar) && (
        <p className="mb-2 text-sm text-muted-foreground">
          Seu cargo não {!podeTransmitir && !podeCancelar ? 'transmite nem cancela' : !podeTransmitir ? 'transmite' : 'cancela'} notas fiscais. Peça a quem tem essa liberação em Emissão de nota fiscal.
        </p>
      )}
      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full min-w-[1100px] text-sm">
          <caption className="sr-only">Notas fiscais</caption>
          <thead>
            <tr className="border-b border-border bg-muted/50">
              <Th>Nº</Th>
              <Th>Emissão</Th>
              <Th>Tipo</Th>
              <Th>Natureza / CFOP</Th>
              <Th>Destinatário</Th>
              <Th className="text-right">Valor</Th>
              <Th>Situação</Th>
              <Th>SEFAZ (homologação)</Th>
              <Th className="sr-only">Ações</Th>
            </tr>
          </thead>
          <tbody>
            {carregando && <LinhasCarregando colunas={9} />}
            {!carregando && notas.length === 0 && <LinhaVazia colunas={9}>{vazio}</LinhaVazia>}
            {notas.map((n) => (
              <tr key={n.id} className="border-b border-border align-top last:border-0">
                <td className="px-2 py-2 font-medium">
                  {n.numero}
                  <span className="block text-xs text-muted-foreground">série {n.serie}</span>
                </td>
                <td className="px-2 py-2">{dataBr(n.dataEmissao)}</td>
                <td className="px-2 py-2">{n.tipo === 'saida' ? 'Saída' : 'Entrada'}</td>
                <td className="px-2 py-2">
                  {n.naturezaRotulo}
                  <span className="block text-xs text-muted-foreground">
                    CFOP {n.cfop}
                    {n.pedidoNumero ? ` · pedido nº ${n.pedidoNumero}` : n.origem === 'manual' ? ' · manual' : ''}
                  </span>
                </td>
                <td className="px-2 py-2">
                  {n.destinatario.nome}
                  <span className="block text-xs text-muted-foreground">
                    {n.destinatario.documento} · {n.destinatario.uf}
                  </span>
                </td>
                <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(n.totais.valorNota)}</td>
                <td className="px-2 py-2">
                  {n.status === 'cancelada' ? <span className="font-medium text-destructive">Cancelada</span> : <span className="text-emerald-700">Gerada</span>}
                </td>
                <td className="max-w-[280px] px-2 py-2">
                  <SituacaoSefazCelula nota={n} />
                </td>
                <td className="px-2 py-2">
                  <div className="flex flex-wrap justify-end gap-2">
                    {podeTransmitir && n.status === 'gerada' && n.sefaz?.status !== 'autorizada' && n.sefaz?.status !== 'processando' && (
                      <Button
                        type="button"
                        size="sm"
                        disabled={enviandoId !== null}
                        aria-label={`Transmitir nota ${n.numero} à SEFAZ`}
                        onClick={() => void falarComSefaz(n, 'transmitir')}
                      >
                        {enviandoId === n.id ? 'Enviando...' : n.sefaz && n.sefaz.status !== 'pendente' ? 'Enviar de novo' : 'Transmitir'}
                      </Button>
                    )}
                    {n.sefaz?.ref && (n.sefaz.status === 'processando' || n.sefaz.status === 'autorizada' || envioIncerto(n.sefaz)) && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={enviandoId !== null}
                        aria-label={`Consultar nota ${n.numero} na SEFAZ`}
                        onClick={() => void falarComSefaz(n, 'consultar')}
                      >
                        {enviandoId === n.id ? 'Consultando...' : 'Consultar'}
                      </Button>
                    )}
                    {n.sefaz?.danfeUrl && (
                      <a
                        href={n.sefaz.danfeUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted"
                        aria-label={`Abrir DANFE da nota ${n.numero} (PDF)`}
                      >
                        DANFE
                      </a>
                    )}
                    {n.sefaz?.xmlUrl && (
                      <a
                        href={n.sefaz.xmlUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex h-8 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-muted"
                        aria-label={`Abrir XML da nota ${n.numero}`}
                      >
                        XML
                      </a>
                    )}
                    <Button type="button" variant="outline" size="sm" aria-label={`Ver nota ${n.numero}`} onClick={() => setVendo(n)}>
                      Ver
                    </Button>
                    {podeCancelar && n.status === 'gerada' && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-destructive"
                        aria-label={`Cancelar nota ${n.numero}`}
                        onClick={() => abrirCancelamento(n)}
                      >
                        Cancelar
                      </Button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Modal
        aberto={!!vendo}
        aoFechar={() => setVendo(null)}
        titulo={vendo ? `Nota fiscal nº ${vendo.numero}` : 'Nota fiscal'}
        descricao={vendo?.sefaz?.status === 'autorizada' ? `Autorizada na SEFAZ em homologação (sem valor fiscal). Chave ${vendo.sefaz.chave ?? ''}` : 'Espelho da nota gerada no sistema. Notas transmitidas vão para o ambiente de homologação (teste, sem valor fiscal).'}
        largura="5xl"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => window.print()}>
              Imprimir
            </Button>
            <Button type="button" onClick={() => setVendo(null)}>
              Fechar
            </Button>
          </>
        }
      >
        {vendo && <DetalheNota nota={vendo} />}
      </Modal>

      <Modal
        aberto={!!cancelando}
        aoFechar={() => !salvando && setCancelando(null)}
        titulo={cancelando ? `Cancelar nota nº ${cancelando.numero}` : 'Cancelar nota'}
        descricao={cancelando?.sefaz?.status === 'autorizada' ? 'Esta nota está autorizada: ela será cancelada na SEFAZ (homologação) e depois aqui. Se a SEFAZ recusar, nada muda.' : 'A nota cancelada continua na lista (com o motivo) e sai da apuração de impostos.'}
        largura="lg"
        rodape={
          pedindoSenha ? undefined : (
            <>
              <Button type="button" variant="outline" onClick={() => setCancelando(null)} disabled={salvando}>
                Voltar
              </Button>
              <Button type="button" variant="destructive" onClick={pedirSenha} disabled={salvando}>
                Continuar para a senha
              </Button>
            </>
          )
        }
      >
        {pedindoSenha && cancelando ? (
          <div className="space-y-3">
            <p className="text-sm">
              Motivo: <span className="text-muted-foreground">{motivo.trim()}</span>
            </p>
            <ConfirmacaoComSenha
              mensagem={`Cancelar a nota nº ${cancelando.numero} não tem volta. Digite sua senha para confirmar.`}
              onConfirmar={cancelarComSenha}
              onCancelar={() => setPedindoSenha(false)}
              carregandoExterno={salvando}
            />
          </div>
        ) : (
        <div className="space-y-3">
          {erro && <Aviso tipo="erro">{erro}</Aviso>}
          <div className="space-y-1.5">
            <label htmlFor="motivo-cancelamento-nota" className="text-sm font-medium">
              Motivo do cancelamento <span className="text-destructive">*</span>
            </label>
            <textarea
              id="motivo-cancelamento-nota"
              name="motivo-cancelamento-nota"
              rows={3}
              value={motivo}
              disabled={salvando}
              aria-invalid={tentou && !!validarMotivoCancelamento(motivo)}
              onChange={(e) => setMotivo(e.target.value)}
              placeholder="Ex.: erro na quantidade do item 2"
              className={classesCampo + ' h-auto py-2'}
            />
            <p className="text-xs text-muted-foreground">Mínimo de 15 caracteres ({motivo.trim().length} digitados).</p>
          </div>
        </div>
        )}
      </Modal>
    </>
  )
}

/** Situação da nota na SEFAZ, escrita (não só por cor). */
function SituacaoSefazCelula({ nota }: { nota: NotaFiscal }) {
  const s = nota.sefaz
  if (!s) return <span className="text-muted-foreground">Não transmitida</span>
  const cor =
    s.status === 'autorizada'
      ? 'text-emerald-700'
      : s.status === 'rejeitada' || s.status === 'erro_envio'
        ? 'text-destructive'
        : s.status === 'cancelada'
          ? 'text-muted-foreground'
          : 'text-amber-700'
  return (
    <div className="space-y-0.5">
      <span className={`font-medium ${cor}`}>{envioIncerto(s) ? 'Envio sem confirmação' : ROTULO_STATUS_SEFAZ[s.status]}</span>
      {s.status !== 'autorizada' && s.status !== 'pendente' && <span className="block text-xs text-muted-foreground">{s.mensagem}</span>}
      {s.chave && <span className="block break-all text-xs text-muted-foreground">Chave {s.chave}</span>}
    </div>
  )
}