-- CreateTable
CREATE TABLE "FiscalEmissaoConfig" (
    "companyId" TEXT NOT NULL,
    "inscricaoEstadual" VARCHAR(20) NOT NULL,
    "codigoMunicipio" VARCHAR(7) NOT NULL,
    "serie" INTEGER NOT NULL,

    CONSTRAINT "FiscalEmissaoConfig_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "NotaFiscalEmissao" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "pedidoId" TEXT,
    "operacaoId" TEXT NOT NULL,
    "solicitacaoHash" VARCHAR(64) NOT NULL,
    "tipo" VARCHAR(12) NOT NULL,
    "natureza" VARCHAR(60) NOT NULL,
    "status" VARCHAR(20) NOT NULL DEFAULT 'rascunho',
    "destinatario" VARCHAR(120) NOT NULL,
    "documento" VARCHAR(14) NOT NULL,
    "indicadorIe" VARCHAR(1) NOT NULL,
    "ieDestinatario" VARCHAR(20),
    "logradouro" VARCHAR(60) NOT NULL,
    "numeroEndereco" VARCHAR(60) NOT NULL,
    "bairro" VARCHAR(60) NOT NULL,
    "municipio" VARCHAR(60) NOT NULL,
    "codigoMunicipio" VARCHAR(7) NOT NULL,
    "uf" VARCHAR(2) NOT NULL,
    "cep" VARCHAR(8) NOT NULL,
    "total" DECIMAL(18,2) NOT NULL,
    "frete" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "formaPagamento" VARCHAR(2) NOT NULL,
    "chaveReferenciada" VARCHAR(44),
    "emitidaEm" TIMESTAMP(3),
    "homologacao" BOOLEAN NOT NULL DEFAULT true,
    "chaveAutorizada" VARCHAR(44),
    "serieAutorizada" VARCHAR(4),
    "numeroAutorizado" VARCHAR(16),
    "ultimoCodigo" VARCHAR(40),
    "ultimoPrazo" TIMESTAMP(3),
    "criadoPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NotaFiscalEmissao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotaFiscalEmissaoItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "notaId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "codigo" VARCHAR(60) NOT NULL,
    "descricao" VARCHAR(120) NOT NULL,
    "ncm" VARCHAR(8) NOT NULL,
    "cfop" VARCHAR(4) NOT NULL,
    "unidade" VARCHAR(6) NOT NULL,
    "origem" VARCHAR(1) NOT NULL,
    "quantidade" DECIMAL(18,4) NOT NULL,
    "preco" DECIMAL(18,4) NOT NULL,
    "bruto" DECIMAL(18,2) NOT NULL,
    "desconto" DECIMAL(18,2) NOT NULL,
    "frete" DECIMAL(18,2) NOT NULL,
    "cstIcms" VARCHAR(2) NOT NULL,
    "cstPis" VARCHAR(2) NOT NULL,
    "cstCofins" VARCHAR(2) NOT NULL,
    "baseIcms" DECIMAL(18,2) NOT NULL,
    "aliquotaIcms" DECIMAL(7,4) NOT NULL,
    "icms" DECIMAL(18,2) NOT NULL,
    "basePis" DECIMAL(18,2) NOT NULL,
    "aliquotaPis" DECIMAL(7,4) NOT NULL,
    "pis" DECIMAL(18,2) NOT NULL,
    "baseCofins" DECIMAL(18,2) NOT NULL,
    "aliquotaCofins" DECIMAL(7,4) NOT NULL,
    "cofins" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "NotaFiscalEmissaoItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NotaFiscalEmissaoTentativa" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "notaId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tipo" VARCHAR(12) NOT NULL,
    "status" VARCHAR(24),
    "codigoHttp" INTEGER,
    "codigo" VARCHAR(40),
    "iniciadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "encerradaEm" TIMESTAMP(3),

    CONSTRAINT "NotaFiscalEmissaoTentativa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApuracaoFiscalCompetencia" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "competencia" VARCHAR(7) NOT NULL,
    "icmsDebito" DECIMAL(18,2) NOT NULL,
    "icmsCredito" DECIMAL(18,2) NOT NULL,
    "pisDebito" DECIMAL(18,2) NOT NULL,
    "pisCredito" DECIMAL(18,2) NOT NULL,
    "cofinsDebito" DECIMAL(18,2) NOT NULL,
    "cofinsCredito" DECIMAL(18,2) NOT NULL,
    "irpj" DECIMAL(18,2) NOT NULL,
    "csll" DECIMAL(18,2) NOT NULL,
    "fonte" VARCHAR(300) NOT NULL,
    "atualizadoPor" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApuracaoFiscalCompetencia_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "NotaFiscalEmissao_companyId_criadoEm_idx" ON "NotaFiscalEmissao"("companyId", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscalEmissao_companyId_id_key" ON "NotaFiscalEmissao"("companyId", "id");

-- CreateIndex
CREATE INDEX "NotaFiscalEmissao_companyId_pedidoId_idx" ON "NotaFiscalEmissao"("companyId", "pedidoId");
CREATE UNIQUE INDEX "NotaFiscalEmissao_pedido_ativo_key" ON "NotaFiscalEmissao"("companyId", "pedidoId")
  WHERE "pedidoId" IS NOT NULL AND status <> 'descartada';

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscalEmissao_companyId_operacaoId_key" ON "NotaFiscalEmissao"("companyId", "operacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscalEmissaoItem_companyId_notaId_ordem_key" ON "NotaFiscalEmissaoItem"("companyId", "notaId", "ordem");

-- CreateIndex
CREATE INDEX "NotaFiscalEmissaoTentativa_companyId_notaId_iniciadaEm_idx" ON "NotaFiscalEmissaoTentativa"("companyId", "notaId", "iniciadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "ApuracaoFiscalCompetencia_companyId_competencia_key" ON "ApuracaoFiscalCompetencia"("companyId", "competencia");

-- CreateIndex
CREATE UNIQUE INDEX "PedidoVenda_companyId_id_key" ON "PedidoVenda"("companyId", "id");

-- AddForeignKey
ALTER TABLE "FiscalEmissaoConfig" ADD CONSTRAINT "FiscalEmissaoConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotaFiscalEmissao" ADD CONSTRAINT "NotaFiscalEmissao_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotaFiscalEmissao" ADD CONSTRAINT "NotaFiscalEmissao_companyId_pedidoId_fkey" FOREIGN KEY ("companyId", "pedidoId") REFERENCES "PedidoVenda"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotaFiscalEmissaoItem" ADD CONSTRAINT "NotaFiscalEmissaoItem_companyId_notaId_fkey" FOREIGN KEY ("companyId", "notaId") REFERENCES "NotaFiscalEmissao"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NotaFiscalEmissaoTentativa" ADD CONSTRAINT "NotaFiscalEmissaoTentativa_companyId_notaId_fkey" FOREIGN KEY ("companyId", "notaId") REFERENCES "NotaFiscalEmissao"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApuracaoFiscalCompetencia" ADD CONSTRAINT "ApuracaoFiscalCompetencia_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "FiscalEmissaoConfig" ADD CHECK (serie BETWEEN 1 AND 999);
ALTER TABLE "NotaFiscalEmissao"
  ADD CHECK (tipo IN ('entrada','saida')),
  ADD CHECK (homologacao),
  ADD CHECK (status IN ('rascunho','enviando','processando','autorizada','rejeitada','cancelada','erro_envio','descartada')),
  ADD CHECK (total > 0 AND frete >= 0);
ALTER TABLE "NotaFiscalEmissaoItem" ADD CHECK (quantidade > 0 AND preco > 0 AND bruto >= desconto AND desconto >= 0);

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'fiscal-emissao', 'view', 'fiscal-emissao:view'),
  (gen_random_uuid()::text, 'fiscal-emissao', 'create', 'fiscal-emissao:create'),
  (gen_random_uuid()::text, 'fiscal-emissao', 'edit', 'fiscal-emissao:edit'),
  (gen_random_uuid()::text, 'fiscal-emissao', 'approve', 'fiscal-emissao:approve')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module = 'fiscal-emissao'
ON CONFLICT DO NOTHING;
