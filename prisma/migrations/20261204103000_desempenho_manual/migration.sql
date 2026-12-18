CREATE TABLE "DesempenhoLancamento" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "competencia" TEXT NOT NULL,
    "metricaId" TEXT NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DesempenhoLancamento_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "DesempenhoLancamento_funcionarioId_competencia_metricaId_key" ON "DesempenhoLancamento"("funcionarioId", "competencia", "metricaId");
CREATE INDEX "DesempenhoLancamento_companyId_competencia_idx" ON "DesempenhoLancamento"("companyId", "competencia");
ALTER TABLE "DesempenhoLancamento" ADD CONSTRAINT "DesempenhoLancamento_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "DesempenhoLancamento" ADD CONSTRAINT "DesempenhoLancamento_funcionarioId_fkey" FOREIGN KEY ("funcionarioId") REFERENCES "Funcionario"("id") ON DELETE CASCADE ON UPDATE CASCADE;
