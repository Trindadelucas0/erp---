import { describe, expect, it } from 'vitest'
import {
  erroAgendamentoEntrega,
  erroClienteSemCadastro,
  erroFobSemValor,
  erroFreteNaoPermitido,
  erroVendaPessoaFisica,
  freteParaPreencher,
  ehPessoaFisica,
  hojeDataCivil,
  normalizarParametrosVendas,
  prazoRetirada,
  retiradaVencida,
  textoPrazoRetirada,
  rotuloAgendamento,
  validarParametrosVendas,
} from './entrega-agendada'
import { montarCorpoOrcamento, orcamentoEmBranco } from './orcamento-api'
import { REGRAS_PAGAMENTO_PADRAO } from './financeiro/regras-pagamento'

const HOJE = '2026-12-03'

describe('erroAgendamentoEntrega', () => {
  it('só exige data e período para "Entregar"', () => {
    expect(erroAgendamentoEntrega('no_ato', '', '', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('a_retirar', '', '', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '', 'manha', HOJE, 10)).toMatch(/data da entrega/)
    expect(erroAgendamentoEntrega('entregar', '2026-12-05', '', HOJE, 10)).toMatch(/período/)
  })

  it('aceita de hoje até o limite de dias', () => {
    expect(erroAgendamentoEntrega('entregar', HOJE, 'manha', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-13', 'tarde', HOJE, 10)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-14', 'tarde', HOJE, 10)).toMatch(/até 13\/12\/2026 \(10 dias/)
    expect(erroAgendamentoEntrega('entregar', '2026-12-02', 'tarde', HOJE, 10)).toMatch(/antes de hoje/)
  })

  it('limite zero: só hoje', () => {
    expect(erroAgendamentoEntrega('entregar', HOJE, 'manha', HOJE, 0)).toBeNull()
    expect(erroAgendamentoEntrega('entregar', '2026-12-04', 'manha', HOJE, 0)).not.toBeNull()
  })
})

describe('parâmetros de vendas', () => {
  it('padrão de 30 dias e validação de 0 a 365 inteiros', () => {
    expect(normalizarParametrosVendas(undefined)).toEqual({
      diasMaximoEntrega: 30,
      permitirClienteSemCadastro: true,
      permitirVendaPessoaFisica: true,
      validadeOrcamentoDias: 14,
      diasRetirada: 7,
      horasEsperaPagamento: 0,
      acaoRetiradaVencida: 'bloquear_supervisor',
      regrasPagamento: REGRAS_PAGAMENTO_PADRAO,
      fretePadraoEntrega: '',
      fretesPermitidos: ['fob', 'cif'],
      permitirFobSemFrete: true,
    })
    expect(
      normalizarParametrosVendas({ diasMaximoEntrega: 7, permitirClienteSemCadastro: false, validadeOrcamentoDias: 10, diasRetirada: 3 })
    ).toEqual({
      diasMaximoEntrega: 7,
      permitirClienteSemCadastro: false,
      permitirVendaPessoaFisica: true,
      validadeOrcamentoDias: 10,
      diasRetirada: 3,
      horasEsperaPagamento: 0,
      acaoRetiradaVencida: 'bloquear_supervisor',
      regrasPagamento: REGRAS_PAGAMENTO_PADRAO,
      fretePadraoEntrega: '',
      fretesPermitidos: ['fob', 'cif'],
      permitirFobSemFrete: true,
    })
    expect(normalizarParametrosVendas({ acaoRetiradaVencida: 'devolver_credito' }).acaoRetiradaVencida).toBe('devolver_credito')
    expect(normalizarParametrosVendas({ acaoRetiradaVencida: 'outra' }).acaoRetiradaVencida).toBe('bloquear_supervisor')
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, acaoRetiradaVencida: 'outra' })).toMatch(/Escolha a ação/)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, acaoRetiradaVencida: 'devolver_credito' })).toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, diasRetirada: -1 })).toMatch(/retirar a mercadoria/)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, diasRetirada: 2.5 })).toMatch(/retirar a mercadoria/)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, diasRetirada: 0 })).toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, validadeOrcamentoDias: 0 })).toMatch(/validade do orçamento/)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, validadeOrcamentoDias: 366 })).toMatch(/validade do orçamento/)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, validadeOrcamentoDias: 30 })).toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, permitirClienteSemCadastro: 'sim' })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 15 })).toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 1.5 })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: -1 })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 400 })).not.toBeNull()
  })
})

