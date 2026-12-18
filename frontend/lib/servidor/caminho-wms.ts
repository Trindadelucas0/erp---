/**
 * Caminho do depósito e tipos de endereço.
 *
 *  - Caminho: a ordem em que a pessoa anda. Vem da árvore de endereços (campo `sequencia`
 *    de departamento, rua, prédio, nível e apartamento — a ordem arrastada na tela Endereços
 *    WMS). Em serpentina, as ruas alternam o sentido: sobe uma, desce a outra, sem voltar
 *    vazio ao começo. Endereço fora da árvore cai na ordem do código, depois dos demais.
 *  - Tipo do endereço: armazenagem (padrão) ou área especial — recebimento, expedição,
 *    avaria e quarentena. Área especial não entra na separação nem na guarda dirigida;
 *    avaria e quarentena também não contam como disponível para venda.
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

/** Quanto do produto está parado em avaria ou quarentena (não pode ser vendido). */
export function bloqueadoEmAreas(banco: Banco, produtoId: string): number {
  const areas = areasEspeciais(banco)
  if (!areas.size) return 0
  let total = 0
  for (const s of colecao(banco, 'saldosEndereco')) {
    if (s.produtoId !== produtoId) continue
    const tipo = areas.get(normalizarCodigo(s.endereco))
    if (tipo === 'avaria' || tipo === 'quarentena') total += Number(s.quantidade) || 0
  }
  return Math.round(total * 1000) / 1000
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
