-- AlterTable
ALTER TABLE "NotaFiscalEmissao" ADD COLUMN     "troco" DECIMAL(18,2) NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "NotaFiscalEmissaoPagamento" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "notaId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "forma" VARCHAR(2) NOT NULL,
    "valor" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "NotaFiscalEmissaoPagamento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "NotaFiscalEmissaoPagamento_companyId_notaId_ordem_key" ON "NotaFiscalEmissaoPagamento"("companyId", "notaId", "ordem");

-- AddForeignKey
ALTER TABLE "NotaFiscalEmissaoPagamento" ADD CONSTRAINT "NotaFiscalEmissaoPagamento_companyId_notaId_fkey" FOREIGN KEY ("companyId", "notaId") REFERENCES "NotaFiscalEmissao"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "NotaFiscalEmissao" ADD CHECK ("troco" >= 0);
ALTER TABLE "NotaFiscalEmissaoPagamento" ADD CHECK ("ordem" BETWEEN 0 AND 2 AND "forma" IN ('01','03','04','15','17','20') AND "valor" > 0);
