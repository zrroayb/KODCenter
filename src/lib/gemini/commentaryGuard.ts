// Trade yorumu kontratı (Gemini + lokal fallback ortak). Gemini metni motorun stage'i ve çıkış
// modeliyle çelişirse gösterilmez; lokal fallback döner. server/gemini.ts (canlı) ve
// tradeCommentary.ts (istemci) aynı kuralı buradan okur.

// Çıkış modeli (sahibi 2026-12-07, CRT Secrets #2/#6/#8 "always take profit at the 50%"): T1 = EQ —
// pozisyonun %50'si kâr alınarak kapanır, kalan yarım orijinal stopla devam eder (BE yok, 2026-12-16); T2 = DOL (C1'in
// karşı ucu) — kalan %50 orada kapanır.
export const EXIT_MODEL_RULE = "Çıkış modeli (Romeo T1/T2): fiyat EQ'ya (T1) gelince pozisyonun %50'si kâr alınarak kapanır, kalan yarının stop'u yerinde kalır (break-even'a çekilmez); kalan %50 T2'de (C1'in açılışı EQ ile karşı uç arasındaysa o açılış, değilse C1'in karşı ucu) kapanır. Pozisyonun tamamını tek hedefte kapatmak ya da EQ'da kâr almamak deme. İstisna: plan uyarısında «%50 girişten önce alındı» varsa (FX/altın/NAS) pozisyonun tamamı T2'de kapanır — bunu «tamamı T2'de» diye yaz.";

export function exitManagementLine(entry: string, eq: string, dol: string): string {
  return `Beklenen: Entry ${entry}; T1 EQ ${eq}'da %50 kâr al (kalan stop yerinde), T2 DOL ${dol}'da kalan %50'yi kapat.`;
}

const REQUIRED_KARAR: Record<string, string> = {
  ready: "Plan hazır",
  watch: "Bekle",
  // Filled trade still running after its entry window (engine stage "missed", outcome "open").
  "open-trade": "İşlem açık"
};

// The stage the commentary contract uses: an open trade is never "missed" for whoever holds it.
export function commentaryStage(stage: string, outcomeStatus: string | undefined): string {
  return stage === "missed" && outcomeStatus === "open" ? "open-trade" : stage;
}

// Eski tek-çıkış dili yeni kurala ters: "tamamı DOL'da / tamamı EQ'da kapanır", "kısmi TP yok".
const SINGLE_EXIT_PATTERN = /(pozisyonun\s+)?tamamı(nı)?\s+(dol|eq)|kısmi\s+(tp|kâr|kar)\s+yok/i;

function kararText(commentary: string): string | undefined {
  const line = commentary.split("\n").map((item) => item.trim()).find((item) => /^karar\s*:/i.test(item));
  return line?.replace(/^karar\s*:\s*/i, "");
}

// Geçersizse nedenini döner, geçerliyse undefined.
export function tradeCommentaryViolation(commentary: string, stage: string | undefined): string | undefined {
  const karar = kararText(commentary);
  if (!karar) return "Yorumda Karar satırı yok.";
  const required = stage ? REQUIRED_KARAR[stage] : undefined;
  if (required && !karar.toLocaleLowerCase("tr").startsWith(required.toLocaleLowerCase("tr"))) {
    return `Stage=${stage} için Karar "${required}" ile başlamalı.`;
  }
  if (SINGLE_EXIT_PATTERN.test(commentary)) return "Yorum tek çıkış diyor; çıkış iki parça: T1 EQ'da %50 kâr (kalan stop yerinde), T2 DOL'da kalan %50.";
  return undefined;
}

export const TRADE_COMMENTARY_STAGE_RULE =
  `Stage=ready ise Karar satırı "Plan hazır" ile başlar; Stage=watch ise "Bekle" ile başlar; Stage=open-trade (entry dolmuş, işlem açık, yeni giriş yok) ise "İşlem açık" ile başlar ve pozisyon yönetimini anlatır — "kaçtı/kovalama" deme. ${EXIT_MODEL_RULE}`;
