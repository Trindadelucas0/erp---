CREATE TABLE "Cargo" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "descricao" TEXT NOT NULL DEFAULT '',
    "cbo" TEXT NOT NULL DEFAULT '',
    "funcoes" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "metricas" JSONB NOT NULL DEFAULT '[]',
    "descontoMaximo" DECIMAL(5,2),
    "insalubridade" TEXT NOT NULL DEFAULT 'nao',
    "periculosidade" BOOLEAN NOT NULL DEFAULT false,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Cargo_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Cargo_companyId_nome_key" ON "Cargo"("companyId", "nome");
CREATE INDEX "Cargo_companyId_ativo_idx" ON "Cargo"("companyId", "ativo");
ALTER TABLE "Cargo" ADD CONSTRAINT "Cargo_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
