CREATE TABLE "Funcionario" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "pessoaId" TEXT NOT NULL,
    "cargoId" TEXT NOT NULL,
    "jornadaId" TEXT,
    "dataAdmissao" TEXT NOT NULL,
    "contratoExperiencia" TEXT,
    "dataDesligamento" TEXT,
    "tipoDesligamento" TEXT,
    "ativo" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Funcionario_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Funcionario_pessoaId_key" ON "Funcionario"("pessoaId");
CREATE INDEX "Funcionario_companyId_ativo_idx" ON "Funcionario"("companyId", "ativo");
CREATE INDEX "Funcionario_companyId_cargoId_idx" ON "Funcionario"("companyId", "cargoId");
ALTER TABLE "Funcionario" ADD CONSTRAINT "Funcionario_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Funcionario" ADD CONSTRAINT "Funcionario_pessoaId_fkey" FOREIGN KEY ("pessoaId") REFERENCES "Pessoa"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Funcionario" ADD CONSTRAINT "Funcionario_cargoId_fkey" FOREIGN KEY ("cargoId") REFERENCES "Cargo"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "Funcionario" ADD CONSTRAINT "Funcionario_jornadaId_fkey" FOREIGN KEY ("jornadaId") REFERENCES "Jornada"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
