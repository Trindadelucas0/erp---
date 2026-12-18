#!/usr/bin/env bash
# Instala o ERP em um VPS Ubuntu ou Debian novo: Node, Caddy (HTTPS), serviço, firewall e backup.
# Uso, como root, de dentro da pasta clonada do repositório:
#   sudo bash deploy/instalar.sh erp.suaempresa.com.br
# Pode rodar de novo sem problema: cada passo confere o que já existe.
set -euo pipefail

DOMINIO="${1:-}"
if [ -z "$DOMINIO" ]; then
  echo "Informe o endereço do sistema: sudo bash deploy/instalar.sh erp.suaempresa.com.br" >&2
  exit 1
fi
if [ "$(id -u)" -ne 0 ]; then
  echo "Rode como root (com sudo)." >&2
  exit 1
fi

RAIZ="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
FRONT="$RAIZ/frontend"
USUARIO=erp
PORTA=3333
[ -f "$FRONT/package.json" ] || { echo "Não achei $FRONT/package.json. Rode de dentro do repositório clonado." >&2; exit 1; }

passo() { printf '\n== %s\n' "$1"; }
export DEBIAN_FRONTEND=noninteractive

passo "Pacotes básicos"
apt-get update -y
apt-get install -y curl git ca-certificates gnupg ufw sudo cron tzdata debian-keyring debian-archive-keyring apt-transport-https

passo "Fuso horário do Brasil (datas de vendas, títulos e vencimentos usam o relógio do servidor)"
FUSO="${ERP_FUSO:-America/Sao_Paulo}"
timedatectl set-timezone "$FUSO" 2>/dev/null || ln -sf "/usr/share/zoneinfo/$FUSO" /etc/localtime
echo "Agora no servidor: $(date '+%d/%m/%Y %H:%M %Z')"

passo "Node.js"
VERSAO_NODE="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
if [ "$VERSAO_NODE" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
echo "Node $(node --version)"

passo "Caddy (HTTPS automático)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

passo "Memória de troca (o build precisa de folga em servidor pequeno)"
MEMORIA_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
if [ "$MEMORIA_MB" -lt 7000 ] && [ "$(swapon --noheadings | wc -l)" -eq 0 ]; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile
  swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "Criados 2 GB de troca em /swapfile."
else
  echo "Não foi preciso."
fi

passo "Usuário do sistema e pasta de dados"
id "$USUARIO" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$USUARIO"
mkdir -p "$FRONT/dados"
chown -R "$USUARIO:$USUARIO" "$RAIZ"
chmod 700 "$FRONT/dados"
git config --global --add safe.directory "$RAIZ"

passo "Endereço público"
if ! grep -q '^NEXT_PUBLIC_APP_URL=' "$RAIZ/.env" 2>/dev/null; then
  echo "NEXT_PUBLIC_APP_URL=https://$DOMINIO" >> "$RAIZ/.env"
  chown "$USUARIO:$USUARIO" "$RAIZ/.env"
fi
grep '^NEXT_PUBLIC_APP_URL=' "$RAIZ/.env"

passo "Dependências e build (alguns minutos)"
# Memória do build: 2 GB em servidor de 4 GB ou mais; 1,5 GB nos menores (com a troca de apoio).
if [ "$MEMORIA_MB" -ge 3500 ]; then HEAP_MB=2048; else HEAP_MB=1536; fi
sudo -u "$USUARIO" -H bash -c "cd '$FRONT' && npm ci && ERP_NEXT_HEAP_MB=$HEAP_MB npm run build"

passo "Serviço (liga sozinho e reinicia se cair)"
cat > /etc/systemd/system/erp.service <<UNIDADE
[Unit]
Description=ERP
After=network.target

[Service]
User=$USUARIO
WorkingDirectory=$FRONT
Environment=NODE_ENV=production
Environment=TZ=$FUSO
# Só este serviço usa a pasta de dados: a marca de "sistema em uso" de uma execução anterior não vale.
ExecStartPre=/bin/rm -f $FRONT/dados/instancia.lock
ExecStart=$(command -v node) node_modules/next/dist/bin/next start -p $PORTA -H 127.0.0.1
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIDADE
systemctl daemon-reload
systemctl enable erp >/dev/null
systemctl restart erp

passo "Caddy apontando para o ERP"
if [ -f /etc/caddy/Caddyfile ] && ! grep -q "reverse_proxy 127.0.0.1:$PORTA" /etc/caddy/Caddyfile; then
  cp /etc/caddy/Caddyfile "/etc/caddy/Caddyfile.antes-do-erp"
  echo "Configuração anterior guardada em /etc/caddy/Caddyfile.antes-do-erp"
fi
cat > /etc/caddy/Caddyfile <<CADDY
$DOMINIO {
	encode gzip
	header {
		Strict-Transport-Security "max-age=31536000"
		X-Content-Type-Options "nosniff"
		X-Frame-Options "SAMEORIGIN"
		Referrer-Policy "strict-origin-when-cross-origin"
	}
	reverse_proxy 127.0.0.1:$PORTA {
		header_down -X-Powered-By
	}
}
CADDY
# Quem digita com "www" cai no endereço principal (só quando o www existe no DNS).
if getent hosts "www.$DOMINIO" >/dev/null 2>&1; then
  cat >> /etc/caddy/Caddyfile <<CADDY

www.$DOMINIO {
	redir https://$DOMINIO{uri} permanent
}
CADDY
fi
systemctl enable caddy >/dev/null
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl reload caddy || systemctl restart caddy

passo "Firewall: só SSH, 80 e 443"
PORTA_SSH="$(sshd -T 2>/dev/null | awk '$1 == "port" && !porta {porta = $2} END {print porta}')"
ufw allow "${PORTA_SSH:-22}/tcp" >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
ufw status | sed -n '1,12p'

passo "Backup diário dos dados (02:30, guarda 30 cópias em /var/backups/erp)"
chmod +x "$RAIZ/deploy/backup.sh" "$RAIZ/deploy/atualizar.sh"
echo "30 2 * * * root $RAIZ/deploy/backup.sh >/dev/null 2>&1" > /etc/cron.d/erp-backup
chmod 644 /etc/cron.d/erp-backup

passo "Pronto"
sleep 3
systemctl is-active erp && echo "ERP rodando em https://$DOMINIO (o certificado pode levar um minuto na primeira vez)."
cat <<FIM

Falta definir a senha do administrador (a senha de exemplo não entra neste servidor):
  1. Abra https://$DOMINIO/login e tente entrar uma vez (vai recusar; serve para o sistema criar o banco).
     Se você copiou a sua pasta de dados para $FRONT/dados, pule este passo.
  2. sudo systemctl stop erp
  3. cd $FRONT && sudo -u $USUARIO node scripts/definir-senha.mjs admin
  4. sudo systemctl start erp
FIM
