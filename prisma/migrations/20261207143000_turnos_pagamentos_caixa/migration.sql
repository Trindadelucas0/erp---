-- AlterTable
ALTER TABLE "VendaCaixa" ADD COLUMN     "operacaoCaixaHash" VARCHAR(64),
ADD COLUMN     "operacaoCaixaId" TEXT;

-- CreateTable
CREATE TABLE "TurnoCaixa" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "operadorId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "carteiraId" TEXT NOT NULL,
    "valorAbertura" DECIMAL(15,2) NOT NULL,
    "valorContado" DECIMAL(15,2),
    "abertoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "fechadoEm" TIMESTAMP(3),

    CONSTRAINT "TurnoCaixa_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PagamentoVendaCaixa" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "forma" VARCHAR(22) NOT NULL,
    "valor" DECIMAL(15,2) NOT NULL,
    "valorEntregue" DECIMAL(15,2),
    "cartaoPagamentoId" TEXT,
    "turnoId" TEXT,
    "contaReceberId" TEXT NOT NULL,

    CONSTRAINT "PagamentoVendaCaixa_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaixa_companyId_id_key" ON "TurnoCaixa"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "TurnoCaixa_companyId_numero_key" ON "TurnoCaixa"("companyId", "numero");

-- CreateIndex
CREATE INDEX "PagamentoVendaCaixa_companyId_turnoId_idx" ON "PagamentoVendaCaixa"("companyId", "turnoId");

-- CreateIndex
CREATE UNIQUE INDEX "PagamentoVendaCaixa_companyId_vendaId_ordem_key" ON "PagamentoVendaCaixa"("companyId", "vendaId", "ordem");

-- CreateIndex
CREATE UNIQUE INDEX "PagamentoVendaCaixa_companyId_contaReceberId_key" ON "PagamentoVendaCaixa"("companyId", "contaReceberId");

-- CreateIndex
CREATE UNIQUE INDEX "ContaReceber_companyId_id_key" ON "ContaReceber"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ContaEmpresa_companyId_id_key" ON "ContaEmpresa"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "CartaoPagamento_companyId_id_key" ON "CartaoPagamento"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "VendaCaixa_companyId_operacaoCaixaId_key" ON "VendaCaixa"("companyId", "operacaoCaixaId");

-- AddForeignKey
ALTER TABLE "TurnoCaixa" ADD CONSTRAINT "TurnoCaixa_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TurnoCaixa" ADD CONSTRAINT "TurnoCaixa_companyId_carteiraId_fkey" FOREIGN KEY ("companyId", "carteiraId") REFERENCES "ContaEmpresa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVendaCaixa" ADD CONSTRAINT "PagamentoVendaCaixa_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "VendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVendaCaixa" ADD CONSTRAINT "PagamentoVendaCaixa_companyId_cartaoPagamentoId_fkey" FOREIGN KEY ("companyId", "cartaoPagamentoId") REFERENCES "CartaoPagamento"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVendaCaixa" ADD CONSTRAINT "PagamentoVendaCaixa_companyId_turnoId_fkey" FOREIGN KEY ("companyId", "turnoId") REFERENCES "TurnoCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PagamentoVendaCaixa" ADD CONSTRAINT "PagamentoVendaCaixa_companyId_contaReceberId_fkey" FOREIGN KEY ("companyId", "contaReceberId") REFERENCES "ContaReceber"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "TurnoCaixa_operador_aberto_key" ON "TurnoCaixa"("companyId", "operadorId") WHERE "fechadoEm" IS NULL;
ALTER TABLE "TurnoCaixa" ADD CHECK ("valorAbertura" >= 0 AND "valorContado" >= 0 AND ("fechadoEm" IS NULL) = ("valorContado" IS NULL));
ALTER TABLE "VendaCaixa" ADD CHECK (("operacaoCaixaId" IS NULL) = ("operacaoCaixaHash" IS NULL));
ALTER TABLE "PagamentoVendaCaixa" ADD CHECK (
  "valor" > 0 AND "ordem" BETWEEN 0 AND 2
  AND "forma" IN ('dinheiro', 'pix', 'cartao_credito', 'cartao_debito')
  AND ("forma" = 'dinheiro') = ("turnoId" IS NOT NULL)
  AND ("forma" = 'dinheiro') = ("valorEntregue" IS NOT NULL)
  AND ("valorEntregue" IS NULL OR "valorEntregue" >= "valor")
  AND ("forma" IN ('cartao_credito', 'cartao_debito')) = ("cartaoPagamentoId" IS NOT NULL)
);
