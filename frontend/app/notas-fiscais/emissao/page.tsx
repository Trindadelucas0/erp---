'use client'

/**
 * Notas Fiscais › Emissão de nota fiscal — gera a nota de saída de um pedido de venda
 * (itens, CFOP, ICMS, PIS e COFINS calculados pelo Lucro Real). A nota fica guardada no
 * sistema e é transmitida à SEFAZ pela Focus NFe — por enquanto só em homologação (teste).
 */
import { FormEvent, useEffect, useMemo, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { BotaoPrimario } from '@/components/ui/botao-primario'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { InputPadrao } from '@/components/ui/input-padrao'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi, useColecao } from '@/components/pessoas/comum'
import { ListaNotas } from '@/components/notas-fiscais/lista-notas'
import { useLiberacao } from '@/hooks/use-permissao'
import { impedimentoDaNotaDeVenda } from '@/lib/logistica'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { CONFIG_FISCAL_PADRAO, ROTULO_MOMENTO_NOTA, momentoDaNota, type ConfigFiscal, type NotaFiscal } from '@/lib/notas-fiscais'

type Pedido = {
  id: string
  numero: string | number
  data?: string
  clienteNome: string
  total?: number
  valorFrete?: number
  prazoEntrega?: string | null
  status?: string | null
  pagamento?: unknown
  saidaEstoque?: { em: string } | null
  /** Pedido com mais de um tipo de entrega: cada tipo tem a sua nota. */
  dividido?: boolean
  partes?: { id: string; tipo: string; rotulo: string; total: number; saidaEm: string | null }[]
  /** Linha de uma parte (tipo de entrega) do pedido. */
  parte?: string
}

const normalizar = (t: unknown) =>
  String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()

