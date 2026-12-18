# Banco independente da main2

**14/12/2026 — conta Pix.** A migration `20261214100000_conta_pix_empresa` acrescenta `ParametrizacaoCustoVenda.contaPixId` opcional, com vínculo composto por empresa para `ContaEmpresa`. Antes de aplicá-la, foi feito backup completo do banco local `erp_main2` fora do Git. A migration anterior `20261211100000_tef_interface_origem` também estava pendente nessa cópia e foi aplicada na mesma execução; `erp_main2_test` recebeu somente a migration da conta Pix. O banco original `erp` não foi usado. Em reversão de código, preservar a coluna e as escolhas já gravadas até migração deliberada.

## Preparação da VPS para a interface completa (em desenvolvimento)

Os scripts `deploy:preflight` e `deploy:backup` foram acrescentados na branch de integração e **ainda não representam uma entrega da interface**. Na VPS, o `.env` da raiz deverá conter `ERP_MAIN2_VPS=1`, `ERP_MAIN2_DB_NAME` igual a `DB_NAME` e `ERP_MAIN2_DB_HOST` igual a `DB_HOST`. A trava `.main2-db-guard` só permite o destino da VPS quando os três valores são explícitos e iguais à conexão ativa. O pré conferência exige branch `main2` limpa, URL pública HTTPS terminada em `/api`, ferramentas PostgreSQL instaladas e confirma por consulta somente leitura o nome do banco conectado. Não imprime a senha.

Após o merge e push da integração validada, a ordem na raiz `~/PROJETOS/Erp-` será: `git fetch origin`, `git switch main2`, `git pull --ff-only origin main2`, `npm install`, `npm --prefix frontend install`, `npm run deploy:preflight`, `npm run deploy:backup`, `npm run db:migrate:deploy`, `npm run db:sync-permissoes`, `npm run build`, `pm2 restart erp-api erp-web`. O backup cria dump PostgreSQL e arquivo de `uploads` (quando existir) em `../erp-backups/main2`, fora do Git, com permissões restritas. Se qualquer comando anterior falhar, não reiniciar os serviços. A instalação atual não passou por esse processo nesta branch.

O destino utiliza PostgreSQL com Prisma. O script `scripts/carregar-url-do-banco.ts` monta `DATABASE_URL` a partir de `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER` e `DB_PASSWORD`; `prisma/schema.prisma` declara PostgreSQL. A origem usa `frontend/dados/db.json`. Não importar esse arquivo como banco definitivo nem copiar dados reais sem decisão específica.

Antes de executar qualquer migration ou iniciar serviços da `main2`:

1. Criar banco e usuário exclusivos de desenvolvimento e outro par exclusivo de testes. Definir nomes, host e credenciais no ambiente isolado; não registrar segredos no Git.
2. Conferir explicitamente a identidade do servidor e do banco e compará-la com os ambientes do ERP original. Se coincidir ou estiver indeterminada, bloquear a operação.
3. Desabilitar jobs, sincronizações Focus, notificações e demais efeitos externos até existir configuração de homologação própria.
4. Aplicar as migrations existentes em banco vazio isolado, validar instalação limpa e restauração antes de adicionar migrations de funcionalidades.
5. Versionar toda mudança estrutural, preferindo alterações compatíveis. Registrar impacto em dados e reversão; não executar rollback destrutivo automaticamente.

**Estado em 03/12/2026:** a porta PostgreSQL local indicada pelo `.env` do ERP estava acessível mesmo sem o daemon Docker ou `psql`. O banco original foi usado somente para consultar a existência do nome e emitir `CREATE DATABASE erp_main2`. O banco novo foi confirmado vazio (zero tabelas) antes de aplicar as 112 migrations versionadas; `prisma migrate status` confirmou esquema atualizado.

