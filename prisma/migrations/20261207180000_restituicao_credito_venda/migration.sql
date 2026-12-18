ALTER TABLE "DevolucaoVenda" ADD COLUMN "creditoRestituido" DECIMAL(18,2) NOT NULL DEFAULT 0,
  ADD CONSTRAINT "DevolucaoVenda_creditoRestituido_check" CHECK ("creditoRestituido" BETWEEN 0 AND "valorTotal");

CREATE TABLE "CreditoClienteRestituicao" (
  "companyId" TEXT NOT NULL,
  "devolucaoId" TEXT NOT NULL,
  "pagamentoId" TEXT NOT NULL,
  "tituloId" TEXT NOT NULL,
  "valor" DECIMAL(18,2) NOT NULL CHECK ("valor" > 0),
  CONSTRAINT "CreditoClienteRestituicao_pkey" PRIMARY KEY ("companyId", "devolucaoId", "pagamentoId", "tituloId"),
  CONSTRAINT "CreditoClienteRestituicao_devolucao_fkey" FOREIGN KEY ("companyId", "devolucaoId")
    REFERENCES "DevolucaoVenda"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "CreditoClienteRestituicao_uso_fkey" FOREIGN KEY ("companyId", "pagamentoId", "tituloId")
    REFERENCES "CreditoClienteUso"("companyId", "pagamentoId", "tituloId") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "CreditoClienteRestituicao_uso_idx" ON "CreditoClienteRestituicao"("companyId", "pagamentoId", "tituloId");
