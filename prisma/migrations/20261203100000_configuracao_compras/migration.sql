CREATE TABLE "ConfiguracaoCompras" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "limiteMensalPadrao" DECIMAL(15,2),
    "limitesPorMes" JSONB NOT NULL DEFAULT '{}',
    "limitesFornecedor" JSONB NOT NULL DEFAULT '[]',
    "limitesMarca" JSONB NOT NULL DEFAULT '[]',
    "politica" TEXT NOT NULL DEFAULT 'exigir_aprovacao',
    "alcadaAprovacao" DECIMAL(15,2),
    "alertaPercentual" INTEGER NOT NULL DEFAULT 80,
    "metas" JSONB NOT NULL DEFAULT '{}',
    "metasVolumeFornecedor" JSONB NOT NULL DEFAULT '[]',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ConfiguracaoCompras_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ConfiguracaoCompras_companyId_key" ON "ConfiguracaoCompras"("companyId");
ALTER TABLE "ConfiguracaoCompras" ADD CONSTRAINT "ConfiguracaoCompras_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PedidoCompra" ADD COLUMN "aprovadoEm" TIMESTAMP(3);
