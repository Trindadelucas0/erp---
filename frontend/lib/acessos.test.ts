import { describe, expect, it } from 'vitest'
import { acessoEfetivo, converterPermissaoAntiga, rotuloPermissao, situacaoAcesso } from './acessos'

describe('acessos', () => {
  it('converte permissões antigas para o formato das telas', () => {
    expect(converterPermissaoAntiga('clientes.ver')).toEqual(['clientes:view'])
    expect(converterPermissaoAntiga('clientes.editar')).toEqual(['clientes:create', 'clientes:edit'])
    expect(converterPermissaoAntiga('compras.aprovar')).toEqual(['compras:approve'])
    expect(converterPermissaoAntiga('vendas:approve')).toEqual(['vendas:approve'])
    expect(converterPermissaoAntiga('lixo')).toEqual([])
  })

  it('soma o cargo com os acessos extras da pessoa (opção A)', () => {
    const cargo = { acesso: { administrador: false, paginas: ['clientes', 'orcamentos'], permissoes: ['clientes:view'] } }
    const pessoa = { acesso: { habilitado: true, paginasExtras: ['contas-a-pagar', 'clientes'], permissoesExtras: ['financeiro:view'] } }
    expect(acessoEfetivo(cargo, pessoa)).toEqual({
      administrador: false,
      paginas: ['clientes', 'orcamentos', 'contas-a-pagar'],
      permissoes: ['clientes:view', 'financeiro:view'],
      // Gravação antiga (sem detalhe por tela): nada bloqueado.
      bloqueios: [],
    })
    expect(acessoEfetivo(null, pessoa).paginas).toEqual(['contas-a-pagar', 'clientes'])
  })

  it('situação do acesso: desligamento bloqueia, CPF e senha são exigidos', () => {
    const base = { cpf: '12345678909', ativo: true, acesso: { habilitado: true, temSenha: true } }
    expect(situacaoAcesso(base, '2026-12-01')).toBe('ativo')
    expect(situacaoAcesso({ ...base, dataDesligamento: '2026-12-01' }, '2026-12-01')).toBe('desligado')
    expect(situacaoAcesso({ ...base, dataDesligamento: '2026-12-20' }, '2026-12-01')).toBe('ativo')
    expect(situacaoAcesso({ ...base, cpf: '' }, '2026-12-01')).toBe('sem_cpf')
    expect(situacaoAcesso({ ...base, acesso: { habilitado: true } }, '2026-12-01')).toBe('sem_senha')
    expect(situacaoAcesso({ ...base, acesso: { habilitado: false } }, '2026-12-01')).toBe('sem_acesso')
  })

  it('rótulos legíveis', () => {
    expect(rotuloPermissao('vendas:approve')).toBe('Vendas (orçamentos e pedidos): Aprovar')
  })
})
