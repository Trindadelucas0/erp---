import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'crypto'
import type { Banco, Registro } from '@/lib/servidor/banco-json'

// Banco em memória: estes testes nunca tocam o arquivo de dados.
const memoria = vi.hoisted(() => ({ banco: {} as Record<string, unknown> }))
vi.mock('@/lib/servidor/banco-json', async (original) => {
  const real = await original<typeof import('@/lib/servidor/banco-json')>()
  return {
    ...real,
    lerBanco: async () => memoria.banco,
    alterarBanco: async <T,>(alterar: (banco: Banco) => T | Promise<T>) => alterar(memoria.banco as Banco),
  }
})

import { tratarCelularesPonto, tratarPontoCelular } from '@/lib/servidor/ponto-celular'
import { tratarPontoRep } from '@/lib/servidor/ponto-rep'
import { tratarPessoas } from '@/lib/servidor/pessoas'
import { TIPOS_ABONO } from '@/lib/rh/ponto'
import { completarConfigRepP, distanciaMetros, situacaoDoLocal, verificarCadeia, type MarcacaoRep } from '@/lib/rh/rep-p'
import { coseParaJwk, lerCbor } from '@/lib/servidor/webauthn'
import { recusaDoAgente } from '@/lib/servidor/agente-claude'

const ORIGEM = 'https://erp.teste.local'
const CPF = '529.982.247-25'
const GESTOR = { id: 'g1', nome: 'Gestora' } as unknown as Registro
const LOJA = { latitude: -15.793889, longitude: -47.882778 }

const sha256 = (d: Buffer | string) => createHash('sha256').update(d).digest()
const b64 = (d: Buffer) => d.toString('base64url')

// ─── Celular de mentira: faz o que o autenticador do aparelho faz ────────────

type Celular = { chave: KeyObject; credencialId: Buffer; cose: Buffer; contador: number }

function novoCelular(): Celular {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const jwk = publicKey.export({ format: 'jwk' })
  const x = Buffer.from(String(jwk.x), 'base64url')
  const y = Buffer.from(String(jwk.y), 'base64url')
  // Mapa COSE: {1: 2 (EC2), 3: -7 (ES256), -1: 1 (P-256), -2: x, -3: y}
  const cose = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), x, Buffer.from([0x22, 0x58, 0x20]), y])
  return { chave: privateKey, credencialId: Buffer.from(sha256(x).subarray(0, 20)), cose, contador: 0 }
}

function dadosDoCliente(tipo: string, desafio: string, origem = ORIGEM) {
  return Buffer.from(JSON.stringify({ type: tipo, challenge: desafio, origin: origem, crossOrigin: false }))
}

function dadosDoAutenticador(c: Celular, opcoes: { comChave?: boolean; marcas?: number; origem?: string } = {}) {
  const cabeca = Buffer.alloc(37)
  sha256(new URL(opcoes.origem ?? ORIGEM).hostname).copy(cabeca, 0)
  cabeca[32] = opcoes.marcas ?? (opcoes.comChave ? 0x45 : 0x05)
  cabeca.writeUInt32BE(c.contador, 33)
  if (!opcoes.comChave) return cabeca
  const tamanho = Buffer.alloc(2)
  tamanho.writeUInt16BE(c.credencialId.length)
  return Buffer.concat([cabeca, Buffer.alloc(16), tamanho, c.credencialId, c.cose])
}

function respostaDeCadastro(c: Celular, desafio: string, opcoes: { origem?: string; marcas?: number } = {}) {
  const authData = dadosDoAutenticador(c, { comChave: true, marcas: opcoes.marcas })
  const tamanho = Buffer.alloc(2)
  tamanho.writeUInt16BE(authData.length)
  // {"fmt": "none", "attStmt": {}, "authData": bytes}
  const objeto = Buffer.concat([
    Buffer.from([0xa3, 0x63]),
    Buffer.from('fmt'),
    Buffer.from([0x64]),
    Buffer.from('none'),
    Buffer.from([0x67]),
    Buffer.from('attStmt'),
    Buffer.from([0xa0, 0x68]),
    Buffer.from('authData'),
    Buffer.from([0x59]),
    tamanho,
    authData,
  ])
  return { id: b64(c.credencialId), clientDataJSON: b64(dadosDoCliente('webauthn.create', desafio, opcoes.origem)), attestationObject: b64(objeto) }
}

