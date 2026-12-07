# KOD CRT alarm defteri

Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç, alarmın gönderildiği
çıkış kuralıyla 15m mumlardan. 2026-12-07'den itibaren (Romeo T1): EQ öncesi stop −1R; EQ'da %50 kâr,
kalan stop BE — girişe dönüş 0.5 × EQ R, DOL 0.5 × EQ R + 0.5 × DOL R. Daha eski alarmlar: EQ'da BE,
tamamı DOL. Aynı mumda stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı: Yahoo.

**Sunucu (2026-12-07 20:56 UTC):** tarama açık, son koşu 3 dk önce (çıkış 0) · 9 dk açık · ayarlar tam
> Son tarama: 12 piyasa · READY 0 · WATCH 11 · çıkış uyarısı 0 · gönderilen alarm 0 · hata 0

## ⚠ KAÇAN ALARM: 1

Motor (bugünkü kurallar) bu READY'leri verdi ama Telegram'a gitmedi (deftere yok):

| İlk READY UTC | Sembol | Yön | TF | Giriş |
|---|---|---|---|---|
| 2026-12-07 02:00 | NAS100 | short | 1w | 26887 |

**READY: 1 · sonuçlanan 1 · DOL 0 / T1+BE 0 / BE 0 / stop 1 · toplam -1.00R · ortalama -1.00R**

> 29 sonuçlanmış işlem daha gerekiyor (karar eşiği 30).

| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-06 22:34 | BNBUSD | short | 4h→15m | - | 8.5 | 458.55 | 466.81 | 452.275 | 442 | 1.49 | Stop | -1.00 | 0.65 |
