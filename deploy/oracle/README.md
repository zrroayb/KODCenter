# KODCenter'ı Oracle Cloud'a taşıma (Always Free)

Neden: Render'ın ücretsiz planı boşta uyuyor ve her yeniden başlamada belleği (alarm geçmişi, gönderilmiş
alarm kaydı) siliyor. Oracle'ın her zaman ücretsiz sanal makinesi hep açık kalır ve diski kalıcıdır.

## 1. Senin yapacakların (Oracle hesabı gerekir)

1. https://cloud.oracle.com → ücretsiz hesap aç (kart doğrulaması ister, ücret alınmaz).
2. **Compute → Instances → Create instance**
   - Image: **Ubuntu 24.04** (ya da 22.04)
   - Shape: **Ampere A1.Flex** — 2 OCPU / 12 GB yeterli (ücretsiz hak 4 OCPU / 24 GB). AMD "micro" (1 GB)
     derleme için yetmez.
   - SSH anahtarını indir / yükle.
3. **Ağ:** instance'ın VCN'inde → Security List → Ingress kuralı ekle: kaynak `0.0.0.0/0`, TCP, hedef port
   **80** ve **443**.
4. Makineye bağlan: `ssh ubuntu@<PUBLIC_IP>`

## 2. Kurulum (tek komut)

```bash
curl -fsSL https://raw.githubusercontent.com/zrroayb/KODCenter/main/deploy/oracle/setup.sh | sudo bash
```

Bitince site adresi yazılır: `https://<ip-tireli>.sslip.io` (alan adı gerekmez, HTTPS otomatik).
Kendi alan adın varsa A kaydını makinenin IP'sine yönlendir ve `sudo KOD_DOMAIN=alanadi.com bash setup.sh`.

## 3. Anahtarlar

```bash
sudo nano /etc/kodcenter.env      # Render panelindeki değerleri aynen yaz
sudo systemctl restart kodcenter
curl -s https://<adres>/api/health  # "scan": {"enabled": true ...} ve config'te her şey true olmalı
```

## 4. Geçişi bitir

- GitHub → Settings → Secrets → `CLOUD_SCAN_URL` = yeni adres (alarm defteri, yedek tarama, test mesajı).
- Telegram test: GitHub Actions → "Telegram test" → Run.
- İki sunucu aynı anda alarm göndermesin: doğrulayınca Render'da `SERVER_SCAN=off` yap (ya da servisi durdur).

## Bakım

- Güncelleme otomatik: main'e her merge 5 dk içinde çekilip derlenir (`kodcenter-update.timer`);
  derleme başarısızsa eski sürüm çalışmaya devam eder.
- Log: `journalctl -u kodcenter -f` · güncelleme logu: `journalctl -u kodcenter-update`
- Yeniden başlat: `sudo systemctl restart kodcenter`
