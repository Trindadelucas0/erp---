# Cobertura das telas do cliente na main2

O recorte inicial de 07/12/2026 comparou `cliente/design` em `519979d` com a `main2`. A referência atual desta migração é `4cc8780`: as 92 páginas da origem estão presentes na `main2`, e a rota exclusiva `/relatorios-financeiros` foi retirada. Ter a página não comprova que suas ações estejam ligadas à API. As 33 rotas novas do recorte inicial estão no [guia de navegação](03-inventario-comparativo.md#telas-novas-em-relação-à-branch-main). A tabela abaixo registra diferenças de uso.

## Recorte completo desta rodada

Esta rodada não se limita ao commit `519979d`. Ela cobre o estado completo da origem nesse commit: todos os commits anteriores, os 27 commits de `d9c48cb..519979d`, as 26 rotas ausentes e as diferenças das rotas já compartilhadas. O delta novo concentra alterações em Orçamentos/Vendas, Recebimento, Separação WMS, NF-e, Produtos, Funcionários/Cargos e permissões.

## 18 telas novas informadas pelo cliente

| Tela | Estado na main2 | Dependência funcional principal |
| --- | --- | --- |
| Dashboard | Grupos visuais e indicadores da referência ligados ao Fastify quando há fonte persistida. Saldo em contas indisponível até haver saldo inicial no cadastro. | Vendas, devoluções, contas, compras e separação |
| Confirmar devolução | Conferência de venda expedida, fotos protegidas, registro de qualidade e recebimento único. | Venda e devolução com efeitos no estoque e financeiro |
| Devoluções de vendas | Recebimento transacional com posição, estoque e título de reembolso. Crédito, boleto e documento fiscal da devolução pendentes. | Venda, estoque, financeiro e fiscal |
| Entregas | A tela consulta entregas, balcão e entregadores, libera separação e registra agendamento, saída e conclusão pelas rotas Fastify. Percorre as páginas da fila de 50 em lotes de cinco. Agendamento não libera separação automaticamente; emissão fiscal na saída pendente. | Pedido, separação, retirada e entrega |
| Funcionários | MIG-008B na main2: cadastro base com CPF compartilhado, Cargo/Jornada e admissão/desligamento; acesso, dados bancários, múltiplas empresas e benefícios da origem pendentes | Pessoas, cargo, acesso, ponto e folha |
| Sugestão de compras | MIG-004A na main2: cálculo, tela e rascunho no PostgreSQL; recebimentos de devolução abatidos da venda líquida | Produto, estoque, histórico, fornecedor e parâmetros de compras |
| Totem de retirada | Sessão e código de uso único para pedidos pagos. A saída física usa a separação. | Pedido de retirada, pagamento e disparo de separação |
| Notas fiscais — Emissão | Emissão configurada para homologação, com rascunho e tentativas no banco. Transmissão real ainda não verificada. | Venda, fiscal e integração de emissão |
| Notas fiscais — Entrada manual | Entrada avulsa e importação de XML passam pelo fluxo fiscal existente. | Entrada, itens, CFOP e financeiro |
| Notas fiscais — Apuração | Registro por competência de valores conferidos. Apuração automática pendente. | Notas de entrada/saída e créditos fiscais |
| Pessoas — Cargos | MIG-008A na main2: cadastro de RH no PostgreSQL; vínculos com Funcionários e Desempenho manual integrados; salário de referência por cargo disponível; acesso por cargo da origem pendente; Papéis de acesso preservados | Permissões, usuários, métricas, salário e logística |
| Pessoas — Contracheques | Lançamentos conferidos pelo RH, soma no servidor, liberação auditada e impressão. Geração automática pendente. | Funcionários, ponto, salário e benefícios |
| Pessoas — Contratação | O backend tem convite revogável, ficha, anexos protegidos e aprovação em `/admissoes-rh`; a tela copiada ainda chama `/admissoes` e ações incompatíveis. O backend guarda só o hash do link, de modo que o link anterior não pode ser exibido após recarregar. Edição da ficha pelo RH, benefícios e dados bancários da origem ainda precisam ser reconciliados. | Funcionários, documentos e aprovação |
| Pessoas — Controle de ponto | Batidas e ajustes auditados no PostgreSQL. Biometria e arquivos oficiais pendentes. | Funcionários, jornadas e feriados |
| Pessoas — Desempenho | MIG-008C na main2: metas e lançamentos manuais por mês no PostgreSQL; indicadores de ponto da origem pendentes | Cargos, métricas, ponto e lançamentos |
| Pessoas — Férias | Períodos e programação no banco. Faltas exigem conferência do RH e a integração com folha segue pendente. | Funcionários, ponto e folha |
| Pessoas — Jornadas | MIG-011A na main2: cadastro no PostgreSQL e vínculo com Funcionários; apuração automática para a folha pendente | Funcionários, ponto e feriados |
| Pessoas — Salários | Valor de referência por cargo e vigência no PostgreSQL. Regras de adicionais e valores legais da origem pendentes. | Cargos, funcionários e folha |

## 17 telas existentes alteradas

**Clientes:** parcialmente integrada; apenas e-mail opcional com telefone obrigatório (MIG-003A). Comparação funcional restante pendente.

**Configurações:** MIG-003B integrada à `main2`: aba Compras, limites e metas manuais, acompanhamento e aprovação. Proposta automática, frete, metas de vendas, NCM, promoções e demais mudanças da origem ainda pendentes.

**Produtos:** MIG-003C integrada à `main2`: campos de reposição na aba Compras. As outras alterações da origem nesta tela ainda aguardam comparação funcional.

**Receber pagamento:** turno e pagamento dividido em dinheiro, Pix e cartões. Crédito e integração bancária de boleto seguem pendentes.

**Comparação funcional ainda aberta:** Contas a pagar, Contas a receber, Endereços WMS, Fornecedores, Guardar mercadorias, Orçamentos, Papéis, Detalhes do pedido de venda, Execução de requisição, Separação, Transportadoras e Usuários. A existência dessas rotas na `main2` não comprova equivalência com `cliente/design`. Login já teve os textos alinhados; Dashboard e Relatório de vendas receberam os grupos visuais da referência, com limites de fonte registrados na documentação oficial.

## Ordem por dependência

1. Configurações de compras, cadastros e condições de pagamento, com contrato próprio na API e PostgreSQL.
2. Vendas, logística e devoluções, incluindo efeitos no estoque e financeiro; depois Totem de retirada e Entregas.
3. Notas fiscais e apuração, preservando as regras fiscais existentes no ERP.
4. Pessoas e RH: Cargos/Funcionários → Jornadas/Feriados/Ponto → Salários/Contracheques/Férias/Desempenho.
5. Dashboard e demais relatórios após suas fontes operacionais estarem disponíveis.

**Já integradas fora da lista de 35:** Relatórios → Estoque (MIG-010A) e Pessoas → Feriados (MIG-008D, calendário base). A `main` do ERP e a origem permanecem preservadas.