O `.env` privado deste worktree foi criado por `node scripts/configurar-ambiente-main2.mjs <caminho-do-env-original>`. Ele reutiliza temporariamente host, porta, usuário e senha do ERP original, mas usa `DB_NAME=erp_main2`, novo segredo JWT, `PORT=8886`, `JOBS_WORKER=false` e `FOCUS_NFE_AGENDADOR=false`. O arquivo permanece ignorado pelo Git. **Isolamento de dados foi confirmado pelo nome do banco; isolamento de credenciais ainda não foi implementado.** Não iniciar o sistema junto ao original até conferir portas do frontend e integrações manuais.

O banco `erp_main2_test` foi criado separado do desenvolvimento e recebeu as mesmas 112 migrations em instalação limpa. O arquivo versionado `.main2-db-guard` exige `DB_NAME=erp_main2` ao montar a URL do banco neste worktree; a tentativa de usar o nome do banco original foi bloqueada em teste. O `.env` privado contém também `ERP_MAIN2_DB_NAME=erp_main2`. Comandos Prisma executados fora dos scripts do projeto exigem conferência explícita do destino.

**Atualização em 04/12/2026:** os bancos `erp_main2` e `erp_main2_test` estão com 120 migrations. As migrations 115–120 de Jornadas, Cargos, Funcionários, Desempenho manual e Feriados foram aplicadas no banco de testes após conferir o nome de destino `erp_main2_test`; o ERP original não foi alterado. As novas tabelas são aditivas. Para reverter código, preservar as tabelas e os dados já cadastrados até decidir uma migração de remoção; não executar rollback destrutivo automaticamente.

Permanecem pendentes a credencial exclusiva e a validação completa dos serviços de desenvolvimento. O estado inicial, anterior à cópia local descrita abaixo, não continha dados reais.

**MIG-003B (03/12/2026):** migration aditiva `20261203100000_configuracao_compras` criou `ConfiguracaoCompras` por empresa e adicionou `PedidoCompra.aprovadoEm` opcional. Foi aplicada somente em `erp_main2` e `erp_main2_test` (113 migrations em cada um). O teste de gravação em `erp_main2_test` criou duas empresas temporárias, confirmou que só a empresa configurada vê o registro e removeu ambas. Reversão do código: reverter o merge da unidade; manter a tabela e a coluna para não perder parâmetros já cadastrados. Credenciais exclusivas e restauração continuam pendentes.

**MIG-003C (03/12/2026):** migration aditiva `20261203110000_produto_reposicao` acrescentou três colunas opcionais a `Produto` nos bancos `erp_main2` e `erp_main2_test` (114 migrations). Teste em `erp_main2_test` gravou, leu e removeu um produto temporário com mínimo, máximo e prazo. Reversão do código mantém as colunas para preservar os valores cadastrados.

**Inicialização isolada:** `npm run dev` aguarda a API conforme `PORT` e inicia o Next em `FRONTEND_PORT`, ambos do `.env` da raiz. Os padrões são 8886 e 3334. Deixe `NEXT_PUBLIC_API_URL` e `API_PROXY_DESTINO` vazios no ambiente local para usar o proxy automático. Se definir `NEXT_PUBLIC_APP_URL` ou `PORTAL_FORNECEDOR_URL`, mantenha a porta do frontend nessas URLs. Pare os serviços antes de alterar suas portas. `npm run parar` atua nas duas portas atualmente configuradas. Jobs e agendador permanecem desligados no `.env` privado.

**Cópia do ERP local para a main2 (03/12/2026):** a pedido do usuário, o banco `erp` do checkout local `D:\Area de Trabalho\Erp` foi exportado somente para leitura e restaurado em banco temporário. A origem tinha a migração `20260827140000_dda_c6_bank`, ausente dos arquivos da `main2`; as duas tabelas exclusivas dessa migração estavam vazias e foram removidas **somente na cópia temporária**. Nela, as migrações de Configurações → Compras e Produtos → Compras foram aplicadas; `prisma migrate status` confirmou 114 migrações atuais. Foram comparadas as contagens de 14 conjuntos de registros, incluindo 3 empresas, 4 usuários, 4.842 produtos, 60 notas recebidas e 4.689 jobs históricos, sem divergência. Os 24 arquivos JPG de `uploads` foram copiados e conferidos por SHA-256. O banco original `erp` não foi alterado.

