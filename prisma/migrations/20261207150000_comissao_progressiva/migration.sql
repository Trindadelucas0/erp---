-- AlterTable
ALTER TABLE "ComissaoVendasRegra" ALTER COLUMN "percentual" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ComissaoVendasFaixa" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "regraId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "ate" DECIMAL(16,2),
    "percentual" DECIMAL(7,4) NOT NULL,

    CONSTRAINT "ComissaoVendasFaixa_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComissaoVendasFaixa_companyId_regraId_ordem_key" ON "ComissaoVendasFaixa"("companyId", "regraId", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "ComissaoVendasRegra_companyId_id_key" ON "ComissaoVendasRegra"("companyId", "id");

-- AddForeignKey
ALTER TABLE "ComissaoVendasFaixa" ADD CONSTRAINT "ComissaoVendasFaixa_companyId_regraId_fkey" FOREIGN KEY ("companyId", "regraId") REFERENCES "ComissaoVendasRegra"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ComissaoVendasFaixa" ADD CHECK ("ordem" BETWEEN 0 AND 11 AND ("ate" IS NULL OR "ate" > 0) AND "percentual" BETWEEN 0 AND 100);
CREATE UNIQUE INDEX "ComissaoVendasFaixa_ultima_key" ON "ComissaoVendasFaixa"("companyId", "regraId") WHERE "ate" IS NULL;
