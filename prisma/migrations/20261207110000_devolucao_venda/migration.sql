-- CreateTable
CREATE TABLE "DevolucaoVenda" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "status" VARCHAR(20) NOT NULL,
    "motivo" VARCHAR(300) NOT NULL,
    "valorTotal" DECIMAL(18,2) NOT NULL,
    "contaPagarId" TEXT,
    "operacaoId" TEXT NOT NULL,
    "hashSolicitacao" VARCHAR(64) NOT NULL,
    "recebimentoId" TEXT,
    "solicitadaPor" TEXT NOT NULL,
    "conferenteId" TEXT,
    "recebidaEm" TIMESTAMP(3),
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevolucaoVenda_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevolucaoVendaItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "devolucaoId" TEXT NOT NULL,
    "pedidoItemId" TEXT NOT NULL,
    "quantidade" DECIMAL(18,4) NOT NULL,
    "conferida" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "valor" DECIMAL(18,2) NOT NULL,
    "condicao" VARCHAR(16),
    "fotoId" TEXT,
    "fotoTipo" VARCHAR(30),
    "fotoBytes" INTEGER,
    "destinoCodigo" VARCHAR(120),
    "lote" VARCHAR(80),

    CONSTRAINT "DevolucaoVendaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DevolucaoVendaEvento" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "devolucaoId" TEXT NOT NULL,
    "operacaoId" TEXT,
    "hashOperacao" VARCHAR(64),
    "usuarioId" TEXT NOT NULL,
    "acao" VARCHAR(20) NOT NULL,
    "observacao" VARCHAR(300),
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DevolucaoVendaEvento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DevolucaoVenda_companyId_vendaId_status_idx" ON "DevolucaoVenda"("companyId", "vendaId", "status");

-- CreateIndex
CREATE INDEX "DevolucaoVenda_companyId_status_criadaEm_idx" ON "DevolucaoVenda"("companyId", "status", "criadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucaoVenda_companyId_id_key" ON "DevolucaoVenda"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucaoVenda_companyId_contaPagarId_key" ON "DevolucaoVenda"("companyId", "contaPagarId");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucaoVenda_companyId_operacaoId_key" ON "DevolucaoVenda"("companyId", "operacaoId");

-- CreateIndex
CREATE INDEX "DevolucaoVendaItem_companyId_pedidoItemId_idx" ON "DevolucaoVendaItem"("companyId", "pedidoItemId");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucaoVendaItem_companyId_devolucaoId_pedidoItemId_key" ON "DevolucaoVendaItem"("companyId", "devolucaoId", "pedidoItemId");

-- CreateIndex
CREATE INDEX "DevolucaoVendaEvento_companyId_devolucaoId_criadaEm_idx" ON "DevolucaoVendaEvento"("companyId", "devolucaoId", "criadaEm");

-- CreateIndex
CREATE UNIQUE INDEX "DevolucaoVendaEvento_companyId_devolucaoId_operacaoId_key" ON "DevolucaoVendaEvento"("companyId", "devolucaoId", "operacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "ContaPagar_companyId_id_key" ON "ContaPagar"("companyId", "id");

-- AddForeignKey
ALTER TABLE "DevolucaoVenda" ADD CONSTRAINT "DevolucaoVenda_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "VendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucaoVenda" ADD CONSTRAINT "DevolucaoVenda_companyId_contaPagarId_fkey" FOREIGN KEY ("companyId", "contaPagarId") REFERENCES "ContaPagar"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucaoVendaItem" ADD CONSTRAINT "DevolucaoVendaItem_companyId_devolucaoId_fkey" FOREIGN KEY ("companyId", "devolucaoId") REFERENCES "DevolucaoVenda"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucaoVendaItem" ADD CONSTRAINT "DevolucaoVendaItem_pedidoItemId_fkey" FOREIGN KEY ("pedidoItemId") REFERENCES "PedidoVendaItem"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DevolucaoVendaEvento" ADD CONSTRAINT "DevolucaoVendaEvento_companyId_devolucaoId_fkey" FOREIGN KEY ("companyId", "devolucaoId") REFERENCES "DevolucaoVenda"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DevolucaoVenda"
  ADD CHECK (status IN ('solicitada','recebida','cancelada')),
  ADD CHECK ("valorTotal" >= 0),
  ADD CHECK ((status = 'recebida') = ("recebidaEm" IS NOT NULL));
ALTER TABLE "DevolucaoVendaItem"
  ADD CHECK (quantidade > 0 AND conferida BETWEEN 0 AND quantidade),
  ADD CHECK (condicao IS NULL OR condicao IN ('revenda','avariada')),
  ADD CHECK (valor >= 0),
  ADD CHECK (("fotoId" IS NULL) = ("fotoTipo" IS NULL)),
  ADD CHECK ("fotoBytes" IS NULL OR "fotoBytes" BETWEEN 1 AND 3145728);

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'devolucao-venda', 'view', 'devolucao-venda:view'),
  (gen_random_uuid()::text, 'devolucao-venda', 'create', 'devolucao-venda:create'),
  (gen_random_uuid()::text, 'devolucao-venda', 'edit', 'devolucao-venda:edit'),
  (gen_random_uuid()::text, 'conferir-devolucao', 'view', 'conferir-devolucao:view'),
  (gen_random_uuid()::text, 'conferir-devolucao', 'approve', 'conferir-devolucao:approve')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module IN ('devolucao-venda','conferir-devolucao')
ON CONFLICT DO NOTHING;
