/**
 * REP-P — Registrador Eletrônico de Ponto via Programa (Portaria MTP 671/2021).
 *
 * Funções puras (sem banco): data/hora no formato da Portaria, hash SHA-256 encadeado
 * de cada marcação, arquivos AFD e AEJ e o conteúdo do comprovante do trabalhador.
 *
 * ATENÇÃO: os leiautes abaixo foram escritos a partir do conhecimento da Portaria e
 * ainda precisam ser conferidos campo a campo com o texto oficial vigente (DOU) antes
 * de entregar um arquivo à fiscalização. Tudo o que depende do leiaute está reunido
 * aqui, para que a conferência e eventuais correções fiquem num lugar só.
 */
import { createHash } from 'crypto'

export const VERSAO_LEIAUTE_AFD = '003'
export const VERSAO_LEIAUTE_AEJ = '001'
export const NOME_PROGRAMA = 'ERP - Ponto'
export const VERSAO_PROGRAMA = '1.0'

/** Identificador do coletor da marcação (registro tipo 7 do AFD). Conferir com o leiaute oficial. */
export const COLETORES = {
  aplicativoMobile: '01',
  navegador: '02',
  aplicativoDesktop: '03',
  dispositivoEletronico: '04',
  outro: '05',
} as const
export type CodigoColetor = (typeof COLETORES)[keyof typeof COLETORES]

/** Como o colaborador foi identificado na marcação (fica no espelho e na auditoria). */
export type MetodoIdentificacao = 'biometria' | 'simulador' | 'senha' | 'sessao' | 'celular'

export const ROTULO_METODO: Record<MetodoIdentificacao, string> = {
  celular: 'Celular do colaborador (digital, rosto ou bloqueio do aparelho)',
  biometria: 'Digital',
  simulador: 'Leitor simulado (teste)',
  senha: 'CPF e senha no terminal',
  sessao: 'Botão Bater ponto (usuário logado)',
}

export type ConfigRepP = {
  /** Empresa (empregador) cujos dados saem no AFD, no AEJ e no comprovante. */
  empresaId: string
  /** Local de prestação do serviço (endereço onde o ponto é registrado). */
  localPrestacao: string
  /** CNO ou CAEPF, quando houver (obra ou produtor rural). */
  cnoCaepf: string
  /** Número do certificado de registro do programa no INPI. */
  numeroInpi: string
  desenvolvedorDocumento: string
  desenvolvedorRazao: string
  desenvolvedorEmail: string
  /** Permite o leitor simulado (somente para testes; as marcações ficam identificadas). */
  permitirSimulador: boolean
  /** Permite marcar no terminal com CPF e senha quando a digital não for lida. */
  permitirSenhaNoTerminal: boolean
  /** Permite marcar pelo celular do próprio colaborador (página /ponto-celular). */
  permitirCelular: boolean
  /** Local da empresa, para avisar o gestor de marcação feita longe (nunca bloqueia a marcação). */
  celularLatitude: number | null
  celularLongitude: number | null
  celularRaioMetros: number
  atualizadoEm?: string
  atualizadoPor?: string
  responsavelCpf?: string
}

export const CONFIG_REP_P_PADRAO: ConfigRepP = {
  empresaId: '',
  localPrestacao: '',
  cnoCaepf: '',
  numeroInpi: '',
  desenvolvedorDocumento: '',
  desenvolvedorRazao: '',
  desenvolvedorEmail: '',
  permitirSimulador: false,
  permitirSenhaNoTerminal: true,
  permitirCelular: false,
  celularLatitude: null,
  celularLongitude: null,
  celularRaioMetros: 200,
}

/**
 * Grupos de campos da configuração: cada um tem a sua liberação no cargo (tela Controle de ponto).
 * Quem grava sem a liberação de um grupo mantém os valores já gravados daquele grupo.
 */
export const GRUPOS_CONFIG_PONTO: readonly { item: string; campos: readonly (keyof ConfigRepP)[] }[] = [
  {
    item: 'config-empregador',
    campos: ['empresaId', 'localPrestacao', 'cnoCaepf', 'numeroInpi', 'desenvolvedorDocumento', 'desenvolvedorRazao', 'desenvolvedorEmail'],
  },
  { item: 'config-marcacao', campos: ['permitirSimulador', 'permitirSenhaNoTerminal', 'permitirCelular'] },
  { item: 'config-local', campos: ['celularLatitude', 'celularLongitude', 'celularRaioMetros'] },
]

