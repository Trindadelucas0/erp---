/**
 * Busca automática de documentos recebidos na Focus NFe: a parte igual do CT-e e da NFS-e (lista por
 * versão, XML de cada documento, novas tentativas, relógio e configuração).
 *
 * Usa o token de produção da busca de notas, só para consultar: nenhum evento é registrado na SEFAZ.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { chamar, cnpjDaEmpresa, configuracaoBusca, dataValida, ErroDaFocus } from '@/lib/servidor/focus-notas-recebidas'

export type Resposta = { corpo: unknown; status?: number }
export const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const MINUTO = 60_000
const DIA = 86_400_000

/** O que há de errado com um vencimento digitado ('' = nada). Pega ano trocado, como 0206 ou 2206. */
export function erroDoVencimento(vencimento: string, emissao: unknown, diasAntes = 0): string {
  if (!dataValida(vencimento)) return 'Informe a data de vencimento.'
  const dia = String(emissao ?? '').slice(0, 10)
  const base = dataValida(dia) ? dia : new Date().toISOString().slice(0, 10)
  const distancia = (Date.parse(vencimento) - Date.parse(base)) / DIA
  const escrito = vencimento.split('-').reverse().join('/')
  if (distancia < -diasAntes) return `O vencimento ${escrito} é antigo demais para um documento emitido em ${base.split('-').reverse().join('/')}. Confira o ano.`
  if (distancia > 730) return `O vencimento ${escrito} passa de dois anos da emissão. Confira o ano.`
  return ''
}

const agora = () => new Date().toISOString()
const soDigitos = (v: unknown) => String(v ?? '').replace(/\D/g, '')

export type DocumentoDaFocus<Lido> = Registro & {
  chave: string
  dataEmissao: string | null
  /** Como a Focus manda, em minúsculas: autorizado, cancelado, denegado ou substituido. */
  situacao: string
  /** null = o XML ainda não foi baixado. */
  lido: Lido | null
  xml?: string
  tentativas?: number
  proximaTentativaEm?: string
}

type Config = {
  ligada?: boolean
  /** Só documentos emitidos a partir deste dia (AAAA-MM-DD). */
  desde?: string
  versao?: number
  versaoCnpj?: string
  /** Campos de onde a chave foi lida até essa versão. Se mudarem, a lista é relida do começo. */
  versaoCampo?: string
  ultimaEm?: string
  proximaEm?: string
  // Só do CT-e (ver focus-ctes-recebidos.ts):
  soComNota?: boolean
  usarLimite?: boolean
  diasLimite?: number
  ultimoResumo?: string
  erro?: string
}

type Definicao<Lido> = {
  /** Onde fica a configuração (banco.focusNfe.<id>) e o nome da rodada em andamento. */
  id: 'ctes' | 'nfses'
  nome: string
  /** Com artigo, para as mensagens: "os CT-e recebidos". */
  recebidos: string
  colecao: string
  caminho: string
  /** Nomes que a Focus usa para a chave: o manual e a resposta real podem ser diferentes. */
  camposChave: string[]
  /** Campos próprios do documento, tirados do resumo da Focus. */
  doResumo: (item: Record<string, unknown>) => Record<string, unknown>
  ler: (xml: string) => (Lido & { chave: string }) | null
  guardarXml: (lido: Lido, cnpjEmpresa: string) => boolean
  /** Há documento esperado agora? Se não houver, a busca automática fica parada. Sem isto, busca sempre. */
  esperando?: (banco: Banco) => boolean
  /** Campos próprios da configuração. Texto = o que está errado. */
  daConfiguracao?: (corpo: Record<string, unknown>) => Partial<Config> | string
  /** Roda no fim de cada busca e a cada volta do relógio. */
  depois?: () => Promise<void>
}

type Resumo = { novos: number; lidos: number; resta: boolean }
type Andamento = { rodando?: Promise<void> | null; relogio?: ReturnType<typeof setInterval>; buscar?: () => Promise<void> }

