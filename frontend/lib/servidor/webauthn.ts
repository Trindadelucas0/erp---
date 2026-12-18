/**
 * Conferência de WebAuthn (passkey) no servidor, só com o crypto do Node.
 *
 * O celular do colaborador guarda uma chave privada protegida pela biometria ou pelo
 * bloqueio do aparelho; o sistema guarda só a chave pública. A digital ou o rosto nunca
 * saem do aparelho. Aqui ficam: a leitura do cadastro (attestationObject, sem conferir o
 * fabricante — "attestation: none") e a conferência da assinatura de cada uso.
 */
import { createHash, createPublicKey, verify, type JsonWebKey } from 'crypto'

export function paraBase64Url(dados: Uint8Array): string {
  return Buffer.from(dados).toString('base64url')
}

export function deBase64Url(texto: string): Buffer {
  return Buffer.from(String(texto ?? ''), 'base64url')
}

const sha256 = (dados: Uint8Array | string) => createHash('sha256').update(dados).digest()

// ─── CBOR (só o que o WebAuthn usa) ──────────────────────────────────────────

type ValorCbor = number | Buffer | string | ValorCbor[] | Map<ValorCbor, ValorCbor> | boolean | null

/** Lê um valor CBOR a partir de `inicio`. Devolve o valor e a posição seguinte. */
export function lerCbor(dados: Buffer, inicio = 0, nivel = 0): { valor: ValorCbor; fim: number } {
  if (nivel > 8) throw new Error('CBOR aninhado demais.')
  if (inicio >= dados.length) throw new Error('CBOR incompleto.')
  const primeiro = dados[inicio]
  const tipo = primeiro >> 5
  const info = primeiro & 0x1f
  let pos = inicio + 1
  let n: number
  if (info < 24) n = info
  else if (info === 24) {
    n = dados.readUInt8(pos)
    pos += 1
  } else if (info === 25) {
    n = dados.readUInt16BE(pos)
    pos += 2
  } else if (info === 26) {
    n = dados.readUInt32BE(pos)
    pos += 4
  } else if (tipo === 7 && (info === 20 || info === 21 || info === 22)) {
    n = info
  } else throw new Error('CBOR não suportado.')

  if (tipo === 0) return { valor: n, fim: pos }
  if (tipo === 1) return { valor: -1 - n, fim: pos }
  if (tipo === 2 || tipo === 3) {
    if (pos + n > dados.length) throw new Error('CBOR incompleto.')
    const trecho = dados.subarray(pos, pos + n)
    return { valor: tipo === 2 ? Buffer.from(trecho) : trecho.toString('utf8'), fim: pos + n }
  }
  if (tipo === 4) {
    if (n > 64) throw new Error('CBOR grande demais.')
    const lista: ValorCbor[] = []
    for (let i = 0; i < n; i++) {
      const item = lerCbor(dados, pos, nivel + 1)
      lista.push(item.valor)
      pos = item.fim
    }
    return { valor: lista, fim: pos }
  }
  if (tipo === 5) {
    if (n > 64) throw new Error('CBOR grande demais.')
    const mapa = new Map<ValorCbor, ValorCbor>()
    for (let i = 0; i < n; i++) {
      const chave = lerCbor(dados, pos, nivel + 1)
      const valor = lerCbor(dados, chave.fim, nivel + 1)
      mapa.set(chave.valor, valor.valor)
      pos = valor.fim
    }
    return { valor: mapa, fim: pos }
  }
  if (tipo === 7) {
    if (info === 20) return { valor: false, fim: pos }
    if (info === 21) return { valor: true, fim: pos }
    if (info === 22) return { valor: null, fim: pos }
  }
  throw new Error('CBOR não suportado.')
}

// ─── Chave pública (COSE → JWK) ──────────────────────────────────────────────

/** Converte a chave COSE do autenticador em JWK. Aceita ES256 (P-256) e RS256. */
export function coseParaJwk(cose: ValorCbor): JsonWebKey {
  if (!(cose instanceof Map)) throw new Error('Chave do aparelho inválida.')
  const tipo = cose.get(1)
  const algoritmo = cose.get(3)
  const campo = (n: number) => {
    const v = cose.get(n)
    if (!Buffer.isBuffer(v)) throw new Error('Chave do aparelho inválida.')
    return v
  }
  if (tipo === 2 && algoritmo === -7 && cose.get(-1) === 1) {
    const x = campo(-2)
    const y = campo(-3)
    if (x.length !== 32 || y.length !== 32) throw new Error('Chave do aparelho inválida.')
    return { kty: 'EC', crv: 'P-256', x: paraBase64Url(x), y: paraBase64Url(y) }
  }
  if (tipo === 3 && algoritmo === -257) {
    const n = campo(-1)
    if (n.length < 256) throw new Error('Chave do aparelho fraca.')
    return { kty: 'RSA', n: paraBase64Url(n), e: paraBase64Url(campo(-2)) }
  }
  throw new Error('Este aparelho usa um tipo de chave que o sistema não aceita.')
}

