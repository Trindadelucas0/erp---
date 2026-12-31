// @vitest-environment node
import { expect, it } from 'vitest'
import type { Banco } from './banco-json'
import { codigosDosLocais } from './wms'

it('devolve só os códigos dos locais, em ordem', () => {
  const banco = {
    estruturaWms: [
      { id: '1', nivel: 'departamento', codigo: 'G10' },
      { id: '2', nivel: 'rua', codigo: '01', parentId: '1' },
      { id: '3', nivel: 'departamento', codigo: 'g2' },
    ],
  } as unknown as Banco
  expect(codigosDosLocais(banco)).toEqual(['G2', 'G10'])
})
