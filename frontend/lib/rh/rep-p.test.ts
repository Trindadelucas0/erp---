import { describe, expect, it } from 'vitest'
import {
  CONFIG_REP_P_PADRAO,
  alfa,
  corpoRegistro7,
  dataHoraPortaria,
  gerarAej,
  gerarAfd,
  hashMarcacao,
  num,
  pendenciasConfigRepP,
  verificarCadeia,
  type MarcacaoRep,
} from './rep-p'

function marcacao(nsr: number, hashAnterior: string, extra: Partial<MarcacaoRep> = {}): MarcacaoRep {
  const base = {
    nsr,
    dataHora: '2026-12-01T08:00:00-0300',
    cpf: '03694825142',
    registradoEm: '2026-12-01T08:00:00-0300',
    coletor: '04' as const,
    online: true,
  }
  return {
    ...base,
    funcionarioId: 'f1',
    nome: 'Fulano',
    data: '2026-12-01',
    hora: '08:00',
    metodo: 'biometria',
    hashAnterior,
    hash: hashMarcacao(base, hashAnterior),
    ...extra,
  }
}

const empregador = { documento: '11222333000181', razao: 'Comercial Teste Ltda', cnoCaepf: '', local: 'Av. Paulista, 1000' }

describe('REP-P (Portaria 671)', () => {
  it('formata data e hora com fuso, em 24 caracteres', () => {
    const t = dataHoraPortaria(new Date(2026, 11, 1, 8, 5))
    expect(t).toMatch(/^2026-12-01T08:05:00[+-]\d{4}$/)
    expect(t).toHaveLength(24)
  })

  it('campos de tamanho fixo', () => {
    expect(num('036.948.251-42', 12)).toBe('003694825142')
    expect(alfa('São José', 10)).toBe('Sao Jose  ')
    expect(alfa('abcdef', 3)).toBe('abc')
  })

  it('registro tipo 7 tem 73 posições antes do hash e 137 com ele', () => {
    const m = marcacao(1, '')
    expect(corpoRegistro7(m)).toHaveLength(73)
    expect((corpoRegistro7(m) + m.hash).length).toBe(137)
  })

  it('cadeia de hashes detecta alteração e remoção', () => {
    const m1 = marcacao(1, '')
    const m2 = marcacao(2, m1.hash, { dataHora: '2026-12-01T12:00:00-0300' })
    const m2ok = { ...m2, hash: hashMarcacao(m2, m1.hash) }
    const m3 = marcacao(3, m2ok.hash)
    expect(verificarCadeia([m1, m2ok, m3])).toEqual([])
    // alterou o horário de uma marcação
    expect(verificarCadeia([m1, { ...m2ok, dataHora: '2026-12-01T11:00:00-0300' }, m3]).length).toBeGreaterThan(0)
    // removeu uma marcação do meio
    expect(verificarCadeia([m1, m3]).some((p) => p.nsr === 3)).toBe(true)
  })

  it('AFD: cabeçalho, registros na ordem do NSR, trailer com contagem e CRLF', () => {
    const m1 = marcacao(2, '')
    const afd = gerarAfd({
      empregador,
      numeroInpi: '123456',
      desenvolvedorDocumento: '11222333000181',
      inicio: '2026-12-01',
      fim: '2026-12-31',
      geradoEm: new Date(2026, 11, 2, 10, 0),
      eventos: [
        { tipo: 5, nsr: 1, dataHora: '2026-12-01T07:59:00-0300', operacao: 'I', cpf: '03694825142', nome: 'Fulano', responsavelCpf: '03694825142' },
      ],
      marcacoes: [m1, marcacao(9, '', { dataHora: '2027-01-02T08:00:00-0300' })],
    })
    expect(afd.endsWith('\r\n')).toBe(true)
    const linhas = afd.trimEnd().split('\r\n')
    expect(linhas[0].startsWith('0000000001111222333000181')).toBe(true)
    expect(linhas[0]).toHaveLength(302)
    expect(linhas[1].slice(0, 10)).toBe('0000000015')
    expect(linhas[1]).toHaveLength(118)
    expect(linhas[2].slice(0, 10)).toBe('0000000027')
    // fora do período não entra
    expect(linhas).toHaveLength(4)
    expect(linhas[3]).toBe('999999999' + '000000000'.repeat(3) + '000000001' + '000000000' + '000000001' + '9')
  })

  it('AEJ: registros separados por barra e trailer', () => {
    const aej = gerarAej({
      empregador,
      numeroInpi: '123456',
      inicio: '2026-12-01',
      fim: '2026-12-31',
      geradoEm: new Date(2026, 11, 2),
      vinculos: [{ funcionarioId: 'f1', cpf: '03694825142', nome: 'Fulano' }],
      horarios: [{ codigo: 'j1', duracaoMinutos: 480, periodos: [{ entrada: '08:00', saida: '12:00' }, { entrada: '13:00', saida: '17:00' }] }],
      marcacoes: [{ funcionarioId: 'f1', dataHora: '2026-12-01T08:00:00-0300', tipo: 'E', sequencia: 1, fonte: 'O', codigoHorario: 'j1', motivo: '' }],
      desenvolvedor: { documento: '11222333000181', razao: 'Dev | Ltda', email: 'a@b.c' },
    })
    const linhas = aej.trimEnd().split('\r\n')
    expect(linhas[0].startsWith('01|1|11222333000181|')).toBe(true)
    expect(linhas).toContain('03|1|03694825142|Fulano')
    expect(linhas).toContain('04|j1|480|0800|1200|1300|1700')
    expect(linhas.find((l) => l.startsWith('08|'))).toContain('Dev   Ltda')
    expect(linhas[linhas.length - 1]).toBe('99|1|1|1|1|1|0|0|1')
  })

  it('pendências da configuração', () => {
    const p = pendenciasConfigRepP(CONFIG_REP_P_PADRAO, null)
    expect(p.some((x) => x.includes('INPI'))).toBe(true)
    const ok = pendenciasConfigRepP(
      { ...CONFIG_REP_P_PADRAO, empresaId: 'e1', localPrestacao: 'Rua A', numeroInpi: '123', desenvolvedorDocumento: '11222333000181', desenvolvedorRazao: 'Dev' },
      '11222333000181'
    )
    expect(ok).toEqual([])
  })
})
