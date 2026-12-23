/**
 * Acesso ao sistema na API local: o funcionário é o usuário (login pelo CPF),
 * o cargo define telas/permissões e cada pessoa pode ter acessos extras.
 *
 * Migração (uma vez): papéis viram cargos com acesso; usuários viram funcionários
 * mantendo o mesmo id (orçamentos e clientes que apontam para o vendedor continuam
 * ligados). Quem ainda não tem CPF entra pelo login antigo até o CPF ser cadastrado.
 */
import { converterPermissaoAntiga, acessoEfetivo, type AcessoCargo, type AcessoPessoa } from '@/lib/acessos'
import { limiteDoCargo } from '@/lib/descontos'
import { LIBERACAO_RECEBER_VENDEDOR } from '@/lib/financeiro/recebimento-vendedor'
import { LIBERACAO_AUTORIZAR_LINK_CARTAO } from '@/lib/financeiro/link-cartao'
import { hojeLocal } from '@/lib/logistica'
import { funcionarioDoCpf } from '@/lib/rh/admissao'
import { paginasPermitidas } from '@/lib/perfil-design-cliente'
import { normalizarTelaInicial } from '@/lib/tela-inicial'
import { escopoDoCargo } from '@/lib/regras-cargo'
import { acessoParaGravar, converterAcessoAntigo, normalizarPermitidas, type AcessoGravado } from '@/lib/permissoes'
import { ITENS_DIVIDIDOS } from '@/lib/liberacoes'
import type { ExcecaoAcesso } from '@/lib/excecoes-acesso'
import { VERSAO_EXCECOES, converterExtrasEmExcecoes } from '@/lib/servidor/excecoes-acesso'
import { alterarBanco, colecao, hashSenha, lerBanco, senhaBate, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { bloqueiaSenhaDeExemplo, ehSenhaDeExemplo, MENSAGEM_SENHA_DE_EXEMPLO_NO_CADASTRO } from '@/lib/servidor/protecao-login'

export const VERSAO_ACESSOS = 1

function normalizar(t: unknown) {
  return String(t ?? '')
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .trim()
}

const digitos = (t: unknown) => String(t ?? '').replace(/\D/g, '')

function capitalizar(t: string) {
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t
}

type PermissaoAntiga = { permission?: { key?: string; id?: string } }

function chavesDoPapel(papel: Registro, porId: Map<string, string>): string[] {
  return ((papel.permissions as PermissaoAntiga[] | undefined) ?? []).flatMap((p) => {
    const chave = p.permission?.key ?? porId.get(String(p.permission?.id ?? '')) ?? ''
    return converterPermissaoAntiga(chave)
  })
}

/** Converte papéis → cargos e usuários → funcionários. Idempotente. */
export function migrarAcessos(banco: Banco): boolean {
  if (Number(banco.versaoAcessos) >= VERSAO_ACESSOS) return false
  const porId = new Map(colecao(banco, 'permissoes').map((p) => [String(p.id), String(p.key ?? '')]))
  const cargos = colecao(banco, 'cargos')
  const usuarios = colecao(banco, 'usuarios')
  const funcionarios = colecao(banco, 'funcionarios')
  const agora = new Date().toISOString()

  // Telas de cada papel = telas em comum dos usuários que o têm como papel principal.
  const telasPorPapel = new Map<string, string[]>()
  for (const u of usuarios) {
    const principal = (u.roles as { role?: { id?: string } }[] | undefined)?.[0]?.role?.id
    if (!principal) continue
    const telas = ((u.paginasPermitidas as { pageKey: string }[] | undefined) ?? []).map((p) => p.pageKey)
    const atual = telasPorPapel.get(principal)
    telasPorPapel.set(principal, atual ? atual.filter((t) => telas.includes(t)) : telas)
  }

  const cargoDoPapel = new Map<string, Registro>()
  for (const papel of colecao(banco, 'papeis')) {
    const ehAdmin = papel.name === 'admin'
    const nome = ehAdmin ? 'Administrador' : capitalizar(String(papel.name ?? ''))
    const acesso: AcessoCargo = {
      administrador: ehAdmin,
      paginas: telasPorPapel.get(String(papel.id)) ?? [],
      permissoes: [...new Set(chavesDoPapel(papel, porId))],
    }
    let cargo = cargos.find((c) => normalizar(c.nome) === normalizar(nome))
    if (cargo) {
      const atual = (cargo.acesso as AcessoCargo | undefined) ?? { administrador: false, paginas: [], permissoes: [] }
      cargo.acesso = {
        administrador: atual.administrador || acesso.administrador,
        paginas: [...new Set([...atual.paginas, ...acesso.paginas])],
        permissoes: [...new Set([...atual.permissoes, ...acesso.permissoes])],
      }
    } else {
      cargo = {
        id: `cargo-${papel.id}`,
        nome,
        descricao: String(papel.description ?? ''),
        metricas: [],
        acesso,
        ativo: true,
        createdAt: agora,
        updatedAt: agora,
      }
      cargos.push(cargo)
    }
    cargoDoPapel.set(String(papel.id), cargo)
  }

  for (const u of usuarios) {
    if (funcionarios.some((f) => f.id === u.id)) continue
    const papeis = ((u.roles as { role?: { id?: string } }[] | undefined) ?? []).map((r) => String(r.role?.id ?? ''))
    const cargo = cargoDoPapel.get(papeis[0] ?? '')
    const doCargo = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, { acesso: null })
    const telasUsuario = ((u.paginasPermitidas as { pageKey: string }[] | undefined) ?? []).map((p) => p.pageKey)
    const permissoesOutrosPapeis = papeis.slice(1).flatMap((id) => {
      const c = cargoDoPapel.get(id)
      return (c?.acesso as AcessoCargo | undefined)?.permissoes ?? []
    })
    const permissoesAvulsas = ((u.permissoesExtras as PermissaoAntiga[] | undefined) ?? []).flatMap((p) =>
      converterPermissaoAntiga(p.permission?.key ?? porId.get(String(p.permission?.id ?? '')) ?? '')
    )
    const acesso: AcessoPessoa & { senhaHash: string | null } = {
      habilitado: true,
      senhaHash: (u.senhaHash as string) ?? null,
      paginasExtras: [...new Set(telasUsuario.filter((t) => !doCargo.paginas.includes(t)))],
      permissoesExtras: [...new Set([...permissoesOutrosPapeis, ...permissoesAvulsas].filter((p) => !doCargo.permissoes.includes(p)))],
      loginLegado: String(u.login ?? u.email ?? ''),
    }
    funcionarios.push({
      id: u.id,
      tipo: 'PF',
      cpf: '',
      nome: String(u.name ?? ''),
      email: (u.email as string) ?? null,
      cargoId: cargo?.id ?? null,
      cargo: String(cargo?.nome ?? u.cargo ?? ''),
      cargoAnterior: (u.cargo as string) ?? null,
      jornadaId: null,
      escalaTrabalho: null,
      empresaIds: ((u.companies as { company?: { id?: string } }[] | undefined) ?? []).map((c) => String(c.company?.id ?? '')).filter(Boolean),
      dataAdmissao: '',
      contratoExperiencia: null,
      salario: null,
      dataDesligamento: null,
      tipoDesligamento: null,
      externo: false,
      ativo: u.active !== false,
      tema: u.tema ?? null,
      acesso,
      createdAt: (u.createdAt as string) ?? agora,
      updatedAt: agora,
    })
  }

  banco.usuariosLegado = usuarios
  banco.usuarios = []
  banco.versaoAcessos = VERSAO_ACESSOS
  return true
}

