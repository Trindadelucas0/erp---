ALTER TABLE "ParametrizacaoCustoVenda"
  ADD COLUMN "contaPixId" TEXT;

ALTER TABLE "ParametrizacaoCustoVenda"
  ADD CONSTRAINT "ParametrizacaoCustoVenda_companyId_contaPixId_fkey"
  FOREIGN KEY ("companyId", "contaPixId")
  REFERENCES "ContaEmpresa"("companyId", "id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