function respostaDeUso(c: Celular, desafio: string, opcoes: { assinarCom?: KeyObject; marcas?: number; origem?: string } = {}) {
  c.contador += 1
  const authData = dadosDoAutenticador(c, { marcas: opcoes.marcas })
  const cliente = dadosDoCliente('webauthn.get', desafio, opcoes.origem)
  const assinatura = sign('sha256', Buffer.concat([authData, sha256(cliente)]), opcoes.assinarCom ?? c.chave)
  return { id: b64(c.credencialId), clientDataJSON: b64(cliente), authenticatorData: b64(authData), signature: b64(assinatura) }
}

// ─── Atalhos das chamadas ────────────────────────────────────────────────────

type Corpo = Record<string, unknown>
const publico = async (metodo: string, caminho: string, corpo?: Corpo) => {
  const r = await tratarPontoCelular(metodo, ['ponto-celular', ...caminho.split('/').filter(Boolean)], corpo ? JSON.stringify(corpo) : '')
  return { status: r.status ?? 200, corpo: r.corpo as Corpo }
}
const gestao = async (metodo: string, caminho: string, corpo: Corpo = {}) => {
  const r = await tratarCelularesPonto(metodo, ['ponto', 'celulares', ...caminho.split('/').filter(Boolean)], corpo, GESTOR, ORIGEM)
  return { status: r?.status ?? 200, corpo: (r?.corpo ?? {}) as Corpo }
}

async function gerarCodigo(funcionarioId = 'f1'): Promise<string> {
  const r = await gestao('POST', 'ativacoes', { funcionarioId })
  expect(r.status).toBe(201)
  // "token" no nome do campo: a auditoria esconde (o código não fica gravado em lugar nenhum).
  expect(Object.keys(r.corpo).sort()).toEqual(['enderecoDoSistema', 'ok', 'tokenAtivacao', 'validoAte'])
  expect(r.corpo.enderecoDoSistema).toBe(ORIGEM)
  return String(r.corpo.tokenAtivacao)
}

async function ativar(celular: Celular, funcionarioId = 'f1', cpf = CPF) {
  const codigo = await gerarCodigo(funcionarioId)
  const opcoes = await publico('POST', `ativacao/${codigo}/opcoes`, { cpf })
  expect(opcoes.status).toBe(200)
  const fim = await publico('POST', `ativacao/${codigo}/concluir`, { cpf, termoAceito: true, credencial: respostaDeCadastro(celular, String(opcoes.corpo.desafio)), aparelho: 'Android Teste' })
  expect(fim.status).toBe(201)
  return codigo
}

async function marcar(celular: Celular, extras: Corpo = {}, opcoesDeUso: Parameters<typeof respostaDeUso>[2] = {}) {
  const { corpo } = await publico('POST', 'opcoes', {})
  return publico('POST', 'marcar', { credencial: respostaDeUso(celular, String(corpo.desafio), opcoesDeUso), ...extras })
}

const marcacoes = () => (memoria.banco.marcacoesRep ?? []) as MarcacaoRep[]

beforeEach(() => {
  memoria.banco = {
    empresas: [{ id: 'e1', name: 'Loja Teste', razaoSocial: 'Loja Teste Ltda', cnpj: '12.345.678/0001-95' }],
    funcionarios: [
      { id: 'f1', nome: 'Maria Souza', cpf: CPF },
      { id: 'f2', nome: 'João Lima', cpf: '111.444.777-35' },
      { id: 'f3', nome: 'Sem Cpf' },
    ],
    configRepP: { empresaId: 'e1', localPrestacao: 'Brasília', permitirCelular: true, celularLatitude: LOJA.latitude, celularLongitude: LOJA.longitude, celularRaioMetros: 200 },
  }
})

