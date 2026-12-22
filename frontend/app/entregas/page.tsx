'use client'

/**
 * Logística › Entregas e retiradas.
 *  - Entregas: agenda por data e horário. No dia agendado a separação sai sozinha para a
 *    equipe; separado → "Saiu para entrega" (baixa o estoque físico) → "Entregue".
 *  - Balcão: vendas no ato e retiradas em separação ou prontas → "Entregue ao cliente".
 */
import { useCallback, useEffect, useState } from 'react'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { Abas } from '@/components/ui/abas'
import { Button } from '@/components/ui/button'
import { CardPadrao } from '@/components/ui/card-padrao'
import { CardPainelCliente } from '@/components/entregas/card-painel-cliente'
import { Modal } from '@/components/ui/modal'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { classesCampo } from '@/components/ui/classes-campo'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { clienteHttp } from '@/services/api'
import { formatarMoeda } from '@/lib/rh/folha'
import { ROTULO_ETAPA, ROTULO_MODALIDADE, hojeLocal, validarAgendamento, type EtapaLogistica, type ModalidadeEntrega } from '@/lib/logistica'

type PedidoLogistica = {
  id: string
  numero: string
  /** Pedido com mais de um tipo de entrega: esta linha é só a parte deste tipo. */
  parte?: { rotulo: string; indice: number; de: number; pedidoId: string } | null
  clienteNome: string
  total: number
  modalidade: ModalidadeEntrega
  etapa: EtapaLogistica
  agendamento: { data?: string; hora?: string | null; periodo?: 'manha' | 'tarde' | null } | null
  endereco: string
  quantidadeItens: number
  separacao: { total: number; concluidas: number; responsaveis: string[]; semResponsavel: number }
  entregador: string | null
  saidaEm: string | null
  /** Está "Separado", mas falta item (ordem cancelada): dá para separar o que falta. */
  faltaSeparar: boolean
  entregueEm: string | null
  aviso: string | null
}

/** "120" ou, no pedido com mais de um tipo de entrega, "120 (Entregar)". */
const nomeP = (p: PedidoLogistica) => (p.parte ? `${p.numero} (${p.parte.rotulo})` : p.numero)

type Colaborador = { id: string; nome: string; noTurno: boolean; tarefasAbertas: number; livre: boolean }

type Aba = 'entregas' | 'balcao'

const COR_ETAPA: Partial<Record<EtapaLogistica, string>> = {
  aguardando_separacao: 'text-amber-700',
  em_separacao: 'text-sky-700',
  separado: 'text-emerald-700 font-semibold',
  saiu_para_entrega: 'text-violet-700',
  entregue: 'text-muted-foreground',
}

function TextoSeparacao({ p }: { p: PedidoLogistica }) {
  if (!p.separacao.total) return <span className="text-muted-foreground">—</span>
  return (
    <span>
      {p.separacao.concluidas} de {p.separacao.total} item(ns)
      <span className="block text-xs text-muted-foreground">
        {p.separacao.responsaveis.length ? `com ${p.separacao.responsaveis.join(', ')}` : ''}
        {p.separacao.semResponsavel ? `${p.separacao.responsaveis.length ? ' · ' : ''}${p.separacao.semResponsavel} aguardando alguém livre` : ''}
      </span>
    </span>
  )
}

