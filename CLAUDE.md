# KODCenter — Proje Rehberi (Claude için)

Bu dosya, bu depoda çalışan her Claude oturumu için genel yapı, kurallar ve
konvansiyonları özetler. Kod yazmadan önce oku.

## 1. Bu proje nedir (ALTIN KURAL)

KODCenter, **CRT / ICT** (Candle Range Theory / Inner Circle Trader) mantığıyla
piyasa **takip ve karar-destek** aracı olan bir web uygulamasıdır.

> **Bu bir trade bot DEĞİLDİR.** Otomatik emir açmaz/kapatmaz. Sadece kullanıcıya
> setup'ları gösterir, analiz eder, yönlendirir. Yeni özellik eklerken bu sınırı koru:
> "sinyal üret + açıkla + izle", "otomatik al/sat" değil.

Kullanıcı mottosu: **"simple is the best."** Aşırı-mühendislikten kaçın. Yeni bir
katman/soyutlama eklemeden önce mevcut olanı sadeleştirmeyi düşün. Şüphedeyken sor.

## 2. Teknoloji

- **React + TypeScript + Vite** (SPA). Grafikler: `lightweight-charts` (TradingView).
- İkonlar: `lucide-react`. Ekstra ağır bağımlılık yok — sade tut.
- `vite preview` hem SPA'yı **hem de** `/api/gemini/*` ve Telegram endpoint'lerini
  serve eder (Vite plugin'i `server/app.ts` → `configurePreviewServer`/`configureServer`; Gemini
  `server/gemini.ts`, Telegram `server/telegram.ts`;
  `vite.config.ts` yalnız build ayarı). **Ayrı bir Node server süreci yoktur**; `server/alertGate.ts`
  (alert auth + dedupe) ve `server/publicGuard.ts` (aynı-site + istek sınırı) yardımcı modüller.