describe('ponto pelo celular — ativação', () => {
  it('gera o link, confere o CPF e guarda só a chave pública do aparelho', async () => {
    const celular = novoCelular()
    const codigo = await gerarCodigo()
    expect(JSON.stringify(memoria.banco)).not.toContain(codigo)

    const convite = await publico('GET', `ativacao/${codigo}`)
    expect(convite.corpo.primeiroNome).toBe('Maria')

    const opcoes = await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: CPF })
    expect(opcoes.corpo.rpId).toBe('erp.teste.local')
    const fim = await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, termoAceito: true, credencial: respostaDeCadastro(celular, String(opcoes.corpo.desafio)), aparelho: 'Android <b>X</b>' })
    expect(fim.status).toBe(201)
    expect(fim.corpo.credencialId).toBe(b64(celular.credencialId))

    const lista = await gestao('GET', '')
    const aparelhos = lista.corpo.aparelhos as Corpo[]
    expect(aparelhos).toHaveLength(1)
    expect(aparelhos[0]).toMatchObject({ funcionarioId: 'f1', nome: 'Android bXb' })
    expect(aparelhos[0]).not.toHaveProperty('chave')
    expect(lista.corpo.ativacoes).toEqual([])
    const guardado = (memoria.banco.celularesPonto as Corpo[])[0]
    expect((guardado.chave as Corpo).d).toBeUndefined()

    // O link vale uma vez.
    expect((await publico('GET', `ativacao/${codigo}`)).status).toBe(404)
  })

  it('exige o termo e não aceita resposta de outro endereço nem sem confirmação do aparelho', async () => {
    const celular = novoCelular()
    const codigo = await gerarCodigo()
    const pedir = async () => String((await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: CPF })).corpo.desafio)

    const semTermo = await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, credencial: respostaDeCadastro(celular, await pedir()) })
    expect(semTermo.status).toBe(400)

    const outroSite = await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, termoAceito: true, credencial: respostaDeCadastro(celular, await pedir(), { origem: 'https://falso.local' }) })
    expect(outroSite.status).toBe(400)
    expect(String(outroSite.corpo.mensagem)).toContain('endereço do sistema')

    // 0x41 = presente + chave, sem a marca de "verificado" (digital, rosto ou bloqueio).
    const semConfirmar = await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, termoAceito: true, credencial: respostaDeCadastro(celular, await pedir(), { marcas: 0x41 }) })
    expect(semConfirmar.status).toBe(400)
    expect(memoria.banco.celularesPonto ?? []).toEqual([])

    // O desafio vale uma vez só.
    const desafio = await pedir()
    const credencial = respostaDeCadastro(celular, desafio)
    expect((await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, termoAceito: true, credencial })).status).toBe(201)
    expect((await publico('POST', `ativacao/${codigo}/concluir`, { cpf: CPF, termoAceito: true, credencial })).status).toBe(404)
  })

  it('bloqueia o link depois de 5 CPFs errados', async () => {
    const codigo = await gerarCodigo()
    for (let i = 0; i < 4; i++) expect((await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: '000.000.000-00' })).status).toBe(401)
    const ultima = await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: '000.000.000-00' })
    expect(String(ultima.corpo.mensagem)).toContain('bloqueado')
    expect((await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: CPF })).status).toBe(404)
  })

  it('gestão: recusa quem não tem CPF, cancela o link anterior e respeita o limite de aparelhos', async () => {
    expect((await gestao('POST', 'ativacoes', { funcionarioId: 'f3' })).status).toBe(400)
    expect((await gestao('POST', 'ativacoes', { funcionarioId: 'nao-existe' })).status).toBe(400)

    const primeiro = await gerarCodigo()
    const segundo = await gerarCodigo()
    expect((await publico('GET', `ativacao/${primeiro}`)).status).toBe(404)
    expect((await publico('GET', `ativacao/${segundo}`)).status).toBe(200)
    const pendentes = (await gestao('GET', '')).corpo.ativacoes as Corpo[]
    expect(pendentes).toHaveLength(1)
    expect((await gestao('DELETE', `ativacoes/${pendentes[0].id}`)).status).toBe(200)
    expect((await publico('GET', `ativacao/${segundo}`)).status).toBe(404)

    for (let i = 0; i < 3; i++) await ativar(novoCelular())
    const quarto = await gestao('POST', 'ativacoes', { funcionarioId: 'f1' })
    expect(quarto.status).toBe(400)
    expect(String(quarto.corpo.mensagem)).toContain('3 aparelhos')
  })

  it('o agente Claude consulta os celulares, mas não gera link nem remove aparelho', () => {
    const agente = { nome: 'Teste', somenteConsulta: false } as unknown as Parameters<typeof recusaDoAgente>[0]
    expect(recusaDoAgente(agente, 'GET', ['ponto', 'celulares'])).toBe('')
    expect(recusaDoAgente(agente, 'POST', ['ponto', 'celulares', 'ativacoes'])).toContain('só são alterados por uma pessoa')
    expect(recusaDoAgente(agente, 'DELETE', ['ponto', 'celulares', 'x'])).not.toBe('')
    expect(recusaDoAgente(agente, 'PUT', ['ponto', 'config'])).toBe('')
  })

  it('com o ponto pelo celular desligado o link não ativa', async () => {
    const codigo = await gerarCodigo()
    ;(memoria.banco.configRepP as Corpo).permitirCelular = false
    expect((await publico('GET', `ativacao/${codigo}`)).status).toBe(403)
    expect((await publico('GET', 'status')).corpo).toMatchObject({ configurado: true, permitido: false })
  })
})

