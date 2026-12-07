# CRT Secrets — kaynak kuralları (sahibin referans kaynağı)

Kaynak: "CRT Secrets Türkçe Altyazılı" oynatma listesi (Romeo / Dr. Romeo / thorfinn), NotebookLM
ile çıkarılan özet (2026-10-02). Motor, grafik ve Gemini bilgi tabanı bu kurallara göre
hizalanır. Kaynakla çelişen eski kural varsa **bu dosya kazanır**.

## 1. Range (Candle 1) ve çizim
- CRT 3 mum döngüsüdür: **Candle 1** (accumulation, range), **Candle 2** (manipulation / sweep /
  turtle soup), **Candle 3** (distribution, hedefe genişleme). İstisna: hızlı piyasada 2 mumlu CRT.
- Range High/Low **wick** (uç noktalar) ile ölçülür. Gövde, sweep sonrası kalın mumun tersine
  kapanışını (reclaim/trigger) kontrol için kullanılır.
- **EQ (%50)** çizilir; Target 1'dir.
- Çizgiler Candle 1'in High / EQ / Low'undan başlar, sağa uzatılır.
- Range TF'leri: 1W, 1D, 4H (ileri seviye 1M). HTF range seviyeleri alt TF grafiğine **aynen
  taşınır**; giriş ve iç yapı alt TF'de aranır.

## 2. TF eşleşmesi ve zamanlama
- 1M → 1D · 1W → 4H · 1D → 1H veya 15m.
- Haftalık döngü: Pazartesi sahte high/low; Salı/Çarşamba haftanın gerçek high/low'u (turtle
  soup); Perşembe/Cuma karşı uç hedeflenir.
- 4H "1/5/9 NY açılış" gibi **mekanik saat kalıpları reddedilir**.

## 3. Setup sırası
1. **Sweep:** Candle 2, Candle 1'in High (BSL) veya Low (SSL) dışına **fitille** hızlı atış; range
   dışında kapanış olmamalı.
2. **Reclaim (şart):** sweep yapan kalın mumun tersine **gövde kapanışı**; kapanış gelmeden işlem yok.
3. **Alt TF onayı:** Model #1 (kalın mumun tersine gövde kapanışı) veya **True MSS** (Low → High →
   Lower Low → High'ın yukarı kırılması; short için tersi). FVG ve SMT olasılığı artırır. "Kiss of
   death turtle soup": hedeften önceki son manipülasyon.
4. **Giriş:** A) Model #1 kapanışı; B) True MSS sonrası FVG / OTE (%62–79) / retest bölgesi.
5. **Stop:** turtle soup mumunun uç noktasının hemen ötesi.
6. **Hedef:** T1 = EQ (kâr al ve/veya stop BE); T2 = karşı uç (DOL).

## 4. Geçersizlik ve filtreler
- Range dışında kapanış (acceptance) veya sweep ucunu kırıp o yönde genişleme → geçersiz.
- Hedefe giderken ters SMT + Model #1 / True MSS → hedef iptal.
- EQ'ya ulaşıp karşı uca gidemeyip ters yapı → setup tamamlandı sayılır.
- **HTF yönü: ZORUNLU** — günlük/haftalık/aylık CRT'den ya da (2026-11-28, Romeo "HTF trend yönü") D/W/M trend yapısından okunur; ters bir D/W/M CRT her zaman veto (2026-11-14 kuralı): setup'ın üstündeki D/W/M'den en az biri C3'te aynı yönde, hiçbiri ters değil; üstte aktif CRT yoksa yön yok; C3'ü hedefi almış veya C2 ucunu aşmış üst CRT yön vermez (2026-11-14).
- **Key level: ZORUNLU** (setup'ın üstündeki eski D/W/M high/low, HTF swing high/low (2026-11-28) veya HTF FVG; C1'in kendisi ve hesaplanmış dealing-range uçları sayılmaz).
- Killzone / haber için kodlanabilir mekanik kural kaynakta yok.

## 5. Yaygın hatalar
1. Candle 2'yi işlemek (sadece Candle 3 işlenir).
2. Kapanışı beklemeden fitile girmek.
3. Key level olmadan her mum şablonunu CRT sanmak.
4. HTF trendinin tersine işlem.
5. Aşırı işlem (hyper scalping).

## Uygulama durumu (bu repoda)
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

## Kaynak denetimi — motordaki her kural nereden geliyor (2026-12-07)