Na cópia, Focus NFe, ZapSign e configuração de boleto foram desativados e suas credenciais externas retiradas; jobs e agendador continuam desligados no `.env` da main2. A cópia validada passou a se chamar `erp_main2`. O antigo banco vazio foi preservado como `erp_main2_before_import_20261203`, permitindo reversão; `erp_main2_test` não foi alterado. O arquivo temporário de exportação foi removido. Esta restauração **não** importa o JSON do `erp-frontend-` e não integra as 18 telas pendentes.

**Como acessar localmente:** no worktree `main2`, iniciar `npm run dev` e abrir `http://localhost:3334/login`. Usar um acesso já existente no ERP local; os usuários e seus vínculos de empresa foram copiados, sem criar senha padrão. Selecionar a empresa ativa após entrar. As integrações externas precisam de configuração específica de homologação antes de qualquer teste que dependa delas.

## Cópia da VPS (04/12/2026)

O pacote `erp_2026-12-04_04h00m01s.tar.gz` foi restaurado em `erp_main2_vps_20261204` com credencial própria. O Prisma aplicou as oito migrations que faltavam e confirmou 120 aplicadas. Os totais permaneceram em 4.837 produtos, 36 saldos e zero pedidos de venda. As permissões foram sincronizadas na cópia. Os serviços de Relatórios → Estoque e Sugestão de compras foram consultados no PostgreSQL e seus produtos conferidos por empresa. Focus NFe, ZapSign e boleto ficaram desativados na cópia, com credenciais de integração removidas. O pacote traz apenas o SQL. Arquivos externos, como certificados ou anexos, precisam de backup próprio.

1. Para usar a cópia, guarde o perfil de conexão anterior e copie para o `.env` da raiz os valores do arquivo privado `%LOCALAPPDATA%\ERP-ambientes\erp_main2_vps_20261204.env`. Substitua as chaves correspondentes, mantenha os demais valores do `.env` e reinicie a API. No perfil restaurado, mantenha `JOBS_WORKER=false` e `FOCUS_NFE_AGENDADOR=false`.
2. Para conferir o estado do banco selecionado, execute `npm exec -- tsx scripts/executar-prisma.ts migrate status`. Para aplicar todas as migrations pendentes, execute `npm run db:migrate:deploy` na raiz. Uma segunda execução com o esquema atualizado não reaplica migrations.
3. Para voltar à base anterior, use os valores de conexão anteriores (`DB_NAME=erp_main2`) e reinicie a API.

O arquivo versionado `.main2-db-guard` permite `erp_main2`, `erp_main2_test` e a cópia local `erp_main2_vps_20261204` em endereço local. Na conferência da MIG-005A, o `.env` ativo apontava para a cópia local.

**MIG-005A (04/12/2026):** a migration 121 adicionou o parâmetro por empresa a `ParametrizacaoCustoVenda` com padrão **Sim**. A execução usou `erp_main2_test` e `erp_main2` na porta local 5433. No banco de desenvolvimento, as contagens antes e depois foram 3 empresas, 2 orçamentos, 1 parametrização e 4.842 produtos. A parametrização existente recebeu o valor padrão. Para reverter o código, preserve a coluna e os valores gravados.

**MIG-005B (04/12/2026):** a migration 122 adiciona duas colunas opcionais a `Orcamento` e um índice único para o resumo criptográfico do link público. Orçamentos anteriores começam sem link. Para reverter o código, preserve as colunas e remova o acesso público pela aplicação.

**MIG-005C (04/12/2026):** a migration 123 acrescenta as tabelas de posição por lote e de ajustes. Ela não distribui saldo antigo por endereço. O PostgreSQL impede que o total confirmado ultrapasse o físico. Em caso de reversão do código, preserve as posições, o histórico e a proteção de integridade. Qualquer retirada da proteção exige antes conferir e reconciliar as posições.

