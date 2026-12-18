# Checklist central inicial

Uma unidade só será marcada **INTEGRADO NA MAIN2** após implementação completa, revisão, testes aplicáveis, documentação, plano de reversão e testes pós-merge. `N/A` exige justificativa. A contagem de rotas não é progresso funcional.

| ID | Unidade candidata | Dependências principais a verificar | Frontend | API/serviço | Banco | Testes | Documentação | Merge |
|---|---|---|---|---|---|---|---|---|
| MIG-001 | Fundação de ambiente e banco isolado | Configuração atual, infraestrutura e migrations | N/A | EM DESENVOLVIMENTO | EM TESTES | EM TESTES | EM ANÁLISE | PENDENTE |
| MIG-041 | Cópia visual integral do frontend `4cc8780` | Adaptar contratos ao Fastify, persistência e permissões | COPIADO; TOTEM, DASHBOARD, VENDAS E ENTREGAS LIGADOS | 41 URLs LITERAIS PENDENTES; CONTRATOS DINÂMICOS A CONFERIR | MIGRATION 146 CONTA PIX EM erp_main2 E erp_main2_test; PARIDADE PENDENTE | TESTES DIRECIONADOS E BUILD; DEMAIS TELAS PENDENTES | EM ATUALIZAÇÃO | CÓPIA NA MAIN2; FUNCIONALIDADE NÃO INTEGRADA |
| MIG-002 | Acessos, pessoas e permissões compartilhadas | Papéis, usuários, empresas e sessão atuais | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-003 | Cadastros e configuração de compras | Produtos, fornecedores, estoque e pedidos | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-003A | Clientes: e-mail opcional | Cliente, contatos, aprovação e assinatura existentes | INTEGRADO | INTEGRADO | EXISTENTE (PessoaContato, sem migration) | UNITÁRIOS, ROTA HTTP E POSTGRES ISOLADO APROVADOS APÓS MERGE | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-003B | Configurações → Compras: limites e metas manuais, acompanhamento e aprovação | Pedidos de compra, produtos, fornecedores e vendas | INTEGRADO | INTEGRADO | MIGRATION 113 EM erp_main2 E erp_main2_test | 13 DIRECIONADOS, BUILD E ISOLAMENTO POSTGRES APROVADOS APÓS MERGE | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-003C | Produtos: parâmetros de reposição | Estoque, produtos e Sugestão de compras | INTEGRADO | INTEGRADO | MIGRATION 114 EM erp_main2 E erp_main2_test | 45 DIRECIONADOS PÓS-MERGE, BUILD E POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-011A | Pessoas → Jornadas: cadastro base | Permissões Pessoas; futuro vínculo com Funcionários e Ponto | INTEGRADO | INTEGRADO | MIGRATION 115 EM erp_main2 | 3 TESTES DE REGRA, TYPESCRIPT, BUILD E GRAVAÇÃO POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-008A | Pessoas → Cargos: cadastro base | Permissões Pessoas; futuro vínculo com Funcionários, Desempenho e Salários | INTEGRADO | INTEGRADO | MIGRATIONS 116 E 117 EM erp_main2 | 3 TESTES DE REGRA, TYPESCRIPT, BUILD E CRUD/ISOLAMENTO POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-008B | Cadastros → Funcionários: cadastro base | Pessoa por CPF, Cargo e Jornada | INTEGRADO | INTEGRADO | MIGRATION 118 EM erp_main2 | 3 TESTES DE REGRA, TYPESCRIPT, BUILD E CRUD/ISOLAMENTO POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-008C | Pessoas → Desempenho: métricas manuais | Cargos, Funcionários; ponto automático futuro | INTEGRADO | INTEGRADO | MIGRATION 119 EM erp_main2 | 4 TESTES DE CÁLCULO/VALIDAÇÃO, TYPESCRIPT, BUILD E CRUD/ISOLAMENTO POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-008D | Pessoas → Feriados: calendário da empresa | Futura apuração de ponto e benefícios | INTEGRADO | INTEGRADO | MIGRATION 120 EM erp_main2 | 6 TESTES DE REGRA, TYPESCRIPT, BUILD E CRUD/ISOLAMENTO POSTGRES APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-008E | Pessoas → Contratação, Admissão e Aprovações pendentes | Cargo, Jornada, Pessoa, Funcionário, Usuário e Papel | FLUXO DE ADMISSÃO E ACESSO | FASTIFY COM PERMISSÕES | MIGRATION 127 ADITIVA | API E POSTGRES DE TESTE | ATUALIZADA | PARIDADE PENDENTE |
| MIG-008F | Pessoas → Controle de ponto, Terminal e Comprovantes | Funcionário, login, Jornadas e Feriados | MARCAÇÃO E AJUSTE | FASTIFY COM PERMISSÕES E OWNERSHIP | MIGRATION 128 ADITIVA | POSTGRES DE TESTE | ATUALIZADA | PARIDADE PENDENTE |
| MIG-008G | Pessoas → Férias e Vale-transporte | Funcionário, calendário, usuário e permissões | PROGRAMAÇÃO E TRAJETOS | FASTIFY COM PERMISSÕES E OWNERSHIP | MIGRATION 129 ADITIVA | POSTGRES DE TESTE | ATUALIZADA | PARIDADE PENDENTE |
| MIG-004A | Sugestão de compras: cálculo e rascunho | MIG-003 e histórico persistido | INTEGRADO | INTEGRADO | MODELOS EXISTENTES | 14 TESTES DA ORIGEM, BUILD, CONSULTA POSTGRES E RASCUNHO TEMPORÁRIO APROVADOS; 17 TESTES DIRECIONADOS PÓS-MERGE | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-004B | Abatimento de devoluções na sugestão | MIG-006 Devoluções | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-005 | Vendas, condições e logística | Orçamentos, pedidos, estoque e caixa | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-005A | Configurações → Vendas: cliente sem cadastro em Orçamentos | Parametrização por empresa | INTEGRADO | INTEGRADO | MIGRATION 121 EM erp_main2 E erp_main2_test | 26 TESTES DIRECIONADOS, INCLUINDO POSTGRES | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-005B | Link do cliente | Orçamento salvo, permissão de edição e empresa ativa | INTEGRADO | INTEGRADO | MIGRATION 122 ADITIVA | BUILD E TESTE DE CONSULTA, EXPIRAÇÃO, REVOGAÇÃO E ISOLAMENTO NO POSTGRES DE TESTE | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-005C | Saldo por endereço e lote com ajuste manual | Estoque físico, produtos e cadastro WMS | INTEGRADO | INTEGRADO | MIGRATION 123 ADITIVA | BUILD E TESTES DE CONCORRÊNCIA, ISOLAMENTO E RECONCILIAÇÃO | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-005D | Entregas e Totem de retirada | Pagamento, separação atual e permissões específicas | FLUXO BASE LIGADO; TODAS AS PÁGINAS DA FILA | EXPEDIÇÃO E RETIRADA NO FASTIFY; SEM EMISSÃO FISCAL NA SAÍDA | MIGRATIONS 124 E 125 ADITIVAS | BUILD E TESTES ANTERIORES; NOVO CONTRATO POSTGRES NÃO RODOU NESTA CHECAGEM | ATUALIZADA | FLUXO BASE NA MAIN2; PARIDADE PENDENTE |
| MIG-005E | Minha missão, Conferência de separação e Indicadores | Venda paga, saldo endereçado, expedição | FLUXO BASE | FASTIFY COM PERMISSÕES | MIGRATION 126 ADITIVA | API E POSTGRES DE TESTE | ATUALIZADA | PARIDADE PENDENTE |
| MIG-006 | Devoluções | MIG-005, fiscal e financeiro | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-006A | Devoluções expedidas e abatimento na sugestão | Venda paga e expedida, estoque, endereço e reembolso | SOLICITAR E CONFERIR | FASTIFY E PERMISSÕES | MIGRATION 131 ADITIVA | API E POSTGRES DE TESTE | ATUALIZADA | PARIDADE PENDENTE |
| MIG-007 | Fiscal e NCM | Regras fiscais, notas e integração Focus existentes | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-007A | Emissão, Nota fiscal manual e Apuração | Pedido pago, CFOP, empresa e integração Focus | RASCUNHO, XML E ESCRITURAÇÃO | FASTIFY COM PERMISSÕES E ENVIO RESTRITO A HOMOLOGAÇÃO | MIGRATION 130 ADITIVA | POSTGRES DE TESTE | ATUALIZADA | HOMOLOGAÇÃO E PARIDADE PENDENTES |
| MIG-008 | RH, contratação, ponto e benefícios | MIG-002, integrações externas e regras trabalhistas | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-009 | Comissões e metas | MIG-005 e MIG-008 | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-010 | Dashboard e relatórios | Dados consolidados das unidades anteriores | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE | PENDENTE |
| MIG-010A | Relatórios → Estoque | Produto, EstoqueSaldo, PedidoVenda e permissões | INTEGRADO | INTEGRADO | EXISTENTE (sem migration) | CÁLCULO, ROTA, BUILD E POSTGRES ISOLADO APROVADOS | ATUALIZADA | INTEGRADO NA MAIN2 |
| MIG-010B | Relatórios → DRE | Planos, títulos, baixas e pedidos de venda | INTEGRADO | INTEGRADO | TABELAS EXISTENTES | BUILD E TESTE POSTGRES DE COMPETÊNCIA, CAIXA E ISOLAMENTO | ATUALIZADA | INTEGRADO NA MAIN2 |

