import { describe, expect, it } from 'vitest'
import { aplicarEdicaoEmMassa, formatarNcm, validarNcm, validarParametros, PARAMETROS_NCM_PADRAO, type Ncm } from './ncm'
import { calcularNota, naturezaPorCodigo, validarNota, CONFIG_FISCAL_PADRAO } from './notas-fiscais'

const base: Ncm = { ...PARAMETROS_NCM_PADRAO, id: 'n1', codigo: '84672100', descricao: 'Furadeiras', ativo: true }

describe('cadastro de NCM', () => {
  it('formata e valida o código', () => {
    expect(formatarNcm('84672100')).toBe('8467.21.00')
    expect(validarNcm({ codigo: '8467', descricao: 'x' }).erro).toMatch(/8 dígitos/)
    expect(validarNcm({ codigo: '8467.21.00', descricao: '' }).erro).toMatch(/descrição/)
    expect(validarNcm({ codigo: '8467.21.00', descricao: 'Furadeiras' }).valores.codigo).toBe('84672100')
  })
  it('CST 20 exige redução; outros CST zeram a redução', () => {
    expect(validarNcm({ codigo: '84672100', descricao: 'x', cstIcms: '20' }).erro).toMatch(/redução/)
    expect(validarNcm({ codigo: '84672100', descricao: 'x', cstIcms: '20', reducaoBaseIcms: '33,33' }).valores.reducaoBaseIcms).toBe(33.33)
    expect(validarNcm({ codigo: '84672100', descricao: 'x', cstIcms: '00', reducaoBaseIcms: '10' }).valores.reducaoBaseIcms).toBe(0)
  })
  it('recusa valores fora do lugar', () => {
    expect(validarParametros({ cstIcms: '99' }, true).erro).toMatch(/CST/)
    expect(validarParametros({ cest: '123' }, true).erro).toMatch(/CEST/)
    expect(validarParametros({ aliquotaIcmsInterna: '50' }, true).erro).toMatch(/0 a 40/)
    expect(validarParametros({ aliquotaIcmsInterna: '' }, true).valores.aliquotaIcmsInterna).toBeNull()
    expect(validarParametros({ regimePisCofins: 'outro' }, true).erro).toMatch(/PIS/)
  })
  it('edição em massa: só os campos marcados e coerência do CST 20', () => {
    const { valores } = validarParametros({ regimePisCofins: 'monofasico' }, true)
    expect(Object.keys(valores)).toEqual(['regimePisCofins'])
    expect(aplicarEdicaoEmMassa(base, valores).ncm.regimePisCofins).toBe('monofasico')
    expect(aplicarEdicaoEmMassa(base, { cstIcms: '20' }).erro).toMatch(/redução/)
    const comReducao = { ...base, cstIcms: '20' as const, reducaoBaseIcms: 40 }
    expect(aplicarEdicaoEmMassa(comReducao, { cstIcms: '00' }).ncm.reducaoBaseIcms).toBe(0)
  })
})

describe('nota fiscal com parâmetros do NCM', () => {
  const venda = naturezaPorCodigo('venda')!
  const emitente = { nome: 'Loja', documento: '1', uf: 'PR' }
  const destinatario = { nome: 'Cliente', documento: '12345678901', uf: 'PR' }
  const item = (ncm: string) => ({ codigo: 'A', descricao: 'Item', ncm, unidade: 'UN', quantidade: 1, valorUnitario: 100 })
  const nota = (ncms: Record<string, Ncm>, ncm = '84672100') =>
    calcularNota({ natureza: venda, emitente, destinatario, itens: [item(ncm)], config: CONFIG_FISCAL_PADRAO, ncms }).itens[0]

  it('sem parâmetro = tributado no padrão (18% interno)', () => {
    const i = nota({})
    expect(i.valorIcms).toBe(18)
    expect(i.cstIcms).toBe('00')
    expect(i.cstPisCofins).toBe('01')
  })
  it('CST 20 reduz a base', () => {
    const i = nota({ '84672100': { ...base, cstIcms: '20', reducaoBaseIcms: 50 } })
    expect(i.baseIcms).toBe(50)
    expect(i.valorIcms).toBe(9)
  })
  it('CST 60 (ST) não destaca ICMS', () => {
    expect(nota({ '84672100': { ...base, cstIcms: '60' } }).valorIcms).toBe(0)
  })
  it('alíquota interna própria vale dentro do estado', () => {
    expect(nota({ '84672100': { ...base, aliquotaIcmsInterna: 12 } }).valorIcms).toBe(12)
  })
  it('monofásico não gera PIS/COFINS', () => {
    const i = nota({ '84672100': { ...base, regimePisCofins: 'monofasico' } })
    expect(i.valorPis).toBe(0)
    expect(i.valorCofins).toBe(0)
    expect(i.cstPisCofins).toBe('04')
  })
  it('nota recusa NCM não cadastrado quando recebe a lista', () => {
    const erros = validarNota({ natureza: venda, destinatario, itens: [item('99999999')], ncmsCadastrados: new Set(['84672100']) })
    expect(erros.join(' ')).toMatch(/não está cadastrado/)
    expect(validarNota({ natureza: venda, destinatario, itens: [item('84672100')], ncmsCadastrados: new Set(['84672100']) })).toEqual([])
  })
})
