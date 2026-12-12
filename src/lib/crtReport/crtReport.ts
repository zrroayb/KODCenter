// CRT site report (2026-12-12): the owner's Notion table "CRT Site Karşılaştırma" compares each
// box the CRT site drew with Claude's own candle read. The server reads the rows from Notion
// (server/crtReport.ts); this module turns them into the numbers the Geçmiş → Site raporu tab shows.
// Pure functions only, so the same code is tested and runs in the browser.

export type CrtReportRow = {
  kutu: string;
  sembol: string;
  rangeMumu: string | null; // ISO start of the range candle (UTC)
  rangeHigh: number | null;
  rangeLow: number | null;
  siteEtiketi: string; // long | short | tükendi
  benimOkumam: string; // Bullish CRT | Bearish CRT | CRT yok
  supurme: string; // Sonraki mum | 2-3 mum sonra | Yok
  sonuc: string; // Hedefe ulaştı | Stop önce kırıldı | Açık
  siteDogruMu: string; // Doğru | Kısmen | Hatalı
  hataTurleri: string[];
  not: string;
  raporTarihi: string | null;
};

export const SITE_DOGRU = ["Doğru", "Kısmen", "Hatalı"] as const;
export const SONUC = ["Hedefe ulaştı", "Stop önce kırıldı", "Açık"] as const;
export const SITE_ETIKETI = ["long", "short", "tükendi"] as const;
export const SUPURME = ["Sonraki mum", "2-3 mum sonra", "Yok"] as const;
export const BENIM_OKUMAM = ["Bullish CRT", "Bearish CRT", "CRT yok"] as const;
export const HATA_TURLERI = ["Stop kontrolü yok", "Gecikmeli süpürme", "Çelişen kutu", "Seviye hatası", "Kaçırılan CRT"] as const;

const PUAN: Record<string, number> = { "Doğru": 100, "Kısmen": 50, "Hatalı": 0 };
const GUNLER = ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"];
const AYLAR = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];

// ---- Notion page → row -------------------------------------------------------------------

type NotionProperty = {
  type?: string;
  title?: Array<{ plain_text?: string }>;
  rich_text?: Array<{ plain_text?: string }>;
  select?: { name?: string } | null;
  multi_select?: Array<{ name?: string }>;
  number?: number | null;
  date?: { start?: string | null } | null;
};

function plain(parts: Array<{ plain_text?: string }> | undefined) {
  return (parts ?? []).map((part) => part.plain_text ?? "").join("").trim();
}

function prop(page: unknown, name: string): NotionProperty | undefined {
  const properties = (page as { properties?: Record<string, NotionProperty> } | null)?.properties;
  return properties?.[name];
}