// ─── Cargos fixos ────────────────────────────────────────────────────────────

export type CargoFixo = 'administrador' | 'vendedor'

const ACESSO_FIXO: Record<CargoFixo, AcessoCargo> = {
  administrador: { administrador: true, paginas: [], permissoes: [] },
  vendedor: {
    administrador: false,
    paginas: ['clientes', 'produtos', 'orcamentos', 'pedidos-venda'],
    permissoes: ['clientes:view', 'clientes:create', 'clientes:edit', 'produtos:view', 'vendas:view', 'vendas:create', 'vendas:edit'],
    // Receber Pix e cartão no orçamento começa desligado: o Administrador liga em Pessoas › Cargos.
    bloqueios: [LIBERACAO_RECEBER_VENDEDOR],
  },
}
const NOME_FIXO: Record<CargoFixo, string> = { administrador: 'Administrador', vendedor: 'Vendedor' }

const faltaCargoFixo = (banco: Banco) =>
  (Object.keys(NOME_FIXO) as CargoFixo[]).some((fixo) => !colecao(banco, 'cargos').some((c) => c.fixo === fixo))

/** Administrador e Vendedor sempre existem e ficam marcados como fixos (não se excluem). */
export function garantirCargosFixos(banco: Banco): boolean {
  const cargos = colecao(banco, 'cargos')
  let mudou = false
  for (const fixo of Object.keys(NOME_FIXO) as CargoFixo[]) {
    if (cargos.some((c) => c.fixo === fixo)) continue
    const existente =
      cargos.find((c) => !c.fixo && normalizar(c.nome) === fixo && (fixo !== 'administrador' || (c.acesso as AcessoCargo | undefined)?.administrador)) ??
      cargos.find((c) => !c.fixo && normalizar(c.nome) === fixo)
    if (existente) {
      existente.fixo = fixo
      if (fixo === 'administrador') existente.acesso = { ...ACESSO_FIXO.administrador, ...(existente.acesso as object), administrador: true }
    } else {
      const agora = new Date().toISOString()
      cargos.push({
        id: `cargo-${fixo}`,
        nome: NOME_FIXO[fixo],
        descricao: '',
        metricas: [],
        // Já no formato novo (lista do permitido) quando a conversão dos cargos já rodou.
        acesso: Number(banco.versaoPermitidas) >= VERSAO_PERMITIDAS ? acessoParaGravar({ ...ACESSO_FIXO[fixo], permitidas: converterAcessoAntigo(ACESSO_FIXO[fixo]) }) : ACESSO_FIXO[fixo],
        fixo,
        ativo: true,
        createdAt: agora,
        updatedAt: agora,
      })
    }
    mudou = true
  }
  return mudou
}

