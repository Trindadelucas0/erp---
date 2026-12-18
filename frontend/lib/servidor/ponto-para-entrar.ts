/**
 * Ponto para entrar no sistema, do lado do servidor: junta os dados do banco e aplica a regra
 * de lib/rh/ponto-para-entrar.ts. Usado no login (bloqueio), no perfil (aviso) e na
 * liberação de emergência do Administrador.
 */
import { hojeLocal } from '@/lib/logistica'
import type { Jornada } from '@/lib/rh/jornadas'
import {
  liberacaoValeHoje,
  situacaoPontoParaEntrar,
  type LiberacaoSemPonto,
  type SituacaoPontoParaEntrar,
} from '@/lib/rh/ponto-para-entrar'
import { montarPerfilPessoa } from '@/lib/servidor/acessos'
import { colecao, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { feriadosFolgaDoMes } from '@/lib/servidor/pessoas'

/** Liberação de emergência que vale hoje (a de outro dia já não conta). */
export function liberacaoSemPontoDeHoje(banco: Banco, data = hojeLocal()): LiberacaoSemPonto | null {
  const salva = banco.liberacaoLoginSemPonto as LiberacaoSemPonto | undefined
  return liberacaoValeHoje(salva, data) ? (salva as LiberacaoSemPonto) : null
}

export function pontoParaEntrarDaPessoa(banco: Banco, pessoa: Registro, data = hojeLocal()): SituacaoPontoParaEntrar {
  const jornada = (colecao(banco, 'jornadas') as unknown as Jornada[]).find((j) => j.id === pessoa.jornadaId)
  if (!jornada) return 'livre'
  const registro = colecao(banco, 'registrosPonto').find((r) => r.funcionarioId === pessoa.id && r.data === data)
  return situacaoPontoParaEntrar({
    ehAdmin: montarPerfilPessoa(banco, pessoa).ehAdmin,
    externo: !!pessoa.externo,
    jornada,
    data,
    feriados: feriadosFolgaDoMes(banco, data.slice(0, 7)),
    marcacoesHoje: Array.isArray(registro?.batidas) ? registro.batidas.length : 0,
    liberacao: liberacaoSemPontoDeHoje(banco, data),
  })
}

/** Grava a liberação de emergência de hoje. Devolve a mensagem de erro, ou null se gravou. */
export function liberarLoginSemPontoHoje(banco: Banco, administrador: Registro, motivo: string, data = hojeLocal()): string | null {
  const texto = motivo.trim()
  if (texto.length < 5) return 'Escreva o motivo da liberação (pelo menos 5 letras).'
  const liberacao: LiberacaoSemPonto = {
    data,
    motivo: texto.slice(0, 300),
    porId: String(administrador.id),
    porNome: String(administrador.nome ?? ''),
    em: new Date().toISOString(),
  }
  banco.liberacaoLoginSemPonto = liberacao
  return null
}

export function cancelarLiberacaoSemPonto(banco: Banco) {
  delete banco.liberacaoLoginSemPonto
}
