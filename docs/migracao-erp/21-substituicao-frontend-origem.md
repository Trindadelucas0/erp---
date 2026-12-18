# Substituição do frontend pela origem `4cc8780` — cópia visual na main2

Branch isolada: `codex/frontend-origem-4cc8780`, criada de `main2` em `e417532`.
Origem somente leitura: `D:\Area de Trabalho\erp-frontend-`, `cliente/design` em `4cc8780`.

Por decisão explícita do usuário em 11/12/2026, a cópia visual entra na `main2` antes da adaptação funcional completa. A cópia de páginas, componentes e utilitários da interface foi iniciada, mantendo fora a API Next.js `app/api`, o armazenamento JSON da origem, `next.config.ts`, `middleware.ts` e o cliente HTTP da `main2`. A rota exclusiva `/relatorios-financeiros` foi retirada da página e do registro de páginas. A alteração local anterior em `frontend/tsconfig.tsbuildinfo` não pertence a esta migração.

## Evidências da primeira checagem

- A origem tem 92 arquivos `page.tsx`; as mesmas rotas já existiam na `main2`, além de `/relatorios-financeiros`.
- Entre arquivos de código do frontend rastreados pelo Git, há 208 exclusivos da origem e 142 arquivos compartilhados com conteúdo diferente; 62 destes são páginas. A primeira cópia trouxe 131 arquivos modificados e 92 novos, excluindo servidor JSON e testes.
- `npm run check:no-json-storage` falha em cinco gravações locais da interface copiada: disponibilidade de missão, duas ações de orçamento, estado do dock de pendências e deep link de fornecedor.
- O TypeScript ainda falha por tipos importados dos módulos de servidor JSON, dependência `leaflet` ausente e testes antigos incompatíveis com utilitários copiados.
- A tela de missão da origem chama `/missoes-separacao/*`, enquanto o Fastify registra `/missoes-wms/*`. A origem também chama raízes como `/contracheques`, `/registros-ponto` e `/admissoes`, que no destino são registradas sob `/folha-rh`, `/ponto` e `/admissoes-rh`. A equivalência de payloads e regras ainda não foi demonstrada.

## Bloqueios para homologar e publicar

**Andamento da conexão (11/12/2026, branch `codex/frontend-origem-conexao`):** TypeScript do frontend e do backend e `check:no-json-storage` passam. Os tipos de WMS foram separados da API JSON da origem e as cinco gravações operacionais em armazenamento do navegador foram retiradas. O card **Turno do caixa** mantém as chamadas da origem e consulta, abre e fecha pelo Fastify, mas o pagamento do orçamento da interface copiada ainda usa contrato distinto do recebimento transacional do backend. O usuário determinou preservar a interface e seguir a regra da origem: o plano de receita de venda é escolhido automaticamente pelo sistema. Nenhuma validação de leitura/gravação das 92 páginas foi concluída.

A tela de recebimento também passou a consultar sua configuração TEF pelo Fastify em `GET /receber-pagamento/tef`. Foram preparados os scripts de pré conferência e backup para a VPS, sem executar deploy ou migration. O contrato de pagamento e as demais telas continuam pendentes.

Configurações → Integrações → TEF recebeu migration aditiva para provedor, endereço do agente, loja e terminal, com validação de endereço local no servidor. O cadastro de linhas de transporte recebeu rotas compatíveis com a interface para lista, criação, edição e exclusão protegida por empresa; o formulário público de admissão ainda precisa de seu contrato próprio. A geração local do cliente Prisma falhou por bloqueio da DLL no Windows; o esquema passou em `prisma validate`, mas a migration não foi aplicada nem testada no banco.

1. Extrair os tipos usados por páginas do código de servidor da origem para contratos compartilhados, sem portar persistência JSON.
2. Adaptar cada chamada e resposta às rotas Fastify existentes ou implementar a capacidade faltante no Fastify e no PostgreSQL, com sessão, empresa ativa e autorização no servidor.
3. Remover as gravações locais não autorizadas e preservar o comportamento por estado de UI, URL ou persistência aprovada no backend.
4. Validar regras fiscais, financeiras, estoque e permissões da documentação oficial nas telas copiadas.
5. Atualizar `DOCUMENTACAO-SISTEMA.md`, guia, inventário e versão após o comportamento estar efetivamente funcional; validar build, testes, banco isolado e navegação antes do merge.

Não executar migrations nem publicar esta cópia em produção enquanto esses pontos estiverem abertos. O merge da cópia visual na `main2` não representa integração funcional.
