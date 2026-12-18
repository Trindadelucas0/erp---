-- CreateTable
CREATE TABLE "ConvocacaoMissaoVenda" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "separadorId" TEXT NOT NULL,
    "estado" VARCHAR(12) NOT NULL,
    "criadaEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "venceEm" TIMESTAMP(3) NOT NULL,
    "encerradaEm" TIMESTAMP(3),

    CONSTRAINT "ConvocacaoMissaoVenda_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ConvocacaoMissaoVenda_companyId_separadorId_encerradaEm_idx" ON "ConvocacaoMissaoVenda"("companyId", "separadorId", "encerradaEm");

-- CreateIndex
CREATE INDEX "ConvocacaoMissaoVenda_companyId_vendaId_estado_idx" ON "ConvocacaoMissaoVenda"("companyId", "vendaId", "estado");

-- CreateIndex
CREATE INDEX "ConvocacaoMissaoVenda_companyId_estado_venceEm_idx" ON "ConvocacaoMissaoVenda"("companyId", "estado", "venceEm");

-- AddForeignKey
ALTER TABLE "ConvocacaoMissaoVenda" ADD CONSTRAINT "ConvocacaoMissaoVenda_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "VendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ConvocacaoMissaoVenda" ADD CHECK ("estado" IN ('ofertada','aceita','recusada','expirada')
  AND ("estado" = 'ofertada') = ("encerradaEm" IS NULL) AND "venceEm" >= "criadaEm");
CREATE UNIQUE INDEX "ConvocacaoMissaoVenda_venda_aberta_key" ON "ConvocacaoMissaoVenda"("companyId", "vendaId") WHERE "estado" = 'ofertada';
CREATE UNIQUE INDEX "ConvocacaoMissaoVenda_operador_aberta_key" ON "ConvocacaoMissaoVenda"("companyId", "separadorId") WHERE "estado" = 'ofertada';
