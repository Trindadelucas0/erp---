/**
 * Agentes Claude (IA): acesso ao sistema sem navegador, pelo servidor MCP (mcp/erp-mcp.mjs).
 *
 * Pode haver vários agentes (um do financeiro, outro de compras…). Cada um tem a sua chave
 * (gerada em Configurações › Integrações › Agentes Claude) e um cargo escolhido ali: valem as
 * telas e permissões desse cargo, e todas as travas do servidor. O agente não é funcionário
 * (não tem CPF, ponto nem folha): para o sistema ele é um usuário próprio, "Agente Claude: <nome>".
 * Além disso, pela chave de um agente nunca se pode:
 *   - mudar acesso ao sistema (cargo, senha, liberações) nem a configuração dos agentes;
 *   - fazer ação que pede a senha de uma pessoa (estorno, exclusão de título, cancelar nota…);
 *   - gravar qualquer coisa enquanto "só consulta" estiver ligado naquele agente.
 *
 *   GET    /agente-claude            → { agentes, conexao } (sem as chaves)
 *   POST   /agente-claude            { nome, cargoId, habilitado, somenteConsulta } → cria
 *   PUT    /agente-claude/:id        idem → altera
 *   DELETE /agente-claude/:id        → exclui o agente (a chave para de valer)
 *   POST   /agente-claude/:id/chave  → gera a chave (mostrada uma única vez)
 *   DELETE /agente-claude/:id/chave  → revoga a chave
 *   GET    /agente-claude/guia       → guia de uso da API para o agente (texto)
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import path from 'node:path'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

export const PREFIXO_CHAVE_AGENTE = 'erpmcp_'

export type AgenteClaude = {
  id: string
  /** Nome do agente, em geral a área: "Financeiro", "Compras"… */
  nome: string
  habilitado: boolean
  /** Cargo do agente: define as telas e permissões dele. */
  cargoId: string | null
  somenteConsulta: boolean
  chaveHash: string | null
  /** Últimos 4 caracteres, para reconhecer a chave na tela. */
  chaveFinal: string | null
  chaveCriadaEm: string | null
  chaveCriadaPor: string | null
  ultimoUsoEm: string | null
  criadoEm: string
}

const agentes = (banco: Banco) => colecao(banco, 'agentesClaude') as unknown as AgenteClaude[]

const hashDaChave = (chave: string) => createHash('sha256').update(chave).digest('hex')

export const ehChaveDoAgente = (token: string | null): token is string => !!token && token.startsWith(PREFIXO_CHAVE_AGENTE)

function mesmaChave(hashGravado: string | null, hashRecebido: Buffer): boolean {
  const gravado = Buffer.from(hashGravado ?? '', 'hex')
  return !!hashGravado && gravado.length === hashRecebido.length && timingSafeEqual(gravado, hashRecebido)
}

const PREFIXO_ID_USUARIO = 'agente-claude-'
/** O usuário da requisição é um agente? (Pelo id que só o servidor monta, não por campo gravável.) */
export const ehUsuarioAgente = (usuario: Registro) => usuario.agenteClaude === true && String(usuario.id ?? '').startsWith(PREFIXO_ID_USUARIO)

const cargoEmUso =(banco: Banco, cargoId: string | null) =>
  cargoId ? colecao(banco, 'cargos').find((c) => c.id === cargoId && c.ativo !== false) : undefined

/**
 * Confere a chave. Devolve o agente e o usuário que ele é para o sistema, ou o motivo da recusa.
 * O usuário não está no cadastro de funcionários: tem só id e nome próprios e o cargo do agente,
 * sem acessos extras.
 */
