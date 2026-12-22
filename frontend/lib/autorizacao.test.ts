import { describe, expect, it } from 'vitest'
import { alteraAcesso, autorizarRota, exigeConfirmacaoSenha, type PerfilAutorizacao } from './autorizacao'

const admin: PerfilAutorizacao = { ehAdmin: true, paginas: [], permissoes: [] }
const vendedor: PerfilAutorizacao = {
  ehAdmin: false,
  paginas: ['clientes', 'orcamentos'],
  permissoes: ['clientes:view', 'clientes:create', 'clientes:edit', 'vendas:create', 'vendas:edit'],
}

describe('autorizarRota', () => {
  it('admin pode tudo', () => {
    expect(autorizarRota(admin, 'DELETE', ['clientes', 'cli-1'])).toBe('')
    expect(autorizarRota(admin, 'GET', ['contracheques'])).toBe('')
  })

  it('gravar exige a permissão modulo:acao', () => {
    expect(autorizarRota(vendedor, 'POST', ['clientes'])).toBe('')
    expect(autorizarRota(vendedor, 'PUT', ['clientes', 'cli-1'])).toBe('')
    expect(autorizarRota(vendedor, 'DELETE', ['clientes', 'cli-1'])).toMatch(/clientes:delete/)
    expect(autorizarRota(vendedor, 'POST', ['contas-a-pagar'])).toMatch(/financeiro:create/)
    expect(autorizarRota(vendedor, 'PATCH', ['orcamentos', 'abc12345-0000', 'aprovacao'])).toMatch(/vendas:approve/)
    expect(autorizarRota(vendedor, 'POST', ['orcamentos', 'orc-1', 'finalizar'])).toBe('')
    // Link para o cliente é leitura: não exige vendas:edit.
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['orcamentos', 'orc-1', 'link-cliente'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['orcamentos', 'orc-1', 'desconto'])).toMatch(/vendas:edit/)
    // Copiar orçamento de outro vendedor cria um orçamento: exige vendas:create.
    expect(autorizarRota({ ...vendedor, permissoes: ['vendas:create'] }, 'POST', ['orcamentos', 'orc-1', 'copiar'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: ['vendas:edit'] }, 'POST', ['orcamentos', 'orc-1', 'copiar'])).toMatch(/vendas:create/)
  })

  it('leitura de dados sensíveis exige a tela', () => {
    expect(autorizarRota(vendedor, 'GET', ['contracheques'])).not.toBe('')
    expect(autorizarRota(vendedor, 'GET', ['funcionarios'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['contra-cheques'] }, 'GET', ['contracheques'])).toBe('')
    expect(autorizarRota(vendedor, 'GET', ['clientes'])).toBe('')
  })

  it('as contas bancárias são lidas pelas telas financeiras e por Configurações (conta do Pix e do boleto)', () => {
    expect(autorizarRota(vendedor, 'GET', ['contas'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['configuracoes'] }, 'GET', ['contas'])).toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['contas-a-receber'] }, 'GET', ['contas'])).toBe('')
  })

  it('rotas livres e consulta por documento', () => {
    expect(autorizarRota(vendedor, 'GET', ['auth', 'me'])).toBe('')
    expect(autorizarRota(vendedor, 'PATCH', ['auth', 'me', 'tema'])).toBe('')
    expect(autorizarRota(vendedor, 'GET', ['funcionarios', 'por-documento', '123'])).toBe('')
  })

  it('receber pagamento exige vendas:create; saída do estoque aceita estoque:edit ou vendas:edit', () => {
    expect(autorizarRota(vendedor, 'POST', ['receber-pagamento', 'orcamentos', 'orc-1'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['receber-pagamento', 'orcamentos', 'orc-1'])).toMatch(/vendas:create/)
    expect(autorizarRota(vendedor, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: ['estoque:edit'] }, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toBe('')
    expect(autorizarRota({ ...vendedor, permissoes: [] }, 'POST', ['pedidos-venda', 'pv-1', 'saida-estoque'])).toMatch(/saída do estoque/)
  })

  it('abrir/fechar turno do caixa exige a tela, vendas:create e a liberação do turno', () => {
    const caixa: PerfilAutorizacao = { ...vendedor, paginas: ['receber-pagamento'] }
    expect(autorizarRota(caixa, 'POST', ['turnos-caixa', 'abrir'])).toBe('')
    expect(autorizarRota(caixa, 'POST', ['turnos-caixa', 't-1', 'fechar'])).toBe('')
    const semTurno = { ...caixa, bloqueios: ['receber-pagamento/turno'] }
    expect(autorizarRota(semTurno, 'POST', ['turnos-caixa', 'abrir'])).toMatch(/turno do caixa/)
    expect(autorizarRota(semTurno, 'POST', ['turnos-caixa', 't-1', 'fechar'])).toMatch(/turno do caixa/)
    // Sem a tela (ex.: Vendedor com vendas:create) também não abre.
    expect(autorizarRota(vendedor, 'POST', ['turnos-caixa', 'abrir'])).toMatch(/turno do caixa/)
    // Consultar o turno e receber seguem como antes.
    expect(autorizarRota(semTurno, 'GET', ['turnos-caixa', 'atual'])).toBe('')
    expect(autorizarRota(semTurno, 'POST', ['receber-pagamento', 'orcamentos', 'orc-1'])).toBe('')
    expect(autorizarRota(admin, 'POST', ['turnos-caixa', 'abrir'])).toBe('')
  })

  it('telas de Pessoas sem módulo usam o acesso à tela', () => {
    expect(autorizarRota(vendedor, 'POST', ['ferias'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['ferias'] }, 'POST', ['ferias'])).toBe('')
  })
})

