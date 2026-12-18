/**
 * Servidor: limites de valor e escopo de dados do cargo de quem está usando o sistema.
 * As regras em si ficam em lib/regras-cargo (as mesmas que a tela do cargo mostra).
 */
import { escopoDoCargo, limiteDoCargoPara, type CampoLimite, type Escopo } from '@/lib/regras-cargo'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'

type CargoRegras = Parameters<typeof limiteDoCargoPara>[0] & Parameters<typeof escopoDoCargo>[0]

function cargoDaPessoa(banco: Banco, pessoa: Registro | undefined): CargoRegras | undefined {
  if (!pessoa) return undefined
  return colecao(banco, 'cargos').find((c) => c.id === pessoa.cargoId) as CargoRegras | undefined
}

/** Limite de valor da pessoa (null = sem limite: Administrador ou cargo com o campo em branco). */
export function limiteValorDaPessoa(banco: Banco, pessoa: Registro | undefined, campo: CampoLimite): number | null {
  if (!pessoa) return null
  return limiteDoCargoPara(cargoDaPessoa(banco, pessoa), campo)
}

/** Escopo da pessoa numa tela ("todos" para o Administrador e para quem não tem cargo com escopo). */
export function escopoDaPessoa(banco: Banco, pessoa: Registro | undefined, tela: string): Escopo {
  if (!pessoa) return 'todos'
  return escopoDoCargo(cargoDaPessoa(banco, pessoa), tela)
}
