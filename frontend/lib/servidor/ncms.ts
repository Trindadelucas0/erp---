/**
 * Cadastro de NCM na API local (ver lib/ncm.ts):
 *
 *   GET    /ncms?busca=&ativos=1     → { ncms } (com quantos produtos usam cada um)
 *   POST   /ncms                     → cadastra
 *   PUT    /ncms/:id                 → altera (o código não muda)
 *   DELETE /ncms/:id                 → exclui (só se nenhum produto usa)
 *   POST   /ncms/em-massa            → { ids, alteracoes } aplica os parâmetros em vários
 *
 * Na primeira vez, os NCMs que os produtos já usam entram no cadastro com a parametrização
 * padrão (tributado), para nada parar.
 */
import {
  aplicarEdicaoEmMassa,
  formatarNcm,
  somenteDigitos,
  validarNcm,
  validarParametros,
  PARAMETROS_NCM_PADRAO,
  type Ncm,
  type ParametrosFiscaisNcm,
} from '@/lib/ncm'
import { colecao, novoId, type Banco } from '@/lib/servidor/banco-json'

export class ErroNcm extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

const agora = () => new Date().toISOString()

function lista(banco: Banco): Ncm[] {
  return colecao(banco, 'ncms') as unknown as Ncm[]
}

/** Na primeira vez: os NCMs que os produtos já usam entram no cadastro. Devolve se mudou. */
export function garantirNcmsDosProdutos(banco: Banco): boolean {
  if (Array.isArray(banco.ncms)) return false
  const ncms: Ncm[] = []
  for (const p of colecao(banco, 'produtos')) {
    const codigo = somenteDigitos(p.ncm)
    if (codigo.length !== 8 || ncms.some((n) => n.codigo === codigo)) continue
    ncms.push({
      ...PARAMETROS_NCM_PADRAO,
      id: novoId(),
      codigo,
      descricao: `NCM ${formatarNcm(codigo)} (importado dos produtos — revise a descrição e os parâmetros)`,
      ativo: true,
      createdAt: agora(),
      updatedAt: agora(),
    })
  }
  banco.ncms = ncms
  return true
}

/** Parâmetros por código (só ativos), para o cálculo da nota. */
export function parametrosPorNcm(banco: Banco): Record<string, ParametrosFiscaisNcm> {
  const mapa: Record<string, ParametrosFiscaisNcm> = {}
  for (const n of lista(banco)) if (n.ativo !== false) mapa[n.codigo] = n
  return mapa
}

export function ncmsAtivos(banco: Banco): Set<string> {
  return new Set(lista(banco).filter((n) => n.ativo !== false).map((n) => n.codigo))
}

/** Produto só aceita NCM cadastrado e ativo. Devolve o erro em texto ou ''. */
export function conferirNcmDoProduto(banco: Banco, ncm: unknown): string {
  const codigo = somenteDigitos(ncm)
  if (!codigo) return ''
  if (codigo.length !== 8) return 'NCM deve ter 8 dígitos.'
  const n = lista(banco).find((x) => x.codigo === codigo)
  if (!n) return `NCM ${formatarNcm(codigo)} não está cadastrado. Cadastre em Configurações › Fiscal › NCM.`
  if (n.ativo === false) return `NCM ${formatarNcm(codigo)} está inativo. Reative em Configurações › Fiscal › NCM.`
  return ''
}

function usoPorNcm(banco: Banco): Map<string, number> {
  const uso = new Map<string, number>()
  for (const p of colecao(banco, 'produtos')) {
    const codigo = somenteDigitos(p.ncm)
    if (codigo) uso.set(codigo, (uso.get(codigo) ?? 0) + 1)
  }
  return uso
}

