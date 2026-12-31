# KOD CRT alarm defteri

Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç, alarmın gönderildiği
çıkış kuralıyla 15m mumlardan. 2026-12-16'dan itibaren: EQ öncesi stop −1R; EQ'da %50 kâr, kalan yarım
orijinal stopla — EQ sonrası stop 0.5 × EQ R − 0.5, T2 0.5 × EQ R + 0.5 × T2 R. 2026-12-07 → 12-16: kalan stop BE
(girişe dönüş 0.5 × EQ R). Daha eski alarmlar: EQ'da BE,
tamamı DOL. Aynı mumda stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı: kripto Binance (HYPE/VVV Hyperliquid), diğerleri Yahoo.

**Sunucu (2026-12-31 18:48 UTC):** tarama açık, son koşu 0 dk önce (çıkış 0) · 3161 dk açık · ayarlar tam
> Son tarama: 14 piyasa · READY 0 · WATCH 11 · çıkış uyarısı 0 · bu taramada gönderilen 0 · HATA var: HYPEUSD: Hyperliquid HYPE 15m: HTTP 429,VVVUSD: Hyperliquid VVV 5m: HTTP 429

**Kaçan alarm kontrolü:** son 3 günde motorun Telegram'a göndermesi gereken her READY defterde. ✓

**READY: 10 · sonuçlanan 10 · DOL 2 / T1+BE 2 / BE 0 / stop 6 · toplam -2.54R · ortalama -0.25R**

> 20 sonuçlanmış işlem daha gerekiyor (karar eşiği 30).

| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-31 04:02 | BNBUSD | short | 1d | KALAN STOP | | | | | | | | | |
| 2026-12-30 05:02 | USDJPY | long | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-30 05:02 | NAS100 | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-28 07:33 | BNBUSD | short | 1d | T1: %50 KÂR AL | | | | | | | | | |
| 2026-12-28 07:18 | AUDUSD | short | 1d | T2: KALANI KAPAT | | | | | | | | | |
| 2026-12-28 06:08 | AUDUSD | short | 1d | T1: %50 KÂR AL | | | | | | | | | |
| 2026-12-26 23:54 | ZECUSD | long | 1M | CRT OLUŞTU | | | | | | | | | |
| 2026-12-26 00:03 | BNBUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-25 14:08 | BNBUSD | short | 1d→1h | A | 8.8 | 468.19000244140625 | 477.2200012207031 | 452.7873992919922 | 441.2015380859375 | 2.36 | T1 alındı | 0.35 | 1.84 |
| 2026-12-25 10:33 | ETHUSD | short | 1d | STOP | | | | | | | | | |
| 2026-12-25 06:04 | ETHUSD | short | 1d→1h | B | 9.2 | 1574.13 | 1609.64 | 1515.44 | 1487.46 | 1.91 | Stop | -1.00 | 0.25 |
| 2026-12-25 06:03 | AUDUSD | short | 1d→1h | B | 9.0 | 0.6518055200576782 | 0.6540512110710144 | 0.650477260351181 | 0.6488871574401855 | 1.14 | DOL ✓ | 0.95 | 1.69 |
| 2026-12-25 02:08 | ETHUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-22 05:50 | BTCUSD | short | 1d | ÇIKIŞ UYARISI | | | | | | | | | |
| 2026-12-21 16:53 | USDJPY | long | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-21 15:38 | AUDUSD | short | 1d | STOP | | | | | | | | | |
| 2026-12-21 07:00 | AUDUSD | short | 1d→1h | B | 8.6 | 0.6477103233337402 | 0.6482461359024048 | 0.6432105600833893 | 0.6404508352279663 | 10.04 | Stop | -1.00 | 0.55 |
| 2026-12-21 05:15 | AUDUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-18 23:05 | SOLUSD | short | 1d→1h | B | 8.8 | 57.25 | 58.83200302124023 | 54.552635192871094 | 53.00337600708008 | 2.10 | Stop (aynı CRT, sayılmaz) | -1.00 | 0.00 |
| 2026-12-18 21:00 | SOLUSD | short | 1d→1h | B | 8.7 | 57.33 | 59.05 | 54.595 | 52.97 | 2.01 | Stop | -1.00 | 0.14 |
| 2026-12-18 08:31 | BNBUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-18 08:31 | SOLUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-18 00:20 | BNBUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-18 00:20 | SOLUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-17 23:11 | NAS100 | short | 1M | ÇIKIŞ UYARISI | | | | | | | | | |
| 2026-12-16 16:14 | NAS100 | short | 1w | ÇIKIŞ UYARISI | | | | | | | | | |
| 2026-12-16 10:02 | BNBUSD | long | 1d→1h | B | 8.7 | 426.62 | 416.07 | 440.935 | 449.18 | 1.70 | DOL ✓ | 1.75 | 2.24 |
| 2026-12-16 00:02 | BNBUSD | long | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-12 00:03 | BTCUSD | long | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-10 19:00 | XRPUSD | short | 1d | CRT OLUŞTU | | | | | | | | | |
| 2026-12-10 16:38 | NAS100 | short | 1w | CRT OLUŞTU | | | | | | | | | |
| 2026-12-08 00:01 | XAUUSD | short | 1d→1h | B | 8.6 | 3802.199951171875 | 3851.5000418526784 | 3737.7000732421875 | 3653.60009765625 | 2.96 | Stop | -1.00 | 1.26 |
| 2026-12-07 23:01 | GBPUSD | short | 1d→1h | B | 9.1 | 1.2992750406265259 | 1.3023594890322003 | 1.2965287566184998 | 1.291922926902771 | 2.21 | Stop | -1.00 | 0.41 |
| 2026-12-07 20:56 | NAS100 | short | 1w→4h | B | 9.0 | 26887 | 27859.89285714286 | 26082.25 | 25027.5 | 1.89 | T1 alındı | 0.41 | 1.28 |
| 2026-12-06 22:34 | BNBUSD | short | 4h→15m | - | 8.5 | 458.55 | 466.81 | 452.275 | 442 | 1.49 | Stop | -1.00 | 0.65 |
