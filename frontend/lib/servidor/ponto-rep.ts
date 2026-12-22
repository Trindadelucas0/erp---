/**
 * Ponto pela Portaria 671/2021 (REP-P) na API local.
 *
 *   Com login (tela Controle de ponto):
 *     GET|PUT /ponto/config                 → dados do empregador, INPI, desenvolvedor, opções
 *     GET     /ponto/afd?inicio&fim         → Arquivo Fonte de Dados (texto ISO-8859-1 em base64)
 *     GET     /ponto/aej?inicio&fim         → Arquivo Eletrônico de Jornada
 *     GET     /ponto/integridade            → confere a cadeia de hashes das marcações
 *     GET     /ponto/hora-legal             → diferença entre o relógio do servidor e o ntp.br
 *     GET     /ponto/marcacoes?inicio&fim   → marcações do REP (NSR, método, hash)
 *     GET     /ponto/comprovantes/:nsr      → comprovante de qualquer marcação
 *     POST    /ponto/chave-leitor           → gera a chave do programa do leitor (dados/agente-biometria.json)
 *     GET     /ponto/digitais               → quem tem digital cadastrada (sem as digitais)
 *     POST    /ponto/digitais               → grava as digitais (criptografadas) com o termo de ciência
 *     DELETE  /ponto/digitais/:funcionarioId
 *   Com login (o próprio colaborador):
 *     GET     /meu-ponto/comprovantes[/:nsr]
 *   Sem login (terminal de ponto):
 *     GET     /terminal-ponto/status
 *     GET     /terminal-ponto/digitais      → só para o programa do leitor (assinatura HMAC)
 *     POST    /terminal-ponto/marcar        → só para o programa do leitor (assinatura HMAC)
 *     POST    /terminal-ponto/marcar-senha  → CPF e senha, quando a digital não é lida
 */
