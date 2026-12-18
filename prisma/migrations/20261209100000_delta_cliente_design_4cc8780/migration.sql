CREATE TABLE "CondicaoPagamentoVenda" (
  "id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "nome" TEXT NOT NULL, "forma" VARCHAR(24) NOT NULL,
  "prazos" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[], "parcelasMax" INTEGER,
  "acrescimoParcelas" DECIMAL(8,4)[] NOT NULL DEFAULT ARRAY[]::DECIMAL(8,4)[],
  "ajustePercentual" DECIMAL(8,4) NOT NULL DEFAULT 0, "custoPercentual" DECIMAL(8,4) NOT NULL DEFAULT 0,
  "custoParcelas" DECIMAL(8,4)[] NOT NULL DEFAULT ARRAY[]::DECIMAL(8,4)[], "ativa" BOOLEAN NOT NULL DEFAULT TRUE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "CondicaoPagamentoVenda_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE
);
CREATE UNIQUE INDEX "CondicaoPagamentoVenda_companyId_nome_key" ON "CondicaoPagamentoVenda"("companyId","nome");
CREATE UNIQUE INDEX "CondicaoPagamentoVenda_companyId_id_key" ON "CondicaoPagamentoVenda"("companyId","id");
CREATE INDEX "CondicaoPagamentoVenda_companyId_ativa_idx" ON "CondicaoPagamentoVenda"("companyId","ativa");
ALTER TABLE "Orcamento" ADD COLUMN "condicaoPagamentoId" TEXT;
ALTER TABLE "Orcamento" ADD CONSTRAINT "Orcamento_condicaoPagamentoCadastro_fkey" FOREIGN KEY ("companyId","condicaoPagamentoId") REFERENCES "CondicaoPagamentoVenda"("companyId","id") ON DELETE SET NULL;
CREATE INDEX "Orcamento_companyId_condicaoPagamentoId_idx" ON "Orcamento"("companyId","condicaoPagamentoId");

