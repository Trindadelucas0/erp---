'use client'

/**
 * Logística › Pedidos: onde está cada pedido pago e com quem. O sistema chama as pessoas sozinho;
 * os botões daqui são para a exceção (o cliente chegou, mudou a data, o celular do motorista falhou).
 * Abre filtrado por ?aba=, ?pedido= e ?situacao=.
 */
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { CampoBuscaLista } from '@/components/compartilhado/campo-busca-lista'
import { ProtegerRota } from '@/components/compartilhado/proteger-rota'
import { useSessaoDoUsuario } from '@/components/compartilhado/sessao-do-usuario'
import { CardPainelCliente } from '@/components/entregas/card-painel-cliente'
import { CargasDoDia } from '@/components/entregas/cargas-do-dia'
import { FormularioNaoEntregue } from '@/components/entregas/formulario-nao-entregue'
import { Aviso, LinhaVazia, LinhasCarregando, Th, dataBr, mensagemDeErroApi } from '@/components/pessoas/comum'
import { Abas } from '@/components/ui/abas'
import { Button } from '@/components/ui/button'
import { classesCampo } from '@/components/ui/classes-campo'
import { InputPadrao } from '@/components/ui/input-padrao'
import { Modal } from '@/components/ui/modal'
import { SelectPadrao } from '@/components/ui/select-padrao'
import { TituloPagina } from '@/components/ui/titulo-pagina'
import { imprimirEtiquetas } from '@/lib/imprimir-etiquetas'
import { ROTULO_ETAPA, ROTULO_MODALIDADE, hojeLocal, validarAgendamento, type EtapaLogistica } from '@/lib/logistica'
import { formatarMoeda } from '@/lib/rh/folha'
import type { AcaoDoPedido, PedidoNaTela } from '@/lib/servidor/painel-logistica'
import { cn } from '@/lib/utils'
import { clienteHttp } from '@/services/api'

type Colaborador = { id: string; nome: string; noTurno: boolean; tarefasAbertas: number; livre: boolean }
type Aba = 'todos' | 'balcao' | 'entregas' | 'encomendas' | 'cargas'
const ABAS: Aba[] = ['todos', 'balcao', 'entregas', 'encomendas', 'cargas']

const DA_ABA: Record<Exclude<Aba, 'cargas'>, (p: PedidoNaTela) => boolean> = {
  todos: () => true,
  balcao: (p) => p.modalidade !== 'entregar' && !p.encomenda,
  entregas: (p) => p.modalidade === 'entregar',
  encomendas: (p) => p.encomenda,
}
const SITUACOES: EtapaLogistica[] = ['aguardando_separacao', 'em_separacao', 'separado', 'saiu_para_entrega', 'entregue']

const COR_ETAPA: Partial<Record<EtapaLogistica, string>> = {
  aguardando_separacao: 'text-amber-700 dark:text-amber-400',
  em_separacao: 'text-sky-700 dark:text-sky-400',
  separado: 'text-emerald-700 dark:text-emerald-400',
  saiu_para_entrega: 'text-violet-700 dark:text-violet-400',
}

const ROTULO_ACAO: Record<AcaoDoPedido, string> = {
  separar: 'Separar agora',
  'cliente-chegou': 'Cliente chegou',
  agendar: 'Combinar a entrega',
  reagendar: 'Mudar a data',
  intervir: 'Ver no Painel',
  'chamar-painel': 'Chamar na TV',
  'entregar-balcao': 'Entregue ao cliente',
  saiu: 'Saiu para entrega',
  'confirmar-entrega': 'Confirmar entrega',
  'nao-entregue': 'Não entregou',
  etiquetas: 'Etiquetas dos volumes',
  foto: 'Ver a foto',
}

/** "120" ou, no pedido com mais de um tipo de entrega, "120 (Entregar)". */
const nomeP = (p: PedidoNaTela) => (p.parte ? `${p.numero} (${p.parte.rotulo})` : p.numero)
const quando = (p: PedidoNaTela) => {
  const a = p.agendamento
  return a?.data ? `${dataBr(a.data)}, ${a.hora ?? (a.periodo === 'manha' ? 'manhã' : a.periodo === 'tarde' ? 'tarde' : 'sem horário')}` : ''
}

