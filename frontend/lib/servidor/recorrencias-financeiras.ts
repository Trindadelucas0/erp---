/**
 * Recorrência financeira: despesa que se repete (aluguel, internet, contador) com fornecedor,
 * valor e dia de vencimento.
 *
 * Regra do negócio: a recorrência só vira conta a pagar quando a nota chega. Ao importar a nota
 * do fornecedor com o valor da recorrência (dentro da tolerância), na vigência, a Entrada casa as
 * duas e consolida sozinha: sem contagem e sem estoque, só a conta a pagar (ver
 * entradaPorRecorrencia em recebimento-compras). Aqui ficam o cadastro, a regra de casar e a
 * agenda do mês.
 */
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { numeroRecebido } from '@/lib/numero-brasileiro'

type Resposta = { corpo: unknown; status?: number }
const falha = (mensagem: string, status = 400): Resposta => ({ corpo: { mensagem }, status })

const COMPETENCIA = /^\d{4}-(0[1-9]|1[0-2])$/
const dinheiro = (v: number) => Math.round(v * 100) / 100
const numero = numeroRecebido
const lista = (banco: Banco) => colecao(banco, 'recorrenciasFinanceiras')

export type SituacaoAgenda = 'chegou' | 'aguardando' | 'atrasada'

export function competenciaDe(iso: unknown, agora = new Date()): string {
  const texto = String(iso ?? '')
  if (/^\d{4}-\d{2}/.test(texto)) return texto.slice(0, 7)
  return `${agora.getFullYear()}-${String(agora.getMonth() + 1).padStart(2, '0')}`
}

/** A regra espera nota nesta competência (AAAA-MM)? Anual: só no mês em que começou. */
export function valeNaCompetencia(rec: Registro, competencia: string): boolean {
  const inicio = String(rec.competenciaInicio ?? '')
  const fim = String(rec.competenciaFim ?? '')
  if (!COMPETENCIA.test(inicio) || competencia < inicio) return false
  if (fim && competencia > fim) return false
  if (rec.periodicidade === 'anual') return competencia.slice(5) === inicio.slice(5)
  return true
}

/** Quanto o valor da nota pode fugir do valor cadastrado (em reais). */
export function margemDaRecorrencia(rec: Registro): number {
  const tolerancia = Math.max(0, Number(rec.toleranciaPercentual) || 0)
  return dinheiro(((Number(rec.valor) || 0) * tolerancia) / 100)
}

const notasDaRecorrencia = (banco: Banco, recId: unknown, competencia: string) =>
  colecao(banco, 'recebimentosCompra').filter((n) => n.status !== 'cancelado' && n.recorrenciaFinanceiraId === recId && n.recorrenciaCompetencia === competencia)

/** Notas de serviço (NFS-e) já lançadas para a recorrência: vale a conta a pagar delas. */
const contasDeServico = (banco: Banco, recId: unknown, competencia: string) =>
  colecao(banco, 'contasAPagar').filter((c) => c.origem === 'nfse' && c.status !== 'cancelado' && c.recorrenciaFinanceiraId === recId && c.recorrenciaCompetencia === competencia)

/**
 * Recorrência que casa com a nota: mesmo fornecedor, habilitada, na vigência da competência da
 * emissão, valor dentro da tolerância e ainda sem nota nessa competência. Havendo mais de uma,
 * fica a de valor mais próximo.
 */
export function recorrenciaDaNota(banco: Banco, nota: Registro): { recorrencia: Registro; competencia: string } | null {
  if (!nota.fornecedorId) return null
  const competencia = competenciaDe(nota.emitidaEm)
  const valorNota = Number(nota.valorTotal) || 0
  const candidatas = lista(banco)
    .filter((rec) => rec.ativo !== false && rec.fornecedorPessoaId === nota.fornecedorId && valeNaCompetencia(rec, competencia))
    .map((rec) => ({ rec, diferenca: Math.abs(valorNota - (Number(rec.valor) || 0)) }))
    .filter((c) => c.diferenca <= margemDaRecorrencia(c.rec) + 0.005)
    .filter((c) => !notasDaRecorrencia(banco, c.rec.id, competencia).some((n) => n.id !== nota.id))
    .filter((c) => !contasDeServico(banco, c.rec.id, competencia).some((x) => x.origemId !== nota.id))
    .sort((a, b) => a.diferenca - b.diferenca)
  return candidatas.length ? { recorrencia: candidatas[0].rec, competencia } : null
}

/** Vencimento pelo dia da recorrência: no mês da emissão se o dia ainda não passou; senão, no mês seguinte. */
export function vencimentoDaRecorrencia(emissaoIso: string, dia: number): string {
  const [ano, mes, diaEmissao] = emissaoIso.slice(0, 10).split('-').map(Number)
  const d = Math.min(28, Math.max(1, Math.floor(dia) || 1))
  const data = new Date(ano, mes - 1 + (diaEmissao > d ? 1 : 0), d)
  return `${data.getFullYear()}-${String(data.getMonth() + 1).padStart(2, '0')}-${String(data.getDate()).padStart(2, '0')}`
}

