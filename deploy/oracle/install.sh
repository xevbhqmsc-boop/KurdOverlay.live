#!/usr/bin/env bash
# KurdOverlay — Oracle Cloud (Ubuntu 24.04 ARM/x64) setup
#
# Run once, as root, AFTER the app files are in /opt/kurdoverlay/app:
#   sudo bash /opt/kurdoverlay/app/deploy/oracle/install.sh
#
# Installs: Node 24, Python 3, sqlite3, cloudflared + the systemd units.
# Does not open any public port: cloudflared connects outbound to Cloudflare.

set -euo pipefail

APP_DIR="/opt/kurdoverlay/app"
SVC_USER="kurd"
HERE="$(cd "$(dirname "$0")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then
  echo "run as root: sudo bash $0" >&2
  exit 1
fi

echo "== apt base =="
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg tar sqlite3 rsync python3

echo "== node 24 =="
if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node --version

echo "== cloudflared =="
if ! command -v cloudflared >/dev/null 2>&1; then
  curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
  echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" \
    > /etc/apt/sources.list.d/cloudflared.list
  apt-get update -y
  apt-get install -y cloudflared
fi
cloudflared --version

echo "== service user =="
if ! id -u "$SVC_USER" >/dev/null 2>&1; then
  useradd -r -m -d "/home/$SVC_USER" -s /bin/bash "$SVC_USER"
fi

echo "== directories =="
mkdir -p "$APP_DIR/data" "$APP_DIR/tiktok-service/uploads/actions" /opt/kurdoverlay/backups
chown -R "$SVC_USER:$SVC_USER" /opt/kurdoverlay

echo "== env file =="
# The real .env is never shipped in the bundle. Create it from the template on
# first install so the service always starts; fill in keys afterwards.
if [ ! -f "$APP_DIR/tiktok-service/.env" ] && [ -f "$APP_DIR/tiktok-service/.env.example" ]; then
  cp "$APP_DIR/tiktok-service/.env.example" "$APP_DIR/tiktok-service/.env"
  echo "   created tiktok-service/.env from template"
fi
if [ -f "$APP_DIR/tiktok-service/.env" ]; then
  chown "$SVC_USER:$SVC_USER" "$APP_DIR/tiktok-service/.env"
  chmod 640 "$APP_DIR/tiktok-service/.env"
fi

echo "== node dependencies =="
cd "$APP_DIR/tiktok-service"
sudo -u "$SVC_USER" npm ci --omit=dev --no-audit --no-fund

echo "== systemd units =="
cp "$HERE/systemd/kurdoverlay-node.service"     /etc/systemd/system/
cp "$HERE/systemd/kurdoverlay-web.service"      /etc/systemd/system/
cp "$HERE/systemd/kurdoverlay-gateway.service"  /etc/systemd/system/
cp "$HERE/systemd/kurdoverlay-backup.service"   /etc/systemd/system/
cp "$HERE/systemd/kurdoverlay-backup.timer"     /etc/systemd/system/
chmod +x "$APP_DIR/deploy/oracle/backup.sh" "$APP_DIR/deploy/oracle/install.sh" 2>/dev/null || true
systemctl daemon-reload
systemctl enable --now kurdoverlay-node kurdoverlay-web kurdoverlay-gateway
systemctl enable --now kurdoverlay-backup.timer

echo "== logrotate =="
cp "$HERE/logrotate-kurdoverlay" /etc/logrotate.d/kurdoverlay

echo
echo "done."
echo "check:   systemctl status kurdoverlay-node kurdoverlay-web kurdoverlay-gateway"
echo "logs:    journalctl -u kurdoverlay-node -f"
echo "local:   curl -s http://127.0.0.1:8080/api/status"
echo
echo "next: cloudflared tunnel login && cloudflared tunnel create kurdoverlay"
echo "      then edit /etc/cloudflared/config.yml (see deploy/oracle/cloudflared/)"