export function tratarNcms(banco: Banco, metodo: string, segmentos: string[], params: URLSearchParams, corpo: Record<string, unknown>): Resposta {
  const [, id] = segmentos
  const ncms = lista(banco)

  if (metodo === 'GET' && !id) {
    const uso = usoPorNcm(banco)
    const termo = (params.get('busca') ?? params.get('q') ?? '').trim().toLowerCase()
    const digitosTermo = somenteDigitos(termo)
    let resultado = [...ncms]
    if (params.get('ativos') === '1') resultado = resultado.filter((n) => n.ativo !== false)
    if (termo) resultado = resultado.filter((n) => n.descricao.toLowerCase().includes(termo) || (digitosTermo && n.codigo.startsWith(digitosTermo)))
    resultado.sort((a, b) => a.codigo.localeCompare(b.codigo))
    return { corpo: { ncms: resultado.map((n) => ({ ...n, produtos: uso.get(n.codigo) ?? 0 })), total: resultado.length } }
  }

  if (metodo === 'POST' && id === 'em-massa') {
    const ids = Array.isArray(corpo.ids) ? (corpo.ids as unknown[]).map(String) : []
    if (!ids.length) throw new ErroNcm('Selecione pelo menos um NCM.')
    const alteracoesBrutas = (corpo.alteracoes ?? {}) as Record<string, unknown>
    const { valores, erro } = validarParametros(alteracoesBrutas, true)
    if (erro) throw new ErroNcm(erro)
    const alteracoes: Partial<ParametrosFiscaisNcm> & { ativo?: boolean } = { ...valores }
    if (typeof alteracoesBrutas.ativo === 'boolean') alteracoes.ativo = alteracoesBrutas.ativo
    if (!Object.keys(alteracoes).length) throw new ErroNcm('Escolha pelo menos um campo para alterar.')
    const alvos = ncms.filter((n) => ids.includes(n.id))
    if (alvos.length !== ids.length) throw new ErroNcm('Algum NCM selecionado não existe mais. Atualize a lista.', 404)
    if (alteracoes.ativo === false) {
      const uso = usoPorNcm(banco)
      const emUso = alvos.filter((n) => (uso.get(n.codigo) ?? 0) > 0)
      if (emUso.length) {
        throw new ErroNcm(`Não dá para inativar NCM usado em produtos: ${emUso.map((n) => formatarNcm(n.codigo)).join(', ')}.`, 409)
      }
    }
    // Confere todos antes de gravar: ou altera todos, ou nenhum.
    const novos = alvos.map((n) => aplicarEdicaoEmMassa(n, alteracoes))
    const problema = novos.find((r) => r.erro)
    if (problema) throw new ErroNcm(problema.erro)
    for (const { ncm } of novos) {
      const atual = ncms.find((n) => n.id === ncm.id)!
      Object.assign(atual, ncm, { updatedAt: agora() })
    }
    return { corpo: { alterados: novos.length } }
  }

  if (metodo === 'POST' && !id) {
    const { valores, erro } = validarNcm(corpo)
    if (erro) throw new ErroNcm(erro)
    if (ncms.some((n) => n.codigo === valores.codigo)) throw new ErroNcm(`O NCM ${formatarNcm(valores.codigo)} já está cadastrado.`, 409)
    const novo: Ncm = { ...valores, id: novoId(), createdAt: agora(), updatedAt: agora() }
    ncms.push(novo)
    return { corpo: { ncm: novo }, status: 201 }
  }

  const atual = ncms.find((n) => n.id === id)
  if (!atual) throw new ErroNcm('NCM não encontrado.', 404)

  if (metodo === 'GET') return { corpo: { ncm: atual } }

  if (metodo === 'PUT' || metodo === 'PATCH') {
    const { valores, erro } = validarNcm({ ...atual, ...corpo, codigo: atual.codigo })
    if (erro) throw new ErroNcm(erro)
    if (valores.ativo === false && atual.ativo !== false) {
      const emUso = usoPorNcm(banco).get(atual.codigo) ?? 0
      if (emUso) throw new ErroNcm(`${emUso} produto(s) usam o NCM ${formatarNcm(atual.codigo)}. Troque o NCM deles antes de inativar.`, 409)
    }
    Object.assign(atual, valores, { updatedAt: agora() })
    return { corpo: { ncm: atual } }
  }

  if (metodo === 'DELETE') {
    const emUso = usoPorNcm(banco).get(atual.codigo) ?? 0
    if (emUso) throw new ErroNcm(`${emUso} produto(s) usam o NCM ${formatarNcm(atual.codigo)}. Troque o NCM deles antes de excluir.`, 409)
    ncms.splice(ncms.indexOf(atual), 1)
    return { corpo: { ok: true } }
  }

  throw new ErroNcm('Ação não suportada.', 405)
}
