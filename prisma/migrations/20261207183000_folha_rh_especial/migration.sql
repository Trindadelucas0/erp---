ALTER TABLE "ContrachequeRh" ADD COLUMN "tipo" VARCHAR(12) NOT NULL DEFAULT 'mensal',
  ADD CHECK ("tipo" IN ('mensal', 'rescisao'));
CREATE UNIQUE INDEX "ContrachequeRh_competencia_tipo_key" ON "ContrachequeRh"("companyId", "funcionarioId", "competencia", "tipo");
DROP INDEX "ContrachequeRh_companyId_funcionarioId_competencia_key";

CREATE TABLE "RegraFolhaRh" (
  "companyId" TEXT NOT NULL REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "vigencia" VARCHAR(7) NOT NULL CHECK ("vigencia" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
  "divisorHoras" INTEGER NOT NULL CHECK ("divisorHoras" BETWEEN 1 AND 220),
  "extraUtil" DECIMAL(6,2) NOT NULL CHECK ("extraUtil" BETWEEN 50 AND 500),
  "extraDescanso" DECIMAL(6,2) NOT NULL CHECK ("extraDescanso" BETWEEN 100 AND 500),
  "baseInsalubridade" DECIMAL(14,2) NOT NULL CHECK ("baseInsalubridade" >= 0),
  "atualizadoEm" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "RegraFolhaRh_pkey" PRIMARY KEY ("companyId", "vigencia")
);
