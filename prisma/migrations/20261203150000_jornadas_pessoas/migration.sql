CREATE TABLE "Jornada" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "nome" TEXT NOT NULL,
    "dias" TEXT[],
    "periodos" JSONB NOT NULL,
    "toleranciaMinutos" INTEGER NOT NULL DEFAULT 10,
    "compensacao" TEXT NOT NULL,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Jornada_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Jornada_companyId_nome_key" ON "Jornada"("companyId", "nome");
CREATE INDEX "Jornada_companyId_ativo_idx" ON "Jornada"("companyId", "ativo");
ALTER TABLE "Jornada" ADD CONSTRAINT "Jornada_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