import { promises as fs } from 'fs'
import path from 'path'
import dgram from 'dgram'
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto'
import {
  COLETORES,
  GRUPOS_CONFIG_PONTO,
  ROTULO_METODO,
  completarConfigRepP,
  dataHoraPortaria,
  gerarAej,
  gerarAfd,
  hashMarcacao,
  montarComprovante,
  nomeArquivoAej,
  nomeArquivoAfd,
  pendenciasConfigRepP,
  situacaoDoLocal,
  somenteDigitos,
  verificarCadeia,
  type CodigoColetor,
  type ConfigRepP,
  type Empregador,
  type EventoEmpregado,
  type EventoRep,
  type HorarioContratual,
  type LocalMarcacao,
  type MarcacaoAej,
  type MarcacaoRep,
  type MetodoIdentificacao,
} from '@/lib/rh/rep-p'
import { marcacoesPorTurno, somarDias } from '@/lib/rh/turnos'
import type { Jornada } from '@/lib/rh/jornadas'
import { batidasEfetivas, ordenarBatidas, type AjustePonto } from '@/lib/rh/ponto'
import { alterarBanco, colecao, lerBanco, novoId, senhaBate, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { hojeLocal } from '@/lib/logistica'
import { aindaTrabalha, funcionarioDoCpf } from '@/lib/rh/admissao'

type Resposta = { corpo: unknown; status?: number }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

const DIRETORIO_DADOS = path.join(process.cwd(), 'dados')
const CAMINHO_CHAVE_DIGITAIS = path.join(DIRETORIO_DADOS, 'chave-digitais.key')
export const CAMINHO_AGENTE = path.join(DIRETORIO_DADOS, 'agente-biometria.json')
const ARQUIVOS_PROGRAMA_LEITOR = ['Leitor de digital.bat', 'agente-biometria.mjs', 'nitgen.ps1']
const PORTA_AGENTE = 3335

const dois = (n: number) => String(n).padStart(2, '0')

function agora() {
  const d = new Date()
  return {
    d,
    data: `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}`,
    hora: `${dois(d.getHours())}:${dois(d.getMinutes())}`,
  }
}

export function configRepP(banco: Banco): ConfigRepP {
  return completarConfigRepP(banco.configRepP as Partial<ConfigRepP> | undefined)
}

export function empregadorDe(banco: Banco, c: ConfigRepP): Empregador | null {
  const empresa = colecao(banco, 'empresas').find((e) => e.id === c.empresaId)
  if (!empresa) return null
  return {
    documento: somenteDigitos(empresa.cnpj ?? empresa.cpf),
    razao: String(empresa.razaoSocial ?? empresa.name ?? ''),
    cnoCaepf: c.cnoCaepf,
    local: c.localPrestacao,
  }
}

export function marcacoesRep(banco: Banco): MarcacaoRep[] {
  return colecao(banco, 'marcacoesRep') as unknown as MarcacaoRep[]
}

function eventosRep(banco: Banco): EventoRep[] {
  return colecao(banco, 'eventosRep') as unknown as EventoRep[]
}

function proximoNsr(banco: Banco): number {
  const nsr = (Number(banco.nsrPonto) || 0) + 1
  banco.nsrPonto = nsr
  return nsr
}

/** Registro tipo 5: inclui o empregado no REP na 1ª marcação, ou altera se o nome/CPF mudou. */
function garantirEmpregadoNoRep(banco: Banco, funcionario: Registro, responsavelCpf: string, d: Date) {
  const cpf = somenteDigitos(funcionario.cpf)
  const nome = String(funcionario.nome ?? '')
  const ultimo = [...eventosRep(banco)]
    .reverse()
    .find((e): e is EventoEmpregado => e.tipo === 5 && (e as EventoEmpregado & { funcionarioId?: string }).funcionarioId === funcionario.id)
  if (ultimo && ultimo.cpf === cpf && ultimo.nome === nome && ultimo.operacao !== 'E') return
  const evento: EventoEmpregado & { funcionarioId: string } = {
    tipo: 5,
    nsr: proximoNsr(banco),
    dataHora: dataHoraPortaria(d),
    operacao: ultimo && ultimo.operacao !== 'E' ? 'A' : 'I',
    cpf,
    nome,
    responsavelCpf: somenteDigitos(responsavelCpf),
    funcionarioId: String(funcionario.id),
  }
  eventosRep(banco).push(evento)
}

type ResultadoMarcacao = { erro: string; status: number } | { marcacao: MarcacaoRep; batidas: string[] }

/**
 * Registra uma marcação no REP: NSR, hash encadeado, comprovante. Nunca recusa por
 * horário ou por já ter marcado (a Portaria proíbe restringir a marcação): a repetida
 * no mesmo minuto fica gravada e é ignorada na apuração.
 */
export function registrarMarcacao(
  banco: Banco,
  funcionario: Registro,
  opcoes: { coletor: CodigoColetor; metodo: MetodoIdentificacao; local?: LocalMarcacao | null; aparelhoId?: string }
): ResultadoMarcacao {
  const { d, data, hora } = agora()
  const cpf = somenteDigitos(funcionario.cpf)
  if (cpf.length !== 11) return { erro: 'O colaborador não tem CPF cadastrado. Fale com o RH.', status: 409 }
  if (funcionario.dataDesligamento && String(funcionario.dataDesligamento) < data) {
    return { erro: 'Contrato encerrado: não é possível registrar o ponto.', status: 409 }
  }
  const config = configRepP(banco)
  garantirEmpregadoNoRep(banco, funcionario, config.responsavelCpf ?? cpf, d)

  const registros = colecao(banco, 'registrosPonto')
  let r = registros.find((x) => x.funcionarioId === funcionario.id && x.data === data)
  if (!r) {
    r = { id: novoId(), funcionarioId: funcionario.id, data, batidas: [], originais: [], nsr: {}, ajustes: [], abono: null, observacao: null }
    registros.push(r)
  }
  const originais = (r.originais as string[] | undefined) ?? [...((r.batidas as string[]) ?? [])]
  const duplicada = originais.includes(hora)

  const lista = marcacoesRep(banco)
  const anterior = lista.reduce<MarcacaoRep | null>((maior, m) => (!maior || m.nsr > maior.nsr ? m : maior), null)
  const base = {
    nsr: proximoNsr(banco),
    dataHora: dataHoraPortaria(d),
    cpf,
    registradoEm: dataHoraPortaria(new Date()),
    coletor: opcoes.coletor,
    online: true,
  }
  const hashAnterior = anterior?.hash ?? ''
  const marcacao: MarcacaoRep = {
    ...base,
    funcionarioId: String(funcionario.id),
    nome: String(funcionario.nome ?? ''),
    data,
    hora,
    metodo: opcoes.metodo,
    ...(duplicada ? { duplicada: true } : {}),
    ...(opcoes.metodo === 'celular' ? { local: opcoes.local ?? null, aparelhoId: opcoes.aparelhoId ?? '' } : {}),
    hashAnterior,
    hash: hashMarcacao(base, hashAnterior),
  }
  lista.push(marcacao)

  if (!duplicada) {
    r.originais = ordenarBatidas([...originais, hora])
    r.nsr = { ...((r.nsr as Record<string, number>) ?? {}), [hora]: marcacao.nsr }
    r.batidas = batidasEfetivas(r.originais as string[], (r.ajustes as AjustePonto[]) ?? [])
  }
  return { marcacao, batidas: ordenarBatidas((r.batidas as string[]) ?? []) }
}

export function respostaComprovante(banco: Banco, marcacao: MarcacaoRep) {
  const config = configRepP(banco)
  const emp = empregadorDe(banco, config) ?? { documento: '', razao: '', cnoCaepf: '', local: config.localPrestacao }
  return { ...montarComprovante(marcacao, emp, config.numeroInpi), metodoRotulo: ROTULO_METODO[marcacao.metodo] }
}

// ─── Digitais (criptografadas) ───────────────────────────────────────────────

async function chaveDigitais(): Promise<Buffer> {
  try {
    return Buffer.from((await fs.readFile(CAMINHO_CHAVE_DIGITAIS, 'utf8')).trim(), 'hex')
  } catch {
    const chave = randomBytes(32)
    await fs.mkdir(DIRETORIO_DADOS, { recursive: true })
    await fs.writeFile(CAMINHO_CHAVE_DIGITAIS, chave.toString('hex'), { encoding: 'utf8', flag: 'wx' }).catch(() => undefined)
    return Buffer.from((await fs.readFile(CAMINHO_CHAVE_DIGITAIS, 'utf8')).trim(), 'hex')
  }
}

function cifrar(texto: string, chave: Buffer): string {
  const iv = randomBytes(12)
  const c = createCipheriv('aes-256-gcm', chave, iv)
  const dados = Buffer.concat([c.update(texto, 'utf8'), c.final()])
  return [iv.toString('base64'), c.getAuthTag().toString('base64'), dados.toString('base64')].join('.')
}

function decifrar(cifrado: string, chave: Buffer): string {
  const [iv, tag, dados] = cifrado.split('.').map((p) => Buffer.from(p, 'base64'))
  const d = createDecipheriv('aes-256-gcm', chave, iv)
  d.setAuthTag(tag)
  return Buffer.concat([d.update(dados), d.final()]).toString('utf8')
}

type CadastroDigital = {
  id: string
  funcionarioId: string
  modo: 'nitgen' | 'simulador'
  digitais: string[]
  termoAceitoEm: string
  cadastradoPor: string
  cadastradoEm: string
}

// ─── Programa do leitor: chave e assinatura HMAC ─────────────────────────────

type ArquivoAgente = { segredo: string; servidor: string; porta: number; geradoEm: string }

async function lerArquivoAgente(): Promise<ArquivoAgente | null> {
  try {
    return JSON.parse(await fs.readFile(CAMINHO_AGENTE, 'utf8')) as ArquivoAgente
  } catch {
    return null
  }
}

/** Assinatura que o programa do leitor manda em cada chamada (ver scripts/agente-biometria). */
export function assinaturaAgente(segredo: string, metodo: string, caminho: string, carimbo: string, corpo: string): string {
  const resumoCorpo = createHash('sha256').update(corpo, 'utf8').digest('hex')
  return createHmac('sha256', segredo).update(`${metodo}\n${caminho}\n${carimbo}\n${resumoCorpo}`).digest('hex')
}

const noncesUsados = new Map<string, number>()

async function conferirAgente(metodo: string, caminho: string, cabecalhos: Headers, corpoTexto: string): Promise<string> {
  const arquivo = await lerArquivoAgente()
  if (!arquivo?.segredo) return 'O programa do leitor ainda não foi configurado (gere a chave em Controle de ponto).'
  const carimbo = cabecalhos.get('x-agente-carimbo') ?? ''
  const assinatura = cabecalhos.get('x-agente-assinatura') ?? ''
  const momento = Number(carimbo)
  if (!momento || Math.abs(Date.now() - momento) > 60_000) return 'Assinatura do leitor vencida. Confira o relógio do computador.'
  const esperado = Buffer.from(assinaturaAgente(arquivo.segredo, metodo, caminho, carimbo, corpoTexto), 'hex')
  const recebido = Buffer.from(assinatura, 'hex')
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return 'Assinatura do leitor inválida.'
  return ''
}

// ─── Hora legal (ntp.br) ─────────────────────────────────────────────────────

let horaLegalCache: { em: number; resultado: unknown } | null = null

function consultarNtp(servidor: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    const pacote = Buffer.alloc(48)
    pacote[0] = 0x1b
    const t0 = Date.now()
    const tempo = setTimeout(() => {
      socket.close()
      reject(new Error('tempo esgotado'))
    }, 3000)
    socket.once('message', (msg) => {
      const t3 = Date.now()
      clearTimeout(tempo)
      socket.close()
      const segundos = msg.readUInt32BE(40) - 2208988800
      const fracao = msg.readUInt32BE(44) / 2 ** 32
      const servidorMs = (segundos + fracao) * 1000
      resolve(servidorMs - (t0 + t3) / 2)
    })
    socket.once('error', (e) => {
      clearTimeout(tempo)
      socket.close()
      reject(e)
    })
    socket.send(pacote, 123, servidor)
  })
}