/**
 * Regras de cargo fixo numa gravação. Devolve o motivo da recusa ou '' (e ajusta o corpo:
 * nome e marca "fixo" não mudam; o Administrador continua com acesso total).
 */
export function protegerCargoFixo(metodo: string, corpo: Record<string, unknown>, existente: Registro | undefined): string {
  delete corpo.fixo
  const fixo = existente?.fixo as CargoFixo | undefined
  if (!fixo) return ''
  if (metodo === 'DELETE') return `O cargo ${NOME_FIXO[fixo]} é fixo do sistema e não pode ser excluído.`
  if ('nome' in corpo) corpo.nome = existente!.nome
  // Acesso vazio (null) também não tira o acesso total do Administrador.
  if (fixo === 'administrador' && 'acesso' in corpo) {
    corpo.acesso = { ...((corpo.acesso ?? existente!.acesso ?? {}) as object), administrador: true }
  }
  return ''
}

// ─── Turno do caixa: liberação nova, começa desligada ────────────────────────

export const VERSAO_TURNO_CAIXA = 1
const BLOQUEIO_TURNO = 'receber-pagamento/turno'

/**
 * Uma vez: abrir/fechar o turno do caixa passou a ser liberação própria do cargo. Os cargos
 * (menos o Administrador) que já tinham a tela Receber pagamento ficam sem ela até o
 * Administrador ligar em Pessoas › Cargos.
 */
export function bloquearTurnoNosCargos(banco: Banco): boolean {
  if (Number(banco.versaoTurnoCaixa) >= VERSAO_TURNO_CAIXA) return false
  for (const cargo of colecao(banco, 'cargos')) {
    const acesso = cargo.acesso as (AcessoCargo & { bloqueios?: string[] }) | undefined
    if (!acesso || acesso.administrador || !acesso.paginas?.includes('receber-pagamento')) continue
    const bloqueios = acesso.bloqueios ?? []
    if (!bloqueios.includes(BLOQUEIO_TURNO)) cargo.acesso = { ...acesso, bloqueios: [...bloqueios, BLOQUEIO_TURNO] }
  }
  banco.versaoTurnoCaixa = VERSAO_TURNO_CAIXA
  return true
}