describe('Frete: tipo padrão na entrega e tipos permitidos na venda', () => {
  it('normaliza: lista na ordem das opções, sem repetidos; padrão fora dos permitidos vira nenhum', () => {
    expect(normalizarParametrosVendas({ fretesPermitidos: ['cif', 'fob', 'cif'], fretePadraoEntrega: 'cif' })).toMatchObject({ fretesPermitidos: ['fob', 'cif'], fretePadraoEntrega: 'cif' })
    expect(normalizarParametrosVendas({ fretesPermitidos: ['fob'], fretePadraoEntrega: 'cif' })).toMatchObject({ fretesPermitidos: ['fob'], fretePadraoEntrega: '' })
    expect(normalizarParametrosVendas({ fretesPermitidos: [], fretePadraoEntrega: 'outro' })).toMatchObject({ fretesPermitidos: ['fob', 'cif'], fretePadraoEntrega: '' })
  })

  it('valida: pelo menos um permitido, e o padrão tem de estar entre eles', () => {
    const base = { diasMaximoEntrega: 5 }
    expect(validarParametrosVendas({ ...base, fretesPermitidos: [] })).toMatch(/pelo menos um tipo de frete/)
    expect(validarParametrosVendas({ ...base, fretesPermitidos: ['aereo'] })).toMatch(/pelo menos um tipo de frete/)
    expect(validarParametrosVendas({ ...base, fretePadraoEntrega: 'aereo' })).toMatch(/FOB, CIF ou Nenhum/)
    expect(validarParametrosVendas({ ...base, fretesPermitidos: ['fob'], fretePadraoEntrega: 'cif' })).toMatch(/padrão na entrega \(CIF\) precisa estar entre/)
    expect(validarParametrosVendas({ ...base, fretesPermitidos: ['fob'], fretePadraoEntrega: 'fob' })).toBeNull()
    expect(validarParametrosVendas({ ...base, fretesPermitidos: ['fob', 'cif'], fretePadraoEntrega: '' })).toBeNull()
  })

  it('frete fora dos permitidos é recusado só quando a entrega tem frete e o campo está preenchido', () => {
    const soFob = { fretesPermitidos: ['fob' as const] }
    expect(erroFreteNaoPermitido(soFob, 'cif', true)).toMatch(/Frete CIF não é permitido na venda: escolha FOB/)
    expect(erroFreteNaoPermitido(soFob, 'fob', true)).toBeNull()
    expect(erroFreteNaoPermitido(soFob, '', true)).toBeNull()
    // No ato e A retirar não têm frete.
    expect(erroFreteNaoPermitido(soFob, 'cif', false)).toBeNull()
  })

  it('FOB sem valor: só é recusado quando o parâmetro diz Não', () => {
    const nao = { permitirFobSemFrete: false }
    expect(erroFobSemValor(nao, 'fob', 0, true)).toMatch(/Frete FOB sem valor/)
    expect(erroFobSemValor(nao, 'FOB', '', true)).toMatch(/Frete FOB sem valor/)
    expect(erroFobSemValor(nao, 'fob', 35.5, true)).toBeNull()
    // CIF e frete em branco não entram na regra; No ato e A retirar não têm frete.
    expect(erroFobSemValor(nao, 'cif', 0, true)).toBeNull()
    expect(erroFobSemValor(nao, '', 0, true)).toBeNull()
    expect(erroFobSemValor(nao, 'fob', 0, false)).toBeNull()
    expect(erroFobSemValor({ permitirFobSemFrete: true }, 'fob', 0, true)).toBeNull()
    // Sem nada gravado, continua permitido (como era antes do parâmetro).
    expect(normalizarParametrosVendas({}).permitirFobSemFrete).toBe(true)
    expect(normalizarParametrosVendas({ permitirFobSemFrete: false }).permitirFobSemFrete).toBe(false)
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, permitirFobSemFrete: 'talvez' })).toMatch(/FOB/)
  })

  it('o padrão só entra com o frete em branco, em entrega que tem frete', () => {
    expect(freteParaPreencher({ fretePadraoEntrega: 'cif' }, '', true)).toBe('cif')
    expect(freteParaPreencher({ fretePadraoEntrega: 'cif' }, 'fob', true)).toBeNull()
    expect(freteParaPreencher({ fretePadraoEntrega: 'cif' }, '', false)).toBeNull()
    expect(freteParaPreencher({ fretePadraoEntrega: '' }, '', true)).toBeNull()
  })
})

describe('rótulos e corpo', () => {
  it('rótulo da entrega agendada', () => {
    expect(rotuloAgendamento('2026-12-10', 'manha')).toBe('10/12/2026 — Manhã')
    expect(rotuloAgendamento('', 'manha')).toBe('')
  })

  it('hoje pela data local', () => {
    expect(hojeDataCivil(new Date(2026, 0, 5, 23, 30))).toBe('2026-01-05')
  })

  it('grava data e período só em "Entregar"', () => {
    const base = { ...orcamentoEmBranco(), dataEntrega: '2026-12-10', periodoEntrega: 'tarde' }
    const vazio = { cep: '', logradouro: '', numero: '', bairro: '', cidade: '', uf: '' }
    const entregar = montarCorpoOrcamento({ ...base, prazoEntrega: 'entregar' }, vazio, '', '')
    expect([entregar.dataEntrega, entregar.periodoEntrega]).toEqual(['2026-12-10', 'tarde'])
    const retirar = montarCorpoOrcamento({ ...base, prazoEntrega: 'a_retirar' }, vazio, '', '')
    expect([retirar.dataEntrega, retirar.periodoEntrega]).toEqual([null, null])
  })
})

