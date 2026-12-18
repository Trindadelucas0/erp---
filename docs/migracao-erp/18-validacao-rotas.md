# Validação das 90 rotas da main2

Build 1.50.12. Navegação no Chromium com autorização administrativa em empresa fictícia, Fastify real, PostgreSQL em esquema isolado de `erp_main2_test` e serviços externos bloqueados. A rota raiz de redirecionamento fica fora do total.

- As 90 páginas retornaram HTTP 200 e passaram em 320, 375, 768 e 1280 px sem rolagem horizontal na página ou erro JavaScript. Tabelas largas mantêm rolagem interna. A navegação usou registros fictícios de orçamentos, pedidos, notas, contagens e requisições para as páginas de detalhe.
- O teste registrou chamadas próprias em 80 rotas. A tabela indica o comportamento observado ao abrir cada rota, inclusive redirecionamentos esperados. Respostas 404 nas páginas públicas correspondem às credenciais deliberadamente inválidas.
- A suíte PostgreSQL exercitou Caixa, devolução, WMS, entrega, retirada, estoque, folhas, benefícios, ponto, admissão, orçamento público, emissão, apuração e relatórios. Há provas separadas de concorrência e isolamento por empresa. A API foi reiniciada nos testes de devolução e contracheques para conferir a persistência.
- As 142 migrations passaram na instalação limpa. A suíte com PostgreSQL teve 1.167 aprovações, o frontend teve 283 e a verificação de tipos passou.
- A rodada 1.50.13 acrescentou um teste de escrita por perfil para Cargos, Jornadas, Funcionários e Feriados. O teste confirmou bloqueio para perfil de leitura, proteção entre empresas, conflito ao excluir cadastro em uso e persistência após reiniciar o Fastify e reconectar o Prisma.
- As operações de gravação e permissões fora dos cenários registrados ainda precisam de roteiro próprio. A autorização real pelo Focus requer uma empresa emitente de homologação.