// ─── Recebimento pelo vendedor: liberação nova, começa desligada ─────────────

export const VERSAO_RECEBER_VENDEDOR = 1

/**
 * Uma vez: receber Pix e cartão na tela do orçamento é liberação própria do cargo. Os cargos
 * (menos o Administrador) que já tinham a tela Orçamentos ficam sem ela até o Administrador
 * ligar em Pessoas › Cargos.
 */
export function bloquearRecebimentoDoVendedorNosCargos(banco: Banco): boolean {
  if (Number(banco.versaoReceberVendedor) >= VERSAO_RECEBER_VENDEDOR) return false
  for (const cargo of colecao(banco, 'cargos')) {
    const acesso = cargo.acesso as (AcessoCargo & { bloqueios?: string[] }) | undefined
    if (!acesso || acesso.administrador || !acesso.paginas?.includes('orcamentos')) continue
    const bloqueios = acesso.bloqueios ?? []
    if (!bloqueios.includes(LIBERACAO_RECEBER_VENDEDOR)) cargo.acesso = { ...acesso, bloqueios: [...bloqueios, LIBERACAO_RECEBER_VENDEDOR] }
  }
  banco.versaoReceberVendedor = VERSAO_RECEBER_VENDEDOR
  return true
}

export const VERSAO_AUTORIZAR_LINK_CARTAO = 1

/**
 * Uma vez: autorizar o cliente a pagar por link de cartão (e cadastrar os finais) é liberação
 * própria do cargo. Os cargos (menos o Administrador) que já tinham a tela Clientes ficam sem ela
 * até o Administrador ligar em Pessoas › Cargos.
 */
export function bloquearAutorizacaoDeLinkNosCargos(banco: Banco): boolean {
  if (Number(banco.versaoAutorizarLinkCartao) >= VERSAO_AUTORIZAR_LINK_CARTAO) return false
  for (const cargo of colecao(banco, 'cargos')) {
    const acesso = cargo.acesso as (AcessoCargo & { bloqueios?: string[] }) | undefined
    if (!acesso || acesso.administrador || !acesso.paginas?.includes('clientes')) continue
    const bloqueios = acesso.bloqueios ?? []
    if (!bloqueios.includes(LIBERACAO_AUTORIZAR_LINK_CARTAO)) cargo.acesso = { ...acesso, bloqueios: [...bloqueios, LIBERACAO_AUTORIZAR_LINK_CARTAO] }
  }
  banco.versaoAutorizarLinkCartao = VERSAO_AUTORIZAR_LINK_CARTAO
  return true
}

// ─── Cargos: lista do que é permitido (tudo começa negado) ───────────────────

export const VERSAO_PERMITIDAS = 1

/**
 * Uma vez: o acesso de cada cargo passa a ser gravado como lista do que é permitido
 * (lib/permissoes), sem ganhar nem perder acesso. O acesso antigo fica guardado em
 * `acessoAntesDaConversao` para conferência.
 */
export function converterCargosParaPermitidas(banco: Banco): boolean {
  if (Number(banco.versaoPermitidas) >= VERSAO_PERMITIDAS) return false
  for (const cargo of colecao(banco, 'cargos')) {
    const acesso = cargo.acesso as AcessoGravado | undefined
    if (!acesso || Array.isArray(acesso.permitidas)) continue
    cargo.acessoAntesDaConversao = acesso
    cargo.acesso = acessoParaGravar({ administrador: acesso.administrador, permitidas: converterAcessoAntigo(acesso) })
  }
  banco.versaoPermitidas = VERSAO_PERMITIDAS
  return true
}

// ─── Permissões divididas: ninguém perde o que já fazia ──────────────────────

export const VERSAO_ITENS_DIVIDIDOS = 2

/**
 * Itens que a pessoa ganha nas rodadas que o banco ainda não viu. Segue a ordem da lista:
 * um item pode nascer de outro dividido antes dele (até de um já aposentado, que não é gravado).
 */
