/**
 * Ponto pelo celular do próprio colaborador (REP-P, coletor "navegador").
 *
 * O colaborador se identifica com a digital, o rosto ou o bloqueio de tela do aparelho
 * (WebAuthn/passkey): o sistema guarda só a chave pública do aparelho, nunca a biometria.
 * O RH gera um link de ativação por colaborador; quem abre o link confirma o CPF e o
 * aparelho passa a valer para marcar.
 *
 * A marcação nunca é recusada por horário nem por lugar (a Portaria 671 proíbe restringir):
 * a localização, quando o colaborador permite, fica gravada e vira aviso para o gestor.
 *
 *   Com login (tela Controle de ponto):
 *     GET    /ponto/celulares                    → aparelhos ativos e links pendentes
 *     POST   /ponto/celulares/ativacoes          → gera o link de ativação de um colaborador
 *     DELETE /ponto/celulares/ativacoes/:id      → cancela um link pendente
 *     DELETE /ponto/celulares/:id                → remove um aparelho
 *   Sem login (página /ponto-celular, no aparelho do colaborador):
 *     GET    /ponto-celular/status
 *     GET    /ponto-celular/ativacao/:codigo
 *     POST   /ponto-celular/ativacao/:codigo/opcoes    → confere o CPF e devolve o desafio
 *     POST   /ponto-celular/ativacao/:codigo/concluir  → guarda a chave do aparelho
 *     POST   /ponto-celular/opcoes                     → desafio para marcar ou ver comprovantes
 *     POST   /ponto-celular/marcar
 *     POST   /ponto-celular/comprovantes
 */
import { createHash, createHmac, randomBytes, timingSafeEqual, type JsonWebKey } from 'crypto'
import { COLETORES, somenteDigitos, type LocalMarcacao } from '@/lib/rh/rep-p'
import { alterarBanco, colecao, lerBanco, novoId, type Banco, type Registro } from '@/lib/servidor/banco-json'
import { configRepP, empregadorDe, marcacoesRep, registrarMarcacao, respostaComprovante } from '@/lib/servidor/ponto-rep'
import { conferirCadastro, conferirUso, deBase64Url, paraBase64Url } from '@/lib/servidor/webauthn'
import { hojeLocal } from '@/lib/logistica'

type Resposta = { corpo: unknown; status?: number }

function falha(mensagem: string, status = 400): Resposta {
  return { corpo: { mensagem }, status }
}

const HORAS_DO_LINK = 72
const MAXIMO_DE_APARELHOS = 3
const TENTATIVAS_DE_CPF = 5
const DIAS_DE_COMPROVANTES = 90

type Aparelho = {
  id: string
  funcionarioId: string
  credencialId: string
  chave: JsonWebKey
  contador: number
  nome: string
  /** Endereço do sistema em que o aparelho foi ativado: a chave só vale nele. */
  origem: string
  termoAceitoEm: string
  ativadoEm: string
  ultimoUsoEm: string | null
}

type Ativacao = {
  id: string
  funcionarioId: string
  codigoHash: string
  origem: string
  criadoEm: string
  criadoPor: string
  validoAte: string
  tentativas: number
  usadoEm: string | null
}

const aparelhosDe = (banco: Banco) => colecao(banco, 'celularesPonto') as unknown as Aparelho[]
const ativacoesDe = (banco: Banco) => colecao(banco, 'ativacoesCelularPonto') as unknown as Ativacao[]
const resumo = (texto: string) => createHash('sha256').update(texto, 'utf8').digest('hex')

function ativacaoVale(a: Ativacao | undefined): a is Ativacao {
  return !!a && !a.usadoEm && a.tentativas < TENTATIVAS_DE_CPF && new Date(a.validoAte).getTime() > Date.now()
}

function funcionarioAtivo(banco: Banco, id: string): Registro | undefined {
  const f = colecao(banco, 'funcionarios').find((x) => x.id === id && !x.externo)
  if (!f) return undefined
  if (f.dataDesligamento && String(f.dataDesligamento) < hojeLocal()) return undefined
  return f
}

// ─── Desafios (uso único, 5 minutos) ─────────────────────────────────────────

