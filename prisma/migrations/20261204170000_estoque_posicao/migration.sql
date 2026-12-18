CREATE UNIQUE INDEX "EnderecoWms_companyId_id_key" ON "EnderecoWms" ("companyId", "id");

CREATE TABLE "EstoquePosicao" (
  "id" TEXT PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "produtoId" TEXT NOT NULL,
  "enderecoId" TEXT NOT NULL,
  "lote" VARCHAR(80) NOT NULL DEFAULT '',
  "quantidade" DECIMAL(18,4) NOT NULL DEFAULT 0 CHECK ("quantidade" >= 0),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "EstoquePosicao_companyId_produtoId_fkey" FOREIGN KEY ("companyId", "produtoId")
    REFERENCES "EstoqueSaldo" ("companyId", "produtoId") ON DELETE CASCADE ON UPDATE RESTRICT,
  CONSTRAINT "EstoquePosicao_companyId_enderecoId_fkey" FOREIGN KEY ("companyId", "enderecoId")
    REFERENCES "EnderecoWms" ("companyId", "id") ON DELETE RESTRICT ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "EstoquePosicao_companyId_id_key" ON "EstoquePosicao" ("companyId", "id");
CREATE UNIQUE INDEX "EstoquePosicao_companyId_produtoId_enderecoId_lote_key"
  ON "EstoquePosicao" ("companyId", "produtoId", "enderecoId", "lote");
CREATE INDEX "EstoquePosicao_companyId_enderecoId_idx" ON "EstoquePosicao" ("companyId", "enderecoId");

CREATE TABLE "EstoquePosicaoMovimento" (
  "id" TEXT PRIMARY KEY,
  "companyId" TEXT NOT NULL,
  "posicaoId" TEXT NOT NULL,
  "operacaoId" TEXT NOT NULL,
  "anterior" DECIMAL(18,4) NOT NULL,
  "quantidade" DECIMAL(18,4) NOT NULL,
  "motivo" VARCHAR(300) NOT NULL,
  "usuarioId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "EstoquePosicaoMovimento_companyId_posicaoId_fkey" FOREIGN KEY ("companyId", "posicaoId")
    REFERENCES "EstoquePosicao" ("companyId", "id") ON DELETE CASCADE ON UPDATE RESTRICT
);
CREATE UNIQUE INDEX "EstoquePosicaoMovimento_companyId_operacaoId_key"
  ON "EstoquePosicaoMovimento" ("companyId", "operacaoId");
CREATE INDEX "EstoquePosicaoMovimento_companyId_posicaoId_createdAt_idx"
  ON "EstoquePosicaoMovimento" ("companyId", "posicaoId", "createdAt");

CREATE FUNCTION conferir_limite_posicao_estoque() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  fisico numeric;
  alocado numeric;
BEGIN
  IF TG_OP = 'UPDATE' AND
     (NEW."id", NEW."companyId", NEW."produtoId", NEW."enderecoId", NEW."lote")
     IS DISTINCT FROM (OLD."id", OLD."companyId", OLD."produtoId", OLD."enderecoId", OLD."lote") THEN
    RAISE EXCEPTION 'ESTOQUE_POSICAO_IDENTIDADE_IMUTAVEL' USING ERRCODE = '23514';
  END IF;
  SELECT "qtdFisica" INTO fisico FROM "EstoqueSaldo"
    WHERE "companyId" = NEW."companyId" AND "produtoId" = NEW."produtoId" FOR NO KEY UPDATE;
  SELECT COALESCE(SUM("quantidade"), 0) INTO alocado FROM "EstoquePosicao"
    WHERE "companyId" = NEW."companyId" AND "produtoId" = NEW."produtoId" AND "id" <> NEW."id";
  IF alocado + NEW."quantidade" > GREATEST(0, fisico) THEN
    RAISE EXCEPTION 'ESTOQUE_POSICAO_EXCEDE_FISICO' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "EstoquePosicao_limite_fisico"
  BEFORE INSERT OR UPDATE ON "EstoquePosicao"
  FOR EACH ROW EXECUTE FUNCTION conferir_limite_posicao_estoque();

CREATE FUNCTION conferir_fisico_estoque_enderecado() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."qtdFisica" < OLD."qtdFisica" AND
     GREATEST(0, NEW."qtdFisica") < (
       SELECT COALESCE(SUM("quantidade"), 0) FROM "EstoquePosicao"
       WHERE "companyId" = OLD."companyId" AND "produtoId" = OLD."produtoId"
     ) THEN
    RAISE EXCEPTION 'ESTOQUE_POSICAO_EXCEDE_FISICO' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER "EstoqueSaldo_limite_base_enderecada"
  BEFORE UPDATE OF "qtdFisica" ON "EstoqueSaldo"
  FOR EACH ROW EXECUTE FUNCTION conferir_fisico_estoque_enderecado();