describe('alteraAcesso', () => {
  const ana = { id: 'usr-ana', cargoId: 'c1', acesso: { habilitado: true, paginasExtras: ['clientes'], permissoesExtras: [] } }

  it('detecta troca de cargo, acesso e senha', () => {
    expect(alteraAcesso('funcionarios', { cargoId: 'c2' }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { senhaNova: 'x' }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { acesso: { habilitado: true, paginasExtras: ['clientes', 'produtos'] } }, ana)).toBe(true)
    expect(alteraAcesso('funcionarios', { acesso: { habilitado: false, paginasExtras: ['clientes'] } }, ana)).toBe(true)
  })

  it('não acusa edição comum', () => {
    expect(alteraAcesso('funcionarios', { nome: 'Ana B', cargoId: 'c1', acesso: { habilitado: true, paginasExtras: ['clientes'], permissoesExtras: [] } }, ana)).toBe(false)
    expect(alteraAcesso('funcionarios', { nome: 'Novo' }, undefined)).toBe(false)
  })

  it('cargo: acesso mudou', () => {
    const cargo = { acesso: { administrador: false, paginas: ['clientes'], permissoes: [] } }
    expect(alteraAcesso('cargos', { nome: 'X' }, cargo)).toBe(false)
    expect(alteraAcesso('cargos', { acesso: { administrador: true, paginas: ['clientes'], permissoes: [] } }, cargo)).toBe(true)
    expect(alteraAcesso('cargos', { acesso: { administrador: false, paginas: [], permissoes: [] } }, undefined)).toBe(false)
  })

  it('cargo: mudar o limite de desconto é mudança de acesso', () => {
    expect(alteraAcesso('cargos', { descontoMaximo: 30 }, { descontoMaximo: 10 })).toBe(true)
    expect(alteraAcesso('cargos', { descontoMaximo: null }, { descontoMaximo: 10 })).toBe(true)
    expect(alteraAcesso('cargos', { descontoMaximo: 5 }, undefined)).toBe(true)
    expect(alteraAcesso('cargos', { descontoMaximo: 10 }, { descontoMaximo: 10 })).toBe(false)
    expect(alteraAcesso('cargos', { descontoMaximo: null }, {})).toBe(false)
    expect(alteraAcesso('cargos', { descontoMaximo: null }, undefined)).toBe(false)
  })
})

describe('exigeConfirmacaoSenha', () => {
  it('pede senha nas ações irreversíveis', () => {
    expect(exigeConfirmacaoSenha('POST', ['notas-fiscais', 'n1', 'cancelar'])).not.toBe('')
    expect(exigeConfirmacaoSenha('POST', ['devolucoes-venda'])).not.toBe('')
    expect(exigeConfirmacaoSenha('POST', ['contas-a-pagar', 'baixas', 'b1', 'cancelar'])).not.toBe('')
    expect(exigeConfirmacaoSenha('POST', ['contas-a-receber', 'baixas', 'b1', 'cancelar'])).not.toBe('')
    expect(exigeConfirmacaoSenha('DELETE', ['contas-a-pagar', 'c1'])).not.toBe('')
    expect(exigeConfirmacaoSenha('DELETE', ['contas-a-receber', 'c1'])).not.toBe('')
    expect(exigeConfirmacaoSenha('POST', ['devolucoes-venda', 'd1', 'receber'])).not.toBe('')
  })

  it('conferência da devolução é da tela Confirmar devolução', () => {
    expect(autorizarRota(vendedor, 'POST', ['devolucoes-venda', 'd1', 'bipar'])).not.toBe('')
    expect(autorizarRota({ ...vendedor, paginas: ['confirmar-devolucao'] }, 'POST', ['devolucoes-venda', 'd1', 'receber'])).toBe('')
  })

  it('não pede no resto', () => {
    expect(exigeConfirmacaoSenha('GET', ['devolucoes-venda'])).toBe('')
    expect(exigeConfirmacaoSenha('POST', ['contas-a-pagar', 'baixas'])).toBe('')
    expect(exigeConfirmacaoSenha('DELETE', ['contas-a-pagar', 'c1', 'anexos', 'a1'])).toBe('')
    expect(exigeConfirmacaoSenha('POST', ['notas-fiscais', 'manual'])).toBe('')
    expect(exigeConfirmacaoSenha('DELETE', ['clientes', 'c1'])).toBe('')
  })
})
