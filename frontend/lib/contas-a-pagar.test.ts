import { describe, expect, it } from 'vitest'
import {
  contaPassaNaBusca,
  contasDaRepeticao,
  csvContasPagar,
  diasDoVencimento,
  formContaPagarVazio,
  formParaPayload,
  grupoDoVencimento,
  lerLinhaDigitavel,
  reguaDeVencimentos,
  repartirEmParcelas,
  textoDoPrazo,
  validarFormContaPagar,
  vencimentosMensais,
  type ContaPagarLista,
} from './contas-a-pagar'

const HOJE = '2026-12-18'
const conta = (dados: Partial<ContaPagarLista>) =>
  ({ id: 'x', codigo: 'CP00001', status: 'aberto', valorTotal: 100, vencimento: HOJE, pessoa: null, planoFinanceiro: null, origem: 'manual', numeroDocumento: null, ...dados }) as ContaPagarLista

describe('régua de vencimentos', () => {
  it('põe cada conta no trecho do seu prazo', () => {
    expect(grupoDoVencimento('2026-12-17', HOJE)).toBe('vencidas')
    expect(grupoDoVencimento('2026-12-18T03:00:00.000Z', HOJE)).toBe('hoje')
    expect(grupoDoVencimento('2026-12-25', HOJE)).toBe('semana')
    expect(grupoDoVencimento('2026-12-26', HOJE)).toBe('depois')
    expect(grupoDoVencimento(null, HOJE)).toBe('depois')
  })

  it('conta os dias e escreve o prazo', () => {
    expect(diasDoVencimento('2026-12-12', HOJE)).toBe(-6)
    expect(diasDoVencimento('2027-01-05', HOJE)).toBe(18)
    expect(textoDoPrazo(-6)).toBe('6 d em atraso')
    expect(textoDoPrazo(0)).toBe('vence hoje')
    expect(textoDoPrazo(4)).toBe('em 4 d')
    expect(textoDoPrazo(null)).toBe('')
  })

  it('soma o saldo só do que está em aberto', () => {
    const regua = reguaDeVencimentos(
      [
        conta({ vencimento: '2026-12-10', valorTotal: 100, saldoDevedor: 40.1, status: 'parcial' }),
        conta({ vencimento: '2026-12-11', valorTotal: 0.2, saldoDevedor: 0.2 }),
        conta({ vencimento: HOJE, valorTotal: 50 }),
        conta({ vencimento: '2026-12-20', valorTotal: 10 }),
        conta({ vencimento: '2027-02-01', valorTotal: 7 }),
        conta({ vencimento: '2026-12-01', valorTotal: 999, status: 'pago', saldoDevedor: 0 }),
        conta({ vencimento: '2026-12-01', valorTotal: 999, status: 'cancelado' }),
      ],
      HOJE
    )
    expect(regua.vencidas).toEqual({ quantidade: 2, valor: 40.3 })
    expect(regua.hoje).toEqual({ quantidade: 1, valor: 50 })
    expect(regua.semana).toEqual({ quantidade: 1, valor: 10 })
    expect(regua.depois).toEqual({ quantidade: 1, valor: 7 })
    expect(regua.total).toEqual({ quantidade: 5, valor: 107.3 })
  })
})

describe('busca da lista', () => {
  const c = conta({ codigoExibicao: 'CP00041', numeroDocumento: 'NF 4471', pessoa: { id: 'f', nome: 'Distribuidora Alfa Ltda', nomeFantasia: 'Alfa', documento: '12345678000190' }, planoFinanceiro: { id: 'p', codigo: '3.1', nome: 'Mercadorias' } })
  it('acha por código, documento, fornecedor e plano, sem ligar para maiúsculas', () => {
    for (const termo of ['cp00041', '4471', 'alfa', 'MERCADORIAS', '12345678', '  ']) expect(contaPassaNaBusca(c, termo)).toBe(true)
    expect(contaPassaNaBusca(c, 'beta')).toBe(false)
  })
})

describe('parcelas e repetição', () => {
  it('mantém o dia do mês e respeita o mês curto', () => {
    expect(vencimentosMensais('2026-12-10', 3)).toEqual(['2026-12-10', '2027-01-10', '2027-02-10'])
    expect(vencimentosMensais('2027-01-31', 3)).toEqual(['2027-01-31', '2027-02-28', '2027-03-31'])
  })

  it('reparte o valor e deixa os centavos na última parcela', () => {
    expect(repartirEmParcelas(100, 3)).toEqual([33.33, 33.33, 33.34])
    expect(repartirEmParcelas(0.05, 2)).toEqual([0.02, 0.03])
    expect(repartirEmParcelas(0, 3)).toEqual([])
  })

  it('parcelar divide o valor; mensal repete o valor cheio', () => {
    expect(contasDaRepeticao(100, '2026-12-10', 'unica', 9)).toEqual([{ vencimento: '2026-12-10', valor: 100, rotulo: '' }])
    expect(contasDaRepeticao(100, '2026-12-10', 'parcelar', 3)).toEqual([
      { vencimento: '2026-12-10', valor: 33.33, rotulo: '1/3' },
      { vencimento: '2027-01-10', valor: 33.33, rotulo: '2/3' },
      { vencimento: '2027-02-10', valor: 33.34, rotulo: '3/3' },
    ])
    const mensal = contasDaRepeticao(1500, '2026-12-05', 'mensal', 2)
    expect(mensal.map((m) => m.valor)).toEqual([1500, 1500])
    expect(contasDaRepeticao(10, '2026-12-05', 'mensal', 999)).toHaveLength(60)
  })
})