function Conteudo() {
  const [aba, setAba] = useState<Aba>('entregas')
  const [entregas, setEntregas] = useState<PedidoLogistica[]>([])
  const [balcao, setBalcao] = useState<PedidoLogistica[]>([])
  const [entregadores, setEntregadores] = useState<Colaborador[]>([])
  const [carregando, setCarregando] = useState(true)
  const [erro, setErro] = useState('')
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState<string | null>(null)
  const [agendando, setAgendando] = useState<PedidoLogistica | null>(null)
  const [dataAg, setDataAg] = useState('')
  const [horaAg, setHoraAg] = useState('')
  const [periodoAg, setPeriodoAg] = useState('')
  const [erroAg, setErroAg] = useState('')
  const [saindo, setSaindo] = useState<PedidoLogistica | null>(null)
  const [entregadorId, setEntregadorId] = useState('')

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro('')
    try {
      const [e, b] = await Promise.all([
        clienteHttp.get<{ entregas: PedidoLogistica[]; entregadores: Colaborador[] }>('/logistica/entregas'),
        clienteHttp.get<{ pedidos: PedidoLogistica[] }>('/logistica/balcao'),
      ])
      setEntregas(e.data.entregas)
      setEntregadores(e.data.entregadores)
      setBalcao(b.data.pedidos)
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível carregar a logística.'))
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => {
    void carregar()
  }, [carregar])

  async function executar(id: string, acao: () => Promise<string>) {
    setOcupado(id)
    setErro('')
    setMensagem('')
    try {
      setMensagem(await acao())
      await carregar()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível concluir a ação.'))
    } finally {
      setOcupado(null)
    }
  }

  function abrirAgendamento(p: PedidoLogistica) {
    setAgendando(p)
    setDataAg(p.agendamento?.data ?? hojeLocal())
    setHoraAg(p.agendamento?.hora ?? '')
    setPeriodoAg(p.agendamento?.periodo ?? '')
    setErroAg('')
  }

  async function salvarAgendamento() {
    if (!agendando) return
    const problema = validarAgendamento(dataAg, horaAg)
    if (problema) return setErroAg(problema)
    const p = agendando
    setAgendando(null)
    await executar(p.id, async () => {
      await clienteHttp.put(`/logistica/pedidos/${p.id}/agendamento`, { data: dataAg, hora: horaAg, periodo: periodoAg || null })
      return `Entrega do pedido nº ${nomeP(p)} agendada para ${dataBr(dataAg)}${horaAg ? ` às ${horaAg}` : periodoAg === 'manha' ? ' de manhã' : periodoAg === 'tarde' ? ' à tarde' : ''}.${dataAg <= hojeLocal() ? ' A separação já foi liberada.' : ''}`
    })
  }

  function abrirSaida(p: PedidoLogistica) {
    setSaindo(p)
    setEntregadorId(entregadores.find((x) => x.livre)?.id ?? entregadores[0]?.id ?? '')
  }

  async function confirmarSaida() {
    if (!saindo) return
    const p = saindo
    setSaindo(null)
    await executar(p.id, async () => {
      const { data } = await clienteHttp.post<{ avisoNota: string | null }>(`/pedidos-venda/${p.id}/saida-estoque`, { entregadorId: entregadorId || null })
      return `Pedido nº ${nomeP(p)} saiu para entrega. Estoque baixado.${data.avisoNota ? ` ${data.avisoNota}` : ''}`
    })
  }

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina caminho="Logística > Entregas e retiradas">Entregas e retiradas</TituloPagina>
      {mensagem && <Aviso tipo="sucesso">{mensagem}</Aviso>}
      {erro && <Aviso tipo="erro">{erro}</Aviso>}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <Abas
          abaAtiva={aba}
          aoMudar={(id) => setAba(id as Aba)}
          abas={[
            { id: 'entregas', rotulo: `Entregas (${entregas.filter((e) => e.etapa !== 'entregue').length})` },
            { id: 'balcao', rotulo: `Balcão: no ato e retiradas (${balcao.length})` },
          ]}
        />
        <Button type="button" variant="outline" size="sm" onClick={() => void carregar()} disabled={carregando}>
          Atualizar
        </Button>
      </div>

      {aba === 'entregas' && (
        <CardPadrao
          titulo="Entregas"
          descricao="Ordenadas pela data e horário agendados. No dia da entrega a separação sai sozinha para a equipe; quando separado, registre a saída (baixa o estoque físico)."
        >
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[720px] text-sm">
              <caption className="sr-only">Entregas</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Agendada para</Th>
                  <Th>Pedido</Th>
                  <Th>Endereço</Th>
                  <Th>Etapa</Th>
                  <Th>Separação</Th>
                  <Th className="text-right">Ações</Th>
                </tr>
              </thead>
              <tbody>
                {carregando && <LinhasCarregando colunas={6} />}
                {!carregando && entregas.length === 0 && <LinhaVazia colunas={6}>Nenhuma entrega pendente.</LinhaVazia>}
                {!carregando &&
                  entregas.map((p) => (
                    <tr key={p.id} className="border-b border-border align-top last:border-0">
                      <td className="px-2 py-2">
                        {p.agendamento?.data ? (
                          <>
                            <span className={p.agendamento.data < hojeLocal() && p.etapa !== 'entregue' ? 'font-semibold text-destructive' : 'font-medium'}>
                              {dataBr(p.agendamento.data)}
                            </span>
                            <span className="block text-xs text-muted-foreground">
                              {p.agendamento.hora ?? (p.agendamento.periodo === 'manha' ? 'Manhã' : p.agendamento.periodo === 'tarde' ? 'Tarde' : 'sem horário')}
                            </span>
                          </>
                        ) : (
                          <span className="font-medium text-amber-700">Sem agendamento</span>
                        )}
                      </td>
                      <td className="px-2 py-2">
                        nº {nomeP(p)} · {p.clienteNome}
                        <span className="block text-xs text-muted-foreground">
                          {p.quantidadeItens} item(ns) · {formatarMoeda(p.total)}
                        </span>
                      </td>
                      <td className="px-2 py-2">{p.endereco || <span className="text-muted-foreground">Sem endereço no pedido</span>}</td>
                      <td className="px-2 py-2">
                        <span className={COR_ETAPA[p.etapa]}>{ROTULO_ETAPA[p.etapa]}</span>
                        {p.entregador && <span className="block text-xs text-muted-foreground">Entregador: {p.entregador}</span>}
                        {p.aviso && <span className="block text-xs text-destructive">{p.aviso}</span>}
                      </td>
                      <td className="px-2 py-2">
                        <TextoSeparacao p={p} />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          {['aguardando_separacao', 'em_separacao', 'separado'].includes(p.etapa) && (
                            <Button type="button" variant="outline" size="sm" disabled={ocupado !== null} onClick={() => abrirAgendamento(p)} aria-label={`Agendar entrega do pedido ${nomeP(p)}`}>
                              {p.agendamento?.data ? 'Reagendar' : 'Agendar'}
                            </Button>
                          )}
                          {(p.etapa === 'aguardando_separacao' || p.faltaSeparar) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Separar agora o pedido ${nomeP(p)}`}
                              onClick={() =>
                                void executar(p.id, async () => {
                                  const { data } = await clienteHttp.post<{ separacoes: number[] }>(`/logistica/pedidos/${p.id}/separacao`)
                                  return `Separação do pedido nº ${nomeP(p)} liberada (${data.separacoes.length} ordem(ns)).`
                                })
                              }
                            >
                              Separar agora
                            </Button>
                          )}
                          {p.etapa === 'separado' && !p.faltaSeparar && (
                            <Button type="button" size="sm" disabled={ocupado !== null} onClick={() => abrirSaida(p)} aria-label={`Registrar saída para entrega do pedido ${nomeP(p)}`}>
                              Saiu para entrega
                            </Button>
                          )}
                          {p.etapa === 'saiu_para_entrega' && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Confirmar entrega do pedido ${nomeP(p)}`}
                              onClick={() =>
                                void executar(p.id, async () => {
                                  await clienteHttp.post(`/logistica/pedidos/${p.id}/entregue`, {})
                                  return `Entrega do pedido nº ${nomeP(p)} confirmada.`
                                })
                              }
                            >
                              Confirmar entrega
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Equipe de entrega:{' '}
            {entregadores.length
              ? entregadores.map((c) => `${c.nome} (${c.livre ? 'livre' : !c.noTurno ? 'fora do turno' : 'ocupado'})`).join(' · ')
              : 'nenhum cargo tem a função “Entrega”. Marque em Pessoas › Cargos › Acesso ao sistema.'}
          </p>
        </CardPadrao>
      )}

      {aba === 'balcao' && (
        <CardPadrao
          titulo="Balcão"
          descricao="Vendas no ato e retiradas pedidas no totem. Quando estiver separado, entregue ao cliente e registre aqui: o estoque físico baixa nesse momento."
        >
          <div className="overflow-x-auto rounded-md border border-border">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Pedidos no balcão</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Pedido</Th>
                  <Th>Tipo</Th>
                  <Th>Etapa</Th>
                  <Th>Separação</Th>
                  <Th className="text-right">Ações</Th>
                </tr>
              </thead>
              <tbody>
                {carregando && <LinhasCarregando colunas={5} />}
                {!carregando && balcao.length === 0 && <LinhaVazia colunas={5}>Nenhum pedido no balcão agora.</LinhaVazia>}
                {!carregando &&
                  balcao.map((p) => (
                    <tr key={p.id} className="border-b border-border align-top last:border-0">
                      <td className="px-2 py-2">
                        nº {nomeP(p)} · {p.clienteNome}
                        <span className="block text-xs text-muted-foreground">{p.quantidadeItens} item(ns)</span>
                      </td>
                      <td className="px-2 py-2">{ROTULO_MODALIDADE[p.modalidade]}</td>
                      <td className="px-2 py-2">
                        <span className={COR_ETAPA[p.etapa]}>{ROTULO_ETAPA[p.etapa]}</span>
                        {p.aviso && <span className="block text-xs text-destructive">{p.aviso}</span>}
                      </td>
                      <td className="px-2 py-2">
                        <TextoSeparacao p={p} />
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex flex-wrap justify-end gap-2">
                          {(p.etapa === 'aguardando_separacao' || p.faltaSeparar) && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Separar agora o pedido ${nomeP(p)}`}
                              onClick={() =>
                                void executar(p.id, async () => {
                                  const { data } = await clienteHttp.post<{ separacoes: number[] }>(`/logistica/pedidos/${p.id}/separacao`)
                                  return `Separação do pedido nº ${nomeP(p)} liberada (${data.separacoes.length} ordem(ns)).`
                                })
                              }
                            >
                              Separar agora
                            </Button>
                          )}
                          {p.etapa === 'separado' && !p.faltaSeparar && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Chamar no painel o pedido ${nomeP(p)}`}
                              onClick={() =>
                                void executar(p.id, async () => {
                                  await clienteHttp.post(`/logistica/pedidos/${p.id}/chamar-painel`, {})
                                  return `Pedido nº ${nomeP(p)} chamado de novo no painel do cliente.`
                                })
                              }
                            >
                              Chamar no painel
                            </Button>
                          )}
                          {p.etapa === 'separado' && !p.faltaSeparar && (
                            <Button
                              type="button"
                              size="sm"
                              disabled={ocupado !== null}
                              aria-label={`Entregar ao cliente o pedido ${nomeP(p)}`}
                              onClick={() =>
                                void executar(p.id, async () => {
                                  const { data } = await clienteHttp.post<{ avisoNota: string | null }>(`/pedidos-venda/${p.id}/saida-estoque`, {})
                                  return `Pedido nº ${nomeP(p)} entregue ao cliente. Estoque baixado.${data.avisoNota ? ` ${data.avisoNota}` : ''}`
                                })
                              }
                            >
                              Entregue ao cliente
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </CardPadrao>
      )}

      {aba === 'balcao' && <CardPainelCliente />}

      <Modal
        aberto={!!agendando}
        aoFechar={() => setAgendando(null)}
        titulo={agendando ? `Agendar entrega — pedido nº ${nomeP(agendando)}` : 'Agendar entrega'}
        descricao="No dia agendado a separação é liberada sozinha para a equipe."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setAgendando(null)}>
              Cancelar
            </Button>
            <Button type="button" onClick={() => void salvarAgendamento()}>
              Salvar agendamento
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {erroAg && (
            <p className="text-sm text-destructive sm:col-span-2" role="alert">
              {erroAg}
            </p>
          )}
          <div className="space-y-1.5">
            <label htmlFor="agendamento-data" className="text-sm font-medium">
              Data da entrega
            </label>
            <input id="agendamento-data" name="agendamento-data" type="date" min={hojeLocal()} value={dataAg} onChange={(e) => setDataAg(e.target.value)} className={classesCampo} />
          </div>
          <div className="space-y-1.5">
            <label htmlFor="agendamento-periodo" className="text-sm font-medium">
              Período
            </label>
            <select id="agendamento-periodo" name="agendamento-periodo" value={periodoAg} onChange={(e) => setPeriodoAg(e.target.value)} className={classesCampo}>
              <option value="">Qualquer período</option>
              <option value="manha">Manhã</option>
              <option value="tarde">Tarde</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label htmlFor="agendamento-hora" className="text-sm font-medium">
              Horário (opcional)
            </label>
            <input id="agendamento-hora" name="agendamento-hora" type="time" value={horaAg} onChange={(e) => setHoraAg(e.target.value)} className={classesCampo} />
          </div>
        </div>
      </Modal>

      <Modal
        aberto={!!saindo}
        aoFechar={() => setSaindo(null)}
        titulo={saindo ? `Saída para entrega — pedido nº ${nomeP(saindo)}` : 'Saída para entrega'}
        descricao="Registrar a saída baixa o estoque físico e emite a nota fiscal."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={() => setSaindo(null)}>
              Cancelar
            </Button>
            <Button type="button" onClick={() => void confirmarSaida()}>
              Confirmar saída
            </Button>
          </>
        }
      >
        <div className="space-y-1.5">
          <label htmlFor="saida-entregador" className="text-sm font-medium">
            Entregador
          </label>
          <select id="saida-entregador" name="saida-entregador" value={entregadorId} onChange={(e) => setEntregadorId(e.target.value)} className={classesCampo}>
            <option value="">Não informar</option>
            {entregadores.map((c) => (
              <option key={c.id} value={c.id}>
                {c.nome} — {c.livre ? 'livre' : !c.noTurno ? 'fora do turno' : 'ocupado'}
              </option>
            ))}
          </select>
        </div>
      </Modal>
    </div>
  )
}

export default function PaginaEntregas() {
  return (
    <ProtegerRota chaveDaPagina="entregas">
      <Conteudo />
    </ProtegerRota>
  )
}
