// @vitest-environment node
/**
 * Aviso prévio (desligamento com data futura): a pessoa ainda trabalha, então continua no leitor de
 * digital e no vale-transporte até o último dia. Banco de teste em pasta temporária.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { aindaTrabalha } from '@/lib/rh/admissao'

const pastaOriginal = process.cwd()
let pasta = ''
let rep: typeof import('@/lib/servidor/ponto-rep')
let pessoas: typeof import('@/lib/servidor/pessoas')

const dia = (somar: number) => {
  const d = new Date()
  d.setDate(d.getDate() + somar)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const SEGREDO = 'segredo-de-teste'

beforeAll(async () => {
  pasta = mkdtempSync(path.join(tmpdir(), 'erp-aviso-'))
  mkdirSync(path.join(pasta, 'dados'))
  const desligamentos: Record<string, string | null> = { ativa: null, aviso: dia(20), ultimo: dia(0), saiu: dia(-1) }
  writeFileSync(
    path.join(pasta, 'dados', 'db.json'),
    JSON.stringify({
      funcionarios: Object.entries(desligamentos).map(([id, dataDesligamento]) => ({ id, nome: id, ativo: true, dataAdmissao: '2025-01-02', dataDesligamento })),
      digitaisPonto: Object.keys(desligamentos).map((id) => ({ id: `d-${id}`, funcionarioId: id, modo: 'nitgen', digitais: [] })),
      linhasTransporte: [],
    })
  )
  writeFileSync(path.join(pasta, 'dados', 'agente-biometria.json'), JSON.stringify({ segredo: SEGREDO, servidor: '', porta: 0, geradoEm: '' }))
  process.chdir(pasta)
  rep = await import('@/lib/servidor/ponto-rep')
  pessoas = await import('@/lib/servidor/pessoas')
})
afterAll(() => {
  process.chdir(pastaOriginal)
  rmSync(pasta, { recursive: true, force: true })
})

describe('quem está em aviso prévio (item 77)', () => {
  it('o último dia ainda é de trabalho', () => {
    expect(aindaTrabalha({ dataDesligamento: '2026-12-31' }, '2026-12-01')).toBe(true)
    expect(aindaTrabalha({ dataDesligamento: '2026-12-31' }, '2026-12-31')).toBe(true)
    expect(aindaTrabalha({ dataDesligamento: '2026-12-31' }, '2027-01-01')).toBe(false)
    expect(aindaTrabalha({}, '2026-12-01')).toBe(true)
  })

  it('continua na lista do leitor de digital; quem já saiu não', async () => {
    const caminho = '/terminal-ponto/digitais'
    const carimbo = String(Date.now())
    const cabecalhos = new Headers({ 'x-agente-carimbo': carimbo, 'x-agente-assinatura': rep.assinaturaAgente(SEGREDO, 'GET', caminho, carimbo, '') })
    const r = await rep.tratarTerminalPonto('GET', ['terminal-ponto', 'digitais'], cabecalhos, '')
    expect((r.corpo as { cadastros: { funcionarioId: string }[] }).cadastros.map((c) => c.funcionarioId)).toEqual(['ativa', 'aviso', 'ultimo'])
  })

  it('continua no vale-transporte', async () => {
    const r = await pessoas.tratarPessoas('GET', ['vale-transporte'], {}, { id: 'rh' } as never, true)
    expect((r!.corpo as { funcionarios: { id: string }[] }).funcionarios.map((f) => f.id)).toEqual(['ativa', 'aviso', 'ultimo'])
  })
})