describe('Permitir vender para cliente sem cadastro', () => {
  const sim = normalizarParametrosVendas({ permitirClienteSemCadastro: true })
  const nao = normalizarParametrosVendas({ permitirClienteSemCadastro: false })

  it('sim: aceita cliente digitado', () => {
    expect(erroClienteSemCadastro(sim, { clienteCodigo: '', clienteNome: 'João' }, true)).toBeNull()
  })

  it('não: recusa cliente digitado e aceita cliente do cadastro', () => {
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: 'João' })).not.toBeNull()
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '123.456.789-09', clienteNome: 'João' })).toBeNull()
  })

  it('não: rascunho sem cliente grava, mas não fecha', () => {
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: '' })).toBeNull()
    expect(erroClienteSemCadastro(nao, { clienteCodigo: '', clienteNome: '' }, true)).not.toBeNull()
  })
})

describe('Prazo para o cliente retirar (pedido "A retirar")', () => {
  it('só o tipo "A retirar" tem prazo, contado da data do pedido', () => {
    expect(prazoRetirada('a_retirar', '2026-12-04', 7)).toBe('2026-12-11')
    expect(prazoRetirada('a_retirar', '2026-12-30', 5)).toBe('2027-01-04')
    expect(prazoRetirada('entregar', '2026-12-04', 7)).toBeNull()
    expect(prazoRetirada('no_ato', '2026-12-04', 7)).toBeNull()
  })

  it('texto avisa vencido, vence hoje e retirado', () => {
    expect(textoPrazoRetirada('2026-12-11', '2026-12-04', false)).toBe('11/12/2026')
    expect(textoPrazoRetirada('2026-12-04', '2026-12-04', false)).toBe('04/12/2026 (vence hoje)')
    expect(textoPrazoRetirada('2026-12-01', '2026-12-04', false)).toBe('01/12/2026 (prazo vencido)')
    expect(textoPrazoRetirada('2026-12-01', '2026-12-04', true)).toBe('01/12/2026 (retirado)')
    expect(textoPrazoRetirada(null, '2026-12-04', false)).toBe('')
  })

  it('retirada vencida: só "A retirar" depois do prazo, com a mercadoria na loja', () => {
    const base = { prazoEntrega: 'a_retirar', retirarAte: '2026-12-01', status: 'pago' }
    expect(retiradaVencida(base, '2026-12-02')).toBe(true)
    expect(retiradaVencida(base, '2026-12-01')).toBe(false)
    expect(retiradaVencida({ ...base, prazoEntrega: 'entregar' }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, estoqueBaixado: true }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, status: 'cancelado' }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, status: 'devolvido' }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, retiradaLiberada: { em: 'x' } }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, devolvidoPorPrazo: { em: 'x' } }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, retiradaSolicitadaEm: 'x' }, '2026-12-02')).toBe(false)
    expect(retiradaVencida({ ...base, retirarAte: null }, '2026-12-02')).toBe(false)
  })
})

describe('Permitir vender para PF', () => {
  const sim = normalizarParametrosVendas({ permitirVendaPessoaFisica: true })
  const nao = normalizarParametrosVendas({ permitirVendaPessoaFisica: false })

  it('valida o parâmetro como sim/não', () => {
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, permitirVendaPessoaFisica: 'nao' })).not.toBeNull()
    expect(validarParametrosVendas({ diasMaximoEntrega: 5, permitirVendaPessoaFisica: false })).toBeNull()
  })

  it('sim: aceita CPF', () => {
    expect(erroVendaPessoaFisica(sim, { clienteCodigo: '123.456.789-09' }, true)).toBeNull()
  })

  it('não: recusa CPF e cliente sem documento; aceita CNPJ', () => {
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '123.456.789-09' })).not.toBeNull()
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '', clienteNome: 'João' })).not.toBeNull()
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '11.222.333/0001-81' })).toBeNull()
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '', cnpj: '11222333000181', clienteNome: 'Loja' })).toBeNull()
  })

  it('não: rascunho sem cliente grava, mas não fecha', () => {
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '', clienteNome: '' })).toBeNull()
    expect(erroVendaPessoaFisica(nao, { clienteCodigo: '', clienteNome: '' }, true)).not.toBeNull()
  })

  it('reconhece pessoa física pelo tipo ou pelo documento', () => {
    expect(ehPessoaFisica({ tipo: 'PF' })).toBe(true)
    expect(ehPessoaFisica({ tipo: 'PJ', cpf: '12345678909' })).toBe(false)
    expect(ehPessoaFisica({ cpf: '12345678909' })).toBe(true)
    expect(ehPessoaFisica({ cpf: '12345678909', cnpj: '11222333000181' })).toBe(false)
  })
})