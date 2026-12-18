-- AlterTable
ALTER TABLE "MissaoVenda" ADD COLUMN     "caixaLote" INTEGER,
ADD COLUMN     "loteId" TEXT;

-- CreateTable
CREATE TABLE "LoteSeparacaoVenda" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "separadorId" TEXT NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "LoteSeparacaoVenda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoteSeparacaoVenda_companyId_id_key" ON "LoteSeparacaoVenda"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "LoteSeparacaoVenda_companyId_operacaoId_key" ON "LoteSeparacaoVenda"("companyId", "operacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "MissaoVenda_companyId_loteId_caixaLote_key" ON "MissaoVenda"("companyId", "loteId", "caixaLote");

-- AddForeignKey
ALTER TABLE "LoteSeparacaoVenda" ADD CONSTRAINT "LoteSeparacaoVenda_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissaoVenda" ADD CONSTRAINT "MissaoVenda_companyId_loteId_fkey" FOREIGN KEY ("companyId", "loteId") REFERENCES "LoteSeparacaoVenda"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "MissaoVenda" ADD CHECK (("loteId" IS NULL) = ("caixaLote" IS NULL) AND ("caixaLote" IS NULL OR "caixaLote" BETWEEN 1 AND 5));
