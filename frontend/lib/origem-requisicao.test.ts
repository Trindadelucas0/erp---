import { describe, expect, it } from 'vitest'
import { origemVistaPeloNavegador } from './origem-requisicao'

const INTERNA = 'https://localhost:3333/clientes'

describe('origemVistaPeloNavegador', () => {
  it('usa o endereço repassado pelo proxy, não o interno do servidor', () => {
    const cabecalhos = new Headers({ host: 'conexaoatacadista.tech', 'x-forwarded-proto': 'https', 'x-forwarded-host': 'conexaoatacadista.tech' })
    expect(origemVistaPeloNavegador(cabecalhos, INTERNA)).toBe('https://conexaoatacadista.tech')
  })

  it('sem proxy, vale o host da própria requisição', () => {
    expect(origemVistaPeloNavegador(new Headers({ host: 'localhost:3333' }), 'http://localhost:3333/')).toBe('http://localhost:3333')
  })

  it('fica com o primeiro valor quando há mais de um proxy', () => {
    const cabecalhos = new Headers({ 'x-forwarded-host': 'erp.exemplo.com.br, interno', 'x-forwarded-proto': 'https, http' })
    expect(origemVistaPeloNavegador(cabecalhos, INTERNA)).toBe('https://erp.exemplo.com.br')
  })

  it('ignora host malformado', () => {
    expect(origemVistaPeloNavegador(new Headers({ host: 'a.com/@b.com' }), INTERNA)).toBe('https://localhost:3333')
  })
})
