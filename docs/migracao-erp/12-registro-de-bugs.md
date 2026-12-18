# Linha de base e problemas preexistentes

Em 03/12/2026, no checkout original do destino em `b99a08b`:

| Verificação | Resultado |
|---|---|
| `npm test -- --run` | 132 arquivos e 1.072 testes aprovados |
| `npx tsc --noEmit --incremental false` | Reprovado por erros de tipos preexistentes; exemplos em `scripts/criar-pedido-saint-gobain-teste.ts`, `scripts/preparar-teste-separacao.ts`, testes de configurações/contagens e repositório de recorrências financeiras |
| Build, lint e testes do frontend | Ainda não executados nesta etapa |
| Testes com PostgreSQL isolado | Aguardam provisionamento do banco próprio |

Os erros de tipos precisam ser levantados integralmente e tratados em unidade própria antes de usar TypeScript como gate de regressão da migração. A checagem geral continua falhando por erros fora de Clientes.

No worktree `main2`, `npm install --no-package-lock` resolveu versões sem usar o `package-lock.json` ignorado do destino. O teste resultou em 149 arquivos aprovados e 22 falhas (incluindo testes de frontend coletados pela configuração raiz e uma mensagem de validação Zod diferente). Este resultado não é comparável diretamente aos 132 arquivos/1.072 testes do checkout original. A verificação TypeScript ainda falha em erros de base; a configuração de dependências precisa ser alinhada antes de usar o resultado como gate. Em MIG-003A, os testes específicos de validação frontend/API e de persistência no `erp_main2_test` passaram.