function itensGanhos(tem: ReadonlySet<string>, jaVista: number, tela?: string): string[] {
  const comNovos = new Set(tem)
  const ganhos: string[] = []
  for (const d of ITENS_DIVIDIDOS) {
    if (d.versao <= jaVista || (tela && d.tela !== tela)) continue
    if (!d.de.some((k) => comNovos.has(k))) continue
    const chave = `${d.tela}/${d.item}`
    comNovos.add(chave)
    if (!d.aposentado) ganhos.push(chave)
  }
  return ganhos
}

/**
 * Uma vez por rodada: uma permissão larga ("Alterar" da tela) foi dividida em itens (lib/liberacoes,
 * ITENS_DIVIDIDOS). Quem já tinha a permissão larga ganha os itens novos — no cargo e nas
 * exceções "Dar a mais" que ainda valem. Daí em diante o Administrador desliga o que quiser.
 */
export function ligarItensDivididos(banco: Banco): boolean {
  const jaVista = Number(banco.versaoItensDivididos) || 0
  if (jaVista >= VERSAO_ITENS_DIVIDIDOS) return false
  for (const cargo of colecao(banco, 'cargos')) {
    const acesso = cargo.acesso as AcessoGravado | undefined
    if (!acesso || acesso.administrador || !Array.isArray(acesso.permitidas)) continue
    const novas = itensGanhos(new Set(acesso.permitidas), jaVista)
    if (novas.length) cargo.acesso = { ...acesso, permitidas: normalizarPermitidas([...acesso.permitidas, ...novas]) }
  }
  for (const f of colecao(banco, 'funcionarios')) {
    const excecoes = (f.acesso as { excecoes?: ExcecaoAcesso[] } | undefined)?.excecoes
    if (!Array.isArray(excecoes)) continue
    for (const e of excecoes) {
      if (e.tipo !== 'conceder' || e.encerradaEm || !Array.isArray(e.itens)) continue
      const tem = new Set(e.itens.map((i) => `${e.tela}/${i}`))
      const novos = itensGanhos(tem, jaVista, e.tela).map((chave) => chave.slice(e.tela.length + 1))
      e.itens = [...new Set([...e.itens, ...novos])]
    }
  }
  banco.versaoItensDivididos = VERSAO_ITENS_DIVIDIDOS
  return true
}

export async function garantirMigracaoAcessos() {
  const banco = await lerBanco()
  if (
    Number(banco.versaoAcessos) >= VERSAO_ACESSOS &&
    Number(banco.versaoTurnoCaixa) >= VERSAO_TURNO_CAIXA &&
    Number(banco.versaoReceberVendedor) >= VERSAO_RECEBER_VENDEDOR &&
    Number(banco.versaoAutorizarLinkCartao) >= VERSAO_AUTORIZAR_LINK_CARTAO &&
    Number(banco.versaoPermitidas) >= VERSAO_PERMITIDAS &&
    Number(banco.versaoExcecoes) >= VERSAO_EXCECOES &&
    Number(banco.versaoItensDivididos) >= VERSAO_ITENS_DIVIDIDOS &&
    !faltaCargoFixo(banco)
  ) {
    return
  }
  await alterarBanco((b) => {
    migrarAcessos(b)
    garantirCargosFixos(b)
    bloquearTurnoNosCargos(b)
    bloquearRecebimentoDoVendedorNosCargos(b)
    bloquearAutorizacaoDeLinkNosCargos(b)
    converterCargosParaPermitidas(b)
    converterExtrasEmExcecoes(b)
    ligarItensDivididos(b)
  })
}

// ─── Login e sessão ──────────────────────────────────────────────────────────

function dataBr(iso: string) {
  return iso.slice(0, 10).split('-').reverse().join('/')
}

/** Motivo de bloqueio do acesso, ou '' se pode entrar. */
export function motivoBloqueio(f: Registro, hoje: string): string {
  const acesso = f.acesso as (AcessoPessoa & { senhaHash?: string; aprovacao?: { status?: string } }) | undefined
  if (!acesso?.habilitado) {
    // O acesso liberado pelo Administrador (em qualquer tela) vale mais que o pedido da contratação.
    if (acesso?.aprovacao?.status === 'pendente') return 'Seu acesso ainda aguarda a aprovação do administrador.'
    if (acesso?.aprovacao?.status === 'recusado') return 'Seu acesso ao sistema não foi aprovado. Fale com o RH.'
    return 'Esta pessoa não tem acesso ao sistema.'
  }
  if (f.ativo === false) return 'Acesso bloqueado. Fale com o administrador.'
  const desligamento = f.dataDesligamento as string | null
  if (desligamento && desligamento <= hoje) return `Acesso encerrado: desligamento em ${dataBr(desligamento)}.`
  return ''
}