IDs e agrupamentos são candidatos técnicos. A comparação de regras pode dividir uma unidade antes de abrir sua branch. Não iniciar migração visual antes de verificar os contratos e dependências correspondentes.

MIG-003A reutiliza a tabela `PessoaContato`; a gravação de cliente sem e-mail foi testada em `erp_main2_test`, com limpeza ao final. A reversão do código é o revert do merge da unidade na `main2`; não há migration a desfazer nem dados reais importados.

MIG-003B não inclui o cálculo automático de proposta de limites da origem. Esse fluxo depende de histórico e permanece pendente em MIG-004. A nova tabela é aditiva; para reverter o código, remover o merge, mantendo a tabela para preservar dados já cadastrados.

MIG-001: a restauração de uma cópia do ERP local em `erp_main2` foi concluída e validada; o banco anterior foi preservado para reversão. Restam credencial exclusiva, validação integral dos serviços e homologação antes de marcar a unidade integrada. Esta cópia não altera a situação das 18 telas novas.

**MIG-010C.** Rotas Dashboard, Vendas e Comissão ligadas à empresa ativa, com regra de comissão relacional e auditada. Paridade dos indicadores e faixas de comissão na unidade MIG-010.

**MIG-008H.** Salários e Contracheques disponíveis com lançamento conferido, cálculo do líquido, liberação e impressão. Automatização da folha e paridade das regras da origem pendentes.

