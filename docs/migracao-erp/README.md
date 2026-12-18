# Migração incremental do ERP

Esta pasta acompanha a integração de funcionalidades da origem `cliente/design` no ERP de destino. A fonte oficial das regras do produto continua sendo `DOCUMENTACAO-SISTEMA.md` na raiz. Este material registra diagnóstico, decisões de migração e evidências, sem substituir aquela documentação.

## Referências verificadas em 04/12/2026

| Papel | Repositório e revisão | Situação |
|---|---|---|
| Destino | `D:\Area de Trabalho\Erp`, `main` em `b99a08b` | Checkout original preservado; `DOCUMENTACAO-SISTEMA.md` tem alteração local anterior à migração |
| Integração | Este worktree, `main2` | Branch criada a partir da `main` do destino; integração incremental em andamento |
| Origem | `D:\Area de Trabalho\erp-frontend-`, `cliente/design` em `519979d` | Referência somente leitura; o recorte inclui os 27 commits posteriores a `d9c48cb` |

A origem implementa API em Next.js e persiste em `frontend/dados/db.json`. O destino usa Next.js, API Fastify, Prisma e PostgreSQL. Para cada unidade, adaptar regras e contratos aos serviços e ao banco do destino; copiar uma página isolada não conclui a migração.

O comando `npm run check:no-json-storage`, executado também antes da build, bloqueia `db.json`, `seed.json`, o módulo `banco-json` e o catch-all `frontend/app/api/[...rota]` no código operacional. JSONB permanece permitido apenas dentro do PostgreSQL para auditoria ou configuração flexível já modelada; não substitui tabelas dos módulos migrados.

O mesmo comando analisa o código do frontend para impedir novas gravações em `localStorage` e `sessionStorage` fora dos fluxos existentes catalogados por arquivo e chamada. Também bloqueia referências diretas a `indexedDB`. Entrada de Notas leva apenas a referência da nota. O formulário consulta o emitente na API autorizada. Orçamentos usa um indicador de navegação para abrir a confirmação a partir do histórico persistido.

O cliente continua enviando mudanças à origem. Esta rodada usa a fotografia completa de `cliente/design` em `519979d`: inclui todos os commits anteriores, os 27 commits entre `d9c48cb..519979d`, as rotas ainda ausentes e as diferenças funcionais das rotas já existentes na `main2`. Commits posteriores a `519979d` formam um novo delta e exigem nova conferência. Não remover nem atualizar o repositório da origem durante esta execução.

Em 04/12/2026, a origem está limpa em `D:\Area de Trabalho\erp-frontend-`, branch `cliente/design`, commit `519979d`, igual a `origin/cliente/design`. A pasta contém 89 rotas `page.tsx`. `frontend/dados/db.json` e `seed.json` não estão nela; ambos são ignorados pelo Git e não serão usados como banco da migração.

## Fluxo

1. Comparar uma unidade funcional, seus contratos, dependências e regras com a documentação oficial do destino.
2. Criar `feature/mig-NNN-assunto` a partir da `main2` atualizada. Dependências compartilhadas podem usar `infra/` ou `database/` com seu próprio identificador.
3. Implementar frontend, API, serviço, persistência, autorização, testes e documentação aplicáveis.
4. Revisar e executar validações em banco de desenvolvimento/teste isolado; registrar a reversão.
5. Integrar na `main2` com histórico preservado e repetir os testes relevantes. Atualizar o checklist.
6. Após todas as unidades, homologar instalação limpa, integrações, backup/restauração e regressões. A passagem para `main` exige autorização explícita.

## Índice

- [Inventário de telas](03-inventario-comparativo.md)
- [Cobertura das 35 telas informadas pelo cliente](19-cobertura-telas-cliente.md)
- [Checklist e ordem de execução](06-checklist-geral.md)
- [Banco independente](08-banco-de-dados.md)
- [Linha de base e problemas](12-registro-de-bugs.md)
- [Status de retomada](17-status-atual.md)
- [Validação das 90 rotas](18-validacao-rotas.md)