describe('ponto pelo celular — marcação', () => {
  it('registra no REP com coletor navegador, método celular, local e cadeia íntegra', async () => {
    const celular = novoCelular()
    await ativar(celular)
    const r = await marcar(celular, { local: { latitude: LOJA.latitude, longitude: LOJA.longitude, precisaoMetros: 12.4 } })
    expect(r.status).toBe(201)
    expect(r.corpo.comLocalizacao).toBe(true)
    expect(r.corpo.comprovante).toMatchObject({ nome: 'Maria Souza', metodo: 'celular', empregadorRazao: 'Loja Teste Ltda' })

    const [m] = marcacoes()
    expect(m).toMatchObject({ funcionarioId: 'f1', coletor: '02', online: true, metodo: 'celular', local: { latitude: LOJA.latitude, longitude: LOJA.longitude, precisaoMetros: 12 } })
    expect(m.aparelhoId).toBeTruthy()

    const outra = await marcar(celular)
    expect(outra.status).toBe(201)
    expect(verificarCadeia(marcacoes())).toEqual([])

    const aparelho = ((await gestao('GET', '')).corpo.aparelhos as Corpo[])[0]
    expect(aparelho.ultimoUsoEm).toBeTruthy()
  })

  it('nunca recusa por lugar: longe ou sem localização registra e vira aviso para o gestor', async () => {
    const celular = novoCelular()
    await ativar(celular)
    expect((await marcar(celular, { local: { latitude: -23.55, longitude: -46.63, precisaoMetros: 30 } })).status).toBe(201)
    const sem = await marcar(celular, { local: { latitude: 'x', longitude: 999 } })
    expect(sem.status).toBe(201)
    expect(sem.corpo.comLocalizacao).toBe(false)

    const lista = await tratarPontoRep('GET', ['ponto', 'marcacoes'], new URLSearchParams(), {}, GESTOR)
    const linhas = (lista?.corpo as { marcacoes: { situacaoLocal: { texto: string; atencao: boolean } }[] }).marcacoes
    expect(linhas[0].situacaoLocal.atencao).toBe(true)
    expect(linhas[0].situacaoLocal.texto).toContain('Longe do local da empresa')
    expect(linhas[1].situacaoLocal).toMatchObject({ atencao: true })
    expect(linhas[1].situacaoLocal.texto).toContain('Sem localização')

    // Sem a liberação do cargo, a localização do colaborador não sai do servidor.
    const semLocal = await tratarPontoRep('GET', ['ponto', 'marcacoes'], new URLSearchParams(), {}, GESTOR, ['controle-ponto/celular-local'])
    const corpoSemLocal = semLocal?.corpo as { localOculto: boolean; marcacoes: Record<string, unknown>[] }
    expect(corpoSemLocal.localOculto).toBe(true)
    expect(corpoSemLocal.marcacoes).toHaveLength(2)
    for (const m of corpoSemLocal.marcacoes) {
      expect(m).not.toHaveProperty('local')
      expect(m).not.toHaveProperty('situacaoLocal')
    }
  })

  it('configuração do ponto: cada grupo de campos só muda com a liberação do cargo', async () => {
    const antes = completarConfigRepP(memoria.banco.configRepP as never)
    const pedido = { ...antes, localPrestacao: 'Rua Nova, 10', permitirSimulador: !antes.permitirSimulador, celularRaioMetros: 777 }
    const salvar = (bloqueios: string[]) => tratarPontoRep('PUT', ['ponto', 'config'], new URLSearchParams(), pedido, GESTOR, bloqueios)

    const soLocal = await salvar(['controle-ponto/config-empregador', 'controle-ponto/config-marcacao'])
    expect(soLocal?.status ?? 200).toBe(200)
    let gravada = completarConfigRepP(memoria.banco.configRepP as never)
    expect(gravada.celularRaioMetros).toBe(777)
    expect(gravada.localPrestacao).toBe(antes.localPrestacao)
    expect(gravada.permitirSimulador).toBe(antes.permitirSimulador)

    const nenhum = await salvar(['controle-ponto/config-empregador', 'controle-ponto/config-marcacao', 'controle-ponto/config-local'])
    expect(nenhum?.status).toBe(403)

    await salvar([])
    gravada = completarConfigRepP(memoria.banco.configRepP as never)
    expect(gravada.localPrestacao).toBe('Rua Nova, 10')
    expect(gravada.permitirSimulador).toBe(!antes.permitirSimulador)
  })

  it('ajuste do ponto: marcação e abono são liberações separadas do cargo', async () => {
    const abono = { tipo: TIPOS_ABONO[0].valor }
    const ajustar = (corpo: Record<string, unknown>, bloqueios: string[]) =>
      tratarPessoas('POST', ['registros-ponto', 'ajustar'], { funcionarioId: 'f1', data: '2024-01-08', motivo: 'teste', ...corpo }, GESTOR, false, bloqueios)
    const mensagem = (r: Awaited<ReturnType<typeof ajustar>>) => String((r?.corpo as { mensagem?: string }).mensagem ?? '')

    const semAbonar = ['controle-ponto/abonar']
    const negadoAbono = await ajustar({ batidas: [], abono }, semAbonar)
    expect(negadoAbono?.status).toBe(403)
    expect(mensagem(negadoAbono)).toContain('abonar')
    expect((await ajustar({ batidas: ['08:00'], abono: null }, semAbonar))?.status ?? 200).toBe(200)

    const semMarcacao = ['controle-ponto/ajustar']
    const negadaMarcacao = await ajustar({ batidas: ['08:00', '12:00'], abono: null }, semMarcacao)
    expect(negadaMarcacao?.status).toBe(403)
    expect(mensagem(negadaMarcacao)).toContain('marcação')
    // Só o abono muda (as marcações vão iguais): passa com a liberação de abonar.
    expect((await ajustar({ batidas: ['08:00'], abono }, semMarcacao))?.status ?? 200).toBe(200)
    const [registro] = memoria.banco.registrosPonto as { batidas: string[]; abono: { tipo: string } | null }[]
    expect(registro.batidas).toEqual(['08:00'])
    expect(registro.abono?.tipo).toBe(abono.tipo)
  })

  it('recusa assinatura de outra chave, resposta repetida, outro endereço e falta de confirmação', async () => {
    const celular = novoCelular()
    await ativar(celular)

    const intruso = await marcar(celular, {}, { assinarCom: novoCelular().chave })
    expect(intruso.status).toBe(401)

    const { corpo } = await publico('POST', 'opcoes', {})
    const credencial = respostaDeUso(celular, String(corpo.desafio))
    expect((await publico('POST', 'marcar', { credencial })).status).toBe(201)
    expect((await publico('POST', 'marcar', { credencial })).status).toBe(409)

    // Desafio de ativação não serve para marcar, nem desafio alterado ou vencido.
    const codigo = await gerarCodigo('f2')
    const deAtivacao = String((await publico('POST', `ativacao/${codigo}/opcoes`, { cpf: '111.444.777-35' })).corpo.desafio)
    expect((await publico('POST', 'marcar', { credencial: respostaDeUso(celular, deAtivacao) })).status).toBe(409)
    const [aleatorio, criadoEm, selo] = String(corpo.desafio).split('.')
    expect((await publico('POST', 'marcar', { credencial: respostaDeUso(celular, `${aleatorio}.${Number(criadoEm) + 1}.${selo}`) })).status).toBe(409)
    vi.useFakeTimers({ now: Date.now() + 6 * 60_000, toFake: ['Date'] })
    const vencido = String((await publico('POST', 'opcoes', {})).corpo.desafio)
    vi.useRealTimers()
    expect(vencido.split('.')).toHaveLength(3)
    vi.useFakeTimers({ now: Date.now() + 12 * 60_000, toFake: ['Date'] })
    expect((await publico('POST', 'marcar', { credencial: respostaDeUso(celular, vencido) })).status).toBe(409)
    vi.useRealTimers()

    expect((await marcar(celular, {}, { origem: 'https://falso.local' })).status).toBe(401)
    expect((await marcar(celular, {}, { marcas: 0x01 })).status).toBe(401)
    expect((await publico('POST', 'marcar', { credencial: respostaDeUso(celular, 'desafio-inventado') })).status).toBe(409)
    expect(marcacoes()).toHaveLength(1)
  })

  it('recusa quando o contador do aparelho volta (chave copiada)', async () => {
    const celular = novoCelular()
    await ativar(celular)
    expect((await marcar(celular)).status).toBe(201)
    expect((await marcar(celular)).status).toBe(201)
    celular.contador = 0
    const copia = await marcar(celular)
    expect(copia.status).toBe(401)
    expect(String(copia.corpo.mensagem)).toContain('copiada')
  })

  it('aparelho removido, opção desligada ou contrato encerrado não marcam', async () => {
    const celular = novoCelular()
    await ativar(celular)

    ;(memoria.banco.configRepP as Corpo).permitirCelular = false
    expect((await marcar(celular)).status).toBe(403)
    ;(memoria.banco.configRepP as Corpo).permitirCelular = true

    const maria = (memoria.banco.funcionarios as Corpo[])[0]
    maria.dataDesligamento = '2020-01-01'
    expect((await marcar(celular)).status).toBe(409)
    delete maria.dataDesligamento

    const id = String(((await gestao('GET', '')).corpo.aparelhos as Corpo[])[0].id)
    expect((await gestao('DELETE', id)).status).toBe(200)
    expect((await gestao('DELETE', id)).status).toBe(404)
    expect((await marcar(celular)).status).toBe(404)
    expect(marcacoes()).toHaveLength(0)
  })

  it('comprovantes: só os do dono do aparelho, com a confirmação dele', async () => {
    const maria = novoCelular()
    const joao = novoCelular()
    await ativar(maria)
    await ativar(joao, 'f2', '111.444.777-35')
    await marcar(maria)
    await marcar(joao)
    await marcar(joao)

    const { corpo } = await publico('POST', 'opcoes', {})
    const r = await publico('POST', 'comprovantes', { credencial: respostaDeUso(joao, String(corpo.desafio)) })
    const lista = r.corpo.comprovantes as Corpo[]
    expect(lista).toHaveLength(2)
    expect(lista.every((c) => c.nome === 'João Lima')).toBe(true)
    expect((await publico('POST', 'comprovantes', { credencial: {} })).status).toBe(409)
  })

  it('corpo inválido e rota desconhecida respondem erro, sem derrubar', async () => {
    expect((await tratarPontoCelular('POST', ['ponto-celular', 'marcar'], '{quebrado')).status).toBe(400)
    expect((await tratarPontoCelular('POST', ['ponto-celular', 'marcar'], '[1]')).status).toBe(400)
    expect((await publico('POST', 'marcar', { credencial: 'texto' })).status).toBe(409)
    expect((await publico('GET', 'nada')).status).toBe(404)
    expect((await publico('GET', 'ativacao/curto')).status).toBe(404)
  })
})

