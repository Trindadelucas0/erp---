import { describe, expect, it } from 'vitest'
import { autorizarRota, type PerfilAutorizacao } from '@/lib/autorizacao'
import { ITENS_DIVIDIDOS, itensDaTela, telaDoCatalogo } from '@/lib/liberacoes'
import { detalhadoDasPermitidas, normalizarPermitidas } from '@/lib/permissoes'
import { ligarItensDivididos } from '@/lib/servidor/acessos'
import type { Banco } from '@/lib/servidor/banco-json'

const perfil = (permitidas: string[]): PerfilAutorizacao => ({ ehAdmin: false, ...detalhadoDasPermitidas(permitidas) })

/** Todos os itens da tela ligados (ver + ações + detalhes), menos os de `menos`. */
function tudo(telas: string[], menos: string[] = []): string[] {
  const lista: string[] = []
  for (const chave of telas) {
    const tela = telaDoCatalogo(chave)!
    lista.push(`${chave}/ver`, ...itensDaTela(tela).map((i) => `${chave}/${i}`))
  }
  return normalizarPermitidas(lista.filter((c) => !menos.includes(c)))
}

describe('permissões divididas', () => {
  it('todo item dividido existe no catálogo e vem de uma chave que existe', () => {
    // Item aposentado saiu do catálogo: só serve de passo intermediário na migração.
    const aposentados = new Set(ITENS_DIVIDIDOS.filter((d) => d.aposentado).map((d) => `${d.tela}/${d.item}`))
    for (const d of ITENS_DIVIDIDOS) {
      const tela = telaDoCatalogo(d.tela)
      expect(tela, d.tela).toBeTruthy()
      expect(itensDaTela(tela!).includes(d.item), `${d.tela}/${d.item}`).toBe(!d.aposentado)
      for (const k of d.de) {
        const [t, i] = k.split('/')
        expect(i === 'ver' || aposentados.has(k) || itensDaTela(telaDoCatalogo(t)!).includes(i), k).toBe(true)
      }
    }
  })

  it('todo item do Controle de ponto além do "Alterar" e do que já existia nasce de uma divisão', () => {
    const divididos = new Set(ITENS_DIVIDIDOS.filter((d) => d.tela === 'controle-ponto' && !d.aposentado).map((d) => d.item))
    for (const item of itensDaTela(telaDoCatalogo('controle-ponto')!)) {
      if (item !== 'edit') expect(divididos.has(item), item).toBe(true)
    }
  })

  it('Controle de ponto, rodada 2: quem já passou pela rodada 1 ganha só o que corresponde ao que tinha', () => {
    const cargo = (permitidas: string[]) => ({ id: permitidas.join(), nome: 'x', acesso: { administrador: false, permitidas } })
    const banco = {
      versaoItensDivididos: 1,
      cargos: [
        cargo(['controle-ponto/ver']),
        cargo(['controle-ponto/ver', 'controle-ponto/edit', 'controle-ponto/ajustar']),
        cargo(['controle-ponto/ver', 'controle-ponto/edit', 'controle-ponto/relogio']),
        // O Administrador tinha tirado "transmitir" depois da rodada 1: a rodada 2 não devolve.
        cargo(['emissao-nf/ver', 'emissao-nf/edit', 'emissao-nf/gerar']),
      ],
      funcionarios: [
        { id: 'p1', acesso: { excecoes: [{ id: 'e1', tipo: 'conceder', tela: 'controle-ponto', itens: ['ver', 'edit', 'relogio'], motivo: 'x', validaAte: null, criadaEm: '', criadaPor: '' }] } },
      ],
    } as unknown as Banco
    expect(ligarItensDivididos(banco)).toBe(true)
    const [consulta, gestor, relogio, notas] = (banco.cargos as { acesso: { permitidas: string[] } }[]).map((c) => c.acesso.permitidas)
    const p = (i: string) => `controle-ponto/${i}`
    expect(consulta.sort()).toEqual(['ver', 'comprovantes', 'celular-local', 'integridade'].map(p).sort())
    expect(gestor).toEqual(expect.arrayContaining(['ajustar', 'abonar', 'celular-link', 'celular-remover', 'comprovantes'].map(p)))
    for (const i of ['digitais-cadastrar', 'digitais-excluir', 'config-empregador', 'config-marcacao', 'config-local', 'leitor']) {
      expect(gestor, i).not.toContain(p(i))
      expect(relogio, i).toContain(p(i))
    }
    expect(relogio).not.toContain(p('ajustar'))
    expect(relogio).not.toContain(p('abonar'))
    expect(relogio).not.toContain(p('relogio'))
    expect(notas).toEqual(['emissao-nf/ver', 'emissao-nf/edit', 'emissao-nf/gerar'])
    const excecao = (banco.funcionarios as { acesso: { excecoes: { itens: string[] }[] } }[])[0].acesso.excecoes[0]
    expect(excecao.itens).toEqual(expect.arrayContaining(['digitais-cadastrar', 'leitor', 'celular-link', 'integridade']))
    expect(excecao.itens).not.toContain('abonar')
    expect(ligarItensDivididos(banco)).toBe(false)
  })

  it('Controle de ponto: banco que nunca passou por nenhuma rodada mantém tudo o que o "Alterar" dava', () => {
    const banco = { cargos: [{ id: 'c1', nome: 'RH', acesso: { administrador: false, permitidas: ['controle-ponto/ver', 'controle-ponto/edit'] } }], funcionarios: [] } as unknown as Banco
    ligarItensDivididos(banco)
    const permitidas = (banco.cargos as { acesso: { permitidas: string[] } }[])[0].acesso.permitidas
    expect(permitidas.sort()).toEqual(tudo(['controle-ponto']).sort())
  })

  it('Controle de ponto: cada rota pede o seu item', () => {
    const sem = (...itens: string[]) => perfil(tudo(['controle-ponto'], itens.map((i) => `controle-ponto/${i}`)))
    expect(autorizarRota(sem('digitais-excluir'), 'DELETE', ['ponto', 'digitais', 'f1'])).toMatch(/excluir digitais/)
    expect(autorizarRota(sem('digitais-excluir'), 'POST', ['ponto', 'digitais'])).toBe('')
    expect(autorizarRota(sem('digitais-cadastrar'), 'POST', ['ponto', 'digitais'])).toMatch(/cadastrar a digital/)
    expect(autorizarRota(sem('digitais-cadastrar'), 'GET', ['ponto', 'digitais'])).toBe('')
    expect(autorizarRota(sem('celular-link'), 'POST', ['ponto', 'celulares', 'ativacoes'])).toMatch(/link de ativação/)
    expect(autorizarRota(sem('celular-link'), 'DELETE', ['ponto', 'celulares', 'ativacoes', 'a1'])).toMatch(/link de ativação/)
    expect(autorizarRota(sem('celular-link'), 'DELETE', ['ponto', 'celulares', 'ap1'])).toBe('')
    expect(autorizarRota(sem('celular-remover'), 'DELETE', ['ponto', 'celulares', 'ap1'])).toMatch(/remover aparelho/)
    expect(autorizarRota(sem('leitor'), 'POST', ['ponto', 'chave-leitor'])).toMatch(/chave do leitor/)
    expect(autorizarRota(sem('leitor'), 'GET', ['ponto', 'programa-leitor'])).toMatch(/chave do leitor/)
    expect(autorizarRota(sem('integridade'), 'GET', ['ponto', 'integridade'])).toMatch(/integridade/)
    expect(autorizarRota(sem('integridade'), 'GET', ['ponto', 'hora-legal'])).toMatch(/integridade/)
    expect(autorizarRota(sem('comprovantes'), 'GET', ['ponto', 'comprovantes', '12'])).toMatch(/comprovante/)
    expect(autorizarRota(sem('comprovantes'), 'GET', ['meu-ponto', 'comprovantes', '12'])).toBe('')
    expect(autorizarRota(sem('comprovantes'), 'GET', ['ponto', 'marcacoes'])).toBe('')
    // Configuração e ajuste: a rota confere por grupo de campos e pelo que muda (testes em lib/servidor).
    expect(autorizarRota(sem('config-local'), 'PUT', ['ponto', 'config'])).toBe('')
    expect(autorizarRota(sem('abonar'), 'POST', ['registros-ponto', 'ajustar'])).toBe('')
    // Só consulta: nada grava.
    const consulta = perfil(['controle-ponto/ver'])
    expect(autorizarRota(consulta, 'PUT', ['ponto', 'config'])).toMatch(/só para consulta/)
    expect(autorizarRota(consulta, 'POST', ['registros-ponto', 'ajustar'])).toMatch(/só para consulta/)
    expect(autorizarRota(consulta, 'GET', ['ponto', 'integridade'])).toMatch(/integridade/)
  })

  it('migração: quem já tinha o "Alterar" ganha os itens novos; quem não tinha, não', () => {
    const banco = {
      cargos: [
        { id: 'c1', nome: 'RH', acesso: { administrador: false, permitidas: ['salarios/ver', 'salarios/edit', 'contratacao/ver'] } },
        { id: 'c2', nome: 'Consulta', acesso: { administrador: false, permitidas: ['salarios/ver'] } },
      ],
      funcionarios: [
        {
          id: 'p1',
          nome: 'Ana',
          acesso: {
            excecoes: [{ id: 'e1', tipo: 'conceder', tela: 'contra-cheques', itens: ['ver', 'edit'], motivo: 'x', validaAte: null, criadaEm: '', criadaPor: '' }],
          },
        },
      ],
    } as unknown as Banco
    expect(ligarItensDivididos(banco)).toBe(true)
    const [rh, consulta] = banco.cargos as { acesso: { permitidas: string[] } }[]
    expect(rh.acesso.permitidas).toEqual(expect.arrayContaining(['salarios/regras-salario', 'salarios/comissao', 'salarios/premiacao', 'salarios/config-rh', 'contratacao/documentos']))
    expect(rh.acesso.permitidas).not.toContain('contratacao/aprovar')
    expect(consulta.acesso.permitidas).toEqual(['salarios/ver'])
    const excecao = (banco.funcionarios as { acesso: { excecoes: { itens: string[] }[] } }[])[0].acesso.excecoes[0]
    expect(excecao.itens).toEqual(expect.arrayContaining(['gerar', 'fechar', 'reabrir']))
    // Roda uma vez só.
    expect(ligarItensDivididos(banco)).toBe(false)
  })

  it('Configurações: cada aba tem o seu item; Integrações só o Administrador', () => {
    const p = perfil(tudo(['configuracoes'], ['configuracoes/area-vendas']))
    expect(autorizarRota(p, 'PUT', ['configuracoes', 'parametros-vendas'])).toMatch(/Aba Vendas/)
    expect(autorizarRota(p, 'POST', ['promocoes'])).toMatch(/Aba Vendas/)
    expect(autorizarRota(p, 'PUT', ['configuracoes', 'frete'])).toBe('')
    expect(autorizarRota(p, 'PUT', ['configuracoes', 'tef'])).toMatch(/só o Administrador/)
    expect(autorizarRota(p, 'PUT', ['focus-nfe', 'config'])).toMatch(/só o Administrador/)
    expect(autorizarRota({ ...p, ehAdmin: true }, 'PUT', ['configuracoes', 'tef'])).toBe('')
  })

  it('Notas e Entrada de notas', () => {
    const p = perfil(tudo(['emissao-nf', 'entrada-notas'], ['emissao-nf/transmitir', 'entrada-notas/dar-entrada']))
    expect(autorizarRota(p, 'POST', ['notas-fiscais', 'de-pedido'])).toBe('')
    expect(autorizarRota(p, 'POST', ['notas-fiscais', 'nf-1', 'transmitir'])).toMatch(/Transmitir/)
    // Cada gravação de nota é da sua tela: Apuração e Nota manual não transmitem nem cancelam.
    const soApuracao = perfil(tudo(['apuracao-impostos']))
    const soManual = perfil(tudo(['nota-manual']))
    for (const acao of ['transmitir', 'cancelar']) {
      expect(autorizarRota(soApuracao, 'POST', ['notas-fiscais', 'nf-1', acao])).toMatch(/Emissão de nota fiscal/)
      expect(autorizarRota(soManual, 'POST', ['notas-fiscais', 'nf-1', acao])).toMatch(/Emissão de nota fiscal/)
    }
    expect(autorizarRota(soApuracao, 'PUT', ['notas-fiscais', 'config'])).not.toBe('')
    expect(autorizarRota(soApuracao, 'POST', ['notas-fiscais', 'manual'])).toMatch(/nota manual/)
    expect(autorizarRota(soApuracao, 'PUT', ['notas-fiscais', 'apuracao', '2026-12'])).toBe('')
    expect(autorizarRota(soApuracao, 'GET', ['notas-fiscais'])).toBe('')
    expect(autorizarRota(soManual, 'POST', ['notas-fiscais', 'manual'])).toBe('')
    expect(autorizarRota(soManual, 'POST', ['notas-fiscais', 'nf-1', 'consultar'])).toBe('')
    expect(autorizarRota(perfil(tudo(['nota-manual'], ['nota-manual/edit'])), 'POST', ['notas-fiscais', 'manual'])).toMatch(/só para consulta/)
    expect(autorizarRota(p, 'POST', ['entrada-notas', 'r1', 'lancar'], {})).toBe('')
    expect(autorizarRota(p, 'POST', ['entrada-notas', 'r1', 'lancar'], { modo: 'consolidar' })).toMatch(/Dar entrada/)
    // Concluir a nota gera contas a pagar, mesmo sem estoque; preparar a nota, não.
    for (const acao of ['baixar-contagem', 'confirmar-recebimento', 'ja-recebida']) expect(autorizarRota(p, 'POST', ['entrada-notas', 'r1', acao])).toMatch(/Dar entrada/)
    for (const rota of [['destinos'], ['r1', 'definir-destino'], ['r1', 'confirmar-pagamento']]) expect(autorizarRota(p, 'POST', ['entrada-notas', ...rota])).toBe('')
    // Cadastrar pela nota pede a permissão do cadastro.
    const comCadastros = perfil(tudo(['entrada-notas', 'fornecedores', 'produtos']))
    for (const rota of [['cadastrar-fornecedores'], ['r1', 'criar-produto']]) {
      expect(autorizarRota(p, 'POST', ['entrada-notas', ...rota])).not.toBe('')
      expect(autorizarRota(comCadastros, 'POST', ['entrada-notas', ...rota])).toBe('')
    }
  })

  it('Requisições: executar fica liberado para quem tem Separação', () => {
    const semExecutar = tudo(['requisicoes'], ['requisicoes/executar'])
    expect(autorizarRota(perfil(semExecutar), 'POST', ['requisicoes', 'r1', 'concluir'])).toMatch(/Executar/)
    expect(autorizarRota(perfil(semExecutar), 'POST', ['requisicoes'])).toBe('')
    expect(autorizarRota(perfil([...semExecutar, ...tudo(['separacao'])]), 'POST', ['requisicoes', 'r1', 'concluir'])).toBe('')
  })

  it('Pessoas: documentos, exportar ponto, contracheque e salários', () => {
    const p = perfil(
      tudo(['contratacao', 'controle-ponto', 'contra-cheques', 'salarios'], ['contratacao/documentos', 'controle-ponto/exportar', 'contra-cheques/reabrir', 'salarios/comissao'])
    )
    expect(autorizarRota(p, 'GET', ['admissoes', 'a1', 'arquivos', 'f1'])).toMatch(/documentos/)
    expect(autorizarRota(p, 'GET', ['admissoes'])).toBe('')
    expect(autorizarRota(p, 'GET', ['ponto', 'afd'])).toMatch(/AFD/)
    expect(autorizarRota(p, 'POST', ['contracheques', 'c1', 'fechar'])).toBe('')
    expect(autorizarRota(p, 'POST', ['contracheques', 'c1', 'reabrir'])).toMatch(/Reabrir/)
    expect(autorizarRota(p, 'PUT', ['regras-comissao', 'x'])).toMatch(/Comissão/)
    expect(autorizarRota(p, 'PUT', ['regras-salario', 'x'])).toBe('')
  })

  it('Conciliação bancária: gravar pede a tela e o item', () => {
    const financeiro = tudo(['contas-a-pagar'])
    expect(autorizarRota(perfil(financeiro), 'POST', ['conciliacao-bancaria', 'conciliacoes'])).toMatch(/Conciliação bancária/)
    const comTela = perfil([...financeiro, ...tudo(['conciliacao-bancaria'], ['conciliacao-bancaria/desfazer'])])
    expect(autorizarRota(comTela, 'POST', ['conciliacao-bancaria', 'conciliacoes'])).toBe('')
    expect(autorizarRota(comTela, 'POST', ['conciliacao-bancaria', 'conciliacoes', 'c1', 'desvincular'])).toMatch(/Desfazer/)
    // O item marcado basta: cargo só com a tela Conciliação concilia e exclui extrato, sem "Editar"/"Excluir" de outra tela.
    const soConciliacao = perfil(['conciliacao-bancaria/ver', 'conciliacao-bancaria/conciliar', 'conciliacao-bancaria/importar-extrato'])
    expect(autorizarRota(soConciliacao, 'POST', ['conciliacao-bancaria', 'conciliacoes'])).toBe('')
    expect(autorizarRota(soConciliacao, 'DELETE', ['conciliacao-bancaria', 'extratos', 'e1'])).toBe('')
    expect(autorizarRota(soConciliacao, 'POST', ['conciliacao-bancaria', 'lancamentos'])).toMatch(/Lançar movimento/)
  })

  it('Entregas e Confirmar devolução', () => {
    const p = perfil(tudo(['entregas', 'confirmar-devolucao'], ['entregas/saida', 'confirmar-devolucao/baixa']))
    expect(autorizarRota(p, 'POST', ['pedidos-venda', 'pv1', 'saida-estoque'])).toMatch(/saída do estoque/)
    expect(autorizarRota(p, 'POST', ['logistica', 'pedidos', 'pv1', 'entregue'])).toBe('')
    expect(autorizarRota(p, 'POST', ['devolucoes-venda', 'd1', 'bipar'])).toBe('')
    expect(autorizarRota(p, 'POST', ['devolucoes-venda', 'd1', 'receber'])).toMatch(/Dar baixa/)
  })
})