export function encontrarParaLogin(banco: Banco, identificador: string): Registro | undefined {
  const funcionarios = colecao(banco, 'funcionarios')
  const cpf = digitos(identificador)
  // Recontratado tem mais de um cadastro com o mesmo CPF: entra pelo vínculo em vigor.
  if (cpf.length === 11) return funcionarioDoCpf(funcionarios, cpf, hojeLocal())
  // Login antigo (e-mail/"admin") só vale enquanto a pessoa não tem CPF cadastrado.
  const id = normalizar(identificador)
  return funcionarios.find(
    (f) =>
      !digitos(f.cpf) &&
      (normalizar((f.acesso as AcessoPessoa | undefined)?.loginLegado) === id || (!!f.email && normalizar(f.email) === id))
  )
}

export function senhaConfere(f: Registro, senha: string): boolean {
  const hash = (f.acesso as { senhaHash?: string } | undefined)?.senhaHash
  return senhaBate(senha, hash)
}

export type ResultadoTrocaDeSenha = { ok: true } | { ok: false; mensagem: string; senhaAtualErrada?: boolean }

/**
 * A própria pessoa troca a senha dela (botão "Trocar senha"): exige a senha atual e
 * encerra as outras sessões dela, ficando só a que fez a troca.
 */
export function trocarPropriaSenha(banco: Banco, pessoaId: string, senhaAtual: string, senhaNova: string, tokenAtual: string | null): ResultadoTrocaDeSenha {
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === pessoaId)
  if (!pessoa) return { ok: false, mensagem: 'Só quem está cadastrado em Funcionários troca a senha por aqui.' }
  if (!senhaAtual || !senhaConfere(pessoa, senhaAtual)) return { ok: false, mensagem: 'A senha atual está incorreta.', senhaAtualErrada: true }
  if (senhaNova.length < 6) return { ok: false, mensagem: 'A nova senha precisa ter pelo menos 6 caracteres.' }
  if (senhaNova === senhaAtual) return { ok: false, mensagem: 'A nova senha precisa ser diferente da atual.' }
  if (ehSenhaDeExemplo(senhaNova)) return { ok: false, mensagem: MENSAGEM_SENHA_DE_EXEMPLO_NO_CADASTRO }
  pessoa.acesso = { ...((pessoa.acesso as Record<string, unknown> | undefined) ?? {}), senhaHash: hashSenha(senhaNova) }
  pessoa.updatedAt = new Date().toISOString()
  // Quem estava logado com a senha antiga em outro aparelho sai.
  encerrarSessoesDaPessoa(banco, pessoaId, tokenAtual)
  return { ok: true }
}

/** Encerra as sessões abertas da pessoa, menos a informada (a de quem está fazendo a troca). */
export function encerrarSessoesDaPessoa(banco: Banco, pessoaId: string, manterToken: string | null = null): void {
  for (const [token, sessao] of Object.entries(banco.sessoes ?? {})) {
    const dono = typeof sessao === 'object' && sessao ? sessao.pessoaId : sessao
    if (dono === pessoaId && token !== manterToken) delete banco.sessoes![token]
  }
}

/** Administrador que entra no sistema hoje e não tem data para sair. */
function administradorEmVigor(cargos: Registro[], f: Registro): boolean {
  if (!(f.acesso as AcessoPessoa | undefined)?.habilitado || f.ativo === false || f.dataDesligamento) return false
  const cargo = cargos.find((c) => c.id === f.cargoId)
  return acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, f as { acesso?: Partial<AcessoPessoa> }).administrador
}

/**
 * Trava dos administradores ao gravar ou excluir funcionário e cargo. Devolve o motivo da recusa ou '':
 *  - ninguém exclui nem inativa o próprio cadastro;
 *  - quem não é Administrador não exclui, inativa, desliga nem troca o CPF (o login) de um Administrador;
 *  - o sistema nunca fica sem nenhum Administrador com acesso.
 */
