# Inventário comparativo atual de rotas

Referência atual da cópia visual: `cliente/design` (`4cc8780`). A origem tem 92 arquivos `page.tsx`, incluindo `/`; a main2 passa a ter os mesmos 92. A rota exclusiva `/relatorios-financeiros` foi removida por decisão do usuário em 11/12/2026. A presença de uma rota é conferida separadamente da paridade funcional; os contratos de API da interface copiada ainda estão em adaptação.

| Grupo | Rotas ausentes no destino | Estado |
|---|---|---|
| Pessoas/RH | — | Salários de referência, contratação, ponto interno, férias, vale-transporte e contracheques estão no destino. A folha gera rascunhos mensais e de rescisão em 2026. Veja a ficha oficial para as informações de conferência e as exceções. Biometria e arquivos oficiais seguem pendentes. |
| Vendas e logística | — | Devoluções recebe venda expedida, concilia estoque e gera reembolso ou crédito para o Caixa. O coletor convoca por pedido ou em lote. Separação e conferência aceitam leituras por embalagem. Metas, produtividade detalhada e emissão fiscal na saída e na devolução seguem pendentes. |
| Fiscal | — | Existem emissão limitada à homologação, nota avulsa, entrada por XML e registro de apuração por competência. Homologação real, apuração automática, cancelamento fiscal, cenários tributários adicionais e emissão na saída seguem pendentes. |
| Relatórios | — | ROTAS INTEGRADAS: pedidos, devoluções, contas e missões no PostgreSQL. Percentual fixo e faixas progressivas disponíveis. Indicadores adicionais e condições de comissão por produto pendentes. |

Rotas compartilhadas com mudanças relevantes na origem incluem `/clientes`, `/configuracoes`, `/funcionarios`, `/notas-fiscais/emissao`, `/notas-fiscais/manual`, `/orcamentos`, `/pedidos-venda/[id]`, `/pessoas/cargos`, `/pessoas/desempenho`, `/produtos`, `/receber-pagamento`, `/separacao` e `/totem-retirada`, além das 17 telas já registradas no inventário anterior. A interface destas telas foi copiada; a adaptação funcional permanece em andamento.

## Telas novas em relação à branch main

Com a main2 em execução, entre em [localhost:3334/login](http://localhost:3334/login), selecione a empresa e abra os links abaixo com um usuário autorizado.

### Comercial e logística

- Sugestão de compras — [/sugestao-compras](http://localhost:3334/sugestao-compras)
- Entregas — [/entregas](http://localhost:3334/entregas)
- Totem de retirada — [/totem-retirada](http://localhost:3334/totem-retirada)
- Devoluções de venda — [/devolucoes-venda](http://localhost:3334/devolucoes-venda)
- Confirmar devolução — [/confirmar-devolucao](http://localhost:3334/confirmar-devolucao)
- Saldo por endereço — [/saldos-endereco](http://localhost:3334/saldos-endereco)
- Minha missão — [/separacao/missao](http://localhost:3334/separacao/missao)
- Conferência de separação — [/separacao/conferencia](http://localhost:3334/separacao/conferencia)
- Indicadores de separação — [/separacao/indicadores](http://localhost:3334/separacao/indicadores)
- Orçamento público — `/orcamento-cliente/[token]`. Use o link completo gerado em **Orçamentos → Link do cliente**.

### Fiscal

- Emissão de NF-e — [/notas-fiscais/emissao](http://localhost:3334/notas-fiscais/emissao)
- Nota fiscal manual — [/notas-fiscais/manual](http://localhost:3334/notas-fiscais/manual)
- Apuração fiscal — [/notas-fiscais/apuracao](http://localhost:3334/notas-fiscais/apuracao)

### Pessoas

- Funcionários — [/funcionarios](http://localhost:3334/funcionarios)
- Cargos — [/pessoas/cargos](http://localhost:3334/pessoas/cargos)
- Jornadas — [/pessoas/jornadas](http://localhost:3334/pessoas/jornadas)
- Feriados — [/pessoas/feriados](http://localhost:3334/pessoas/feriados)
- Desempenho — [/pessoas/desempenho](http://localhost:3334/pessoas/desempenho)
- Contratação — [/pessoas/contratacao](http://localhost:3334/pessoas/contratacao)
- Admissão — `/admissao/[token]`. Use o link completo gerado em **Pessoas → Contratação**.
- Aprovações pendentes — [/aprovacoes-pendentes](http://localhost:3334/aprovacoes-pendentes)
- Controle de ponto — [/pessoas/controle-ponto](http://localhost:3334/pessoas/controle-ponto)
- Terminal de ponto — [/terminal-ponto](http://localhost:3334/terminal-ponto)
- Comprovante de ponto — [/comprovante-ponto](http://localhost:3334/comprovante-ponto)
- Férias — [/pessoas/ferias](http://localhost:3334/pessoas/ferias)
- Vale-transporte — [/pessoas/vale-transporte](http://localhost:3334/pessoas/vale-transporte)
- Salários — [/pessoas/salarios](http://localhost:3334/pessoas/salarios)
- Contracheques — [/pessoas/contra-cheques](http://localhost:3334/pessoas/contra-cheques)

### Relatórios

- Dashboard — [/dashboard](http://localhost:3334/dashboard)
- Vendas — [/relatorios/vendas](http://localhost:3334/relatorios/vendas)
- Comissão de vendas — [/relatorios/comissao](http://localhost:3334/relatorios/comissao)
- DRE — [/relatorios/dre](http://localhost:3334/relatorios/dre)
- Relatório de estoque — [/relatorios/estoque](http://localhost:3334/relatorios/estoque)

## Delta incorporado ao recorte em 04/12/2026

O intervalo `d9c48cb..519979d` contém 27 commits e altera 109 arquivos, com 13.128 adições e 684 remoções. O escopo inclui emissão NF-e Focus em homologação, turno e pagamento dividido, missões e conferência WMS, melhorias de Orçamentos, foto de Produto, link público do orçamento, CRM, permissões detalhadas, crédito do cliente, prazo de retirada e desconto máximo por Cargo. A integração deve considerar o estado final completo em `519979d`, não somente o último commit isolado.

Cada linha acima precisa ganhar ID `MIG-*`, situação funcional, regra de origem e destino, telas, serviços, contratos, entidades, dependências, risco e aceite antes da implementação. O agrupamento é preliminar e não define sozinho a ordem de entrega.
