/**
 * Auditoria: toda alteração que deu certo fica registrada (quem, quando, o quê, antes e depois).
 *   GET /auditoria?pagina&limite&entidade&usuarioId&dataInicio&dataFim → { logs, total }
 * Senhas e tokens nunca entram no registro.
 *
 * Os registros ficam em dados/auditoria.jsonl (uma linha por registro, só acrescentando no fim),
 * fora do db.json: assim o banco não cresce a cada alteração. Quando o arquivo passa de 20 MB,
 * ele é guardado como dados/auditoria-AAAA-MM-DD-HHMMSS.jsonl e um novo começa (nada é apagado).
 */
import { diaBrasilia } from '@/lib/data-brasilia'
import { promises as fs } from 'fs'
import path from 'path'
import { colecao, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'

const DIRETORIO_DADOS = path.join(process.cwd(), 'dados')
const CAMINHO_AUDITORIA = path.join(DIRETORIO_DADOS, 'auditoria.jsonl')
const TAMANHO_MAXIMO = 20 * 1024 * 1024
const SENSIVEIS = /senha|password|token|apiToken|senhaHash|segredo|secret|certificadoBase64|chaveBase64/i

function limparSensiveis(v: unknown, profundidade = 0): unknown {
  if (profundidade > 4) return '…'
  if (Array.isArray(v)) return v.slice(0, 50).map((x) => limparSensiveis(x, profundidade + 1))
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>).map(([k, x]) => [k, SENSIVEIS.test(k) ? '••••' : limparSensiveis(x, profundidade + 1)])
    )
  }
  if (typeof v === 'string' && v.length > 2000) return `${v.slice(0, 2000)}…` // anexos/imagens em base64
  return v
}

function nomeDaAcao(metodo: string, segmentos: string[]): string {
  const ultima = segmentos[segmentos.length - 1] ?? ''
  if (metodo === 'DELETE') return 'excluir'
  if (metodo === 'POST' && segmentos.length === 1) return 'criar'
  if (segmentos.length >= 3 && !/^[0-9a-f-]{8,}$/i.test(ultima)) return ultima
  return metodo === 'POST' ? 'criar' : 'editar'
}

/** Fila própria: uma linha por vez no arquivo. */
let fila: Promise<unknown> = Promise.resolve()

