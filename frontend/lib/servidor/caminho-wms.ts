/**
 * Caminho do depósito e tipos de endereço.
 *
 *  - Caminho: a ordem em que a pessoa anda. Vem da árvore de endereços (campo `sequencia`
 *    de departamento, rua, prédio, nível e apartamento — a ordem arrastada na tela Endereços
 *    WMS). Em serpentina, as ruas alternam o sentido: sobe uma, desce a outra, sem voltar
 *    vazio ao começo. Endereço fora da árvore cai na ordem do código, depois dos demais.
 *  - Tipo do endereço: armazenagem (padrão) ou área especial — recebimento, expedição,
 *    avaria e quarentena. Área especial não entra na separação nem na guarda dirigida;
 *    avaria e quarentena também não contam como disponível para venda, nem o que está em
 *    endereço bloqueado ou inativo.
 */
import { compararEnderecos } from '@/lib/missoes-separacao'
import { normalizarCodigo } from '@/lib/logistica'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

export const TIPOS_ENDERECO = ['armazenagem', 'recebimento', 'expedicao', 'avaria', 'quarentena'] as const
export type TipoEndereco = (typeof TIPOS_ENDERECO)[number]

export const ROTULO_TIPO_ENDERECO: Record<TipoEndereco, string> = {
  armazenagem: 'Armazenagem',
  recebimento: 'Recebimento',
  expedicao: 'Expedição',
  avaria: 'Avaria',
  quarentena: 'Quarentena',
}

export function tipoEnderecoValido(valor: unknown): TipoEndereco {
  return (TIPOS_ENDERECO as readonly string[]).includes(String(valor)) ? (valor as TipoEndereco) : 'armazenagem'
}

/** Cadastro do endereço (apartamento) pelo código completo. */
export function cadastroDoEndereco(banco: Banco, codigo: unknown): Registro | undefined {
  if (!codigo) return undefined
  const alvo = normalizarCodigo(codigo)
  return colecao(banco, 'enderecosWms').find((a) => a.codigoCompleto && normalizarCodigo(a.codigoCompleto) === alvo)
}

export function tipoDoEndereco(banco: Banco, codigo: unknown): TipoEndereco {
  return tipoEnderecoValido(cadastroDoEndereco(banco, codigo)?.tipoEndereco)
}

/** Códigos (normalizados) dos endereços que são área especial, com o tipo de cada um. */
export function areasEspeciais(banco: Banco): Map<string, TipoEndereco> {
  const mapa = new Map<string, TipoEndereco>()
  for (const a of colecao(banco, 'enderecosWms')) {
    const tipo = tipoEnderecoValido(a.tipoEndereco)
    if (tipo !== 'armazenagem' && a.codigoCompleto) mapa.set(normalizarCodigo(a.codigoCompleto), tipo)
  }
  return mapa
}

/** Primeiro endereço ativo do tipo (ex.: a área de recebimento), na ordem do código. */
export function areaDoTipo(banco: Banco, tipo: TipoEndereco): string | null {
  const codigos = colecao(banco, 'enderecosWms')
    .filter((a) => tipoEnderecoValido(a.tipoEndereco) === tipo && (a.status ?? 'ativo') === 'ativo' && a.codigoCompleto)
    .map((a) => String(a.codigoCompleto))
    .sort(compararEnderecos)
  return codigos[0] ?? null
}

/** Endereços (códigos normalizados) com o cadastro bloqueado ou inativo: ninguém separa nem repõe neles. */
export function enderecosForaDeUso(banco: Banco): Set<string> {
  return new Set(
    colecao(banco, 'enderecosWms')
      .filter((a) => a.codigoCompleto && (a.status ?? 'ativo') !== 'ativo')
      .map((a) => normalizarCodigo(a.codigoCompleto))
  )
}

const FORA_DA_VENDA = ['avaria', 'quarentena']

/** Avaria e quarentena: a mercadoria está na loja, mas não é para vender. */
export const areaForaDaVenda = (tipo: TipoEndereco | undefined) => !!tipo && FORA_DA_VENDA.includes(tipo)

/**
 * Guarda de devolução com problema que foi cancelada: a mercadoria continua na loja, sem lugar, e
 * não volta à venda. Sai desta conta quando a guarda é reaberta e termina (na avaria ou como perfeita).
 */
export function defeitoComGuardaCancelada(banco: Banco, r: Registro): boolean {
  if (r.status !== 'cancelada' || r.tipoOperacao !== 'armazenagem' || !r.devolucaoId || !r.produtoId) return false
  const condicao = condicaoDaDevolvida(banco, r)
  return !!condicao && condicao !== 'perfeita'
}

/**
 * Mercadoria devolvida com problema que já entrou no estoque e ainda não foi guardada (por
 * produto): não está na área de avaria, mas também não volta à venda. Cancelar a guarda não muda isso.
 */
