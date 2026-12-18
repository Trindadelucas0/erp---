-- CreateTable
CREATE TABLE "SalarioCargoRh" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "cargoId" TEXT NOT NULL,
    "vigencia" VARCHAR(7) NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SalarioCargoRh_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContrachequeRh" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "competencia" VARCHAR(7) NOT NULL,
    "nomeFuncionario" VARCHAR(300) NOT NULL,
    "nomeCargo" VARCHAR(300) NOT NULL,
    "proventos" DECIMAL(14,2) NOT NULL,
    "descontos" DECIMAL(14,2) NOT NULL,
    "liquido" DECIMAL(14,2) NOT NULL,
    "revisao" INTEGER NOT NULL DEFAULT 1,
    "liberadoEm" TIMESTAMP(3),
    "liberadoPor" TEXT,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ContrachequeRh_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ContrachequeRhLinha" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "contrachequeId" TEXT NOT NULL,
    "ordem" INTEGER NOT NULL,
    "tipo" VARCHAR(12) NOT NULL,
    "descricao" VARCHAR(150) NOT NULL,
    "valor" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "ContrachequeRhLinha_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "SalarioCargoRh_companyId_cargoId_vigencia_key" ON "SalarioCargoRh"("companyId", "cargoId", "vigencia");

-- CreateIndex
CREATE INDEX "ContrachequeRh_companyId_competencia_idx" ON "ContrachequeRh"("companyId", "competencia");

-- CreateIndex
CREATE UNIQUE INDEX "ContrachequeRh_companyId_id_key" ON "ContrachequeRh"("companyId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ContrachequeRh_companyId_funcionarioId_competencia_key" ON "ContrachequeRh"("companyId", "funcionarioId", "competencia");

-- CreateIndex
CREATE UNIQUE INDEX "ContrachequeRhLinha_companyId_contrachequeId_ordem_key" ON "ContrachequeRhLinha"("companyId", "contrachequeId", "ordem");

-- AddForeignKey
ALTER TABLE "SalarioCargoRh" ADD CONSTRAINT "SalarioCargoRh_companyId_cargoId_fkey" FOREIGN KEY ("companyId", "cargoId") REFERENCES "Cargo"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContrachequeRh" ADD CONSTRAINT "ContrachequeRh_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ContrachequeRhLinha" ADD CONSTRAINT "ContrachequeRhLinha_companyId_contrachequeId_fkey" FOREIGN KEY ("companyId", "contrachequeId") REFERENCES "ContrachequeRh"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SalarioCargoRh" ADD CHECK ("valor" > 0 AND "vigencia" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$');
ALTER TABLE "ContrachequeRh" ADD CHECK ("proventos" > 0 AND "descontos" >= 0 AND "liquido" >= 0 AND "liquido" = "proventos" - "descontos");
ALTER TABLE "ContrachequeRh" ADD CHECK (("liberadoEm" IS NULL) = ("liberadoPor" IS NULL));
ALTER TABLE "ContrachequeRh" ADD CHECK ("revisao" > 0 AND "competencia" ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$');
ALTER TABLE "ContrachequeRhLinha" ADD CHECK ("tipo" IN ('provento','desconto') AND "valor" > 0 AND "ordem" >= 0);

INSERT INTO "Permission" (id, module, action, key)
SELECT gen_random_uuid()::text, modulo, acao, modulo || ':' || acao
FROM (VALUES ('salarios-rh','view'), ('salarios-rh','edit'), ('contracheques-rh','view'),
             ('folha-rh','view'), ('folha-rh','edit'), ('folha-rh','approve')) AS p(modulo, acao)
ON CONFLICT (key) DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id,p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module IN ('salarios-rh','contracheques-rh','folha-rh')
ON CONFLICT DO NOTHING;