| Rota | Caminho final se houver redirecionamento | Fastify na navegação |
|---|---|---|
| `/admissao/[token]` | — | `GET /admissoes-rh/publico/convite 404` |
| `/aprovacoes-pendentes` | — | `GET /admissoes-rh/acessos 200`, `GET /admissoes-rh/acessos/papeis 200` |
| `/assinatura/[token]` | — | `GET /clientes/assinatura/{id} 404` |
| `/auditoria` | — | `GET /auditoria 200` |
| `/auditoria-entradas` | — | `GET /focus-nfe/nfe-recebidas 200` |
| `/auditoria-entradas/[id]` | — | `GET /entrada-notas/{id} 200`, `GET /focus-nfe/nfe-recebidas/{id}/xml 200` |
| `/auditoria-entradas/[id]/precificacao` | — | `GET /entrada-notas/{id}/precificacao 200` |
| `/cadastros` | — | `GET /companies 200` |
| `/cfops` | `/configuracoes` | `GET /cfops 200`, `GET /planos-financeiros 200` |
| `/clientes` | — | `GET /clientes 200` |
| `/clientes/aprovacao` | — | `GET /clientes/aguardando-assinatura 200`, `GET /clientes/pendentes 200`, `GET /users 200` |
| `/comprovante-ponto` | — | `GET /ponto/meu/comprovantes 200` |
| `/conciliacao-bancaria` | — | `GET /contas 200`, `GET /planos-financeiros 200` |
| `/configuracoes` | — | `GET /companies 200`, `GET /paginas/vinculaveis 200`, `GET /permissions 200`, `GET /roles 200`, `GET /users 200` |
| `/configuracoes/assinatura` | `/configuracoes` | `GET /zapsign/config 200` |
| `/configuracoes/focus-nfe` | `/configuracoes` | `GET /focus-nfe/config 200`, `GET /focus-nfe/cota 200` |
| `/confirmar-devolucao` | — | `GET /devolucoes-venda/conferencia 200` |
| `/contagens` | — | `GET /contagens/disponiveis 200` |
| `/contagens/[id]` | — | `GET /contagens/{id} 200` |
| `/contas` | `/configuracoes` | `GET /contas 200` |
| `/contas-a-pagar` | — | `GET /contas-a-pagar 200`, `GET /fornecedores 200`, `GET /planos-financeiros 200` |
| `/contas-a-receber` | — | `GET /clientes 200`, `GET /contas-a-receber 200`, `GET /planos-financeiros 200` |
| `/dashboard` | — | `GET /relatorios/dashboard 200` |
| `/devolucoes-venda` | — | `GET /devolucoes-venda 200` |
| `/enderecos-wms` | — | `GET /estrutura-wms 200` |
| `/entrada-notas` | — | `GET /focus-nfe/cota 200`, `GET /focus-nfe/nfe-recebidas 200`, `GET /focus-nfe/recursos-documento 200`, `POST /entrada-notas/vincular-ctes-pendentes 200`, `POST /entrada-notas/vincular-fornecedores-pendentes 200` |
| `/entrada-notas/[id]` | — | `GET /cfops 200`, `GET /entrada-notas/{id} 200`, `GET /focus-nfe/recursos-documento 200`, `GET /planos-financeiros 200` |
| `/entregas` | — | `GET /logistica/entregas 200` |
| `/estoque` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/estrutura-wms` | `/configuracoes` | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/extratos-bancarios` | — | `GET /conciliacao-bancaria/extratos 200` |
| `/fluxo-de-caixa` | — | `GET /contas 200`, `GET /fluxo-de-caixa 200` |
| `/fornecedores` | — | `GET /fornecedores 200` |
| `/funcionarios` | — | `GET /cargos 200`, `GET /funcionarios 200`, `GET /jornadas 200` |
| `/guardar-mercadorias` | — | `GET /requisicoes 200` |
| `/inicio` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/login` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/movimentacoes-financeiras` | — | `GET /contas 200`, `GET /movimentacoes-financeiras 200` |
| `/notas-fiscais/apuracao` | — | `GET /notas-fiscais/apuracao/2026-12 200` |
| `/notas-fiscais/emissao` | — | `GET /notas-fiscais/config 200`, `GET /notas-fiscais/emissao 200`, `GET /notas-fiscais/pedidos 200` |
| `/notas-fiscais/manual` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/orcamento-cliente/[token]` | — | `POST /orcamentos/link-cliente/consulta 404` |
| `/orcamentos` | — | `GET /orcamentos 200` |
| `/orcamentos/[id]` | — | `GET /orcamentos/opcoes-pagamento 200`, `GET /orcamentos/parametros-vendas 200`, `GET /orcamentos/{id} 200` |
| `/orcamentos/novo` | — | `GET /orcamentos/opcoes-pagamento 200`, `GET /orcamentos/parametros-vendas 200`, `GET /orcamentos/proximo-numero 200` |
| `/papeis` | `/configuracoes` | `GET /permissions 200`, `GET /roles 200`, `GET /roles/catalogo-telas 200` |
| `/pedidos-compra` | — | `GET /fornecedores 200`, `GET /pedidos-compra 200` |
| `/pedidos-compra/[id]` | — | `GET /fornecedores 200`, `GET /pedidos-compra/fornecedor/{id}/contexto 200`, `GET /pedidos-compra/{id} 200`, `GET /transportadoras 200` |
| `/pedidos-compra/novo` | — | `GET /fornecedores 200`, `GET /transportadoras 200` |
| `/pedidos-venda` | — | `GET /pedidos-venda 200` |
| `/pedidos-venda/[id]` | — | `GET /pedidos-venda/{id} 200` |
| `/pendencias` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/pessoas/cargos` | — | `GET /cargos 200` |
| `/pessoas/contra-cheques` | — | `GET /folha-rh/contracheques 200` |
| `/pessoas/contratacao` | — | `GET /admissoes-rh 200` |
| `/pessoas/controle-ponto` | — | `GET /ponto/funcionarios 200` |
| `/pessoas/desempenho` | — | `GET /cargos 200`, `GET /desempenho-lancamentos 200`, `GET /funcionarios 200` |
| `/pessoas/feriados` | — | `GET /feriados/2026 200` |
| `/pessoas/ferias` | — | `GET /beneficios-rh/funcionarios 200` |
| `/pessoas/jornadas` | — | `GET /jornadas 200` |
| `/pessoas/salarios` | — | `GET /folha-rh/salarios 200` |
| `/pessoas/vale-transporte` | — | `GET /beneficios-rh/funcionarios 200`, `GET /beneficios-rh/vale/linhas 200` |
| `/planos-financeiros` | `/configuracoes` | `GET /planos-financeiros 200` |
| `/portal-fornecedor` | `/portal-fornecedor/login` | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/portal-fornecedor/login` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/portal-fornecedor/pedido` | `/portal-fornecedor/login` | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/produtos` | — | `GET /fornecedores 200`, `GET /produtos 200` |
| `/receber-pagamento` | — | `GET /receber-pagamento 200`, `GET /receber-pagamento/a-receber 200`, `GET /receber-pagamento/caixa 200` |
| `/receber-pagamento/novo` | `/receber-pagamento` | `GET /receber-pagamento 200`, `GET /receber-pagamento/a-receber 200`, `GET /receber-pagamento/caixa 200` |
| `/receber-pagamento/totem` | — | `GET /receber-pagamento/opcoes-totem 200` |
| `/relatorios-financeiros` | — | `GET /contas 200` |
| `/relatorios/comissao` | — | `GET /relatorios/comissao 200` |
| `/relatorios/dre` | — | `GET /relatorios/dre 200` |
| `/relatorios/estoque` | — | `GET /relatorios/estoque 200` |
| `/relatorios/vendas` | — | `GET /relatorios/vendas 200` |
| `/requisicoes` | — | `GET /requisicoes 200` |
| `/requisicoes/[id]` | — | `GET /produtos 200`, `GET /requisicoes/operadores 200`, `GET /requisicoes/{id} 200` |
| `/requisicoes/[id]/executar` | `/separacao/{id}` | `GET /requisicoes/{id} 200` |
| `/requisicoes/nova` | — | `GET /requisicoes/operadores 200` |
| `/saldos-endereco` | — | `GET /estoque-enderecos 200`, `GET /estoque-enderecos/movimentos 200` |
| `/separacao` | — | `GET /requisicoes 200` |
| `/separacao/[id]` | — | `GET /requisicoes/{id} 200` |
| `/separacao/conferencia` | — | `GET /missoes-wms/conferencia 200` |
| `/separacao/indicadores` | — | `GET /missoes-wms/indicadores 200` |
| `/separacao/missao` | — | `GET /missoes-wms/missao 200` |
| `/sugestao-compras` | — | `GET /companies 200`, `GET /configuracoes-compras/acompanhamento 200`, `GET /fornecedores 200`, `GET /sugestao-compras/produtos 200` |
| `/terminal-ponto` | — | `GET /ponto/meu/terminal 200` |
| `/totem-retirada` | — | Sessão, navegação ou formulário sem consulta própria na abertura |
| `/transportadoras` | — | `GET /tipos-veiculo 200`, `GET /transportadoras 200` |
| `/users` | `/configuracoes` | `GET /companies 200`, `GET /paginas/vinculaveis 200`, `GET /permissions 200`, `GET /roles 200`, `GET /users 200` |