describe('leitura do boleto', () => {
  // Linha digitável montada à mão: campo 5 = fator (4) + valor em centavos (10).
  const linha = (fator: string, centavos: string) => `00190000090000000000000000000000${'1'}${fator}${centavos}`

  it('lê valor e vencimento do ciclo novo do fator (a partir de 22/02/2025)', () => {
    // 22/02/2025 + (1664 − 1000) dias = 18/12/2026
    expect(lerLinhaDigitavel(linha('1664', '0000124040'), HOJE)).toEqual({ valor: 1240.4, vencimento: '2026-12-18', tipo: 'cobranca' })
  })

  it('lê o fator do ciclo antigo quando a data é recente', () => {
    // 07/10/1997 + 9999 dias = 21/02/2025
    expect(lerLinhaDigitavel(linha('9999', '0000010000'), HOJE)).toEqual({ valor: 100, vencimento: '2025-02-21', tipo: 'cobranca' })
  })

  it('aceita pontos e espaços, e o código de barras de 44 dígitos', () => {
    const comMascara = '00190.00009 00000.000000 00000.000000 1 16640000124040'
    expect(lerLinhaDigitavel(comMascara, HOJE)).toEqual({ valor: 1240.4, vencimento: '2026-12-18', tipo: 'cobranca' })
    expect(lerLinhaDigitavel(`00191${'1664'}${'0000124040'}${'0'.repeat(25)}`, HOJE)).toEqual({ valor: 1240.4, vencimento: '2026-12-18', tipo: 'cobranca' })
  })

  it('boleto sem valor ou sem vencimento devolve o campo vazio', () => {
    expect(lerLinhaDigitavel(linha('0000', '0000000000'), HOJE)).toEqual({ valor: null, vencimento: null, tipo: 'cobranca' })
  })

  it('conta de consumo traz só o valor', () => {
    // 48 dígitos: quatro blocos de 11 + dígito verificador. Valor nos dígitos 5 a 15 do código de barras.
    const barras = `836${'0'}${'00000012345'}${'0'.repeat(29)}`
    const blocos = [0, 11, 22, 33].map((i) => barras.slice(i, i + 11) + '0').join('')
    expect(lerLinhaDigitavel(blocos, HOJE)).toEqual({ valor: 123.45, vencimento: null, tipo: 'arrecadacao' })
  })

  it('avisa quando a linha está incompleta', () => {
    expect(lerLinhaDigitavel('', HOJE)).toEqual({ erro: 'Cole a linha digitável do boleto.' })
    expect(lerLinhaDigitavel('0019000009', HOJE)).toEqual({ erro: 'A linha digitável tem 47 ou 48 dígitos; esta tem 10. Confira se copiou inteira.' })
  })
})

describe('cadastro', () => {
  const base = { ...formContaPagarVazio(new Date(2026, 11, 18)), valorTotal: '100,00', vencimento: HOJE }
  it('exige fornecedor e plano financeiro', () => {
    expect(validarFormContaPagar(base)).toBe('Escolha o fornecedor')
    expect(validarFormContaPagar({ ...base, pessoaId: 'f' })).toBe('Escolha o plano financeiro')
    expect(validarFormContaPagar({ ...base, pessoaId: 'f', planoFinanceiroId: 'p' })).toBeNull()
  })
  it('tributo não precisa de fornecedor', () => {
    expect(validarFormContaPagar({ ...base, tipo: 'tributos', tipoTributo: 'gps', planoFinanceiroId: 'p' })).toBeNull()
  })
})

describe('planilha', () => {
  it('usa ponto e vírgula, vírgula decimal e protege contra fórmula', () => {
    const csv = csvContasPagar([conta({ codigoExibicao: 'CP00001', vencimento: '2026-12-20', valorTotal: 1234.5, saldoDevedor: 1000, numeroDocumento: '=1+1', pessoa: { id: 'f', nome: 'Alfa; Ltda', nomeFantasia: null, documento: null } })])
    const [cabecalho, linha] = csv.split('\r\n')
    expect(cabecalho).toBe('Código;Vencimento;Fornecedor;Documento;Plano financeiro;Valor;A pagar;Situação;Origem')
    expect(linha).toBe(`CP00001;20/12/2026;"Alfa; Ltda";'=1+1;;1234,50;1000,00;Aberto;Manual`)
  })
})

describe('valor digitado (item 14)', () => {
  it('ponto de centavos não multiplica o valor; ponto de milhar continua milhar', () => {
    const valorDe = (valorTotal: string) => formParaPayload({ ...formContaPagarVazio(), valorTotal }).valorTotal
    expect(['4.50', '4,50', '150.75', '1.500', '1.500,00', '1500'].map(valorDe)).toEqual([4.5, 4.5, 150.75, 1500, 1500, 1500])
    expect(formParaPayload({ ...formContaPagarVazio(), valorTotal: '100', valorDesconto: '2.50', valorJuros: '' })).toMatchObject({ valorDesconto: 2.5, valorJuros: 0 })
  })
})