async function horaLegal() {
  if (horaLegalCache && Date.now() - horaLegalCache.em < 5 * 60_000) return horaLegalCache.resultado
  let resultado: unknown
  for (const servidor of ['a.ntp.br', 'b.ntp.br', 'c.ntp.br']) {
    try {
      const diferencaMs = Math.round(await consultarNtp(servidor))
      resultado = { ok: true, servidor, diferencaMs, consultadoEm: new Date().toISOString() }
      break
    } catch {
      /* tenta o próximo */
    }
  }
  resultado ??= { ok: false, mensagem: 'Não foi possível consultar a hora legal (ntp.br). Confira a internet ou o firewall (porta UDP 123).' }
  horaLegalCache = { em: Date.now(), resultado }
  return resultado
}

// ─── Arquivos AFD e AEJ ──────────────────────────────────────────────────────

function periodo(query: URLSearchParams): { inicio: string; fim: string } | null {
  const inicio = String(query.get('inicio') ?? '')
  const fim = String(query.get('fim') ?? '')
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio) || !/^\d{4}-\d{2}-\d{2}$/.test(fim) || fim < inicio) return null
  return { inicio, fim }
}

function horariosContratuais(banco: Banco): HorarioContratual[] {
  return colecao(banco, 'jornadas').map((j) => {
    const periodos = ((j.periodos as { tipo: string; inicio: string; fim: string }[]) ?? [])
      .filter((p) => p.tipo === 'trabalho')
      .map((p) => ({ entrada: p.inicio, saida: p.fim }))
    const duracao = periodos.reduce((t, p) => {
      const [h1, m1] = p.entrada.split(':').map(Number)
      const [h2, m2] = p.saida.split(':').map(Number)
      return t + ((h2 * 60 + m2 - (h1 * 60 + m1) + 1440) % 1440)
    }, 0)
    return { codigo: String(j.id), duracaoMinutos: duracao, periodos }
  })
}

