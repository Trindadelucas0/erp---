/**
 * Notas Fiscais na API local (geradas no sistema; envio à SEFAZ em lib/servidor/emissao-focus.ts).
 *
 *   GET    /notas-fiscais                         → lista
 *   POST   /notas-fiscais/de-pedido              → gera a nota de um pedido de venda { pedidoId }
 *   POST   /notas-fiscais/manual                 → nota avulsa { natureza, destinatario, itens, valorFrete?, informacoesComplementares? }
 *   POST   /notas-fiscais/:id/cancelar           → { motivo } (autorizada: cancela na SEFAZ antes)
 *   POST   /notas-fiscais/:id/transmitir         → envia à SEFAZ (Focus NFe, homologação)
 *   POST   /notas-fiscais/:id/consultar          → atualiza a situação na SEFAZ
 *   GET    /notas-fiscais/config | PUT           → alíquota interna de ICMS e série
 *   GET    /notas-fiscais/apuracao?competencia=  → apuração do mês (Lucro Real)
 *   PUT    /notas-fiscais/apuracao/:competencia  → salva os créditos/lucro informados do mês
 */
import { alterarBanco, colecao, lerBanco, novoId, proximoNumero, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { impedimentoDaNotaDeVenda } from '@/lib/logistica'
import { ehParteDePedido, ehPedidoDividido } from '@/lib/pedido-dividido'
import { acharPedidoDaLogistica, idDoPedidoDeVenda, nomeDoPedido } from '@/lib/servidor/partes-pedido'
import { ncmsAtivos, parametrosPorNcm } from '@/lib/servidor/ncms'
import {
  CONFIG_FISCAL_PADRAO,
  CREDITOS_VAZIOS,
  apurarLucroReal,
  calcularNota,
  naturezaPorCodigo,
  validarMotivoCancelamento,
  validarNota,
  type ConfigFiscal,
  type CreditosInformados,
  type ItemEntradaNota,
  type NaturezaOperacao,
  type NotaFiscal,
  type ParticipanteNota,
} from '@/lib/notas-fiscais'
import type { DevolucaoVenda } from '@/lib/devolucoes'
import { devolucaoDeCompraCancelada, impedimentoDeCancelarDevolucao } from '@/lib/servidor/devolucao-compra-cancelada'
import { acharProdutoDoItem, itensQueSaem } from '@/lib/servidor/estoque'
import { cancelarNaSefaz, consultarNota, estaEmEnvio, focusConfigurada, marcarParaEnvio, transmitirNota } from '@/lib/servidor/emissao-focus'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

function hojeLocal(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export function configFiscal(banco: Banco): ConfigFiscal {
  return { ...CONFIG_FISCAL_PADRAO, ...((banco.configFiscal as Partial<ConfigFiscal>) ?? {}) }
}

function notas(banco: Banco): NotaFiscal[] {
  return colecao(banco, 'notasFiscais') as unknown as NotaFiscal[]
}

function emitenteDoBanco(banco: Banco): ParticipanteNota | null {
  const e = colecao(banco, 'empresas').find((x) => x.active !== false)
  if (!e) return null
  return {
    nome: String(e.name ?? ''),
    documento: String(e.cnpj ?? ''),
    uf: String(e.estado ?? ''),
    cidade: String(e.cidade ?? ''),
    endereco: [e.logradouro, e.numero, e.bairro].filter(Boolean).join(', '),
    ie: e.inscricaoEstadual ? String(e.inscricaoEstadual) : undefined,
  }
}

const texto = (v: unknown) => (v === null || v === undefined ? '' : String(v))

function participanteDoCliente(c: Registro): ParticipanteNota {
  return {
    nome: String(c.nome ?? c.razaoSocial ?? ''),
    documento: String(c.cnpj ?? c.cpf ?? ''),
    ie: c.ie ? String(c.ie) : undefined,
    uf: String(c.estado ?? c.uf ?? ''),
    cidade: String(c.cidade ?? ''),
    endereco: [c.logradouro, c.numero, c.bairro].filter(Boolean).join(', '),
    logradouro: texto(c.logradouro),
    numero: texto(c.numero),
    complemento: texto(c.complemento),
    bairro: texto(c.bairro),
    cep: texto(c.cep),
    codigoMunicipio: texto(c.codigoIbge ?? c.codigoMunicipio),
    indicadorIe: texto(c.indicadorIe),
    email: texto(c.email),
    telefone: texto(c.telefone ?? c.celular),
  }
}

/** Número da nota na série: nunca repete (numeração fiscal), mesmo se uma nota for excluída. */
function proximoNumeroNota(banco: Banco, serie: string, reservar = true): number {
  return proximoNumero(banco, `notasFiscais:${serie}`, notas(banco).filter((n) => n.serie === serie) as unknown as Registro[], reservar)
}

function criarNota(
  banco: Banco,
  dados: {
    natureza: NaturezaOperacao
    emitente: ParticipanteNota
    destinatario: ParticipanteNota
    itens: ItemEntradaNota[]
    valorFrete?: number
    origem: 'pedido' | 'manual'
    pedidoId?: string | null
    pedidoNumero?: string | null
    informacoesComplementares?: string
    geradaPor: string
    chaveReferenciada?: string | null
  }
): NotaFiscal {
  const config = configFiscal(banco)
  const calculo = calcularNota({ ...dados, config, ncms: parametrosPorNcm(banco) })
  const nota: NotaFiscal = {
    id: novoId(),
    numero: proximoNumeroNota(banco, config.serie),
    serie: config.serie,
    tipo: dados.natureza.tipo,
    origem: dados.origem,
    pedidoId: dados.pedidoId ?? null,
    pedidoNumero: dados.pedidoNumero ?? null,
    dataEmissao: hojeLocal(),
    natureza: dados.natureza.codigo,
    naturezaRotulo: dados.natureza.rotulo,
    cfop: calculo.cfop,
    emitente: dados.emitente,
    destinatario: dados.destinatario,
    itens: calculo.itens,
    freteIcms: calculo.freteIcms,
    totais: calculo.totais,
    informacoesComplementares: dados.informacoesComplementares?.trim() ?? '',
    status: 'gerada',
    geradaPor: dados.geradaPor,
    createdAt: new Date().toISOString(),
    chaveReferenciada: dados.chaveReferenciada ?? null,
  }
  marcarParaEnvio(banco, nota)
  notas(banco).push(nota)
  return nota
}

const numero = (v: unknown) => Number(String(v ?? '').replace(',', '.')) || 0

/** Nota de saída (venda) de um pedido de venda; devolve a nota ou o motivo de não ter gerado. */
export function gerarNotaDoPedido(
  banco: Banco,
  pedido: Registro,
  geradaPor: string
): { nota: NotaFiscal } | { aviso: string; status?: number } {
  // Pedido com mais de um tipo de entrega: uma nota por parte, todas ligadas ao mesmo pedido de venda.
  const parteId = ehParteDePedido(pedido) ? String(pedido.id) : null
  const pedidoId = idDoPedidoDeVenda(pedido)
  if (ehPedidoDividido(pedido)) {
    return { aviso: `O pedido nº ${pedido.numero} tem mais de um tipo de entrega: a nota de cada parte sai no pagamento (no ato) ou na saída do estoque dela.`, status: 409 }
  }
  const principal = parteId ? colecao(banco, 'pedidosVenda').find((p) => p.id === pedidoId) : undefined
  const impedimento = (principal && impedimentoDaNotaDeVenda(principal)) || impedimentoDaNotaDeVenda(pedido)
  if (impedimento) return { aviso: `O ${nomeDoPedido(pedido)} ${impedimento}: não dá para gerar a nota de venda.`, status: 409 }
  const jaTem = notas(banco).find((n) => n.pedidoId === pedidoId && (n.parteId ?? null) === parteId && n.status === 'gerada' && n.tipo === 'saida')
  if (jaTem) return { aviso: `O ${nomeDoPedido(pedido)} já tem a nota nº ${jaTem.numero}. Cancele-a para gerar outra.`, status: 409 }
  const emitente = emitenteDoBanco(banco)
  if (!emitente) return { aviso: 'Cadastre a empresa emitente em Cadastros › Empresas.' }
  const cliente = colecao(banco, 'clientes').find((c) => c.id === pedido.clienteId)
  if (!cliente) return { aviso: `O pedido nº ${pedido.numero} não tem cliente cadastrado (${pedido.clienteNome}). Use “Gerar nota manual”.` }
  const produtos = colecao(banco, 'produtos')
  // Só o que sai: devolução feita antes da saída não entra na nota.
  const itens: ItemEntradaNota[] = itensQueSaem(banco, pedido).map((i) => {
    const produto = acharProdutoDoItem(produtos, i)
    return {
      produtoId: (produto?.id as string) ?? null,
      codigo: String(i.codigo ?? ''),
      descricao: String(i.descricao ?? produto?.nomeVenda ?? ''),
      ncm: String(produto?.ncm ?? i.ncm ?? ''),
      origem: String(produto?.codigoOrigem ?? '0'),
      unidade: String(i.unidade ?? produto?.unidade ?? 'UN'),
      quantidade: Number(i.quantidade) || 0,
      valorUnitario: Number(i.precoUnitario) || 0,
      valorTotal: Number(i.total) || undefined,
    }
  })
  const destinatario = participanteDoCliente(cliente)
  const natureza = naturezaPorCodigo('venda')!
  const erros = validarNota({ natureza, destinatario, itens, ncmsCadastrados: ncmsAtivos(banco) })
  if (erros.length) return { aviso: `Não deu para gerar a nota do pedido nº ${pedido.numero}: ${erros.join(' ')}` }
  const nota = criarNota(banco, {
    natureza,
    emitente,
    destinatario,
    itens,
    valorFrete: Number(pedido.valorFrete) || 0,
    origem: 'pedido',
    pedidoId,
    pedidoNumero: String(pedido.numero),
    informacoesComplementares: [
      parteId ? `Pedido de venda nº ${pedido.numero} (${pedido.parteRotulo}, parte ${pedido.parteIndice} de ${pedido.parteDe}).` : `Pedido de venda nº ${pedido.numero}.`,
      String(pedido.informacaoComplementarNf ?? '').trim(),
    ]
      .filter(Boolean)
      .join(' '),
    geradaPor,
  })
  if (parteId) {
    nota.parteId = parteId
    nota.parteRotulo = String(pedido.parteRotulo ?? '')
  }
  pedido.notaFiscal = { id: nota.id, numero: nota.numero }
  return { nota }
}

/**
 * Nota de entrada da devolução de venda (CFOP 1202/2202): itens devolvidos pelo valor pago
 * e o frete, se devolvido. Entra como crédito de ICMS/PIS/COFINS na apuração.
 * Devolve a nota ou o motivo de não ter gerado (a devolução vale mesmo assim).
 */
export function gerarNotaDeDevolucao(
  banco: Banco,
  devolucao: DevolucaoVenda,
  geradaPor: string
): { nota: NotaFiscal } | { aviso: string } {
  const emitente = emitenteDoBanco(banco)
  if (!emitente) return { aviso: 'Nota de entrada não gerada: cadastre a empresa emitente.' }
  const cliente = colecao(banco, 'clientes').find((c) => c.id === devolucao.clienteId)
  if (!cliente) return { aviso: `Nota de entrada não gerada: ${devolucao.clienteNome} não tem cadastro de cliente. Gere em Notas Fiscais › Gerar nota manual.` }
  const produtos = colecao(banco, 'produtos')
  const itens: ItemEntradaNota[] = devolucao.itens.map((i) => {
    const produto = acharProdutoDoItem(produtos, i)
    return {
      produtoId: (produto?.id as string) ?? null,
      codigo: i.codigo,
      descricao: i.descricao,
      ncm: String(produto?.ncm ?? ''),
      origem: String(produto?.codigoOrigem ?? '0'),
      unidade: i.unidade || 'UN',
      quantidade: i.quantidade,
      valorUnitario: i.valorUnitario,
      valorTotal: i.total,
    }
  })
  const natureza = naturezaPorCodigo('devolucao-venda')!
  const destinatario = participanteDoCliente(cliente)
  // Devolução só de frete (sem itens) não tem mercadoria: não há nota de produto.
  if (!itens.length) return { aviso: 'Devolução só de frete: não há nota de entrada de mercadoria.' }
  const erros = validarNota({ natureza, destinatario, itens, ncmsCadastrados: ncmsAtivos(banco) })
  if (erros.length) return { aviso: `Nota de entrada não gerada: ${erros.join(' ')} Gere em Notas Fiscais › Gerar nota manual.` }
  // Pedido com mais de um tipo de entrega: a devolução é de uma parte, e a nota de origem é a dela.
  const doPedido = notas(banco).find(
    (n) => n.pedidoId === devolucao.pedidoId && (!devolucao.parteId || n.parteId === devolucao.parteId) && n.status === 'gerada' && n.tipo === 'saida'
  )
  const nota = criarNota(banco, {
    natureza,
    emitente,
    destinatario,
    itens,
    valorFrete: devolucao.valorFrete,
    origem: 'manual',
    pedidoId: null,
    pedidoNumero: devolucao.pedidoNumero,
    informacoesComplementares: `Devolução nº ${devolucao.numero} do pedido de venda nº ${devolucao.pedidoNumero}${
      doPedido ? `, referente à NF nº ${doPedido.numero}` : ''
    }.`,
    geradaPor,
  })
  nota.devolucaoId = devolucao.id
  return { nota }
}

/**
 * Nota de saída da devolução de compra (CFOP 5202/6202) para o fornecedor, referenciando a
 * nota de compra. Usada no recebimento quando veio menos mercadoria do que a nota diz.
 */
export function gerarNotaDevolucaoCompra(
  banco: Banco,
  dados: { fornecedor: Registro; nomeNaNota: string; itens: ItemEntradaNota[]; chaveReferenciada: string; informacoes: string; geradaPor: string }
): { nota: NotaFiscal } | { aviso: string } {
  const emitente = emitenteDoBanco(banco)
  if (!emitente) return { aviso: 'cadastre a empresa emitente em Cadastros › Empresas.' }
  const destinatario = participanteDoCliente(dados.fornecedor)
  if (!destinatario.nome.trim()) destinatario.nome = String(dados.nomeNaNota || dados.fornecedor.nomeFantasia || '')
  const natureza = naturezaPorCodigo('devolucao-compra')!
  const erros = validarNota({ natureza, destinatario, itens: dados.itens, ncmsCadastrados: ncmsAtivos(banco) })
  if (erros.length) return { aviso: erros.join(' ') }
  const nota = criarNota(banco, {
    natureza,
    emitente,
    destinatario,
    itens: dados.itens,
    origem: 'manual',
    informacoesComplementares: dados.informacoes,
    geradaPor: dados.geradaPor,
    chaveReferenciada: dados.chaveReferenciada,
  })
  return { nota }
}

export async function tratarNotasFiscais(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  params: URLSearchParams,
  usuario: Registro,
  /** Pode "Transmitir a nota à Sefaz"? Sem isso, a nota gerada na tela espera quem pode. */
  podeTransmitir = true
): Promise<Resposta | null> {
  if (segmentos[0] !== 'notas-fiscais') return null
  const [, id, acao] = segmentos
  const quem = String(usuario.nome ?? usuario.name ?? '')

  if (id === 'config') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const config = configFiscal(banco)
      return { corpo: { config, proximoNumero: proximoNumeroNota(banco, config.serie, false), focusConfigurada: focusConfigurada(banco), ambiente: 'homologacao' } }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const aliq = numero(corpo.aliquotaIcmsInterna)
      if (!(aliq > 0 && aliq <= 40)) return falha('Alíquota interna de ICMS deve ficar entre 0 e 40%.')
      const serie = String(corpo.serie ?? '').trim() || '1'
      if (!/^\d{1,3}$/.test(serie)) return falha('Série deve ter de 1 a 3 dígitos.')
      const pedido = corpo.proximoNumero === undefined || corpo.proximoNumero === '' ? null : Number(corpo.proximoNumero)
      if (pedido !== null && !(Number.isInteger(pedido) && pedido >= 1 && pedido <= 999999999)) {
        return falha('Próximo número da nota deve ser um número inteiro de 1 a 999.999.999.')
      }
      const config: ConfigFiscal = { aliquotaIcmsInterna: aliq, serie }
      const r = await alterarBanco((b): Resposta => {
        const atual = proximoNumeroNota(b, serie, false)
        if (pedido !== null && pedido < atual) {
          return falha(`O próximo número da série ${serie} já é ${atual}. Número de nota não pode voltar (pode estar usado na SEFAZ).`)
        }
        b.configFiscal = config
        if (pedido !== null && pedido > atual) {
          const contadores = (b.contadores as Record<string, number> | undefined) ?? {}
          contadores[`notasFiscais:${serie}`] = pedido - 1
          b.contadores = contadores
        }
        return { corpo: { config, proximoNumero: pedido ?? atual } }
      })
      return r
    }
    return falha('Método não suportado.', 405)
  }

  if (id === 'apuracao') {
    const competencia = String((metodo === 'GET' ? params.get('competencia') : acao) ?? '')
    if (!/^\d{4}-\d{2}$/.test(competencia)) return falha('Informe o mês da apuração (AAAA-MM).')
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const salvos = ((banco.apuracoesImpostos as Record<string, CreditosInformados> | undefined) ?? {})[competencia]
      const creditos = { ...CREDITOS_VAZIOS, ...(salvos ?? {}) }
      return { corpo: { creditos, salvo: !!salvos, apuracao: apurarLucroReal(notas(banco), competencia, creditos) } }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const creditos: CreditosInformados = {
        icmsCompras: Math.max(0, numero(corpo.icmsCompras)),
        baseCreditoPisCofinsCompras: Math.max(0, numero(corpo.baseCreditoPisCofinsCompras)),
        saldoCredorIcmsAnterior: Math.max(0, numero(corpo.saldoCredorIcmsAnterior)),
        lucroRealPeriodo: numero(corpo.lucroRealPeriodo),
      }
      const apuracao = await alterarBanco((b) => {
        const todas = ((b.apuracoesImpostos as Record<string, CreditosInformados> | undefined) ?? {})
        todas[competencia] = creditos
        b.apuracoesImpostos = todas
        return apurarLucroReal(notas(b), competencia, creditos)
      })
      return { corpo: { creditos, salvo: true, apuracao } }
    }
    return falha('Método não suportado.', 405)
  }

  if (metodo === 'GET') {
    const banco = await lerBanco()
    if (id) {
      const nota = notas(banco).find((n) => n.id === id)
      return nota ? { corpo: { nota } } : falha('Nota não encontrada.', 404)
    }
    const lista = [...notas(banco)].sort((a, b) => b.numero - a.numero)
    return { corpo: { notas: lista, total: lista.length } }
  }

  if (metodo === 'POST' && id === 'de-pedido') {
    const pedidoId = String(corpo.pedidoId ?? '')
    const gerada = await alterarBanco((banco): Resposta => {
      // Aceita o pedido ou uma parte dele (pedido com mais de um tipo de entrega).
      const pedido = colecao(banco, 'pedidosVenda').find((p) => p.id === pedidoId) ?? acharPedidoDaLogistica(banco, pedidoId)
      if (!pedido) return falha('Pedido de venda não encontrado.', 404)
      const r = gerarNotaDoPedido(banco, pedido, quem)
      if ('nota' in r && !podeTransmitir) segurarEnvio(r.nota)
      return 'nota' in r ? { corpo: { nota: r.nota }, status: 201 } : falha(r.aviso, r.status ?? 400)
    })
    return comTransmissao(gerada, podeTransmitir)
  }

  if (metodo === 'POST' && id === 'manual') {
    const natureza = naturezaPorCodigo(String(corpo.natureza ?? ''))
    const d = (corpo.destinatario ?? {}) as Partial<ParticipanteNota>
    const destinatario: ParticipanteNota = {
      nome: String(d.nome ?? ''),
      documento: String(d.documento ?? ''),
      ie: d.ie ? String(d.ie) : undefined,
      uf: String(d.uf ?? '').toUpperCase(),
      cidade: String(d.cidade ?? ''),
      logradouro: String(d.logradouro ?? ''),
      numero: String(d.numero ?? ''),
      complemento: String(d.complemento ?? ''),
      bairro: String(d.bairro ?? ''),
      cep: String(d.cep ?? ''),
      codigoMunicipio: String(d.codigoMunicipio ?? '').replace(/\D/g, ''),
      indicadorIe: ['1', '2', '9'].includes(String(d.indicadorIe ?? '')) ? String(d.indicadorIe) : '',
      email: String(d.email ?? ''),
      telefone: String(d.telefone ?? ''),
      endereco:
        String(d.endereco ?? '').trim() || [d.logradouro, d.numero, d.bairro].map((v) => String(v ?? '').trim()).filter(Boolean).join(', '),
    }
    const chaveReferenciada = String(corpo.chaveReferenciada ?? '').replace(/\D/g, '')
    if (chaveReferenciada && chaveReferenciada.length !== 44) return falha('A chave da nota referenciada deve ter 44 dígitos.')
    const itens: ItemEntradaNota[] = (Array.isArray(corpo.itens) ? (corpo.itens as Partial<ItemEntradaNota>[]) : []).map((i) => ({
      produtoId: i.produtoId ?? null,
      codigo: String(i.codigo ?? ''),
      descricao: String(i.descricao ?? ''),
      ncm: String(i.ncm ?? '').replace(/\D/g, ''),
      origem: String(i.origem ?? '0'),
      unidade: String(i.unidade ?? 'UN'),
      quantidade: numero(i.quantidade),
      valorUnitario: numero(i.valorUnitario),
    }))
    const erros = validarNota({ natureza, destinatario, itens, ncmsCadastrados: ncmsAtivos(await lerBanco()) })
    if (erros.length) return falha(erros[0])
    const gerada = await alterarBanco((banco): Resposta => {
      const emitente = emitenteDoBanco(banco)
      if (!emitente) return falha('Cadastre a empresa emitente em Cadastros › Empresas.')
      const nota = criarNota(banco, {
        natureza: natureza!,
        emitente,
        destinatario,
        itens,
        valorFrete: Math.max(0, numero(corpo.valorFrete)),
        origem: 'manual',
        informacoesComplementares: String(corpo.informacoesComplementares ?? ''),
        geradaPor: quem,
        chaveReferenciada: chaveReferenciada || null,
      })
      if (!podeTransmitir) segurarEnvio(nota)
      return { corpo: { nota }, status: 201 }
    })
    return comTransmissao(gerada, podeTransmitir)
  }

  if (metodo === 'POST' && id && acao === 'transmitir') {
    const r = await transmitirNota(id)
    if (!r.nota) return falha(r.mensagem, 404)
    return { corpo: { nota: r.nota, transmissao: { ok: r.ok, mensagem: r.mensagem } } }
  }

  if (metodo === 'POST' && id && acao === 'consultar') {
    const r = await consultarNota(id)
    if (!r.nota) return falha(r.mensagem, 404)
    return { corpo: { nota: r.nota, transmissao: { ok: r.ok, mensagem: r.mensagem } } }
  }

  if (metodo === 'POST' && id && acao === 'cancelar') {
    const motivo = String(corpo.motivo ?? '')
    const problema = validarMotivoCancelamento(motivo)
    if (problema) return falha(problema)
    const bancoAntes = await lerBanco()
    const antes = notas(bancoAntes).find((n) => n.id === id)
    if (!antes) return falha('Nota não encontrada.', 404)
    if (antes.status === 'cancelada') return falha(`A nota nº ${antes.numero} já está cancelada.`)
    if (estaEmEnvio(id)) return falha(`A nota nº ${antes.numero} está sendo enviada à SEFAZ agora. Aguarde e tente de novo.`, 409)
    const presa = impedimentoDeCancelarDevolucao(bancoAntes, id)
    if (presa) return falha(presa, 409)
    // Autorizada na SEFAZ: cancela lá primeiro; só cancela aqui se a SEFAZ aceitar.
    const naSefaz = await cancelarNaSefaz(id, motivo)
    if (!naSefaz.ok) return falha(naSefaz.mensagem, 409)
    return alterarBanco((banco): Resposta => {
      const nota = notas(banco).find((n) => n.id === id)
      if (!nota) return falha('Nota não encontrada.', 404)
      if (nota.status === 'cancelada') return falha(`A nota nº ${nota.numero} já está cancelada.`)
      // Entrou em envio enquanto o cancelamento era conferido: pode acabar autorizada na SEFAZ.
      if (!naSefaz.sefaz && (nota.sefaz?.status === 'processando' || nota.sefaz?.status === 'autorizada')) {
        return falha(`A nota nº ${nota.numero} acabou de ser enviada à SEFAZ. Clique em "Consultar" e cancele depois.`, 409)
      }
      if (naSefaz.sefaz) nota.sefaz = naSefaz.sefaz
      // Cancelada antes de ir à SEFAZ: não fica "aguardando envio".
      else if (nota.sefaz?.status === 'pendente') nota.sefaz = null
      nota.status = 'cancelada'
      nota.motivoCancelamento = motivo.trim()
      nota.canceladaEm = new Date().toISOString()
      devolucaoDeCompraCancelada(banco, nota.id, nota.motivoCancelamento, quem)
      if (nota.pedidoId) {
        // Nota de uma parte (pedido com mais de um tipo de entrega): quem guarda a nota é a parte.
        const pedido = nota.parteId ? acharPedidoDaLogistica(banco, nota.parteId) : colecao(banco, 'pedidosVenda').find((p) => p.id === nota.pedidoId)
        if (pedido && (pedido.notaFiscal as { id?: string } | undefined)?.id === nota.id) pedido.notaFiscal = null
      }
      return { corpo: { nota } }
    })
  }

  return falha('Nota gerada não pode ser alterada nem excluída; cancele e gere outra.', 405)
}

/** Quem gerou não pode transmitir: a nota não entra na fila de envio e espera alguém que possa. */
function segurarEnvio(nota: NotaFiscal) {
  nota.sefaz = null
}

/** Depois de gerar pela tela: envia já à SEFAZ (homologação) e devolve a nota com o resultado. */
async function comTransmissao(gerada: Resposta, podeTransmitir: boolean): Promise<Resposta> {
  const nota = (gerada.corpo as { nota?: NotaFiscal } | null)?.nota
  if (nota && !podeTransmitir) {
    return { corpo: { nota, transmissao: { ok: true, mensagem: 'nota ainda não transmitida. Seu cargo não transmite notas: peça a quem transmite para enviar em Notas Fiscais › Emissão de nota fiscal.' } }, status: gerada.status }
  }
  if (!nota || nota.sefaz?.status !== 'pendente') return gerada
  const r = await transmitirNota(nota.id)
  return { corpo: { nota: r.nota ?? nota, transmissao: { ok: r.ok, mensagem: r.mensagem } }, status: gerada.status }
}
