# Ham CRT kalitesi — C2 dönüşü, sweep derinliği, C1 boyu (2026-11-28)

Kaynak: `.github/workflows/crt-quality.yml` koşu **46198139289**, `scripts/crt-quality.ts`. Yahoo/Binance,
12 sembol, ~55 gün, 4H (C3 15m ile sıralandı) + 1D (C3 1H ile). Motor kuralı DEĞİŞMEDİ.

Soru: motor C2'yi yalnız "range içinde kapandı" diye kabul ediyor; ne kadar süpürdüğüne ve ne kadar
içeri döndüğüne bakmıyor. Bybit BTC 4H'ta gözle bakınca 18 CRT'nin 12'si zayıf göründü. "Temiz"
CRT'ler C3'te gerçekten daha iyi mi?

Ölçü: ham CRT (`readCrtCycle`, motorun ve grafiğin aynı tanımı) → C3 içinde hedef (C1'in karşı
ucu) / EQ / C2 ucunun aşılması. `naiveR` = C2 kapanışında gir, stop C2 ucu (risk en az C1'in %10'u),
hedef C1 karşı ucu, yalnız C3. Motorun işlemi DEĞİL (ChoCH, retest, key level, D/W/M yok).

## Ön-kayıtlı karar (sonuçtan önce script başlığına yazıldı)

| Grup | n | C3 hedef | C3 EQ | ort. naiveR | toplam |
|---|---|---|---|---|---|
| temiz (dönüş ≥25%, sweep ≥5%, C1 ≥0.6 ATR) | 223 | 28.7% | 82.1% | −0.023 | −5.1 |
| zayıf | 402 | 20.4% | 47.5% | −0.020 | −8.1 |

Fark: hedef +8.3 puan (eşik 10), naiveR −0.003 (eşik 0.10). **GEÇMEDİ → motorda değişiklik yok.**

## Ne öğrendik (kural değil)

1. **Ham CRT'nin kendi avantajı yok:** 625 CRT'de ortalama naiveR ≈ 0 (4H +0.002, 1D −0.108).
   Avantaj — varsa — motorun sonraki kapılarından (ChoCH, retest, key level, D/W/M) gelmek zorunda.
   Aynı gün haftalık huni: güncel motor 11 READY, +3.33R (19 işlem kaldı, örnek küçük).
2. **"Derin dönüş" hedefi daha sık vuruyor ama R kazandırmıyor:** dönüş 0–10% → hedef %10.7,
   75–100% → %75. Bu geometri: C2 derin döndüyse fiyat zaten hedefe yakın, kalan R küçük.
   Benim "zayıf" dediğim 12 kutunun ana gerekçesi buydu; ölçüm bunu avantaj olarak DOĞRULAMADI.
3. **Sweep derinliği R ile ayrışıyor (ama bu veride bulundu):** sweep <5% −0.10, 5–15% −0.13,
   15–30% +0.05, 30–60% +0.09 ort. naiveR. Aynı veride bulunduğu için kanıt değil →
   **H2** olarak yalnız 2026-11-29 sonrası verilerle sınanacak (workflow her cumartesi
   `--since 2026-11-29` ile ayrıca raporluyor; eşik: her grupta n ≥ 100 ve fark ≥ 0.10R).
   Tahmini yeterli örnek: ~3 hafta (ölçülen hız ≈ 13 ham CRT/gün).
4. Kripto 5 sembolün hepsinde ham CRT naiveR negatif, FX/altın/NAS'ta sıfır ya da pozitif
   (sembol başına n 32–80, ayrım için az).

## Bybit

Grafik (OpenMarket, Crt workspace) Bybit BTCUSDT 4H. Site ve Telegram taraması kriptoyu Binance'ten
çekmeye devam ediyor: Bybit API'si ABD IP'lerini (GitHub Actions koşucuları) reddedebiliyor ve bu
oturumdan Bybit'e erişim yok, yani geçişi doğrulayamam. Fiyatlar perpetual ile spot arasında
küçük fark gösterir; CRT tespitine etkisi ölçülmedi.
