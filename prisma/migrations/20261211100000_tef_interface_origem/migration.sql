ALTER TABLE "ConfiguracaoTef"
  ADD COLUMN "provedor" TEXT NOT NULL DEFAULT 'simulador',
  ADD COLUMN "enderecoAgente" TEXT NOT NULL DEFAULT 'http://localhost:8686',
  ADD COLUMN "codigoLoja" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "terminal" TEXT NOT NULL DEFAULT '';