const selectName = (page: unknown, name: string) => prop(page, name)?.select?.name ?? "";
const numberValue = (page: unknown, name: string) => {
  const value = prop(page, name)?.number;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const dateStart = (page: unknown, name: string) => prop(page, name)?.date?.start ?? null;

export function rowFromNotionPage(page: unknown): CrtReportRow {
  return {
    kutu: plain(prop(page, "Kutu")?.title),
    sembol: selectName(page, "Sembol"),
    rangeMumu: dateStart(page, "Range mumu"),
    rangeHigh: numberValue(page, "Range high"),
    rangeLow: numberValue(page, "Range low"),
    siteEtiketi: selectName(page, "Site etiketi"),
    benimOkumam: selectName(page, "Benim okumam"),
    supurme: selectName(page, "Süpürme"),
    sonuc: selectName(page, "Sonuç"),
    siteDogruMu: selectName(page, "Site doğru mu"),
    hataTurleri: (prop(page, "Hata türü")?.multi_select ?? []).map((item) => item.name ?? "").filter(Boolean),
    not: plain(prop(page, "Not")?.rich_text),
    raporTarihi: dateStart(page, "Rapor tarihi")
  };
}

// ---- Derived fields --------------------------------------------------------------------

export type CrtReportBox = CrtReportRow & {
  tarih: string | null; // YYYY-MM-DD (UTC)
  mum: string; // "24 Kas 08:00" (UTC)
  mumSaati: string | null; // "08:00" (UTC)
  gun: string | null;
  gunSirasi: number | null; // 0 = Pazartesi
  puan: number | null;
  genislik: number | null;
};

export function deriveBox(row: CrtReportRow): CrtReportBox {
  const time = row.rangeMumu ? new Date(row.rangeMumu) : null;
  const ok = !!time && !Number.isNaN(time.getTime());
  const saat = ok ? `${String(time.getUTCHours()).padStart(2, "0")}:00` : null;
  return {
    ...row,
    tarih: ok ? time.toISOString().slice(0, 10) : null,
    mum: ok ? `${time.getUTCDate()} ${AYLAR[time.getUTCMonth()]} ${saat}` : "",
    mumSaati: saat,
    gun: ok ? GUNLER[time.getUTCDay()] : null,
    gunSirasi: ok ? (time.getUTCDay() + 6) % 7 : null,
    puan: row.siteDogruMu in PUAN ? PUAN[row.siteDogruMu] : null,
    genislik: row.rangeHigh !== null && row.rangeLow !== null ? Math.round((row.rangeHigh - row.rangeLow) * 10) / 10 : null
  };
}

export type CrtReportFilter = { sembol?: string; bas?: string; bit?: string };

export function filterBoxes(rows: CrtReportRow[], filter: CrtReportFilter = {}): CrtReportBox[] {
  return rows
    .map(deriveBox)
    .filter((box) => (!filter.sembol || box.sembol === filter.sembol)
      && (!filter.bas || (box.tarih !== null && box.tarih >= filter.bas))
      && (!filter.bit || (box.tarih !== null && box.tarih <= filter.bit)))
    .sort((a, b) => String(a.rangeMumu).localeCompare(String(b.rangeMumu)));
}

// ---- Summary ---------------------------------------------------------------------------

const round1 = (value: number) => Math.round(value * 10) / 10;
const mean = (values: number[]) => (values.length ? values.reduce((a, b) => a + b, 0) / values.length : null);
const share = (count: number, total: number) => (total ? round1((count / total) * 100) : null);
const scoreOf = (boxes: CrtReportBox[]) => {
  const value = mean(boxes.map((box) => box.puan).filter((p): p is number => p !== null));
  return value === null ? null : round1(value);
};

export type CountRow = { label: string; count: number; share: number | null };
export type ScoreRow = { label: string; n: number; score: number | null; wrong: number };

export type CrtReportSummary = {
  total: number;
  score: number | null;
  correct: number;
  partial: number;
  wrong: number;
  wrongShare: number | null;
  target: number;
  targetShare: number | null;
  stop: number;
  stopShare: number | null;
  open: number;
  clean: number; // boxes with no error type
  // Direction accuracy (2026-12-12): of the boxes where the site gave a direction (long/short), how
  // many Claude read the same way — separate from the trade result, so a correctly detected CRT that
  // later stopped out is not counted as a site error.
  directional: number;
  directionAgree: number;
  directionShare: number | null;
  agreeButStopped: number;
  avgWidth: number | null;
  distributions: Array<{ title: string; rows: CountRow[] }>;
  byLabel: Array<{ label: string; n: number; target: number; stop: number; open: number }>;
  bySweep: ScoreRow[];
  labelVsRead: Array<{ label: string; read: string; count: number; agrees: boolean }>;
  errors: CountRow[];
  byDay: Array<{ date: string; n: number; correct: number; partial: number; wrong: number; score: number | null }>;
  byHour: ScoreRow[];
  byWeekday: ScoreRow[];
  widthByResult: Array<{ label: string; n: number; avg: number | null; min: number | null; max: number | null }>;
  bySymbol: Array<{ symbol: string; n: number; score: number | null; wrong: number; targetShare: number | null }>;
  misses: CrtReportBox[]; // not fully correct, newest first
};

function counts(boxes: CrtReportBox[], values: readonly string[], pick: (box: CrtReportBox) => string): CountRow[] {
  return values.map((label) => {
    const count = boxes.filter((box) => pick(box) === label).length;
    return { label, count, share: share(count, boxes.length) };
  });
}

function scoreRow(label: string, group: CrtReportBox[]): ScoreRow {
  return { label, n: group.length, score: scoreOf(group), wrong: group.filter((box) => box.siteDogruMu === "Hatalı").length };
}

function groupBy<K>(boxes: CrtReportBox[], key: (box: CrtReportBox) => K | null): Map<K, CrtReportBox[]> {
  const groups = new Map<K, CrtReportBox[]>();
  for (const box of boxes) {
    const k = key(box);
    if (k === null) continue;
    groups.set(k, [...(groups.get(k) ?? []), box]);
  }
  return groups;
}

export function summarizeCrtReport(boxes: CrtReportBox[]): CrtReportSummary {
  const total = boxes.length;
  const count = (pick: (box: CrtReportBox) => boolean) => boxes.filter(pick).length;
  const wrong = count((box) => box.siteDogruMu === "Hatalı");
  const target = count((box) => box.sonuc === "Hedefe ulaştı");
  const stop = count((box) => box.sonuc === "Stop önce kırıldı");
  const widths = boxes.map((box) => box.genislik).filter((w): w is number => w !== null);
  const avgWidth = mean(widths);
  const directional = boxes.filter((box) => box.siteEtiketi === "long" || box.siteEtiketi === "short");
  const agreeing = directional.filter((box) => (box.siteEtiketi === "long" ? "Bullish CRT" : "Bearish CRT") === box.benimOkumam);

  const byDay = [...groupBy(boxes, (box) => box.tarih).entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, group]) => ({
      date,
      n: group.length,
      correct: group.filter((box) => box.siteDogruMu === "Doğru").length,
      partial: group.filter((box) => box.siteDogruMu === "Kısmen").length,
      wrong: group.filter((box) => box.siteDogruMu === "Hatalı").length,
      score: scoreOf(group)
    }));

  const byWeekday = [...groupBy(boxes, (box) => box.gunSirasi).entries()]
    .sort(([a], [b]) => a - b)
    .map(([, group]) => scoreRow(group[0].gun ?? "", group));

  return {
    total,
    score: scoreOf(boxes),
    correct: count((box) => box.siteDogruMu === "Doğru"),
    partial: count((box) => box.siteDogruMu === "Kısmen"),
    wrong,
    wrongShare: share(wrong, total),
    target,
    targetShare: share(target, total),
    stop,
    stopShare: share(stop, total),
    open: count((box) => box.sonuc === "Açık"),
    clean: count((box) => box.hataTurleri.length === 0),
    directional: directional.length,
    directionAgree: agreeing.length,
    directionShare: share(agreeing.length, directional.length),
    agreeButStopped: agreeing.filter((box) => box.sonuc === "Stop önce kırıldı").length,
    avgWidth: avgWidth === null ? null : Math.round(avgWidth),
    distributions: [
      { title: "Site doğru mu?", rows: counts(boxes, SITE_DOGRU, (box) => box.siteDogruMu) },
      { title: "Sonuç", rows: counts(boxes, SONUC, (box) => box.sonuc) },
      { title: "Site etiketi", rows: counts(boxes, SITE_ETIKETI, (box) => box.siteEtiketi) },
      { title: "Süpürme zamanı", rows: counts(boxes, SUPURME, (box) => box.supurme) },
      { title: "Claude’un okuması", rows: counts(boxes, BENIM_OKUMAM, (box) => box.benimOkumam) }
    ],
    byLabel: SITE_ETIKETI.map((label) => {
      const group = boxes.filter((box) => box.siteEtiketi === label);
      return {
        label,
        n: group.length,
        target: group.filter((box) => box.sonuc === "Hedefe ulaştı").length,
        stop: group.filter((box) => box.sonuc === "Stop önce kırıldı").length,
        open: group.filter((box) => box.sonuc === "Açık").length
      };
    }),
    bySweep: SUPURME.map((label) => scoreRow(label, boxes.filter((box) => box.supurme === label))),
    labelVsRead: SITE_ETIKETI.flatMap((label) => BENIM_OKUMAM.map((read) => ({
      label,
      read,
      count: boxes.filter((box) => box.siteEtiketi === label && box.benimOkumam === read).length,
      agrees: (label === "long" && read === "Bullish CRT") || (label === "short" && read === "Bearish CRT")
    }))),
    errors: HATA_TURLERI
      .map((label) => {
        const n = boxes.filter((box) => box.hataTurleri.includes(label)).length;
        return { label, count: n, share: share(n, total) };
      })
      .sort((a, b) => b.count - a.count),
    byDay,
    byHour: [...groupBy(boxes, (box) => box.mumSaati).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([hour, group]) => scoreRow(hour, group)),
    byWeekday,
    widthByResult: SONUC.map((label) => {
      const values = boxes.filter((box) => box.sonuc === label && box.genislik !== null).map((box) => box.genislik as number);
      const avg = mean(values);
      return {
        label,
        n: values.length,
        avg: avg === null ? null : Math.round(avg),
        min: values.length ? Math.min(...values) : null,
        max: values.length ? Math.max(...values) : null
      };
    }),
    bySymbol: [...groupBy(boxes, (box) => box.sembol || null).entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([symbol, group]) => ({
        symbol,
        n: group.length,
        score: scoreOf(group),
        wrong: group.filter((box) => box.siteDogruMu === "Hatalı").length,
        targetShare: share(group.filter((box) => box.sonuc === "Hedefe ulaştı").length, group.length)
      })),
    misses: boxes.filter((box) => box.siteDogruMu && box.siteDogruMu !== "Doğru").reverse()
  };
}
