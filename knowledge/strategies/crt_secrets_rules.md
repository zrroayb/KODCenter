# CRT Secrets — kaynak kuralları ve motorla karşılaştırma

Kaynak: Romeo, "CRT Secrets #1–#10" (YouTube, Türkçe altyazılı). Tam döküm sahibinin NotebookLM
defterinden katı kurallarla alındı (yalnız kaynak; yoksa "BİLMİYORUM", belirsizse "NET DEĞİL"):
`crt_secrets_source_all.md` (2026-12-07). Bu dosya o dökümün özeti; her kuralın yanında video
numarası var (#n). Kaynakla çelişen eski kural varsa **kaynak kazanır**; kaynakta olmayan kural, eşik
ya da tanım sahibine sorulmadan motora eklenmez (CLAUDE.md §6).

> Bu dosyanın 2026-10-02 – 2026-12-07 arasındaki hali doğrulanmamış bir NotebookLM özetine
> dayanıyordu (örn. "range fitille çizilir", "T1 = kâr al ve/veya BE", "1D → 1H veya 15m"). Aşağıdaki
> her şey tam dökümden.

## 1. Üç mum
- C1 accumulation (range), C2 manipulation (C1'in high'ını ya da low'unu süpürür, turtle soup / stab),
  C3 distribution (hedefe genişleme) (#2, #3, #7).
- C2 süpürdükten sonra ters tarafta kapanır: tepe süpürüldüyse altında, dip süpürüldüyse üstünde.
  **C2 kapanmadan işlem yok** (#1, #3, #7).
- Yeni başlayan yalnız C3'ü işler; C2 yavaş, kararsız, zor (#3, #7). Giriş **C3'ün açılışında**: kısa
  iğne / OTE, sonra genişleme (#7).
- 2 mumlu CRT: fiyat C2 içinde doğrudan hedefe giderse (#7).
- "C2, C1 ile aynı yönde" (#3): C2 önce C1 yönünde gidip süpürür, sonra döner. Renk kuralı yok.
- **Bilmiyorum / net değil:** range fitilden mi gövdeden mi; C2 fitili ne kadar dışarı çıkmalı; C2 hem
  high hem low alırsa; C1 ile C2 arasında mum olabilir mi, inside bar; C3 hedefe gitmeden kapanırsa C4
  işlenir mi.

## 2. Zaman dilimi ve zaman
- Range TF: 4H, 1D, 1W (başlangıç); ileri seviye 1M, 3M, 6M, 12M (#1, #2, #4).
- Eşleşme (Model #1'in arandığı TF): **1M → 1D, 1W → 4H, 1D → 1H** (#1, #9).
- **Düzeltme (2026-12-28):** CİC #2 açıkça söylüyor: "4-hour CRT, 15-minute model number one"
  (`crt_cic_secrets_of_time_2026-12.md`). CRT Secrets serisinin kendisinde
  4H range'in onay TF'si **net değil**: genel hiyerarşide 1H ve 15m; "günlük / 4H / mikro range →
  15m veya 5m" ileri düzey mikro yapı için (#1, #4, #6, #7).
- Zaman fiyattan önemli; mumun açılış zamanı, kapanış zamanı ve arası okunur (#1, #4).
- Haftalık profil (#1): Pazartesi sahte high/low; Salı/Çarşamba haftanın gerçek high/low'u ve Model
  #1; Perşembe/Cuma karşı uç. Hafta "Pazartesi gece yarısı" açılır, "Cuma 17:00" kapanır (saat dilimi
  yok). Kriptoda haftalık zaman için Pzt–Cuma alınır (#1).
- 1/5/9, 2/6/10 gibi saat kalıpları reddedilir (#7).
- **Bilmiyorum:** NY/UTC saati, killzone/seans kuralı (#9'da tek örnek: "Salı Londra seansı, önemli
  detay"), aylık profil, işlem yapılmayan gün/saat, haber günleri.

## 3. Yön, key level, hedef likidite
- HTF yönü = HTF mum şekli + HTF CRT hedefi (A → B, %50) + piyasa profili (eski high/low'lar)
  (#3, #8, #9).
- HTF trendinin tersine CRT seçilmez (#8); SMT de yalnız HTF trend yönünde aranır (#9).
- **Key level zorunlu**: "key level'sız CRT acemi hatası" (#5, #7). Key level = fiyatın tepki vermesi
  beklenen seviye (#5): önceki gün/hafta/ay high/low (eski high/low); **mum açılış fiyatı** (düşüş
  mumunun açılışı destek, yükseliş mumunun açılışı direnç) (#6); HTF FVG (#1, #9). C2 key level'ı
  süpürür; key level'a varmadan oluşan CRT/kırılım sahtedir (#5, #7).
- Sweep'in key level'a ne kadar yakın olacağı: **net değil**.
- Premium/discount: **net değil** (CRT kuralı olarak işlenmiyor). Kiss of Death'i range'in alt
  %25'inde sever (#2).
- Fiyat iki sebeple hareket eder: likidite almak ya da boşluk doldurmak (#3). DOL'un ayrıntısı
  kitapta (#10).

## 4. Giriş
- Her giriş ya **Model #1** ya **True MSS** (#9).
- **Model #1** (#1): eski high/low'u süpüren **kalın** mum (short: kalın yükseliş mumu, long: kalın
  düşüş mumu); onun tersine kapanış = tetik ("as soon as you close below it it's the trigger").
  Kapanışın gövdenin mi fitilin mi ötesinde olacağı ve "kalın"ın ölçüsü **net değil**. Rastgele zayıf
  mum seçmek yaygın hata (#1). FVG ile gelirse olasılık artar (#1).
- **True MSS** (#3, #5): Low → High → Lower Low → **LL'yi yapan son tepenin** ("the high that broke the
  low") gövde kapanışıyla kırılması; short'ta aynası. Kaç mum içinde: **bilmiyorum**. Breaker = True
  MSS (#3).
- True MSS sonrası giriş: breaker / OTE geri çekilmesi, sweep ucu ile MSS tepesi arası; %50 önemli,
  güçlü trendde daha sığ (#3, #7). Fib oranları **net değil**.
- **Kiss of Death Turtle Soup** (#2): hedeften hemen önceki son hızlı süpürme; LTF Model #1 / True MSS
  ile girilir. Mekanik tanımı yok.
- Kapanış beklenir: "close is the trigger" (#1). Emir tipi: **bilmiyorum**.
- SMT görünce de iki onaydan biri (Model #1 / True MSS) beklenir (#6).

## 5. Stop, hedef, yönetim
- Stop: turtle soup ucunun hemen ötesi (#1, #9). Tampon: **bilmiyorum**.
- **T1 = %50 EQ: her zaman kâr al** ("always take profit at the 50%", #2, #6, #8). Ne kadarı:
  **bilmiyorum**. **Stop'u BE'ye çekmek kaynakta yok.** EQ'dan sonra fiyat izlenir, dönüyorsa ısrar
  edilmez; EQ'ya gelip dönen CRT başarısız değil, T1 tamam (#8).
- T2 = C1'in karşı ucu (CRT high/low) ya da HTF profile göre daha uzak likidite (eski high/low, ATH)
  (#2, #3, #8).
- Ters SMT oluşup onaylanırsa hedef iptal (#8). Çıkış fiyata ya da zamana göre (#9; zaman kuralı
  yok).
- **Bilmiyorum:** minimum RR, risk %, günlük kayıp limiti, trailing stop, kaliteye göre lot.
- Az işlem: günde en fazla 1, haftada 1–2 kaliteli işlem (#1, #3, #4).

## 6. SMT
- Şart değil: ek onay, genişleme hızlandırıcı, hedef iptal sinyali (#6, #8, #9).
- Çiftler (#6, #8, #9): EURUSD–DXY (ters), EURUSD–GBPUSD, ES–NQ–YM, BTC–ETH, altın–gümüş.

## 7. Yaygın hatalar ve "CRT değil"
- Key level'sız CRT; key level'a varmadan alınan sahte CRT/MSS (#5, #7).
- C2 kapanmadan girmek (#3, #7).
- Seçici olmamak, rastgele zayıf mum (#1).
- Alt TF'de aşırı işlem (#4).
- HTF trendine ters CRT (#8).
- SMT oluştuğu halde eski hedefte ısrar (#8); SMT görünce onaysız girmek (#6).
- Sosyal medya kalıpları (Strat, pinbar, "forever model", "next day") ve tek başına perakende
  BOS/ChoCH/FVG/OB CRT değil (#1, #6, #7).
- Kural her piyasada aynı (#5).

## Motor ↔ kaynak (2026-12-07, tam döküme göre)

Köken: **Kaynak** (#n) · **Çıkarım** (kaynaktaki bir kuraldan zorunlu sonuç) · **Sahibinin kararı** ·
**Tahmin** (bizim sayımız/seçimimiz, kaynakta yok) · **Eski sistem** · **Farklı** (kaynak başka şey
diyor) · **Eksik** (kaynakta var, motorda yok).

| Motor kuralı | Köken | Not |
|---|---|---|
| 3 mum, yalnız C3; C2 kapanmadan READY yok | Kaynak (#1, #3, #7) | |
| C2 range dışında kapanırsa CRT yok | Kaynak (#1, #7) | |
| Giriş C3 açılışının işlem tarafında (long altında, short üstünde) | Kaynak (TPT #2/#4, #7) | 2026-12-10 varsayılan; ölçüm: 2 yıl net +3.40R → +6.84R, 4 yıl kripto −19.33R → +1.76R |
| C3 girişsiz kapanırsa setup biter (C4 yok) | Çıkarım | Kaynakta C4 kuralı yok; "yalnız C3"ten |
| C3'ü kapanmış (biten) CRT yeni C1/C2 çiftini gölgelemez; motor grafikle aynı en yeni CRT'yi okur | Çıkarım + Sahibinin kararı | 2026-12-14 (ETHUSD 1D 13 Ara kaçışı; 30 günde 5 coinde 50 CRT'nin 17'si gölgedeydi). 2026-12-15 geri alındı (sahibi: "R en yüksek olana dön"): uzun testlerde R düştü (2 yıl +3.98R → +0.84R, 4 yıl kripto +3.37R → −15.87R); varsayılan `hold`, bu okuma `staleRaid: "yield"` (ölçüm) |
| Giriş C3'ün herhangi bir anında; ikinci yarıda kalite uyarısı | Farklı (kısmen) | Kaynak: giriş C3 açılışında (#7). Uyarı Power of 3'ten |
| C1, C2'den 6 mum geriye kadar aranır | Sahibinin kararı | Kaynak: bilmiyorum |
| Range fitil (wick) ile | Tahmin | Kaynak: net değil |
| İki tarafı alan C2 CRT değil | Tahmin | Kaynak: bilmiyorum |
| 1M → 1D, 1W → 4H, 1D → 1H | Kaynak (#1, #9) | |
| 4H → 15m | Kaynak (CİC #2) | "4-hour CRT, 15-minute model number one". Canlıda kapalı: sahibinin kararı, ölçümde zarar (1 yıl kripto net −74.5R) |
| Mum saatleri: FX/altın/NAS NY 17:00, kripto UTC | Tahmin | Kaynak: "Cuma 17:00", saat dilimi yok |
| Key level zorunlu; C2'nin süpürdüğü uç key level'da | Kaynak (#5, #7) | |
| Key level = önceki **3** D/W/M mumunun high/low'u | Kaynak + Tahmin | Kaynak "önceki gün/hafta/ay"; 3 sayısı bizim |
| + HTF swing (5'li fraktal, son 20 mum) | Kaynak + Tahmin | "eski high/low" kaynakta; fraktal ve 20 bizim |
| + HTF FVG | Kaynak (#1, #9) | |
| Sweep ucu key level'a 3 × stop tamponu kadar yakın | Tahmin | Kaynak: net değil |
| Mum açılış fiyatı key level (long: düşüş mumu açılışı, short: yükseliş mumu açılışı) | Kaynak (#6) + Tahmin | 2026-12-07 eklendi; hangi mumlar (aynı önceki 3 D/W/M mumu) bizim |
| HTF yönü zorunlu, ters trend yok | Kaynak (#8, #9) | |
| Piyasaya ters CRT yok: bir üst TF yapısı (1D → W, 1W → M) LH + LL iken long, HH + HL iken short engellenir (2026-12-22) | Kaynak #8 + Sahibinin kararı | "avoid picking bearish CRTs in a bullish market and vice versa"; yapı okuması ve "bir üst TF" bizim |
| Yön = C3'teki aynı yönlü D/W/M CRT ya da HTF trend yapısı; ters D/W/M CRT veto | Kaynak + Sahibinin kararı + Tahmin | Kaynak: mum şekli + CRT hedefi + profil; trend algoritması bizim |
| Kabul görmüş karşı-trend fade'i bastırma | Sahibinin kararı (2026-07-26) | #8 ile uyumlu |
| PD: short CRT range'in üst yarısından, long alt yarısından (blocker) | Çıkarım | PD kaynakta net değil; ama T1 = EQ girişin önünde olmalı |
| EQ girişten önce görüldüyse setup tüketildi | Çıkarım | T1 zaten gerçekleşmiş (#8) |
| Onay: Model #1 ya da True MSS, hangisi önce | Kaynak (#9) | |
| Model #1 = sweep mumunun gövdesi ötesinde ters kapanış | Kaynak; gövde/fitil net değil | |
| Model #1'de "kalın" ölçüsü yok (her mum) | Bilmiyorum | Kaynak kalın diyor, ölçü vermiyor; bizim ölçümüz reddedildi (−4.81R) |
| True MSS'te kırılan seviye = sweep öncesi **son** swing (LL'yi yapan son tepe) | Kaynak (#5) + Tahmin | 2026-12-07 kaynağa döndü (`last-swing`); 24 mum geriye bakış bizim |
| Onayın mum sayısı sınırı yok; tek zaman sınırı C3 | Kaynak (#3, #7) | 2026-12-07: 12/16 mum (bizim) kaldırıldı |
| Kırılım sweep'in en uç noktasından SONRA gelmeli; kırılımdan sonra ve girişten önce yeni uç → kırılım geçersiz, sıra yeni uçtan başlar | Çıkarım (#5) | 2026-12-07, gerçek veride NAS100 1W→4H: onay Pazartesi, haftanın gerçek tepesi Çarşamba. Kaynaktaki sıra (Low → High → LL → kırılım); girişten sonra yeni uç yalnız stop'u ilgilendirir. `sweepRestart: "off"` eskisi |
| Kırılım = işlem yönünde gövde kapanışı, güç şartı yok | Kaynak (#1, #5) | 2026-12-07: eski gövde ≥ %50 / boy ≥ 0.8× şartı kaldırıldı |
| Giriş A: Model #1 kapanışı (C3 içinde) | Kaynak (#1) | |
| Giriş B: kırılan seviyeye / FVG kenarına retest + işlem yönünde kapanış | Kaynak + Tahmin | Breaker/OTE geri çekilmesi (#3, #7), "kapanış tetik" (#1); seviyenin seçimi bizim |
| Stop sweep'in girişe kadarki en uç noktasının ötesi (C2'nin ucu, C3 daha ileri gittiyse C3'ün ucu) | Kaynak (#1, #7, #9) + Sahibinin kararı | 2026-12-22; girişten sonra stop yerinden oynamaz |
| C3 girişten önce C2 ucunu aşarsa CRT geçerli kalır (daha derin sweep, onay yeni uçtan sonra) | Sahibinin kararı, **Farklı** (#7 stop'u C2 ucuna koyar) | 2026-12-22, uzun testlerde brüt R için; `c3BeyondC2: "invalidate"` = 2026-12-07 kuralı |
| Sweep mumu = en uç noktayı yapan mum | Sahibinin kararı | 2026-12-07; kaynak çok mumlu sweep'i söylemiyor |
| Stop tamponu (spread payı) | Tahmin (teknik) | Kaynak: bilmiyorum |
| T1 EQ'da %50 kâr, kalan yarım orijinal stopla T2'de | Kaynak (#2, #6, #8) + Sahibinin kararı | 2026-12-07: "her zaman kâr al" kaynakta; %50 sahibinin seçimi. 2026-12-16: BE kaldırıldı (sahibinin kararı, uzun testlerde BE'siz yarım kâr iki testte de daha kârlı) — TPT #6 BE'den söz ediyor, bu bilinçli sapma |
| T2 = C1'in karşı ucu | Kaynak (#2, #3) | Kaynak daha uzak HTF likiditeye de izin veriyor |
| Net RR ≥ 1.0 | Eski sistem | Kaynak: bilmiyorum |
| Ters SMT + ters MSS → çıkış uyarısı | Kaynak (#8) | |
| SMT kalite puanı | Kaynak + Eski sistem | Olasılık artırır (#6); ağırlıklar bizim |
| SMT çiftleri: EURUSD–DXY (ters), EURUSD–GBPUSD, NAS100–ES–YM, BTC–ETH, altın–gümüş | Kaynak (#6, #8, #9) | 2026-12-07: DXY/gümüş/ES/YM yalnız SMT verisi olarak eklendi; kaynakta olmayan çiftler (AUD, JPY–CHF, NAS–BTC, altcoin–BTC) çıkarıldı |
| Skor / grade / "Puan X/10" | Eski sistem + sahibinin isteği | Kaynakta yok; READY'yi etkilemez |
| Haftalık profil | Kaynak (#1), yalnız bilgi | Mekanik tanımı yok → kural değil; 2026-12-07'den beri grafik ekranında günün notu (NY günü), huni gün kırılımıyla ölçüyor |
| Kiss of Death TS girişi | **Eksik** | Mekanik tanımı yok |
| 2 mumlu CRT | Kaynakta var, işlenmiyor | Kaynak da başlangıçta yalnız C3 diyor |
| Killzone, haber | Kaynakta kural yok | Motor kullanmıyor (haber yalnız uyarı) |

### Sahibinin kararları (2026-12-07: "kaynağa göre yap")
1. T1: EQ'da **%50** kâr, kalan yarının stop'u **BE** (sahibi seçti; kaynak miktar vermiyor), kalan %50 DOL'a.
2. Key level'a mum açılış fiyatı eklendi (#6); pencere eski high/low ile aynı (önceki 3 D/W/M mumu).
3. True MSS: kaynaktaki "LL'yi yapan son tepe" (`last-swing`).
4. ChoCH 12/16 mum sınırı ve kırılım mumu gücü kaldırıldı. Key level "3 mum" + yakınlık ve net RR ≥ 1
   kaldı (bir sayı şart, kaynak vermiyor; sahibinin risk kuralı).
5. SMT çiftleri kaynağa göre (DXY ters, gümüş, ES, YM yalnız SMT verisi).
6. C3 açılışı ve haftalık profil: kural yok, yalnız ölçüm (huni gün kırılımı).

### Sahibinin kararları (2026-12-07, ikinci tur — kaynakta yoktu, soruldu)
7. **Sweep mumu = sweep'in en uç noktasını yapan mum** (çok mumlu sweep'te kenarı ilk aşan değil). Model #1
   gövdesi ve True MSS'in "son tepe"si bu mumdan okunur; kırılım yoksa her yeni uç sırayla sweep mumu olur.
   `sweepCandle: "first-pierce"` eskisi.
8. **C3, C2'nin kendi ucunu (short: tepesi, long: dibi) girişten önce aşarsa CRT geçersiz**; stop C2'nin ucunda
   (Romeo #7 örneği). Eski C2 yeni C1, C3 yeni C2 olur. Girişten sonra aynı hareket stop'un işi.
   **2026-12-22'de sahibi geri aldı** (brüt R: 2 yıl +22.9 → +35.6, 4 yıl kripto +39.6 → +63.3): CRT geçerli kalır,
   onay yeni uçtan sonra, stop girişe kadarki yeni uçta. Bu kural artık `c3BeyondC2: "invalidate"`.
9. Çıkış %50 EQ + kalan BE / %50 DOL **kalıyor**, ölçmeye devam (EQ'da tam iki koşuda daha iyi; örnek küçük).
10. Net RR ≥ 1.0 **kalıyor**, ölçmeye devam (RR 1.0–1.5 iki koşuda zararda; örnek küçük).

## 2026-12-09 — TPT serisi ile karşılaştırma

Kaynak: `crt_secrets_source_tpt.md` (CRT Secrets #1–#10 + yeni **Romeo TPT #1–#7**). Motor bu
karşılaştırmayla DEĞİŞMEDİ; aşağıdaki "aday" satırları sahibine soruldu.

**Doğrulanan (köken güçlendi):**
- Range fitille çizilir (#1, TPT #5) → "Tahmin" değil Kaynak.
- C2 fitilinin dışarı çıkma mesafesi için sayı yok (#1) → motorda da yok.
- Key level zorunlu, istisna yok: "trading CRT with no key level is a beginner mistake" (#7).
- HTF önceliği: "don't buy bullish CRTs on the lower time frame within a higher time frame bearish CRT" (#8) → ters D/W/M CRT vetosu Kaynak.
- Model #1 = kalın mumun gövdesi ötesinde kapanış (#1); "kalın" için ölçü yok.
- True MSS = "the high that broke the low" (#3, #9) → `last-swing`.
- Kırılım gövde kapanışıyla; fitil = reaksiyon (TPT #5); mum boyu / mum sayısı sınırı yok.
- Breaker = True MSS + kırılan seviyeye retest (#3) → motorun Giriş B'si; "Eksik" değil.
- Retest'te kapanış şart: "it's crucial to wait for the close" (#1).
- Stop = turtle soup ucunun ötesi (#9).
- T1 = %50, T2 = karşı uç (#2, #8); T1'de kısmi kâr ve BE: "a lot of the mistakes come from not taking partials at the 50%" + "break even stop losses" (TPT #6) → BE Kaynak; %50 miktarı hâlâ sahibinin kararı.
- EQ girişten önce görüldüyse setup tüketildi (#8).
- C3 kaçarsa C4 yok: "miss, journal, catch next time" (#7).
- SMT çiftleri (#6) motorla aynı; SMT yalnız HTF yönünde aranır (#9).
- FVG zorunlu değil, olasılığı artırır (#1).

**Belirsiz kalan (NET DEĞİL):** iki tarafı alan C2; C1 geriye bakışı / iç mumlar; çok mumlu sweep'te
hangi mum; C3'ün C2 ucunu girişten önce aşması (#8 belirsiz → sahibinin kararı duruyor); stop
tamponu; minimum RR; T1 miktarı; Kiss of Death'in mekaniği; order block tanımı.

**Adaylar (motordan farklı; sahibine soruldu, ölçülmeden değişmez):**
1. **C3 açılış filtresi** — "trade the open of candle 3 ... trade below the open, this is your trading zone" (#7) ve "every single buy when you're bullish should be below the opening price ... every single sell is above the opening price" (TPT #2/#4). Motor: giriş C3'ün açılışına göre sınırsız. **Sahibi ölçmeyi seçti (2026-12-09):** `c3Open: "required"`, huni V21; diğer adaylar şimdilik ölçülmüyor. Ölçüm (NET): 2 yıl 1D/1W/1M +3.40R (144) → +6.84R (79); 4 yıl kripto −19.33R (196) → +1.76R (117). Ön-kayıtlı kural geçti; **2026-12-10 sahibinin kararıyla varsayılan** (`c3Open: "off"` eskisi).
2. **Ayın 4. haftası** — "week four is probably going to be a chopfest which we avoid so we stick to week one two and three" (TPT #4). Motor: yok. Ölçüldü (2026-12-10, `week4: "skip"`, 22. gün ve sonrası): 4 yıl kripto net +3.41R → −1.05R, reddedildi.
3. **Kriptoda hafta Pzt–Cuma** — "in crypto just pick Monday to Friday" (#1; ölçüldü 2026-12-10 `cryptoWeekend: "skip"`, hafta sonu giriş yok: 4 yıl kripto net +3.41R → −0.96R, reddedildi); haftalık açılış "Monday midnight", Pazar akşamı sayılmaz (#1, #6). Motor: kripto Pzt–Paz UTC, FX Pazar 17:00 NY seansı Pazartesi'ye sayılır.
4. **Swing key level** — "the lows that break the high or the highs that break the lows" + "3 months low, previous 6 months low, previous 12 month low" (TPT #3, #5). Motor: 5'li fraktal, son 20 mum, önceki 3 D/W/M mumu (Tahmin).
5. **"Bullish piyasa" tanımı** — bearish PD array'ler ihlal, bullish olanlar korunuyor, düşüş mumu sonraki mumca yutuluyor (TPT #3). Motor HTF trendi: kendi yapı okumamız.
6. **Zaman** — "time is more important than price", "price levels are useless until the time is considered" (#1, TPT #1/#3); haftalık profil (Pzt sahte, Salı gerçek tepe/dip, Prş/Cuma), Judas 02:00, swing 02:50–03:10, 09:30 / 13:30 manipülasyon, 9:50–10:10 makro (TPT #4–#6). Motor: yalnız bilgi notu.

**Çelişki (videolar arasında):** 1D range'in onay TF'si #1'de 1H, TPT #7'de "five minute, 15 max".
#4 "only allowed to trade 4hour candle daily candle weekly candle" der; motor 1M'yi işler, 4H canlıda
kapalı (ölçüm: 1 yıl kripto 4H net −74.5R).

**FVG key level (2026-12-10):** düz üç mumluk boşluk (range TF + üstündeki D/W/M), displacement şartı yok — eski %52 gövde / 0.75× boy eşiği bizim tahminimizdi, kaynakta yok (XRPUSD 1D örneği).

**Yeni kavramlar (motorda yok, kural değil):** rejection block ("an order block with a long wick";
HTF rejection block = LTF order block; "SMT equals rejection block equals equal lows"), candle SMT,
iki aşamalı SMT onayı (Model #1 ilk, key level + zamanda True MSS güçlü), "manipulation at the end
of a previous candle → distribution in the next candle with minimal manipulation" (#6), two-candle
CRT (#7), T2 sonrası uzatma hedefi (HTF likidite / FVG / Fib 1.618), zamana göre çıkış (TPT #7).

## Ölçüm geçmişi (eski "Uygulama durumu" tablosu)

Aşağıdaki "Kaynak" kelimeleri 2026-12-07 öncesindeki doğrulanmamış özete göredir; güncel köken yukarıdaki tabloda.

| Kural | Durum |
|---|---|
| Grafikte Candle 1 H/EQ/L, 3 mum fazı, HTF→LTF taşıma | ✅ `src/lib/charts/crtRange.ts` |
| Günlük/4H mum NY 17:00 kapanışına hizalı (FX/altın/NAS) | ✅ `candleAggregation.ts`, `nyCloseDaily` (2026-10-02) |
| Key level zorunlu | ✅ blocker (2026-10-02); 2026-11-14'ten beri yalnız üst TF eski D/W/M seviyeleri |
| HTF yönü zorunlu, istisnasız | ✅ blocker (2026-10-02); 2026-11-14'ten beri D/W/M CRT'den, nötr = blocker |
| Sadece Candle 3 (C2 HTF kapanışını bekle) | ✅ C2 range içinde kapanmadan READY yok (blocker, 2026-10-02); giriş C3'ün zaman penceresinde dolmalı, C2 içindeki retest sayılmaz, C3 girişsiz kapanırsa setup biter (2026-10-03, `candle3Window`) |
| 1/5/9 bonusu kaldır | ✅ skor ve referans mum kalitesinden çıkarıldı |
| 1M → 1D anchor | ✅ eklendi (grafik + motor + replay) |
| Model #1 doğrudan giriş (Giriş A) | ✅ 2026-12-06 varsayılan (`entryModel: "model1-close"`): onay Model #1 ve kapanış mumu C3 içindeyse giriş o kapanış, retest yok; C2'deki Model #1 → Giriş B. Huni 47697619843: 22.50 READY / +3.37R (yalnız Giriş B 21.50 / +5.13R; kayma aralıkları örtüşüyor). Örnek < 30. |
| T1 = EQ'da kâr al | ➖ 2026-12-06 ölçüldü: EQ'da yarım + BE, DOL+BE'yi 4 kaymanın 0'ında geçti (2.76R vs 3.37R) → çıkış DOL + EQ'da BE kaldı (kaynağın "ve/veya BE" okuması). |
| Alt TF onayı + giriş | ✅ **2026-11-28 kaynağa döndü:** onay = Model #1 (kalın sweep mumunun gövdesi ötesinde ters gövde kapanışı) ya da True MSS (sweep öncesi swing), hangisi önce kırılırsa (`chochReference: "romeo"`); giriş = retest + işlem yönünde mum kapanışı, dolum kapanıştan (`entryConfirm: "close"`, "kapanış gelmeden işlem yok"). Önceden yazılmış kuralla seçildi: aynı 47 günlük gerçek veride (12 sembol, kayma 0..3 ort.) 6.75 READY / +1.46R (önceki varsayılan 10.5 / +1.00R). Örnek < 30: avantaj kanıtı değil (`docs/CRT_ROMEO_2026-11-28.md`). Eski 'sweep sonrası ilk kırılım' `chochReference: "post-sweep-first-break"`, dokunuşla dolum `entryConfirm: "touch"` ile seçilebilir. |
| True MSS tam sıra (Low → High → Lower Low → High kırılması; short'ta aynası) | ✅ 2026-12-03 varsayılan (`mssReference: "sequence"`): High = sweep'in aldığı likidite (sweep öncesi 24 onay mumunun ucu), referans = onunla sweep arasındaki en derin geri çekilme; düz merdivende MSS yok. Huni 47213203075: 21.25 READY / +9.80R (eski tanım 20.75 / +10.30R). Örnek < 30. |
| Giriş dolumu = fiyat giriş seviyesine ulaşmalı (FVG bölgesine dokunuş yetmez) | ✅ 2026-11-14 |
| Hedefe giderken ters SMT + ters MSS → hedef iptal | ✅ uyarı (`targetInvalidation.ts`, Telegram ÇIKIŞ UYARISI; otomatik kapatma yok) |
| Power of 3: C3 girişi erken olmalı | ✅ kalite uyarısı (C3'ün ikinci yarısında giriş), ayrıntı `power_of_3.md` |
| Gemini bilgi tabanı + talimatlar | ✅ `src/lib/gemini/crtKnowledge.ts`, `systemInstructions.ts`, trade mentoru prompt'u |
| True MSS sırası: kırılım sweep ucundan sonra (yeni uç → sıra yeniden) | ✅ 2026-12-07 varsayılan (Çıkarım #5). Huni 47903898030 (48.2 gün, 12 sembol, kayma 0..3 ort.): 46.75 READY / +2.54R brüt; korumasız eski okuma (V17) 43.25 / +2.06R. Fark küçük; örnek < 30. |

## 2026-12-10 — Aynı zaman diliminin eski high/low'u key level mı? (sahibinin kararı: değişmez)

Kaynak "old daily/weekly/monthly high/low" diyor ama aynı TF'nin (1D CRT için eski günlük) seviyesinin sayılıp sayılmadığını söylemiyor. Örnek: SOLUSD 1D short, C2 63.00'ı süpürdü, eski günlük dip 62.97; motor yalnız üstündeki W/M'ye baktığı için "key level yok". Sahibi: "bilemedim, kalsın böyle". Motor yalnız üst TF seviyelerine bakmaya devam eder; yeniden sorulmaz.

## 2026-12-12 — Key level kaynağa göre düzeltildi

10 Aralık'taki "aynı TF'nin eski high/low'u sayılmaz" kararı, Romeo'nun "Key levels that actually work" videosuyla (CRTology ep.8: "a daily key level gives an hourly expansion"; örnekte günlük mumun açılışı 1H expansion'ı başlatıyor) geçersiz kaldı. Motor artık key level'ı CRT'nin kendi range TF'sinde de arıyor (Kaynak), kapanış ve %50'yi key level sayıyor (Kaynak: "highs, lows, opening prices, closing prices of candles and 50% of candles"), FVG'yi tek başına key level saymıyor (Kaynak: "FVGs are useless except if they are regarded as old highs"). Seçim: range TF'de C1'den önceki son 3 mum + swing'ler — üst TF'lerde kullanılan sayıyla aynı (Çıkarım: kaynak sayı vermiyor). Ayrıntı: `crt_romeo_channel_2026-12.md`.


## 2026-12-13 — Günlük mum saati
- Sahibinin kararı ("Romeo'ya uy full"), kaynak: Romeo "What is CRT" — "a reset tomorrow at midnight New York", günlük CRT'de "sell above the Monday midnight open". FX/altın/NAS günlük mumu NY 00:00 → 00:00; önceki NY 17:00 (TradingView FX günlüğü) kaldırıldı. Haftalık Pazar 17:00 NY, 4H NY 17:00 ızgarası, kripto UTC değişmedi.

## 2026-12-13 — T2 hedefi (Romeo "What is CRT")

T2A = C1'in açılışı, T2B = C1'in karşı ucu; "whichever one hits, the CRT is considered completed". Motor: C1'in açılışı EQ ile karşı uç arasındaysa T2 = açılış, değilse karşı uç (`t2Target`, varsayılan; `"opposite"` eski). Kaynak: Romeo kanalı "What is CRT". NET ölçüm: 2 yıl +5.77R → +6.41R, 4 yıl kripto +0.20R → +4.94R.
