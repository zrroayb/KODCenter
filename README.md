# KOD CRT alarm defteri

Telegram'a giden her alarm (otomatik, saatte bir; `scripts/alert-ledger.ts`). Sonuç canlı kuralla
15m mumlardan: EQ öncesi stop −1R, EQ sonrası girişe dönüş 0R (BE), DOL = tam DOL R. Aynı mumda
stop ve hedef → stop sayılır. Maliyet düşülmez. Fiyat kaynağı sistemle aynı (Yahoo / Binance).

**READY: 1 · sonuçlanan 1 · DOL 0 / BE 0 / stop 1 · toplam -1.00R · ortalama -1.00R**

> 29 sonuçlanmış işlem daha gerekiyor (karar eşiği 30).

| Gönderim UTC | Sembol | Yön | TF | Giriş tipi | Puan | Giriş | Stop | EQ | DOL | Plan RR | Sonuç | R | En iyi R |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 2026-12-06 22:34 | BNBUSD | short | 4h→15m | - | 8.5 | 458.55 | 466.81 | 452.275 | 442 | 1.49 | Stop | -1.00 | 0.65 |