export function recusaPorAdministrador(
  banco: Banco,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  autor: { id: string; ehAdmin: boolean }
): string {
  const [recurso, id, acao] = segmentos
  if (metodo === 'GET' || !id || (recurso !== 'funcionarios' && recurso !== 'cargos')) return ''
  if (acao && acao !== 'ativo') return ''
  const existente = colecao(banco, recurso).find((r) => r.id === id)
  if (!existente) return ''
  const cargos = colecao(banco, 'cargos')
  const funcionarios = colecao(banco, 'funcionarios')

  let depois: Registro | null = null
  if (metodo !== 'DELETE') {
    if (acao === 'ativo') depois = { ...existente, ativo: corpo.ativo ?? corpo.active ?? existente.ativo === false }
    else {
      const acessoNovo = 'acesso' in corpo ? { ...((existente.acesso as object | undefined) ?? {}), ...((corpo.acesso as object | null) ?? { habilitado: false }) } : existente.acesso
      depois = { ...existente, ...corpo, id: existente.id, acesso: acessoNovo }
    }
  }

  if (recurso === 'funcionarios') {
    const inativou = !depois || (depois.ativo === false && existente.ativo !== false)
    if (id === autor.id && inativou) return `Você não pode ${depois ? 'inativar' : 'excluir'} o seu próprio cadastro.`
    if (!autor.ehAdmin && administradorEmVigor(cargos, existente)) {
      const mudouCpf = !!depois && digitos(depois.cpf) !== digitos(existente.cpf)
      const desligou = !!depois && (depois.dataDesligamento || null) !== (existente.dataDesligamento || null)
      if (inativou || mudouCpf || desligou) return 'Este cadastro é de um Administrador: só outro Administrador pode excluir, inativar, desligar ou trocar o CPF dele.'
    }
  }

  const trocar = (lista: Registro[]) => lista.flatMap((r) => (r.id === id ? (depois ? [depois] : []) : [r]))
  const cargosDepois = recurso === 'cargos' ? trocar(cargos) : cargos
  const pessoasDepois = recurso === 'funcionarios' ? trocar(funcionarios) : funcionarios
  const haviaAdmin = funcionarios.some((f) => administradorEmVigor(cargos, f))
  if (haviaAdmin && !pessoasDepois.some((f) => administradorEmVigor(cargosDepois, f))) {
    return 'Este é o último Administrador com acesso ao sistema. Dê acesso de Administrador a outra pessoa antes.'
  }
  return ''
}

export function montarPerfilPessoa(banco: Banco, f: Registro) {
  const cargo = colecao(banco, 'cargos').find((c) => c.id === f.cargoId)
  const acesso = acessoEfetivo(cargo as { acesso?: Partial<AcessoCargo> } | undefined, f as { acesso?: Partial<AcessoPessoa> })
  const ehAdmin = acesso.administrador
  const empresaIds = (f.empresaIds as string[] | undefined) ?? []
  return {
    usuario: {
      id: f.id,
      name: f.nome,
      email: f.email ?? '',
      active: f.ativo !== false,
      cargo: (cargo?.nome as string) ?? (f.cargo as string) ?? undefined,
      tema: f.tema ?? 'escuro',
      roles: [{ role: { name: ehAdmin ? 'admin' : String(cargo?.nome ?? 'sem-cargo') } }],
    },
    ehAdmin,
    /** Limite de desconto em % (null = sem limite, só o Administrador; cargo em branco = 0). */
    descontoMaximo: ehAdmin ? null : limiteDoCargo(cargo?.descontoMaximo),
    /** O cargo vê só os próprios orçamentos: a tela trava o campo "Vendedor" (o servidor já descarta a troca). */
    soMeusOrcamentos:
      !ehAdmin && escopoDoCargo((cargo ?? (f.cargo ? { nome: f.cargo } : undefined)) as Parameters<typeof escopoDoCargo>[0], 'orcamentos') === 'meus',
    paginasPermitidas: ehAdmin ? paginasPermitidas : paginasPermitidas.filter((p) => acesso.paginas.includes(p.chave)),
    permissoesEfetivas: ehAdmin ? [] : acesso.permissoes,
    /** Detalhe por tela: itens bloqueados ("tela/item"). Ver lib/liberacoes. */
    bloqueiosEfetivos: ehAdmin ? [] : acesso.bloqueios ?? [],
    /** Só uma preferência: quem não tem acesso a ela entra no padrão (services/autenticacao). */
    telaInicial: normalizarTelaInicial(cargo?.telaInicial),
    empresas: colecao(banco, 'empresas')
      .filter((e) => e.active !== false && (ehAdmin || !empresaIds.length || empresaIds.includes(String(e.id))))
      .map((e) => ({ company: { id: e.id, name: e.name, cnpj: e.cnpj, active: e.active !== false } })),
  }
}

