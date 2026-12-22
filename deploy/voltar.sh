#!/usr/bin/env bash
# Volta o ERP para uma versão anterior, quando a atualização falhou ou saiu com problema.
# Só o programa volta: os dados (frontend/dados) ficam como estão. Antes, faz uma cópia deles.
# Uso, como root:  sudo bash deploy/voltar.sh CODIGO_DA_VERSAO
# O código é o que aparece em "Versão: antiga -> nova" no atualizar.sh, ou em: git -C /opt/erp log --oneline -10
# A próxima atualização (deploy/atualizar.sh) segue da branch normalmente.
set -euo pipefail

# O git troca este arquivo no meio da execução: a função inteira é lida antes de começar.
principal() {
  if [ "$(id -u)" -ne 0 ]; then
    echo "Rode como root (com sudo)." >&2
    exit 1
  fi
  RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  FRONT="$RAIZ/frontend"
  USUARIO=erp
  VERSAO="${1:-}"
  git config --global --add safe.directory "$RAIZ" 2>/dev/null || true
  if [ -z "$VERSAO" ] || ! git -C "$RAIZ" rev-parse --verify --quiet "$VERSAO^{commit}" >/dev/null; then
    echo "Informe o código da versão. As últimas são:" >&2
    git -C "$RAIZ" log --oneline -10 >&2
    exit 1
  fi
  if ! git -C "$RAIZ" symbolic-ref --quiet HEAD >/dev/null; then
    echo "O servidor está fora de uma branch. Rode antes: git -C $RAIZ checkout frontend" >&2
    exit 1
  fi
  if [ -n "$(git -C "$RAIZ" status --porcelain --untracked-files=no)" ]; then
    echo "Há arquivos do programa alterados neste servidor. Guarde-os antes de voltar a versão:" >&2
    git -C "$RAIZ" status --short --untracked-files=no >&2
    exit 1
  fi

  echo "== Cópia dos dados antes de voltar"
  bash "$RAIZ/deploy/backup.sh"

  echo "== Voltando para $(git -C "$RAIZ" log -1 --format='%h %s' "$VERSAO")"
  systemctl stop erp || true
  # Continua na mesma branch, só que atrás dela: o próximo "pull --ff-only" avança de novo.
  git -C "$RAIZ" reset --hard "$VERSAO"
  chown -R "$USUARIO:$USUARIO" "$RAIZ"

  MEMORIA_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  if [ "$MEMORIA_MB" -ge 3500 ]; then HEAP_MB=2048; else HEAP_MB=1536; fi
  if sudo -u "$USUARIO" -H bash -c "cd '$FRONT' && npm ci && ERP_NEXT_HEAP_MB=$HEAP_MB npm run build"; then
    systemctl start erp
    sleep 3
    systemctl is-active erp && echo "Versão anterior no ar."
  else
    echo "O build da versão anterior também falhou e o sistema está PARADO. Veja a mensagem acima." >&2
    exit 1
  fi
}

principal "$@"
exit