export function usuarioDoAgente(banco: Banco, chave: string): { agente?: AgenteClaude; usuario?: Registro; motivo?: string } {
  const recebido = Buffer.from(hashDaChave(chave), 'hex')
  const agente = agentes(banco).find((a) => mesmaChave(a.chaveHash, recebido))
  const onde = 'Configurações › Integrações › Agentes Claude'
  if (!agente) return { motivo: `Chave de agente inválida ou revogada. Gere outra em ${onde}.` }
  if (!agente.habilitado) return { motivo: `O agente “${agente.nome}” está desligado em ${onde}.` }
  const cargo = cargoEmUso(banco, agente.cargoId)
  if (!cargo) return { motivo: `O agente “${agente.nome}” está sem cargo (ou o cargo dele foi excluído ou desativado). Escolha um cargo em ${onde}.` }
  const usuario: Registro = {
    id: `${PREFIXO_ID_USUARIO}${agente.id}`,
    nome: `Agente Claude: ${agente.nome}`,
    email: '',
    agenteClaude: true,
    cargoId: cargo.id,
    ativo: true,
    empresaIds: [],
    acesso: { habilitado: true, paginasExtras: [], permissoesExtras: [] },
  }
  return { agente, usuario }
}

/** O que a chave de um agente nunca faz, seja qual for o cargo. Devolve o motivo, ou ''. */
export function recusaDoAgente(agente: AgenteClaude, metodo: string, segmentos: string[]): string {
  const [recurso, id] = segmentos
  if (recurso === 'agente-claude') {
    return metodo === 'GET' && id === 'guia' ? '' : 'A configuração dos agentes só é alterada por uma pessoa, na tela de Configurações.'
  }
  if (recurso === 'auth') {
    return metodo === 'GET' && id === 'me' && segmentos.length === 2 ? '' : 'O agente não usa as rotas de login, senha e sessão.'
  }
  // Ativar o celular de alguém para o ponto é dar a essa pessoa um meio de se identificar.
  if (recurso === 'ponto' && id === 'celulares' && metodo !== 'GET') {
    return 'Os celulares do ponto (link de ativação e remoção de aparelho) só são alterados por uma pessoa, na tela Controle de ponto.'
  }
  if (metodo !== 'GET' && agente.somenteConsulta) {
    return `O agente “${agente.nome}” está em modo só consulta: nada é gravado. Para liberar ações, desmarque “Só consulta” em Configurações › Integrações › Agentes Claude.`
  }
  return ''
}

const ultimoUsoGravado = new Map<string, number>()
/** Guarda quando o agente foi usado pela última vez (no máximo uma gravação a cada 5 minutos). */
export async function marcarUsoDoAgente(agenteId: string): Promise<void> {
  if (Date.now() - (ultimoUsoGravado.get(agenteId) ?? 0) < 5 * 60 * 1000) return
  ultimoUsoGravado.set(agenteId, Date.now())
  await alterarBanco((banco) => {
    const a = agentes(banco).find((x) => x.id === agenteId)
    if (a) a.ultimoUsoEm = new Date().toISOString()
  })
}

function paraTela(banco: Banco, origem: string) {
  return {
    agentes: agentes(banco)
      .map(({ chaveHash, ...a }) => {
        const cargo = cargoEmUso(banco, a.cargoId ?? null)
        return {
          ...a,
          // Cargo excluído ou desativado depois: a tela mostra o agente sem cargo.
          cargoId: cargo ? String(cargo.id) : null,
          temChave: !!chaveHash,
          cargoNome: cargo ? String(cargo.nome ?? '') : null,
          cargoAdministrador: !!(cargo?.acesso as { administrador?: boolean } | undefined)?.administrador,
        }
      })
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')),
    // Dados para ligar o Claude: endereço da API e o programa do servidor MCP neste computador.
    conexao: { enderecoApi: `${origem}/api`, caminhoServidorMcp: path.join(process.cwd(), 'mcp', 'erp-mcp.mjs') },
  }
}