export function comProblemaAGuardar(banco: Banco): Map<string, number> {
  const total = new Map<string, number>()
  for (const r of colecao(banco, 'requisicoes')) {
    if (!r.devolucaoId || !r.produtoId || r.tipoOperacao !== 'armazenagem' || r.status === 'concluida') continue
    const condicao = condicaoDaDevolvida(banco, r)
    if (condicao && condicao !== 'perfeita') total.set(String(r.produtoId), (total.get(String(r.produtoId)) ?? 0) + (Number(r.quantidade) || 0))
  }
  return total
}

/** Condição da mercadoria de uma guarda de devolução: a de quem guarda (nesta vez ou antes de reabrir) ou a da baixa. */
export function condicaoDaDevolvida(banco: Banco, r: Registro): string | null {
  type Conferencia = Record<string, { qualidade?: { condicao?: string } | null } | undefined>
  const condicao = (q: unknown) => (q as { condicao?: string } | null | undefined)?.condicao
  const deQuemGuarda = condicao(r.qualidade) ?? condicao(r.qualidadeAnterior)
  if (deQuemGuarda) return deQuemGuarda
  const d = colecao(banco, 'devolucoesVenda').find((x) => x.id === r.devolucaoId)
  return (d?.conferencia as Conferencia | undefined)?.[String(r.devolucaoItemId)]?.qualidade?.condicao ?? null
}

/**
 * Quanto de cada produto está na loja mas não pode ser vendido: em avaria ou quarentena, em endereço
 * bloqueado ou inativo, ou devolvido com problema. Única conta do "bloqueado" do disponível.
 */
export function foraDaVendaPorProduto(banco: Banco): Map<string, number> {
  const total = comProblemaAGuardar(banco)
  const areas = areasEspeciais(banco)
  const foraDeUso = enderecosForaDeUso(banco)
  if (areas.size || foraDeUso.size) {
    for (const s of colecao(banco, 'saldosEndereco')) {
      const codigo = normalizarCodigo(s.endereco)
      if (!foraDeUso.has(codigo) && !areaForaDaVenda(areas.get(codigo))) continue
      const id = String(s.produtoId)
      total.set(id, (total.get(id) ?? 0) + (Number(s.quantidade) || 0))
    }
  }
  return total
}

/** O mesmo, de um produto só. */
export function bloqueadoEmAreas(banco: Banco, produtoId: string): number {
  return Math.round((foraDaVendaPorProduto(banco).get(produtoId) ?? 0) * 1000) / 1000
}

// ─── Caminho ─────────────────────────────────────────────────────────────────

export type ParametrosCaminho = { serpentina: boolean }

export function parametrosCaminho(banco: Banco): ParametrosCaminho {
  const p = (banco.caminhoWms as Partial<ParametrosCaminho> | undefined) ?? {}
  return { serpentina: p.serpentina === true }
}

const porSequencia = (a: Registro, b: Registro) =>
  (Number(a.sequencia) || 0) - (Number(b.sequencia) || 0) || String(a.codigo).localeCompare(String(b.codigo), undefined, { numeric: true })

/** Endereços da árvore na ordem do caminho (códigos completos). */
export function enderecosNoCaminho(banco: Banco, parametros = parametrosCaminho(banco)): string[] {
  const filhosDe = new Map<string, Registro[]>()
  for (const n of colecao(banco, 'estruturaWms')) {
    const pai = String(n.parentId ?? '')
    filhosDe.set(pai, [...(filhosDe.get(pai) ?? []), n])
  }
  const apsDe = new Map<string, Registro[]>()
  for (const a of colecao(banco, 'enderecosWms')) {
    const nivel = String(a.nivelId ?? '')
    apsDe.set(nivel, [...(apsDe.get(nivel) ?? []), a])
  }
  const filhos = (id: string) => [...(filhosDe.get(id) ?? [])].sort(porSequencia)
  const ordem: string[] = []
  for (const departamento of filhos('')) {
    filhos(departamento.id).forEach((rua, indice) => {
      const predios = filhos(rua.id)
      // Serpentina: ruas em posição par vão do começo ao fim; as ímpares voltam.
      if (parametros.serpentina && indice % 2 === 1) predios.reverse()
      for (const predio of predios) {
        for (const nivel of filhos(predio.id)) {
          for (const ap of [...(apsDe.get(nivel.id) ?? [])].sort(porSequencia)) {
            if (ap.codigoCompleto) ordem.push(String(ap.codigoCompleto))
          }
        }
      }
    })
  }
  return ordem
}

/** Compara dois endereços pela ordem do caminho (monte uma vez e use em toda a ordenação). */
export function comparadorDoCaminho(banco: Banco): (a: string | null | undefined, b: string | null | undefined) => number {
  const posicao = new Map<string, number>()
  enderecosNoCaminho(banco).forEach((codigo, i) => posicao.set(normalizarCodigo(codigo), i))
  return (a, b) => {
    const pa = a ? posicao.get(normalizarCodigo(a)) : undefined
    const pb = b ? posicao.get(normalizarCodigo(b)) : undefined
    if (pa != null && pb != null) return pa - pb
    if (pa != null) return -1
    if (pb != null) return 1
    return compararEnderecos(a, b)
  }
}
