-- CreateTable
CREATE TABLE "ConvocacaoMissaoVendaItem" (
    "companyId" TEXT NOT NULL,
    "convocacaoId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "caixa" INTEGER NOT NULL,

    CONSTRAINT "ConvocacaoMissaoVendaItem_pkey" PRIMARY KEY ("companyId","convocacaoId","vendaId")
);

-- CreateIndex
CREATE INDEX "ConvocacaoMissaoVendaItem_companyId_vendaId_idx" ON "ConvocacaoMissaoVendaItem"("companyId", "vendaId");

-- CreateIndex
CREATE UNIQUE INDEX "ConvocacaoMissaoVendaItem_companyId_convocacaoId_caixa_key" ON "ConvocacaoMissaoVendaItem"("companyId", "convocacaoId", "caixa");

-- CreateIndex
CREATE UNIQUE INDEX "ConvocacaoMissaoVenda_companyId_id_key" ON "ConvocacaoMissaoVenda"("companyId", "id");

-- AddForeignKey
ALTER TABLE "ConvocacaoMissaoVendaItem" ADD CONSTRAINT "ConvocacaoMissaoVendaItem_companyId_convocacaoId_fkey" FOREIGN KEY ("companyId", "convocacaoId") REFERENCES "ConvocacaoMissaoVenda"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ConvocacaoMissaoVendaItem" ADD CONSTRAINT "ConvocacaoMissaoVendaItem_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "VendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ConvocacaoMissaoVendaItem" ADD CHECK ("caixa" BETWEEN 2 AND 5);
