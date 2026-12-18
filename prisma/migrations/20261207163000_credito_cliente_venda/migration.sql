-- CreateTable
CREATE TABLE "CreditoClienteUso" (
    "companyId" TEXT NOT NULL,
    "pagamentoId" TEXT NOT NULL,
    "tituloId" TEXT NOT NULL,
    "valor" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "CreditoClienteUso_pkey" PRIMARY KEY ("companyId","pagamentoId","tituloId")
);

-- CreateIndex
CREATE INDEX "CreditoClienteUso_companyId_tituloId_idx" ON "CreditoClienteUso"("companyId", "tituloId");

-- CreateIndex
CREATE UNIQUE INDEX "PagamentoVendaCaixa_companyId_id_key" ON "PagamentoVendaCaixa"("companyId", "id");

-- AddForeignKey
ALTER TABLE "CreditoClienteUso" ADD CONSTRAINT "CreditoClienteUso_companyId_pagamentoId_fkey" FOREIGN KEY ("companyId", "pagamentoId") REFERENCES "PagamentoVendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CreditoClienteUso" ADD CONSTRAINT "CreditoClienteUso_companyId_tituloId_fkey" FOREIGN KEY ("companyId", "tituloId") REFERENCES "ContaPagar"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CreditoClienteUso" ADD CHECK ("valor" > 0);
ALTER TABLE "PagamentoVendaCaixa" DROP CONSTRAINT "PagamentoVendaCaixa_check",
  ADD CONSTRAINT "PagamentoVendaCaixa_check" CHECK (
    "valor" > 0 AND "ordem" BETWEEN 0 AND 2
    AND "forma" IN ('dinheiro','pix','cartao_credito','cartao_debito','credito_cliente')
    AND ("forma" = 'dinheiro') = ("turnoId" IS NOT NULL)
    AND ("forma" = 'dinheiro') = ("valorEntregue" IS NOT NULL)
    AND ("valorEntregue" IS NULL OR "valorEntregue" >= "valor")
    AND ("forma" IN ('cartao_credito','cartao_debito')) = ("cartaoPagamentoId" IS NOT NULL)
  );
ALTER TABLE "NotaFiscalEmissaoPagamento" DROP CONSTRAINT "NotaFiscalEmissaoPagamento_check",
  ADD CONSTRAINT "NotaFiscalEmissaoPagamento_check" CHECK ("ordem" BETWEEN 0 AND 2 AND "forma" IN ('01','03','04','15','17','20','21') AND "valor" > 0);