describe('ponto pelo celular — regras puras', () => {
  it('configuração: local só com as duas coordenadas, raio dentro do limite', () => {
    expect(completarConfigRepP({ celularLatitude: '-15,79' as unknown as number, celularLongitude: '-47.88' as unknown as number, celularRaioMetros: 5 })).toMatchObject({
      celularLatitude: -15.79,
      celularLongitude: -47.88,
      celularRaioMetros: 200,
      permitirCelular: false,
    })
    expect(completarConfigRepP({ celularLatitude: -15.79, celularLongitude: null })).toMatchObject({ celularLatitude: null, celularLongitude: null })
    expect(completarConfigRepP({ celularLatitude: 120, celularLongitude: 10 })).toMatchObject({ celularLatitude: null })
    expect(completarConfigRepP({ permitirCelular: 'sim' as unknown as boolean }).permitirCelular).toBe(false)
  })

  it('distância e situação do local (a imprecisão do GPS conta a favor)', () => {
    expect(distanciaMetros(LOJA, LOJA)).toBe(0)
    const d = distanciaMetros(LOJA, { latitude: LOJA.latitude + 0.003, longitude: LOJA.longitude })
    expect(d).toBeGreaterThan(320)
    expect(d).toBeLessThan(345)
    const config = { celularLatitude: LOJA.latitude, celularLongitude: LOJA.longitude, celularRaioMetros: 200 }
    const perto = { latitude: LOJA.latitude + 0.003, longitude: LOJA.longitude }
    expect(situacaoDoLocal({ ...perto, precisaoMetros: 10 }, config).atencao).toBe(true)
    expect(situacaoDoLocal({ ...perto, precisaoMetros: 150 }, config).atencao).toBe(false)
    expect(situacaoDoLocal({ ...perto, precisaoMetros: 10 }, { ...config, celularLatitude: null }).texto).toBe('Localização registrada')
    expect(situacaoDoLocal(null, config).atencao).toBe(true)
  })

  it('chave do aparelho: aceita ES256 e recusa tipo desconhecido ou CBOR quebrado', () => {
    const celular = novoCelular()
    expect(coseParaJwk(lerCbor(celular.cose).valor)).toMatchObject({ kty: 'EC', crv: 'P-256' })
    // {1: 1 (OKP), 3: -8 (EdDSA)}
    expect(() => coseParaJwk(lerCbor(Buffer.from([0xa2, 0x01, 0x01, 0x03, 0x27])).valor)).toThrow()
    expect(() => lerCbor(Buffer.from([0x58, 0x20, 0x01]))).toThrow()
    expect(() => lerCbor(Buffer.from([0xbf]))).toThrow()
  })
})