/** Confere nome, cargo e situação. Devolve os campos prontos, ou a mensagem de erro. */
function conferir(banco: Banco, corpo: Record<string, unknown>, atual: AgenteClaude | undefined) {
  const nome = ('nome' in corpo ? String(corpo.nome ?? '') : (atual?.nome ?? '')).trim().slice(0, 40)
  if (!nome) return { erro: 'Dê um nome ao agente (ex.: Financeiro, Compras).' }
  if (agentes(banco).some((a) => a.id !== atual?.id && a.nome.toLowerCase() === nome.toLowerCase())) {
    return { erro: `Já existe um agente chamado “${nome}”.` }
  }
  const mudouCargo = 'cargoId' in corpo
  let cargoId = mudouCargo ? (corpo.cargoId ? String(corpo.cargoId) : null) : (atual?.cargoId ?? null)
  const habilitado = 'habilitado' in corpo ? corpo.habilitado === true : (atual?.habilitado ?? false)
  const cargo = cargoEmUso(banco, cargoId)
  if (cargoId && !cargo) {
    if (mudouCargo) return { erro: 'Cargo não encontrado ou desativado. Escolha outro.' }
    cargoId = null // o cargo gravado foi excluído ou desativado depois
  }
  if (habilitado && !cargo) return { erro: 'Escolha o cargo do agente: é ele que define o que o agente pode ver e fazer.' }
  // Agente novo começa em só consulta.
  const somenteConsulta = 'somenteConsulta' in corpo ? corpo.somenteConsulta !== false : (atual?.somenteConsulta ?? true)
  return { campos: { nome, cargoId, habilitado, somenteConsulta } }
}

export async function tratarAgenteClaude(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean,
  origem: string
): Promise<Resposta | null> {
  if (segmentos[0] !== 'agente-claude') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET' && id === 'guia' && !acao) return { corpo: { guia: GUIA_DO_AGENTE } }
  if (!ehAdmin) return falha('Só o Administrador configura os agentes Claude.', 403)

  if (metodo === 'GET' && !id) return { corpo: paraTela(await lerBanco(), origem) }

  // Tudo o mais grava: resolve dentro da mesma alteração do banco.
  let erro: Resposta | null = null
  let chaveNova: string | null = null
  let status = 200
  const salvo = await alterarBanco((banco) => {
    const lista = agentes(banco)
    if (metodo === 'POST' && !id) {
      const r = conferir(banco, corpo, undefined)
      if (!r.campos) return void (erro = falha(r.erro))
      lista.push({ id: novoId(), ...r.campos, chaveHash: null, chaveFinal: null, chaveCriadaEm: null, chaveCriadaPor: null, ultimoUsoEm: null, criadoEm: new Date().toISOString() })
      status = 201
      return paraTela(banco, origem)
    }
    const agente = lista.find((a) => a.id === id)
    if (!agente) return void (erro = falha('Agente não encontrado.', 404))
    if (metodo === 'PUT' && !acao) {
      const r = conferir(banco, corpo, agente)
      if (!r.campos) return void (erro = falha(r.erro))
      Object.assign(agente, r.campos)
    } else if (metodo === 'DELETE' && !acao) {
      lista.splice(lista.indexOf(agente), 1)
    } else if (metodo === 'POST' && acao === 'chave') {
      chaveNova = PREFIXO_CHAVE_AGENTE + randomBytes(32).toString('base64url')
      Object.assign(agente, {
        chaveHash: hashDaChave(chaveNova),
        chaveFinal: chaveNova.slice(-4),
        chaveCriadaEm: new Date().toISOString(),
        chaveCriadaPor: String(usuario.nome ?? usuario.id ?? ''),
        ultimoUsoEm: null,
      })
      status = 201
    } else if (metodo === 'DELETE' && acao === 'chave') {
      Object.assign(agente, { chaveHash: null, chaveFinal: null, chaveCriadaEm: null, chaveCriadaPor: null })
    } else {
      return void (erro = falha('Rota do agente não encontrada.', 404))
    }
    return paraTela(banco, origem)
  })
  if (erro || !salvo) return erro ?? falha('Não foi possível gravar.', 500)
  // A chave só aparece nesta resposta: o banco guarda apenas o hash.
  return { corpo: chaveNova ? { ...salvo, chave: chaveNova, agenteId: id } : salvo, status }
}