CREATE TABLE "ConfiguracaoTef" ("companyId" TEXT PRIMARY KEY, "ativo" BOOLEAN NOT NULL DEFAULT FALSE,
  "enderecoLocal" TEXT NOT NULL DEFAULT 'http://127.0.0.1:9090', "permitirContingencia" BOOLEAN NOT NULL DEFAULT FALSE,
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "ConfiguracaoTef_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);

CREATE TABLE "RegraPremiacaoRh" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "nome" TEXT NOT NULL, "tipo" VARCHAR(24) NOT NULL,
  "valor" DECIMAL(14,2) NOT NULL, "ativo" BOOLEAN NOT NULL DEFAULT TRUE, "assiduidadeMinima" DECIMAL(6,2), "pontualidadeMinima" DECIMAL(6,2),
  "baseMetaVendas" VARCHAR(12), "atingimentoMinimo" DECIMAL(7,2), "indicadorSeparacao" VARCHAR(40), "metaSeparacao" DECIMAL(14,4),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RegraPremiacaoRh_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE UNIQUE INDEX "RegraPremiacaoRh_companyId_nome_key" ON "RegraPremiacaoRh"("companyId","nome");
CREATE UNIQUE INDEX "RegraPremiacaoRh_companyId_id_key" ON "RegraPremiacaoRh"("companyId","id");
CREATE INDEX "RegraPremiacaoRh_companyId_ativo_idx" ON "RegraPremiacaoRh"("companyId","ativo");
CREATE TABLE "RegraPremiacaoCargo" ("companyId" TEXT NOT NULL, "regraId" TEXT NOT NULL, "cargoId" TEXT NOT NULL,
  PRIMARY KEY("companyId","regraId","cargoId"),
  CONSTRAINT "RegraPremiacaoCargo_regra_fkey" FOREIGN KEY ("companyId","regraId") REFERENCES "RegraPremiacaoRh"("companyId","id") ON DELETE CASCADE,
  CONSTRAINT "RegraPremiacaoCargo_cargo_fkey" FOREIGN KEY ("companyId","cargoId") REFERENCES "Cargo"("companyId","id") ON DELETE RESTRICT);
CREATE INDEX "RegraPremiacaoCargo_companyId_cargoId_idx" ON "RegraPremiacaoCargo"("companyId","cargoId");

CREATE TABLE "FuncaoLogistica" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "nome" TEXT NOT NULL, "descricao" TEXT,
  "atividades" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[], "ativa" BOOLEAN NOT NULL DEFAULT TRUE, "fixa" BOOLEAN NOT NULL DEFAULT FALSE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "FuncaoLogistica_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE UNIQUE INDEX "FuncaoLogistica_companyId_nome_key" ON "FuncaoLogistica"("companyId","nome");
CREATE UNIQUE INDEX "FuncaoLogistica_companyId_id_key" ON "FuncaoLogistica"("companyId","id");
CREATE INDEX "FuncaoLogistica_companyId_ativa_idx" ON "FuncaoLogistica"("companyId","ativa");
CREATE TABLE "CargoFuncaoLogistica" ("companyId" TEXT NOT NULL, "cargoId" TEXT NOT NULL, "funcaoId" TEXT NOT NULL, "ordem" INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY("companyId","cargoId","funcaoId"),
  CONSTRAINT "CargoFuncaoLogistica_cargo_fkey" FOREIGN KEY ("companyId","cargoId") REFERENCES "Cargo"("companyId","id") ON DELETE CASCADE,
  CONSTRAINT "CargoFuncaoLogistica_funcao_fkey" FOREIGN KEY ("companyId","funcaoId") REFERENCES "FuncaoLogistica"("companyId","id") ON DELETE CASCADE);

CREATE TABLE "ConfiguracaoConvocacaoLogistica" ("companyId" TEXT PRIMARY KEY, "interrupcaoAtiva" BOOLEAN NOT NULL DEFAULT TRUE,
  "prazoInterrupcaoSeg" INTEGER NOT NULL DEFAULT 180, "atividades" JSONB NOT NULL DEFAULT '{}', "prioridadeSeparacao" JSONB NOT NULL DEFAULT '{}',
  "updatedAt" TIMESTAMP(3) NOT NULL, CONSTRAINT "ConfiguracaoConvocacaoLogistica_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE TABLE "DisponibilidadeLogistica" ("companyId" TEXT NOT NULL, "usuarioId" TEXT NOT NULL, "disponivel" BOOLEAN NOT NULL DEFAULT FALSE,
  "atividadeAtual" TEXT, "recursoAtualId" TEXT, "interrupcao" JSONB, "updatedAt" TIMESTAMP(3) NOT NULL,
  PRIMARY KEY("companyId","usuarioId"), CONSTRAINT "DisponibilidadeLogistica_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE INDEX "DisponibilidadeLogistica_companyId_disponivel_idx" ON "DisponibilidadeLogistica"("companyId","disponivel");

CREATE TABLE "ConfiguracaoOperacaoWms" ("companyId" TEXT PRIMARY KEY, "serpentina" BOOLEAN NOT NULL DEFAULT FALSE, "diasA" INTEGER NOT NULL DEFAULT 30,
  "diasB" INTEGER NOT NULL DEFAULT 60, "diasC" INTEGER NOT NULL DEFAULT 90, "porVez" INTEGER NOT NULL DEFAULT 10, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ConfiguracaoOperacaoWms_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE TABLE "AjusteInventarioWms" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "produtoId" TEXT NOT NULL, "enderecoId" TEXT NOT NULL,
  "quantidadeAntes" DECIMAL(15,4) NOT NULL, "quantidadeContada" DECIMAL(15,4) NOT NULL, "status" VARCHAR(16) NOT NULL DEFAULT 'pendente',
  "motivo" TEXT, "decididoPor" TEXT, "decididoEm" TIMESTAMP(3), "operacaoId" TEXT NOT NULL, "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AjusteInventarioWms_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE);
CREATE UNIQUE INDEX "AjusteInventarioWms_companyId_id_key" ON "AjusteInventarioWms"("companyId","id");
CREATE UNIQUE INDEX "AjusteInventarioWms_companyId_operacaoId_key" ON "AjusteInventarioWms"("companyId","operacaoId");
CREATE INDEX "AjusteInventarioWms_companyId_status_idx" ON "AjusteInventarioWms"("companyId","status");

CREATE TABLE "AgenteMcp" ("id" TEXT PRIMARY KEY, "companyId" TEXT NOT NULL, "roleId" TEXT NOT NULL, "userId" TEXT NOT NULL, "nome" TEXT NOT NULL,
  "habilitado" BOOLEAN NOT NULL DEFAULT FALSE, "somenteConsulta" BOOLEAN NOT NULL DEFAULT TRUE, "chaveHash" VARCHAR(64), "chaveFinal" VARCHAR(4),
  "chaveCriadaEm" TIMESTAMP(3), "ultimoUsoEm" TIMESTAMP(3), "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AgenteMcp_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE,
  CONSTRAINT "AgenteMcp_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE RESTRICT,
  CONSTRAINT "AgenteMcp_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE);
CREATE UNIQUE INDEX "AgenteMcp_chaveHash_key" ON "AgenteMcp"("chaveHash");
CREATE UNIQUE INDEX "AgenteMcp_userId_key" ON "AgenteMcp"("userId");
CREATE UNIQUE INDEX "AgenteMcp_companyId_nome_key" ON "AgenteMcp"("companyId","nome");
CREATE UNIQUE INDEX "AgenteMcp_companyId_id_key" ON "AgenteMcp"("companyId","id");
CREATE INDEX "AgenteMcp_companyId_habilitado_idx" ON "AgenteMcp"("companyId","habilitado");

INSERT INTO "Permission" ("id","module","action","key") VALUES
  (gen_random_uuid()::text,'vendas','approve','vendas:approve'),
  (gen_random_uuid()::text,'missoes','approve','missoes:approve')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE lower(r.name) = 'admin' AND p.key IN ('vendas:approve', 'missoes:approve')
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

ALTER TABLE "ParametrizacaoCustoVenda"
  ADD COLUMN "travarFormaMaisCara" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "travarCreditoDeFormaMaisCara" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "permitirVendaPessoaFisica" BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN "horasEsperaPagamento" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "PagamentoVendaCaixa"
  ADD COLUMN "tefTransacaoId" TEXT,
  ADD COLUMN "contingenciaTef" BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX "PagamentoVendaCaixa_companyId_tefTransacaoId_key" ON "PagamentoVendaCaixa"("companyId","tefTransacaoId");
