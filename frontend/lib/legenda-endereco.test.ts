import { describe, expect, it } from 'vitest'
import { lerEnderecoDigitado, type LegendaDoEndereco } from './legenda-endereco'

const locais = ['A', 'G1']
const escrita = (l: LegendaDoEndereco | null) => l && l.partes.map((p) => `${p.rotulo} ${p.valor}`.trim()).join(' · ')
const ler = (texto: string, misto = false) => lerEnderecoDigitado(texto, { locais, misto })

describe('legenda do endereço enquanto digita', () => {
  it.each([
    ['', null],
    ['g1', 'Local G1'],
    ['G1-', 'Local G1'],
    ['G1-0', 'Local G1 · Rua 0'],
    ['G1-01-', 'Local G1 · Rua 01'],
    ['g1-01-02', 'Local G1 · Rua 01 · Prédio 02'],
    ['G1-01-02-01-101', 'Local G1 · Rua 01 · Prédio 02 · Nível 01 · Posição 101'],
    ['G1-RE', 'Local G1'],
    ['G1-REC', 'Local G1 · Recebimento'],
    ['G1-EXP-01', 'Local G1 · Expedição · Vaga 01'],
    ['G1-01-02-01-101-9', null],
    ['G1--02', null],
    ['G1-REC-01', null],
    ['7891234567895', null],
    ['disjuntor', null],
  ])('%s', (texto, esperado) => {
    expect(escrita(ler(texto))).toBe(esperado)
    expect(ler(texto)?.problema ?? '').toBe('')
  })

  it('G01 avisa que o local é G1 e oferece a troca, mantendo o resto', () => {
    expect(ler('G01-01-')).toEqual({
      partes: [
        { rotulo: 'Local', valor: 'G01' },
        { rotulo: 'Rua', valor: '01' },
      ],
      problema: 'O local G01 não existe. O local cadastrado é G1.',
      troca: 'G1-01-',
    })
    expect(ler('G01-01-', true)?.troca).toBe('G1-01-')
  })

  it('zero no meio do número não conta como zero à esquerda', () => {
    expect(lerEnderecoDigitado('101-01', { locais: ['11'] })?.troca).toBe('')
    expect(lerEnderecoDigitado('G1-01', { locais: ['G10'] })?.troca).toBe('')
  })

  it('local desconhecido mostra os que existem, só depois do hífen', () => {
    expect(ler('B')).toBeNull()
    expect(ler('B-01')).toMatchObject({ problema: 'O local B não existe. Locais cadastrados: A, G1.', troca: '' })
  })

  it('na busca de produto, código parecido com endereço não vira legenda', () => {
    for (const texto of ['A', 'G1', 'ARG-20', 'AC-III', 'B-01', 'disjuntor']) expect(ler(texto, true)).toBeNull()
    expect(escrita(ler('A-01', true))).toBe('Local A · Rua 01')
  })

  it('sem saber os locais, não acusa erro; na busca de produto, espera', () => {
    expect(lerEnderecoDigitado('G01-01', { locais: null })).toMatchObject({ problema: '', troca: '' })
    expect(lerEnderecoDigitado('G01-01', { locais: null, misto: true })).toBeNull()
  })
})
