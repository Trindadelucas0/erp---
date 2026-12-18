-- CreateTable
CREATE TABLE "PontoSequencia" (
    "companyId" TEXT NOT NULL,
    "ultimo" INTEGER NOT NULL DEFAULT 0,
    "ultimoResumo" VARCHAR(64),

    CONSTRAINT "PontoSequencia_pkey" PRIMARY KEY ("companyId")
);

-- CreateTable
CREATE TABLE "PontoMarcacao" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "numero" INTEGER NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "instante" TIMESTAMPTZ(3) NOT NULL,
    "dia" DATE NOT NULL,
    "hora" VARCHAR(5) NOT NULL,
    "empregador" TEXT NOT NULL,
    "documentoEmpregador" TEXT NOT NULL,
    "empregado" TEXT NOT NULL,
    "documentoEmpregado" TEXT NOT NULL,
    "resumoAnterior" VARCHAR(64),
    "resumo" VARCHAR(64) NOT NULL,

    CONSTRAINT "PontoMarcacao_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PontoAjuste" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "funcionarioId" TEXT NOT NULL,
    "marcacaoId" TEXT,
    "dia" DATE NOT NULL,
    "hora" VARCHAR(5) NOT NULL,
    "tipo" VARCHAR(16) NOT NULL,
    "motivo" VARCHAR(400) NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "operacaoId" TEXT NOT NULL,
    "criadoEm" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PontoAjuste_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PontoMarcacao_companyId_funcionarioId_dia_idx" ON "PontoMarcacao"("companyId", "funcionarioId", "dia");

-- CreateIndex
CREATE UNIQUE INDEX "PontoMarcacao_companyId_numero_key" ON "PontoMarcacao"("companyId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "PontoMarcacao_companyId_funcionarioId_id_key" ON "PontoMarcacao"("companyId", "funcionarioId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "PontoMarcacao_companyId_funcionarioId_operacaoId_key" ON "PontoMarcacao"("companyId", "funcionarioId", "operacaoId");

-- CreateIndex
CREATE INDEX "PontoAjuste_companyId_funcionarioId_dia_idx" ON "PontoAjuste"("companyId", "funcionarioId", "dia");

-- CreateIndex
CREATE UNIQUE INDEX "PontoAjuste_companyId_funcionarioId_marcacaoId_key" ON "PontoAjuste"("companyId", "funcionarioId", "marcacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "PontoAjuste_companyId_funcionarioId_operacaoId_key" ON "PontoAjuste"("companyId", "funcionarioId", "operacaoId");

-- AddForeignKey
ALTER TABLE "PontoSequencia" ADD CONSTRAINT "PontoSequencia_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PontoMarcacao" ADD CONSTRAINT "PontoMarcacao_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PontoAjuste" ADD CONSTRAINT "PontoAjuste_companyId_funcionarioId_fkey" FOREIGN KEY ("companyId", "funcionarioId") REFERENCES "Funcionario"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PontoAjuste" ADD CONSTRAINT "PontoAjuste_companyId_funcionarioId_marcacaoId_fkey" FOREIGN KEY ("companyId", "funcionarioId", "marcacaoId") REFERENCES "PontoMarcacao"("companyId", "funcionarioId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PontoMarcacao" ADD CHECK ("numero" > 0), ADD CHECK (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "PontoAjuste" ADD CHECK (tipo IN ('inclusao', 'desconsiderada')),
  ADD CHECK ((tipo = 'desconsiderada') = ("marcacaoId" IS NOT NULL)),
  ADD CHECK (hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

CREATE FUNCTION proteger_registro_ponto() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'REGISTRO_PONTO_IMUTAVEL' USING ERRCODE = '23514';
END $$;

CREATE TRIGGER "PontoMarcacao_imutavel" BEFORE UPDATE OR DELETE ON "PontoMarcacao"
  FOR EACH ROW EXECUTE FUNCTION proteger_registro_ponto();
CREATE TRIGGER "PontoAjuste_imutavel" BEFORE UPDATE OR DELETE ON "PontoAjuste"
  FOR EACH ROW EXECUTE FUNCTION proteger_registro_ponto();
CREATE TRIGGER "PontoMarcacao_truncamento" BEFORE TRUNCATE ON "PontoMarcacao"
  FOR EACH STATEMENT EXECUTE FUNCTION proteger_registro_ponto();
CREATE TRIGGER "PontoAjuste_truncamento" BEFORE TRUNCATE ON "PontoAjuste"
  FOR EACH STATEMENT EXECUTE FUNCTION proteger_registro_ponto();

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'ponto', 'view', 'ponto:view'),
  (gen_random_uuid()::text, 'ponto', 'edit', 'ponto:edit')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module = 'ponto'
ON CONFLICT DO NOTHING;