function carimbo(d = new Date()) {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/** Acrescenta registros no fim do arquivo (guarda o arquivo cheio e começa outro). */
function acrescentar(registros: Registro[]): Promise<void> {
  if (!registros.length) return Promise.resolve()
  const tarefa = fila.then(async () => {
    await fs.mkdir(DIRETORIO_DADOS, { recursive: true })
    try {
      const { size } = await fs.stat(CAMINHO_AUDITORIA)
      if (size > TAMANHO_MAXIMO) await fs.rename(CAMINHO_AUDITORIA, path.join(DIRETORIO_DADOS, `auditoria-${carimbo()}.jsonl`))
    } catch {
      // Arquivo ainda não existe.
    }
    await fs.appendFile(CAMINHO_AUDITORIA, registros.map((r) => JSON.stringify(r)).join('\n') + '\n', 'utf8')
  })
  fila = tarefa.catch(() => undefined)
  return tarefa
}

export async function registrarAuditoria(
  usuario: Registro,
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  antes: unknown,
  respostaCorpo: unknown
) {
  if (metodo === 'GET' || segmentos[0] === 'auth' || segmentos[0] === 'auditoria') return
  const resposta = (respostaCorpo ?? {}) as Record<string, unknown>
  const criadoId =
    (resposta.id as string) ??
    (Object.values(resposta).find((v) => v && typeof v === 'object' && 'id' in (v as object)) as { id?: string } | undefined)?.id
  await acrescentar([
    {
      id: novoId(),
      usuarioId: String(usuario.id),
      usuarioNome: String(usuario.nome ?? ''),
      usuarioEmail: String(usuario.email ?? ''),
      acao: nomeDaAcao(metodo, segmentos),
      entidade: segmentos[0],
      entidadeId: segmentos[1] && segmentos.length >= 2 ? segmentos[1] : criadoId ?? '',
      rota: `${metodo} /${segmentos.join('/')}`,
      valoresAntes: limparSensiveis(antes ?? null),
      valoresDepois: limparSensiveis(Object.keys(corpo).length ? corpo : null),
      criadoEm: new Date().toISOString(),
    },
  ])
}

/**
 * Uma vez: os registros que estavam dentro do db.json vão para o arquivo da auditoria
 * (na mesma ordem) e saem do banco. Nenhum registro é descartado.
 */
export async function migrarAuditoriaDoBanco(banco: Banco): Promise<boolean> {
  if (!Array.isArray(banco.auditoria)) return false
  await acrescentar(colecao(banco, 'auditoria'))
  delete banco.auditoria
  return true
}

/** Registro como estava antes da alteração (para PUT/PATCH/DELETE de um item). */
export function estadoAnterior(banco: Banco, colecaoNome: string | null, id: string | undefined): unknown {
  if (!colecaoNome || !id) return null
  const item = colecao(banco, colecaoNome).find((r) => r.id === id)
  return item ? structuredClone(item) : null
}

/** Registros do arquivo atual, convertidos uma vez enquanto o arquivo não mudar. */
let cacheLeitura: { mtimeMs: number; tamanho: number; logs: Registro[] } | null = null

/** Arquivos cheios já guardados (auditoria-AAAA-MM-DD-HHMMSS.jsonl), do mais antigo ao mais novo. */
async function arquivosGuardados(): Promise<string[]> {
  const nomes = await fs.readdir(DIRETORIO_DADOS).catch(() => [] as string[])
  return nomes.filter((n) => /^auditoria-\d{4}-\d{2}-\d{2}-\d{6}\.jsonl$/.test(n)).sort()
}

/** Os arquivos guardados (lidos do disco a cada consulta) seguidos do arquivo em uso. */
async function lerRegistros(): Promise<Registro[]> {
  await fila
  const guardados: Registro[][] = []
  for (const nome of await arquivosGuardados()) guardados.push(await lerArquivo(path.join(DIRETORIO_DADOS, nome)))
  let atuais: Registro[] = []
  try {
    const info = await fs.stat(CAMINHO_AUDITORIA)
    if (!cacheLeitura || cacheLeitura.mtimeMs !== info.mtimeMs || cacheLeitura.tamanho !== info.size) {
      cacheLeitura = { mtimeMs: info.mtimeMs, tamanho: info.size, logs: await lerArquivo(CAMINHO_AUDITORIA) }
    }
    atuais = cacheLeitura.logs
  } catch {
    // Arquivo em uso ainda não existe.
  }
  return guardados.length ? [...guardados.flat(), ...atuais] : atuais
}

async function lerArquivo(caminho: string): Promise<Registro[]> {
  const logs: Registro[] = []
  for (const linha of (await fs.readFile(caminho, 'utf8')).split('\n')) {
    if (!linha.trim()) continue
    try {
      logs.push(JSON.parse(linha) as Registro)
    } catch {
      // Linha incompleta (queda no meio da gravação): ignora só ela.
    }
  }
  return logs
}

export async function consultarAuditoria(params: URLSearchParams) {
  const pagina = Math.max(1, Number(params.get('pagina')) || 1)
  const limite = Math.min(200, Math.max(1, Number(params.get('limite')) || 20))
  const entidade = params.get('entidade') ?? ''
  const usuarioId = params.get('usuarioId') ?? ''
  const de = params.get('dataInicio') ?? ''
  const ate = params.get('dataFim') ?? ''
  const noPeriodo = (dia: string) => (!de || dia >= de) && (!ate || dia <= ate)
  const filtrados = (await lerRegistros())
    .filter(
      (l) =>
        (!entidade || l.entidade === entidade) &&
        (!usuarioId || l.usuarioId === usuarioId) &&
        ((!de && !ate) || noPeriodo(diaBrasilia(l.criadoEm)))
    )
    .reverse()
  return {
    logs: filtrados.slice((pagina - 1) * limite, pagina * limite).map((l) => ({
      ...l,
      usuario: { id: l.usuarioId, name: l.usuarioNome, email: l.usuarioEmail },
    })),
    total: filtrados.length,
    pagina,
    limite,
  }
}
