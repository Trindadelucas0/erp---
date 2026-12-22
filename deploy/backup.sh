#!/usr/bin/env bash
# Copia a pasta de dados do ERP (banco, auditoria, anexos) para /var/backups/erp e guarda as 30 últimas.
# Estas cópias ficam no mesmo servidor: leve-as também para fora dele (veja deploy/LEIAME.md).
set -euo pipefail

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DESTINO=/var/backups/erp
[ -d "$RAIZ/frontend/dados" ] || { echo "Ainda não há pasta de dados; nada a copiar."; exit 0; }

mkdir -p "$DESTINO"
chmod 700 "$DESTINO"
ARQUIVO="$DESTINO/dados-$(date +%Y-%m-%d-%H%M%S).tar.gz"
# Com o sistema em uso, um arquivo pode mudar durante a cópia: o tar avisa com o código 1 e a cópia vale.
# (O banco é trocado de uma vez, nunca fica pela metade.) Código 2 ou maior é falha de verdade.
SITUACAO=0
tar -czf "$ARQUIVO" -C "$RAIZ/frontend" --exclude='dados/instancia.lock' dados || SITUACAO=$?
if [ "$SITUACAO" -gt 1 ]; then
  rm -f -- "$ARQUIVO"
  echo "A cópia dos dados falhou (tar terminou com o código $SITUACAO)." >&2
  exit "$SITUACAO"
fi
chmod 600 "$ARQUIVO"
echo "Cópia gravada em $ARQUIVO"

# Mantém as 30 mais novas.
ls -1t "$DESTINO"/dados-*.tar.gz | tail -n +31 | xargs -r rm -f --