/** Compatibilidade: telas antigas que listam "usuários" (ex.: escolher vendedor). */
export function listarComoUsuarios(banco: Banco) {
  const cargos = colecao(banco, 'cargos')
  const empresas = colecao(banco, 'empresas')
  const d = new Date()
  const hoje = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  return colecao(banco, 'funcionarios')
    .filter((f) => (f.acesso as AcessoPessoa | undefined)?.habilitado)
    .map((f) => {
      const cargo = cargos.find((c) => c.id === f.cargoId)
      return {
        id: f.id,
        name: f.nome,
        email: f.email ?? '',
        cargo: cargo?.nome ?? f.cargo ?? null,
        active: f.ativo !== false && !(f.dataDesligamento && String(f.dataDesligamento) <= hoje),
        roles: cargo ? [{ role: { id: cargo.id, name: cargo.nome } }] : [],
        companies: ((f.empresaIds as string[] | undefined) ?? []).map((id) => ({
          company: { id, name: empresas.find((e) => e.id === id)?.name ?? id },
        })),
      }
    })
}

/**
 * Prepara o corpo de criação/edição de funcionário: mescla o acesso sem perder a
 * senha gravada, gera o hash da senha nova e valida CPF/senha quando há acesso.
 */
export function prepararAcessoDoCorpo(corpo: Record<string, unknown>, existente: Registro | undefined): string {
  const acessoAtual = (existente?.acesso as (AcessoPessoa & { senhaHash?: string | null }) | undefined) ?? null
  // Acesso vazio (null) desliga o acesso, sem apagar a senha nem as exceções já gravadas.
  if (corpo.acesso === null && acessoAtual) corpo.acesso = { habilitado: false }
  const recebido = (corpo.acesso as Partial<AcessoPessoa> | undefined) ?? null
  const senhaNova = typeof corpo.senhaNova === 'string' ? corpo.senhaNova : ''
  delete corpo.senhaNova
  if (!recebido && !senhaNova) return ''

  const acesso = {
    habilitado: false,
    paginasExtras: [] as string[],
    permissoesExtras: [] as string[],
    loginLegado: acessoAtual?.loginLegado ?? null,
    ...(acessoAtual ?? {}),
    ...(recebido ?? {}),
    senhaHash: senhaNova ? hashSenha(senhaNova) : acessoAtual?.senhaHash ?? null,
    // Exceções só mudam pela rota própria (POST/DELETE /funcionarios/:id/excecoes), que guarda o histórico.
    excecoes: acessoAtual?.excecoes ?? [],
  }
  delete (acesso as { temSenha?: boolean }).temSenha
  if (senhaNova && senhaNova.length < 6) return 'A senha precisa ter pelo menos 6 caracteres.'
  // No sistema publicado o login recusa a senha de exemplo: avisar já aqui, e não só quando a pessoa tentar entrar.
  if (senhaNova && bloqueiaSenhaDeExemplo() && ehSenhaDeExemplo(senhaNova)) return MENSAGEM_SENHA_DE_EXEMPLO_NO_CADASTRO
  if (acesso.habilitado) {
    const cpf = digitos(corpo.cpf ?? existente?.cpf)
    if (!cpf && !acesso.loginLegado) return 'Para dar acesso ao sistema, informe o CPF (ele é o login).'
    if (!acesso.senhaHash) return 'Defina a senha de acesso.'
  }
  corpo.acesso = acesso
  return ''
}