function montarAej(banco: Banco, config: ConfigRepP, emp: Empregador, inicio: string, fim: string) {
  const funcionarios = colecao(banco, 'funcionarios').filter((f) => !f.externo && somenteDigitos(f.cpf).length === 11)
  const registros = colecao(banco, 'registrosPonto').filter((r) => String(r.data) >= inicio && String(r.data) <= fim)
  const comPonto = funcionarios.filter((f) => registros.some((r) => r.funcionarioId === f.id))
  const fuso = dataHoraPortaria(new Date()).slice(19)
  const marcacoes: MarcacaoAej[] = []
  // Entrada, saída e sequência seguem o turno (a saída da madrugada fecha o turno da véspera);
  // a data e a hora de cada marcação são sempre as reais.
  const jornadas = colecao(banco, 'jornadas') as unknown as Jornada[]
  const papelNoTurno = new Map<string, { tipo: 'E' | 'S'; sequencia: number }>()
  for (const f of comPonto) {
    const doFuncionario = colecao(banco, 'registrosPonto')
      .filter((r) => r.funcionarioId === f.id)
      .map((r) => ({ data: String(r.data), batidas: (r.batidas as string[]) ?? [] }))
    const turnos = marcacoesPorTurno(doFuncionario, jornadas.find((j) => j.id === f.jornadaId) ?? null, somarDias(inicio, -1), somarDias(fim, 1))
    for (const turno of turnos.values()) {
      turno.forEach((m, i) => papelNoTurno.set(`${f.id} ${m.data} ${m.hora}`, { tipo: i % 2 === 0 ? 'E' : 'S', sequencia: Math.floor(i / 2) + 1 }))
    }
  }
  for (const r of [...registros].sort((a, b) => String(a.data).localeCompare(String(b.data)))) {
    const funcionario = funcionarios.find((f) => f.id === r.funcionarioId)
    if (!funcionario) continue
    const efetivas = ordenarBatidas((r.batidas as string[]) ?? [])
    const originais = (r.originais as string[]) ?? efetivas
    const ajustes = (r.ajustes as AjustePonto[]) ?? []
    const codigoHorario = String(funcionario.jornadaId ?? '')
    efetivas.forEach((hora, i) => {
      // Feita no registrador é original, mesmo que tenha sido desconsiderada e reincluída.
      const incluida = originais.includes(hora) ? undefined : ajustes.find((a) => a.tipo === 'inclusao' && a.hora === hora)
      marcacoes.push({
        funcionarioId: String(funcionario.id),
        dataHora: `${r.data}T${hora}:00${fuso}`,
        ...(papelNoTurno.get(`${funcionario.id} ${r.data} ${hora}`) ?? { tipo: i % 2 === 0 ? 'E' : 'S', sequencia: Math.floor(i / 2) + 1 }),
        fonte: originais.includes(hora) ? 'O' : 'I',
        codigoHorario,
        motivo: incluida?.motivo ?? '',
      })
    })
    // Desconsideradas: uma vez cada (vale o último motivo). A que foi incluída de novo já saiu acima.
    const desconsideradas = new Map(ajustes.filter((x) => x.tipo === 'desconsiderada' && !efetivas.includes(x.hora)).map((a) => [a.hora, a.motivo]))
    for (const [hora, motivo] of desconsideradas) {
      const fonte = originais.includes(hora) ? 'O' : 'I'
      marcacoes.push({ funcionarioId: String(funcionario.id), dataHora: `${r.data}T${hora}:00${fuso}`, tipo: 'D', sequencia: 0, fonte, codigoHorario, motivo })
    }
  }
  return gerarAej({
    empregador: emp,
    numeroInpi: config.numeroInpi,
    inicio,
    fim,
    geradoEm: new Date(),
    vinculos: comPonto.map((f) => ({ funcionarioId: String(f.id), cpf: String(f.cpf), nome: String(f.nome ?? ''), matriculaEsocial: f.matriculaEsocial ? String(f.matriculaEsocial) : undefined })),
    horarios: horariosContratuais(banco),
    marcacoes,
    desenvolvedor: { documento: config.desenvolvedorDocumento, razao: config.desenvolvedorRazao, email: config.desenvolvedorEmail },
  })
}

