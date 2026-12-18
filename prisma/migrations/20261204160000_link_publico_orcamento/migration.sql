ALTER TABLE "Orcamento"
  ADD COLUMN "linkClienteHash" TEXT,
  ADD COLUMN "linkClienteExpiraEm" TIMESTAMP(3);

CREATE UNIQUE INDEX "Orcamento_linkClienteHash_key" ON "Orcamento" ("linkClienteHash");
