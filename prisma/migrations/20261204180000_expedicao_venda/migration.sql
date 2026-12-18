CREATE UNIQUE INDEX "VendaCaixa_companyId_id_key" ON "VendaCaixa" ("companyId", "id");
CREATE TABLE "ExpedicaoVenda" (
  "vendaId" TEXT PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "agendadaPara" DATE,
  "hora" VARCHAR(5),
  "entregadorId" TEXT,
  "saiuEm" TIMESTAMP(3),
  "entregueEm" TIMESTAMP(3),
  "saiuPorId" TEXT,
  "entreguePorId" TEXT,
  "recebidoPor" VARCHAR(150),
  "retiradaHash" TEXT,
  "retiradaExpiraEm" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ExpedicaoVenda_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId")
    REFERENCES "VendaCaixa" ("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "ExpedicaoVenda_companyId_vendaId_key" ON "ExpedicaoVenda" ("companyId", "vendaId");
CREATE UNIQUE INDEX "ExpedicaoVenda_retiradaHash_key" ON "ExpedicaoVenda" ("retiradaHash");
CREATE INDEX "ExpedicaoVenda_companyId_agendadaPara_idx" ON "ExpedicaoVenda" ("companyId", "agendadaPara");
CREATE TABLE "ExpedicaoVendaEvento" (
  "id" TEXT PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "vendaId" TEXT NOT NULL,
  "acao" TEXT NOT NULL,
  "usuarioId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ExpedicaoVendaEvento_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId")
    REFERENCES "ExpedicaoVenda" ("companyId", "vendaId") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "ExpedicaoVendaEvento_companyId_vendaId_createdAt_idx"
  ON "ExpedicaoVendaEvento" ("companyId", "vendaId", "createdAt");