**Recorte 1.51.13–1.51.16 na `main2`.** As páginas úteis de Pendências, Contratação/Admissão, Salários/Contracheques e Fiscal passaram a usar os contratos Fastify reais. TypeScript e verificação sem banco JSON passaram. MIG-008E e MIG-007A permanecem com paridade e homologação pendentes; não houve transmissão Focus nem teste de ponta a ponta com dados reais nesta etapa. A reversão do recorte é pelos merges de cada branch, sem migration nova.

**MIG-005F.** Turno e divisão em até três meios (dinheiro, Pix e cartões), títulos e separação na transação. Paridade do crédito do cliente e emissão de boleto seguem na MIG-005.

**MIG-010D.** Faixas progressivas por vendedor e competência disponíveis. As regras fixas permanecem compatíveis.

**MIG-005G.** Convocação de uma venda por oferta com aceite, recusa e expiração. Formação de lotes e leitura por embalagem continuam na MIG-005.

**MIG-007B.** Meios do Caixa e troco copiados para o rascunho da NF-e. Transmissão real em homologação permanece pendente.

**MIG-005H.** Leitura por embalagem master conectada ao cadastro de Produtos em Minha missão e Conferência.

**MIG-006B.** A devolução pode conceder crédito para a compra seguinte, com saldo e compensação no PostgreSQL.

**MIG-005I.** Lote iniciado pelo operador, com reserva atômica e caixa numerada por pedido.

**MIG-008I.** Geração de rascunho mensal regular para revisão, com tabelas fiscais de 2026. As regras de casos especiais seguem pendentes.

**MIG-005J.** O coletor permite ofertas agrupadas para até três pedidos pequenos, com aceite e recusa em conjunto.

**MIG-006C.** A devolução de venda paga com crédito calcula a restituição proporcional e recompõe os títulos de origem. A migration 141 acrescenta o vínculo entre devolução e crédito utilizado.

**MIG-008J.** A folha mensal gera rascunho para admissão parcial, faltas, horas extras, adicional de risco e férias com informações conferidas pelo RH. O rascunho de rescisão registra motivo, aviso, férias indenizadas e verbas proporcionais separadamente.

**MIG-007C.** O contrato de transmissão do Focus foi testado localmente com timeout, consulta, reenvio, rejeição e autorização. A transmissão real depende de uma empresa de homologação ativa.

**MIG-008K.** Permissões de Pessoas registradas pela migration 143. Teste de Cargos, Jornadas, Funcionários e Feriados cobre escrita autorizada, leitura restrita, isolamento entre empresas, cadastro em uso e persistência após reiniciar a API.