Sahibinin kuralı: **kaynakta yoksa "bilmiyorum" denir, tahminle kural kurulmaz.** Aşağıdaki tablo
bugünkü motorun her kapısını/eşiğini köken olarak işaretler. "Kaynak" = bu dosyanın üstündeki
NotebookLM özeti (videoların kendisi değil). Tam kaynak (NotebookLM'in madde madde dökümü) gelince
"Tahmin" satırları ya kaynağa bağlanır ya da açıkça "bizim kararımız" diye kalır / kaldırılır.
**Bundan sonra kaynak göstermeden yeni CRT kuralı eklenmez.**

| Kural (motorda) | Köken | Not |
|---|---|---|
| 3 mum döngüsü, yalnız C3 işlenir | Kaynak | |
| C2 fitille süpürür, range içinde kapanır; dışarıda kapanış = geçersiz | Kaynak | |
| C1, C2'den 6 mum geriye kadar aranabilir | Sahibinin kararı | Kaynakta yok |
| Range TF: 1M→1D, 1W→4H, 1D→1H | Kaynak | |
| **4H range → 15m onay** | **Tahmin** | Kaynak 4H range'i sayıyor ama onay TF'sini vermiyor. READY'lerin çoğu buradan ve ölçümde zararda |
| Mum saatleri: FX/altın/NAS NY 17:00, kripto UTC | Bizim kararımız | TradingView standardı; kaynakta yok |
| Key level zorunlu | Kaynak | |
| Key level tanımı: son 3 D/W/M mumunun high/low'u, 5'li fraktal HTF swing, HTF FVG | Tahmin | Kaynak "HTF swing / eski high-low / FVG" diyor; sayılar bizim |
| HTF yönü zorunlu | Kaynak | |
| Yön = D/W/M CRT; ters D/W/M CRT veto | Sahibinin kararı | |
| Yön = HTF trend yapısı (yapısal bias algoritması) | Kaynak + Tahmin | "HTF trend" kaynakta; nasıl ölçüldüğü bizim |
| Premium/discount (short üst yarıda) zorunlu | Tahmin (genel ICT) | Özette yok |
| Model #1 = sweep mumunun gövdesi ötesinde ters gövde kapanışı | Kaynak | |
| Model #1'de "kalın mum" ölçüsü | **Bilmiyorum** | Şu an ölçü yok (her mum sayılıyor); denediğimiz ölçü bizimdi, reddedildi |
| True MSS = Low → High → Lower Low → High kırılımı | Kaynak | |
| True MSS'te 24 mum geriye bakış, "en derin geri çekilme" | Tahmin | |
| ChoCH sweep'ten sonra 12 mum içinde, 16 mum tazelik | Tahmin | |
| Kırılım mumu gücü (gövde ≥ %50, range ≥ 0.8 × ortalama) | Tahmin (eski sistem) | |
| Giriş A (Model #1 kapanışı) / Giriş B (retest) | Kaynak | |
| Giriş A yalnız C3 içinde | Kaynaktan çıkarım | "Yalnız C3 işlenir" kuralından |
| Kapanış gelmeden işlem yok | Kaynak | |
| Giriş seviyesi: FVG kenarı, yoksa kırılan seviye | Kaynak + Tahmin | FVG/OTE/retest kaynakta; hangisinin seçileceği bizim |
| Stop sweep ucunun ötesinde | Kaynak | |
| Stop tamponu ve minimum risk tabanı | Tahmin | |
| Hedef: EQ'da stop BE, tamamı DOL'a (C1 karşı ucu) | Kaynak + Sahibinin kararı | Kaynak "EQ'da kâr al ve/veya BE"; kısmi yok kararı sahibinin |
| Net RR ≥ 1.0 | Tahmin (eski sistem) | |
| EQ girişten önce görüldüyse setup tüketildi | Tahmin | |
| Ters SMT + ters MSS → çıkış uyarısı | Kaynak | |
| C3'ün ikinci yarısında giriş uyarısı | Başka kaynak (Power of 3) | Romeo değil |
| Skor / grade / "Puan X/10" | Eski sistem | Kaynakta yok; ölçümde sonucu önceden söylemedi |
| Kalite puanı kalemleri (SMT, displacement, reference candle, valid pullback) | Eski sistem | SMT'nin olasılık artırdığı kaynakta var, ağırlıklar bizim |
| Kabul görmüş karşı-trend fade'i bastırma (continuation acceptance) | Eski sistem | |
| Haftalık profil (Pzt sahte, Salı/Çrş gerçek, Prş/Cuma karşı uç) | Kaynakta var, UYGULANMADI | Mekanik tanımı bilmiyorum |
| Killzone / seans saati | Kaynakta mekanik kural yok | Motor kullanmıyor |

### #3 ile karşılaştırma (2026-12-07, `crt_secrets_source_03.md`)

Yukarıdaki "Kaynak" satırları Ekim özetine dayanıyordu. Sahibinin NotebookLM'inde şu an yalnız video #3
var; ona göre:

| Kural | #3 ne diyor |
|---|---|
| 3 mum, yalnız C3 | **Doğruladı** |
| C2 fitille süpürüp içeride kapanır | #3'te yok |
| 1W → 4H | **Doğruladı (tek somut eşleşme)** |
| 1M → 1D, 1D → 1H, 4H → 15m | #3'te yok |
| HTF bias zorunlu | Kısmen: HTF yön için kullanılır; nasıl belirleneceği yok |
| Key level zorunlu | Net değil (likidite ya da gap hedeflenir) |
| True MSS sırası | **Doğruladı**, LTF'de (Weekly için 4H) |
| Model #1 tanımı | Model #1 bir giriş modeli; tanımı #3'te yok |
| Giriş modelleri | #3: Turtle Soup, Model #1, Breaker, OTE, Kiss of Death TS (motorda Breaker ve Kiss of Death yok) |
| Kapanış gelmeden işlem yok | #3'te yok |
| Stop yeri | #3'te yok |
| T1 = %50, T2 = CRT karşı ucu | **Doğruladı**; EQ'da BE/kâr kısmı yok |
| SMT, çıkış uyarısı, haftalık profil, killzone | #3'te yok |
| **C2, C1 ile aynı yönde başlar** | **#3'te var, motorda YOK** |