// O desafio é assinado pelo servidor (nada fica guardado ao pedir, então pedir muitos não
// enche a memória nem trava quem está marcando). Só o desafio já usado com sucesso é
// lembrado, para a mesma resposta do aparelho não valer duas vezes.

type Finalidade = 'ativar' | 'usar'
const VALIDADE_DO_DESAFIO = 5 * 60_000
const SEGREDO_DOS_DESAFIOS = randomBytes(32)
const desafiosUsados = new Map<string, number>()

function seloDoDesafio(corpo: string, finalidade: Finalidade, ativacaoId: string): string {
  return createHmac('sha256', SEGREDO_DOS_DESAFIOS).update(`${corpo}.${finalidade}.${ativacaoId}`).digest('base64url')
}

function novoDesafio(finalidade: Finalidade, ativacaoId = ''): string {
  const corpo = `${randomBytes(16).toString('base64url')}.${Date.now()}`
  return `${corpo}.${seloDoDesafio(corpo, finalidade, ativacaoId)}`
}

/** Tira o desafio da resposta do aparelho e confere: é nosso, desta finalidade, dentro do prazo e ainda não usado. */
function desafioDaResposta(clientDataJSON: unknown, finalidade: Finalidade, ativacaoId = ''): string | null {
  let desafio = ''
  try {
    desafio = String((JSON.parse(deBase64Url(String(clientDataJSON ?? '')).toString('utf8')) as { challenge?: string }).challenge ?? '')
  } catch {
    return null
  }
  const partes = desafio.split('.')
  if (partes.length !== 3 || desafio.length > 200) return null
  const [aleatorio, criadoEm, selo] = partes
  const esperado = Buffer.from(seloDoDesafio(`${aleatorio}.${criadoEm}`, finalidade, ativacaoId))
  const recebido = Buffer.from(selo)
  if (esperado.length !== recebido.length || !timingSafeEqual(esperado, recebido)) return null
  const idade = Date.now() - Number(criadoEm)
  if (!(idade >= 0 && idade <= VALIDADE_DO_DESAFIO) || desafiosUsados.has(desafio)) return null
  return desafio
}

/** Marca o desafio como usado. Devolve false se outra chamada já o usou. */
function gastarDesafio(desafio: string): boolean {
  for (const [d, em] of desafiosUsados) if (Date.now() - em > VALIDADE_DO_DESAFIO) desafiosUsados.delete(d)
  if (desafiosUsados.has(desafio)) return false
  desafiosUsados.set(desafio, Date.now())
  return true
}

const PEDIDO_VENCIDO = 'Pedido vencido. Toque no botão de novo.'

function localInformado(valor: unknown): LocalMarcacao | null {
  if (!valor || typeof valor !== 'object') return null
  const v = valor as Record<string, unknown>
  const latitude = Number(v.latitude)
  const longitude = Number(v.longitude)
  const precisao = Number(v.precisaoMetros)
  if (typeof v.latitude !== 'number' || typeof v.longitude !== 'number') return null
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
  return {
    latitude: Math.round(latitude * 1e6) / 1e6,
    longitude: Math.round(longitude * 1e6) / 1e6,
    precisaoMetros: Number.isFinite(precisao) && precisao >= 0 ? Math.min(Math.round(precisao), 100_000) : 0,
  }
}

// ─── Gestão (com login) ──────────────────────────────────────────────────────

