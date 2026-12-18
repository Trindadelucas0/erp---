/**
 * WebAuthn (passkey) no navegador do celular: cria a chave do aparelho na ativação e pede a
 * confirmação (digital, rosto ou bloqueio de tela) em cada marcação. A biometria fica no
 * aparelho; para o servidor vai só a resposta assinada, em base64url.
 */

export function paraBase64Url(dados: ArrayBuffer | Uint8Array): string {
  const bytes = dados instanceof Uint8Array ? dados : new Uint8Array(dados)
  let binario = ''
  for (const b of bytes) binario += String.fromCharCode(b)
  return btoa(binario).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function deBase64Url(texto: string): Uint8Array<ArrayBuffer> {
  const base64 = texto.replace(/-/g, '+').replace(/_/g, '/')
  const binario = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  const bytes = new Uint8Array(new ArrayBuffer(binario.length))
  for (let i = 0; i < binario.length; i++) bytes[i] = binario.charCodeAt(i)
  return bytes
}

/** O aparelho consegue confirmar quem é (digital, rosto ou bloqueio de tela)? */
export async function aparelhoTemConfirmacao(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.PublicKeyCredential || !navigator.credentials) return false
  try {
    return await window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
  } catch {
    return false
  }
}

export type OpcoesDeAtivacao = { desafio: string; rpId: string; empresa: string; usuario: { id: string; nome: string }; jaAtivados: string[] }

export type RespostaDeAtivacao = { id: string; clientDataJSON: string; attestationObject: string }
export type RespostaDeUso = { id: string; clientDataJSON: string; authenticatorData: string; signature: string }

export async function criarChaveDoAparelho(o: OpcoesDeAtivacao): Promise<RespostaDeAtivacao> {
  const credencial = (await navigator.credentials.create({
    publicKey: {
      challenge: deBase64Url(o.desafio),
      rp: { id: o.rpId, name: o.empresa },
      user: { id: deBase64Url(o.usuario.id), name: o.usuario.nome, displayName: o.usuario.nome },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
      excludeCredentials: o.jaAtivados.map((id) => ({ type: 'public-key' as const, id: deBase64Url(id) })),
      attestation: 'none',
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null
  if (!credencial) throw new Error('O aparelho não criou a chave.')
  const resposta = credencial.response as AuthenticatorAttestationResponse
  return {
    id: paraBase64Url(credencial.rawId),
    clientDataJSON: paraBase64Url(resposta.clientDataJSON),
    attestationObject: paraBase64Url(resposta.attestationObject),
  }
}

export async function confirmarNoAparelho(desafio: string, credencialId: string | null): Promise<RespostaDeUso> {
  const credencial = (await navigator.credentials.get({
    publicKey: {
      challenge: deBase64Url(desafio),
      userVerification: 'required',
      // Com a chave conhecida o aparelho vai direto à confirmação; sem ela, mostra as chaves que tem.
      allowCredentials: credencialId ? [{ type: 'public-key', id: deBase64Url(credencialId) }] : [],
      timeout: 120_000,
    },
  })) as PublicKeyCredential | null
  if (!credencial) throw new Error('O aparelho não confirmou.')
  const resposta = credencial.response as AuthenticatorAssertionResponse
  return {
    id: paraBase64Url(credencial.rawId),
    clientDataJSON: paraBase64Url(resposta.clientDataJSON),
    authenticatorData: paraBase64Url(resposta.authenticatorData),
    signature: paraBase64Url(resposta.signature),
  }
}

/** Mensagem para a tela a partir do erro do navegador. */
export function mensagemDoAparelho(erro: unknown, padrao: string): string {
  const nome = erro instanceof DOMException ? erro.name : ''
  if (nome === 'NotAllowedError') return 'A confirmação foi cancelada ou demorou demais. Toque no botão de novo.'
  if (nome === 'InvalidStateError') return 'Este aparelho já está ativado para o ponto.'
  if (nome === 'SecurityError') return 'Abra esta página pelo endereço do sistema (o mesmo do link enviado pelo RH).'
  if (nome === 'NotSupportedError') return 'Este aparelho não aceita esse tipo de confirmação. Fale com o RH.'
  return erro instanceof Error && erro.message && !nome ? erro.message : padrao
}

export type LocalDoAparelho = { latitude: number; longitude: number; precisaoMetros: number }

/** Localização do aparelho no momento da marcação. Sem permissão ou sem sinal devolve null: a marcação segue. */
export function localizarAparelho(esperaMs = 8000): Promise<LocalDoAparelho | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null)
    const limite = setTimeout(() => resolve(null), esperaMs + 500)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        clearTimeout(limite)
        resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, precisaoMetros: p.coords.accuracy })
      },
      () => {
        clearTimeout(limite)
        resolve(null)
      },
      { enableHighAccuracy: true, timeout: esperaMs, maximumAge: 30_000 }
    )
  })
}
