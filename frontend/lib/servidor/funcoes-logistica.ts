/**
 * Funções da logística na API local: cadastro (Configurações › Logística) e a leitura que a
 * convocação ativa usa para saber o que cada pessoa faz e o que é prioritário para ela.
 * Ver lib/funcoes-logistica.ts.
 */
import {
  ATIVIDADES_LOGISTICA,
  FUNCOES_LOGISTICA_PADRAO,
  juntarAtividades,
  validarFuncaoLogistica,
  type AtividadeLogistica,
  type FuncaoLogisticaCadastro,
} from '@/lib/funcoes-logistica'
import { montarPerfilPessoa } from '@/lib/servidor/acessos'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

export class ErroFuncaoLogistica extends Error {
  constructor(mensagem: string, public status = 400) {
    super(mensagem)
  }
}

type Resposta = { corpo: unknown; status?: number }

/** As funções cadastradas; enquanto ninguém gravou nada, valem as que vêm com o sistema. */
export function funcoesLogisticaDe(banco: Banco): FuncaoLogisticaCadastro[] {
  const gravadas = (banco as { funcoesLogistica?: FuncaoLogisticaCadastro[] }).funcoesLogistica
  if (!Array.isArray(gravadas) || !gravadas.length) return FUNCOES_LOGISTICA_PADRAO.map((f) => ({ ...f, atividades: [...f.atividades] }))
  return gravadas
}

/** Passa a gravar no banco (na primeira alteração, as funções do sistema entram junto). */
function funcoesGravadas(banco: Banco): FuncaoLogisticaCadastro[] {
  const lista = funcoesLogisticaDe(banco)
  ;(banco as { funcoesLogistica?: FuncaoLogisticaCadastro[] }).funcoesLogistica = lista
  return lista
}

/** Atividades do cargo, em ordem de prioridade. */
export function atividadesDoCargo(banco: Banco, cargo: Registro | undefined): AtividadeLogistica[] {
  const marcadas = (cargo?.funcoes as string[] | undefined) ?? []
  if (!marcadas.length) return []
  return juntarAtividades(funcoesLogisticaDe(banco).filter((f) => marcadas.includes(f.id)))
}

/** Atividades da pessoa (pelo cargo), em ordem de prioridade. */
export function atividadesDaPessoa(banco: Banco, pessoaId: string): AtividadeLogistica[] {
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === pessoaId)
  if (!pessoa) return []
  return atividadesDoCargo(banco, colecao(banco, 'cargos').find((c) => c.id === pessoa.cargoId))
}

function abreATela(banco: Banco, pessoaId: string, tela: string): boolean {
  const pessoa = colecao(banco, 'funcionarios').find((f) => f.id === pessoaId)
  if (!pessoa) return false
  const perfil = montarPerfilPessoa(banco, pessoa)
  return perfil.ehAdmin || perfil.paginasPermitidas.some((p) => p.chave === tela)
}

/** A pessoa pode contar entrada: o cargo abre a tela Contagens de entrada. */
export function podeContarEntrada(banco: Banco, pessoaId: string): boolean {
  return abreATela(banco, pessoaId, 'contagens')
}

function paraTela(banco: Banco, f: FuncaoLogisticaCadastro) {
  const cargos = colecao(banco, 'cargos').filter((c) => ((c.funcoes as string[] | undefined) ?? []).includes(f.id))
  return { ...f, cargos: cargos.map((c) => String(c.nome ?? '')) }
}

function exigirNomeLivre(lista: FuncaoLogisticaCadastro[], nome: string, ignorarId?: string) {
  const igual = lista.find((f) => f.id !== ignorarId && f.nome.trim().toLowerCase() === nome.toLowerCase())
  if (igual) throw new ErroFuncaoLogistica(`Já existe uma função com o nome "${igual.nome}".`, 409)
}

/** Rotas: GET /funcoes-logistica · POST /funcoes-logistica · PUT|PATCH /funcoes-logistica/:id · DELETE /funcoes-logistica/:id */
export function tratarFuncoesLogistica(banco: Banco, metodo: string, segmentos: string[], corpo: Record<string, unknown>): Resposta {
  const [, id] = segmentos
  if (metodo === 'GET' && !id) {
    return { corpo: { funcoes: funcoesLogisticaDe(banco).map((f) => paraTela(banco, f)), atividades: ATIVIDADES_LOGISTICA } }
  }
  if (metodo === 'POST' && !id) {
    const r = validarFuncaoLogistica(corpo)
    if ('erro' in r) throw new ErroFuncaoLogistica(r.erro)
    const lista = funcoesGravadas(banco)
    exigirNomeLivre(lista, r.dados.nome)
    const nova: FuncaoLogisticaCadastro = { id: novoId(), fixa: false, ...r.dados }
    lista.push(nova)
    return { corpo: { funcao: paraTela(banco, nova) }, status: 201 }
  }
  if (!id) throw new ErroFuncaoLogistica('Ação não suportada.', 405)

  const lista = funcoesGravadas(banco)
  const indice = lista.findIndex((f) => f.id === id)
  if (indice < 0) throw new ErroFuncaoLogistica('Função não encontrada.', 404)
  const atual = lista[indice]

  if (metodo === 'PUT' || metodo === 'PATCH') {
    const r = validarFuncaoLogistica({ ...atual, ...corpo })
    if ('erro' in r) throw new ErroFuncaoLogistica(r.erro)
    exigirNomeLivre(lista, r.dados.nome, atual.id)
    lista[indice] = { ...atual, ...r.dados }
    return { corpo: { funcao: paraTela(banco, lista[indice]) } }
  }
  if (metodo === 'DELETE') {
    if (atual.fixa) throw new ErroFuncaoLogistica('Esta função vem com o sistema: pode ser alterada ou desativada, mas não excluída.', 409)
    const usando = paraTela(banco, atual).cargos
    if (usando.length) throw new ErroFuncaoLogistica(`Função em uso no(s) cargo(s): ${usando.join(', ')}. Tire a função desses cargos antes de excluir.`, 409)
    lista.splice(indice, 1)
    return { corpo: { ok: true } }
  }
  throw new ErroFuncaoLogistica('Ação não suportada.', 405)
}
