/**
 * O que a Logística mostra para acompanhar (só leitura: quem faz o trabalho andar é o relógio e as
 * chamadas).
 *
 *   GET /painel-logistica           → { passos, excecoes, equipe }   (tela Painel)
 *   GET /painel-logistica/processo  → { linhas }                     (tela Indicadores)
 *   GET /logistica/pedidos          → { pedidos, entregadores }      (tela Pedidos)
 */
import { ATIVIDADES_DO_COLETOR, rotuloAtividade } from '@/lib/funcoes-logistica'
import { codigoDoVolume } from '@/lib/cargas'
import { diaBrasilia } from '@/lib/data-brasilia'
import { ehEncomenda, estaNoTurno, hojeLocal, modalidadeDoPedido, etapaDoPedido, type EtapaLogistica } from '@/lib/logistica'
import { MISSAO_ATIVA, calcularIndicadores, type MissaoRegistro } from '@/lib/missoes-separacao'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { avisoDeDescarregar, cargasDe, frotaDe, motoristasNaRua, nomeDaCarga, pedidosQueFaltamSeparar, volumesDoPedido } from '@/lib/servidor/cargas'
import { chamadaDe, chamadasParadas, encomendaComFrete, encomendasQueChegaram, pedidosAntigosParados } from '@/lib/servidor/chamadas-logistica'
import { trabalhoAtualDe } from '@/lib/servidor/convocacao'
import { itensQueSaem, produtoDoItem } from '@/lib/servidor/estoque'
import { ajustesInventarioPendentes, faltaDestino } from '@/lib/servidor/estoque-enderecos'
import { atividadesDaPessoa } from '@/lib/servidor/funcoes-logistica'
import { resumoPedido, situacaoDosColaboradores } from '@/lib/servidor/logistica'
import { entraNaChamada, ficouIndisponivel, missaoNaFilaDesde, pedidosDa, temSinalRecente, ultimoSinal } from '@/lib/servidor/missoes-separacao'
import { nomeDoPedido, pedidosDaLogistica } from '@/lib/servidor/partes-pedido'
import { parametrosLogisticaDe } from '@/lib/servidor/parametros-logistica'
import { tarefaLivreDe } from '@/lib/servidor/tarefas-livres'
import { indicadoresWms } from '@/lib/servidor/wms-operacoes'