/** Guia que o agente lê antes de trabalhar (ferramenta erp_guia do servidor MCP). */
export const GUIA_DO_AGENTE = `GUIA DA API DO ERP PARA O AGENTE

Você é um agente com um cargo do sistema: valem as telas e permissões desse cargo. Use
erp_consultar com o caminho "auth/me" para ver quem você é e o que pode.
Você não é funcionário: não tem ponto, folha nem meta de vendas. Quando um registro pede uma
pessoa (vendedor do orçamento, responsável, comprador), informe o id de um funcionário de
verdade (consulte "funcionarios"); se não souber quem é, pergunte ao usuário.

COMO A API RESPONDE
- Lista: objeto com a lista dentro (ex.: { "clientes": [...] }). Um registro: GET <recurso>/<id>.
- Erro: { "mensagem": "..." } em português, dizendo o que falta ou por que não pode. Leia a
  mensagem e corrija; não insista na mesma chamada.
- 403 = o cargo não permite, ou o agente está em modo só consulta. 428 = a ação pede a senha de
  uma pessoa (estornar baixa, excluir título, cancelar nota, registrar devolução): avise o
  usuário para fazer pela tela.

REGRAS DE TRABALHO
- Antes de criar ou alterar, consulte um registro existente do mesmo recurso para ver os campos.
- Alterar: PUT ou PATCH <recurso>/<id> só com os campos que mudam. Criar: POST <recurso>.
- Nunca invente ids: busque o cliente, o produto, o fornecedor etc. antes de usá-los.
- Dinheiro, estoque e folha: confirme com o usuário antes de gravar, dizendo o que vai fazer.
- Situação de pedido, orçamento, título e contracheque muda só pelas ações próprias
  (finalizar, fechar, reabrir, aprovar…), não pelo campo "status".

CADASTROS (GET lista, GET /<id>, POST, PUT/PATCH /<id>, DELETE /<id>)
clientes, fornecedores, transportadoras, produtos, produtos/marcas, produtos/unidades-medida,
orcamentos, pedidos-venda, pedidos-compra, devolucoes-venda, contas-a-pagar, contas-a-receber,
contas (contas bancárias e caixas), planos-financeiros, cfops, companies (empresas),
funcionarios, cargos, jornadas, regras-salario, registros-ponto, ferias, admissoes,
contracheques, recorrencias-financeiras, adquirentes, cartoes-pagamento, requisicoes.
A busca das telas costuma aceitar ?q=texto.

CONSULTAS ÚTEIS
- pendencias            → tudo que está esperando alguém (aceita ?setor=). pendencias/resumo → totais.
- relatorios/dashboard, relatorios/dre, relatorios/vendas, relatorios/estoque, relatorios/comissao
- sugestao-compras      → o que comprar, por fornecedor.
- estoque-enderecos     → saldo por endereço (aceita ?q= e ?produtoId=).
- estoque-enderecos/ajustes-inventario → diferenças de contagem esperando o supervisor.
- conciliacao-bancaria/extratos → extratos importados.
- contracheques?competencia=AAAA-MM → folha do mês.
- auditoria             → quem alterou o quê.

AÇÕES COM ROTA PRÓPRIA (POST)
- orcamentos/<id>/finalizar            { combinado?: { partes: [{ forma, valor, numeroParcelas?, trocoPara? }], recado? } }
                                       → fecha o orçamento e gera o pedido de venda. "combinado" é como o
                                         cliente vai pagar (a soma é o total); o caixa já abre preenchido.
- sugestao-compras/pedido              { fornecedorId, itens: [{ produtoId, quantidade }] }
- contracheques/gerar                  { competencia: "AAAA-MM" }
- contracheques/<id>/fechar  e  contracheques/<id>/reabrir { motivo }
- registros-ponto/ajustar              { funcionarioId, data, batidas: ["08:00", ...], motivo }
- estoque-enderecos/ajustes-inventario/<id>/aprovar  e  .../dispensar { motivo }
- conciliacao-bancaria/lancamentos     { direcao, planoFinanceiroId, data, valor, historico, contaEmpresaId, linhaId? }

O QUE O AGENTE NUNCA FAZ
Mudar acesso de pessoas ou cargos, senhas, a própria configuração do agente e as ações que
pedem senha. Para isso, peça ao usuário para usar a tela.`