function fornecedorDe(banco: Banco, id: unknown) {
  const f = colecao(banco, 'fornecedores').find((x) => x.id === id)
  if (!f) return null
  return {
    id: String(f.id),
    nome: String(f.razaoSocial ?? f.nome ?? ''),
    nomeFantasia: (f.nomeFantasia as string) ?? null,
    documento: (f.cnpj as string) ?? (f.cpf as string) ?? null,
  }
}

function planoDe(banco: Banco, id: unknown) {
  const p = id ? colecao(banco, 'planosFinanceiros').find((x) => x.id === id) : undefined
  return p ? { id: String(p.id), codigo: String(p.codigo ?? ''), nome: String(p.nome ?? '') } : null
}

function paraTela(banco: Banco, rec: Registro) {
  return {
    ...rec,
    descricao: String(rec.descricao ?? ''),
    toleranciaPercentual: Number(rec.toleranciaPercentual) || 0,
    planoFinanceiroId: (rec.planoFinanceiroId as string) ?? null,
    planoFinanceiro: planoDe(banco, rec.planoFinanceiroId),
    fornecedor: fornecedorDe(banco, rec.fornecedorPessoaId),
  }
}

const nomeDoFornecedor = (f: ReturnType<typeof fornecedorDe>) => f?.nomeFantasia || f?.nome || 'Fornecedor não encontrado'

/** Agenda da competência: cada regra habilitada e na vigência, com a nota que chegou (se chegou). */
export function agendaDoMes(banco: Banco, competencia: string, agora = new Date()) {
  const mesAtual = competenciaDe(null, agora)
  const itens = lista(banco)
    .filter((rec) => rec.ativo !== false && valeNaCompetencia(rec, competencia))
    .map((rec) => {
      const nota = notasDaRecorrencia(banco, rec.id, competencia)[0]
      const servico = nota ? undefined : contasDeServico(banco, rec.id, competencia)[0]
      const dia = Number(rec.diaVencimento) || 1
      const passou = competencia < mesAtual || (competencia === mesAtual && agora.getDate() > dia)
      const situacao: SituacaoAgenda = nota || servico ? 'chegou' : passou ? 'atrasada' : 'aguardando'
      const conta = nota ? colecao(banco, 'contasAPagar').find((c) => c.origem === 'recebimento_compra' && c.origemId === nota.id) : servico
      return {
        recorrenciaId: String(rec.id),
        fornecedorNome: nomeDoFornecedor(fornecedorDe(banco, rec.fornecedorPessoaId)),
        descricao: String(rec.descricao ?? ''),
        valor: Number(rec.valor) || 0,
        diaVencimento: dia,
        situacao,
        notaId: nota ? String(nota.id) : null,
        numeroNota: nota ? String(nota.numeroNota ?? '') : servico ? String(servico.numeroDocumento ?? '') : null,
        valorNota: nota ? Number(nota.valorTotal) || 0 : servico ? Number(servico.valorTotal) || 0 : null,
        contaCodigo: conta ? String(conta.codigo ?? '') : null,
      }
    })
    .sort((a, b) => a.diaVencimento - b.diaVencimento || a.fornecedorNome.localeCompare(b.fornecedorNome, 'pt-BR'))
  return {
    competencia,
    itens,
    totalEsperado: dinheiro(itens.reduce((s, i) => s + i.valor, 0)),
    quantidadeRegras: itens.length,
    quantidadeChegou: itens.filter((i) => i.situacao === 'chegou').length,
    quantidadeAtrasada: itens.filter((i) => i.situacao === 'atrasada').length,
  }
}

function validar(banco: Banco, corpo: Record<string, unknown>, idAtual?: string): { erro: string } | { dados: Record<string, unknown> } {
  const fornecedorPessoaId = String(corpo.fornecedorPessoaId ?? '')
  const fornecedor = fornecedorDe(banco, fornecedorPessoaId)
  if (!fornecedor) return { erro: 'Selecione um fornecedor cadastrado.' }
  const valor = numero(corpo.valor)
  if (!Number.isFinite(valor) || valor <= 0) return { erro: 'Informe um valor maior que zero.' }
  const tolerancia = corpo.toleranciaPercentual == null || corpo.toleranciaPercentual === '' ? 0 : numero(corpo.toleranciaPercentual)
  if (!Number.isFinite(tolerancia) || tolerancia < 0 || tolerancia > 50) return { erro: 'Tolerância de valor: de 0 a 50%.' }
  const periodicidade = corpo.periodicidade === 'anual' ? 'anual' : 'mensal'
  const dia = numero(corpo.diaVencimento)
  if (!Number.isInteger(dia) || dia < 1 || dia > 28) return { erro: 'Dia de vencimento: de 1 a 28.' }
  const inicio = String(corpo.competenciaInicio ?? '')
  if (!COMPETENCIA.test(inicio)) return { erro: 'Informe o mês de início da vigência.' }
  const fim = corpo.competenciaFim ? String(corpo.competenciaFim) : null
  if (fim && !COMPETENCIA.test(fim)) return { erro: 'Mês de fim da vigência inválido.' }
  if (fim && fim < inicio) return { erro: 'O fim da vigência não pode ser antes do início.' }
  const planoFinanceiroId = corpo.planoFinanceiroId ? String(corpo.planoFinanceiroId) : null
  if (planoFinanceiroId && !planoDe(banco, planoFinanceiroId)) return { erro: 'Plano financeiro não encontrado.' }
  const descricao = String(corpo.descricao ?? '').trim().slice(0, 120)
  const ativo = corpo.ativo !== false
  // Duas regras habilitadas do mesmo fornecedor com o mesmo valor: a nota não saberia com qual casar.
  const repetida = lista(banco).find(
    (r) => r.id !== idAtual && r.ativo !== false && ativo && r.fornecedorPessoaId === fornecedorPessoaId && Math.abs((Number(r.valor) || 0) - valor) < 0.005
  )
  if (repetida) return { erro: `Já existe uma recorrência habilitada de ${nomeDoFornecedor(fornecedor)} com este valor. Edite a que já existe.` }
  return {
    dados: {
      fornecedorPessoaId,
      descricao,
      planoFinanceiroId,
      valor: dinheiro(valor),
      toleranciaPercentual: Math.round(tolerancia * 100) / 100,
      periodicidade,
      diaVencimento: dia,
      competenciaInicio: inicio,
      competenciaFim: fim,
      ativo,
    },
  }
}