- **Tek alert motoru:** Render sunucusunun kendi tarama döngüsü (`server/scanLoop.ts`, 5 dk'da bir `scripts/cloud-scan.ts` alt süreci, kendi public URL'ine POST → instance uyumaz; `SERVER_SCAN=off` kapatır) + yedek GitHub Actions `background-scan.yml` (aynı script; GitHub cron'u pratikte günde ~4 kez koşuyor) → Render `/api/telegram/ready-alert` (`SCAN_TOKEN` Bearer, fail-closed) → Telegram.
  Dedupe iki katmanlı: tarayıcı-dışı tarama kendi gönderilen-anahtar kaydını `actions/cache` ile
  tutar (`.alert-state/sent.json`, `sentAlertState.ts`) + sunucuda `.data/alert-log.json`. Render
  free planda disk kalıcı değil ve 15 dk boşta uyur → sunucu kaydı tek başına güvenilmez. Geçmiş `/api/live-alerts`. Tarayıcı alert
  GÖNDERMEZ, yalnızca geçmişi gösterir.
- Cloudflare Worker 2026-10-02'de silindi; tek sunucu Render.

## 3. Komutlar

```bash
npm run dev      # geliştirme (vite, 127.0.0.1)
npm test         # vitest run — PUSH ETMEDEN ÖNCE HER ZAMAN ÇALIŞTIR
npm run build    # tsc -b + scripts typecheck + vite build
npm start        # prod önizleme (Render bunu kullanır)
npm run typecheck # tip kontrolü: app + node + scripts (cloud-scan) (kök `npx tsc --noEmit` hiçbir dosyayı kontrol etmez)
```

**Kalite kapısı:** Push'tan önce `npm run typecheck` **ve** `npm test` yeşil olmalı
(şu an 304 test + 1 atlanan). Grafik/AI değişikliklerinde bunları atlama.

## 4. Deploy — ÖNEMLİ

- **Canlı site = Render** (`render.yaml`, servis adı `kod-center`,
  `startCommand: npm start`, `autoDeploy: true`). Render **`main` branch'inden**
  otomatik deploy eder. Render GitHub secret'larını OKUMAZ.
- **Gemini AI ortam değişkenleri (Render Dashboard → kod-center → Environment):**
  - `GEMINI_API_KEY` — `render.yaml`'da `sync: false`, yani panelden elle girilir.
    **API anahtarını ASLA repoya/koda commit etme.** Sadece platform env'inde durur.
  - `GEMINI_MODEL` — varsayılan `gemini-3.8-flash`. Google model kapatırsa
    (API `404 NOT_FOUND`) panelden güncel model adını yaz; kod env'den okuduğu için
    yeni deploy gerekmez.
- Sağ üstteki **build saati** (`__BUILD_TIME__`, `vite.config.ts` `define`) hangi
  deploy'un canlı olduğunu gösterir — staleness kontrolü için.

## 5. Dizin haritası (önemli olanlar)

```
src/
  components/        UI (React). ChartsView, SignalDetailsPanel, CrtLiteChart, Sidebar, App...
  lib/
    ict/             Çekirdek tipler (types.ts), semboller, format.
    strategies/crt/  CRT motoru (crt.strategy.ts) — sistemin kalbi.
    intelligence/    marketContext, structuralBias, smtEngine, structureEngine...
    gemini/          Gemini istemci modülleri + prompt/şema kontratları (crtInterpretation.ts, tradeCommentary.ts, crtKnowledge.ts).
    backtest/        runtimeReplay (geçmiş veriyle replay/doğrulama).
    brain/ (decisionSummary checklist), risk/, session/, journal/ ...
  data/              demoData (fixture pariteleri).
  test/              vitest (*.test.ts). Pipeline testleri gerçek CRT sinyaliyle: `createCrtSignal` / `createCrtShortContext` (strategyFixtures.ts).
server/              CANLI sunucu: app.ts (route tablosu, Yahoo proxy, takvim, koruma), gemini.ts (/api/gemini/*
                     handler'ları + prompt'lar + mentor), telegram.ts (alert mesajı/gönderim/dedupe), http.ts.
knowledge/           CRT kuralları (crt_secrets_rules.md = kaynak, power_of_3.md) — insan-okunur.
docs/                CRT_CHANGELOG (yalnız tarihçe; güncel kurallar §6 + knowledge/strategies/)
```

## 6. CRT motoru — kavramlar

`src/lib/strategies/crt/crt.strategy.ts` çekirdektir. Ayrımı koru:

- **Gates (blockers)** = hard engeller; biri varsa setup READY olamaz.
- **Quality (warnings + score)** = yumuşak; skoru ve grade'i etkiler ama tek başına
  veto etmez. Skor yalnızca **grade** belirler; `readyEligible`'da skor eşiği YOKTUR.
- **`readyEligible`**: `entryStatus==="confirmed"` + `rr>=exitMinimumRR` (CRT'de
  `plan.rr` = DOL çıkışının net RR'ı; kullanıcı kuralı `crtExitMinimumRR`, varsayılan 1.0) +
  `blockers.length===0` + PD hizası + manipulation (reclaim'li anchor raid) + **C2 (HTF raid mumu)
  range içinde kapanmış — sadece Candle 3 işlenir; giriş (retest dolumu) C3'ün zaman penceresinde
  olmalı, C3 girişsiz kapanırsa setup `missed` (`candle3Window`)** + key level + HTF yönü +
  gerçek hedef + geçerli stop + model hazır + `dataConfidence>=35`.
- **Çıkış modeli = DOL hedef + EQ'da BE**: pozisyonun tamamı DOL'a (karşı likidite, `targets[1]`)
  koşar; fiyat EQ'ya (`targets[0]`) gelince stop break-even'a çekilir. EQ'ya gelip entry'ye
  dönerse scratch (`outcome.status === "breakeven"`, ~0R), EQ öncesi stop = `stopped` (−1R),
  DOL = `tp2` (tam DOL RR). `plan.rr` = DOL net RR (headline + READY gate); EQ ara adımı
  `managementRR`/`extensionRR`'da. Canlı outcome = `outcomeEngine.ts`; backtest = `runtimeReplay.ts`
  (`exitModel: "dol-be"` varsayılan, aynı kural → canlı == replay). Eski modeller (`eq-full`,
  `eq-partial-be`) yalnız `settings.exitModel` ile opt-in ve karşı-olgu varyantı olarak ölçülür.
  Boyutlandırma (sizing) DOL'a göre.
- **Kaynak kuralları (CRT Secrets, `knowledge/strategies/crt_secrets_rules.md`)**: key level
  ve HTF yönü **zorunlu blocker**; karşı-HTF istisnası yok. **HTF yönü = D/W/M CRT ya da HTF trendi** (2026-11-28 varsayılan `htfDirection: "trend"`: aynı yönde D/W/M CRT yoksa D/W/M yapısal trend de yön verir; ters D/W/M CRT her zaman veto; `"dwm-crt"` = yalnız CRT)
  (`htfCrt.ts`): setup'ın üstündeki günlük/haftalık/aylık'tan (4H → D/W/M, 1D → W/M, 1W → M, 1M en
  üst) en az biri C3'te aynı yönde, hiçbiri ters değil (C1 tam önceki mum olmak zorunda değil: son kapanmış mum C2, ondan en fazla 6 mum önceki ve aradaki mumların içinde kaldığı mum C1 olabilir — motorla aynı arama); üstte aktif CRT yoksa yön yok (READY yok); oluşan C3'ü hedefi almış ya da C2 ucunu aşmış üst CRT yön vermez.
  **Key level** = üst TF'deki eski D/W/M high/low, HTF swing high/low (2026-11-28 varsayılan; `keyLevel: "candles"` kapatır) (C1'in kendisi, DRH/DRL sayılmaz) veya HTF FVG.
  Kaynakla çelişen eski kural varsa kaynak kazanır.
- **ChoCH (alt TF onayı) + giriş = Romeo (CRT Secrets)** (2026-11-28, gerçek veride önceden yazılmış kuralla): varsayılan `chochReference: "romeo"` — Model #1 (sweep yapan onay-TF mumunun gövdesi ötesinde ters gövde kapanışı) ya da True MSS (sweep öncesi iç swing), hangisi önce gövde kapanışıyla kırılırsa; referans sabit, sweep sonrası mikro pivot sayılmaz. Varsayılan `entryConfirm: "close"` — giriş seviyesine retest eden mum işlem yönünde KAPANMALI, giriş o kapanıştan, işlem sonraki mumla başlar ("kapanış gelmeden işlem yok"). Seçilebilir eskiler: `chochReference` `"post-sweep-first-break"` / `"pre-sweep"`, `entryConfirm: "touch"`, `entryModel: "ote"` (yalnız ölçüm); pencere `chochWindow` (`standard` 12/16, `wide` 24/32). Hiçbiri UI'da yok.
- **Anchor aileleri**: yalnız gerçek ANCHORS (1M→1D/1W→4H/1D→1H/4H→15m). 1H→5m 2026-10-10'da silindi. Deneysel FVG-origin / Active CRT aileleri 2026-10-02'de silindi. CRT kuralı: **dip sweep'i otomatik long yapmaz**,
  tepe sweep'i otomatik short yapmaz — HTF draw (DOL) ve context belirler.
- **Tek yön kaynağı = motor** (`context.crt.selectedBias.direction` veya seçili
  `signal.direction`). UI/grafik yardımcıları buna TABİ olmalı, asla ters yön
  göstermemeli (bkz. `CrtLiteChart` — geometrik etiketler motora tabi kılındı).

## 7. Gemini AI katmanı

- İstemci `src/lib/gemini/*` payload'u kurar → `/api/gemini/*`'a POST eder.
- Sunucu (`server/gemini.ts`) deterministik kanıtı yorumlatır; **Gemini olay/mum/seviye
  UYDURAMAZ**, yalnızca verilen `event id`'leri referans alır (`validate*` ile denetlenir).
- Anahtar yoksa lokal fallback döner ("Gemini kapalı — ... lokal analiz").
- **KALICI KURAL — AI'a öğret:** CRT kuralı, çıkış modeli, kapı (gate) veya terminoloji her
  değiştiğinde, AYNI commit'te Gemini de güncellenir: `src/lib/gemini/crtKnowledge.ts` (bilgi
  tabanı + retrieval öncelik sırası), `src/lib/gemini/systemInstructions.ts`, `server/gemini.ts`
  trade mentoru prompt'u ve `commentaryGuard.ts`. Sahibi bunu her seferinde söylememeli.
  Aynı commit'te `REPLAY_ARCHIVE_VERSION` (`src/lib/backtest/replayArchive.ts`) de artırılır:
  farklı motorun işlemleri tek örnekte karışmaz.
- **Çıktı dili: TÜRKÇE.** Sistem talimatlarında kural var: serbest-metin alanları
  Türkçe; **CRT/ICT terimleri İngilizce kalır** (CRT, sweep, liquidity, displacement,
  FVG, order block, premium/discount, MSS, CISD, HTF/LTF, killzone, DOL, POI).
  Yeni prompt eklersen aynı kuralı ekle. Sistem talimatlarının TEK kaynağı
  `src/lib/gemini/systemInstructions.ts`; `server/gemini.ts` ve
  `crtInterpretation.ts` oradan import eder.
- Trade yorumu kontratı `src/lib/gemini/commentaryGuard.ts`: stage=ready → Karar "Plan hazır…",
  watch → "Bekle…", open-trade (missed + outcome open) → "İşlem açık…", kısmi TP dili yok (tek çıkış: tamamı DOL'da, EQ'da stop BE). Uymayan Gemini
  metni lokal fallback'e düşer.

## 8. UI konvansiyonları

- Arayüz dili **Türkçe**; teknik terimler İngilizce kalır (yukarıdaki gibi).
- Kullanıcıya gösterilen sayılar okunur olsun: güven `0.8` değil **`%80`**.
- `dataviz` skill paleti: bull `#089981`, bear `#f23645`, accent `#3987e5`,
  arka plan `#0f131c`. Grafik renklerinde bunları kullan.
- Telefon genişliğinde çalışmalı (responsive).

## 9. Git akışı

- Geliştirme branch'i: `claude/eur-usd-trading-hpxmxn`.
- `main`'e **PR ile** merge et (önceki akış: PR aç → merge). Merge → Render deploy.
- API anahtarı / secret'ı asla commit etme. Commit mesajlarında model adı yazma.
- Push: `git push -u origin <branch>`, network hatasında exponential backoff ile retry.

## 10. Değişiklik günlüğü

Her repo değişikliği buraya tarihli bir satır olarak yazılır (ne yapıldı, hangi PR/commit).
Günlük, değişikliğin kendi commit'iyle birlikte gönderilir.

- 2026-09-26 — Madde 1: CRT skor/grade ayrıştırıldı. Çekirdek (manipulation + ChoCH + DOL RR + EQ RR) taban 12 ile 70'e (B) çıkar; kalite kalemleri (HTF uyumu, SMT, killzone raid, session, location tier, reference candle, displacement, shift FVG/retest, range respect, key open) 38 puana yayıldı. Artık her READY A+ değil; grade'e göre boyut tekrar çalışıyor. `scoreCrtSetup` export edildi, `crtScoring.test.ts` eklendi. PR #23 (branch `claude/kodcenter-trade-logic-fixes-dpg821`).
- 2026-09-26 — Madde 2-3: manipulation tanımı sıkılaştırıldı. Range dışında kapanıp geri alınmayan raid mumu artık acceptance (raid değil); HTF raid için `reclaimed` confirm-TF kapanışından ölçülüyor, reclaim yoksa blocker. İç confirm-TF swing sweep'i (`swingSweep`) manipulation sayılmıyor; yönü yalnızca bias'tan gelen setup READY olamaz (context/WATCH). PR #23.
- 2026-09-26 — Madde 4: çıkış modeli tek: tam-EQ (eq-full). CRT `plan.rr` artık EQ net RR; READY kapısı `crtExitMinimumRR` (varsayılan 1.0, Ayarlar'da). DOL RR ≥ 1.5 kapısı kaldırıldı, DOL `extensionRR` olarak yalnız bilgi. Telegram başlığı/checklist/UI EQ RR gösteriyor; boyutlandırma EQ'ya göre. Replay R'ı artık execution cost dahil net; `performanceFromSignals` TP1'e MFE yazmıyor. PR #23.
- 2026-09-26 — Madde 12: tek alert motoru. Tarayıcı artık Telegram'a alert göndermiyor; GitHub Actions taraması (güncel motor) Render `/api/telegram/ready-alert`'e `SCAN_TOKEN` Bearer ile POST ediyor, endpoint token yoksa kapalı. Sunucu tarafı dedupe + `/api/live-alerts` geçmişi (`server/alertGate.ts`). Worker alert'i `WORKER_ALERTS=on` olmadıkça kapalı. Gemini sistem talimatları tek dosyada (`src/lib/gemini/systemInstructions.ts`). Kullanılmayan `readyAlert.ts`/`chartSnapshot.ts` silindi. PR #23.
- 2026-09-26 — Madde 9: canlı = replay. CRT durum değişiklikleri (confirm sweep, retest, EQ consumed, reclaim) ve sinyal sonucu (outcomeEngine) yalnızca KAPANMIŞ confirm mumlarından okunuyor; forming mum sadece anlık fiyat. Replay artık tarama anına kadar 15m'den türetilmiş forming HTF mumu (1h/4h/1d/1w) veriyor, böylece forming-raid yolu replay'de de var. `runtimeReplay.test.ts`'e live == replay testi eklendi. PR #23.
- 2026-09-26 — Madde 10: FX/futures'ta Pazar barı artık YENİ haftaya sayılıyor (kripto Pzt–Paz UTC kalıyor); PWH/PWL da aynı kuralla. Yahoo günlük barı UTC gece yarısına yuvarlanıyor (23:00 UTC damgalı Pazartesi barı Pazar'a kaymıyor). Günlük kovayı NY 17:00'a çapalamak ölçüme bağlı: bu ortamdan Yahoo'ya erişim yok, `scripts/measure-candle-boundaries.ts` eklendi. PR #23.
- 2026-09-26 — Madde 5: Trend Continuation'da retest yalnız son 12 mum (1h) içindeyse entry'yi onaylıyor ve fiyat entry'den 1.5R'dan uzaksa blocker (kovalanmaz). Replay'de CRT dışı "confirmed" sinyaller artık sonraki mumun açılışından doluyor, R o fiyattan hesaplanıyor. PR #23.
- 2026-09-26 — Madde 6: haber filtresi dürüstleştirildi. Haftalık şablonlar "(tahmini)" etiketli ve yalnız uyarı; uydurma "her Çarşamba FOMC" ve "Salı/Perşembe 12:30" kaldırıldı. `avoidNews` no-trade'i artık yalnız `src/data/eventCalendar.ts`'teki tarihli gerçek olaylar tetikliyor (liste boş başlar, kullanıcı doldurur). Replay'de `event-risk` stop nedeni yalnız gerçek takvim olayında. PR #23.
- 2026-09-26 — Madde 7: hesap modeli (hesap büyüklüğü, işlem başı risk %, günlük max kayıp %, günlük max işlem) Ayarlar'a taşındı; aynı taramada aynı `clusterExposure` yönünde 2+ READY'ye "Korelasyon: toplam riski böl" uyarısı (site + Telegram); journal'dan günün gerçekleşen R'ı -2R'a inince tarama ekranında uyarı (veto değil). PR #23.
- 2026-09-26 — Madde 8: sembole özgü tüm sabitler (stop buffer, spread/slippage/komisyon, sentetik bid/ask, nokta değeri, korelasyon kümesi, SMT partnerleri, Yahoo ticker) tek tabloda: `src/lib/ict/symbolSpec.ts`. Nokta değeri yaklaşık olan sembollerde (XAU, NAS, USDJPY, USDCHF) boyut uyarısı "lot" değil "birim" diyor. Ayrıca kök `npx tsc --noEmit` hiçbir dosyayı kontrol etmiyordu (tsconfig `files: []`); kalite kapısı artık `npm run typecheck` (app + node + worker) ve Madde 9 commit'indeki bir çift anahtar hatasını yakaladı. PR #23.
- 2026-09-26 — Madde 13: trade yorumu kontratı (`src/lib/gemini/commentaryGuard.ts`): stage=ready ise Karar "Plan hazır", watch ise "Bekle" ile başlamalı; "kısmi al / kalanı DOL'a" dili reddedilir (çıkış tam EQ). Kontrata uymayan Gemini metni sunucuda ve istemcide lokal fallback'e düşer. Fallback yönetim cümlesi artık "pozisyonun tamamı EQ'da kapanır". PR #23.
- 2026-09-26 — Madde 14: neutral CRT bias artık sessizce long sayılıp OTE POI üretmiyor (`crtEngine.ts`). Deneysel aileler (FVG-origin, Active CRT) canlı listeden çıktı, `experimentalAnchors: true` ile açılır. 1H anchor yorumu gerçek değerle (tracking) uyumlu. readyHold ile tutulan READY'ler tarama ve detay panelinde sarı "kilitli" rozetiyle görünüyor. `kod.strategy.ts` test fikstürü olarak işaretlendi; `crt.strategy.ts` bölünmesi davranış riski yüzünden bu PR'da yapılmadı. PR #23.
- 2026-09-26 — Madde 15: "veri kaynağı" satırı: sinyal detayında sembole göre (FX = Yahoo gösterge mid, altın/NAS = GC=F/NQ=F futures proxy, kripto spot; bid/ask sentetik sabit spread), tarama ekranında genel not + cron'un 10-20 dk gecikebileceği. PR #23.
- 2026-10-02 — Grafikte "ilgili" range: 15m sekmesi 4H range'ini, 1h sekmesi 1D range'ini gösterir (motor eşleşmesi 4H→15m, 1D→1H). Bir CRT sinyali seçiliyse, onun onay sekmesinde **o sinyalin kendi range'i** çizilir (`signalCrtRange`: C1 anchor TF'de high/low eşleşmesiyle bulunur, faz motordan: C2 içeride kapandıysa C3, değilse "C2'nin kapanması bekleniyor"). 4H/1D/1W/1M sekmeleri sinyal yokken kendi range'i.
- 2026-10-02 — CRT kaynağının kalan kuralları: **sadece Candle 3** — HTF raid mumu (C2) range içinde kapanmadan READY yok (blocker; C2 açıkken WATCH, test: C2 forming → blocker). **1/5/9 NY açılış bonusu** skordan ve referans mum kalitesinden çıkarıldı (kaynak mekanik saati reddediyor). **1M → 1D anchor** eklendi (motor, HTF zinciri 1M→1M, replay faktörü, grafik sekmesi/pair rail); demo veride trend devamı olduğu için 1M sinyali çıkmıyor (continuation acceptance doğru eliyor), raid tespiti testle doğrulandı. Model #1 doğrudan giriş bilinçli olarak eklenmedi (motor kaynağın Giriş B'sini kullanıyor). Gemini'ye giden eski "HTF kapanışı beklenmez" metinleri (trade yorumu fallback'i, yapı denetimi, tarama ekranı) yeni kurala çevrildi; bilgi tabanı zaten C3/1M/1-5-9 kurallarını içeriyor. 252 test yeşil.
- 2026-10-02 — CRT kaynağına ("CRT Secrets") göre motor + AI: key level ve HTF trend yönü artık zorunlu blocker (READY olamaz); eski karşı-HTF "haftalık external likidite" istisnası (`reversalAtExternalHtf`) kaldırıldı, HTF kapısı ayara bağlı değil. Gemini'ye öğretildi: `crtKnowledge.ts`'e 7 kaynak kaydı (3 mum döngüsü, key level zorunlu, HTF zorunlu, onay/giriş/stop, hedefler, TF eşleşmesi, haftalık zamanlama) — ilk 5'i her CRT analizinde gidiyor; CRT sistem talimatına ve trade mentoru prompt'una aynı kurallar; mentor'daki killzone cümlesi kaynaktaki haftalık döngüyle değişti. Kaynak notları: `knowledge/strategies/crt_secrets_rules.md` (uygulama durumu tablosuyla). Testler: HTF her zaman blocker, key level'sız READY yok, Gemini'ye çekirdek kurallar her zaman gidiyor; 249 test yeşil.
- 2026-10-02 — Grafik range çizimi CRT kaynağına göre ("CRT Secrets" playlist, NotebookLM özeti): her sekme tek bir CRT range'i çizer — aktif **Candle 1**'in High / EQ / Low'u (wick), C1'den sağa doğru. `src/lib/charts/crtRange.ts` `activeCrtRange`: son kapanmış mum bir öncekinin TEK tarafını fitille süpürüp içeride kapandıysa aktif range o önceki mum (C1) ve şu an **C3** (işlem mumu); değilse son kapanmış mum C1 ve **C2** oluşuyor. Dışarıda kapanış (acceptance) ve outside bar CRT sayılmaz. 4H/1D/1W/1M sekmeleri kendi range'i (1M sekmesi eklendi); 15m/1h sekmeleri 1D range'ini gösterir (kaynak: 1D range → 1H/15m model, HTF seviyeleri LTF'ye aynen taşınır). Grafik başlığında faz yazısı. Kaldırılanlar: sinyale göre değişen tek range, "KIRILACAK" çizgisi/oku, durum etiketi, yakınlık uyarısı + tarayıcı bildirimi. Seçili sinyalin Giriş/Stop/EQ→BE/Çıkış çizgileri duruyor.
- 2026-10-02 — Sadeleştirme ("çok fazla yer var, basit olmalı"): menü 7 → 6 (AI ekranı kaldırıldı; AI her sinyalin CRT Analiz kartında). Ayarlar 19 kontrol → 4 alan (hesap büyüklüğü, işlem başı risk %, günlük max kayıp %, semboller); diğer tüm kurallar sabit varsayılan ve `resolveStoredRules` artık sadece bu 4 alanı kayıttan okur (eski gizli ayarlar görünmez şekilde etkili kalmaz). Chart'ta tek motor: 1143 satırlık "Klasik" `CandleChart` + Marker/motor düğmeleri silindi; Lite grafiğe seçili sinyalin Giriş/Stop/EQ→BE/Çıkış çizgileri eklendi (özellik kaybı yok). Setups'tan Session ve Silver Bullet sekmeleri + motorları + localStorage geçmişleri + Gemini uç noktaları (vite + worker) + sistem talimatları kaldırıldı; seans saati/killzone çekirdeği (`sessionClock`, `sessionRangeEngine`, `profiles`, `timezone`) korundu. Ölü kod: `lib/ai`, `lib/repositories`, `lib/memory`, `kod.backtest.ts`, App'teki yazılıp hiç okunmayan `memory` state'i, statik "Mod: Basit" notu. Çıkış karşılaştırma tablosu kapalı "Detaylı replay analizi"nden çıkarılıp Replay'in üstüne alındı. Silinen özelliklere ait 33 test gitti. Silinen özelliklerin tarayıcıda kalan eski geçmişleri (kotayı dolduran şey) açılışta bir kez temizleniyor (`purgeLegacyStorage`, journal korunur). 243 test yeşil.
- 2026-10-02 — Çıkış modeli karşılaştırması: replay her CRT işlemi için 4 çıkışı aynı girişlerle ölçüyor — DOL+EQ'da BE, EQ'da tam çıkış, EQ %50+BE, EQ %50 BE'siz. DOL+BE ve EQ-full varyantları replay'in kendi çıkış motoruyla (`evaluateCrtForwardOutcomeCore`, model zorlanarak) hesaplanıyor; test değişmezi: canlı varyant = gerçek `rMultiple`. Her model için beklenti, toplam R, PF, kazanç/BE/kayıp %, max DD, işlem günü, günlük σ ve en iyi gün payı (consistency). `managementDecision`: 30 işlemden önce öneri yok ("örnek yetersiz"), sonra en yüksek beklenti + en tutarlı model. Backtest ekranında tablo + ilerleme şeridi; AI replay yorumu canlı satırı (`live`) referans alıyor.
- 2026-10-02 — Beyaz ekran düzeltildi: veri yüklenince `localStorage` kotası (~5MB) doluyordu (session setup 400 + log 1500, Silver Bullet 200 + 1000 tam obje), `setItem` try/catch'siz `QuotaExceededError` fırlatıp React ağacını düşürüyordu (headless Chromium'da `tradebot.crtSessionSetups.v1` ile birebir üretildi). Tüm geçmiş yazımları `src/lib/storage/safeStorage.ts` `safeSetJson` üzerinden: kota dolarsa en yeni yarıyı tutup tekrar dener, sığmazsa o anahtarı bırakır, asla fırlatmaz; journal `preserve` (asla kırpılmaz/silinmez). Limitler: session 120/400, Silver Bullet 60/300. Yedek: `ErrorBoundary` (main.tsx) — hata olursa beyaz ekran yerine "Yenile / Önbelleği temizle" kartı (journal + kurallar korunur). Aynı dolu-kota testinde yeni build normal açılıyor, 0 hata. `safeStorage.test.ts` eklendi; 275 test yeşil.
- 2026-10-02 — DOL+BE modeline geçişin kalıntıları temizlendi: `runtimeReplay` varsayılan çıkışı `dol-be` (EQ'da BE, tamamı DOL; BE sonrası entry dönüşü `breakeven` 0R) → canlı == replay. `commentaryGuard` kuralı/fallback cümlesi DOL+BE (eskiden Gemini'nin doğru "DOL'a koş" yorumunu reddedip "EQ'da kapanır" diyordu). Canlı Telegram mesajı artık DOL RR'ı "(tam çıkış EQ)" diye etiketlemiyor: "Net RR … (çıkış DOL)", "EQ (stop → BE)", "Çıkış DOL"; worker caption + `check-alert-parity` aynı. Worker alert çözücüsü CRT'de DOL hedef + EQ'da BE. UI: "DOL uzatma" etiketi (artık EQ RR gösteriyordu) kaldırıldı → "EQ (stop → BE)" / "Çıkış (DOL)" / "Net RR". Sizing DOL'a göre; CRT gerekçe/özet metni, Gemini SOP satırı, tip/kural yorumları güncellendi. Testler: replay default + DOL-hit (3R) + EQ-öncesi stop (−1R) senaryoları eklendi; 272 test yeşil.
- 2026-09-27 — CRT çıkış modeli değişti: **eq-full → DOL hedef + EQ'da BE**. "EQ'da tam TP saçma; asıl draw karşı likidite (DOL)" itirazı üzerine. `plan.rr` artık DOL net RR (headline + READY gate); EQ ara adım (`managementRR`/`extensionRR`). `outcomeEngine.ts`: fiyat EQ'ya gelince stop BE'ye, DOL öncesi dönüş = yeni `"breakeven"` status (~0R, ne kâr ne zarar), DOL = tp2 (tam DOL RR). `breakeven` status'u tipe (`types.ts`) + tüketicilere (performance, setupGovernance, setupSimilarity, crt lifecycle/deriveCrtState) eklendi. Checklist/evidence/Telegram/planWarnings etiketleri EQ→BE, DOL=hedef. `crtScoring`/`telegramAlert`/`crtDealingPd` testleri yeni modele göre güncellendi (272 test yeşil). (Follow-up 2026-10-02'de kapandı: replay varsayılanı `dol-be`.)
- 2026-09-26 — Gold & dark fintech reskin: tüm tema tek token katmanından değişti (`src/styles.css`). Yüzeyler sıcak near-black (#0c0b09 / #1a1a1a / #333), hairline'lar soft-gold, accent gold (#FFD700). İki `:root` katmanındaki `--blue*` accent'i gold'a (`var(--gold)`) çevrildi; dağınık mor (`rgba(124,140,255)`) ve mavi (`rgba(57,135,229)`) glow/gradient'ler gold'a toplu değiştirildi; `html` gradient gold; `primary-btn` gold dolgu + koyu yazı + gold lift shadow. **Trading semantiği korundu:** bull/bear mum renkleri (`--green` #089981 / `--red` #f23645) ve chart-surface #0f131c değişmedi (dataviz kuralı). Yeni token'lar: `--gold`, `--gold-ink`, `--gold-soft`, `--soft-gold`, `--glow-gold`. Salt CSS; typecheck + 272 test + build yeşil.
- 2026-10-02 — Grafik: seçili sinyalin beklediği kırılım çiziliyor. Onay TF sekmesinde mavi kesikli "KIRILIM ↑/↓" çizgisi (internal swing, `closeConfirmationRequirement`) swing mumundan sağa uzanır + başlık satırı "Beklenen kırılım · 15m mum X üstünde KAPANMALI (ChoCH / True MSS)"; kırılım gelince "KIRILDI ✓" (yeşil). `chartBreakLevel`/`breakLevelText` (`src/lib/charts/crtRange.ts`). Grafik artık tüm geçmişi sığdırmıyor, son 90 mumla açılıyor. Kural değişmedi → Gemini güncellemesi gerekmedi.
- 2026-10-02 — Sadeleştirme 1/5: Cloudflare Worker silindi (canlı site değildi, alarmı kapalıydı, main'e her push'ta ayrıca deploy ediliyordu): `worker/`, `wrangler.jsonc`, D1 `migrations/`, `cloudflare-deploy.yml`, `CLOUDFLARE_DEPLOY.md`, `check-alert-parity` + `edge-report` scriptleri, wrangler/workers-types bağımlılıkları. Sitede worker'a bağlı ölü yollar da gitti: `/api/live-markets` cache okuması (Render'da yoktu, her açılışta boşa istek) + "Canlı bot" rozeti, `/api/rules` senkronu (`cloudRulesSync.ts`). `cloud-scan.ts` tip kontrolü `tsconfig.scripts.json`'a taşındı. README Render'a göre yazıldı. Davranış değişmedi; 252 test.
- 2026-10-02 — Sadeleştirme 2/5: Trend Continuation playbook'u kaldırıldı (CRT değildi ama canlı taramada CRT'nin yanında koşuyordu). Strateji + testi, Setups'taki ayrı Continuation paneli, Replay'deki playbook seçici, detay/plan ekranlarındaki continuation dalları, `validate-continuation`/`measure-continuation`/`diagnose-symbol` scriptleri ve CSS'i silindi. CRT'nin "continuation acceptance" bastırması (kabul görmüş karşı-trend fade'i göstermeme) DURUYOR — o CRT kuralı. Registry artık yalnız CRT. 244 test.
- 2026-10-02 — Sadeleştirme 3/5: eski KOD stratejisi (`kod.strategy.ts` + entryModel/rules/scoring) ve yalnız onun kullandığı `src/lib/rules/` üretim kodundan `src/test/fixtures/kod/`'a taşındı. Silinmedi: 12 genel pipeline testi (lifecycle, journal, replay, readyHold, Gemini yorumu) `createStructureContext` üzerinde sinyal istiyor ve CRT orada sinyal üretmiyor; testleri CRT'ye taşımak fikstürleri baştan yazmak demek. Canlı kod artık ona hiç dokunmuyor. 244 test.
- 2026-10-02 — Sadeleştirme 5/5: işi biten `measure-1h-anchor` scripti ve silinen Session / Silver Bullet özelliklerinin 8 dokümanı (`docs/CRT_SESSION_*`, `docs/SILVER_BULLET_*`) kaldırıldı. Kalan scriptler: `cloud-scan` (alarm motoru), `robustness-report`, `measure-candle-boundaries` (sonra NY 17:00 günlük mumla birlikte silindi). Madde 4 (4'lü çıkış karşılaştırması) bilinçli olarak duruyor: 30 işlem kapısı dolunca kazanan kalır, diğerleri silinir.
- 2026-10-02 — Günlük mum NY 17:00'ye hizalandı (4H ile aynı çapa, TradingView FX günlüğü). Önce: günlük = Yahoo 1d barı (Londra/UTC günü) → 1D CRT'nin Candle 1 high/low'u, PDH/PDL ve ondan türeyen haftalık/aylık, kullanıcının grafiğindekinden farklı mumdu. Şimdi FX/altın/NAS'ta 1h'nin kapsadığı ~60 gün NY 17:00→17:00 seansından kuruluyor (`aggregateCandles(h1, "1d")`, ilk yarım seans atılır); daha eski günler (yalnız haftalık/aylık derinliği) Yahoo'dan (`nyCloseDaily`, `yahooProvider.ts`). Haftalık/aylık kovalar mumun işlem gününe göre (+12h): Pazartesi seansı Pazar 21:00 UTC açılır ama Pazartesi haftasına, 1 Ekim seansı 30 Eylül akşamı açılır ama Ekim'e sayılır. Kripto değişmedi (UTC günü). Ölçüm artık gerekmediği için `measure-candle-boundaries` silindi. 247 test.
- 2026-10-02 — Motor tutarlılığı: `eqConsumed` (raid sonrası EQ görülmüş = setup tüketildi) READY'yi gizlice engelleyip ekranda "uyarı" görünüyordu → artık görünür blocker. CRT range PD hem blocker hem "hard gate değil" uyarısı + checklist'te "kalite notu" diyordu → çelişen uyarı silindi, checklist "fail / hard gate". Gemini'ye öğretildi: `crtKnowledge` discount-long/premium-short kayıtları artık CRT'nin kendi range'inde PD zorunlu (geniş dealing range PD yalnız not) diyor; crt-targets'a "EQ entry'den önce görüldüyse setup tüketildi". 247 test.
- 2026-10-02 — Killzone/session saati kalite puanından çıktı (kaynak mekanik saat kuralı reddediyor; 1/5/9 ile aynı gerekçe): CRT skorundan `sessionTimedRaid` (+4) ve `inSession` (+2), referans mum skorundan killzone bileşeni (+10, skor 90→100'e yeniden ölçeklendi) ve iki killzone uyarısı silindi; "trend rejiminde counter-bias" uyarısı `biasConflict` uyarısını tekrar ettiği için silindi. Killzone saati hâlâ ekranda bilgi olarak görünüyor, kararı etkilemiyor. Gemini: reference-candle-quality kaydı "session/killzone kalite faktörü değil" diyor. 247 test.
- 2026-10-02 — Deneysel anchor aileleri (FVG-origin, Active CRT) motordan silindi (~320 satır): canlıda kapalıydı (`experimentalAnchors`), hep blocker'lı WATCH üretiyordu ve kaynakta karşılığı yok. `AnchorOrigin` tipi, iki builder, manipulation/direction dalları, `originLabel`/`originClosed` alanları ve UI'daki "range mumu kapansın" dalı gitti; iki deneysel test silindi. Gemini metinlerinde bu ailelerden söz yoktu. 245 test.
- 2026-10-02 — Hata: `eqConsumed` EQ dokunuşunu raid'den sonraki TÜM confirm mumlarında arıyordu; işleme girildikten sonra fiyat EQ'ya gelince (stop BE'ye, hedef DOL) canlı sinyal "missed / setup tüketildi" oluyor ve açık pozisyon ekrandan düşüyordu. Artık yalnız girişten (retest mumu) ÖNCEKİ mumlar sayılıyor (`isCrtEqConsumed(..., entryIndex)`). Gemini bilgi tabanı zaten "entry'den önce" diyordu. Test eklendi; 246 test.
- 2026-10-02 — Hedef iptali / çıkış uyarısı (CRT Secrets §4): açık işlemde (outcome `open`) girişten sonra ters SMT + onay TF'sinde son ters swing'in gövde kapanışıyla kırılması (ters MSS) birlikte gelirse `crtAnchor.exitWarning` (`src/lib/strategies/crt/targetInvalidation.ts`). Yalnız UYARI — sistem işlem kapatmaz. Telegram: `cloud-scan` açık işlemleri (görünür + gizli + inactive listeler) tarar, `buildTelegramExitAlertPayload` ile setup başına bir "ÇIKIŞ UYARISI" (`alertKind: "exit"`, dedupe `exit|…`, AI yorumu yok); sunucu exit'i kabul eder. Site: detayda kırmızı not, tarama kartında "hedef iptal riski" etiketi. Gemini: uyarı yorum payload'unun başında; crt-targets kaydı ve mentor SOP'u "açık işlemde hedef iptal → çıkış/stop sıkılaştırmayı öner, sistem kapattı deme". 250 test. (Açık işlemin "GEÇMİŞ" görünmesi aynı gün düzeltildi: `signalIsOpenTrade`.)
- 2026-10-02 — Çift alarm düzeltmesi: Render free plan kalıcı disk vermiyor ve 15 dk trafik yoksa uyuyor; seyrek GitHub cron'u arasında sunucu uyuyunca `.data/alert-log.json` siliniyor, hâlâ READY olan setup tekrar Telegram'a gidiyordu. Tarama artık gönderdiği dedupe anahtarlarını kendisi tutuyor: `.alert-state/sent.json` (`ALERT_STATE_PATH`), `background-scan.yml` her koşuda `actions/cache/restore` + `save` ile taşıyor, 7 gün saklama; sunucu "sent"/"duplicate" dediği anahtar kaydedilir, kayıtlı anahtar tekrar POST edilmez. Sunucu dedupe'u ikinci savunma olarak duruyor. `sentAlertState.test.ts`; 252 test. Not: `/api/live-alerts` geçmişi de aynı sebeple Render uyuyunca/deploy olunca sıfırlanır.
- 2026-10-02 — Replay arşivi: Yahoo 15m'i 60 gün veriyor, her replay yalnız son 1-2 ayı görüyordu; 30 işlem kapısı tek piyasa rejimine bakıyordu. Artık her replay'in KAPANMIŞ işlemleri tarayıcıda birikiyor (`replayArchive.ts`, localStorage `tradebot.replayArchive.v1`, hafif kayıt, en fazla 1500, aynı plan = aynı işlem). Worker arşivi alıp birleştiriyor; çıkış karşılaştırması + karar, arşiv tek replay'den büyükse arşivden hesaplanıyor (ekranda "bu tarayıcıda biriken N işlem"). Motor kuralı değişince `REPLAY_ARCHIVE_VERSION` artırılır → eski işlemler karışmaz (kalıcı kurala eklendi). Sınır: arşiv tarayıcıya özel. 254 test.
- 2026-10-02 — Açık işlem artık "GEÇMİŞ" görünmüyor: entry dolmuş ve işlem sürerken giriş penceresi (16 onay mumu) kapanınca motor stage'i `missed` kalıyor (yeni giriş yok, `ready`'ye bakan 30+ yer "şimdi gir" demesin diye) ama etiket/açıklama `signalIsOpenTrade` ile "AÇIK İŞLEM — yeni giriş yok, stop/BE/DOL yönet"; tarama ekranında açık işlemler listenin başında, hedef iptal etiketiyle. Gemini: yoruma `commentaryStage` → "open-trade" gidiyor, kontrat Karar "İşlem açık" istiyor ("kaçtı" reddedilir), lokal fallback aynı. 256 test.
- 2026-10-03 — "Sadece Candle 3 trade edilir" tam uygulandı. Önce yalnız "C2 kapanmadan READY yok" vardı; raid 6 mum canlı kaldığı için C4/C5… sırasında da READY olabiliyor, C2 içindeki retest de C2 kapanınca giriş sayılıyordu. Şimdi: `candle3Window` = raid mumundan (C2) hemen sonraki range-TF mumu; retest araması C3'ün ilk onay mumundan başlar (C2 içindeki retest sayılmaz), C3 bittikten sonraki dolum giriş değildir; C3 girişsiz kapanırsa blocker "Candle 3 kapandı… C4 ve sonrası trade edilmez" + stage `missed`. 1W/1M'de onay mumları işlem gününe göre (+12h) karşılaştırılır (Pazartesi seansı Pazar 21:00 UTC açılır). Demo: 5 WATCH → missed. Gemini: three-candle-cycle kaydı, CRT sistem talimatı, mentor SOP'u, lokal fallback nedeni. `REPLAY_ARCHIVE_VERSION` → `crt-2026-10-03-c3only` (eski arşiv karışmaz). `crtCandle3Only.test.ts`; 260 test.

- 2026-10-06 — Graphify (Graphify-Labs/graphify) kuruldu: proje skill'i `.claude/skills/graphify/`, `.claude/CLAUDE.md`, PreToolUse hook'ları (Grep/Bash/Read/Glob öncesi "önce graph'a sor" bağlamı; graphify yoksa `|| true` ile atlanır), aşağıdaki graphify bölümü. `graphify-out/` gitignore'da, oturumda `graphify extract . --code-only` ile kurulur (190 kod dosyası → 1359 düğüm, 3735 kenar). Tüm cloud oturumlarına kalıcılık ortamın Setup script'inden.

- 2026-10-06 — Power of 3 (OpenMobius-skill bilgi tabanı, Apache-2.0) CRT'ye uyarlandı: `knowledge/strategies/power_of_3.md` (C1/C2/C3 = A/M/D, OLHC/OHLC, alınan ve bilinçli alınmayan kurallar — saat kuralları, Fib std-sapma hedefleri, gövdeyle range çizimi alınmadı). Motor: C3'ün ikinci yarısında dolan girişe kalite uyarısı (`candle3Progress > 0.5`; kapı değil, skor değişmedi). Gemini: three-candle-cycle kaydına PO3 eşlemesi, yeni `power-of-3` kaydı (C2+CSD birlikte, C2 fitil büyüklüğü, C3 fitili erken), mentor SOP'una geç-C3 notu. Kapı değişmediği için `REPLAY_ARCHIVE_VERSION` aynı. 261 test.

- 2026-10-06 — Site uyuması/çökmesine karşı: `/api/health` (hafif JSON, `startedAt` + `uptimeSec`), `render.yaml` `healthCheckPath: /api/health` (Render cevap vermeyen instance'ı yeniden başlatır), `.github/workflows/keep-alive.yml` her 10 dk `CLOUD_SCAN_URL/api/health`'e ping (free plan 15 dk boşta uyuyordu → ilk açılış 30-60 sn "down"). GitHub cron gecikebildiği için güvenilir ek: cron-job.org'dan aynı adrese 10 dk'da bir GET (token gerekmez). 750 saat/ay free kotası tek servis için 7/24'e yeter.

- 2026-10-10 — Denetim düzeltmeleri 1: herkese açık uç noktalar korundu (`server/publicGuard.ts`). Gemini (`/api/gemini/*`): yalnız sitenin kendi sayfalarından (Origin/Referer host == Host), IP başına 20 çağrı/10 dk + toplam 300/saat → URL'i bilen başkası Gemini kotasını yakamaz. `/yahoo` proxy: aynı site + IP başına 1200/10 dk + yalnız `/v8/finance/chart/` yolu. dev/preview iki kopya route tablosu tek `registerRoutes`'a indi. Lokal sunucuda doğrulandı (dış 403, site 200, limit 429). `publicGuard.test.ts`.

- 2026-10-10 — Denetim 2-3: Masa görüşü (market-pick) artık her 60 sn yenilemede değil, yalnız tahta değişince (setup kimliği + stage) Gemini'ye gidiyor. "Veri eski" kontrolü düzeldi: `buildMarketContext(..., now)` — canlı çağıranlar (App, cloud-scan) `Date.now()` geçiyor; önce son mumun kendi zamanına göre ölçüldüğü için hiç tetiklenmiyordu. Bayat canlı veri artık blocker (READY/alert yok); replay `now` vermez, etkilenmez.

- 2026-10-10 — Denetim 4: tarayıcıda Yahoo'dan gelmeyen sembolün yerine konan demo mumlar (30 Haziran tarihli) gerçek Yahoo verisinin "synthetic-bid-ask" etiketini taşıyordu → sahte setup canlı gibi görünebiliyordu. Artık `feed: "demo"` (`asDemoMarket`): veri güveni "Demo/fallback" der, bayat-veri blocker'ı READY'yi engeller. Telegram etkilenmiyordu (tarama başarısız sembolü atlıyor).

- 2026-10-10 — Denetim 5: kilitli READY (`readyHold`) motor somut bir yapısal engel bildirince (HTF ters, key level yok, C2/C3, EQ tüketildi, kovalanmaz, veri eski, manipulation/reclaim yok, stop/hedef/PD bozuk) hemen bırakılıyor (`holdMustRelease`); önce 30 dk boyunca "ALINABİLİR" gösteriyordu. Kilit artık yalnız READY↔WATCH dalgalanmasını yumuşatıyor; metin "en fazla 30 dk" (eskiden yanlış olarak "stop/TP görülene kadar").

- 2026-10-10 — Denetim 6-8: eski kuralları "kalıcı tek doğru kaynak" diye anlatan `docs/CRT_MASTER_INSTRUCTION.md` ve killzone/key-open puanı anlatan `docs/CRT_RULES.md` silindi (gelecek oturumları eski kurala döndürüyordu). Kodun hiç okumadığı `knowledge/` dosyaları (silinen Session/Silver Bullet şemaları, profilleri, prompt'u, user_rules JSON'ları, ny_am_09 range) silindi. `docs/CRT_CHANGELOG.md` başına "yalnız tarihçe" notu. Bu dosyadaki kapanmış "açık follow-up / bilinen açık" satırları ve dizin haritası düzeltildi.

- 2026-10-10 — Denetim 9: hiçbir etkisi olmayan ayarlar `UserRules`'tan silindi: `partialTpEnabled`, `moveToBreakevenAtR` (yalnız replay'in EQ%50 karşı-olgu varyantı kullanıyor, kendi varsayılanıyla), `useHtfAlignmentFilter` (HTF kapısı her zaman açık), `allowedKillzones` (hepsi açıktı), `usePremiumDiscountFilter`, `useJudasSwingFilter` (hep kapalıydı). App/scanRuntime artık bunları geçirmiyor; killzone/PD/Judas filtre kodu applyRules'tan gitti. Davranış değişmedi.

- 2026-10-10 — Denetim 10: ölü kod silindi — `runtime/cloudSnapshot.ts` (worker kalıntısı), `session/types.ts`'teki silinmiş Session sekmesi tipleri, artık hiç gönderilmeyen raid/context Telegram alarm yolu (dedupe anahtarları, sunucu mesaj dalları, kabul kuralı; sunucu artık yalnız READY + exit kabul eder).

- 2026-10-10 — Denetim 11: 1H→5m anchor ve replay'deki "1H tracking" gölge hattı silindi (kaynağın TF eşleşmesinde yok, hiç READY üretmiyordu, listeye WATCH gürültüsü ekliyordu; tracking her replay penceresinde motoru ikinci kez çalıştırıp replay'i ~2× yavaşlatıyordu). `intradayAnchorMode` ayarı, `trackingScenarios/trackingTrades`, Backtest ekranındaki satır ve 2 test gitti. Bayat-veri blocker'ı + 1H kaldırma motoru değiştirdiği için `REPLAY_ARCHIVE_VERSION` → `crt-2026-10-10-audit`. 265 test.

- 2026-10-10 — Eski KOD modeli tamamen kalktı: 12 pipeline testi (lifecycle, readyHold, journal, grafik odağı, detay paneli, Gemini payload, yapı denetimi, tarama gereksinimleri, kurallar, full flow, replay sonuç testleri) artık gerçek CRT motorunun sinyalini kullanıyor (`createCrtSignal`, 4H short READY / exitMinimumRR 10 → WATCH). `src/test/fixtures/kod/`, `kodStrategy.test.ts` (KOD'un kendi 14 testi), yalnız KOD'un kullandığı `brain/{confidence,financialBrain,reasoning,warnings}.ts` ve canlıda hiç çağrılmayan `signalLifecycleState` silindi. Registry + likidite haritası testleri `registryAndLiquidity.test.ts`'e taşındı. 251 test.

- 2026-10-10 — Haber takvimi gerçek veriye bağlandı: `src/lib/data/economicCalendar.ts` ForexFactory'nin herkese açık haftalık JSON'unu (`nfs.faireconomy.media`) ayrıştırır (High/Medium, zamanı olan satırlar, UTC). Sunucu `/api/calendar` (1 saat önbellek, aynı-site korumalı) → tarayıcı her veri yenilemede `refreshLiveCalendar`; GitHub taraması doğrudan çeker. `eventCalendar.ts` canlı listesi (`setLiveCalendar`/`calendarEvents`); gerçek takvim yüklüyse tahmini haftalık şablonlar ("her Cuma NFP") kullanılmaz. Davranış: yalnız UYARI (`avoidNews` kapalı); READY engellemek kullanıcı kararı. Bu ortamdan kaynağa erişim yok → canlıda doğrulanmadı, fikstürle test edildi; kaynak yoksa uç nokta `empty` döner, hiçbir şey kırılmaz. 254 test.

- 2026-10-10 — Sunucu mantığı `vite.config.ts`'ten (1279 satır) `server/app.ts`'e taşındı; config artık 44 satır, yalnız build ayarı. Mantık değişmedi (mekanik taşıma): lokal duman testi — sayfa 200, health ok, Gemini site 200 / dış 403, token'sız alert 503 (fail-closed), live-alerts 200, takvim empty. CLAUDE.md ve yorumlar güncellendi.

- 2026-10-10 — `server/app.ts` (1240 satır) dörde bölündü: `http.ts` (ortak tip/yardımcı), `gemini.ts` (prompt'lar, fallback'ler, /api/gemini/* handler'ları), `telegram.ts` (READY/exit mesajı, gönderim, foto, dedupe, geçmiş), `app.ts` (route tablosu, Yahoo proxy, takvim, koruma; 123 satır). İçerik aynen taşındı; lokal duman testi aynı sonuçları verdi.

- 2026-11-14 — HTF yönü ve key level artık günlük/haftalık/aylık CRT'den (sahibi: "weekly daily monthly CRT bakacaksın"). Denetim bulguları 1-2 kapandı: (1) key level C1'in kendi high/low'uyla kendini doğruluyordu (1D C1'in high'ı = PDH) ve DRH/DRL sayılıyordu; (2) "HTF zorunlu" aslında "ters değilse geç"ti, nötr HTF'de dip sweep'i otomatik long oluyordu. Yeni `src/lib/strategies/crt/htfCrt.ts`: her D/W/M için son iki kapanmış mum (C2 tek tarafı süpürüp içeride kapandı → C3, yön); `evaluateCrtHtfAlignment` artık eski trend bias'ı değil üstteki D/W/M CRT'leri okuyor — en az biri aynı yönde + hiçbiri ters değil; hiç aktif CRT yoksa blocker. Key level = C1'i içeren üst mumdan önceki 3 kapanmış D/W/M mumunun high/low'u (1M anchor: C1'den önceki 10 ay) veya HTF FVG. Kaynakta olup motorda olmayan "mum açılış fiyatı" Gemini metninden çıkarıldı. Gemini: crtKnowledge (key-level-required, htf-bias-required), CRT sistem talimatı, mentor prompt'u. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-dwm-crt`. Test fikstürüne gerçek D/W/M CRT serisi (`withHtfCrts`); 255 test. Beklenen etki: daha az READY.

- 2026-11-14 — CRT denetimi (ölçüm + kanıt; motor davranışı DEĞİŞMEDİ): `docs/CRT_DENETIM_2026-11.md`. Bulgular: replay dolmuş READY için gelecekte ikinci dokunuş bekliyor → canlıyı ölçmüyor (B1); FVG bölgesine dokunuş "dolum" ama giriş ChoCH seviyesi → fiyat girişe ulaşmadan READY (B2); ChoCH referansı en son post-sweep pivot → onay True MSS değil ve taramadan taramaya kayıp dolmuş/kazanan işlemi "missed" yapıyor (B3-B4); ChoCH C2 içinde olabiliyor (B5); motor/grafik/D/W/M üç ayrı CRT tanımı (B6); D/W/M yön kapısı oluşan C3'e bakmıyor (B7). Karşı-örnek testleri `src/test/crtAudit.test.ts` + gerçek zaman aralıklı senaryo `src/test/crtAuditScenario.ts` (bugünkü davranışı sabitler). Huni scripti `scripts/crt-funnel.ts` (`npm run report:funnel -- --demo|--yahoo|--input`), kapılar `scripts/crtFunnelGates.ts`; demo veride 3710 setup → 0 ChoCH, avantaj gerçek veriyle ölçülmedi. Sahibine 10 karar sorusu raporda. 272 test.

- 2026-11-14 — Denetimin bağımsız kontrolü: bulgular B1-B7 kod ve testle yeniden doğrulandı. B3 güçlendi: işlem AÇIKKEN de ChoCH kayması sinyali READY/open'dan WATCH/pending'e çeviriyor (yeni test). Rapordaki sweep-öncesi swing low değeri düzeltildi (0.993). Doğrulanamayan tek not: `retestFar`'ın açık işlemi düşürmesi (raporda not olarak duruyor). 273 test.

- 2026-11-14 — Denetim B1 düzeltildi (replay ölçümü): CRT READY'nin dolumu sinyalin kendi retest mumundan geliyor, replay artık girişe GELECEKTE ikinci dokunuş beklemiyor (`runtimeReplay.ts` `filledBeforeScan`). Önce girişe dönmeden DOL'a giden kazananlar "tetiklenmedi" sayılıp istatistikten düşüyordu, dönenler daha kötü girişle ölçülüyordu → 30 işlem kararı ve çıkış karşılaştırması iyimser/yanlıştı. Sinyal sayısı ve motor kuralı değişmedi, yalnız ölçüm; Gemini'ye öğretilecek kural yok. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-replay-fill` (eski işlemler yanlış ölçülmüştü, karışmaz). `crtAudit.test.ts` B1 testi tersine çevrildi (tp2). 273 test.

- 2026-11-14 — Denetim B2-B4 düzeltildi (motor kuralı değişti): (1) ChoCH artık True MSS — kırılan referans sweep ÖNCESİ son iç swing (short için swing low); sweep sonrası mikro pivot (`postSweepShiftReference`) silindi. Referans sweep mumuna bağlı olduğundan taramalar arasında kaymıyor: dolmuş/açık işlemin girişi değişmiyor, sinyal READY/open'dan WATCH/pending'e ya da "tüketildi"ye düşmüyor (B3). (2) Dolum yalnız GİRİŞ seviyesine dokunuşla: FVG bölgesine dokunmak yetmez (B2) — giriş fiyatı hiç işlem görmeden READY/alarm çıkmıyor. Sinyal sayısı azalır (gerçek veride ÖLÇÜLMEDİ; demo ChoCH üretmiyor). Gemini: `crtKnowledge` mss-choch + confirmation-models, CRT sistem talimatı, mentor SOP'u. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-true-mss`. Test senaryosu (`crtAuditScenario.ts`) gerçek bir True MSS üretecek şekilde yeniden kuruldu; `crtChoch.test.ts` post-sweep testleri tersine çevrildi. Açık kalan: B5 (ChoCH C2 içinde olabilir), B6 (üç CRT tanımı), B7 (D/W/M kapısı oluşan C3'e bakmıyor), B8-B9. 274 test.

- 2026-11-14 — Gerçek veri ölçümü: `.github/workflows/crt-funnel.yml` (secret yok, hiçbir yere mesaj göndermez) huni scriptini Yahoo/Binance verisiyle güncel motorda ve AYNI mumlarda True MSS öncesi motorda (`611b6dc`) çalıştırır; sonuçlar job özetinde + artifact. `workflow_dispatch` yalnız dosya main'deyken çalıştığı için geliştirme branch'inde `.github/funnel-trigger` dosyasını değiştirip push etmek de tetikler. Script: Yahoo 4'lü sıralı batch, READY kırılımına grade + anchor, ChoCH'ta takılanlar için yaklaşık teşhis (`chochFailureReason`: referans yok / kırılmadı / 12 mum dışı / zayıf / eski). 275 test.

- 2026-11-14 — Denetim B7 (ilk yarı) düzeltildi: üst D/W/M CRT okuması (`htfCrt.ts` `readHtfCrt`) artık oluşan C3'e de bakıyor; C3 C1'in karşı ucuna ulaştıysa (`spent: "target"`) ya da C2'nin süpürdüğü ucu aştıysa (`spent: "invalidated"`) o zaman dilimi yön vermez, özet nedeni söyler ("hedefi aldı" / "C2 ucu aşıldı"). 1W'ye haftalık yön kaynağı EKLENMEDİ (sahibinin varsayılan kararı). Gemini: crtKnowledge htf-bias-required, CRT sistem talimatı, mentor prompt'u. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-htf-spent`. 276 test.

- 2026-11-14 — Denetim B8 düzeltildi: KAPANMIŞ C2 range dışında kapandıysa (acceptance) o C1'den raid yok (`detectAnchorRaid`), sonraki mum içeri dönse de. Önce "mitigation raid" diye canlı tutuluyor, ekranda yanlışlıkla "C2 henüz range içinde kapanmadı" yazıyordu (READY olamıyordu). Oluşan C2 yolu değişmedi. `crtRaidPersistence.test.ts`'teki eski "mitigation" testleri yeni kurala çevrildi. Gemini: crtKnowledge, CRT sistem talimatı, mentor prompt'u. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-c2-acceptance`. 276 test.

- 2026-11-14 — Denetim B6 (yalnız tek tanım): grafik (`charts/crtRange.ts` `activeCrtRange`) ve D/W/M yön okuması artık aynı fonksiyonu kullanıyor (`htfCrt.ts` `readCrtCycle`: son iki kapanmış mum + oluşan C3'ün tükenme kontrolü). Grafikte tükenmiş CRT (C3 hedefi almış / C2 ucunu aşmış) artık "C3" gösterilmiyor; son kapanmış mum yeni C1. Motorun kendi C1 seçimi (6 mum geriye, bitişik olmayan C2) sahibinin kararıyla DEĞİŞMEDİ → iç mum varken grafik ile motor hâlâ farklı C1 seçebilir (audit testinde sabit). Motor kuralı değişmedi → Gemini/arşiv aynı. 278 test.

- 2026-11-14 — Denetim temizliği (READY davranışı değişmedi): `targetDol`'un kaynakta olmayan `bias.drawLevel` yedeği silindi (B10: ChoCH varken giriş hep range içinde olduğu için READY'de hiç devreye girmiyordu; audit testleri READY hedefinin C1'in karşı ucu kaldığını doğruluyor — yalnız ChoCH'suz WATCH planı artık "gerçek hedef yok" gösterebilir). Kanıt satırındaki yanlış "retest şart değil" metni düzeltildi (retest zorunlu). Skor yorumu güncel (kalite payı 31, 38 değil). Ölü 1h anchor kalıntıları (`AnchorSpec` tipi, `rangeCandlesFor`, `anchorBias`, sıralama) silindi. 278 test.

- 2026-11-14 — Elle etiketli CRT formatı (karar 3): `src/test/fixtures/labeledCrt.json` (boş — sahibi doldurur, örnek uydurulmaz), format notu `src/test/fixtures/LABELED_CRT.md`, test `src/test/labeledCrt.test.ts`: dosya boşsa atlanır; doluysa her etiketi motorun CRT tespitiyle (`detectAnchorRaid`: C1/C2 sweep + C2 içeride kapanış, READY kapıları değil) karşılaştırır, mumları `labeledCrtMarkets.json`'dan (huni workflow'unun `markets.json` çıktısı) okur ve her uyuşmazlığı listeler. 280 test + 1 atlanan.

- 2026-11-14 — Gerçek veri ölçümü sonuçları: `docs/CRT_HUNI_2026-11-14.md` (workflow koşu #2, 45.5 gün, 12 sembol, üç motor aynı mumlarda). ChoCH'u geçen setup eski motorda 350, True MSS'te 86, güncel HEAD'de 117; READY 10 → 1 → 1. Eski motor READY'leri +7.97R (9 dolan; 7 dk önceki koşuda +10.65R — pencere tek mum kayınca ~2.7R oynuyor), True MSS'in tek READY'si −1R. Örnekler karar için yetersiz (< 30). ChoCH'ta takılanların 260/356'sında fiyat sweep öncesi swing'i hiç kırmamış (eşik değil). D/W/M kapısının elediği 78 dolmuş işlem ≈ 0R. ChoCH eşiklerine dokunulmadı; seçenekler sahibine sunuldu. Merge edilmedi.

- 2026-11-14 — ChoCH varyantları ölçülebilir (varsayılan davranış DEĞİŞMEDİ): iki strateji ayarı (UI'da yok) — `chochReference`: `"pre-sweep"` (varsayılan, True MSS) | `"post-sweep-first-break"` (V1: sweep sonrası İLK kırılım olayı referansı sabitler — sweep sonrası 1 kanatlı iç pivot ya da sweep öncesi swing, hangisi önce gövde kapanışıyla kırılırsa; sonraki mumlar değiştiremez, B3 geri gelmez) ve `chochWindow`: `"standard"` (12/16 mum) | `"wide"` (24/32). `crtChochOptions` + `detectCrtChoch` (`reference`/`maxDelay`/`freshness`). Testler `crtChochVariants.test.ts` (referans sonraki mumlarla değişmiyor, önce kırılan sweep öncesi swing kalıyor, açık/DOL'a giden işlemde giriş sabit, dolum hâlâ giriş seviyesine dokunuşla). Huni: `--choch-reference/--choch-window/--variant/--shift` (tarama ızgarası fazı)/`--summary`/`--archive-dir`; `scripts/crt-funnel-summary.ts` kayma 0..3 özeti + ÖNCEDEN yazılmış karar kuralı (`decideChochDefault`: V1 ort. ≥ 5 READY ve ≥ 0R → V1; değilse V2 aynı eşik → wide; değilse değişiklik yok). Birikimli READY arşivi (`mergeReadyArchive`, motor sürümü başına dosya, `.funnel-archive` actions/cache). Workflow: veri bir kez, V0 (611b6dc) / V1 / V2 / V3 × kayma 0..3, haftalık cron (Cmt 07:23 UTC — yalnız main'deyken çalışır). 291 test.

- 2026-11-14 — ChoCH varsayılanı değişti (motor kuralı): `chochReference` varsayılanı `"post-sweep-first-break"` (V1). Ölçüm (workflow koşu 43636393232, aynı 45.5 günlük mumlar, 12 sembol, kayma 0..3 ortalaması): V0 eski motor 10.75 READY / +10.17R, V1 8.50 / +2.38R, V2 (True MSS + geniş pencere) 3.50 / −0.41R, V3 (katı True MSS) 1.00 / −0.25R. Önceden yazılmış kural (V1 ort. ≥ 5 READY ve ≥ 0R) → V1. Örnek < 30: bu "sistemi sinyal üretir halde tutma" kararıdır, avantaj kanıtı DEĞİL. Düzeltilmiş hatalar geri alınmadı (B1/B2/B3/B7/B8, tek grafik tanımı); D/W/M, key level, PD, RR, skor değişmedi. Gemini: crtKnowledge mss-choch + confirmation-models, CRT sistem talimatı, mentor SOP'u. `crt_secrets_rules.md`'ye "kaynaktan bilinçli sapma" satırı. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-14-first-break`. Audit testleri katı modu (`pre-sweep`) sabitler. Rapor `docs/CRT_HUNI_2026-11-14b.md`. 291 test + 1 atlanan.

- 2026-11-17 — C1 bitişiklik şartı kalktı (sahibi: "illa tam önceki mum olacak diye bir şey yok"): D/W/M yön okuması ve grafik (`htfCrt.ts` `readCrtCycle`) artık C1'i son kapanmış mumdan (C2) en fazla 6 mum geriye arıyor; aradaki mumlar C1'in içinde kalmalı (C2 onu ilk alan mum), en eski uygun mum seçilir — motorun `detectAnchorRaid` aramasıyla aynı. Grafik ile motor artık iç mum varken de aynı C1'i gösteriyor (B6 tam kapandı). Gemini: crtKnowledge htf-bias-required. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-17-c1-lookback`. 292 test + 1 atlanan.

- 2026-11-28 — Ham CRT kalite ölçümü (motor DEĞİŞMEDİ): `scripts/crt-quality.ts` + `.github/workflows/crt-quality.yml` (secret yok, mesaj göndermez; cumartesi cron yalnız main'de). 625 ham CRT'de C2 dönüşü/sweep/C1 boyu → C3 hedef/EQ/naiveR. Ön-kayıtlı "temiz CRT" filtresi GEÇMEDİ (hedef +8.3 puan < 10, naiveR farkı ≈ 0); ham CRT'nin kendi ortalaması ≈ 0R. Sweep ≥15% bu veride ayrışıyor → H2, yalnız `--since 2026-11-29` verisiyle sınanacak. Rapor `docs/CRT_KALITE_2026-11-28.md`. Kripto kaynağı Binance kaldı (Bybit erişimi doğrulanamıyor).

- 2026-11-28 — Motor Romeo'nun kurallarına döndü (sahibi: "amacımız Romeo'nun stratejisini vurgulamak"): üç ayar eklendi — `entryConfirm` (`touch`|`close`), `chochReference: "romeo"` (Model #1 ya da True MSS, ilk kırılan), `entryModel: "ote"` (%62, yalnız ölçüm). Huni koşusu 46199531205 (47 gün, 12 sembol, kayma 0..3 ort.): V3 eski varsayılan 10.50 READY / +1.00R, V4 (+kapanış) 5.75 / +2.57R, V5 (True MSS + kapanış) 1.00 / 0R, V6 (Romeo seti + kapanış) 6.75 / +1.46R, V7 (V6 + OTE) 6.75 / +2.96R. Önceden yazılmış kural (Romeo'ya en sadık olan önce: V6 > V5 > V4, ≥ 5 READY ve ≥ 0R) → **V6 varsayılan**. Örnek < 30: avantaj kanıtı değil. Gemini: crtKnowledge mss-choch + confirmation-models, CRT sistem talimatı, mentor SOP'u. `crt_secrets_rules.md` satırı "kaynağa döndü". `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-28-romeo`. Audit testleri eski semantiği (`pre-sweep` + `touch`) sabitler. Rapor `docs/CRT_ROMEO_2026-11-28.md`. 301 test + 1 atlanan.

- 2026-11-28 — Romeo'nun kalan iki kuralı varsayılan (huni koşusu 46201532933, aynı 47 günlük veri, kayma 0..3 ort.): **HTF trend yönü** (`htfDirection: "trend"`) — V3 6.75 READY / +1.46R → V8 19.50 / +9.42R (her kayma pozitif, +3.12 – +12.99R); **HTF swing key level** (`keyLevel: "swing"`, varsayılan, `"candles"` kapatır) — V9 7.75 / +1.46R. Önceden yazılmış kural (V9: ≥ 5 READY ve ≥ 0R; V8: ≥ 5 READY ve R ≥ V3 — sahibinin D/W/M CRT kuralı ters CRT vetosu olarak duruyor) → ikisi de geçti. İkisi birlikte AYRICA ölçülmedi (bir sonraki koşuda V3 = birleşik). Örnek < 30. Gemini: crtKnowledge htf-bias-required + key-level-required, CRT sistem talimatı, mentor prompt'u. `crt_secrets_rules.md`. `REPLAY_ARCHIVE_VERSION` → `crt-2026-11-28-romeo-htf`. Eski semantiği test eden dosyalar (`crtAudit`, `crtDealingPd`) `htfDirection: "dwm-crt"` + `keyLevel: "candles"` sabitler. 304 test + 1 atlanan.

- 2026-11-28 — Birleşik Romeo varsayılanı ölçüldü (huni koşusu 46202606284, aynı veri, kayma 0..3 ort.): 19.75 READY / +11.12R (+6.92 – +13.99, her kayma pozitif); yalnız D/W/M CRT yönüyle 7.75 / +1.46R, OTE ile 20.00 / +9.11R (varsayılan değil). Kontrol geçti, motor değişmedi. Birikimli arşiv 19 işlem, 30'a 11 kaldı. Rapor `docs/CRT_ROMEO_2026-11-28.md`.

- 2026-11-29 — Alarm gelmiyordu: GitHub `*/5` cron'u pratikte günde ~4 kez koştu (02:12, 10:34, 18:28, 23:56), 4H setup'ın C3 penceresi (4 saat) iki tarama arasında açılıp kapanıyordu. Render sunucusu artık taramayı kendisi 5 dk'da bir çalıştırıyor (`server/scanLoop.ts` → `scripts/cloud-scan.ts` alt süreci, `RENDER_EXTERNAL_URL`'e POST: aynı SCAN_TOKEN kapısı, aynı dedupe, instance'ı uyanık tutar). Yeniden başlatma sonrası eski READY tekrar gitmesin diye sunucu döngüsü yalnız son 90 dk'da dolan READY'leri gönderir (`ALERT_MAX_AGE_MIN`). `tsx` dependencies'e taşındı (Render'da çalışma zamanı gerekli). GitHub taraması yedek olarak duruyor. Lokal duman testi: döngü başlıyor, alt süreç koşuyor (bu ortamdan Yahoo'ya erişim yok → beklenen fetch hatası). Motor kuralı değişmedi.

- 2026-12-01 — Sunucu yine uyuyordu (sahibi `/api/health` → `uptimeSec: 9`): kendi public URL'ine istek atmak free instance'ı uyanık tutmadı. `/api/health` artık `scan` alanında tarama döngüsünün son koşusunu gösteriyor (`lastRunAt`, `lastExit`, `lastResult`); Render logu olmadan doğrulama. Uyanık tutmak için dış ping şart: cron-job.org'dan `https://kodcenter.onrender.com/api/health`'e 5 dk'da bir GET (token yok).

- 2026-12-03 — Canlıda `scan.enabled:false` görüldü; `/api/health` artık nedenini (`scan.disabledReason`) ve hangi ayarın sunucuya ulaştığını (`config`: scanToken/telegramBot/telegramChat/gemini/externalUrl, yalnız var/yok, değer yok) gösteriyor.

- 2026-12-03 — Telegram test mesajı: sunucu `alertKind: "test"` kabul eder (SCAN_TOKEN zorunlu; dedupe/geçmiş yok, düz "TEST … çalışıyor" mesajı). `.github/workflows/telegram-test.yml` (workflow_dispatch) GitHub secret'larıyla (`CLOUD_SCAN_URL`, `SCAN_TOKEN`) bunu tetikler — GitHub → Render → Telegram yolunu uçtan uca sınar.

## graphify

Kod bilgi grafiği (Graphify-Labs/graphify, PyPI `graphifyy`). `graphify-out/` üretilir ve git'e
girmez (.gitignore). Cloud oturumu sıfırdan başlar: `graphify` komutu yoksa ortamın Setup
script'i kurmamış demektir — `uv tool install graphifyy && graphify install` çalıştır. Graph yoksa
`graphify extract . --code-only` (yerel AST, API/anahtar yok, kod dışarı gitmez) ile kur.
Hook'lar (`.claude/settings.json`) graphify yoksa sessizce atlanır.

This project has a knowledge graph at graphify-out/ with god nodes, community structure, and cross-file relationships.

Rules:
- For codebase questions, first run `graphify query "<question>"` when graphify-out/graph.json exists. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