**MIG-005E (07/12/2026).** A migration 126 cria missão, itens alocados, contagem e eventos, além das permissões por função. Ordens de venda já iniciadas ficam no fluxo individual. Preserve as tabelas e o histórico em uma reversão. Antes de reverter código com missões abertas, resolva ou reconcilie as reservas para evitar deixar pedidos bloqueados.

**MIG-008E (07/12/2026).** A migration 127 acrescenta ficha, documentos, eventos e vínculo do funcionário com o usuário da empresa. Os anexos ficam no armazenamento controlado `uploads/admissoes-rh`; preserve esse diretório com o backup do PostgreSQL. Para reverter o código, preserve fichas, anexos e vínculos. Convites ficam indisponíveis enquanto a rota estiver desativada.

**MIG-008F (07/12/2026).** A migration 128 acrescenta sequência, originais e ajustes de ponto. As tabelas de originais e ajustes têm proteção contra alteração, exclusão e truncamento. Preserve os registros e a sequência na reversão do código.

**MIG-008G (07/12/2026).** A migration 129 acrescenta linha, tarifa, configuração, declaração, aprovação e trechos de vale-transporte, além de períodos e programações de férias. Preserve tabelas e lançamentos na reversão.

**MIG-007A (07/12/2026).** A migration 130 acrescenta documentos, itens, tentativas, configuração do emitente e valores por competência. As notas novas desta unidade são de homologação. Preserve os rascunhos, os eventos e as referências em uma reversão.

**MIG-006A (07/12/2026).** A migration 131 acrescenta solicitações, linhas e eventos de devolução. O recebimento atualiza saldo e posição e vincula o título em uma transação. Preserve os registros e `uploads/devolucoes-venda` no backup.

**MIG-010C (07/12/2026).** A migration 132 adiciona o percentual de comissão por empresa, vendedor e competência. Preserve as regras e os eventos de auditoria na reversão.

**MIG-008H (07/12/2026).** A migration 133 acrescenta salário de referência, contracheques e lançamentos relacionais, vinculados ao cargo e ao funcionário da empresa. Preserve as tabelas, histórico de auditoria e documentos liberados numa reversão.

**MIG-005F (07/12/2026).** A migration 134 cria turnos e partes vinculadas a venda e título da mesma empresa. Vendas existentes mantêm o meio histórico. Preservar turnos, pagamentos e títulos em caso de reversão.

**MIG-010D (07/12/2026).** A migration 135 acrescenta faixas relacionais com percentual e limite por vendedor e competência, preservando os percentuais existentes. Manter as faixas e o histórico para reversão.

**MIG-005G (07/12/2026).** A migration 136 registra ofertas de missão no PostgreSQL e exige uma única oferta aberta por operador e por venda. Preserve o histórico e as missões existentes na reversão.

**MIG-007B.** A migration 137 cria linhas de pagamento fiscal e valor de troco por nota. Preserva as notas anteriores e seus meios de pagamento.

**MIG-006B.** A migration 138 acrescenta o vínculo entre crédito de devolução e pagamento da próxima compra. Os títulos existentes permanecem no formato original.

**MIG-005I.** A migration 139 identifica o lote e a caixa de cada missão de venda. Missões anteriores continuam individuais.

**MIG-005J.** A migration 140 incorpora pedidos adicionais a uma mesma convocação. Ofertas existentes mantêm um único pedido.

**MIG-006C.** A migration 141 acrescenta a restituição de crédito por devolução e por uso original. Devoluções anteriores mantêm os valores originais. Em reversão de código, preservar o histórico de restituições e os saldos recompostos.

**MIG-008J.** A migration 142 cria regras da folha por empresa e vigência e permite um documento de cada tipo por vínculo e competência. Os contracheques anteriores seguem como mensais. Em reversão, preservar regras, rubricas, documentos e auditoria.

**MIG-008K.** A migration 143 registra as permissões `pessoas:*` e as associa ao papel administrativo `admin`, quando ele já existe. Os demais perfis mantêm suas atribuições e podem receber as permissões pelo ERP.
