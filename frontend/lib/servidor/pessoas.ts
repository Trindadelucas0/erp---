/**
 * Rotas especiais da seção Pessoas (RH) na API local.
 * O CRUD simples (jornadas, cargos, regras, ponto, férias...) fica no genérico.
 *
 *   GET|PUT /configuracoes-rh            → salário mínimo, tabela do INSS
 *   GET      /configuracoes-rh/salario-minimo-oficial → valor publicado pelo Banco Central
 *   GET|POST|PUT|DELETE /linhas-transporte[/:id]  → linhas e tarifas do vale-transporte
 *   GET      /vale-transporte                → trajetos, linhas e configuração do VT
 *   PUT      /vale-transporte/config         → teto por dia e local da empresa
 *   POST     /vale-transporte/linhas-df      → { raio } linhas do DF no Ponto perto da empresa
 *   POST     /vale-transporte/importar-linhas-df → { linhas } importa as escolhidas
 *   PUT      /vale-transporte/:id/declaracao → RH registra a declaração do funcionário
 *   POST     /vale-transporte/:id/aprovar    → RH aprova o trajeto (motivo se ajustou)
 *   GET|PUT /feriados/:ano              → calendário de feriados (trabalha/folga e feriados locais)
 *   GET      /meu-ponto                  → marcações de hoje (o ponto é registrado só no terminal de ponto)
 *   POST    /registros-ponto/ajustar     → gestor inclui/desconsidera marcações ou abona, com motivo
 *   POST    /admissoes/:id/concluir      → valida e cria o funcionário
 *   POST    /contracheques/gerar         → calcula os contracheques da competência
 *   POST    /contracheques/:id/fechar    → trava o contracheque
 */
import { aindaTrabalha, pendenciasDaAdmissao, vinculoEncerrado, type Admissao } from '@/lib/rh/admissao'
import { faltasNoPeriodo, periodosAquisitivos, validarProgramacao, type ProgramacaoFerias } from '@/lib/rh/ferias'
import {
  CONFIG_FOLHA_PADRAO,
  calcularContracheque,
  completarConfigFolha,
  diasDeContratoNoMes,
  regraDoCargo,
  validarConfigFolha,
  type ConfigFolha,
  type RegraComissao,
  type RegraSalario,
} from '@/lib/rh/folha'
import { JORNADA_VAZIA, validarJornada, type Jornada } from '@/lib/rh/jornadas'
import { rotuloLiberacao } from '@/lib/liberacoes'
import { interpretarSerieSalarioMinimo, urlSalarioMinimoBc, type SalarioMinimoOficial } from '@/lib/rh/salario-minimo-bc'
import {
  completarVt,
  custoAprovadoDia,
  custoDia,
  limparTrechos,
  situacaoVt,
  trajetoAjustado,
  validarConfigVt,
  validarLinha,
  validarTrechos,
  vtVazio,
  type ConfigValeTransporte,
  type LinhaTransporte,
  type TipoConducao,
  type ValeTransporteFuncionario,
} from '@/lib/rh/vale-transporte'
import { linhasProximas, nomeParaCadastro, urlPercursosNaCaixa, type LinhaDf } from '@/lib/rh/linhas-df'
import { datasDeFolga, feriadosDoAno, validarFeriadoLocal, type CalendarioAno, type DecisaoFeriado } from '@/lib/rh/feriados'
import {
  TIPOS_ABONO,
  apurarMes,
  batidasEfetivas,
  ordenarBatidas,
  planejarAjustes,
  proximaMarcacao,
  validarBatida,
  type AjustePonto,
  type RegistroPonto,
} from '@/lib/rh/ponto'
import { marcacoesPorTurno, somarDias } from '@/lib/rh/turnos'
import { alterarBanco, colecao, hashSenha, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { contasDaPessoa, gravarContasDaPessoa, type ContaBancariaPessoa } from '@/lib/servidor/contas-pessoa'
import { comissaoDoMes } from '@/lib/servidor/vendas-gestao'
import { apuradorDePremios } from '@/lib/servidor/premiacoes'
import { completarConfigComissao, descreverRegra, type ConfigComissaoVendas } from '@/lib/vendas/comissao'

type Resposta = { corpo: unknown; status?: number }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

/** Data e hora locais do servidor (o ERP roda na máquina da empresa). */
function agoraLocal() {
  const d = new Date()
  const dois = (n: number) => String(n).padStart(2, '0')
  return {
    data: `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`,
    hora: `${dois(d.getHours())}:${dois(d.getMinutes())}`,
  }
}

export function configFolha(banco: Banco): ConfigFolha {
  return completarConfigFolha(banco.configFolha as Partial<ConfigFolha> | undefined)
}

function calendarioDoAno(banco: Banco, ano: number): CalendarioAno {
  const salvo = ((banco.calendarioFeriados ?? {}) as Record<string, CalendarioAno>)[String(ano)]
  return { decisoes: salvo?.decisoes ?? {}, locais: salvo?.locais ?? [] }
}

/** Feriados de folga da competência (AAAA-MM), para o ponto e o VA/VT. */
export function feriadosFolgaDoMes(banco: Banco, competencia: string): string[] {
  const ano = Number(competencia.slice(0, 4))
  return datasDeFolga(feriadosDoAno(ano, calendarioDoAno(banco, ano))).filter((d) => d.startsWith(competencia))
}

function jornadaDoFuncionario(banco: Banco, funcionarioId: string): Jornada | null {
  const f = colecao(banco, 'funcionarios').find((x) => x.id === funcionarioId)
  return (colecao(banco, 'jornadas') as unknown as Jornada[]).find((j) => j.id === f?.jornadaId) ?? null
}

/** Feriados de folga entre duas datas (vários anos), para contar as faltas do período aquisitivo. */
function feriadosFolgaEntre(banco: Banco, inicio: string, fim: string): string[] {
  const datas: string[] = []
  for (let ano = Number(inicio.slice(0, 4)); ano <= Number(fim.slice(0, 4)); ano++) datas.push(...datasDeFolga(feriadosDoAno(ano, calendarioDoAno(banco, ano))))
  return datas
}

export function linhasTransporte(banco: Banco): LinhaTransporte[] {
  return (colecao(banco, 'linhasTransporte') as unknown as LinhaTransporte[]).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
}

function configVt(banco: Banco): ConfigValeTransporte {
  const c = banco.configValeTransporte as Partial<ConfigValeTransporte> | undefined
  return { tetoDia: c?.tetoDia ?? null, localEmpresa: c?.localEmpresa ?? null }
}

/** Local para buscar as linhas: o do VT, senão o ponto de saída do frete. */
function localDaEmpresa(banco: Banco): { latitude: number; longitude: number; descricao: string; origem: 'vale-transporte' | 'frete' } | null {
  const vt = configVt(banco).localEmpresa
  if (vt) return { ...vt, origem: 'vale-transporte' }
  const frete = (banco.configFrete as { origem?: { latitude?: number; longitude?: number; descricao?: string } | null } | undefined)?.origem
  if (frete && Number.isFinite(frete.latitude) && Number.isFinite(frete.longitude)) {
    return { latitude: Number(frete.latitude), longitude: Number(frete.longitude), descricao: String(frete.descricao ?? 'Ponto de saída do frete'), origem: 'frete' }
  }
  return null
}

/** Linhas do DF no Ponto (Semob) que passam a até `raioM` do local da empresa. */
async function buscarLinhasDf(local: { latitude: number; longitude: number }, raioM: number): Promise<LinhaDf[] | null> {
  try {
    const resposta = await fetch(urlPercursosNaCaixa(local, raioM), { signal: AbortSignal.timeout(45000), cache: 'no-store' })
    if (!resposta.ok) return null
    const dados = (await resposta.json()) as { features?: unknown[] }
    if (!Array.isArray(dados.features)) return null
    return linhasProximas(dados.features as Parameters<typeof linhasProximas>[0], local, raioM)
  } catch {
    return null
  }
}

/** Nomes de quem tem a linha no trajeto (declarado ou aprovado), inclusive em admissões abertas. */
function quemUsaLinha(banco: Banco, linhaId: string): string[] {
  const nomes: string[] = []
  for (const f of colecao(banco, 'funcionarios')) {
    const vt = completarVt(f.valeTransporte as Partial<ValeTransporteFuncionario> | undefined)
    if ([...vt.declarado, ...(vt.aprovado ?? [])].some((t) => t.linhaId === linhaId)) nomes.push(String(f.nome))
  }
  for (const a of colecao(banco, 'admissoes')) {
    if (limparTrechos(a.vtTrajeto).some((t) => t.linhaId === linhaId) && !['concluida', 'cancelada'].includes(String(a.status))) nomes.push(`${String(a.nome || 'admissão')} (admissão)`)
  }
  return nomes
}

/** Consulta ao BC guardada por 6 horas (a série muda no máximo uma vez por mês). */
let cacheSalarioMinimo: { em: number; dado: SalarioMinimoOficial } | null = null

async function salarioMinimoDoBancoCentral(): Promise<SalarioMinimoOficial | null> {
  if (cacheSalarioMinimo && Date.now() - cacheSalarioMinimo.em < 6 * 60 * 60 * 1000) return cacheSalarioMinimo.dado
  try {
    const resposta = await fetch(urlSalarioMinimoBc(), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), cache: 'no-store' })
    if (!resposta.ok) return null
    const dado = interpretarSerieSalarioMinimo(await resposta.json())
    if (dado) cacheSalarioMinimo = { em: Date.now(), dado }
    return dado
  } catch {
    return null
  }
}

