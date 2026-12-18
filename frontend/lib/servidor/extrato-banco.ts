/**
 * Extrato e saldo direto do banco (o banco escolhido para o serviço na tela Bancos; hoje, Banco Inter).
 *
 *   GET  /conciliacao-bancaria/banco            → se o serviço está ligado, em qual conta, e o que falta
 *   GET  /conciliacao-bancaria/banco/saldo      → saldo da conta no banco, agora
 *   POST /conciliacao-bancaria/banco/extrato    { dataDe, dataAte } → traz os lançamentos para a conciliação
 *   POST /parametros-boleto/:id/testar-extrato  → prova que a conexão tem a permissão de extrato
 *
 * Os lançamentos entram como um extrato importado (mesma lista dos arquivos CSV/OFX), na conta do
 * sistema ligada ao serviço. O que já foi trazido antes não entra de novo.
 */
import { alterarBanco, colecao, lerBanco, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { rotuloBancoParametro } from '@/lib/parametros-boleto'
import { conectorExtratoDoBanco, credenciaisDoParametro, faltasDaConexao, faltasDoExtrato } from '@/lib/servidor/boleto-bancos'
import { gravarLinhasDoExtrato } from '@/lib/servidor/conciliacao-bancaria'
import { hojeLocalFinanceiro } from '@/lib/servidor/financeiro-vendas'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })
const mensagemDe = (e: unknown) => (e instanceof Error ? e.message : 'Erro inesperado ao falar com o banco.')
const DIA_MS = 86_400_000
const ehData = (t: string) => /^\d{4}-\d{2}-\d{2}$/.test(t) && !Number.isNaN(new Date(`${t}T12:00:00Z`).getTime())
const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`
const reais = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

/**
 * O banco conectado que entrega o extrato de uma conta do sistema (cada banco conectado tem a sua).
 * Sem conta informada, vale o primeiro com o extrato ligado.
 */
function parametroDoExtrato(banco: Banco, contaId = ''): Registro | null {
  return (
    colecao(banco, 'parametrosBoleto').find((x) => x.extratoAtivo === true && x.ativo !== false && (!contaId || String(x.extratoContaId ?? '') === contaId)) ?? null
  )
}

/** O serviço está pronto para esta conta? Devolve também a frase do que falta, para a tela mostrar. */
export function situacaoDoExtratoDoBanco(banco: Banco, contaId = ''): { ativo: boolean; motivo: string; bancoNome: string; contaEmpresaId: string; parametro: Registro | null } {
  const p = parametroDoExtrato(banco, contaId)
  if (!p) return { ativo: false, motivo: '', bancoNome: '', contaEmpresaId: '', parametro: null }
  const bancoNome = rotuloBancoParametro(String(p.banco ?? ''))
  const contaEmpresaId = String(p.extratoContaId ?? '')
  const faltas = faltasDoExtrato(p)
  if (!faltas.length && !colecao(banco, 'contas').some((c) => c.id === contaEmpresaId)) faltas.push('conta do sistema (a escolhida não existe mais)')
  if (faltas.length) {
    return { ativo: false, motivo: `O extrato pelo banco está ligado, mas falta ${faltas.join(', ')} em Configurações › Integrações › Bancos.`, bancoNome, contaEmpresaId, parametro: null }
  }
  return { ativo: true, motivo: '', bancoNome, contaEmpresaId, parametro: p }
}

export async function saldoNoBanco(contaId = ''): Promise<Resposta> {
  const situacao = situacaoDoExtratoDoBanco(await lerBanco(), contaId)
  if (!situacao.ativo || !situacao.parametro) return falha(situacao.motivo || 'O extrato pelo banco não está ligado. Escolha o banco em Configurações › Integrações › Bancos.', 409)
  const conector = conectorExtratoDoBanco(situacao.parametro.banco)
  if (!conector) return falha('O banco escolhido ainda não tem extrato no sistema.', 409)
  try {
    const saldo = await conector.saldo(credenciaisDoParametro(situacao.parametro), hojeLocalFinanceiro())
    return { corpo: { saldo: { ...saldo, consultadoEm: new Date().toISOString(), bancoNome: situacao.bancoNome, contaEmpresaId: situacao.contaEmpresaId } } }
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
}

export async function buscarExtratoNoBanco(corpo: Record<string, unknown>, usuarioNome: string): Promise<Resposta> {
  const de = String(corpo.dataDe ?? '').slice(0, 10)
  const pedidoAte = String(corpo.dataAte ?? '').slice(0, 10)
  if (!ehData(de) || !ehData(pedidoAte)) return falha('Informe a data inicial e a data final.')
  if (de > pedidoAte) return falha('A data inicial é depois da data final.')
  const hoje = hojeLocalFinanceiro()
  if (de > hoje) return falha('O período ainda não começou: o banco só tem lançamentos até hoje.')
  // O banco não tem lançamento futuro: um período que passa de hoje é buscado só até hoje.
  const ate = pedidoAte > hoje ? hoje : pedidoAte
  const situacao = situacaoDoExtratoDoBanco(await lerBanco(), String(corpo.contaEmpresaId ?? ''))
  if (!situacao.ativo || !situacao.parametro) return falha(situacao.motivo || 'O extrato pelo banco não está ligado para esta conta. Ligue em Configurações › Integrações › Bancos.', 409)
  const conector = conectorExtratoDoBanco(situacao.parametro.banco)
  if (!conector) return falha('O banco escolhido ainda não tem extrato no sistema.', 409)
  const dias = Math.round((new Date(`${ate}T12:00:00Z`).getTime() - new Date(`${de}T12:00:00Z`).getTime()) / DIA_MS) + 1
  if (dias > conector.diasMaximos) return falha(`O ${situacao.bancoNome} entrega até ${conector.diasMaximos} dias por busca. Você pediu ${dias}: busque em partes.`)

  let lancamentos
  try {
    lancamentos = await conector.extrato(credenciaisDoParametro(situacao.parametro), de, ate)
  } catch (e) {
    return falha(mensagemDe(e), 502)
  }
  const lidas = lancamentos.map((l) => ({ data: l.data, historico: l.historico, documento: l.documento, valor: l.valor, idBanco: l.idNoBanco || undefined }))
  if (!lidas.length) return { corpo: { importadas: 0, duplicadas: 0, extratoId: null, contaEmpresaId: situacao.contaEmpresaId, noBanco: 0 } }

  return alterarBanco((banco): Resposta => {
    // Confere de novo dentro da gravação: o serviço pode ter sido trocado enquanto o banco respondia.
    const agora = situacaoDoExtratoDoBanco(banco, situacao.contaEmpresaId)
    if (!agora.ativo || agora.parametro?.id !== situacao.parametro?.id || agora.contaEmpresaId !== situacao.contaEmpresaId) {
      return falha('O banco do extrato foi alterado durante a busca. Busque de novo.', 409)
    }
    const conta = colecao(banco, 'contas').find((c) => c.id === agora.contaEmpresaId)!
    const resultado = gravarLinhasDoExtrato(banco, conta, lidas, {
      arquivo: `${agora.bancoNome} (${dataBr(de)} a ${dataBr(ate)})`,
      origem: 'banco',
      usuario: usuarioNome,
    })
    return { corpo: { ...resultado, contaEmpresaId: agora.contaEmpresaId, noBanco: lidas.length }, status: resultado.importadas ? 201 : 200 }
  })
}

export async function testarExtratoDoParametro(parametroId: string): Promise<Resposta> {
  const banco = await lerBanco()
  const p = colecao(banco, 'parametrosBoleto').find((x) => x.id === parametroId)
  if (!p) return falha('Banco conectado não encontrado.', 404)
  const conector = conectorExtratoDoBanco(p.banco)
  if (!conector) return { corpo: { sucesso: false, mensagem: 'Este banco ainda não tem extrato e saldo no sistema.' } }
  const faltas = faltasDaConexao(p)
  if (faltas.length) return { corpo: { sucesso: false, mensagem: `Falta salvar no banco conectado: ${faltas.join(', ')}.` } }
  try {
    const saldo = await conector.saldo(credenciaisDoParametro(p), hojeLocalFinanceiro())
    return { corpo: { sucesso: true, mensagem: `${conector.nome} respondeu: saldo disponível de ${reais(saldo.disponivel)}. As credenciais têm a permissão de extrato.` } }
  } catch (e) {
    return { corpo: { sucesso: false, mensagem: mensagemDe(e) } }
  }
}

/** Rotas /conciliacao-bancaria/banco… (as que falam com o banco e por isso ficam fora da gravação). */
export async function tratarExtratoDoBanco(metodo: string, segmentos: string[], corpo: Record<string, unknown>, usuario: Registro, contaId = ''): Promise<Resposta> {
  const acao = segmentos[2]
  if (metodo === 'GET' && !acao) {
    const { ativo, motivo, bancoNome, contaEmpresaId } = situacaoDoExtratoDoBanco(await lerBanco(), contaId)
    return { corpo: { ativo, motivo, bancoNome, contaEmpresaId } }
  }
  if (metodo === 'GET' && acao === 'saldo') return saldoNoBanco(contaId)
  if (metodo === 'POST' && acao === 'extrato') return buscarExtratoNoBanco(corpo, String(usuario.nome ?? usuario.name ?? ''))
  return falha('Rota do extrato pelo banco não encontrada.', 404)
}