export function criarBusca<Lido>(def: Definicao<Lido>) {
  type Doc = DocumentoDaFocus<Lido>
  /** No globalThis para valer mesmo quando o módulo é carregado duas vezes. */
  const mundo = globalThis as { __erpBuscasFocus?: Record<string, Andamento> }
  const andamento = ((mundo.__erpBuscasFocus ??= {})[def.id] ??= {})

  const guardados = (banco: Banco) => colecao(banco, def.colecao) as Doc[]
  const daFocus = (banco: Banco) => (banco.focusNfe ?? {}) as { recebidas?: { tokenProducao?: string; desde?: string } } & Record<string, Config | undefined>
  const configDe = (banco: Banco): Config => daFocus(banco)[def.id] ?? {}
  const tokenDe = (banco: Banco) => daFocus(banco).recebidas?.tokenProducao ?? ''
  const noPeriodo = (dia: string | null, desde?: string) => !desde || !dia || dia.slice(0, 10) >= desde
  const doPeriodo = (banco: Banco) => guardados(banco).filter((x) => noPeriodo(x.dataEmissao, configDe(banco).desde))

  function gravarConfig(banco: Banco, mudanca: Partial<Config>) {
    banco.focusNfe = { ...((banco.focusNfe as object | undefined) ?? { apiToken: '', homologacao: true }), [def.id]: { ...configDe(banco), ...mudanca } }
  }

  const versaoCampo = def.camposChave.join()
  const chaveDe = (item: Record<string, unknown>) => def.camposChave.map((c) => soDigitos(item[c])).find((c) => c.length >= 44) ?? ''

  /** Nenhum documento esperado: o relógio não consulta a Focus até aparecer algum. O botão “buscar agora” continua valendo. */
  const semEspera = (banco: Banco) => !!def.esperando && !def.esperando(banco)

  /** Por que a busca não roda agora ('' = pode rodar). */
  function impedimento(banco: Banco): string {
    if (!tokenDe(banco)) return 'Falta o token de produção da Focus. Informe no quadro “Busca automática de notas de compra”.'
    if (cnpjDaEmpresa(banco).length !== 14) return 'Cadastre o CNPJ da empresa em Cadastros › Empresas.'
    if (!configDe(banco).ligada) return `A busca de ${def.nome} está desligada.`
    return ''
  }

  /** Configuração e andamento, para a tela. O token nunca sai daqui. */
  function situacao(banco: Banco) {
    const c = configDe(banco)
    return {
      ligada: c.ligada === true,
      desde: c.desde ?? daFocus(banco).recebidas?.desde ?? agora().slice(0, 10),
      impedimento: impedimento(banco),
      temToken: !!tokenDe(banco),
      buscando: !!andamento.rodando,
      ultimaEm: c.ultimaEm ?? null,
      proximaEm: semEspera(banco) ? null : (c.proximaEm ?? null),
      semEspera: semEspera(banco),
      ultimoResumo: c.ultimoResumo ?? '',
      erro: c.erro ?? '',
      intervaloMinutos: configuracaoBusca.intervaloMs / MINUTO,
    }
  }

  async function listarNaFocus(token: string, cnpj: string, versao: number) {
    const r = await chamar(token, `${def.caminho}?cnpj=${cnpj}${versao ? `&versao=${versao}` : ''}`)
    let lido: unknown = null
    try {
      lido = JSON.parse(r.texto)
    } catch {
      // Sem JSON: cai nos erros abaixo.
    }
    if (r.status !== 200) {
      const motivo = String((lido as { mensagem?: unknown } | null)?.mensagem ?? '').slice(0, 300) || String(r.status)
      throw new ErroDaFocus(`A Focus não liberou ${def.recebidos}: ${motivo.replace(/\.$/, '')}. Confira no painel da Focus se o recebimento de ${def.nome} está ligado para o CNPJ da empresa.`)
    }
    if (!Array.isArray(lido)) throw new ErroDaFocus('A Focus respondeu algo que o sistema não entendeu. Ele tenta de novo sozinho.')
    const itens = lido as Record<string, unknown>[]
    // Sem isto os documentos seriam descartados calados e a lista ficaria como lida.
    if (itens.length && !itens.some(chaveDe)) throw new ErroDaFocus(`A Focus mandou a lista de ${def.nome} sem a chave dos documentos. Nada foi importado: avise o suporte do sistema.`)
    const dosItens = Math.max(0, ...itens.map((i) => Number(i.versao) || 0))
    return { itens, versao: Math.max(versao, dosItens || Number(r.cabecalho.get('x-max-version')) || 0) }
  }

  /** Guarda (ou atualiza) um documento da lista. Devolve true quando é novo. */
  function guardarResumo(banco: Banco, item: Record<string, unknown>, desde?: string): boolean {
    const chave = chaveDe(item)
    if (!chave) return false
    const situacaoNova = String(item.situacao ?? 'autorizado').toLowerCase()
    const existente = guardados(banco).find((x) => x.chave === chave)
    if (existente) {
      existente.situacao = situacaoNova
      return false
    }
    const dataEmissao = item.data_emissao ? String(item.data_emissao) : null
    if (!noPeriodo(dataEmissao, desde)) return false
    guardados(banco).push({ id: novoId(), chave, ...def.doResumo(item), dataEmissao, situacao: situacaoNova, lido: null, createdAt: agora() } as unknown as Doc)
    return true
  }

  /** Baixa e lê o XML. Sem ele (ou com arquivo estranho), tenta de novo mais tarde: 2, 4, 8… minutos, até 6 horas. */
  async function trazerXml(token: string, id: string, chave: string): Promise<boolean> {
    let texto = ''
    let erro: unknown = null
    try {
      const r = await chamar(token, `${def.caminho}/${chave}.xml`)
      if (r.status === 200) texto = r.texto
    } catch (e) {
      // Token e limite valem para todos: param a rodada, sem contar como falha deste documento.
      if (!(e instanceof ErroDaFocus) || e.geral) throw e
      erro = e
    }
    const lido = def.ler(texto)
    const certo = lido?.chave === chave
    await alterarBanco((b) => {
      const doc = guardados(b).find((x) => x.id === id)
      if (!doc) return
      if (certo) {
        doc.lido = lido
        if (def.guardarXml(lido, cnpjDaEmpresa(b))) doc.xml = texto
        delete doc.tentativas
        delete doc.proximaTentativaEm
        return
      }
      doc.tentativas = (Number(doc.tentativas) || 0) + 1
      doc.proximaTentativaEm = new Date(Date.now() + Math.min(2 ** Math.min(doc.tentativas, 12), 360) * MINUTO).toISOString()
    })
    if (erro) throw erro
    return certo
  }

  /** O que, se mudar no meio da rodada, faz o resultado dela não valer mais. */
  const identidade = (b: Banco) => JSON.stringify([tokenDe(b), configDe(b).ligada, configDe(b).desde, cnpjDaEmpresa(b)])

  async function rodada(antecipada: boolean, usada: string): Promise<Resumo> {
    const resumo: Resumo = { novos: 0, lidos: 0, resta: false }
    for (let pagina = 1; ; pagina++) {
      const banco = await lerBanco()
      if (identidade(banco) !== usada) return resumo
      const c = configDe(banco)
      const cnpj = cnpjDaEmpresa(banco)
      const lida = (c.versaoCnpj ?? cnpj) === cnpj && c.versaoCampo === versaoCampo ? Number(c.versao) || 0 : 0
      const { itens, versao } = await listarNaFocus(tokenDe(banco), cnpj, lida)
      // Os documentos e a versão são gravados juntos: se algo falhar, a próxima consulta pede de novo.
      const mudou = await alterarBanco((b) => {
        if (identidade(b) !== usada) return true
        for (const item of itens) if (guardarResumo(b, item, c.desde)) resumo.novos++
        gravarConfig(b, { versao, versaoCnpj: cnpj, versaoCampo })
        return false
      })
      if (mudou) return resumo
      if (itens.length < 100 || versao === lida) break
      if (pagina >= configuracaoBusca.paginasPorRodada) {
        resumo.resta = true
        break
      }
    }

    const banco = await lerBanco()
    const vez = doPeriodo(banco).filter((x) => !x.lido && x.situacao.startsWith('autoriz') && (antecipada || !x.proximaTentativaEm || x.proximaTentativaEm <= agora()))
    resumo.resta ||= vez.length > configuracaoBusca.notasPorRodada
    let seguidas = 0
    for (const { id, chave } of vez.slice(0, configuracaoBusca.notasPorRodada)) {
      // Desligar a busca (ou trocar o token) no meio da rodada vale na hora.
      const atual = await lerBanco()
      if (identidade(atual) !== usada) break
      try {
        if (await trazerXml(tokenDe(atual), id, chave)) resumo.lidos++
        seguidas = 0
      } catch (e) {
        if (!(e instanceof ErroDaFocus) || e.geral || ++seguidas >= configuracaoBusca.falhasSeguidas) throw e
      }
    }
    return resumo
  }

  const depois = () => def.depois?.().catch((e: unknown) => console.error(`[focus-${def.id}] o passo depois da busca falhou:`, e instanceof Error ? e.message : 'erro desconhecido'))

  /** Começa uma rodada (ou devolve a que já está rodando). Nunca rejeita: o erro fica escrito na configuração. */
  function buscar(antecipada = false): Promise<void> {
    andamento.rodando ??= (async () => {
      let usada = ''
      let erro = ''
      let resumo: Resumo | null = null
      try {
        const banco = await lerBanco()
        if (impedimento(banco)) return
        usada = identidade(banco)
        resumo = await rodada(antecipada, usada)
      } catch (e) {
        erro = e instanceof ErroDaFocus ? e.message : `A busca de ${def.nome} parou por um erro inesperado. O sistema tenta de novo sozinho.`
        if (!(e instanceof ErroDaFocus)) console.error(`[focus-${def.id}] rodada falhou:`, e instanceof Error ? e.message : 'erro desconhecido')
      }
      const espera = resumo?.resta ? configuracaoBusca.intervaloComRestoMs : configuracaoBusca.intervaloMs
      const texto = resumo && (resumo.novos || resumo.lidos ? `Novidades em ${def.nome}: ${resumo.novos}. Arquivos lidos: ${resumo.lidos}.` : `Nada novo em ${def.nome}.`)
      await alterarBanco((b) => {
        // Configuração trocada no meio: o resultado é da antiga, e a próxima busca já está marcada para agora.
        if (identidade(b) !== usada) return
        gravarConfig(b, { ultimaEm: agora(), proximaEm: new Date(Date.now() + espera).toISOString(), erro, ...(texto ? { ultimoResumo: texto } : {}) })
      }).catch(() => console.error(`[focus-${def.id}] não foi possível gravar o resultado da busca`))
      await depois()
    })().finally(() => {
      andamento.rodando = null
    })
    return andamento.rodando
  }

  /** O relógio chama: roda só se a busca está ligada e chegou a hora. */
  async function buscarSeChegouAHora(): Promise<void> {
    if (andamento.rodando) return
    await depois()
    const banco = await lerBanco()
    const proxima = configDe(banco).proximaEm
    if (impedimento(banco) || (proxima && proxima > agora()) || semEspera(banco)) return
    await buscar()
  }

  /** Liga o relógio (um por processo). A rota chama ao ser carregada; os testes não ligam. */
  function ligarRelogio() {
    andamento.buscar = buscarSeChegouAHora
    if (andamento.relogio || process.env.VITEST) return
    andamento.relogio = setInterval(() => void andamento.buscar?.().catch(() => undefined), configuracaoBusca.relogioMs)
    andamento.relogio.unref?.()
  }

  async function salvar(corpo: Record<string, unknown>, paraTela: (banco: Banco) => object): Promise<Resposta> {
    const desde = String(corpo.desde ?? '').trim()
    if (!dataValida(desde)) return falha(`Informe a data “Buscar ${def.nome} com emissão a partir de”.`)
    const proprios = def.daConfiguracao?.(corpo) ?? {}
    if (typeof proprios === 'string') return falha(proprios)
    const ligada = corpo.ligada === true
    if (ligada) {
      const banco = await lerBanco()
      const cnpj = cnpjDaEmpresa(banco)
      if (!tokenDe(banco)) return falha('Falta o token de produção da Focus. Informe no quadro “Busca automática de notas de compra” e salve antes.')
      if (cnpj.length !== 14) return falha('Cadastre o CNPJ da empresa em Cadastros › Empresas.')
      // Confere antes de gravar: recebimento desligado na Focus aparece na hora.
      try {
        await listarNaFocus(tokenDe(banco), cnpj, Number(configDe(banco).versao) || 0)
      } catch (e) {
        if (e instanceof ErroDaFocus) return falha(`${e.message.replace(/ (O sistema|Ele) tenta de novo sozinho\./, '')} Nada foi salvo.`)
        throw e
      }
    }
    const config = await alterarBanco((b) => {
      // Data nova: relê a lista toda (o que já foi guardado não repete).
      const recomecar = configDe(b).desde !== desde
      gravarConfig(b, { ...proprios, ligada, desde, erro: '', proximaEm: agora(), ...(recomecar ? { versao: 0 } : {}) })
      return { ...paraTela(b), semEspera: semEspera(b) }
    })
    const quando = config.semEspera ? `Nenhuma nota espera ${def.nome} agora: a consulta começa sozinha quando houver uma.` : 'A primeira consulta começa em até um minuto.'
    return { corpo: { ...config, mensagem: ligada ? `Busca de ${def.nome} ligada. ${quando}` : `Configuração salva. A busca de ${def.nome} está desligada.` } }
  }

  /** Rotas de configuração em /focus-nfe/recebidas/<id>. null = não é daqui (ou é ação própria do documento). */
  async function tratar(metodo: string, segmentos: string[], corpo: Record<string, unknown>, ehAdmin: boolean, paraTela: (banco: Banco) => object): Promise<Resposta | null> {
    if (segmentos[0] !== 'focus-nfe' || segmentos[1] !== 'recebidas' || segmentos[2] !== def.id) return null
    if (!ehAdmin) return falha(`Só o Administrador vê e altera a busca de ${def.nome}.`, 403)
    if (!segmentos[3]) {
      if (metodo === 'GET') return { corpo: paraTela(await lerBanco()) }
      if (metodo === 'POST') return salvar(corpo, paraTela)
    }
    if (segmentos[3] === 'buscar' && metodo === 'POST') {
      const motivo = impedimento(await lerBanco())
      if (motivo) return falha(motivo, 409)
      void buscar(true)
      return { corpo: { mensagem: `Buscando ${def.nome} na Focus…` } }
    }
    return null
  }

  return { guardados, doPeriodo, ligada: (banco: Banco) => configDe(banco).ligada === true, situacao, buscar, buscarSeChegouAHora, ligarRelogio, tratar }
}