// ─── Dados do autenticador ───────────────────────────────────────────────────

const PRESENCA = 0x01
const VERIFICADO = 0x04
const COM_CREDENCIAL = 0x40

type DadosAutenticador = {
  rpIdHash: Buffer
  presente: boolean
  verificado: boolean
  contador: number
  credencialId?: Buffer
  chave?: JsonWebKey
}

export function lerDadosAutenticador(dados: Buffer): DadosAutenticador {
  if (dados.length < 37) throw new Error('Resposta do aparelho incompleta.')
  const marcas = dados[32]
  const saida: DadosAutenticador = {
    rpIdHash: dados.subarray(0, 32),
    presente: (marcas & PRESENCA) !== 0,
    verificado: (marcas & VERIFICADO) !== 0,
    contador: dados.readUInt32BE(33),
  }
  if (marcas & COM_CREDENCIAL) {
    if (dados.length < 55) throw new Error('Resposta do aparelho incompleta.')
    const tamanho = dados.readUInt16BE(53)
    if (tamanho < 1 || tamanho > 1023 || dados.length < 55 + tamanho) throw new Error('Resposta do aparelho incompleta.')
    saida.credencialId = Buffer.from(dados.subarray(55, 55 + tamanho))
    saida.chave = coseParaJwk(lerCbor(dados, 55 + tamanho).valor)
  }
  return saida
}

type Esperado = { desafio: string; origem: string; tipo: 'webauthn.create' | 'webauthn.get' }

/** Confere o clientDataJSON: é a resposta deste desafio, pedida por esta página. */
function conferirDadosDoCliente(clientDataJSON: Buffer, esperado: Esperado) {
  let dados: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean }
  try {
    dados = JSON.parse(clientDataJSON.toString('utf8'))
  } catch {
    throw new Error('Resposta do aparelho inválida.')
  }
  if (dados.type !== esperado.tipo) throw new Error('Resposta do aparelho de outro tipo.')
  if (dados.challenge !== esperado.desafio) throw new Error('Pedido vencido. Tente de novo.')
  if (dados.origin !== esperado.origem) throw new Error('Esta página não é o endereço do sistema.')
  if (dados.crossOrigin === true) throw new Error('Resposta do aparelho inválida.')
}

function conferirSite(dados: DadosAutenticador, origem: string) {
  const rpId = new URL(origem).hostname
  if (!dados.rpIdHash.equals(sha256(rpId))) throw new Error('Esta chave é de outro endereço.')
  if (!dados.presente || !dados.verificado) throw new Error('O aparelho não confirmou a digital, o rosto ou o bloqueio de tela.')
}

export type CredencialNova = { credencialId: string; chave: JsonWebKey; contador: number }

/** Cadastro: devolve a chave pública do aparelho para guardar. */
export function conferirCadastro(
  resposta: { clientDataJSON: string; attestationObject: string },
  esperado: { desafio: string; origem: string }
): CredencialNova {
  conferirDadosDoCliente(deBase64Url(resposta.clientDataJSON), { ...esperado, tipo: 'webauthn.create' })
  const objeto = lerCbor(deBase64Url(resposta.attestationObject)).valor
  const authData = objeto instanceof Map ? objeto.get('authData') : null
  if (!Buffer.isBuffer(authData)) throw new Error('Resposta do aparelho inválida.')
  const dados = lerDadosAutenticador(authData)
  conferirSite(dados, esperado.origem)
  if (!dados.credencialId || !dados.chave) throw new Error('O aparelho não criou a chave.')
  return { credencialId: paraBase64Url(dados.credencialId), chave: dados.chave, contador: dados.contador }
}

/** Uso: confere a assinatura com a chave guardada. Devolve o novo contador. */
export function conferirUso(
  resposta: { clientDataJSON: string; authenticatorData: string; signature: string },
  esperado: { desafio: string; origem: string },
  guardada: { chave: JsonWebKey; contador: number }
): { contador: number } {
  const clientDataJSON = deBase64Url(resposta.clientDataJSON)
  conferirDadosDoCliente(clientDataJSON, { ...esperado, tipo: 'webauthn.get' })
  const authData = deBase64Url(resposta.authenticatorData)
  const dados = lerDadosAutenticador(authData)
  conferirSite(dados, esperado.origem)
  const assinado = Buffer.concat([authData, sha256(clientDataJSON)])
  let confere = false
  try {
    confere = verify('sha256', assinado, createPublicKey({ key: guardada.chave, format: 'jwk' }), deBase64Url(resposta.signature))
  } catch {
    confere = false
  }
  if (!confere) throw new Error('Assinatura do aparelho não confere.')
  // Chaves sincronizadas (iCloud, Google) mandam sempre 0; quando o aparelho conta, não pode voltar.
  if ((dados.contador > 0 || guardada.contador > 0) && dados.contador <= guardada.contador) {
    throw new Error('Esta chave parece ter sido copiada. Fale com o RH para ativar o celular de novo.')
  }
  return { contador: dados.contador }
}