export async function tratarRecorrencias(
  metodo: string,
  segmentos: string[],
  params: URLSearchParams,
  corpo: Record<string, unknown>
): Promise<Resposta | null> {
  if (segmentos[0] !== 'recorrencias-financeiras') return null
  const [, id, acao] = segmentos
  if (metodo === 'GET') {
    const banco = await lerBanco()
    if (id === 'agenda') {
      const pedida = params.get('competencia') ?? ''
      return { corpo: { agenda: agendaDoMes(banco, COMPETENCIA.test(pedida) ? pedida : competenciaDe(null)) } }
    }
    if (id) {
      const rec = lista(banco).find((r) => r.id === id)
      return rec ? { corpo: { recorrencia: paraTela(banco, rec) } } : falha('Recorrência não encontrada.', 404)
    }
    const termo = (params.get('q') ?? '').trim().toLowerCase()
    const incluirInativos = params.get('incluirInativos') === 'true'
    const recorrencias = lista(banco)
      .filter((r) => incluirInativos || r.ativo !== false)
      .map((r) => paraTela(banco, r))
      .filter((r) => !termo || `${r.fornecedor?.nome ?? ''} ${r.fornecedor?.nomeFantasia ?? ''} ${r.fornecedor?.documento ?? ''} ${r.descricao}`.toLowerCase().includes(termo))
      .sort((a, b) => nomeDoFornecedor(a.fornecedor).localeCompare(nomeDoFornecedor(b.fornecedor), 'pt-BR'))
    return { corpo: { recorrencias, total: recorrencias.length } }
  }
  if (metodo === 'POST' && !id) {
    return alterarBanco((banco): Resposta => {
      const v = validar(banco, corpo)
      if ('erro' in v) return falha(v.erro)
      const agora = new Date().toISOString()
      const nova: Registro = { id: novoId(), ...v.dados, createdAt: agora, updatedAt: agora }
      lista(banco).push(nova)
      return { corpo: { recorrencia: paraTela(banco, nova) }, status: 201 }
    })
  }
  if (!id) return falha('Informe a recorrência.')
  if (metodo === 'PUT' || metodo === 'PATCH') {
    return alterarBanco((banco): Resposta => {
      const rec = lista(banco).find((r) => r.id === id)
      if (!rec) return falha('Recorrência não encontrada.', 404)
      if (acao === 'ativo') {
        // Desabilitar sempre pode; habilitar confere de novo (fornecedor ainda existe, sem regra repetida).
        if (corpo.ativo !== false) {
          const v = validar(banco, { ...rec, ativo: true }, String(rec.id))
          if ('erro' in v) return falha(v.erro)
        }
        rec.ativo = corpo.ativo !== false
      } else if (acao) {
        return falha('Ação não encontrada.', 404)
      } else {
        const v = validar(banco, corpo, String(rec.id))
        if ('erro' in v) return falha(v.erro)
        Object.assign(rec, v.dados)
      }
      rec.updatedAt = new Date().toISOString()
      return { corpo: { recorrencia: paraTela(banco, rec) } }
    })
  }
  if (metodo === 'DELETE') {
    return alterarBanco((banco): Resposta => {
      const todas = lista(banco)
      const i = todas.findIndex((r) => r.id === id)
      if (i < 0) return falha('Recorrência não encontrada.', 404)
      const usada = ['recebimentosCompra', 'contasAPagar'].some((nome) => colecao(banco, nome).some((n) => n.recorrenciaFinanceiraId === id))
      if (usada) return falha('Esta recorrência já recebeu nota. Desabilite-a em vez de excluir.', 409)
      todas.splice(i, 1)
      return { corpo: { ok: true } }
    })
  }
  return falha('Use GET, POST, PUT ou DELETE nesta rota.', 405)
}
