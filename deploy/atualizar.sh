#!/usr/bin/env bash
# Atualiza o ERP no servidor com o que está no GitHub. O sistema fica fora do ar por alguns minutos.
# Uso, como root:  sudo bash deploy/atualizar.sh
set -euo pipefail

if [ "$(id -u)" -ne 0 ]; then
  echo "Rode como root (com sudo)." >&2
  exit 1
fi
RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONT="$RAIZ/frontend"
USUARIO=erp

echo "== Cópia dos dados antes de atualizar"
bash "$RAIZ/deploy/backup.sh"

echo "== Baixando a versão nova"
git config --global --add safe.directory "$RAIZ" 2>/dev/null || true
ANTES="$(git -C "$RAIZ" rev-parse --short HEAD)"
git -C "$RAIZ" pull --ff-only
DEPOIS="$(git -C "$RAIZ" rev-parse --short HEAD)"
chown -R "$USUARIO:$USUARIO" "$RAIZ"
echo "Versão: $ANTES -> $DEPOIS"

echo "== Parando o sistema e montando a versão nova"
systemctl stop erp
MEMORIA_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [ "$MEMORIA_MB" -ge 3500 ]; then HEAP_MB=2048; else HEAP_MB=1536; fi
if sudo -u "$USUARIO" -H bash -c "cd '$FRONT' && npm ci && ERP_NEXT_HEAP_MB=$HEAP_MB npm run build"; then
  systemctl start erp
  sleep 3
  systemctl is-active erp && echo "Atualizado e rodando."
else
  echo "O build falhou e o sistema está PARADO. Para voltar à versão anterior:" >&2
  echo "  git -C $RAIZ checkout $ANTES && sudo bash deploy/atualizar.sh" >&2
  exit 1
fi
