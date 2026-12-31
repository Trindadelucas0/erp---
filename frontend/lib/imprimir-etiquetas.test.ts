// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TAMANHO_PADRAO, codigoCabe, guardarTamanhoEtiqueta, larguraMinima, lerTamanhoEtiqueta, paginaDeEtiquetas, tentarImprimir } from './imprimir-etiquetas'

const etiqueta = (codigo: string) => ({ codigo, titulo: 'ENDEREÇO', detalhe: '' })
const ENDERECO = 'G1-01-01-01-101'

describe('etiquetas no tamanho do rolo', () => {
  let escrito = ''
  beforeEach(() => {
    escrito = ''
    window.localStorage.clear()
    vi.spyOn(window, 'open').mockReturnValue({ document: { write: (t: string) => (escrito += t), close: () => undefined } } as unknown as Window)
  })
  afterEach(() => vi.restoreAllMocks())

  it('sem escolha, usa 100 x 50 mm, com barras em pontos inteiros da impressora', () => {
    expect(tentarImprimir([etiqueta(ENDERECO)])).toEqual({ tipo: 'ok', texto: '1 etiqueta enviada para a janela de impressão, em etiqueta de 100 x 50 mm.' })
    expect(escrito).toContain('@page{size:100mm 50mm;margin:0}')
    // 220 módulos x 3 pontos x 0,125 mm
    expect(escrito).toContain('width:82.5mm')
  })

  it('folha comum continua com 2 colunas e sem tamanho de página', () => {
    guardarTamanhoEtiqueta('folha')
    expect(tentarImprimir([etiqueta(ENDERECO)]).tipo).toBe('ok')
    expect(escrito).toContain('repeat(2,1fr)')
    expect(escrito).not.toContain('@page')
  })

  it('recusa a etiqueta estreita demais e diz a largura que serve', () => {
    const r = tentarImprimir([etiqueta(ENDERECO)], { largura: 50, altura: 30 })
    expect(r.tipo).toBe('erro')
    expect(r.texto).toContain('Use etiqueta de 59 mm')
    expect(window.open).not.toHaveBeenCalled()
    expect(larguraMinima(ENDERECO)).toBe(59)
    expect(codigoCabe(ENDERECO, { largura: 59, altura: 30 })).toBe(true)
    expect(codigoCabe(ENDERECO, { largura: 58, altura: 30 })).toBe(false)
  })

  it('código longo demais para a impressora de etiquetas pede a folha comum', () => {
    const longo = 'X'.repeat(40)
    expect(tentarImprimir([etiqueta(longo)]).texto).toContain('use a folha comum')
    expect(codigoCabe(longo, 'folha')).toBe(true)
  })

  it('guarda o tamanho e ignora valor estragado ou fora do limite', () => {
    guardarTamanhoEtiqueta({ largura: 80, altura: 40.5 })
    expect(lerTamanhoEtiqueta()).toEqual({ largura: 80, altura: 40.5 })
    for (const ruim of ['{', '{"largura":500,"altura":50}', '{"largura":"80","altura":40}']) {
      window.localStorage.setItem('erp_tamanho_etiqueta', ruim)
      expect(lerTamanhoEtiqueta()).toEqual(TAMANHO_PADRAO)
    }
  })

  it('escapa o texto do cadastro', () => {
    expect(paginaDeEtiquetas([{ codigo: 'A1', titulo: '<b>x</b>', detalhe: '' }], TAMANHO_PADRAO)).toContain('&lt;b&gt;x')
  })
})
