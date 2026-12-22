/**
 * "Banco de dados" do sistema: um arquivo JSON em frontend/dados/db.json.
 * Se o arquivo não existir, é criado a partir de frontend/dados/seed.json
 * (dados de teste) ou, sem seed, com apenas o usuário admin / admin123.
 * Para voltar aos dados iniciais, basta apagar o db.json.
 * A pasta dados/ está no .gitignore: os dados ficam só nesta máquina.
 * Uso exclusivo no servidor (rotas em app/api).
 */
import { AsyncLocalStorage } from 'async_hooks'
import { promises as fs } from 'fs'
import path from 'path'
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'crypto'
import { sincronizarPedidosDivididos } from '@/lib/pedido-dividido'

export type Registro = Record<string, unknown> & { id: string }
/** Sessão: pessoa e quando entrou (formato antigo: só o id da pessoa, tratado como expirado). */
export type Sessao = { pessoaId: string; criadaEm: string }

export type Banco = Record<string, unknown> & {
  sessoes?: Record<string, string | Sessao>
}

const DIRETORIO_DADOS = path.join(process.cwd(), 'dados')
const CAMINHO_BANCO = path.join(DIRETORIO_DADOS, 'db.json')
const CAMINHO_SEED = path.join(DIRETORIO_DADOS, 'seed.json')

/** Fila simples para que gravações simultâneas não se sobrescrevam. */
let fila: Promise<unknown> = Promise.resolve()

function ehArquivoInexistente(erro: unknown): boolean {
  return (erro as NodeJS.ErrnoException).code === 'ENOENT'
}

/** Banco vazio com apenas o usuário admin (admin / admin123). */
function bancoMinimo(): Banco {
  const papelAdmin = { id: 'papel-admin', name: 'admin', permissions: [] }
  const empresa = { id: 'emp-1', name: 'Empresa local', cnpj: '00.000.000/0000-00', active: true }
  return {
    empresas: [empresa],
    papeis: [papelAdmin],
    permissoes: [],
    usuarios: [
      {
        id: 'usr-admin',
        login: 'admin',
        senhaHash: hashSenha('admin123'),
        name: 'Administrador',
        email: 'admin@local',
        cargo: 'Administrador',
        active: true,
        roles: [{ role: papelAdmin }],
        companies: [{ company: { id: empresa.id, name: empresa.name } }],
        permissoesExtras: [],
        paginasPermitidas: [],
      },
    ],
    sessoes: {},
  }
}

/** Conteúdo inicial: dados/seed.json se existir; senão, banco mínimo. */
async function conteudoInicial(): Promise<string> {
  try {
    return await fs.readFile(CAMINHO_SEED, 'utf8')
  } catch (erro) {
    if (!ehArquivoInexistente(erro)) throw erro
    return JSON.stringify(bancoMinimo(), null, 2)
  }
}

/**
 * Cache do banco em memória: só relê o arquivo quando ele mudou (data de modificação ou tamanho),
 * em vez de ler e converter o JSON inteiro várias vezes por requisição. Mudanças feitas
 * direto no arquivo continuam valendo (a data muda e o cache é descartado).
 */
let cache: { mtimeMs: number; size: number; texto: string } | null = null

/**
 * Banco indisponível (arquivo corrompido ou outra cópia do sistema usando os dados): a API
 * responde 503 com esta mensagem e nada é gravado por cima do arquivo.
 */
export class ErroBancoIndisponivel extends Error {}

/** Texto atual do db.json (do cache, se o arquivo não mudou). */
async function lerTexto(): Promise<string> {
  try {
    const { mtimeMs, size } = await fs.stat(CAMINHO_BANCO)
    if (!cache || cache.mtimeMs !== mtimeMs || cache.size !== size) {
      cache = { mtimeMs, size, texto: await fs.readFile(CAMINHO_BANCO, 'utf8') }
    }
    return cache.texto
  } catch (erro) {
    if (!ehArquivoInexistente(erro)) throw erro
    const inicial = await conteudoInicial()
    await fs.mkdir(DIRETORIO_DADOS, { recursive: true })
    await fs.writeFile(CAMINHO_BANCO, inicial, 'utf8')
    return inicial
  }
}

