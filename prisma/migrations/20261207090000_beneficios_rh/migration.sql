-- CreateTable
CREATE TABLE "ValeTransporteConfig" (
    "companyId" TEXT NOT NULL,
    "tetoDia" DECIMAL(10,2),

    CONSTRAINT "ValeTransporteConfig_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "LinhaTransporteRh" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "nome" VARCHAR(180) NOT NULL,
    "tipo" VARCHAR(16) NOT NULL,
    "tarifa" DECIMAL(10,2) NOT NULL,
    "ativa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "LinhaTransporteRh_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ValeTransporteRegistro" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "tipo" VARCHAR(12) NOT NULL,
    "opta" BOOLEAN NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "motivo" VARCHAR(300),
    "operacaoId" TEXT NOT NULL,
    "declaracaoId" TEXT,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ValeTransporteRegistro_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ValeTransporteTrecho" (
    "companyId" TEXT NOT NULL,
    "registroId" TEXT NOT NULL,
    "linhaId" TEXT NOT NULL,
    "repeticoes" INTEGER NOT NULL,
    "tarifaGravada" DECIMAL(10,2) NOT NULL,

    CONSTRAINT "ValeTransporteTrecho_pkey" PRIMARY KEY ("registroId","linhaId")
);

-- CreateTable
CREATE TABLE "FeriasPeriodo" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "inicio" DATE NOT NULL,
    "fim" DATE NOT NULL,
    "faltas" INTEGER NOT NULL,
    "observacao" VARCHAR(300) NOT NULL,
    "usuarioId" TEXT NOT NULL,

    CONSTRAINT "FeriasPeriodo_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeriasProgramacao" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "periodoId" TEXT NOT NULL,
    "inicio" DATE NOT NULL,
    "fim" DATE NOT NULL,
    "dias" INTEGER NOT NULL,
    "abonoDias" INTEGER NOT NULL DEFAULT 0,
    "descansoSemanal" INTEGER NOT NULL,
    "concordancia" BOOLEAN NOT NULL DEFAULT false,
    "avisoEm" DATE,
    "observacao" VARCHAR(300),
    "criadoPor" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "canceladoEm" TIMESTAMP(3),
    "canceladoPor" TEXT,
    "motivoCancelamento" VARCHAR(300),
    "operacaoId" TEXT NOT NULL,

    CONSTRAINT "FeriasProgramacao_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "LinhaTransporteRh_companyId_ativa_nome_idx" ON "LinhaTransporteRh"("companyId", "ativa", "nome");

-- CreateIndex
CREATE UNIQUE INDEX "LinhaTransporteRh_companyId_id_key" ON "LinhaTransporteRh"("companyId", "id");

-- CreateIndex
CREATE INDEX "ValeTransporteRegistro_companyId_funcionarioId_tipo_criadoE_idx" ON "ValeTransporteRegistro"("companyId", "funcionarioId", "tipo", "criadoEm");

-- CreateIndex
CREATE UNIQUE INDEX "ValeTransporteRegistro_companyId_id_key" ON "ValeTransporteRegistro"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ValeTransporteRegistro_companyId_funcionarioId_id_key" ON "ValeTransporteRegistro"("companyId", "funcionarioId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ValeTransporteRegistro_companyId_funcionarioId_operacaoId_key" ON "ValeTransporteRegistro"("companyId", "funcionarioId", "operacaoId");

-- CreateIndex
CREATE INDEX "ValeTransporteTrecho_companyId_linhaId_idx" ON "ValeTransporteTrecho"("companyId", "linhaId");

-- CreateIndex
CREATE UNIQUE INDEX "FeriasPeriodo_companyId_id_key" ON "FeriasPeriodo"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "FeriasPeriodo_companyId_funcionarioId_inicio_key" ON "FeriasPeriodo"("companyId", "funcionarioId", "inicio");

-- CreateIndex
CREATE INDEX "FeriasProgramacao_companyId_periodoId_inicio_idx" ON "FeriasProgramacao"("companyId", "periodoId", "inicio");

-- CreateIndex
CREATE UNIQUE INDEX "FeriasProgramacao_companyId_periodoId_operacaoId_key" ON "FeriasProgramacao"("companyId", "periodoId", "operacaoId");

-- AddForeignKey
ALTER TABLE "ValeTransporteConfig" ADD CONSTRAINT "ValeTransporteConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "LinhaTransporteRh" ADD CONSTRAINT "LinhaTransporteRh_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValeTransporteRegistro" ADD CONSTRAINT "ValeTransporteRegistro_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValeTransporteRegistro" ADD CONSTRAINT "ValeTransporteRegistro_companyId_funcionarioId_declaracaoI_fkey" FOREIGN KEY ("companyId", "funcionarioId", "declaracaoId") REFERENCES "ValeTransporteRegistro"("companyId", "funcionarioId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValeTransporteTrecho" ADD CONSTRAINT "ValeTransporteTrecho_companyId_registroId_fkey" FOREIGN KEY ("companyId", "registroId") REFERENCES "ValeTransporteRegistro"("companyId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ValeTransporteTrecho" ADD CONSTRAINT "ValeTransporteTrecho_companyId_linhaId_fkey" FOREIGN KEY ("companyId", "linhaId") REFERENCES "LinhaTransporteRh"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeriasPeriodo" ADD CONSTRAINT "FeriasPeriodo_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeriasProgramacao" ADD CONSTRAINT "FeriasProgramacao_companyId_periodoId_fkey" FOREIGN KEY ("companyId", "periodoId") REFERENCES "FeriasPeriodo"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "LinhaTransporteRh_nome_ci_key" ON "LinhaTransporteRh" ("companyId", lower(nome));
ALTER TABLE "LinhaTransporteRh"
  ADD CHECK (tipo IN ('onibus','metro','brt','trem','outro')),
  ADD CHECK (tarifa > 0 AND tarifa <= 100);
ALTER TABLE "ValeTransporteConfig" ADD CHECK ("tetoDia" IS NULL OR "tetoDia" > 0);
ALTER TABLE "ValeTransporteRegistro"
  ADD CHECK (tipo IN ('declaracao','aprovacao')),
  ADD CHECK ("declaracaoId" IS NULL OR tipo = 'aprovacao');
ALTER TABLE "ValeTransporteTrecho" ADD CHECK (repeticoes BETWEEN 1 AND 8), ADD CHECK ("tarifaGravada" > 0);
ALTER TABLE "FeriasPeriodo" ADD CHECK (faltas BETWEEN 0 AND 366), ADD CHECK (fim >= inicio);
ALTER TABLE "FeriasProgramacao"
  ADD CHECK (dias BETWEEN 5 AND 30), ADD CHECK ("abonoDias" BETWEEN 0 AND 10),
  ADD CHECK ("descansoSemanal" BETWEEN 0 AND 6),
  ADD CHECK (fim - inicio = dias - 1),
  ADD CHECK (("canceladoEm" IS NULL) = ("canceladoPor" IS NULL));

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'beneficios-rh', 'view', 'beneficios-rh:view'),
  (gen_random_uuid()::text, 'beneficios-rh', 'edit', 'beneficios-rh:edit'),
  (gen_random_uuid()::text, 'beneficios-rh', 'approve', 'beneficios-rh:approve')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module = 'beneficios-rh'
ON CONFLICT DO NOTHING;
