-- CreateTable
CREATE TABLE "ComissaoVendasRegra" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "vendedorId" TEXT NOT NULL,
    "competencia" VARCHAR(7) NOT NULL,
    "percentual" DECIMAL(7,4) NOT NULL,
    "atualizadoPor" TEXT NOT NULL,
    "atualizadoEm" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ComissaoVendasRegra_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ComissaoVendasRegra_companyId_vendedorId_competencia_key" ON "ComissaoVendasRegra"("companyId", "vendedorId", "competencia");

-- AddForeignKey
ALTER TABLE "ComissaoVendasRegra" ADD CONSTRAINT "ComissaoVendasRegra_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ComissaoVendasRegra" ADD CHECK (percentual BETWEEN 0 AND 100);
INSERT INTO "Permission" (id, module, action, key)
SELECT gen_random_uuid()::text, modulo, acao, modulo || ':' || acao
FROM (VALUES ('dashboard-erp','view'), ('relatorio-vendas','view'), ('comissao-vendas','view'), ('comissao-vendas','edit')) AS p(modulo, acao)
ON CONFLICT (key) DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r.id,p.id FROM "Role" r CROSS JOIN "Permission" p
WHERE r.name = 'admin' AND p.module IN ('dashboard-erp','relatorio-vendas','comissao-vendas')
ON CONFLICT DO NOTHING;
