-- CreateTable
CREATE TABLE "FuncionarioAcesso" (
    "funcionarioId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,

    CONSTRAINT "FuncionarioAcesso_pkey" PRIMARY KEY ("funcionarioId")
);

-- CreateTable
CREATE TABLE "AdmissaoRh" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cargoId" TEXT NOT NULL,
    "jornadaId" TEXT,
    "funcionarioId" TEXT,
    "cpf" VARCHAR(11) NOT NULL,
    "nome" VARCHAR(200),
    "rg" VARCHAR(40),
    "email" VARCHAR(254),
    "telefone" VARCHAR(20),
    "dataNascimento" DATE,
    "dataAdmissao" DATE NOT NULL,
    "estadoCivil" VARCHAR(24),
    "grauInstrucao" VARCHAR(2),
    "nacionalidade" VARCHAR(80),
    "sexo" VARCHAR(1),
    "pis" VARCHAR(11),
    "cep" VARCHAR(8),
    "logradouro" VARCHAR(160),
    "numero" VARCHAR(24),
    "bairro" VARCHAR(120),
    "cidade" VARCHAR(120),
    "uf" VARCHAR(2),
    "filhosMenores14" INTEGER NOT NULL DEFAULT 0,
    "dependentesIrrf" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL,
    "statusAcesso" TEXT NOT NULL DEFAULT 'aguardando',
    "senhaHash" VARCHAR(72),
    "tokenHash" VARCHAR(64),
    "tokenExpiraEm" TIMESTAMP(3),
    "motivoRevisao" VARCHAR(500),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AdmissaoRh_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdmissaoRhArquivo" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "admissaoId" TEXT NOT NULL,
    "tipoDocumento" VARCHAR(40) NOT NULL,
    "nomeOriginal" VARCHAR(180) NOT NULL,
    "mimeType" VARCHAR(30) NOT NULL,
    "tamanhoBytes" INTEGER NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdmissaoRhArquivo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdmissaoRhEvento" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "admissaoId" TEXT NOT NULL,
    "usuarioId" TEXT,
    "acao" VARCHAR(40) NOT NULL,
    "motivo" VARCHAR(500),
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdmissaoRhEvento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "FuncionarioAcesso_userId_companyId_key" ON "FuncionarioAcesso"("userId", "companyId");

-- CreateIndex
CREATE UNIQUE INDEX "FuncionarioAcesso_companyId_funcionarioId_key" ON "FuncionarioAcesso"("companyId", "funcionarioId");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissaoRh_tokenHash_key" ON "AdmissaoRh"("tokenHash");

-- CreateIndex
CREATE INDEX "AdmissaoRh_companyId_status_criadoEm_idx" ON "AdmissaoRh"("companyId", "status", "criadoEm");

-- CreateIndex
CREATE INDEX "AdmissaoRh_companyId_statusAcesso_idx" ON "AdmissaoRh"("companyId", "statusAcesso");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissaoRh_companyId_id_key" ON "AdmissaoRh"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AdmissaoRh_companyId_funcionarioId_key" ON "AdmissaoRh"("companyId", "funcionarioId");

-- CreateIndex
CREATE INDEX "AdmissaoRhArquivo_companyId_admissaoId_tipoDocumento_idx" ON "AdmissaoRhArquivo"("companyId", "admissaoId", "tipoDocumento");

-- CreateIndex
CREATE INDEX "AdmissaoRhEvento_companyId_admissaoId_criadoEm_idx" ON "AdmissaoRhEvento"("companyId", "admissaoId", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "Funcionario_companyId_id_key" ON "Funcionario"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Cargo_companyId_id_key" ON "Cargo"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Jornada_companyId_id_key" ON "Jornada"("companyId", "id");

-- AddForeignKey
ALTER TABLE "FuncionarioAcesso" ADD CONSTRAINT "FuncionarioAcesso_userId_companyId_fkey" FOREIGN KEY ("userId", "companyId") REFERENCES "UserCompany"("userId", "companyId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FuncionarioAcesso" ADD CONSTRAINT "FuncionarioAcesso_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRh" ADD CONSTRAINT "AdmissaoRh_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRh" ADD CONSTRAINT "AdmissaoRh_companyId_cargoId_fkey" FOREIGN KEY ("companyId", "cargoId") REFERENCES "Cargo"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRh" ADD CONSTRAINT "AdmissaoRh_companyId_jornadaId_fkey" FOREIGN KEY ("companyId", "jornadaId") REFERENCES "Jornada"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRh" ADD CONSTRAINT "AdmissaoRh_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRhArquivo" ADD CONSTRAINT "AdmissaoRhArquivo_companyId_admissaoId_fkey" FOREIGN KEY ("companyId", "admissaoId") REFERENCES "AdmissaoRh"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdmissaoRhEvento" ADD CONSTRAINT "AdmissaoRhEvento_companyId_admissaoId_fkey" FOREIGN KEY ("companyId", "admissaoId") REFERENCES "AdmissaoRh"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE UNIQUE INDEX "AdmissaoRh_cpf_em_andamento_key" ON "AdmissaoRh" ("companyId", cpf)
  WHERE status IN ('aguardando_contratado', 'em_conferencia');
ALTER TABLE "AdmissaoRh"
  ADD CHECK (status IN ('aguardando_contratado', 'em_conferencia', 'concluida', 'cancelada')),
  ADD CHECK ("statusAcesso" IN ('aguardando', 'pendente', 'liberado', 'recusado')),
  ADD CHECK (("tokenHash" IS NULL) = ("tokenExpiraEm" IS NULL)),
  ADD CHECK ((status = 'concluida') = ("funcionarioId" IS NOT NULL));
ALTER TABLE "AdmissaoRhArquivo" ADD CHECK ("tamanhoBytes" BETWEEN 1 AND 5242880);

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'admissao-rh', 'view', 'admissao-rh:view'),
  (gen_random_uuid()::text, 'admissao-rh', 'create', 'admissao-rh:create'),
  (gen_random_uuid()::text, 'admissao-rh', 'edit', 'admissao-rh:edit'),
  (gen_random_uuid()::text, 'admissao-rh', 'approve', 'admissao-rh:approve')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module = 'admissao-rh'
ON CONFLICT DO NOTHING;
