import { describe, expect, it } from 'vitest'
import {
  FORM_GERAR_WMS_VAZIO,
  cadastroWmsProntoParaPreview,
  camposTravadosWms,
  completarCodigoNivelWms,
  corpoGerarEstruturaWms,
  formGerarAPartirDoNo,
  resumirCadastroWms,
} from './estrutura-wms'

const FORM_OK = {
  ...FORM_GERAR_WMS_VAZIO,
  departamentoId: 'dep-14',
  ruas: '7',
  predios: '1-3',
  niveis: '0, 1',
  apartamentos: '101-104',
}

describe('resumirCadastroWms', () => {
  it('multiplica as combinações dos campos', () => {
    const r = resumirCadastroWms(FORM_OK)
    expect(r.erro).toBe('')
    expect(r.listas.predios.valores).toEqual(['1', '2', '3'])
    expect(r.listas.apartamentos.valores).toEqual(['101', '102', '103', '104'])
    expect(r.total).toBe(1 * 3 * 2 * 4)
  })

  it('aponta o primeiro campo com problema', () => {
    expect(resumirCadastroWms({ ...FORM_OK, departamentoId: '' }).erro).toBe('Escolha o departamento.')
    expect(resumirCadastroWms({ ...FORM_OK, predios: '1-100' }).erro).toMatch(/Prédio/)
    expect(resumirCadastroWms({ ...FORM_OK, ruas: '' }).erro).toMatch(/Informe rua/)
  })

  it('na aba colar conta códigos válidos e linhas com erro', () => {
    const r = resumirCadastroWms({ ...FORM_OK, aba: 'colar', codigos: '14-7-41-0-203\n14 7 42 0 101\nxx' })
    expect(r.colados.codigos).toEqual(['14-7-41-0-203', '14-7-42-0-101'])
    expect(r.colados.erros).toHaveLength(1)
    expect(r.erro).toMatch(/1 linha/)
  })
})

describe('corpoGerarEstruturaWms', () => {
  it('envia os campos de texto para a API interpretar', () => {
    const corpo = corpoGerarEstruturaWms(FORM_OK)
    expect(corpo).toMatchObject({ departamentoId: 'dep-14', ruas: '7', predios: '1-3', apartamentos: '101-104' })
  })

  it('na aba colar envia só os códigos', () => {
    expect(corpoGerarEstruturaWms({ ...FORM_OK, aba: 'colar', codigos: '14-7-41-0-203' })).toEqual({
      codigos: '14-7-41-0-203',
    })
  })
})

describe('cadastroWmsProntoParaPreview', () => {
  it('só fica pronto com tudo válido', () => {
    expect(cadastroWmsProntoParaPreview(FORM_GERAR_WMS_VAZIO)).toBe(false)
    expect(cadastroWmsProntoParaPreview(FORM_OK)).toBe(true)
  })
})

describe('completarCodigoNivelWms', () => {
  it('aplica o padrão de cada nível', () => {
    expect(completarCodigoNivelWms('departamento', '3')).toBe('03')
    expect(completarCodigoNivelWms('rua', '07')).toBe('7')
    expect(completarCodigoNivelWms('apartamento', '12')).toBe('012')
  })
})

describe('cadastro a partir de um item da árvore', () => {
  it('preenche e trava os níveis até o item escolhido', () => {
    const arvore = [
      {
        id: 'dep-14',
        nivel: 'departamento',
        codigo: '14',
        nome: 'Hidráulica',
        ativo: true,
        filhos: [{ id: 'rua-7', nivel: 'rua', codigo: '7', nome: '7', ativo: true, parentId: 'dep-14', filhos: [] }],
      },
    ]
    const form = formGerarAPartirDoNo(arvore, arvore[0]!.filhos![0]!)
    expect(form.departamentoId).toBe('dep-14')
    expect(form.ruas).toBe('7')
    expect(camposTravadosWms('rua')).toEqual({ departamento: true, ruas: true, predios: false, niveis: false })
  })
})