function coordenada(valor: unknown, limite: number): number | null {
  if (valor === null || valor === undefined || valor === '') return null
  const n = typeof valor === 'number' ? valor : Number(String(valor).replace(',', '.'))
  return Number.isFinite(n) && Math.abs(n) <= limite ? n : null
}

export function completarConfigRepP(parcial: Partial<ConfigRepP> | null | undefined): ConfigRepP {
  const c = { ...CONFIG_REP_P_PADRAO, ...(parcial ?? {}) }
  const latitude = coordenada(c.celularLatitude, 90)
  const longitude = coordenada(c.celularLongitude, 180)
  const raio = Math.round(Number(c.celularRaioMetros))
  return {
    ...c,
    permitirCelular: c.permitirCelular === true,
    // O local só vale com as duas coordenadas.
    celularLatitude: latitude !== null && longitude !== null ? latitude : null,
    celularLongitude: latitude !== null && longitude !== null ? longitude : null,
    celularRaioMetros: Number.isFinite(raio) && raio >= 20 && raio <= 50_000 ? raio : CONFIG_REP_P_PADRAO.celularRaioMetros,
  }
}

/** Onde o celular estava ao marcar (só quando o colaborador permite a localização). */
export type LocalMarcacao = { latitude: number; longitude: number; precisaoMetros: number }

/** Distância em metros entre dois pontos (haversine). */
export function distanciaMetros(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (g: number) => (g * Math.PI) / 180
  const dLat = rad(b.latitude - a.latitude)
  const dLng = rad(b.longitude - a.longitude)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLng / 2) ** 2
  return Math.round(2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h))))
}

export type SituacaoLocal = { texto: string; atencao: boolean; distanciaMetros: number | null }

/**
 * O que o gestor lê sobre o lugar de uma marcação pelo celular. É só um aviso: a Portaria
 * não deixa o sistema recusar marcação, então longe do local ou sem localização ela vale igual.
 */
export function situacaoDoLocal(local: LocalMarcacao | null | undefined, c: Pick<ConfigRepP, 'celularLatitude' | 'celularLongitude' | 'celularRaioMetros'>): SituacaoLocal {
  if (!local) return { texto: 'Sem localização (o colaborador não permitiu ou o aparelho não informou)', atencao: true, distanciaMetros: null }
  if (c.celularLatitude === null || c.celularLongitude === null) return { texto: 'Localização registrada', atencao: false, distanciaMetros: null }
  const d = distanciaMetros(local, { latitude: c.celularLatitude, longitude: c.celularLongitude })
  // A imprecisão do GPS conta a favor do colaborador.
  const fora = d - local.precisaoMetros > c.celularRaioMetros
  const distancia = d >= 1000 ? `${(d / 1000).toFixed(1).replace('.', ',')} km` : `${d} m`
  return { texto: fora ? `Longe do local da empresa (${distancia})` : `No local da empresa (${distancia})`, atencao: fora, distanciaMetros: d }
}

/** O que ainda falta para o REP-P atender à Portaria (mostrado na tela). */
export function pendenciasConfigRepP(c: ConfigRepP, empresaCnpj: string | null): string[] {
  const p: string[] = []
  if (!c.empresaId || !empresaCnpj) p.push('Escolha a empresa (empregador) do registro de ponto.')
  if (!c.localPrestacao.trim()) p.push('Informe o local de prestação do serviço.')
  if (!/^\d+$/.test(somenteDigitos(c.numeroInpi))) p.push('Informe o número do registro do programa no INPI (obrigatório para o REP-P).')
  const doc = somenteDigitos(c.desenvolvedorDocumento)
  if (doc.length !== 11 && doc.length !== 14) p.push('Informe o CNPJ ou CPF de quem desenvolve o programa (atestado técnico).')
  if (!c.desenvolvedorRazao.trim()) p.push('Informe o nome ou razão social de quem desenvolve o programa.')
  if (c.permitirSimulador) p.push('O leitor simulado está liberado: desligue antes de usar o ponto de verdade.')
  return p
}

