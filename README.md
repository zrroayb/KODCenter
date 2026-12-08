# KOD CRT alarm defteri

Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç, alarmın gönderildiği
çıkış kuralıyla 15m mumlardan. 2026-12-07'den itibaren (Romeo T1): EQ öncesi stop −1R; EQ'da %50 kâr,
kalan stop BE — girişe dönüş 0.5 × EQ R, DOL 0.5 × EQ R + 0.5 × DOL R. Daha eski alarmlar: EQ'da BE,
tamamı DOL. Aynı mumda stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı: Yahoo.

**Sunucu (2026-12-08 14:53 UTC):** tarama açık, son koşu 4 dk önce (çıkış 0) · 35 dk açık · eksik ayar: ai
> Son tarama: {"status":"ok","scannedAt":1796741331492,"markets":12,"ready":3,"calendarEvents":0,"exitWarnings":0,"watch":10,"errors":[],"alerts":[{"symbol":"GBPUSD","status":"already-sent","httpStatus":200},{"symb

**Kaçan alarm kontrolü:** son 3 günde motorun Telegram'a göndermesi gereken her READY defterde. ✓

**READY: 4 · sonuçlanan 1 · DOL 0 / T1+BE 0 / BE 0 / stop 1 · toplam -1.00R · ortalama -1.00R**

> 29 sonuçlanmış işlem daha gerekiyor (karar eşiği 30).

| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-08 00:01 | XAUUSD | short | 1d→1h | B | 8.6 | 3802.199951171875 | 3851.5000418526784 | 3737.7000732421875 | 3653.60009765625 | 2.96 | açık | -0.07 | 0.42 |
| 2026-12-07 23:01 | GBPUSD | short | 1d→1h | B | 9.1 | 1.2992750406265259 | 1.3023594890322003 | 1.2965287566184998 | 1.291922926902771 | 2.21 | açık | -0.09 | 0.41 |
| 2026-12-07 20:56 | NAS100 | short | 1w→4h | B | 9.0 | 26887 | 27859.89285714286 | 26082.25 | 25027.5 | 1.89 | açık | 0.18 | 0.49 |
| 2026-12-06 22:34 | BNBUSD | short | 4h→15m | - | 8.5 | 458.55 | 466.81 | 452.275 | 442 | 1.49 | Stop | -1.00 | 0.65 |
