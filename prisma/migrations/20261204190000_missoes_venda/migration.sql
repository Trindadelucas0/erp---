-- CreateTable
CREATE TABLE "MissaoVenda" (
    "vendaId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "separadorId" TEXT NOT NULL,
    "conferenteId" TEXT,
    "volumes" INTEGER,
    "area" VARCHAR(80),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissaoVenda_pkey" PRIMARY KEY ("vendaId")
);

-- CreateTable
CREATE TABLE "MissaoVendaItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "posicaoId" TEXT,
    "quantidade" DECIMAL(18,4) NOT NULL,
    "separada" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "enderecoLido" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MissaoVendaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MissaoVendaContagem" (
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "produtoId" TEXT NOT NULL,
    "quantidade" DECIMAL(18,4) NOT NULL,

    CONSTRAINT "MissaoVendaContagem_pkey" PRIMARY KEY ("companyId","vendaId","produtoId")
);

-- CreateTable
CREATE TABLE "MissaoVendaEvento" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendaId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "operacaoId" TEXT,
    "acao" TEXT NOT NULL,
    "motivo" VARCHAR(300),
    "itemId" TEXT,
    "produtoId" TEXT,
    "quantidade" DECIMAL(18,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissaoVendaEvento_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MissaoVenda_companyId_status_createdAt_idx" ON "MissaoVenda"("companyId", "status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "MissaoVenda_companyId_vendaId_key" ON "MissaoVenda"("companyId", "vendaId");

-- CreateIndex
CREATE INDEX "MissaoVendaItem_companyId_vendaId_idx" ON "MissaoVendaItem"("companyId", "vendaId");

-- CreateIndex
CREATE INDEX "MissaoVendaItem_companyId_posicaoId_idx" ON "MissaoVendaItem"("companyId", "posicaoId");

-- CreateIndex
CREATE INDEX "MissaoVendaEvento_companyId_createdAt_acao_idx" ON "MissaoVendaEvento"("companyId", "createdAt", "acao");

-- CreateIndex
CREATE UNIQUE INDEX "MissaoVendaEvento_companyId_vendaId_operacaoId_key" ON "MissaoVendaEvento"("companyId", "vendaId", "operacaoId");

-- CreateIndex
CREATE UNIQUE INDEX "EstoquePosicao_companyId_produtoId_id_key" ON "EstoquePosicao"("companyId", "produtoId", "id");

-- AddForeignKey
ALTER TABLE "MissaoVenda" ADD CONSTRAINT "MissaoVenda_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "VendaCaixa"("companyId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissaoVendaItem" ADD CONSTRAINT "MissaoVendaItem_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "MissaoVenda"("companyId", "vendaId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissaoVendaItem" ADD CONSTRAINT "MissaoVendaItem_companyId_produtoId_posicaoId_fkey" FOREIGN KEY ("companyId", "produtoId", "posicaoId") REFERENCES "EstoquePosicao"("companyId", "produtoId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "MissaoVendaContagem" ADD CONSTRAINT "MissaoVendaContagem_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "MissaoVenda"("companyId", "vendaId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissaoVendaEvento" ADD CONSTRAINT "MissaoVendaEvento_companyId_vendaId_fkey" FOREIGN KEY ("companyId", "vendaId") REFERENCES "MissaoVenda"("companyId", "vendaId") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "MissaoVenda" ADD CHECK ("status" IN ('separando','pausada','falta','conferencia','conferindo','divergencia','liberada','expedida')),
  ADD CHECK ("conferenteId" IS DISTINCT FROM "separadorId"), ADD CHECK ("volumes" IS NULL OR "volumes" > 0);
ALTER TABLE "MissaoVendaItem" ADD CHECK ("quantidade" > 0 AND "separada" BETWEEN 0 AND "quantidade");
ALTER TABLE "MissaoVendaContagem" ADD CHECK ("quantidade" > 0);

CREATE FUNCTION proteger_os_missao_venda() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."tipoOperacao" = 'separacao' AND EXISTS (
    SELECT 1 FROM "MissaoVenda" m WHERE m."companyId" = OLD."companyId" AND m."vendaId" = OLD."vendaCaixaId"
  ) THEN
    RAISE EXCEPTION 'REQUISICAO_GERENCIADA_POR_MISSAO' USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "RequisicaoWms_proteger_missao" BEFORE UPDATE OR DELETE ON "RequisicaoWms"
  FOR EACH ROW EXECUTE FUNCTION proteger_os_missao_venda();

CREATE FUNCTION proteger_posicao_reservada_missao() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."quantidade" < OLD."quantidade" AND NEW."quantidade" < (
    SELECT COALESCE(SUM(i."quantidade"), 0) FROM "MissaoVendaItem" i
    JOIN "MissaoVenda" m ON m."companyId" = i."companyId" AND m."vendaId" = i."vendaId"
    WHERE i."companyId" = OLD."companyId" AND i."posicaoId" = OLD.id AND m."status" <> 'expedida'
  ) THEN
    RAISE EXCEPTION 'ESTOQUE_POSICAO_RESERVADA_MISSAO' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "EstoquePosicao_proteger_reserva_missao" BEFORE UPDATE OF "quantidade" ON "EstoquePosicao"
  FOR EACH ROW EXECUTE FUNCTION proteger_posicao_reservada_missao();

INSERT INTO "Permission" (id, module, action, key)
VALUES
  (gen_random_uuid()::text, 'missoes', 'view', 'missoes:view'),
  (gen_random_uuid()::text, 'missoes', 'edit', 'missoes:edit'),
  (gen_random_uuid()::text, 'conferencia-wms', 'view', 'conferencia-wms:view'),
  (gen_random_uuid()::text, 'indicadores-wms', 'view', 'indicadores-wms:view')
ON CONFLICT (key) DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id, p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.key IN ('missoes:view', 'missoes:edit', 'conferencia-wms:view', 'indicadores-wms:view')
ON CONFLICT DO NOTHING;

