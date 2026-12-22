import { describe, expect, it } from 'vitest'
import type { Banco, Registro } from '@/lib/servidor/banco-json'
import { ErroConciliacao, lerExtratoCsv, lerExtratoOfx, MODELO_CSV, tratarConciliacao } from './conciliacao-bancaria'

const usuario: Registro = { id: 'u1', nome: 'Ana' }
const base64 = (texto: string) => Buffer.from(texto, 'utf8').toString('base64')

function banco(): Banco {
  return {
    contas: [{ id: 'c1', nome: 'Banco do Brasil', tipo: 'bancaria' }],
    planosFinanceiros: [{ id: 'pl1', codigo: '3.1', nome: 'Tarifas bancárias' }],
    movimentacoesFinanceiras: [
      { id: 'm1', tipo: 'entrada', contaId: 'c1', valor: 1500, data: '2026-12-04', descricao: 'Baixa CR00001', origem: 'contas-a-receber', createdAt: '1' },
      { id: 'm2', tipo: 'saida', contaId: 'c1', valor: 320.5, data: '2026-12-06', descricao: 'Baixa CP00001', origem: 'contas-a-pagar', createdAt: '2' },
      { id: 'm3', tipo: 'saida', contaId: 'c1', valor: 99, data: '2026-12-06', descricao: 'Baixa CP00002', origem: 'contas-a-pagar', createdAt: '3' },
    ],
    contasAPagar: [],
    contasAReceber: [],
  } as unknown as Banco
}

const CSV = ['data;historico;documento;valor', '05/12/2026;PIX RECEBIDO;123;1.500,00', '06/12/2026;BOLETO FORNECEDOR;789;-320,50', '07/12/2026;TARIFA;;-12,90'].join('\n')
const chamar = (b: Banco, metodo: string, caminho: string, corpo: Record<string, unknown> = {}, query = '') =>
  tratarConciliacao(b, metodo, ['conciliacao-bancaria', ...caminho.split('/').filter(Boolean)], new URLSearchParams(query), corpo, usuario).corpo as Record<string, never>
const PERIODO = 'contaEmpresaId=c1&dataDe=2026-12-01&dataAte=2026-12-31'

describe('leitura do extrato', () => {
  it('lê o próprio modelo do CSV', () => {
    expect(lerExtratoCsv(MODELO_CSV)).toEqual([
      { data: '2026-12-05', historico: 'PIX RECEBIDO CLIENTE EXEMPLO', documento: '123456', valor: 1500 },
      { data: '2026-12-06', historico: 'PAGAMENTO BOLETO FORNECEDOR EXEMPLO', documento: '789', valor: -320.5 },
    ])
  })

  it('aponta a linha com data ou valor errado', () => {
    expect(() => lerExtratoCsv('data;historico;documento;valor\n5-12-26;X;;10,00')).toThrow(/Linha 2.*data/)
    expect(lerExtratoCsv('05/12/2026;X;;-1.500')[0].valor).toBe(-1500)
    expect(() => lerExtratoCsv('05/12/2026;X;;abc')).toThrow(/Linha 1.*valor/)
  })

  it('CSV separado por vírgula respeita as aspas; valor sem aspas é recusado, não vira centavos (item 30)', () => {
    expect(lerExtratoCsv('data,historico,documento,valor\n05/12/2026,"PAGTO, LOJA ""A""",123,"-1.500,50"\n06/12/2026,PIX,,1500.00')).toEqual([
      { data: '2026-12-05', historico: 'PAGTO, LOJA "A"', documento: '123', valor: -1500.5 },
      { data: '2026-12-06', historico: 'PIX', documento: null, valor: 1500 },
    ])
    expect(() => lerExtratoCsv('05/12/2026,PIX,123,-1500,50')).toThrow(/usa vírgula/)
    expect(lerExtratoCsv('05/12/2026;PIX;123;-1.500')[0].valor).toBe(-1500)
  })

  it('lê lançamentos do OFX', () => {
    const ofx = '<OFX><STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261206120000[-3:BRT]<TRNAMT>-320.50<FITID>A1<CHECKNUM>789<MEMO>BOLETO</STMTTRN></OFX>'
    expect(lerExtratoOfx(ofx)).toEqual([{ data: '2026-12-06', historico: 'BOLETO', documento: '789', valor: -320.5, idBanco: 'A1' }])
  })
})

