#!/usr/bin/env bash
# KODCenter — Oracle Cloud (Always Free, Ubuntu 22.04/24.04, ARM veya x86) tek komut kurulum.
# Çalıştır:  curl -fsSL https://raw.githubusercontent.com/zrroayb/KODCenter/main/deploy/oracle/setup.sh | sudo bash
# Yaptıkları: Node 22 + git + Caddy kurar, depoyu /opt/kodcenter'a klonlar, derler, kodcenter servisini
# (vite preview, 127.0.0.1:4173) başlatır, Caddy ile otomatik HTTPS (Let's Encrypt) açar, 80/443'ü
# işletim sistemi güvenlik duvarında açar ve main'i 5 dakikada bir çekip değiştiyse yeniden derleyen
# zamanlayıcıyı kurar. Gizli anahtarlar /etc/kodcenter.env dosyasına (yalnız root okur) elle yazılır.
set -euo pipefail

REPO="https://github.com/zrroayb/KODCenter.git"
APP_DIR="/opt/kodcenter"
APP_USER="kodcenter"

if [ "$(id -u)" -ne 0 ]; then echo "sudo ile çalıştır"; exit 1; fi

echo "== Paketler"
apt-get update -y
apt-get install -y ca-certificates curl git gnupg debian-keyring debian-archive-keyring apt-transport-https iptables-persistent
if ! command -v node >/dev/null || ! node -v | grep -q '^v22'; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

echo "== Kullanıcı ve depo"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --create-home --shell /usr/sbin/nologin "$APP_USER"
if [ ! -d "$APP_DIR/.git" ]; then git clone --depth 50 "$REPO" "$APP_DIR"; fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

echo "== Ortam dosyası"
if [ ! -f /etc/kodcenter.env ]; then
  cp "$APP_DIR/deploy/oracle/kodcenter.env.example" /etc/kodcenter.env
fi
chown root:"$APP_USER" /etc/kodcenter.env && chmod 640 /etc/kodcenter.env

echo "== Derleme"
sudo -u "$APP_USER" bash -c "cd $APP_DIR && npm ci && npm run build"

echo "== Servisler"
install -m 644 "$APP_DIR/deploy/oracle/kodcenter.service" /etc/systemd/system/kodcenter.service
install -m 644 "$APP_DIR/deploy/oracle/kodcenter-update.service" /etc/systemd/system/kodcenter-update.service
install -m 644 "$APP_DIR/deploy/oracle/kodcenter-update.timer" /etc/systemd/system/kodcenter-update.timer
install -m 755 "$APP_DIR/deploy/oracle/update.sh" /usr/local/bin/kodcenter-update
systemctl daemon-reload
systemctl enable --now kodcenter.service kodcenter-update.timer

echo "== HTTPS (Caddy)"
PUBLIC_IP="$(curl -fsS https://api.ipify.org || true)"
DOMAIN="${KOD_DOMAIN:-${PUBLIC_IP//./-}.sslip.io}"
sed "s/__DOMAIN__/$DOMAIN/" "$APP_DIR/deploy/oracle/Caddyfile" > /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

echo "== Güvenlik duvarı (Oracle Ubuntu imajı 80/443'ü varsayılan olarak kapatır)"
for port in 80 443; do
  iptables -C INPUT -p tcp --dport "$port" -j ACCEPT 2>/dev/null || iptables -I INPUT 6 -p tcp --dport "$port" -j ACCEPT
done
netfilter-persistent save

echo
echo "Kurulum bitti. Site: https://$DOMAIN"
echo "Sağlık: https://$DOMAIN/api/health"
echo "Şimdi /etc/kodcenter.env içine anahtarları yaz ve: sudo systemctl restart kodcenter"