function converter(texto: string): Banco {
  try {
    return JSON.parse(texto) as Banco
  } catch {
    throw new ErroBancoIndisponivel(
      'O arquivo de dados (dados/db.json) está corrompido e não pôde ser lido. Nada foi gravado. ' +
        'Peça ao responsável técnico para conferir o arquivo com a cópia em dados/backups.'
    )
  }
}

/** Leitura da requisição atual: o banco é convertido uma vez só por requisição. */
const leituraDaRequisicao = new AsyncLocalStorage<{ texto: string | null; banco: Banco | null }>()

/** Roda `tarefa` com o banco lido uma vez e reaproveitado enquanto o arquivo não mudar. */
export function comLeituraUnica<T>(tarefa: () => Promise<T>): Promise<T> {
  return leituraDaRequisicao.run({ texto: null, banco: null }, tarefa)
}

// ─── Uma instância só ────────────────────────────────────────────────────────
// A fila de gravação só vale dentro de um processo: duas cópias do sistema gravando o mesmo
// arquivo perdem dados. A primeira gravação marca dados/instancia.lock (renovado a cada minuto);
// outra cópia viva e recente bloqueia as gravações com mensagem escrita.

const CAMINHO_TRAVA = path.join(DIRETORIO_DADOS, 'instancia.lock')
const TRAVA_VENCIDA_MS = 3 * 60 * 1000
let travaGarantida = false

function processoVivo(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (erro) {
    return (erro as NodeJS.ErrnoException).code === 'EPERM'
  }
}

async function garantirInstanciaUnica() {
  if (travaGarantida) return
  if (process.env.VERCEL) {
    throw new ErroBancoIndisponivel('Este sistema grava os dados em arquivo e não funciona na Vercel (o disco não guarda os dados). Rode em um servidor próprio.')
  }
  try {
    const [texto, info] = await Promise.all([fs.readFile(CAMINHO_TRAVA, 'utf8'), fs.stat(CAMINHO_TRAVA)])
    const pid = Number(texto.trim())
    if (pid && pid !== process.pid && processoVivo(pid) && Date.now() - info.mtimeMs < TRAVA_VENCIDA_MS) {
      throw new ErroBancoIndisponivel(
        `Outra cópia do sistema (processo ${pid}) já está usando os dados. Deixe só uma rodando para não perder informações.`
      )
    }
  } catch (erro) {
    if (erro instanceof ErroBancoIndisponivel) throw erro
  }
  await fs.mkdir(DIRETORIO_DADOS, { recursive: true })
  await fs.writeFile(CAMINHO_TRAVA, String(process.pid), 'utf8')
  travaGarantida = true
  const renovar = setInterval(() => {
    const agora = new Date()
    void fs.utimes(CAMINHO_TRAVA, agora, agora).catch(() => undefined)
  }, 60 * 1000)
  renovar.unref?.()
}

const DIRETORIO_BACKUPS = path.join(DIRETORIO_DADOS, 'backups')
const DIAS_DE_BACKUP = 14
let ultimoBackup = ''

/** Uma cópia por dia do banco (antes da 1ª gravação do dia); guarda os últimos 14 dias. */
async function backupDiario() {
  const d = new Date()
  const dia = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  if (ultimoBackup === dia) return
  const destino = path.join(DIRETORIO_BACKUPS, `db-${dia}.json`)
  try {
    await fs.mkdir(DIRETORIO_BACKUPS, { recursive: true })
    try {
      await fs.access(destino)
    } catch {
      await fs.copyFile(CAMINHO_BANCO, destino)
    }
    const arquivos = (await fs.readdir(DIRETORIO_BACKUPS)).filter((a) => /^db-\d{4}-\d{2}-\d{2}\.json$/.test(a)).sort()
    for (const velho of arquivos.slice(0, Math.max(0, arquivos.length - DIAS_DE_BACKUP))) {
      await fs.unlink(path.join(DIRETORIO_BACKUPS, velho))
    }
    ultimoBackup = dia
  } catch {
    // Backup nunca impede a gravação.
  }
}

const espera = (ms: number) => new Promise((ok) => setTimeout(ok, ms))