const HORA_MS = 3_600_000
const REQ_PARADAS = ['pendente', 'disponivel', 'atribuida']
const REQ_ABERTAS = [...REQ_PARADAS, 'em_execucao', 'pausada']
const missoesDe = (banco: Banco) => colecao(banco, 'missoesSeparacao') as unknown as MissaoRegistro[]
const br = (data: string) => data.split('-').reverse().join('/')
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`

const notasParaContar = (banco: Banco) => colecao(banco, 'recebimentosCompra').filter((r) => r.status === 'conferencia' && !r.contagemOk)
const guardasAbertas = (banco: Banco) => colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'armazenagem' && REQ_ABERTAS.includes(String(r.status)))

const notaDesde = (r: Registro) => String(r.naFilaContagemDesde ?? r.liberadaParaContagemEm ?? r.updatedAt ?? r.createdAt ?? '')

/** Notas e guardas paradas além do alerta de Configurações › Logística › Recebimento e guarda. */
export function recebimentoParado(banco: Banco, agora = new Date()) {
  const p = parametrosLogisticaDe(banco)
  const passou = (desde: string, horas: number) => agora.getTime() - new Date(desde).getTime() > horas * HORA_MS
  return {
    notas: notasParaContar(banco).filter((r) => !r.contagemIniciadaEm && passou(notaDesde(r), p.alertaContagemHoras)),
    guardas: guardasAbertas(banco).filter((r) => REQ_PARADAS.includes(String(r.status)) && passou(String(r.createdAt), p.alertaGuardaHoras)),
  }
}

export type AcaoDaExcecao =
  | { tipo: 'escolher'; caminho: string; candidatos: { id: string; nome: string; online: boolean }[] }
  | { tipo: 'abrir'; rotulo: string; href: string }
export type ExcecaoDoPainel = { id: string; titulo: string; detalhe: string; desde: string | null; acao: AcaoDaExcecao }

function excecoesDe(banco: Banco, agora: Date): ExcecaoDoPainel[] {
  const p = parametrosLogisticaDe(banco)
  const hoje = hojeLocal(agora)
  const lista: ExcecaoDoPainel[] = []
  const abrir = (rotulo: string, href: string): AcaoDaExcecao => ({ tipo: 'abrir', rotulo, href })

  // 1. Ninguém aceitou.
  const separadores = situacaoDosColaboradores(banco, 'separacao')
  for (const m of missoesDe(banco)) {
    if (m.status !== 'aguardando') continue
    const desde = missaoNaFilaDesde(m)
    const minutos = Math.floor((agora.getTime() - new Date(desde).getTime()) / 60_000)
    if (minutos < p.avisarSupervisorMin) continue
    lista.push({
      id: `missao-${m.id}`,
      titulo: `Ninguém pegou a separação nº ${m.numero} (${pedidosDa(m).map((x) => (x.numero ? `pedido nº ${x.numero}` : 'sem pedido')).join(', ')})`,
      detalhe: `Esperando há ${minutos} min.`,
      desde,
      acao: { tipo: 'escolher', caminho: `/missoes-separacao/${m.id}/passar`, candidatos: separadores.map((x) => ({ id: x.id, nome: x.nome, online: entraNaChamada(banco, x.id, agora) && temSinalRecente(x.id, agora.getTime()) })) },
    })
  }
  for (const c of chamadasParadas(banco, agora)) {
    lista.push({ id: `chamada-${c.id}`, titulo: c.titulo, detalhe: `Ninguém aceitou. ${c.detalhe}`, desde: c.criadaEm, acao: { tipo: 'escolher', caminho: `/chamadas-logistica/${c.id}/escolher`, candidatos: c.candidatos } })
  }

  // 2. Decisão do supervisor.
  const pedidos = pedidosDaLogistica(banco)
  const requisicoes = colecao(banco, 'requisicoes')
  const faltas = new Map<string, number>()
  for (const r of requisicoes) if (r.tipoOperacao === 'separacao' && r.status === 'falta') faltas.set(String(r.pedidoVendaId), (faltas.get(String(r.pedidoVendaId)) ?? 0) + 1)
  for (const [id, n] of faltas) {
    const pedido = pedidos.find((x) => x.id === id)
    if (!pedido || ['cancelado', 'devolvido'].includes(etapaDoPedido(pedido))) continue
    lista.push({ id: `falta-${id}`, titulo: `Falta mercadoria no ${nomeDoPedido(pedido)}`, detalhe: `${String(pedido.clienteNome ?? '')}. ${plural(n, 'item não foi achado', 'itens não foram achados')}.`, desde: null, acao: abrir('Resolver falta', '#faltas') })
  }
  for (const m of missoesDe(banco)) {
    if (m.status !== 'concluida' || m.conferencia?.status !== 'divergente') continue
    lista.push({ id: `divergencia-${m.id}`, titulo: `A conferência da separação nº ${m.numero} não bateu`, detalhe: `Conferida por ${m.conferencia.conferenteNome ?? 'outra pessoa'}.`, desde: null, acao: abrir('Ver diferença', '#conferencias') })
  }
  const ajustes = ajustesInventarioPendentes(banco).length
  if (ajustes) lista.push({ id: 'inventario', titulo: `${plural(ajustes, 'contagem deu diferente', 'contagens deram diferentes')} do sistema`, detalhe: 'Aprove o ajuste do estoque ou mande contar de novo.', desde: null, acao: abrir('Decidir inventário', '/saldos-endereco/inventario') })

  // 3. Prazo estourado.
  for (const x of pedidos) {
    if (modalidadeDoPedido(x.prazoEntrega) !== 'entregar' || !['aguardando_separacao', 'em_separacao', 'separado'].includes(etapaDoPedido(x))) continue
    const data = (x.agendamento as { data?: string } | undefined)?.data
    if (!data || data >= hoje) continue
    lista.push({ id: `atrasada-${x.id}`, titulo: `Entrega atrasada: ${nomeDoPedido(x)}`, detalhe: `${String(x.clienteNome ?? '')}. Era para ${br(data)}.`, desde: null, acao: abrir('Reagendar', `/entregas?pedido=${encodeURIComponent(String(x.numero))}`) })
  }
  for (const c of cargasDe(banco)) {
    if (!['montada', 'carregando', 'carregada'].includes(c.status) || c.data > hoje) continue
    const nome = nomeDaCarga(banco, c)
    if (!c.veiculoId && frotaDe(banco).length) lista.push({ id: `carga-veiculo-${c.id}`, titulo: `Escolher o veículo da ${nome}`, detalhe: plural(c.paradas.length, 'entrega', 'entregas'), desde: null, acao: abrir('Abrir carga', '/entregas?aba=cargas') })
    const presos = pedidosQueFaltamSeparar(banco, c).filter((x) => faltas.has(String(x.id)) || etapaDoPedido(x) === 'aguardando_separacao')
    if (presos.length) lista.push({ id: `carga-presa-${c.id}`, titulo: `A ${nome} está parada`, detalhe: `Espera ${presos.map((x) => `o pedido nº ${x.numero}`).join(', ')}. Resolva a separação ou tire o pedido da carga.`, desde: null, acao: abrir('Abrir carga', '/entregas?aba=cargas') })
  }
  for (const c of cargasDe(banco)) {
    const vale = ['montada', 'carregando', 'carregada'].includes(c.status) || (c.status === 'cancelada' && !!c.encerradaEm && hojeLocal(new Date(c.encerradaEm)) === hoje)
    if (vale && c.descarregar?.length) lista.push({ id: `descarregar-${c.id}`, titulo: `Tirar mercadoria da ${nomeDaCarga(banco, c)}`, detalhe: avisoDeDescarregar(c), desde: null, acao: abrir('Abrir cargas', '/entregas?aba=cargas') })
  }
  const antigos = pedidosAntigosParados(banco)
  if (antigos.length) lista.push({ id: 'antigos', titulo: `${plural(antigos.length, 'pedido antigo parado', 'pedidos antigos parados')}`, detalhe: `${antigos.slice(0, 5).map((x) => `Nº ${x.numero}`).join(', ')}. São de antes das chamadas: registre a entrega ou marque a data.`, desde: null, acao: abrir('Ver pedidos', '/entregas') })
  const parado = recebimentoParado(banco, agora)
  if (parado.notas.length) lista.push({ id: 'notas-paradas', titulo: `${plural(parado.notas.length, 'nota esperando', 'notas esperando')} contagem há mais de ${p.alertaContagemHoras} h`, detalhe: parado.notas.slice(0, 3).map((r) => `NF ${r.numeroNota ?? ''}`).join(', '), desde: null, acao: abrir('Ver notas', '/contagens') })
  if (parado.guardas.length) lista.push({ id: 'guardas-paradas', titulo: `${plural(parado.guardas.length, 'mercadoria esperando', 'mercadorias esperando')} ser guardada há mais de ${p.alertaGuardaHoras} h`, detalhe: 'Veja quem pode guardar.', desde: null, acao: abrir('Ver guarda', '/guardar-mercadorias') })
  const semDestino = requisicoes.filter((r) => REQ_PARADAS.includes(String(r.status)) && !r.devolucaoId && faltaDestino(banco, r))
  if (semDestino.length) lista.push({ id: 'sem-destino', titulo: `${plural(semDestino.length, 'tarefa sem', 'tarefas sem')} endereço de destino`, detalhe: `Nº ${semDestino.slice(0, 5).map((r) => r.numero).join(', nº ')}. Ninguém é chamado até o destino ser preenchido.`, desde: null, acao: abrir('Preencher destino', semDestino.length === 1 ? `/requisicoes/${semDestino[0].id}` : '/requisicoes') })
  return lista
}

export type PessoaNoPainel = { id: string; nome: string; situacao: 'trabalhando' | 'chamado' | 'livre' | 'fora'; fazendo: string }

function equipeAgora(banco: Banco, agora: Date): PessoaNoPainel[] {
  const hoje = hojeLocal(agora)
  const pontos = colecao(banco, 'registrosPonto').filter((r) => r.data === hoje)
  const naRua = new Set(motoristasNaRua(banco))
  const ordem = ['trabalhando', 'chamado', 'livre', 'fora']
  return colecao(banco, 'funcionarios')
    .flatMap((f): PessoaNoPainel[] => {
      const id = String(f.id)
      if (f.ativo === false || (f.dataDesligamento && String(f.dataDesligamento) <= hoje) || !(f.acesso as { habilitado?: boolean } | undefined)?.habilitado) return []
      const atividades = atividadesDaPessoa(banco, id)
      if (!atividades.length) return []
      const pessoa = (situacao: PessoaNoPainel['situacao'], fazendo: string) => [{ id, nome: String(f.nome ?? ''), situacao, fazendo }]
      if (naRua.has(id)) {
        const c = cargasDe(banco).find((x) => x.status === 'na_rua' && x.motoristaId === id)!
        const feitas = c.paradas.filter((x) => x.status !== 'pendente').length
        return pessoa('trabalhando', `Na rua com a ${nomeDaCarga(banco, c)}: ${feitas} de ${plural(c.paradas.length, 'entrega', 'entregas')}`)
      }
      const chamada = chamadaDe(banco, id)
      if (chamada) return pessoa(chamada.status === 'aceita' ? 'trabalhando' : 'chamado', chamada.titulo)
      const atual = trabalhoAtualDe(banco, id)
      if (atual) {
        const chamado = atual.missao?.status === 'convocada' || atual.requisicao?.status === 'atribuida'
        return pessoa(chamado ? 'chamado' : 'trabalhando', atual.descricao.charAt(0).toUpperCase() + atual.descricao.slice(1))
      }
      const livre = tarefaLivreDe(banco, id)
      if (livre && livre.status !== 'pausada') return pessoa(livre.status === 'em_execucao' ? 'trabalhando' : 'chamado', `Tarefa livre: ${livre.oQueFazer}`)
      const batidas = pontos.find((r) => r.funcionarioId === id)?.batidas as string[] | undefined
      if (batidas?.length && !estaNoTurno(batidas)) return pessoa('fora', 'Fora do turno')
      if (ficouIndisponivel(banco, id)) return pessoa('fora', 'Ficou indisponível')
      const doColetor = atividades.some((a) => ATIVIDADES_DO_COLETOR.includes(a))
      if (doColetor && !entraNaChamada(banco, id, agora)) return pessoa('fora', 'Ainda não entrou na chamada')
      if (doColetor && !temSinalRecente(id, agora.getTime())) return pessoa('fora', ultimoSinal(id) == null ? 'Sem o sistema aberto' : 'Coletor sem sinal')
      return pessoa('livre', `Livre para: ${atividades.slice(0, 3).map(rotuloAtividade).join(', ')}`)
    })
    .sort((a, b) => ordem.indexOf(a.situacao) - ordem.indexOf(b.situacao) || a.nome.localeCompare(b.nome, 'pt-BR'))
}

export function painelDaLogistica(banco: Banco, agora = new Date()) {
  const passos = [
    { id: 'notas', rotulo: 'Notas a receber', quantidade: notasParaContar(banco).length, href: '/contagens', chave: 'contagens' },
    { id: 'guarda', rotulo: 'Tarefas de guarda', quantidade: guardasAbertas(banco).length, href: '/guardar-mercadorias', chave: 'guardar-mercadorias' },
    { id: 'separacao', rotulo: 'Pedidos em separação', quantidade: new Set(missoesDe(banco).filter((m) => MISSAO_ATIVA.includes(m.status)).flatMap((m) => pedidosDa(m).map((p) => p.id))).size, href: '/entregas?situacao=em_separacao', chave: 'entregas' },
    { id: 'prontos', rotulo: 'Pedidos prontos', quantidade: pedidosDaLogistica(banco).filter((p) => etapaDoPedido(p) === 'separado').length, href: '/entregas?situacao=separado', chave: 'entregas' },
    { id: 'encomendas', rotulo: 'Encomendas que chegaram', quantidade: encomendasQueChegaram(banco).length, href: '/entregas?aba=encomendas', chave: 'entregas' },
  ]
  return { passos, excecoes: excecoesDe(banco, agora), equipe: equipeAgora(banco, agora), agora: agora.toISOString() }
}

// ─── Indicadores do processo ─────────────────────────────────────────────────

export type LinhaDoProcesso = { etapa: string; medida: string; base: string; resultado: number | null; unidade: '%' | ' h'; meta: number; menorMelhor?: boolean }

/** Cada etapa contra a meta. As de tempo vêm dos parâmetros; as de acerto são as usuais de um depósito. */
export function processoDaLogistica(banco: Banco, agora = new Date()): { linhas: LinhaDoProcesso[] } {
  const w = indicadoresWms(banco, agora)
  const de = hojeLocal(new Date(agora.getTime() - 29 * 24 * HORA_MS))
  const s = calcularIndicadores(missoesDe(banco), { de, ate: hojeLocal(agora) })
  const conferidas = missoesDe(banco).filter((m) => ['aprovada', 'liberada_com_divergencia', 'divergente'].includes(String(m.conferencia?.status)) && String(m.concluidaEm ?? '') >= new Date(agora.getTime() - 30 * 24 * HORA_MS).toISOString())
  const semErro = conferidas.filter((m) => m.conferencia?.status === 'aprovada').length
  return {
    linhas: [
      { etapa: 'Recebimento', medida: 'Tempo médio da contagem até a prateleira', base: `${plural(w.guarda.concluidas30Dias, 'guarda', 'guardas')} em 30 dias`, resultado: w.guarda.tempoMedioHoras, unidade: ' h', meta: parametrosLogisticaDe(banco).alertaGuardaHoras, menorMelhor: true },
      { etapa: 'Separação', medida: 'Dentro do tempo esperado', base: `${plural(s.missoes, 'separação', 'separações')} em 30 dias`, resultado: s.noPrazoPct, unidade: '%', meta: 90 },
      { etapa: 'Conferência', medida: 'Sem nenhuma diferença', base: `${plural(conferidas.length, 'conferência', 'conferências')} em 30 dias`, resultado: conferidas.length ? Math.round((semErro / conferidas.length) * 1000) / 10 : null, unidade: '%', meta: 98 },
      { etapa: 'Entrega', medida: 'Entregue até a data combinada', base: `${plural(w.entregasNoPrazo.entregas, 'entrega', 'entregas')} em 30 dias`, resultado: w.entregasNoPrazo.percentual, unidade: '%', meta: 95 },
      { etapa: 'Estoque', medida: 'Contagens que bateram com o sistema', base: `${plural(w.acuraciaInventario.contagens, 'contagem', 'contagens')} em 90 dias`, resultado: w.acuraciaInventario.percentual, unidade: '%', meta: 98 },
    ],
  }
}

// ─── Pedidos: com quem está cada um ──────────────────────────────────────────

export type AcaoDoPedido = 'separar' | 'cliente-chegou' | 'agendar' | 'reagendar' | 'intervir' | 'chamar-painel' | 'entregar-balcao' | 'saiu' | 'confirmar-entrega' | 'nao-entregue' | 'etiquetas' | 'foto'

export function pedidosDaTela(banco: Banco, agora = new Date()) {
  const p = parametrosLogisticaDe(banco)
  const hoje = hojeLocal(agora)
  const chegaram = new Set(encomendasQueChegaram(banco).map((x) => x.id))
  const missoes = missoesDe(banco)
  const nomes = new Map(colecao(banco, 'funcionarios').map((f) => [String(f.id), String(f.nome ?? '')]))
  const chamadas = colecao(banco, 'chamadasLogistica').filter((c) => c.status !== 'encerrada')
  const cargas = cargasDe(banco).filter((c) => !['encerrada', 'cancelada'].includes(c.status))
  const emFalta = new Set(colecao(banco, 'requisicoes').filter((r) => r.tipoOperacao === 'separacao' && r.status === 'falta').map((r) => String(r.pedidoVendaId)))

  const lista = pedidosDaLogistica(banco).flatMap((x) => {
    const etapa = etapaDoPedido(x)
    if (['aguardando_pagamento', 'cancelado', 'devolvido'].includes(etapa)) return []
    const entrega = (x.entrega ?? {}) as { entregueEm?: string; recebidoPor?: string; fotoId?: string; entregadorNome?: string }
    if (etapa === 'entregue' && (!entrega.entregueEm || diaBrasilia(entrega.entregueEm) !== hoje)) return []
    const r = resumoPedido(banco, x)
    const id = String(x.id)
    const vendedor = nomes.get(String(x.vendedorId ?? '')) || 'Vendedor'
    const chamado = chamadas.find((c) => c.refId === id && c.pessoaId)?.pessoaNome as string | undefined
    const carga = cargas.find((c) => c.paradas.some((y) => y.pedidoId === id))
    const missao = missoes.filter((m) => m.status !== 'cancelada' && pedidosDa(m).some((y) => y.id === id)).at(-1)
    const data = r.agendamento?.data
    const situacao = descrever(etapa)

    function descrever(e: EtapaLogistica): { comQuem: string; detalhe: string; acoes: AcaoDoPedido[] } {
      if (e === 'aguardando_separacao') {
        if (ehEncomenda(x.prazoEntrega)) {
          if (!chegaram.has(x.id)) {
            const semControle = itensQueSaem(banco, x).some((i) => produtoDoItem(banco, i)?.controlaEstoque === false)
            return semControle
              ? { comQuem: 'Aguardando a mercadoria', detalhe: 'Produto sem controle de estoque: o sistema não vê a chegada.', acoes: ['cliente-chegou'] }
              : { comQuem: 'Aguardando a mercadoria', detalhe: 'A compra é com o setor de Compras.', acoes: [] }
          }
          if (encomendaComFrete(x)) return { comQuem: chamado ?? vendedor, detalhe: 'Chegou. Falta combinar a entrega com o cliente.', acoes: ['agendar'] }
          return x.clienteAvisadoEm ? { comQuem: 'Cliente', detalhe: 'Avisado, ainda não veio buscar.', acoes: ['cliente-chegou'] } : { comQuem: chamado ?? vendedor, detalhe: 'Chegou. Falta avisar o cliente.', acoes: ['cliente-chegou'] }
        }
        if (r.modalidade === 'a_retirar') return { comQuem: 'Cliente', detalhe: x.retirarAte ? `Pode retirar até ${br(String(x.retirarAte))}.` : 'Separa quando o cliente chegar.', acoes: ['cliente-chegou'] }
        if (r.modalidade === 'entregar') {
          if (!data) return { comQuem: chamado ?? vendedor, detalhe: 'Falta combinar a data da entrega.', acoes: ['agendar', 'separar'] }
          return { comQuem: 'Sistema', detalhe: data > hoje ? `Separa ${p.inicioEntrega === 'dia_antes' ? 'na véspera' : 'no dia'}, às ${p.horaEntrega}.` : 'Entra na separação sozinho.', acoes: ['reagendar', 'separar'] }
        }
        return { comQuem: 'Sistema', detalhe: 'Esperando para separar.', acoes: ['separar'] }
      }
      if (e === 'em_separacao') {
        const acoes: AcaoDoPedido[] = ['intervir']
        if (r.modalidade === 'entregar') acoes.push('reagendar')
        else if (r.modalidade !== 'no_ato' && !x.retiradaSolicitadaEm) acoes.push('cliente-chegou')
        if (emFalta.has(id)) return { comQuem: 'Supervisor', detalhe: 'Falta mercadoria: espera uma decisão.', acoes }
        const conferencia = missao?.status === 'concluida' ? missao.conferencia : null
        if (conferencia?.status === 'divergente') return { comQuem: 'Supervisor', detalhe: 'A conferência não bateu.', acoes }
        if (conferencia) return { comQuem: conferencia.conferenteNome ?? (chamadas.find((c) => c.chave === `conferencia:${missao!.id}`)?.pessoaNome as string | null) ?? 'Esperando conferente', detalhe: 'Separado, em conferência.', acoes }
        const quem = r.separacao.responsaveis.join(', ')
        return { comQuem: quem || 'Esperando alguém livre', detalhe: `${r.separacao.concluidas} de ${plural(r.separacao.total, 'item separado', 'itens separados')}.`, acoes }
      }
      if (e === 'separado') {
        if (r.modalidade === 'entregar') {
          const acoes: AcaoDoPedido[] = [data ? 'reagendar' : 'agendar', 'saiu', 'etiquetas']
          if (!data) return { comQuem: chamado ?? vendedor, detalhe: 'Falta combinar a data da entrega.', acoes }
          if (carga) return { comQuem: carga.status === 'carregada' ? carga.motoristaNome ?? 'Esperando motorista' : carga.carregadorNome ?? `Carga nº ${carga.numero}`, detalhe: `Na carga nº ${carga.numero}.`, acoes }
          return { comQuem: 'Sistema', detalhe: 'Entra na próxima carga.', acoes }
        }
        const esperando = r.modalidade === 'no_ato' || !!x.retiradaSolicitadaEm
        return esperando
          ? { comQuem: chamado ?? 'Esperando atendente', detalhe: 'O cliente está no balcão.', acoes: ['entregar-balcao', 'chamar-painel'] }
          : { comQuem: 'Cliente', detalhe: 'Pronto, esperando o cliente.', acoes: ['cliente-chegou', 'entregar-balcao'] }
      }
      if (e === 'saiu_para_entrega') return { comQuem: entrega.entregadorNome ?? 'Entregador não informado', detalhe: 'Na rua.', acoes: ['confirmar-entrega', 'nao-entregue'] }
      return { comQuem: entrega.recebidoPor ? `Recebido por ${entrega.recebidoPor}` : '—', detalhe: 'Concluído hoje.', acoes: entrega.fotoId ? ['foto'] : [] }
    }
    if (r.faltaSeparar) situacao.acoes = ['separar', ...situacao.acoes]
    const parte = x.pedidoPaiId ? Number(x.parteIndice) || null : null
    return [
      {
        ...r,
        ...situacao,
        encomenda: ehEncomenda(x.prazoEntrega) || !!x.eraEncomenda,
        atrasada: r.modalidade === 'entregar' && !!data && data < hoje && ['aguardando_separacao', 'em_separacao', 'separado'].includes(etapa),
        volumes: volumesDoPedido(x),
        codigos: Array.from({ length: volumesDoPedido(x) }, (_, i) => codigoDoVolume(x.numero, parte, i + 1)),
        areaExpedicao: (x.separacao as { areaExpedicao?: string } | undefined)?.areaExpedicao ?? null,
        chamadoNoPainelEm: (x.chamadaPainel as { em?: string } | undefined)?.em ?? null,
      },
    ]
  })
  const peso: Record<string, number> = { separado: 0, em_separacao: 1, saiu_para_entrega: 2, aguardando_separacao: 3, entregue: 4 }
  lista.sort((a, b) => Number(b.atrasada) - Number(a.atrasada) || (peso[a.etapa] ?? 9) - (peso[b.etapa] ?? 9) || String(a.agendamento?.data ?? '9').localeCompare(String(b.agendamento?.data ?? '9')) || Number(a.numero) - Number(b.numero))
  return { pedidos: lista, entregadores: situacaoDosColaboradores(banco, 'entrega') }
}
export type PedidoNaTela = ReturnType<typeof pedidosDaTela>['pedidos'][number]