describe('conciliação bancária', () => {
  it('importa, não duplica na segunda vez e lista o arquivo em Extratos', () => {
    const b = banco()
    const envio = { contaEmpresaId: 'c1', nomeArquivo: 'dez.csv', base64Arquivo: base64(CSV) }
    expect(chamar(b, 'POST', 'extratos', envio)).toMatchObject({ importadas: 3, duplicadas: 0 })
    expect(chamar(b, 'POST', 'extratos', envio)).toMatchObject({ importadas: 0, duplicadas: 3 })
    const { extratos } = chamar(b, 'GET', 'extratos') as unknown as { extratos: Registro[] }
    expect(extratos).toHaveLength(1)
    expect(extratos[0]).toMatchObject({ conta: 'Banco do Brasil', arquivo: 'dez.csv', origem: 'csv', linhas: 3, periodoDe: '2026-12-05', periodoAte: '2026-12-07', usuario: 'Ana' })
  })

  it('banco que repete o identificador em outro mês: o lançamento novo entra, e reimportar não duplica (item 31)', () => {
    const b = banco()
    const ofx = (data: string, valor: string) => `<OFX><STMTTRN><DTPOSTED>${data}<TRNAMT>${valor}<FITID>001<MEMO>PIX</STMTTRN></OFX>`
    const enviar = (texto: string) => chamar(b, 'POST', 'extratos', { contaEmpresaId: 'c1', nomeArquivo: 'x.ofx', base64Arquivo: base64(texto) })
    enviar(ofx('20261105', '10.00'))
    // Linha gravada antes desta regra: o identificador só está na chave.
    const antiga = (b.linhasExtrato as Registro[])[0]
    antiga.chave = 'id:001#1'
    delete antiga.idBanco
    expect(enviar(ofx('20261105', '10.00'))).toMatchObject({ importadas: 0, duplicadas: 1 })
    expect(enviar(ofx('20261205', '70.00'))).toMatchObject({ importadas: 1, duplicadas: 0 })
    expect(enviar(ofx('20261205', '70.00'))).toMatchObject({ importadas: 0, duplicadas: 1 })
  })

  it('recusa planilha do Excel com o motivo em texto', () => {
    expect(() => chamar(banco(), 'POST', 'extratos', { contaEmpresaId: 'c1', nomeArquivo: 'dez.xlsx', base64Arquivo: 'AAAA' })).toThrow(/Salve como CSV/)
  })

  it('sugere o par de mesmo valor e data próxima; o resto fica não identificado / não encontrado', () => {
    const b = banco()
    chamar(b, 'POST', 'extratos', { contaEmpresaId: 'c1', nomeArquivo: 'dez.csv', base64Arquivo: base64(CSV) })
    const r = chamar(b, 'GET', '', {}, PERIODO) as unknown as {
      totais: Record<string, number>
      extrato: { linhas: { historico: string; status: string; valor: number }[] }
      sistema: { linhas: { id: string; status: string; valor: number }[] }
      sugestoes: { baixaId: string }[]
    }
    expect(r.extrato.linhas.map((l) => [l.historico, l.status])).toEqual([
      ['PIX RECEBIDO', 'pendente'],
      ['BOLETO FORNECEDOR', 'pendente'],
      ['TARIFA', 'nao_identificado'],
    ])
    expect(r.sistema.linhas.map((l) => [l.id, l.status, l.valor])).toEqual([
      ['m1', 'pendente', 1500],
      ['m2', 'pendente', -320.5],
      ['m3', 'nao_encontrado', -99],
    ])
    expect(r.sugestoes.map((s) => s.baixaId)).toEqual(['m1', 'm2'])
    expect(r.totais).toMatchObject({ totalExtrato: 1833.4, pendente: 1820.5, naoIdentificado: 12.9, quantidadeExtrato: 3 })
  })

  it('só concilia quando as somas fecham, marca o movimento e desvincula', () => {
    const b = banco()
    chamar(b, 'POST', 'extratos', { contaEmpresaId: 'c1', nomeArquivo: 'dez.csv', base64Arquivo: base64(CSV) })
    const linhas = b.linhasExtrato as Registro[]
    const pix = String(linhas[0].id)
    expect(() => chamar(b, 'POST', 'conciliacoes', { contaEmpresaId: 'c1', linhaIds: [pix], baixas: [{ baixaId: 'm2' }] })).toThrow(/Valor divergente/)
    const { conciliacao } = chamar(b, 'POST', 'conciliacoes', { contaEmpresaId: 'c1', linhaIds: [pix], baixas: [{ baixaId: 'm1' }] }) as unknown as { conciliacao: Registro }
    const m1 = (b.movimentacoesFinanceiras as Registro[])[0]
    expect([linhas[0].conciliacaoId, m1.conciliacaoId, m1.conciliada]).toEqual([conciliacao.id, conciliacao.id, true])
    expect(() => chamar(b, 'POST', 'conciliacoes', { contaEmpresaId: 'c1', linhaIds: [pix], baixas: [{ baixaId: 'm1' }] })).toThrow(/já conciliado/)
    chamar(b, 'POST', `conciliacoes/${conciliacao.id}/desvincular`)
    expect([linhas[0].conciliacaoId, m1.conciliacaoId, m1.conciliada]).toEqual([null, null, false])
  })

  it('novo lançamento cria o título já baixado e o movimento para conciliar a tarifa', () => {
    const b = banco()
    chamar(b, 'POST', 'extratos', { contaEmpresaId: 'c1', nomeArquivo: 'dez.csv', base64Arquivo: base64(CSV) })
    chamar(b, 'POST', 'lancamentos', { contaEmpresaId: 'c1', direcao: 'saida', planoFinanceiroId: 'pl1', data: '2026-12-07', valor: 12.9, historico: 'Tarifa de manutenção', documento: null })
    const titulo = (b.contasAPagar as Registro[])[0]
    expect(titulo).toMatchObject({ codigo: 'CP00001', status: 'pago', saldoDevedor: 0, valorTotal: 12.9, origem: 'conciliacao' })
    const r = chamar(b, 'GET', '', {}, `${PERIODO}&tipo=debito`) as unknown as { extrato: { linhas: { historico: string; status: string }[] }; sugestoes: unknown[] }
    expect(r.extrato.linhas.find((l) => l.historico === 'TARIFA')?.status).toBe('pendente')
  })

  it('exige conta, plano e histórico com mensagem em texto', () => {
    const b = banco()
    expect(() => chamar(b, 'GET', '', {}, 'dataDe=2026-12-01')).toThrow(ErroConciliacao)
    expect(() => chamar(b, 'POST', 'lancamentos', { contaEmpresaId: 'c1', direcao: 'saida', data: '2026-12-07', valor: 10, historico: 'x' })).toThrow(/plano financeiro/)
  })
})