/** No Windows o antivírus/OneDrive às vezes segura o arquivo por instantes: tenta de novo. */
async function trocarArquivo(origem: string, destino: string) {
  for (let tentativa = 1; ; tentativa++) {
    try {
      await fs.rename(origem, destino)
      return
    } catch (erro) {
      const codigo = (erro as NodeJS.ErrnoException).code
      if (tentativa >= 6 || !['EPERM', 'EBUSY', 'EACCES'].includes(codigo ?? '')) throw erro
      await espera(100 * tentativa)
    }
  }
}

async function gravarTexto(texto: string) {
  await garantirInstanciaUnica()
  await backupDiario()
  const temporario = `${CAMINHO_BANCO}.tmp`
  await fs.writeFile(temporario, texto, 'utf8')
  await trocarArquivo(temporario, CAMINHO_BANCO)
  const { mtimeMs, size } = await fs.stat(CAMINHO_BANCO)
  cache = { mtimeMs, size, texto }
}

/** Lê o banco (somente leitura). Na mesma requisição, reaproveita a conversão se o arquivo não mudou. */
export function lerBanco(): Promise<Banco> {
  const memoria = leituraDaRequisicao.getStore()
  const tarefa = fila.then(async () => {
    const texto = await lerTexto()
    if (memoria && memoria.texto === texto && memoria.banco) return memoria.banco
    const banco = converter(texto)
    if (memoria) Object.assign(memoria, { texto, banco })
    return banco
  })
  fila = tarefa.catch(() => undefined)
  return tarefa
}

/** Lê, deixa a função alterar o banco e grava o resultado (só se algo mudou). */
export function alterarBanco<T>(alterar: (banco: Banco) => T | Promise<T>): Promise<T> {
  const tarefa = fila.then(async () => {
    const antes = await lerTexto()
    const banco = converter(antes)
    const resultado = await alterar(banco)
    // Pedido com mais de um tipo de entrega: o resumo das partes acompanha qualquer mudança nelas.
    sincronizarPedidosDivididos(banco)
    const depois = JSON.stringify(banco, null, 2)
    if (depois !== antes) await gravarTexto(depois)
    return resultado
  })
  fila = tarefa.catch(() => undefined)
  return tarefa
}

export function colecao(banco: Banco, nome: string): Registro[] {
  if (!Array.isArray(banco[nome])) banco[nome] = []
  return banco[nome] as Registro[]
}

/**
 * Próximo número de uma sequência (orçamento, pedido, requisição, nota...). Guarda o último
 * número usado em banco.contadores: excluir o último registro não faz o número se repetir.
 * `reservar: false` só mostra o próximo (prévia), sem gastar o número.
 */
export function proximoNumero(banco: Banco, sequencia: string, lista: Registro[], reservar = true): number {
  const contadores = (banco.contadores ?? {}) as Record<string, number>
  const maior = lista.reduce((m, r) => Math.max(m, Number(r.numero) || 0), 0)
  const numero = Math.max(Number(contadores[sequencia]) || 0, maior) + 1
  if (reservar) banco.contadores = { ...contadores, [sequencia]: numero }
  return numero
}

export function novoId(): string {
  return randomUUID()
}

/**
 * Senha guardada com scrypt + sal aleatório ("scrypt$sal$hash"). Senhas antigas (SHA-256 puro)
 * continuam valendo e são trocadas pelo formato novo no próximo login.
 */
export function hashSenha(senha: string): string {
  const sal = randomBytes(16).toString('hex')
  return `scrypt$${sal}$${scryptSync(senha, sal, 32).toString('hex')}`
}

export function senhaBate(senha: string, guardado: string | null | undefined): boolean {
  if (!guardado) return false
  if (guardado.startsWith('scrypt$')) {
    const [, sal, hash] = guardado.split('$')
    const calculado = scryptSync(senha, sal, 32)
    const esperado = Buffer.from(hash, 'hex')
    return esperado.length === calculado.length && timingSafeEqual(esperado, calculado)
  }
  return createHash('sha256').update(senha).digest('hex') === guardado
}

/** Formato antigo (SHA-256 sem sal): trocar no próximo login. */
export function hashAntigo(guardado: string | null | undefined): boolean {
  return !!guardado && !guardado.startsWith('scrypt$')
}
