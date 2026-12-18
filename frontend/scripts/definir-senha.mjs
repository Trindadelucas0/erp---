/**
 * Define a senha de uma pessoa direto no banco (dados/db.json), no servidor.
 * Serve para o primeiro acesso do sistema publicado: a senha de exemplo não entra em produção.
 *
 * Uso (na pasta frontend, com o sistema PARADO):
 *   node scripts/definir-senha.mjs admin
 *   node scripts/definir-senha.mjs 123.456.789-09
 * A senha é pedida em seguida e não aparece na tela.
 */
import { randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath } from 'node:url'

const pastaFrontend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const caminhoBanco = path.join(pastaFrontend, 'dados', 'db.json')
const caminhoTrava = path.join(pastaFrontend, 'dados', 'instancia.lock')

const sair = (mensagem) => {
  console.error(mensagem)
  process.exit(1)
}

const digitos = (v) => String(v ?? '').replace(/\D/g, '')
const normalizar = (v) => String(v ?? '').trim().toLowerCase()

/** Mesmo formato de lib/servidor/banco-json.ts (hashSenha). */
function hashSenha(senha) {
  const sal = randomBytes(16).toString('hex')
  return `scrypt$${sal}$${scryptSync(senha, sal, 32).toString('hex')}`
}

function sistemaRodando() {
  try {
    const pid = Number(readFileSync(caminhoTrava, 'utf8').trim())
    if (!pid) return false
    process.kill(pid, 0)
    return true
  } catch (erro) {
    return erro?.code === 'EPERM'
  }
}

/** Faz as perguntas em sequência sem mostrar o que é digitado; devolve as respostas. */
async function perguntarSenhas(perguntas) {
  const terminal = Boolean(process.stdin.isTTY)
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal })
  let escondendo = false
  if (terminal) {
    rl._writeToOutput = (texto) => {
      if (!escondendo || /[\r\n]/.test(texto)) rl.output.write(texto)
    }
  }
  // Uma leitura só para todas as perguntas (também funciona com a entrada vinda de outro programa).
  const linhas = rl[Symbol.asyncIterator]()
  const respostas = []
  for (const pergunta of perguntas) {
    escondendo = false
    process.stdout.write(pergunta)
    escondendo = true
    const { value, done } = await linhas.next()
    process.stdout.write('\n')
    // Entrada vinda de outro programa no Windows pode começar com a marca BOM.
    respostas.push(done ? '' : String(value).replace(/^﻿/, ''))
  }
  rl.close()
  return respostas
}

/** Acha a pessoa pelo CPF, pelo login antigo ou pelo e-mail; devolve onde gravar a senha. */
function localizar(banco, identificador) {
  const cpf = digitos(identificador)
  const id = normalizar(identificador)
  const funcionarios = Array.isArray(banco.funcionarios) ? banco.funcionarios : []
  const achados = funcionarios.filter((f) =>
    cpf.length === 11
      ? digitos(f.cpf) === cpf
      : normalizar(f.acesso?.loginLegado) === id || (f.email && normalizar(f.email) === id)
  )
  // Recontratado tem mais de um cadastro com o mesmo CPF: vale o que tem acesso habilitado.
  const funcionario = achados.find((f) => f.acesso?.habilitado) ?? achados[0]
  if (funcionario) {
    return {
      nome: funcionario.nome ?? funcionario.name ?? funcionario.id,
      gravar: (hash) => {
        funcionario.acesso = { ...(funcionario.acesso ?? {}), senhaHash: hash }
      },
    }
  }
  // Banco que ainda não foi aberto pelo sistema: os acessos estão em "usuarios".
  const usuarios = Array.isArray(banco.usuarios) ? banco.usuarios : []
  const usuario = usuarios.find((u) => normalizar(u.login) === id || normalizar(u.email) === id)
  if (usuario) {
    return {
      nome: usuario.name ?? usuario.login,
      gravar: (hash) => {
        usuario.senhaHash = hash
      },
    }
  }
  return null
}

const identificador = process.argv[2]
if (!identificador) sair('Informe quem vai receber a senha: node scripts/definir-senha.mjs admin   (ou o CPF da pessoa)')
if (!existsSync(caminhoBanco)) {
  sair(`Não achei ${caminhoBanco}. Abra a tela de login e tente entrar uma vez (o sistema cria o banco, mesmo recusando a entrada), pare o sistema e rode de novo.`)
}
if (sistemaRodando()) sair('O sistema está rodando. Pare-o antes (sudo systemctl stop erp), defina a senha e ligue de novo.')

const banco = JSON.parse(readFileSync(caminhoBanco, 'utf8'))
const pessoa = localizar(banco, identificador)
if (!pessoa) sair(`Não achei ninguém com o CPF ou login "${identificador}".`)

const [senha, repetida] = await perguntarSenhas([`Nova senha de ${pessoa.nome} (8 caracteres ou mais): `, 'Repita a senha: '])
if (senha.length < 8) sair('A senha precisa ter pelo menos 8 caracteres. Nada foi alterado.')
if (senha !== repetida) sair('As senhas não são iguais. Nada foi alterado.')

pessoa.gravar(hashSenha(senha))
// Sessões abertas com a senha antiga deixam de valer.
banco.sessoes = {}
const temporario = `${caminhoBanco}.tmp-senha`
writeFileSync(temporario, JSON.stringify(banco, null, 2), 'utf8')
renameSync(temporario, caminhoBanco)
console.log(`Senha de ${pessoa.nome} alterada. Ligue o sistema de novo (sudo systemctl start erp).`)
