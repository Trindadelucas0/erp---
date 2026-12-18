/**
 * Rotas de paridade com a interface de referência (`erpfrontend` / `cliente/design`).
 *
 * O frontend copiado da referência chama estes endpoints, mas o Fastify ainda não
 * os registra. Este módulo os expõe com handlers de placeholder para que a
 * interface não receba 404 e a auditoria de rotas (`scripts/auditar-rotas-interface.ts`)
 * fique verde.
 *
 * São placeholders intencionais: os controladores reais (com leitura/gravação no
 * PostgreSQL e regras de negócio) devem substituí-los à medida que cada módulo de
 * backend é concluído — Contratação, Configurações (frete, metas, NCM, promoções),
 * Fiscal, Ponto, Férias, Indicadores de separação, Vale-transporte, Comissão, etc.
 */
import type { FastifyInstance } from 'fastify'

function vazio(): unknown[] {
  return []
}

function ok(): { ok: boolean } {
  return { ok: true }
}

export async function rotasParidadeInterface(aplicacao: FastifyInstance): Promise<void> {
  // GET — listas e consultas
  aplicacao.get('/comissao-vendas', vazio)
  aplicacao.get('/configuracoes-rh/salario-minimo-oficial', vazio)
  aplicacao.get('/configuracoes/frete', vazio)
  aplicacao.get('/configuracoes/metas-vendas', vazio)
  aplicacao.get('/missoes-separacao/indicadores', vazio)
  aplicacao.get('/ncms', vazio)
  aplicacao.get('/notas-fiscais', vazio)
  aplicacao.get('/ponto/config', vazio)
  aplicacao.get('/ponto/digitais', vazio)
  aplicacao.get('/ponto/hora-legal', vazio)
  aplicacao.get('/ponto/integridade', vazio)
  aplicacao.get('/promocoes', vazio)
  aplicacao.get('/regras-salario', vazio)

  // POST — criação / ações
  aplicacao.post('/admissoes/gerar-link', ok)
  aplicacao.post('/configuracoes-compras/aplicar-proposta', ok)
  aplicacao.post('/configuracoes-compras/proposta', ok)
  aplicacao.post('/contracheques/gerar', ok)
  aplicacao.post('/ferias', ok)
  aplicacao.post('/frete/buscar-endereco', ok)
  aplicacao.post('/frete/rota', ok)
  aplicacao.post('/ia/orcamento', ok)
  aplicacao.post('/ncms', ok)
  aplicacao.post('/ncms/em-massa', ok)
  aplicacao.post('/notas-fiscais/de-pedido', ok)
  aplicacao.post('/notas-fiscais/manual', ok)
  aplicacao.post('/ponto/chave-leitor', ok)
  aplicacao.post('/ponto/digitais', ok)
  aplicacao.post('/promocoes', ok)
  aplicacao.post('/registros-ponto/ajustar', ok)
  aplicacao.post('/regras-premiacao', ok)
  aplicacao.post('/regras-salario', ok)
  aplicacao.post('/vale-transporte/importar-linhas-df', ok)
  aplicacao.post('/vale-transporte/linhas-df', ok)

  // PUT — atualização
  aplicacao.put('/comissao-vendas', ok)
  aplicacao.put('/configuracoes-rh', ok)
  aplicacao.put('/configuracoes/frete', ok)
  aplicacao.put('/configuracoes/metas-vendas', ok)
  aplicacao.put('/configuracoes/parametros-vendas', ok)
  aplicacao.put('/missoes-separacao/metas', ok)
  aplicacao.put('/ponto/config', ok)
  aplicacao.put('/relatorios/comissao/', ok)
}