function arquivoTexto(nome: string, texto: string) {
  return { nome, conteudoBase64: Buffer.from(texto, 'latin1').toString('base64'), assinado: false }
}

// ─── Rotas com login ─────────────────────────────────────────────────────────

export async function tratarPontoRep(
  metodo: string,
  segmentos: string[],
  query: URLSearchParams,
  corpo: Record<string, unknown>,
  usuario: Registro,
  /** Itens que o cargo de quem pede não libera ("controle-ponto/config-local"…); vazio para o Administrador. */
  bloqueios: readonly string[] = []
): Promise<Resposta | null> {
  const [recurso, acao, id] = segmentos
  const negado = (item: string) => bloqueios.includes(`controle-ponto/${item}`)

  if (recurso === 'meu-ponto' && acao === 'comprovantes' && metodo === 'GET') {
    const banco = await lerBanco()
    const minhas = marcacoesRep(banco).filter((m) => m.funcionarioId === usuario.id)
    if (id) {
      const m = minhas.find((x) => String(x.nsr) === id)
      return m ? { corpo: { comprovante: respostaComprovante(banco, m) } } : falha('Comprovante não encontrado.', 404)
    }
    return {
      corpo: {
        comprovantes: minhas
          .sort((a, b) => b.nsr - a.nsr)
          .slice(0, 200)
          .map((m) => ({ nsr: m.nsr, data: m.data, hora: m.hora, metodo: ROTULO_METODO[m.metodo], duplicada: !!m.duplicada })),
      },
    }
  }

  if (recurso !== 'ponto') return null

  if (acao === 'config') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      const config = configRepP(banco)
      const emp = empregadorDe(banco, config)
      const agente = await lerArquivoAgente()
      return {
        corpo: {
          config,
          pendencias: pendenciasConfigRepP(config, emp?.documento ?? null),
          leitor: { configurado: !!agente?.segredo, porta: agente?.porta ?? PORTA_AGENTE, geradoEm: agente?.geradoEm ?? null, arquivo: 'frontend/dados/agente-biometria.json' },
          totalMarcacoes: marcacoesRep(banco).length,
        },
      }
    }
    if (metodo === 'PUT' || metodo === 'PATCH') {
      // Cada grupo de campos tem a sua liberação: sem ela, fica o que já estava gravado.
      const gruposNegados = GRUPOS_CONFIG_PONTO.filter((g) => negado(g.item))
      if (gruposNegados.length === GRUPOS_CONFIG_PONTO.length) return falha('Seu acesso não permite alterar a configuração do ponto.', 403)
      const { d } = agora()
      let erro = ''
      const salva = await alterarBanco((banco) => {
        const anterior = configRepP(banco)
        const pedido: Record<string, unknown> = { ...corpo }
        for (const grupo of gruposNegados) for (const campo of grupo.campos) pedido[campo] = anterior[campo]
        const nova = completarConfigRepP(pedido as Partial<ConfigRepP>)
        if (nova.empresaId && !colecao(banco, 'empresas').some((e) => e.id === nova.empresaId)) {
          erro = 'Empresa não encontrada.'
          return null
        }
        const final: ConfigRepP = {
          ...nova,
          numeroInpi: somenteDigitos(nova.numeroInpi),
          desenvolvedorDocumento: somenteDigitos(nova.desenvolvedorDocumento),
          atualizadoEm: new Date().toISOString(),
          atualizadoPor: String(usuario.nome ?? usuario.id),
          responsavelCpf: somenteDigitos(usuario.cpf) || anterior.responsavelCpf || '',
        }
        banco.configRepP = final
        // Registro tipo 2: dados do empregador gravados no REP (na 1ª vez e quando mudam).
        const emp = empregadorDe(banco, final)
        const empAnterior = empregadorDe(banco, anterior)
        if (emp && JSON.stringify(emp) !== JSON.stringify(empAnterior ?? {})) {
          eventosRep(banco).push({
            tipo: 2,
            nsr: proximoNsr(banco),
            dataHora: dataHoraPortaria(d),
            responsavelCpf: final.responsavelCpf ?? '',
            documento: emp.documento,
            cnoCaepf: emp.cnoCaepf,
            razao: emp.razao,
            local: emp.local,
          })
        }
        return final
      })
      if (!salva) return falha(erro)
      const banco = await lerBanco()
      return { corpo: { config: salva, pendencias: pendenciasConfigRepP(salva, empregadorDe(banco, salva)?.documento ?? null), ok: true } }
    }
    return null
  }

  if ((acao === 'afd' || acao === 'aej') && metodo === 'GET') {
    const p = periodo(query)
    if (!p) return falha('Informe o período (data inicial e final).')
    const banco = await lerBanco()
    const config = configRepP(banco)
    const emp = empregadorDe(banco, config)
    if (!emp) return falha('Configure primeiro a empresa do registro de ponto (Portaria 671).')
    if (acao === 'afd') {
      const texto = gerarAfd({
        empregador: emp,
        numeroInpi: config.numeroInpi,
        desenvolvedorDocumento: config.desenvolvedorDocumento,
        inicio: p.inicio,
        fim: p.fim,
        geradoEm: new Date(),
        eventos: eventosRep(banco),
        marcacoes: marcacoesRep(banco),
      })
      return { corpo: arquivoTexto(nomeArquivoAfd(config.numeroInpi, emp.documento), texto) }
    }
    return { corpo: arquivoTexto(nomeArquivoAej(emp.documento, p.inicio, p.fim), montarAej(banco, config, emp, p.inicio, p.fim)) }
  }

  if (acao === 'integridade' && metodo === 'GET') {
    const banco = await lerBanco()
    const lista = marcacoesRep(banco)
    const problemas = verificarCadeia(lista)
    // A marcação do REP precisa existir no dia do colaborador (como original), salvo as repetidas.
    const registros = colecao(banco, 'registrosPonto')
    for (const m of lista) {
      if (m.duplicada) continue
      const r = registros.find((x) => x.funcionarioId === m.funcionarioId && x.data === m.data)
      if (!r || !((r.originais as string[]) ?? []).includes(m.hora)) {
        problemas.push({ nsr: m.nsr, problema: 'A marcação original sumiu do dia do colaborador.' })
      }
    }
    return { corpo: { total: lista.length, problemas, conferidoEm: new Date().toISOString() } }
  }

  if (acao === 'hora-legal' && metodo === 'GET') {
    return { corpo: await horaLegal() }
  }

  if (acao === 'marcacoes' && metodo === 'GET') {
    const banco = await lerBanco()
    const p = periodo(query)
    const lista = marcacoesRep(banco).filter((m) => !p || (m.data >= p.inicio && m.data <= p.fim))
    const config = configRepP(banco)
    // A localização do colaborador só vai para quem tem a liberação no cargo.
    const comLocal = !negado('celular-local')
    return {
      corpo: {
        localOculto: !comLocal,
        marcacoes: lista.map((m) => ({
          // Pelo celular: onde estava ao marcar e o que isso diz para o gestor (só aviso).
          ...(m.metodo === 'celular' && comLocal ? { local: m.local ?? null, situacaoLocal: situacaoDoLocal(m.local, config) } : {}),
          nsr: m.nsr,
          funcionarioId: m.funcionarioId,
          data: m.data,
          hora: m.hora,
          metodo: m.metodo,
          metodoRotulo: ROTULO_METODO[m.metodo],
          duplicada: !!m.duplicada,
          hash: m.hash,
        })),
      },
    }
  }

  if (acao === 'comprovantes' && id && metodo === 'GET') {
    const banco = await lerBanco()
    const m = marcacoesRep(banco).find((x) => String(x.nsr) === id)
    return m ? { corpo: { comprovante: respostaComprovante(banco, m) } } : falha('Comprovante não encontrado.', 404)
  }

  if (acao === 'chave-leitor' && metodo === 'POST') {
    const servidor = String(corpo.servidor ?? '').trim() || 'http://localhost:3333'
    if (!/^https?:\/\/[^\s/]+$/.test(servidor)) return falha('Endereço do servidor inválido. Ex.: http://localhost:3333')
    const arquivo: ArquivoAgente = { segredo: randomBytes(32).toString('hex'), servidor, porta: PORTA_AGENTE, geradoEm: new Date().toISOString() }
    await fs.mkdir(DIRETORIO_DADOS, { recursive: true })
    await fs.writeFile(CAMINHO_AGENTE, JSON.stringify(arquivo, null, 2), 'utf8')
    // O conteúdo vai uma única vez, para a tela salvar o arquivo no computador do leitor
    // (com o ERP em servidor, ninguém tem como copiar o arquivo da pasta de dados).
    return {
      corpo: { ok: true, arquivo: 'frontend/dados/agente-biometria.json', porta: arquivo.porta, geradoEm: arquivo.geradoEm, nomeArquivo: 'agente-biometria.json', conteudo: JSON.stringify(arquivo, null, 2) },
      status: 201,
    }
  }

  // Programa do leitor, para instalar no computador onde o leitor está ligado (sem a chave).
  if (acao === 'programa-leitor' && metodo === 'GET') {
    const pasta = path.join(process.cwd(), 'scripts', 'agente-biometria')
    try {
      const arquivos = await Promise.all(
        ARQUIVOS_PROGRAMA_LEITOR.map(async (nome) => {
          let texto = (await fs.readFile(path.join(pasta, nome), 'utf8')).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n')
          // O Windows precisa de fim de linha CRLF no .bat, e o PowerShell 5.1 só lê acentos com a marca UTF-8.
          if (nome.endsWith('.bat')) texto = texto.replace(/\n/g, '\r\n')
          if (nome.endsWith('.ps1')) texto = `\uFEFF${texto}`
          return { nome, conteudoBase64: Buffer.from(texto, 'utf8').toString('base64') }
        })
      )
      return { corpo: { arquivos } }
    } catch {
      return falha('Os arquivos do programa do leitor não foram encontrados no servidor.', 500)
    }
  }

  if (acao === 'digitais') {
    if (metodo === 'GET') {
      const banco = await lerBanco()
      return {
        corpo: {
          digitais: (colecao(banco, 'digitaisPonto') as unknown as CadastroDigital[]).map((c) => ({
            funcionarioId: c.funcionarioId,
            quantidade: c.digitais.length,
            modo: c.modo,
            termoAceitoEm: c.termoAceitoEm,
            cadastradoPor: c.cadastradoPor,
            cadastradoEm: c.cadastradoEm,
          })),
        },
      }
    }
    if (metodo === 'POST') {
      const funcionarioId = String(corpo.funcionarioId ?? '')
      const digitais = Array.isArray(corpo.digitais) ? (corpo.digitais as unknown[]).map(String).filter(Boolean) : []
      const modo = corpo.modo === 'simulador' ? 'simulador' : 'nitgen'
      if (!funcionarioId) return falha('Escolha o colaborador.')
      if (!digitais.length) return falha('Nenhuma digital foi capturada.')
      if (digitais.length > 10) return falha('No máximo 10 digitais por colaborador.')
      if (corpo.termoAceito !== true) {
        return falha('Confirme que o colaborador assinou o termo de ciência do uso da digital (LGPD).')
      }
      const chave = await chaveDigitais()
      let erro = ''
      await alterarBanco((banco) => {
        const funcionario = colecao(banco, 'funcionarios').find((f) => f.id === funcionarioId && !f.externo)
        if (!funcionario) {
          erro = 'Colaborador não encontrado.'
          return
        }
        if (modo === 'simulador' && !configRepP(banco).permitirSimulador) {
          erro = 'O leitor simulado está desligado na configuração do ponto.'
          return
        }
        const lista = colecao(banco, 'digitaisPonto')
        const atual = lista.findIndex((c) => c.funcionarioId === funcionarioId)
        const cadastro: CadastroDigital = {
          id: novoId(),
          funcionarioId,
          modo,
          digitais: digitais.map((t) => cifrar(t, chave)),
          termoAceitoEm: new Date().toISOString(),
          cadastradoPor: String(usuario.nome ?? usuario.id),
          cadastradoEm: new Date().toISOString(),
        }
        if (atual >= 0) lista.splice(atual, 1, cadastro as unknown as Registro)
        else lista.push(cadastro as unknown as Registro)
      })
      if (erro) return falha(erro)
      return { corpo: { ok: true, quantidade: digitais.length }, status: 201 }
    }
    if (metodo === 'DELETE' && id) {
      const removido = await alterarBanco((banco) => {
        const lista = colecao(banco, 'digitaisPonto')
        const i = lista.findIndex((c) => c.funcionarioId === id)
        if (i < 0) return false
        lista.splice(i, 1)
        return true
      })
      return removido ? { corpo: { ok: true } } : falha('Este colaborador não tem digital cadastrada.', 404)
    }
  }

  return falha('Rota do ponto não encontrada.', 404)
}

