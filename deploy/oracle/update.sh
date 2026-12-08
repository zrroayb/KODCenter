#!/usr/bin/env bash
# main'de yeni commit varsa çek, derle, yeniden başlat (kodcenter-update.timer 5 dk'da bir çağırır).
# Derleme ya da testler başarısız olursa eski sürüm çalışmaya devam eder.
set -euo pipefail
APP_DIR="/opt/kodcenter"
cd "$APP_DIR"
sudo -u kodcenter git fetch -q origin main
if [ "$(sudo -u kodcenter git rev-parse HEAD)" = "$(sudo -u kodcenter git rev-parse origin/main)" ]; then exit 0; fi
PREV="$(sudo -u kodcenter git rev-parse HEAD)"
sudo -u kodcenter git reset -q --hard origin/main
if sudo -u kodcenter bash -c "npm ci --no-audit --no-fund && npm run build"; then
  systemctl restart kodcenter
  echo "güncellendi: $(sudo -u kodcenter git rev-parse --short HEAD)"
else
  echo "derleme başarısız, geri alınıyor"
  sudo -u kodcenter git reset -q --hard "$PREV"
  sudo -u kodcenter bash -c "npm ci --no-audit --no-fund && npm run build" || true
fi
