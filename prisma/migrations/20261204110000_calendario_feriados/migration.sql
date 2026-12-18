CREATE TABLE "CalendarioFeriados" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "ano" INTEGER NOT NULL,
    "decisoes" JSONB NOT NULL DEFAULT '{}',
    "locais" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CalendarioFeriados_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CalendarioFeriados_companyId_ano_key" ON "CalendarioFeriados"("companyId", "ano");
ALTER TABLE "CalendarioFeriados" ADD CONSTRAINT "CalendarioFeriados_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