function somenteDigitos(v: unknown) {
  return String(v ?? '').replace(/\D/g, '')
}

const SEM_LIBERACAO = 'Seu acesso não permite esta ação'

export async function tratarPessoas(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  ehAdmin: boolean,
  /** Itens que o cargo de quem pede não libera ("controle-ponto/abonar"…); vazio para o Administrador. */
  bloqueios: readonly string[] = []
): Promise<Resposta | null> {
  const [recurso, id, acao] = segmentos

  // Calendário de feriados do ano: decisões (trabalha/folga) e feriados estaduais/municipais.
  if (recurso === 'feriados' && id && !acao) {
    const ano = Number(id)
    if (!Number.isInteger(ano) || ano < 2000 || ano > 2100) return falha('Ano inválido.')
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const cal = calendarioDoAno(banco, ano)
      return { corpo: { ano, feriados: feriadosDoAno(ano, cal), calendario: cal } }
    }
    if (metodo === 'PUT') {
      const decisoes: Record<string, DecisaoFeriado> = {}
      for (const [data, d] of Object.entries((corpo.decisoes ?? {}) as Record<string, unknown>)) {
        if (data.startsWith(`${ano}-`) && (d === 'folga' || d === 'trabalha')) decisoes[data] = d
      }
      const locais: CalendarioAno['locais'] = []
      for (const f of Array.isArray(corpo.locais) ? (corpo.locais as Record<string, unknown>[]) : []) {
        const local = { data: String(f.data ?? ''), nome: String(f.nome ?? '').trim().slice(0, 80), tipo: f.tipo === 'municipal' ? ('municipal' as const) : ('estadual' as const) }
        const erro = validarFeriadoLocal(local, ano)
        if (erro) return falha(`${local.nome || 'Feriado local'}: ${erro}`)
        locais.push(local)
      }
      const cal: CalendarioAno = { decisoes, locais }
      await alterarBanco((banco) => {
        const todos = (banco.calendarioFeriados ?? {}) as Record<string, CalendarioAno>
        todos[String(ano)] = cal
        banco.calendarioFeriados = todos
      })
      return { corpo: { ano, feriados: feriadosDoAno(ano, cal), calendario: cal, ok: true } }
    }
    return null
  }

  // ─── Vale-transporte: linhas e tarifas ─────────────────────────────────────
  if (recurso === 'linhas-transporte') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      // O teto vai junto para a aprovação da contratação avisar quando o trajeto passa dele.
      return { corpo: { linhas: linhasTransporte(banco), tetoDia: configVt(banco).tetoDia } }
    }
    const dados = {
      nome: String(corpo.nome ?? '').trim().slice(0, 80),
      tipo: String(corpo.tipo ?? '') as TipoConducao,
      tarifa: Math.round(Number(corpo.tarifa) * 100) / 100,
      ativa: corpo.ativa !== false,
    }
    if (metodo === 'POST' && !id) {
      const erro = validarLinha(dados)
      if (erro) return falha(erro)
      const linha: LinhaTransporte = { id: novoId(), ...dados }
      await alterarBanco((b) => {
        colecao(b, 'linhasTransporte').push(linha as unknown as Registro)
      })
      return { corpo: { linha }, status: 201 }
    }
    if ((metodo === 'PUT' || metodo === 'PATCH') && id) {
      const erro = validarLinha(dados)
      if (erro) return falha(erro)
      let achou = false
      await alterarBanco((b) => {
        const l = colecao(b, 'linhasTransporte').find((x) => x.id === id)
        if (!l) return
        Object.assign(l, dados)
        achou = true
      })
      return achou ? { corpo: { linha: { id, ...dados } } } : falha('Linha não encontrada.', 404)
    }
    if (metodo === 'DELETE' && id) {
      const banco = await lerBanco()
      const quem = quemUsaLinha(banco, id)
      if (quem.length) return falha(`Esta linha está no trajeto de ${quem.slice(0, 3).join(', ')}${quem.length > 3 ? ' e outros' : ''}. Marque como inativa em vez de excluir.`, 409)
      await alterarBanco((b) => {
        b.linhasTransporte = colecao(b, 'linhasTransporte').filter((x) => x.id !== id)
      })
      return { corpo: { ok: true } }
    }
    return null
  }

  // ─── Vale-transporte: trajetos dos funcionários e aprovação do RH ──────────
  if (recurso === 'vale-transporte') {
    if (metodo === 'GET' && !id) {
      const banco = await lerBanco()
      const linhas = linhasTransporte(banco)
      const funcionarios = colecao(banco, 'funcionarios')
        .filter((f) => !f.externo && aindaTrabalha(f, agoraLocal().data))
        .map((f) => {
          const vt = completarVt(f.valeTransporte as Partial<ValeTransporteFuncionario> | undefined)
          return {
            id: String(f.id),
            nome: String(f.nome ?? ''),
            cargo: String(f.cargo ?? ''),
            optaValeTransporte: !!f.optaValeTransporte,
            situacao: situacaoVt(!!f.optaValeTransporte, vt),
            ...vt,
            custoDeclarado: custoDia(vt.declarado, linhas),
            custoAprovado: vt.aprovado ? custoDia(vt.aprovado, linhas) : null,
          }
        })
        .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'))
      return { corpo: { linhas, config: configVt(banco), funcionarios } }
    }
    if (id === 'config' && (metodo === 'PUT' || metodo === 'PATCH')) {
      const atual = configVt(await lerBanco())
      // Cada campo só muda se vier no corpo (o teto e o local são salvos em lugares diferentes da tela).
      const teto =
        !('tetoDia' in corpo) ? atual.tetoDia : corpo.tetoDia === null || corpo.tetoDia === '' ? null : Math.round(Number(corpo.tetoDia) * 100) / 100
      const l = corpo.localEmpresa as { latitude?: unknown; longitude?: unknown; descricao?: unknown } | null | undefined
      const localEmpresa = !('localEmpresa' in corpo)
        ? atual.localEmpresa ?? null
        : l
          ? { latitude: Number(l.latitude), longitude: Number(l.longitude), descricao: String(l.descricao ?? 'Local da empresa').slice(0, 120) }
          : null
      const config: ConfigValeTransporte = { tetoDia: teto, localEmpresa }
      const erro = validarConfigVt(config)
      if (erro) return falha(erro)
      await alterarBanco((b) => {
        b.configValeTransporte = config
      })
      return { corpo: { config } }
    }
    // Linhas do DF no Ponto que passam perto da empresa (só consulta; importar é outra rota).
    // POST porque o raio vem no corpo ({ raio }).
    if (id === 'linhas-df' && metodo === 'POST') {
      const banco = await lerBanco()
      const local = localDaEmpresa(banco)
      if (!local) {
        return falha('Informe o local da empresa (coordenadas do Google Maps) ou marque o ponto de saída do frete em Configurações › Logística › Veículos e frete.')
      }
      const raio = Math.min(2000, Math.max(100, Math.round(Number(corpo.raio ?? 500)) || 500))
      const linhas = await buscarLinhasDf(local, raio)
      if (!linhas) return falha('O DF no Ponto (Semob) não respondeu agora. Tente de novo em alguns minutos ou cadastre as linhas à mão.', 502)
      const jaCadastradas = linhasTransporte(banco)
        .map((l) => l.codigoDf)
        .filter((c): c is string => !!c)
      return { corpo: { local, raio, linhas, jaCadastradas } }
    }
    // Importa as linhas escolhidas (as já importadas, pelo número, ficam como estão).
    if (id === 'importar-linhas-df' && metodo === 'POST') {
      const pedidas = Array.isArray(corpo.linhas) ? (corpo.linhas as Record<string, unknown>[]).slice(0, 500) : []
      if (!pedidas.length) return falha('Escolha pelo menos uma linha para importar.')
      const novas: LinhaTransporte[] = []
      for (const p of pedidas) {
        const numero = String(p.numero ?? '').trim().slice(0, 20)
        const linha: LinhaTransporte = {
          id: novoId(),
          nome: nomeParaCadastro({ numero, nome: String(p.nome ?? '').trim() }),
          tipo: 'onibus',
          tarifa: Math.round(Number(p.tarifa) * 100) / 100,
          ativa: true,
          codigoDf: numero,
        }
        const erro = !numero ? 'Linha sem número.' : validarLinha(linha)
        if (erro) return falha(`Linha ${numero || '?'}: ${erro}`)
        novas.push(linha)
      }
      let importadas = 0
      await alterarBanco((b) => {
        const lista = colecao(b, 'linhasTransporte')
        const existentes = new Set(lista.map((l) => String(l.codigoDf ?? '')).filter(Boolean))
        for (const l of novas) {
          if (existentes.has(String(l.codigoDf))) continue
          lista.push(l as unknown as Registro)
          existentes.add(String(l.codigoDf))
          importadas++
        }
      })
      return { corpo: { importadas, ignoradas: novas.length - importadas } }
    }
    // RH registra o que o funcionário declarou (usa ou não; trajeto). O aprovado continua valendo até nova aprovação.
    if (id && acao === 'declaracao' && (metodo === 'PUT' || metodo === 'POST')) {
      const opta = corpo.optaValeTransporte === true
      const trechos = limparTrechos(corpo.trechos)
      const banco = await lerBanco()
      if (opta) {
        const erro = validarTrechos(trechos, linhasTransporte(banco))
        if (erro) return falha(erro)
      }
      return gravarVt(id, (f, vt, agora, por) => {
        f.optaValeTransporte = opta
        if (opta) {
          vt.declarado = trechos
          vt.declaradoEm = agora
        }
        vt.historico.push({ em: agora, por, texto: opta ? `Declaração registrada: ${trechos.length} condução(ões).` : 'Não usa vale-transporte.' })
      })
    }
    // RH define e aprova o trajeto num passo só (funcionário já contratado): vale no contracheque na hora.
    // { optaValeTransporte, trechos, motivo }. O motivo só é pedido quando havia uma declaração
    // pendente do funcionário e o RH aprova um trajeto diferente dela.
    if (id && acao === 'aprovar' && metodo === 'POST') {
      const banco = await lerBanco()
      const f = colecao(banco, 'funcionarios').find((x) => x.id === id)
      if (!f) return falha('Funcionário não encontrado.', 404)
      const opta = corpo.optaValeTransporte === undefined ? !!f.optaValeTransporte : corpo.optaValeTransporte === true
      if (!opta) {
        return gravarVt(id, (fx, vt, agora, por) => {
          fx.optaValeTransporte = false
          vt.historico.push({ em: agora, por, texto: 'Não usa vale-transporte.' })
        })
      }
      const trechos = limparTrechos(corpo.trechos)
      const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
      const linhas = linhasTransporte(banco)
      const erro = validarTrechos(trechos, linhas, false)
      if (erro) return falha(erro)
      const atual = completarVt(f.valeTransporte as Partial<ValeTransporteFuncionario> | undefined)
      const pendente = situacaoVt(true, atual) === 'aguardando' && atual.declarado.length > 0
      const ajustado = pendente && trajetoAjustado(atual.declarado, trechos)
      if (ajustado && !motivo) return falha('O trajeto aprovado é diferente do que o funcionário declarou: informe o motivo (ex.: linha mais barata no mesmo trajeto).')
      return gravarVt(id, (fx, vt, agora, por) => {
        fx.optaValeTransporte = true
        // Sem declaração pendente, o que o RH registra é a declaração do funcionário e a aprovação ao mesmo tempo.
        if (!pendente) {
          vt.declarado = trechos
          vt.declaradoEm = agora
        }
        vt.aprovado = trechos
        vt.aprovadoEm = agora
        vt.aprovadoPor = por
        vt.motivoAjuste = ajustado ? motivo : ''
        vt.historico.push({
          em: agora,
          por,
          texto: `Trajeto aprovado: R$ ${custoDia(trechos, linhas).toFixed(2).replace('.', ',')} por dia${ajustado ? ` (ajustado: ${motivo})` : ''}.`,
        })
      })
    }
    return null
  }

  async function gravarVt(
    funcionarioId: string,
    mudar: (f: Registro, vt: ValeTransporteFuncionario, agora: string, por: string) => void
  ): Promise<Resposta> {
    let achou = false
    await alterarBanco((b) => {
      const f = colecao(b, 'funcionarios').find((x) => x.id === funcionarioId)
      if (!f) return
      const vt = completarVt(f.valeTransporte as Partial<ValeTransporteFuncionario> | undefined)
      const agora = new Date().toISOString()
      mudar(f, vt, agora, String(usuario.nome ?? usuario.id))
      f.valeTransporte = vt
      f.updatedAt = agora
      achou = true
    })
    return achou ? { corpo: { ok: true } } : falha('Funcionário não encontrado.', 404)
  }

  // Regras de comissão: as de Pessoas › Salários › aba "Comissão de vendas" (GET|PUT /comissao-vendas).
  // Esta rota só lista, para a regra de salário escolher.
  if (recurso === 'regras-comissao') {
    if (metodo !== 'GET') return falha('As regras de comissão são cadastradas em Pessoas › Salários › aba “Comissão de vendas”.', 405)
    const banco = await lerBanco()
    const config = completarConfigComissao(banco.configComissaoVendas as Partial<ConfigComissaoVendas>)
    const regras = config.regras.map((r) => ({ id: r.id, nome: r.nome, descricao: descreverRegra(r) }))
    return { corpo: { regras, total: regras.length } }
  }

  // Salário mínimo publicado pelo Banco Central (só consulta; quem salva é o RH).
  if (recurso === 'configuracoes-rh' && id === 'salario-minimo-oficial') {
    if (metodo !== 'GET') return null
    const oficial = await salarioMinimoDoBancoCentral()
    if (!oficial) return falha('Não foi possível consultar o Banco Central agora. Tente de novo mais tarde ou digite o valor.', 502)
    return { corpo: { ...oficial, fonte: 'Banco Central do Brasil (SGS, série 1619)' } }
  }

  if (recurso === 'configuracoes-rh') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return { corpo: { config: configFolha(banco), padrao: CONFIG_FOLHA_PADRAO } }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      const nova = completarConfigFolha(corpo as Partial<ConfigFolha>)
      const erro = validarConfigFolha(nova)
      if (erro) return falha(erro)
      await alterarBanco((banco) => {
        banco.configFolha = nova
      })
      return { corpo: { config: nova, ok: true } }
    }
    return null
  }

  // Meu ponto: quem está logado consulta as próprias marcações de hoje.
  if (recurso === 'meu-ponto' && !id) {
    const funcionarioId = String(usuario.id ?? '')
    const { data, hora } = agoraLocal()
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const funcionario = colecao(banco, 'funcionarios').find((f) => f.id === funcionarioId && !f.externo)
      if (!funcionario) return { corpo: { funcionario: null } }
      const registro = colecao(banco, 'registrosPonto').find((r) => r.funcionarioId === funcionarioId && r.data === data)
      const batidas = ordenarBatidas((registro?.batidas as string[]) ?? [])
      const jornada = colecao(banco, 'jornadas').find((j) => j.id === funcionario.jornadaId)
      return {
        corpo: {
          funcionario: { id: funcionario.id, nome: funcionario.nome },
          data,
          hora,
          batidas,
          proxima: proximaMarcacao(batidas),
          jornada: jornada ? String(jornada.nome ?? '') : null,
        },
      }
    }
    if (metodo === 'POST') {
      // O ponto só é registrado no terminal de ponto (/terminal-ponto), com a digital.
      return { corpo: { mensagem: 'Registre o ponto no terminal de ponto.' }, status: 405 }
    }
    return null
  }

  // Gestão do ponto: o gestor inclui ou desconsidera marcações e abona faltas, sempre com motivo.
  // As marcações originais não se apagam (Portaria 671/2021).
  if (recurso === 'registros-ponto' && id === 'ajustar' && metodo === 'POST') {
    const funcionarioId = String(corpo.funcionarioId ?? '')
    const data = String(corpo.data ?? '').slice(0, 10)
    const motivo = String(corpo.motivo ?? '').trim()
    if (!funcionarioId || !/^\d{4}-\d{2}-\d{2}$/.test(data)) return falha('Informe o funcionário e a data.')
    if (data > agoraLocal().data) return falha('Não é possível ajustar o ponto de um dia que ainda não chegou.')
    if (funcionarioId === usuario.id && !ehAdmin) return falha('Você não pode ajustar o seu próprio ponto. Peça ao seu gestor.', 403)
    const desejadas = Array.isArray(corpo.batidas) ? (corpo.batidas as unknown[]).map(String) : []
    if (desejadas.some((h) => validarBatida(h))) return falha('Horário inválido. Use HH:MM.')
    if (new Set(desejadas).size !== desejadas.length) return falha('Há marcações repetidas.')
    const pedidoAbono = corpo.abono as { tipo?: string; motivo?: string } | null | undefined
    if (pedidoAbono && !TIPOS_ABONO.some((t) => t.valor === pedidoAbono.tipo)) return falha('Escolha o tipo do abono.')
    // O que a tela mostrava ao abrir o dia. Quem não envia (agente, telas antigas) segue sem esta conferência.
    const vistas = Array.isArray(corpo.batidasVistas) ? ordenarBatidas((corpo.batidasVistas as unknown[]).map(String)) : null
    let mudouNaTela = false
    let mensagemErro = ''
    const registro = await alterarBanco((banco) => {
      if (!colecao(banco, 'funcionarios').some((f) => f.id === funcionarioId)) {
        mensagemErro = 'Funcionário não encontrado.'
        return null
      }
      // Folha fechada: o ponto do mês não muda enquanto o contracheque não for reaberto.
      const folhaFechada = (competencia: string) => {
        if (!colecao(banco, 'contracheques').some((c) => c.funcionarioId === funcionarioId && c.competencia === competencia && c.status === 'fechado')) return false
        mensagemErro = `O contracheque de ${competencia.split('-').reverse().join('/')} deste funcionário está fechado. Reabra o contracheque em Pessoas › Contra cheques antes de ajustar o ponto.`
        return true
      }
      if (folhaFechada(data.slice(0, 7))) return null
      const registros = colecao(banco, 'registrosPonto')
      let r = registros.find((x) => x.funcionarioId === funcionarioId && x.data === data)
      const atuais = ordenarBatidas((r?.batidas as string[]) ?? [])
      const mudancas = planejarAjustes(atuais, ordenarBatidas(desejadas))
      const abonoAtual = (r?.abono as { tipo?: string } | null | undefined) ?? null
      if (vistas && (vistas.join() !== atuais.join() || ((corpo.abonoVisto as string | null | undefined) ?? null) !== (abonoAtual?.tipo ?? null))) {
        mudouNaTela = true
        mensagemErro = `O ponto deste dia mudou depois que você abriu a tela (marcações agora: ${atuais.join(', ') || 'nenhuma'}). Nada foi salvo. Confira e ajuste de novo.`
        return null
      }
      const mudaAbono = (abonoAtual?.tipo ?? null) !== (pedidoAbono?.tipo ?? null)
      if (!mudancas.length && !mudaAbono) {
        mensagemErro = 'Nada mudou neste dia.'
        return null
      }
      // Marcação e abono são liberações separadas do cargo: confere só o que de fato muda.
      const itemNegado = mudancas.length && bloqueios.includes('controle-ponto/ajustar') ? 'controle-ponto/ajustar' : mudaAbono && bloqueios.includes('controle-ponto/abonar') ? 'controle-ponto/abonar' : ''
      if (itemNegado) {
        mensagemErro = `${SEM_LIBERACAO} (${rotuloLiberacao(itemNegado)}).`
        return null
      }
      if (!motivo) {
        mensagemErro = 'Informe o motivo do ajuste (fica registrado no histórico do ponto).'
        return null
      }
      // A saída da madrugada do dia 1 é do turno do dia 30: também não muda uma folha vizinha já fechada.
      const vizinhos = [somarDias(data, -1), somarDias(data, 1)].filter((d) => d.slice(0, 7) !== data.slice(0, 7))
      if (vizinhos.length && mudancas.length) {
        const jornada = jornadaDoFuncionario(banco, funcionarioId)
        const doFuncionario = registros
          .filter((x) => x.funcionarioId === funcionarioId && x.data !== data)
          .map((x) => ({ data: String(x.data), batidas: (x.batidas as string[]) ?? [] }))
        const turnoCom = (batidas: string[], dia: string) => JSON.stringify(marcacoesPorTurno([...doFuncionario, { data, batidas }], jornada, dia, dia).get(dia))
        if (vizinhos.some((d) => turnoCom(atuais, d) !== turnoCom(desejadas, d) && folhaFechada(d.slice(0, 7)))) return null
      }
      if (!r) {
        r = { id: novoId(), funcionarioId, data, batidas: [], originais: [], nsr: {}, ajustes: [], abono: null, observacao: null }
        registros.push(r)
      }
      // Registros antigos (antes do histórico): as marcações que existiam viram as originais.
      if (!Array.isArray(r.originais)) r.originais = [...atuais]
      const em = new Date().toISOString()
      const por = String(usuario.nome ?? usuario.id ?? '')
      const ajustes = [...((r.ajustes as AjustePonto[]) ?? []), ...mudancas.map((m) => ({ ...m, motivo, por, em }))]
      r.ajustes = ajustes
      r.batidas = batidasEfetivas(r.originais as string[], ajustes)
      if (mudaAbono) {
        r.abono = pedidoAbono ? { tipo: pedidoAbono.tipo, motivo, por, em } : null
      }
      r.observacao = motivo
      return r
    })
    if (!registro) {
      const status = mensagemErro === 'Funcionário não encontrado.' ? 404 : mensagemErro.startsWith('O contracheque') ? 409 : mensagemErro.startsWith(SEM_LIBERACAO) ? 403 : 400
      if (mudouNaTela) return { corpo: { mensagem: mensagemErro, pontoMudou: true }, status: 409 }
      return falha(mensagemErro, status)
    }
    return { corpo: { registro } }
  }

  // Jornada: as regras da CLT valem também no servidor (a tela confere, o servidor garante).
  if (recurso === 'jornadas' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const existente = id ? colecao(await lerBanco(), 'jornadas').find((j) => j.id === id) : undefined
    const final = { ...JORNADA_VAZIA, ...(existente ?? {}), ...corpo } as Omit<Jornada, 'id'>
    const erros = validarJornada(final)
    const primeiro = Object.values(erros)[0]
    if (primeiro) return falha(primeiro)
    return null
  }

  if (recurso === 'registros-ponto' && metodo !== 'GET') {
    return falha('As marcações de ponto não se apagam nem se editam (Portaria 671/2021). Use “Ajustar” na tela Controle de ponto.', 405)
  }

  if (recurso === 'admissoes' && id && acao === 'concluir' && metodo === 'POST') {
    let mensagemErro = ''
    let statusErro = 400
    // O acesso ao sistema não é liberado aqui: vira um pedido para o Administrador
    // (tela Aprovações pendentes). A senha é a que o contratado definiu pelo link ou,
    // na admissão feita pelo RH, a senha inicial informada na tela.
    const pedidoAcesso = (corpo.acesso ?? {}) as { habilitado?: boolean; senha?: string }
    const senhaDoRh = pedidoAcesso.habilitado ? String(pedidoAcesso.senha ?? '') : ''
    if (pedidoAcesso.habilitado && senhaDoRh.length < 8) return falha('A senha de acesso precisa ter pelo menos 8 caracteres.')
    const observacaoAprovacao = String(corpo.observacaoAprovacao ?? '').trim().slice(0, 1000)
    // Vale-transporte: o RH aprova o trajeto junto com a contratação.
    const vtAprovado = limparTrechos(corpo.vtAprovado)
    const vtMotivo = String(corpo.vtMotivo ?? '').trim().slice(0, 300)
    const resultado = await alterarBanco((banco) => {
      const adm = colecao(banco, 'admissoes').find((a) => a.id === id) as (Registro & Admissao & { senhaHash?: string | null }) | undefined
      if (!adm) {
        mensagemErro = 'Admissão não encontrada.'
        statusErro = 404
        return null
      }
      if (adm.status === 'concluida') {
        mensagemErro = 'Esta admissão já foi aprovada.'
        statusErro = 409
        return null
      }
      if (adm.status === 'aguardando_contratado') {
        mensagemErro = 'O contratado ainda não enviou os dados pelo link. Aguarde o envio para conferir e aprovar.'
        statusErro = 409
        return null
      }
      if (adm.status === 'cancelada') {
        mensagemErro = 'Esta admissão foi cancelada.'
        statusErro = 409
        return null
      }
      const pendencias = pendenciasDaAdmissao(adm)
      if (pendencias.length) {
        mensagemErro = `Falta: ${pendencias.join(', ')}.`
        return null
      }
      const vtDeclarado = limparTrechos(adm.vtTrajeto)
      if (adm.optaValeTransporte) {
        const erroVt = validarTrechos(vtAprovado, linhasTransporte(banco), false)
        if (erroVt) {
          mensagemErro = `Vale-transporte: ${vtAprovado.length ? erroVt : 'defina o trajeto aprovado (ou desmarque o vale-transporte).'}`
          return null
        }
        // Motivo só quando o contratado declarou um trajeto e o RH aprovou outro.
        if (vtDeclarado.length && trajetoAjustado(vtDeclarado, vtAprovado) && !vtMotivo) {
          mensagemErro = 'Vale-transporte: o trajeto aprovado é diferente do declarado pelo contratado. Informe o motivo.'
          return null
        }
      }
      const cpf = somenteDigitos(adm.cpf)
      const funcionarios = colecao(banco, 'funcionarios')
      // Recontratação: ex-funcionário (vínculo encerrado) pode voltar. Nasce um cadastro novo
      // e o antigo fica como histórico.
      const anteriores = funcionarios.filter((f) => somenteDigitos(f.cpf) === cpf)
      if (anteriores.some((f) => !vinculoEncerrado(f, agoraLocal().data))) {
        mensagemErro = 'CPF já cadastrado como funcionário, com o vínculo em vigor.'
        statusErro = 409
        return null
      }
      const ultimoDesligamento = anteriores.map((f) => String(f.dataDesligamento ?? '').slice(0, 10)).sort().pop()
      if (ultimoDesligamento && String(adm.dataAdmissao ?? '').slice(0, 10) <= ultimoDesligamento) {
        mensagemErro = `Esta pessoa já trabalhou aqui até ${ultimoDesligamento.split('-').reverse().join('/')}. A nova admissão precisa começar depois dessa data.`
        statusErro = 409
        return null
      }
      const cargo = colecao(banco, 'cargos').find((c) => c.id === adm.cargoId)
      const jornada = colecao(banco, 'jornadas').find((j) => j.id === adm.jornadaId)
      const agora = new Date().toISOString()
      const funcionario: Registro = {
        id: novoId(),
        tipo: 'PF',
        cpf,
        nome: adm.nome.trim(),
        cargoId: adm.cargoId,
        cargo: String(cargo?.nome ?? ''),
        jornadaId: adm.jornadaId,
        escalaTrabalho: String(jornada?.nome ?? ''),
        empresaIds: adm.empresaIds,
        dataAdmissao: adm.dataAdmissao,
        contratoExperiencia: adm.contratoExperiencia || null,
        // Sem salário por pessoa: vale a regra de salário do cargo (Pessoas › Salários).
        salario: null,
        dataDesligamento: null,
        tipoDesligamento: null,
        rg: adm.rg || null,
        dataNascimento: adm.dataNascimento || null,
        sexo: adm.sexo || null,
        racaCor: adm.racaCor || null,
        estadoCivil: adm.estadoCivil || null,
        grauInstrucao: adm.grauInstrucao || null,
        nacionalidade: adm.nacionalidade || null,
        dependentesIrrf: Number(adm.dependentesIrrf) || 0,
        optaValeTransporte: !!adm.optaValeTransporte,
        // Trajeto aprovado pelo RH junto com a contratação (o declarado fica registrado para conferência).
        valeTransporte: adm.optaValeTransporte
          ? (() => {
              const por = String(usuario.nome ?? usuario.id)
              const ajustado = vtDeclarado.length > 0 && trajetoAjustado(vtDeclarado, vtAprovado)
              const custo = custoDia(vtAprovado, linhasTransporte(banco)).toFixed(2).replace('.', ',')
              return {
                ...vtVazio(),
                // Sem declaração do contratado, o declarado é o que o RH definiu com ele.
                declarado: vtDeclarado.length ? vtDeclarado : vtAprovado,
                declaradoEm: agora,
                aprovado: vtAprovado,
                aprovadoEm: agora,
                aprovadoPor: por,
                motivoAjuste: ajustado ? vtMotivo : '',
                historico: [
                  vtDeclarado.length
                    ? { em: agora, por: adm.nome.trim() || 'Contratado', texto: 'Trajeto declarado no link de admissão.' }
                    : { em: agora, por, texto: 'O contratado não informou o trajeto; definido pelo RH na contratação.' },
                  { em: agora, por, texto: `Trajeto aprovado na contratação: R$ ${custo} por dia${ajustado ? ` (ajustado: ${vtMotivo})` : ''}.` },
                ],
              }
            })()
          : null,
        filhosMenores14: Number(adm.filhosMenores14) || 0,
        contatoEmergencia: adm.emergenciaNome
          ? { nome: adm.emergenciaNome, telefone: adm.emergenciaTelefone || '', parentesco: adm.emergenciaParentesco || '' }
          : null,
        pis: adm.pis || null,
        telefone: adm.telefone || null,
        email: adm.email || null,
        cep: adm.cep || null,
        logradouro: adm.logradouro || null,
        numero: adm.numero || null,
        bairro: adm.bairro || null,
        cidade: adm.cidade || null,
        estado: adm.estado || null,
        admissaoId: adm.id,
        // Recontratado: aponta para o cadastro do vínculo anterior.
        ...(anteriores.length ? { vinculoAnteriorId: String(anteriores[anteriores.length - 1].id) } : {}),
        externo: false,
        ativo: true,
        // O funcionário é o usuário: entra pelo CPF com as telas do cargo, depois que o Administrador aprovar.
        acesso: {
          habilitado: false,
          senhaHash: senhaDoRh ? hashSenha(senhaDoRh) : adm.senhaHash ?? null,
          paginasExtras: [],
          permissoesExtras: [],
          ...(senhaDoRh || adm.senhaHash
            ? {
                aprovacao: {
                  status: 'pendente',
                  solicitadoEm: agora,
                  solicitadoPor: String(usuario.nome ?? usuario.id),
                  observacao: observacaoAprovacao,
                },
              }
            : {}),
        },
        createdAt: agora,
        updatedAt: agora,
      }
      funcionarios.push(funcionario)
      // Conta do salário e PIX: vão para o cadastro único de contas da pessoa (por CPF), sem
      // copiar no funcionário. Se a pessoa já é cliente/fornecedor com outras contas, elas ficam.
      if (adm.banco || adm.conta || adm.chavePix) {
        const atuais = contasDaPessoa(banco, cpf)
        const mesmaConta = (c: ContaBancariaPessoa) =>
          somenteDigitos(c.agencia) === somenteDigitos(adm.agencia) && somenteDigitos(c.conta) === somenteDigitos(adm.conta) && (c.banco ?? '') === adm.banco
        const contaSalario: ContaBancariaPessoa = {
          apelido: 'Salário',
          banco: adm.banco,
          agencia: adm.agencia,
          conta: adm.conta,
          digitoConta: adm.digitoConta,
          tipoConta: adm.tipoConta,
          pix: adm.chavePix,
          favorecido: adm.nome.trim(),
          documentoFavorecido: cpf,
          principal: true,
        }
        gravarContasDaPessoa(banco, cpf, [contaSalario, ...atuais.filter((c) => !mesmaConta(c)).map((c) => ({ ...c, principal: false }))])
      }
      adm.status = 'concluida'
      // Registro do que o RH aprovou de vale-transporte na contratação.
      adm.vtAprovado = adm.optaValeTransporte ? vtAprovado : null
      adm.vtMotivoAjuste = adm.optaValeTransporte && vtDeclarado.length && trajetoAjustado(vtDeclarado, vtAprovado) ? vtMotivo : ''
      adm.funcionarioId = funcionario.id
      adm.concluidaEm = agora
      adm.aprovadaPor = String(usuario.nome ?? usuario.id)
      // O link e a senha não ficam mais na admissão.
      adm.linkToken = null
      adm.linkExpiraEm = null
      delete adm.senhaHash
      return { admissao: adm, funcionario }
    })
    if (!resultado) return falha(mensagemErro, statusErro)
    return { corpo: resultado }
  }

  if (recurso === 'contracheques' && id === 'gerar' && metodo === 'POST') {
    const competencia = String(corpo.competencia ?? '')
    if (!/^\d{4}-\d{2}$/.test(competencia)) return falha('Informe a competência (mês/ano).')
    const { data: hoje } = agoraLocal()
    const semAdmissao: string[] = []
    const gerados = await alterarBanco((banco) => {
      const config = configFolha(banco)
      const contracheques = colecao(banco, 'contracheques')
      const fechados = new Set(
        contracheques.filter((c) => c.competencia === competencia && c.status === 'fechado').map((c) => c.funcionarioId)
      )
      // O motivo de cada reabertura passa para o contracheque gerado de novo.
      const reaberturas = new Map(contracheques.filter((c) => c.competencia === competencia && c.reaberturas).map((c) => [c.funcionarioId, c.reaberturas]))
      banco.contracheques = contracheques.filter((c) => !(c.competencia === competencia && c.status !== 'fechado'))
      const lista = colecao(banco, 'contracheques')
      const regras = colecao(banco, 'regrasSalario') as unknown as RegraSalario[]
      const jornadas = colecao(banco, 'jornadas') as unknown as Jornada[]
      const registros = colecao(banco, 'registrosPonto')
      const ferias = colecao(banco, 'ferias') as unknown as ProgramacaoFerias[]
      const premiosDe = apuradorDePremios(banco, competencia)
      const novos: Registro[] = []
      for (const f of colecao(banco, 'funcionarios')) {
        if (fechados.has(f.id)) continue
        // Externos (prestadores, usuários de fora) não têm folha.
        if (f.externo) continue
        const admissao = (f.dataAdmissao as string) || null
        const desligamento = (f.dataDesligamento as string) || null
        // Sem data de admissão não dá para saber os dias de contrato: fica de fora e o RH é avisado.
        if (!admissao) {
          if (f.ativo !== false && !desligamento) semAdmissao.push(String(f.nome ?? 'Sem nome'))
          continue
        }
        if (!diasDeContratoNoMes(competencia, admissao, desligamento)) continue
        const regra = regraDoCargo(regras, f.cargoId as string | undefined)
        // Comissão pelas vendas do mês (mesmo cálculo de Relatórios › Comissão).
        const vendas = comissaoDoMes(banco, String(f.id), competencia)
        const comissao: RegraComissao | null = vendas.regra
          ? { id: vendas.regra.id, nome: vendas.regra.nome, tipo: vendas.regra.tipo, percentual: vendas.regra.percentual, faixas: vendas.regra.faixas }
          : null
        const jornada = jornadas.find((j) => j.id === f.jornadaId) ?? null
        const apuracao = jornada
          ? apurarMes(
              competencia,
              registros
                .filter((r) => r.funcionarioId === f.id)
                .map((r) => ({ data: String(r.data), batidas: (r.batidas as string[]) ?? [], abono: (r.abono as RegistroPonto['abono']) ?? null })),
              jornada,
              { hoje, admissao, desligamento, feriadosFolga: feriadosFolgaDoMes(banco, competencia), ferias: ferias.filter((p) => p.funcionarioId === f.id) }
            )
          : null
        const baseComissao = vendas.regra ? vendas.base : 0
        const premios = premiosDe(String(f.id), f.cargoId as string | undefined, apuracao)
        const calculado = calcularContracheque({
          competencia,
          funcionario: {
            id: f.id,
            nome: String(f.nome),
            cargo: (f.cargo as string) ?? '',
            dataAdmissao: admissao,
            dataDesligamento: desligamento,
            dependentesIrrf: (f.dependentesIrrf as number) ?? 0,
            optaValeTransporte: !!f.optaValeTransporte,
            // Só o trajeto aprovado pelo RH (Pessoas › Vale-transporte) entra no contracheque.
            valeTransporteDia: custoAprovadoDia(
              !!f.optaValeTransporte,
              completarVt(f.valeTransporte as Partial<ValeTransporteFuncionario> | undefined),
              linhasTransporte(banco)
            ),
          },
          // Salário e adicionais (inclusive insalubridade/periculosidade) só da regra de salário do cargo.
          regra,
          comissao,
          config,
          apuracao,
          baseComissao,
          valorComissao: vendas.comissao,
          sobraComissao: { comissaoDoMes: vendas.comissaoDoMes, trazido: vendas.trazido, sobra: vendas.sobra },
          premios: premios.premios,
          avisosPremios: premios.avisos,
        })
        const registro: Registro = {
          ...calculado,
          id: novoId(),
          status: 'rascunho',
          ...(reaberturas.has(f.id) ? { reaberturas: reaberturas.get(f.id) } : {}),
          geradoEm: new Date().toISOString(),
          ativo: true,
        }
        lista.push(registro)
        novos.push(registro)
      }
      return novos
    })
    semAdmissao.sort((a, b) => a.localeCompare(b, 'pt-BR'))
    return { corpo: { contracheques: gerados, total: gerados.length, semAdmissao } }
  }

  if (recurso === 'contracheques' && id && (acao === 'fechar' || acao === 'reabrir') && metodo === 'POST') {
    const motivo = String(corpo.motivo ?? '').trim().slice(0, 300)
    if (acao === 'reabrir' && !motivo) return falha('Informe o motivo da reabertura (fica registrado no contracheque).')
    let mensagemErro = ''
    const atualizado = await alterarBanco((banco) => {
      const c = colecao(banco, 'contracheques').find((x) => x.id === id)
      if (!c) return null
      const em = new Date().toISOString()
      const por = String(usuario.nome ?? usuario.id ?? '')
      if (acao === 'fechar') {
        if (c.status === 'fechado') {
          mensagemErro = 'Este contracheque já está fechado.'
          return null
        }
        c.status = 'fechado'
        c.fechadoPor = por
        c.fechadoEm = em
      } else {
        if (c.status !== 'fechado') {
          mensagemErro = 'Este contracheque não está fechado.'
          return null
        }
        c.status = 'rascunho'
        c.reaberturas = [...((c.reaberturas as unknown[]) ?? []), { motivo, por, em }]
      }
      return c
    })
    if (!atualizado) return mensagemErro ? falha(mensagemErro, 409) : falha('Contracheque não encontrado.', 404)
    return { corpo: { contracheque: atualizado } }
  }

  // Contracheque pelo cadastro genérico: o fechado não se altera nem se exclui, e a
  // situação só muda por "fechar" e "reabrir" (que registram quem, quando e o motivo).
  if (recurso === 'contracheques' && metodo !== 'GET' && !acao) {
    if ('status' in corpo || 'fechadoPor' in corpo || 'fechadoEm' in corpo || 'reaberturas' in corpo) {
      return falha('A situação do contracheque só muda pelos botões “Fechar contracheque” e “Reabrir”.')
    }
    if (id) {
      const existente = colecao(await lerBanco(), 'contracheques').find((c) => c.id === id)
      if (existente?.status === 'fechado') {
        return falha('Contracheque fechado não pode ser alterado nem excluído. Reabra-o antes, informando o motivo.', 409)
      }
    }
    return null
  }

  // Férias: as regras que a tela confere valem também no servidor.
  if (recurso === 'ferias' && (metodo === 'POST' || metodo === 'PUT' || metodo === 'PATCH') && !acao) {
    const banco = await lerBanco()
    const todas = colecao(banco, 'ferias') as unknown as ProgramacaoFerias[]
    const existente = id ? todas.find((p) => p.id === id) : undefined
    if (id && !existente) return null
    const dados = { ...(existente ?? {}), ...corpo } as Record<string, unknown>
    const nova = {
      funcionarioId: String(dados.funcionarioId ?? ''),
      periodoAquisitivoInicio: String(dados.periodoAquisitivoInicio ?? '').slice(0, 10),
      inicio: String(dados.inicio ?? '').slice(0, 10),
      dias: Number(dados.dias),
      abonoDias: Number(dados.abonoDias || 0),
    }
    if (nova.inicio && !/^\d{4}-\d{2}-\d{2}$/.test(nova.inicio)) return falha('Data de início inválida.')
    const f = colecao(banco, 'funcionarios').find((x) => x.id === nova.funcionarioId)
    if (!f) return falha('Funcionário não encontrado.', 404)
    const admissao = String(f.dataAdmissao ?? '').slice(0, 10)
    if (!admissao) return falha('Este funcionário não tem data de admissão: não dá para calcular as férias.')
    const desligamento = (f.dataDesligamento as string) || null
    const { data: hoje } = agoraLocal()
    const outras = todas.filter((p) => p.funcionarioId === nova.funcionarioId && p.id !== id)
    const jornada = (colecao(banco, 'jornadas') as unknown as Jornada[]).find((j) => j.id === f.jornadaId) ?? null
    const pontos = colecao(banco, 'registrosPonto')
      .filter((r) => r.funcionarioId === nova.funcionarioId)
      .map((r) => ({ data: String(r.data), batidas: (r.batidas as string[]) ?? [], abono: (r.abono as RegistroPonto['abono']) ?? null }))
    const opcoesFaltas = {
      hoje,
      admissao,
      desligamento,
      feriadosFolga: feriadosFolgaEntre(banco, admissao, hoje),
      ferias: todas.filter((p) => p.funcionarioId === nova.funcionarioId),
    }
    const periodos = periodosAquisitivos(admissao, hoje, outras, desligamento, (inicio, fim) => faltasNoPeriodo(pontos, jornada, inicio, fim, opcoesFaltas))
    const periodo = periodos.find((p) => p.inicio === nova.periodoAquisitivoInicio)
    const erros = validarProgramacao(nova, periodo, periodo?.programacoes ?? [], outras)
    if (erros.length) return falha(erros[0])
    // Grava os números já conferidos (a tela pode mandar texto).
    Object.assign(corpo, nova)
    return null
  }

  return null
}