function ConteudoEmissao() {
  const alteraNotas = useLiberacao('emissao-nf', 'edit')
  const podeGerar = useLiberacao('emissao-nf', 'gerar') && alteraNotas
  const pedidos = useColecao<Pedido>('/pedidos-venda', 'pedidos')
  const notas = useColecao<NotaFiscal>('/notas-fiscais', 'notas')
  const [busca, setBusca] = useState('')
  const [gerandoId, setGerandoId] = useState<string | null>(null)
  const [mensagem, setMensagem] = useState('')
  const [erro, setErro] = useState('')
  const [filtroSituacao, setFiltroSituacao] = useState<'todas' | 'gerada' | 'cancelada'>('todas')

  const [config, setConfig] = useState<ConfigFiscal>(CONFIG_FISCAL_PADRAO)
  const [aliquota, setAliquota] = useState('18')
  const [serie, setSerie] = useState('1')
  const [proximoNumero, setProximoNumero] = useState('')
  const [proximoNumeroAtual, setProximoNumeroAtual] = useState<number | null>(null)
  const [focusConfigurada, setFocusConfigurada] = useState<boolean | null>(null)
  const [erroConfig, setErroConfig] = useState('')
  const [msgConfig, setMsgConfig] = useState('')

  useEffect(() => {
    clienteHttp
      .get<{ config: ConfigFiscal; proximoNumero: number; focusConfigurada: boolean }>('/notas-fiscais/config')
      .then(({ data }) => {
        setConfig(data.config)
        setAliquota(String(data.config.aliquotaIcmsInterna))
        setSerie(data.config.serie)
        setProximoNumero(String(data.proximoNumero))
        setProximoNumeroAtual(data.proximoNumero)
        setFocusConfigurada(data.focusConfigurada)
      })
      .catch(() => undefined)
  }, [])

  const notaDoPedido = useMemo(() => {
    const mapa = new Map<string, NotaFiscal>()
    // Nota de uma parte do pedido (mais de um tipo de entrega) fica guardada pela parte.
    for (const n of notas.itens) if (n.pedidoId && n.status === 'gerada') mapa.set(n.parteId ?? n.pedidoId, n)
    return mapa
  }, [notas.itens])

  const pedidosFiltrados = useMemo(() => {
    const termo = normalizar(busca.trim())
    return [...pedidos.itens]
      .filter((p) => !termo || normalizar(p.clienteNome).includes(termo) || String(p.numero) === busca.trim())
      .sort((a, b) => Number(b.numero) - Number(a.numero))
      // Pedido com mais de um tipo de entrega: uma linha por tipo, cada uma com a sua nota.
      .flatMap((p): Pedido[] =>
        p.dividido && p.partes?.length
          ? p.partes.map((parte) => ({ ...p, id: parte.id, parte: parte.rotulo, total: parte.total, prazoEntrega: parte.tipo, saidaEstoque: parte.saidaEm ? { em: parte.saidaEm } : null }))
          : [p]
      )
  }, [pedidos.itens, busca])

  const notasFiltradas = notas.itens.filter((n) => filtroSituacao === 'todas' || n.status === filtroSituacao)

  async function gerar(p: Pedido) {
    setGerandoId(p.id)
    setErro('')
    setMensagem('')
    try {
      const { data } = await clienteHttp.post<{ nota: NotaFiscal; transmissao?: { ok: boolean; mensagem: string } }>('/notas-fiscais/de-pedido', { pedidoId: p.id })
      const gerada = `Nota nº ${data.nota.numero} gerada para o pedido nº ${p.numero}${p.parte ? ` (${p.parte})` : ''}: ${formatarMoeda(data.nota.totais.valorNota)} (ICMS ${formatarMoeda(data.nota.totais.valorIcms)}).`
      if (data.transmissao && !data.transmissao.ok) {
        setErro(`SEFAZ: ${data.transmissao.mensagem}`)
        setMensagem(gerada)
      } else {
        setMensagem(data.transmissao ? `${gerada} SEFAZ: ${data.transmissao.mensagem}` : gerada)
      }
      await notas.recarregar()
    } catch (e) {
      setErro(mensagemDeErroApi(e, 'Não foi possível gerar a nota.'))
    } finally {
      setGerandoId(null)
    }
  }

  async function salvarConfig(e: FormEvent) {
    e.preventDefault()
    setErroConfig('')
    setMsgConfig('')
    try {
      const { data } = await clienteHttp.put<{ config: ConfigFiscal; proximoNumero: number }>('/notas-fiscais/config', {
        aliquotaIcmsInterna: aliquota,
        serie,
        proximoNumero: serie === config.serie && proximoNumero !== String(proximoNumeroAtual) ? proximoNumero : undefined,
      })
      setConfig(data.config)
      setProximoNumero(String(data.proximoNumero))
      setProximoNumeroAtual(data.proximoNumero)
      setMsgConfig('Parâmetros fiscais salvos. Valem para as próximas notas.')
    } catch (err) {
      setErroConfig(mensagemDeErroApi(err, 'Não foi possível salvar.'))
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <TituloPagina caminho="Notas Fiscais > Emissão de nota fiscal">Emissão de nota fiscal</TituloPagina>
      <Aviso tipo="info">
        <p className="font-medium">As notas saem sozinhas:</p>
        <ul className="list-disc pl-5">
          <li>Entrega no ato → no pagamento (Vendas › Receber pagamento), já impressa.</li>
          <li>Entregar, a retirar ou por encomenda → na saída do estoque (botão no pedido de venda).</li>
          <li>Devolução → ao registrar a devolução (nota de entrada).</li>
        </ul>
        <p className="mt-1">Use esta tela para conferir, imprimir, cancelar ou emitir à mão quando a automática não saiu.</p>
      </Aviso>
      <Aviso tipo="alerta">
        <p className="font-medium">Ambiente de homologação (teste): as notas vão à SEFAZ pela Focus NFe, mas sem valor fiscal.</p>
        <p>Nenhuma nota real é emitida. A produção só será liberada depois dos testes.</p>
        {focusConfigurada === false && (
          <p className="mt-1">
            O token da Focus NFe ainda não foi salvo: as notas ficam só no sistema. Salve em Configurações › Focus NFe.
          </p>
        )}
      </Aviso>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <CardPadrao titulo="Pedidos de venda" descricao="Gere a nota de saída de cada pedido. Um pedido tem uma nota; para refazer, cancele a anterior.">
        <div className="space-y-3">
          <div className="max-w-md space-y-1.5">
            <label htmlFor="busca-pedido-nota" className="text-sm font-medium">
              Buscar por cliente ou nº do pedido
            </label>
            <input
              id="busca-pedido-nota"
              name="busca-pedido-nota"
              type="search"
              autoComplete="off"
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Ex.: Padaria"
              className={classesCampo}
            />
          </div>
          {!podeGerar && <p className="text-sm text-muted-foreground">Seu cargo não gera nota a partir do pedido.</p>}
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[720px] text-sm">
              <caption className="sr-only">Pedidos de venda e situação da nota</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Pedido</Th>
                  <Th>Data</Th>
                  <Th>Cliente</Th>
                  <Th className="text-right">Total</Th>
                  <Th>Quando sai a nota</Th>
                  <Th>Nota fiscal</Th>
                  <Th className="sr-only">Ação</Th>
                </tr>
              </thead>
              <tbody>
                {pedidos.carregando && <LinhasCarregando colunas={7} />}
                {!pedidos.carregando && pedidosFiltrados.length === 0 && <LinhaVazia colunas={7}>Nenhum pedido de venda encontrado.</LinhaVazia>}
                {pedidosFiltrados.map((p) => {
                  const nota = notaDoPedido.get(p.id)
                  const impedimento = nota ? '' : impedimentoDaNotaDeVenda(p)
                  return (
                    <tr key={p.id} className="border-b border-border last:border-0">
                      <td className="px-2 py-2 font-medium">
                        nº {p.numero}
                        {p.parte ? <span className="block text-xs font-normal text-muted-foreground">{p.parte}</span> : null}
                      </td>
                      <td className="px-2 py-2">{dataBr(p.data)}</td>
                      <td className="px-2 py-2">{p.clienteNome}</td>
                      <td className="px-2 py-2 text-right tabular-nums">{formatarMoeda(Number(p.total) || 0)}</td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {ROTULO_MOMENTO_NOTA[momentoDaNota(p.prazoEntrega)]}
                        {!nota && !impedimento && momentoDaNota(p.prazoEntrega) === 'saida_estoque' && !p.saidaEstoque && (
                          <span className="block text-xs">aguardando saída</span>
                        )}
                      </td>
                      <td className="px-2 py-2">{nota ? <span className="text-emerald-700">Nota nº {nota.numero}</span> : <span className="text-muted-foreground">Sem nota{impedimento ? `: o pedido ${impedimento}` : ''}</span>}</td>
                      <td className="px-2 py-2 text-right">
                        <Button
                          type="button"
                          size="sm"
                          variant={nota ? 'outline' : 'default'}
                          disabled={!!nota || !!impedimento || !podeGerar || gerandoId !== null}
                          aria-label={`Gerar nota do pedido ${p.numero}${p.parte ? ` (${p.parte})` : ''}`}
                          onClick={() => void gerar(p)}
                        >
                          {gerandoId === p.id ? 'Gerando...' : nota ? 'Nota gerada' : 'Emitir agora'}
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </CardPadrao>

      <CardPadrao titulo="Notas geradas">
        <div className="mb-3 flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <label htmlFor="filtro-situacao-nota" className="text-sm font-medium">
              Situação
            </label>
            <select
              id="filtro-situacao-nota"
              name="filtro-situacao-nota"
              value={filtroSituacao}
              onChange={(e) => setFiltroSituacao(e.target.value as typeof filtroSituacao)}
              className={classesCampo + ' w-44'}
            >
              <option value="todas">Todas</option>
              <option value="gerada">Geradas</option>
              <option value="cancelada">Canceladas</option>
            </select>
          </div>
        </div>
        {notas.erro && <Aviso tipo="erro" className="mb-3">{notas.erro}</Aviso>}
        <ListaNotas
          notas={notasFiltradas}
          carregando={notas.carregando}
          vazio="Nenhuma nota gerada ainda."
          aoMudar={(m, ok) => {
            if (ok === false) {
              setErro(m)
              setMensagem('')
            } else {
              setErro('')
              setMensagem(m)
            }
            void notas.recarregar()
          }}
        />
      </CardPadrao>

      <CardPadrao titulo="Parâmetros fiscais" descricao="Empresa no Lucro Real: PIS 1,65% e COFINS 7,6% (não cumulativos). Fora da UF, o ICMS segue a alíquota interestadual.">
        <form onSubmit={salvarConfig} noValidate className="space-y-3">
          <div className="grid max-w-xl gap-3 sm:grid-cols-2">
            <InputPadrao
              rotulo="ICMS dentro do estado (%)"
              name="aliquota-icms-interna"
              type="number"
              min={0}
              max={40}
              step="0.01"
              value={aliquota}
              onChange={(e) => setAliquota(e.target.value)}
            />
            <InputPadrao rotulo="Série da nota" name="serie-nota" inputMode="numeric" value={serie} onChange={(e) => setSerie(e.target.value)} />
            <InputPadrao
              rotulo="Próximo número da nota"
              name="proximo-numero-nota"
              type="number"
              min={proximoNumeroAtual ?? 1}
              step={1}
              disabled={serie !== config.serie}
              value={proximoNumero}
              onChange={(e) => setProximoNumero(e.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            O próximo número só pode avançar (use para pular números já usados na SEFAZ). Para mudar a série, salve a série primeiro.
          </p>
          {erroConfig && <Aviso tipo="erro">{erroConfig}</Aviso>}
          {msgConfig && <Aviso tipo="sucesso">{msgConfig}</Aviso>}
          <p className="text-xs text-muted-foreground">
            Em uso: ICMS interno {config.aliquotaIcmsInterna.toLocaleString('pt-BR')}% · série {config.serie}.
          </p>
          <BotaoPrimario type="submit">Salvar parâmetros</BotaoPrimario>
        </form>
      </CardPadrao>
    </div>
  )
}

export default function PaginaEmissaoNota() {
  return (
    <ProtegerRota chaveDaPagina="emissao-nf">
      <ConteudoEmissao />
    </ProtegerRota>
  )
}