type Dialogo = { tipo: 'agendar' | 'saiu' | 'confirmar' | 'nao-entregue' | 'foto'; pedido: PedidoNaTela } | null

function Conteudo() {
  const parametros = useSearchParams()
  const { perfil } = useSessaoDoUsuario()
  const [aba, setAba] = useState<Aba>('todos')
  const [busca, setBusca] = useState('')
  const [situacao, setSituacao] = useState('')
  const [pedidos, setPedidos] = useState<PedidoNaTela[] | null>(null)
  const [entregadores, setEntregadores] = useState<Colaborador[]>([])
  const [erroCarga, setErroCarga] = useState('')
  const [erroAcao, setErro] = useState('')
  const erro = erroAcao || erroCarga
  const [mensagem, setMensagem] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const [dialogo, setDialogo] = useState<Dialogo>(null)
  const [dataAg, setDataAg] = useState('')
  const [horaAg, setHoraAg] = useState('')
  const [periodoAg, setPeriodoAg] = useState('')
  const [erroAg, setErroAg] = useState('')
  const [entregadorId, setEntregadorId] = useState('')
  const [recebidoPor, setRecebidoPor] = useState('')
  const [foto, setFoto] = useState('')
  /** Pedido com a foto aberta: a resposta atrasada de outro é descartada. */
  const fotoDe = useRef('')

  // Os avisos do sistema abrem esta tela já no pedido certo.
  useEffect(() => {
    const pedida = parametros?.get('aba') as Aba | null
    setAba(pedida && ABAS.includes(pedida) ? pedida : 'todos')
    setBusca(parametros?.get('pedido') ?? '')
    setSituacao(SITUACOES.includes(parametros?.get('situacao') as EtapaLogistica) ? parametros!.get('situacao')! : '')
  }, [parametros])

  const carregar = useCallback(async () => {
    try {
      const { data } = await clienteHttp.get<{ pedidos: PedidoNaTela[]; entregadores: Colaborador[] }>('/logistica/pedidos')
      setPedidos(data.pedidos)
      setEntregadores(data.entregadores)
      setErroCarga('')
    } catch (falha) {
      setErroCarga(mensagemDeErroApi(falha, 'Não foi possível carregar os pedidos.'))
    }
  }, [])

  useEffect(() => {
    void carregar()
    const t = setInterval(() => void carregar(), 20_000)
    return () => clearInterval(t)
  }, [carregar])

  async function executar(acao: () => Promise<string>) {
    setOcupado(true)
    setErro('')
    setMensagem('')
    try {
      setMensagem(await acao())
      await carregar()
    } catch (falha) {
      setErro(mensagemDeErroApi(falha, 'Não foi possível concluir a ação.'))
    } finally {
      setOcupado(false)
    }
  }

  function agir(p: PedidoNaTela, acao: AcaoDoPedido) {
    const caminho = `/logistica/pedidos/${p.id}`
    switch (acao) {
      case 'separar':
        return void executar(async () => {
          const { data } = await clienteHttp.post<{ separacoes: number[] }>(`${caminho}/separacao`)
          return `Separação do pedido nº ${nomeP(p)} liberada (${data.separacoes.length} item(ns)).`
        })
      case 'cliente-chegou':
        return void executar(async () => {
          await clienteHttp.post(`${caminho}/cliente-chegou`)
          return p.etapa === 'separado' ? `Atendente chamado para entregar o pedido nº ${nomeP(p)}.` : `O pedido nº ${nomeP(p)} foi para a separação.`
        })
      case 'chamar-painel':
        return void executar(async () => {
          await clienteHttp.post(`${caminho}/chamar-painel`, {})
          return `Pedido nº ${nomeP(p)} chamado de novo na TV do cliente.`
        })
      case 'entregar-balcao':
        return void executar(async () => {
          const { data } = await clienteHttp.post<{ avisoNota: string | null }>(`/pedidos-venda/${p.id}/saida-estoque`, {})
          return `Pedido nº ${nomeP(p)} entregue ao cliente. Estoque baixado.${data.avisoNota ? ` ${data.avisoNota}` : ''}`
        })
      case 'agendar':
      case 'reagendar':
        setDataAg(p.agendamento?.data ?? hojeLocal())
        setHoraAg(p.agendamento?.hora ?? '')
        setPeriodoAg(p.agendamento?.periodo ?? '')
        setErroAg('')
        return setDialogo({ tipo: 'agendar', pedido: p })
      case 'saiu':
        setEntregadorId(entregadores.find((x) => x.livre)?.id ?? entregadores[0]?.id ?? '')
        return setDialogo({ tipo: 'saiu', pedido: p })
      case 'confirmar-entrega':
        setRecebidoPor('')
        return setDialogo({ tipo: 'confirmar', pedido: p })
      case 'nao-entregue':
        return setDialogo({ tipo: 'nao-entregue', pedido: p })
      case 'etiquetas':
        if (!imprimirEtiquetas(p.codigos.map((codigo, i) => ({ codigo, titulo: `Pedido nº ${p.numero}, volume ${i + 1} de ${p.volumes}`, detalhe: String(p.clienteNome) }))))
          setErro('O navegador bloqueou a janela de impressão. Libere pop-ups para este endereço e tente de novo.')
        return
      case 'foto':
        setFoto('')
        fotoDe.current = p.id
        setDialogo({ tipo: 'foto', pedido: p })
        clienteHttp
          .get<Blob>(`${caminho}/foto`, { responseType: 'blob' })
          .then(({ data }) => {
            if (fotoDe.current === p.id) setFoto(URL.createObjectURL(data))
          })
          .catch((falha) => {
            if (fotoDe.current !== p.id) return
            setDialogo(null)
            setErro(mensagemDeErroApi(falha, 'Não foi possível abrir a foto.'))
          })
    }
  }

  function fechar() {
    if (foto) URL.revokeObjectURL(foto)
    setFoto('')
    fotoDe.current = ''
    setDialogo(null)
  }

  function confirmarDialogo() {
    if (!dialogo) return
    const p = dialogo.pedido
    if (dialogo.tipo === 'agendar') {
      const problema = validarAgendamento(dataAg, horaAg)
      if (problema) return setErroAg(problema)
      setDialogo(null)
      return void executar(async () => {
        await clienteHttp.put(`/logistica/pedidos/${p.id}/agendamento`, { data: dataAg, hora: horaAg, periodo: periodoAg || null })
        return `Entrega do pedido nº ${nomeP(p)} combinada para ${dataBr(dataAg)}${horaAg ? ` às ${horaAg}` : periodoAg === 'manha' ? ' de manhã' : periodoAg === 'tarde' ? ' à tarde' : ''}. O sistema separa e põe na carga.`
      })
    }
    setDialogo(null)
    if (dialogo.tipo === 'saiu') {
      return void executar(async () => {
        const { data } = await clienteHttp.post<{ avisoNota: string | null }>(`/pedidos-venda/${p.id}/saida-estoque`, { entregadorId: entregadorId || null })
        return `Pedido nº ${nomeP(p)} saiu para entrega. Estoque baixado.${data.avisoNota ? ` ${data.avisoNota}` : ''}`
      })
    }
    if (dialogo.tipo === 'confirmar') {
      return void executar(async () => {
        await clienteHttp.post(`/logistica/pedidos/${p.id}/entregue`, { recebidoPor: recebidoPor.trim() })
        return `Entrega do pedido nº ${nomeP(p)} confirmada.`
      })
    }
  }

  const daAba = useMemo(() => (aba === 'cargas' ? [] : (pedidos ?? []).filter(DA_ABA[aba])), [aba, pedidos])
  const termo = busca.trim().toLowerCase()
  const lista = daAba.filter((p) => (!situacao || p.etapa === situacao) && (!termo || (/^\d+$/.test(termo) ? String(p.numero).startsWith(termo) : `${p.numero} ${p.clienteNome} ${p.endereco} ${p.comQuem}`.toLowerCase().includes(termo))))
  const contar = (a: Exclude<Aba, 'cargas'>) => (pedidos ?? []).filter((p) => p.etapa !== 'entregue' && DA_ABA[a](p)).length
  const vePainel = !!perfil && (perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === 'indicadores-separacao'))
  const alvo = dialogo?.pedido

  return (
    <div className="min-w-0 space-y-4">
      <TituloPagina subtitulo="O sistema separa, chama e monta as cargas sozinho. Use os botões só quando algo fugir do combinado.">Pedidos</TituloPagina>
      {mensagem ? <Aviso tipo="sucesso">{mensagem}</Aviso> : null}
      {erro ? <Aviso tipo="erro">{erro}</Aviso> : null}

      <Abas
        abaAtiva={aba}
        aoMudar={(id) => setAba(id as Aba)}
        abas={[
          { id: 'todos', rotulo: `Todos (${contar('todos')})` },
          { id: 'balcao', rotulo: `Balcão (${contar('balcao')})` },
          { id: 'entregas', rotulo: `Entregas (${contar('entregas')})` },
          { id: 'encomendas', rotulo: `Encomendas (${contar('encomendas')})` },
          { id: 'cargas', rotulo: 'Cargas' },
        ]}
      />

      {aba === 'cargas' ? (
        <CargasDoDia />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[12rem] flex-1">
              <CampoBuscaLista nomeCampo="busca-pedidos-logistica" rotulo="Buscar" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nº do pedido, cliente, endereço ou pessoa" />
            </div>
            <SelectPadrao rotulo="Situação" valor={situacao} aoMudar={setSituacao} opcoes={[{ value: '', label: 'Todas' }, ...SITUACOES.map((s) => ({ value: s, label: ROTULO_ETAPA[s] }))]} />
          </div>
          <div className="overflow-x-auto rounded-md border border-border bg-card">
            <table className="w-full min-w-[52rem] text-sm">
              <caption className="sr-only">Pedidos na logística</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50">
                  <Th>Pedido</Th>
                  <Th>Tipo</Th>
                  <Th>Situação</Th>
                  <Th>Com quem está</Th>
                  <Th className="text-right">Exceção</Th>
                </tr>
              </thead>
              <tbody>
                {!pedidos && !erro ? <LinhasCarregando colunas={5} /> : null}
                {pedidos && !lista.length ? <LinhaVazia colunas={5}>{termo || situacao ? 'Nenhum pedido com este filtro.' : 'Nenhum pedido aqui agora.'}</LinhaVazia> : null}
                {lista.map((p) => (
                  <tr key={p.id} className="border-b border-border align-top last:border-0">
                    <td className="px-2 py-3">
                      <span className="font-medium">
                        nº {p.numero} · {String(p.clienteNome)}
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        {p.quantidadeItens} item(ns) · {formatarMoeda(p.total)}
                      </span>
                      {p.modalidade === 'entregar' ? <span className="block text-xs text-muted-foreground">{p.endereco || 'Sem endereço no pedido'}</span> : null}
                    </td>
                    <td className="px-2 py-3">
                      {p.parte ? `Misto, parte ${p.parte.indice} de ${p.parte.de}: ${p.parte.rotulo}` : ROTULO_MODALIDADE[p.modalidade]}
                      {p.encomenda && p.modalidade !== 'encomenda' ? <span className="block text-xs text-muted-foreground">Era encomenda</span> : null}
                      {p.modalidade === 'entregar' ? (
                        <span className={cn('block text-xs', p.atrasada ? 'font-semibold text-destructive' : 'text-muted-foreground')}>
                          {quando(p) || 'Sem data combinada'}
                          {p.atrasada ? ' (atrasada)' : ''}
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-3">
                      <span className={cn('font-medium', COR_ETAPA[p.etapa])}>{ROTULO_ETAPA[p.etapa]}</span>
                      <span className="block text-xs text-muted-foreground">{p.detalhe}</span>
                      {p.etapa === 'separado' ? (
                        <span className="block text-xs text-muted-foreground">
                          {p.volumes} volume(s){p.areaExpedicao ? ` em ${p.areaExpedicao}` : ''}
                        </span>
                      ) : null}
                      {p.aviso ? <span className="block text-xs text-destructive">{p.aviso}</span> : null}
                    </td>
                    <td className="px-2 py-3 font-medium">{p.comQuem}</td>
                    <td className="px-2 py-3">
                      <div className="flex flex-wrap justify-end gap-2">
                        {p.acoes.map((a) =>
                          a === 'intervir' ? (
                            vePainel ? (
                              <Button key={a} asChild variant="outline" size="sm">
                                <Link href="/painel-logistica" aria-label={`Ver o pedido ${nomeP(p)} no Painel`}>
                                  {ROTULO_ACAO[a]}
                                </Link>
                              </Button>
                            ) : null
                          ) : (
                            <Button key={a} type="button" variant="outline" size="sm" disabled={ocupado} aria-label={`${ROTULO_ACAO[a]}: pedido ${nomeP(p)}`} onClick={() => agir(p, a)}>
                              {ROTULO_ACAO[a]}
                            </Button>
                          )
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {aba === 'entregas' || aba === 'todos' ? (
            <p className="text-xs text-muted-foreground">
              Equipe de entrega:{' '}
              {entregadores.length
                ? entregadores.map((c) => `${c.nome} (${c.livre ? 'livre' : !c.noTurno ? 'fora do turno' : 'ocupado'})`).join(', ')
                : 'nenhum cargo tem a função Entrega. Marque em Pessoas › Cargos › Acesso ao sistema.'}
            </p>
          ) : null}
          {aba === 'balcao' ? <CardPainelCliente /> : null}
        </>
      )}

      <Modal
        aberto={dialogo?.tipo === 'agendar'}
        aoFechar={fechar}
        titulo={alvo ? `Data da entrega: pedido nº ${nomeP(alvo)}` : 'Data da entrega'}
        descricao="A separação começa sozinha no horário definido nos parâmetros da logística."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={fechar}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmarDialogo}>
              Salvar a data
            </Button>
          </>
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {erroAg ? (
            <p className="text-sm text-destructive sm:col-span-2" role="alert">
              {erroAg}
            </p>
          ) : null}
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
        aberto={dialogo?.tipo === 'saiu'}
        aoFechar={fechar}
        titulo={alvo ? `Saída para entrega: pedido nº ${nomeP(alvo)}` : 'Saída para entrega'}
        descricao="Para um pedido que sai fora de uma carga. A saída baixa o estoque físico e emite a nota fiscal."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={fechar}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmarDialogo}>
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
                {c.nome} ({c.livre ? 'livre' : !c.noTurno ? 'fora do turno' : 'ocupado'})
              </option>
            ))}
          </select>
        </div>
      </Modal>

      <Modal
        aberto={dialogo?.tipo === 'confirmar'}
        aoFechar={fechar}
        titulo={alvo ? `Confirmar entrega: pedido nº ${nomeP(alvo)}` : 'Confirmar entrega'}
        descricao="O motorista registra no celular, com a foto. Use aqui só se o celular dele falhar."
        largura="md"
        rodape={
          <>
            <Button type="button" variant="outline" onClick={fechar}>
              Cancelar
            </Button>
            <Button type="button" onClick={confirmarDialogo}>
              Confirmar entrega
            </Button>
          </>
        }
      >
        <InputPadrao rotulo="Quem recebeu (se souber)" name="entrega-recebido-por" maxLength={80} value={recebidoPor} onChange={(e) => setRecebidoPor(e.target.value)} />
      </Modal>

      <Modal aberto={dialogo?.tipo === 'nao-entregue'} aoFechar={fechar} titulo={alvo ? `Não entregou: pedido nº ${nomeP(alvo)}` : 'Não entregou'} largura="md">
        {alvo && dialogo?.tipo === 'nao-entregue' ? (
          <FormularioNaoEntregue
            key={alvo.id}
            id={alvo.id}
            enviando={ocupado}
            aoCancelar={fechar}
            aoEnviar={(motivo, detalhe) => {
              setDialogo(null)
              void executar(async () => {
                await clienteHttp.post(`/cargas/entregas/${alvo.id}/nao-entregue`, { motivo, detalhe })
                return `Registrado. A mercadoria do pedido nº ${nomeP(alvo)} voltou para o estoque.`
              })
            }}
          />
        ) : null}
      </Modal>

      <Modal aberto={dialogo?.tipo === 'foto'} aoFechar={fechar} titulo={alvo ? `Foto da entrega: pedido nº ${nomeP(alvo)}` : 'Foto da entrega'} largura="xl">
        {foto ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={foto} alt={`Foto da entrega do pedido ${alvo ? nomeP(alvo) : ''}`} className="mx-auto max-h-[70vh] rounded-md" />
        ) : (
          <p className="text-sm text-muted-foreground">Abrindo a foto…</p>
        )}
      </Modal>
    </div>
  )
}

export default function PaginaEntregas() {
  return (
    <ProtegerRota chaveDaPagina="entregas">
      <Suspense>
        <Conteudo />
      </Suspense>
    </ProtegerRota>
  )
}