// ─── Terminal de ponto (sem login) ───────────────────────────────────────────

const tentativasSenha = new Map<string, { quantidade: number; desde: number }>()

export async function tratarTerminalPonto(
  metodo: string,
  segmentos: string[],
  cabecalhos: Headers,
  corpoTexto: string
): Promise<Resposta> {
  const acao = segmentos[1] ?? ''
  const caminho = '/' + segmentos.join('/')
  let corpo: Record<string, unknown> = {}
  try {
    corpo = corpoTexto ? (JSON.parse(corpoTexto) as Record<string, unknown>) : {}
  } catch {
    return falha('Corpo inválido.')
  }

  if (acao === 'status' && metodo === 'GET') {
    const banco = await lerBanco()
    const config = configRepP(banco)
    const emp = empregadorDe(banco, config)
    const { data, hora } = agora()
    return {
      corpo: {
        configurado: !!emp,
        empresa: emp?.razao ?? null,
        local: config.localPrestacao || null,
        permitirSenha: config.permitirSenhaNoTerminal,
        permitirSimulador: config.permitirSimulador,
        data,
        hora,
      },
    }
  }

  if (acao === 'digitais' && metodo === 'GET') {
    const recusa = await conferirAgente(metodo, caminho, cabecalhos, corpoTexto)
    if (recusa) return falha(recusa, 401)
    const banco = await lerBanco()
    const config = configRepP(banco)
    const chave = await chaveDigitais()
    const funcionarios = colecao(banco, 'funcionarios')
    const ativos = (colecao(banco, 'digitaisPonto') as unknown as CadastroDigital[]).filter((c) => {
      const f = funcionarios.find((x) => x.id === c.funcionarioId)
      return f && !f.externo && aindaTrabalha(f, hojeLocal()) && (c.modo !== 'simulador' || config.permitirSimulador)
    })
    return {
      corpo: {
        cadastros: ativos.map((c) => ({
          funcionarioId: c.funcionarioId,
          nome: String(funcionarios.find((f) => f.id === c.funcionarioId)?.nome ?? ''),
          modo: c.modo,
          digitais: c.digitais.map((t) => decifrar(t, chave)),
        })),
      },
    }
  }

  if (acao === 'marcar' && metodo === 'POST') {
    const recusa = await conferirAgente(metodo, caminho, cabecalhos, corpoTexto)
    if (recusa) return falha(recusa, 401)
    const nonce = String(corpo.nonce ?? '')
    if (nonce.length < 16 || noncesUsados.has(nonce)) return falha('Pedido repetido.', 409)
    noncesUsados.set(nonce, Date.now())
    for (const [n, em] of noncesUsados) if (Date.now() - em > 120_000) noncesUsados.delete(n)
    const funcionarioId = String(corpo.funcionarioId ?? '')
    const simulado = corpo.modo === 'simulador'
    let resposta: Resposta = falha('Não foi possível registrar o ponto.')
    await alterarBanco((banco) => {
      const config = configRepP(banco)
      if (simulado && !config.permitirSimulador) {
        resposta = falha('O leitor simulado está desligado na configuração do ponto.', 403)
        return
      }
      const cadastro = colecao(banco, 'digitaisPonto').find((c) => c.funcionarioId === funcionarioId)
      const funcionario = colecao(banco, 'funcionarios').find((f) => f.id === funcionarioId && !f.externo)
      if (!cadastro || !funcionario) {
        resposta = falha('Digital não reconhecida.', 404)
        return
      }
      const r = registrarMarcacao(banco, funcionario, { coletor: COLETORES.dispositivoEletronico, metodo: simulado ? 'simulador' : 'biometria' })
      if ('erro' in r) {
        resposta = falha(r.erro, r.status)
        return
      }
      resposta = { corpo: { comprovante: respostaComprovante(banco, r.marcacao), batidas: r.batidas }, status: 201 }
    })
    return resposta
  }

  if (acao === 'marcar-senha' && metodo === 'POST') {
    const cpf = somenteDigitos(corpo.cpf)
    const senha = String(corpo.senha ?? '')
    if (cpf.length !== 11 || !senha) return falha('Informe o CPF e a senha.')
    for (const [chave, tentativa] of tentativasSenha) if (Date.now() - tentativa.desde > 5 * 60_000) tentativasSenha.delete(chave)
    const t = tentativasSenha.get(cpf)
    if (t && Date.now() - t.desde < 5 * 60_000 && t.quantidade >= 5) {
      return falha('Muitas tentativas. Aguarde 5 minutos ou procure o RH.', 429)
    }
    let resposta: Resposta = falha('CPF ou senha incorretos.', 401)
    await alterarBanco((banco) => {
      const config = configRepP(banco)
      if (!config.permitirSenhaNoTerminal) {
        resposta = falha('A marcação com CPF e senha está desligada. Procure o RH.', 403)
        return
      }
      // Recontratado tem mais de um cadastro com o mesmo CPF: vale o vínculo em vigor.
      const funcionario = funcionarioDoCpf(colecao(banco, 'funcionarios').filter((f) => !f.externo), cpf, hojeLocal())
      const acesso = funcionario?.acesso as { habilitado?: boolean; senhaHash?: string } | undefined
      if (!funcionario || !acesso?.habilitado || !senhaBate(senha, acesso.senhaHash)) {
        const atual = tentativasSenha.get(cpf)
        tentativasSenha.set(cpf, atual && Date.now() - atual.desde < 5 * 60_000 ? { ...atual, quantidade: atual.quantidade + 1 } : { quantidade: 1, desde: Date.now() })
        return
      }
      tentativasSenha.delete(cpf)
      const r = registrarMarcacao(banco, funcionario, { coletor: COLETORES.navegador, metodo: 'senha' })
      if ('erro' in r) {
        resposta = falha(r.erro, r.status)
        return
      }
      resposta = { corpo: { comprovante: respostaComprovante(banco, r.marcacao), batidas: r.batidas }, status: 201 }
    })
    return resposta
  }

  return falha('Rota do terminal não encontrada.', 404)
}