export function somenteDigitos(v: unknown): string {
  return String(v ?? '').replace(/\D/g, '')
}

const dois = (n: number) => String(n).padStart(2, '0')

/** Deslocamento do fuso no formato da Portaria: "-0300". */
export function fusoPortaria(d: Date): string {
  const min = -d.getTimezoneOffset()
  const sinal = min >= 0 ? '+' : '-'
  const abs = Math.abs(min)
  return `${sinal}${dois(Math.floor(abs / 60))}${dois(abs % 60)}`
}

/** Data e hora no formato da Portaria: AAAA-MM-ddThh:mm:00-0300 (24 caracteres). */
export function dataHoraPortaria(d: Date): string {
  return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())}T${dois(d.getHours())}:${dois(d.getMinutes())}:00${fusoPortaria(d)}`
}

/** Remove acentos e caracteres fora do ISO-8859-1 imprimível básico. */
function textoAfd(v: string): string {
  return v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\x20-\x7e]/g, ' ')
}

/** Campo alfanumérico: alinhado à esquerda, completado com espaços, cortado no tamanho. */
export function alfa(v: unknown, tamanho: number): string {
  return textoAfd(String(v ?? '')).slice(0, tamanho).padEnd(tamanho, ' ')
}

/** Campo numérico: alinhado à direita, completado com zeros. */
export function num(v: unknown, tamanho: number): string {
  const s = somenteDigitos(v)
  return s.slice(-tamanho).padStart(tamanho, '0')
}

export function sha256(texto: string): string {
  return createHash('sha256').update(texto, 'utf8').digest('hex')
}

// ─── Marcação (registro tipo 7) ──────────────────────────────────────────────

export type MarcacaoRep = {
  nsr: number
  funcionarioId: string
  cpf: string
  nome: string
  /** Dia e hora locais (para o espelho). */
  data: string
  hora: string
  /** Data e hora da marcação e da gravação, no formato da Portaria. */
  dataHora: string
  registradoEm: string
  coletor: CodigoColetor
  online: boolean
  metodo: MetodoIdentificacao
  /** Duplicada no mesmo minuto: fica registrada, mas não entra na apuração. */
  duplicada?: boolean
  /** Marcação pelo celular: onde o aparelho estava e qual aparelho (fora do hash da Portaria). */
  local?: LocalMarcacao | null
  aparelhoId?: string
  hashAnterior: string
  hash: string
}

/** Campos 1 a 7 do registro tipo 7 (tudo menos o hash). */
export function corpoRegistro7(m: Pick<MarcacaoRep, 'nsr' | 'dataHora' | 'cpf' | 'registradoEm' | 'coletor' | 'online'>): string {
  return num(m.nsr, 9) + '7' + alfa(m.dataHora, 24) + num(m.cpf, 12) + alfa(m.registradoEm, 24) + num(m.coletor, 2) + (m.online ? '0' : '1')
}

/**
 * Hash da marcação: SHA-256 dos campos do registro concatenados com o hash da marcação
 * anterior (encadeado). Qualquer alteração ou remoção de uma marcação quebra a cadeia.
 */
export function hashMarcacao(m: Parameters<typeof corpoRegistro7>[0], hashAnterior: string): string {
  return sha256(corpoRegistro7(m) + hashAnterior)
}

export type ProblemaIntegridade = { nsr: number; problema: string }

/** Confere a cadeia de hashes. Lista vazia = íntegro. */
export function verificarCadeia(marcacoes: MarcacaoRep[]): ProblemaIntegridade[] {
  const problemas: ProblemaIntegridade[] = []
  let anterior = ''
  let nsrAnterior = 0
  for (const m of [...marcacoes].sort((a, b) => a.nsr - b.nsr)) {
    if (m.nsr <= nsrAnterior) problemas.push({ nsr: m.nsr, problema: 'NSR repetido ou fora de ordem.' })
    if (m.hashAnterior !== anterior) problemas.push({ nsr: m.nsr, problema: 'A marcação anterior foi alterada ou removida.' })
    if (hashMarcacao(m, m.hashAnterior) !== m.hash) problemas.push({ nsr: m.nsr, problema: 'Os dados desta marcação foram alterados.' })
    anterior = m.hash
    nsrAnterior = m.nsr
  }
  return problemas
}

// ─── Eventos do REP (registros tipo 2 e 5) ───────────────────────────────────

export type EventoEmpresa = {
  tipo: 2
  nsr: number
  dataHora: string
  responsavelCpf: string
  documento: string
  cnoCaepf: string
  razao: string
  local: string
}

export type EventoEmpregado = {
  tipo: 5
  nsr: number
  dataHora: string
  operacao: 'I' | 'A' | 'E'
  cpf: string
  nome: string
  responsavelCpf: string
}

export type EventoRep = EventoEmpresa | EventoEmpregado

// ─── AFD ─────────────────────────────────────────────────────────────────────

export type Empregador = { documento: string; razao: string; cnoCaepf: string; local: string }

export type DadosAfd = {
  empregador: Empregador
  numeroInpi: string
  desenvolvedorDocumento: string
  inicio: string
  fim: string
  geradoEm: Date
  eventos: EventoRep[]
  marcacoes: MarcacaoRep[]
}

function tipoDocumento(doc: string): '1' | '2' {
  return somenteDigitos(doc).length === 11 ? '2' : '1'
}

export function gerarAfd(d: DadosAfd): string {
  const linhas: string[] = []
  const emp = d.empregador
  linhas.push(
    '000000000' +
      '1' +
      tipoDocumento(emp.documento) +
      num(emp.documento, 14) +
      alfa(somenteDigitos(emp.cnoCaepf), 14) +
      alfa(emp.razao, 150) +
      alfa(somenteDigitos(d.numeroInpi), 17) +
      alfa(d.inicio, 10) +
      alfa(d.fim, 10) +
      alfa(dataHoraPortaria(d.geradoEm), 24) +
      VERSAO_LEIAUTE_AFD +
      tipoDocumento(d.desenvolvedorDocumento) +
      num(d.desenvolvedorDocumento, 14) +
      alfa('', 30) +
      alfa('', 4)
  )

  const dentro = (dataHora: string) => dataHora.slice(0, 10) >= d.inicio && dataHora.slice(0, 10) <= d.fim
  type Linha = { nsr: number; texto: string; tipo: number }
  const corpo: Linha[] = []
  for (const e of d.eventos) {
    if (!dentro(e.dataHora)) continue
    if (e.tipo === 2) {
      corpo.push({
        nsr: e.nsr,
        tipo: 2,
        texto:
          num(e.nsr, 9) +
          '2' +
          alfa(e.dataHora, 24) +
          num(e.responsavelCpf, 14) +
          tipoDocumento(e.documento) +
          num(e.documento, 14) +
          alfa(somenteDigitos(e.cnoCaepf), 14) +
          alfa(e.razao, 150) +
          alfa(e.local, 100) +
          alfa('', 4),
      })
    } else {
      corpo.push({
        nsr: e.nsr,
        tipo: 5,
        texto:
          num(e.nsr, 9) +
          '5' +
          alfa(e.dataHora, 24) +
          e.operacao +
          num(e.cpf, 12) +
          alfa(e.nome, 52) +
          alfa('', 4) +
          num(e.responsavelCpf, 11) +
          alfa('', 4),
      })
    }
  }
  for (const m of d.marcacoes) {
    if (!dentro(m.dataHora)) continue
    corpo.push({ nsr: m.nsr, tipo: 7, texto: corpoRegistro7(m) + m.hash })
  }
  corpo.sort((a, b) => a.nsr - b.nsr)
  linhas.push(...corpo.map((l) => l.texto))

  const conta = (tipo: number) => num(corpo.filter((l) => l.tipo === tipo).length, 9)
  linhas.push('999999999' + conta(2) + conta(3) + conta(4) + conta(5) + conta(6) + conta(7) + '9')
  return linhas.join('\r\n') + '\r\n'
}

export function nomeArquivoAfd(numeroInpi: string, documentoEmpregador: string): string {
  return `AFD${somenteDigitos(numeroInpi) || '0'}${somenteDigitos(documentoEmpregador)}REP_P.txt`
}

// ─── AEJ ─────────────────────────────────────────────────────────────────────

export type HorarioContratual = { codigo: string; duracaoMinutos: number; periodos: { entrada: string; saida: string }[] }

export type MarcacaoAej = {
  funcionarioId: string
  dataHora: string
  tipo: 'E' | 'S' | 'D'
  sequencia: number
  /** O = original do REP; I = incluída por ajuste. */
  fonte: 'O' | 'I'
  codigoHorario: string
  motivo: string
}

export type DadosAej = {
  empregador: Empregador
  numeroInpi: string
  inicio: string
  fim: string
  geradoEm: Date
  vinculos: { funcionarioId: string; cpf: string; nome: string; matriculaEsocial?: string }[]
  horarios: HorarioContratual[]
  marcacoes: MarcacaoAej[]
  desenvolvedor: { documento: string; razao: string; email: string }
}

function campoAej(v: unknown): string {
  return textoAfd(String(v ?? '')).replace(/\|/g, ' ').trim()
}

export function gerarAej(d: DadosAej): string {
  const linhas: string[][] = []
  const emp = d.empregador
  const cno = somenteDigitos(emp.cnoCaepf)
  linhas.push(['01', tipoDocumento(emp.documento), somenteDigitos(emp.documento), cno.length === 14 ? '' : cno, cno.length === 14 ? cno : '', emp.razao, d.inicio, d.fim, dataHoraPortaria(d.geradoEm), VERSAO_LEIAUTE_AEJ])
  linhas.push(['02', '1', '3', somenteDigitos(d.numeroInpi)])
  const idVinculo = new Map<string, string>()
  d.vinculos.forEach((v, i) => {
    const id = String(i + 1)
    idVinculo.set(v.funcionarioId, id)
    linhas.push(['03', id, somenteDigitos(v.cpf), v.nome])
  })
  for (const h of d.horarios) {
    linhas.push(['04', h.codigo, String(h.duracaoMinutos), ...h.periodos.flatMap((p) => [p.entrada.replace(':', ''), p.saida.replace(':', '')])])
  }
  for (const m of d.marcacoes) {
    const id = idVinculo.get(m.funcionarioId)
    if (!id) continue
    linhas.push(['05', id, m.dataHora, '1', m.tipo, m.tipo === 'D' ? '' : String(m.sequencia), m.fonte, m.codigoHorario, m.fonte === 'O' ? '' : m.motivo])
  }
  for (const v of d.vinculos) {
    if (v.matriculaEsocial) linhas.push(['06', idVinculo.get(v.funcionarioId)!, v.matriculaEsocial])
  }
  linhas.push(['08', NOME_PROGRAMA, VERSAO_PROGRAMA, tipoDocumento(d.desenvolvedor.documento), somenteDigitos(d.desenvolvedor.documento), d.desenvolvedor.razao, d.desenvolvedor.email])
  const conta = (t: string) => String(linhas.filter((l) => l[0] === t).length)
  linhas.push(['99', conta('01'), conta('02'), conta('03'), conta('04'), conta('05'), conta('06'), conta('07'), conta('08')])
  return linhas.map((l) => l.map(campoAej).join('|')).join('\r\n') + '\r\n'
}

export function nomeArquivoAej(documentoEmpregador: string, inicio: string, fim: string): string {
  return `AEJ_${somenteDigitos(documentoEmpregador)}_${inicio}_${fim}.txt`
}

// ─── Comprovante ─────────────────────────────────────────────────────────────

export type Comprovante = {
  titulo: string
  empregadorRazao: string
  empregadorDocumento: string
  local: string
  numeroInpi: string
  nome: string
  cpf: string
  data: string
  hora: string
  dataHora: string
  nsr: number
  hash: string
  metodo: MetodoIdentificacao
  duplicada: boolean
}

export function montarComprovante(m: MarcacaoRep, emp: Empregador, numeroInpi: string): Comprovante {
  return {
    titulo: 'Comprovante de Registro de Ponto do Trabalhador',
    empregadorRazao: emp.razao,
    empregadorDocumento: emp.documento,
    local: emp.local,
    numeroInpi,
    nome: m.nome,
    cpf: m.cpf,
    data: m.data,
    hora: m.hora,
    dataHora: m.dataHora,
    nsr: m.nsr,
    hash: m.hash,
    metodo: m.metodo,
    duplicada: !!m.duplicada,
  }
}