export async function tratarCelularesPonto(
  metodo: string,
  segmentos: string[],
  corpo: Record<string, unknown>,
  usuario: Registro,
  origem: string
): Promise<Resposta | null> {
  if (segmentos[0] !== 'ponto' || segmentos[1] !== 'celulares') return null
  const [, , terceiro, quarto] = segmentos

  if (metodo === 'GET' && !terceiro) {
    const banco = await lerBanco()
    return {
      corpo: {
        permitido: configRepP(banco).permitirCelular,
        aparelhos: aparelhosDe(banco).map((a) => ({ id: a.id, funcionarioId: a.funcionarioId, nome: a.nome, ativadoEm: a.ativadoEm, ultimoUsoEm: a.ultimoUsoEm })),
        ativacoes: ativacoesDe(banco)
          .filter(ativacaoVale)
          .map((a) => ({ id: a.id, funcionarioId: a.funcionarioId, validoAte: a.validoAte, criadoPor: a.criadoPor })),
      },
    }
  }

  if (metodo === 'POST' && terceiro === 'ativacoes' && !quarto) {
    const funcionarioId = String(corpo.funcionarioId ?? '')
    if (!funcionarioId) return falha('Escolha o colaborador.')
    if (!/^https?:\/\//.test(origem)) return falha('Não foi possível descobrir o endereço do sistema.', 500)
    const codigo = randomBytes(24).toString('base64url')
    const validoAte = new Date(Date.now() + HORAS_DO_LINK * 3_600_000).toISOString()
    let erro = ''
    await alterarBanco((banco) => {
      const funcionario = funcionarioAtivo(banco, funcionarioId)
      if (!funcionario) {
        erro = 'Colaborador não encontrado ou com o contrato encerrado.'
        return
      }
      if (somenteDigitos(funcionario.cpf).length !== 11) {
        erro = 'O colaborador não tem CPF cadastrado: ele confirma o CPF ao ativar o celular.'
        return
      }
      if (aparelhosDe(banco).filter((a) => a.funcionarioId === funcionarioId).length >= MAXIMO_DE_APARELHOS) {
        erro = `Este colaborador já tem ${MAXIMO_DE_APARELHOS} aparelhos. Remova um antes de ativar outro.`
        return
      }
      // Um link por vez: o anterior deixa de valer.
      const lista = ativacoesDe(banco)
      for (let i = lista.length - 1; i >= 0; i--) {
        if (lista[i].funcionarioId === funcionarioId && !lista[i].usadoEm) lista.splice(i, 1)
      }
      lista.push({
        id: novoId(),
        funcionarioId,
        codigoHash: resumo(codigo),
        origem,
        criadoEm: new Date().toISOString(),
        criadoPor: String(usuario.nome ?? usuario.id),
        validoAte,
        tentativas: 0,
        usadoEm: null,
      })
    })
    if (erro) return falha(erro)
    // O código vai uma única vez, para a tela montar o link; no banco fica só o resumo dele.
    // O nome do campo tem "token" para a auditoria não gravar o código (ver lib/servidor/auditoria.ts).
    return { corpo: { ok: true, tokenAtivacao: codigo, enderecoDoSistema: origem, validoAte }, status: 201 }
  }

  if (metodo === 'DELETE' && terceiro === 'ativacoes' && quarto) {
    const removido = await alterarBanco((banco) => {
      const lista = ativacoesDe(banco)
      const i = lista.findIndex((a) => a.id === quarto && !a.usadoEm)
      if (i < 0) return false
      lista.splice(i, 1)
      return true
    })
    return removido ? { corpo: { ok: true } } : falha('Link não encontrado.', 404)
  }

  if (metodo === 'DELETE' && terceiro && !quarto) {
    const removido = await alterarBanco((banco) => {
      const lista = aparelhosDe(banco)
      const i = lista.findIndex((a) => a.id === terceiro)
      if (i < 0) return false
      lista.splice(i, 1)
      return true
    })
    return removido ? { corpo: { ok: true } } : falha('Aparelho não encontrado.', 404)
  }

  return falha('Rota dos celulares do ponto não encontrada.', 404)
}

// ─── Página do colaborador (sem login) ───────────────────────────────────────

type RespostaDoAparelho = { clientDataJSON?: unknown; attestationObject?: unknown; authenticatorData?: unknown; signature?: unknown; id?: unknown }

function texto(valor: unknown, limite: number): string {
  const t = typeof valor === 'string' ? valor : ''
  return t.length <= limite ? t : ''
}

export async function tratarPontoCelular(metodo: string, segmentos: string[], corpoTexto: string): Promise<Resposta> {
  const acao = segmentos[1] ?? ''
  let corpo: Record<string, unknown> = {}
  try {
    corpo = corpoTexto ? (JSON.parse(corpoTexto) as Record<string, unknown>) : {}
  } catch {
    return falha('Corpo inválido.')
  }
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) return falha('Corpo inválido.')
  const credencial = (corpo.credencial && typeof corpo.credencial === 'object' ? corpo.credencial : {}) as RespostaDoAparelho

  if (acao === 'status' && metodo === 'GET') {
    const banco = await lerBanco()
    const config = configRepP(banco)
    const emp = empregadorDe(banco, config)
    return { corpo: { configurado: !!emp, permitido: config.permitirCelular, empresa: emp?.razao ?? null, local: config.localPrestacao || null } }
  }

  // ── Ativação pelo link do RH ──
  if (acao === 'ativacao') {
    const codigo = segmentos[2] ?? ''
    const passo = segmentos[3] ?? ''
    if (codigo.length < 20 || codigo.length > 64) return falha('Este link de ativação não vale mais. Peça outro ao RH.', 404)
    const codigoHash = resumo(codigo)
    const banco = await lerBanco()
    const ativacao = ativacoesDe(banco).find((a) => a.codigoHash === codigoHash)
    const funcionario = ativacaoVale(ativacao) ? funcionarioAtivo(banco, ativacao.funcionarioId) : undefined
    if (!ativacaoVale(ativacao) || !funcionario) return falha('Este link de ativação não vale mais. Peça outro ao RH.', 404)
    if (!configRepP(banco).permitirCelular) return falha('O ponto pelo celular está desligado. Procure o RH.', 403)

    if (!passo && metodo === 'GET') {
      return { corpo: { primeiroNome: String(funcionario.nome ?? '').trim().split(/\s+/)[0] ?? '', validoAte: ativacao.validoAte } }
    }

    if (metodo !== 'POST' || (passo !== 'opcoes' && passo !== 'concluir')) return falha('Rota não encontrada.', 404)

    // O link pode ter sido repassado: só segue quem sabe o CPF do colaborador.
    if (somenteDigitos(corpo.cpf) !== somenteDigitos(funcionario.cpf)) {
      const restam = await alterarBanco((b) => {
        const a = ativacoesDe(b).find((x) => x.id === ativacao.id)
        if (!a) return 0
        a.tentativas += 1
        return Math.max(TENTATIVAS_DE_CPF - a.tentativas, 0)
      })
      return falha(restam > 0 ? `CPF não confere. Restam ${restam} tentativa(s).` : 'CPF não confere. O link foi bloqueado: peça outro ao RH.', 401)
    }

    if (passo === 'opcoes') {
      return {
        corpo: {
          desafio: novoDesafio('ativar', ativacao.id),
          rpId: new URL(ativacao.origem).hostname,
          empresa: empregadorDe(banco, configRepP(banco))?.razao || 'Registro de ponto',
          usuario: { id: randomBytes(16).toString('base64url'), nome: String(funcionario.nome ?? '') },
          // O mesmo aparelho não é ativado duas vezes.
          jaAtivados: aparelhosDe(banco).filter((a) => a.funcionarioId === funcionario.id).map((a) => a.credencialId),
        },
      }
    }

    if (corpo.termoAceito !== true) return falha('Marque que você leu e concorda com o termo de uso do celular para o ponto.')
    const desafio = desafioDaResposta(credencial.clientDataJSON, 'ativar', ativacao.id)
    if (!desafio) return falha(PEDIDO_VENCIDO, 409)
    let nova
    try {
      nova = conferirCadastro(
        { clientDataJSON: texto(credencial.clientDataJSON, 4000), attestationObject: texto(credencial.attestationObject, 20_000) },
        { desafio, origem: ativacao.origem }
      )
    } catch (e) {
      return falha(e instanceof Error ? e.message : 'Não foi possível ativar este aparelho.', 400)
    }
    if (!gastarDesafio(desafio)) return falha(PEDIDO_VENCIDO, 409)
    let erro = ''
    await alterarBanco((b) => {
      const a = ativacoesDe(b).find((x) => x.id === ativacao.id)
      if (!ativacaoVale(a)) {
        erro = 'Este link de ativação não vale mais. Peça outro ao RH.'
        return
      }
      const lista = aparelhosDe(b)
      if (lista.some((x) => x.credencialId === nova.credencialId)) {
        erro = 'Este aparelho já está ativado.'
        return
      }
      if (lista.filter((x) => x.funcionarioId === a.funcionarioId).length >= MAXIMO_DE_APARELHOS) {
        erro = `Você já tem ${MAXIMO_DE_APARELHOS} aparelhos ativados. Peça ao RH para remover um.`
        return
      }
      const agora = new Date().toISOString()
      lista.push({
        id: novoId(),
        funcionarioId: a.funcionarioId,
        credencialId: nova.credencialId,
        chave: nova.chave,
        contador: nova.contador,
        nome: texto(corpo.aparelho, 80).replace(/[^\p{L}\p{N} ._()-]/gu, '').trim() || 'Celular',
        origem: a.origem,
        termoAceitoEm: agora,
        ativadoEm: agora,
        ultimoUsoEm: null,
      })
      a.usadoEm = agora
    })
    if (erro) return falha(erro, 409)
    return { corpo: { ok: true, credencialId: nova.credencialId, primeiroNome: String(funcionario.nome ?? '').trim().split(/\s+/)[0] ?? '' }, status: 201 }
  }

  if (acao === 'opcoes' && metodo === 'POST') return { corpo: { desafio: novoDesafio('usar') } }

  // ── Marcar o ponto e ver os comprovantes: sempre com a confirmação do aparelho ──
  if ((acao === 'marcar' || acao === 'comprovantes') && metodo === 'POST') {
    const desafio = desafioDaResposta(credencial.clientDataJSON, 'usar')
    if (!desafio) return falha(PEDIDO_VENCIDO, 409)
    const credencialId = texto(credencial.id, 1400)
    const local = acao === 'marcar' ? localInformado(corpo.local) : null
    let resposta: Resposta = falha('Este celular não está ativado para o ponto. Peça o link de ativação ao RH.', 404)
    await alterarBanco((banco) => {
      const aparelho = aparelhosDe(banco).find((a) => a.credencialId === credencialId)
      const funcionario = aparelho ? colecao(banco, 'funcionarios').find((f) => f.id === aparelho.funcionarioId && !f.externo) : undefined
      if (!aparelho || !funcionario) return
      if (!configRepP(banco).permitirCelular) {
        resposta = falha('O ponto pelo celular está desligado. Procure o RH.', 403)
        return
      }
      try {
        const uso = conferirUso(
          {
            clientDataJSON: texto(credencial.clientDataJSON, 4000),
            authenticatorData: texto(credencial.authenticatorData, 4000),
            signature: texto(credencial.signature, 2000),
          },
          { desafio, origem: aparelho.origem },
          { chave: aparelho.chave, contador: aparelho.contador }
        )
        // A mesma resposta do aparelho não vale duas vezes.
        if (!gastarDesafio(desafio)) {
          resposta = falha(PEDIDO_VENCIDO, 409)
          return
        }
        aparelho.contador = uso.contador
      } catch (e) {
        resposta = falha(e instanceof Error ? e.message : 'O aparelho não foi reconhecido.', 401)
        return
      }
      aparelho.ultimoUsoEm = new Date().toISOString()

      if (acao === 'comprovantes') {
        const desde = new Date(Date.now() - DIAS_DE_COMPROVANTES * 86_400_000).toISOString().slice(0, 10)
        const minhas = marcacoesRep(banco)
          .filter((m) => m.funcionarioId === funcionario.id && m.data >= desde)
          .sort((a, b) => b.nsr - a.nsr)
          .slice(0, 400)
        resposta = { corpo: { comprovantes: minhas.map((m) => respostaComprovante(banco, m)) } }
        return
      }

      const r = registrarMarcacao(banco, funcionario, { coletor: COLETORES.navegador, metodo: 'celular', local, aparelhoId: aparelho.id })
      if ('erro' in r) {
        resposta = falha(r.erro, r.status)
        return
      }
      resposta = { corpo: { comprovante: respostaComprovante(banco, r.marcacao), batidas: r.batidas, comLocalizacao: !!local }, status: 201 }
    })
    return resposta
  }

  return falha('Rota do ponto pelo celular não encontrada.', 404)
}
