import { describe, expect, it } from "vitest";
import { deriveBox, filterBoxes, rowFromNotionPage, summarizeCrtReport } from "../lib/crtReport/crtReport";
import { fetchCrtReportRows } from "../../server/crtReport";
import pages from "./fixtures/crtReportPages.json";

// 18 BYBIT BTCUSDT boxes (Nov 21 – Dec 3, 2026) as the Notion API returns them.
const rows = pages.map(rowFromNotionPage);

describe("CRT site report (Notion → Geçmiş → Site raporu)", () => {
  it("reads a Notion page into a row", () => {
    const row = rows.find((item) => item.kutu === "#7");
    expect(row).toMatchObject({ sembol: "BTCUSDT", siteEtiketi: "long", siteDogruMu: "Hatalı", rangeHigh: 61667.7, rangeLow: 59405.9 });
    expect(row?.hataTurleri).toEqual(["Gecikmeli süpürme", "Stop kontrolü yok"]); // old fixture labels, read as-is
    expect(rowFromNotionPage({}).kutu).toBe("");
  });

  it("derives candle time, score and width in UTC", () => {
    const box = deriveBox(rows.find((item) => item.kutu === "#7")!);
    expect(box).toMatchObject({ tarih: "2026-11-24", mum: "24 Kas 00:00", mumSaati: "00:00", gun: "Sal", gunSirasi: 1, puan: 0, genislik: 2261.8 });
  });

  it("summarizes the 18 boxes; tükendi boxes are not scored", () => {
    const summary = summarizeCrtReport(filterBoxes(rows));
    // Direction accuracy is separate from the trade result: 8 boxes gave a direction, all 8 read the same way, 5 of them stopped out.
    expect([summary.directional, summary.directionAgree, summary.directionShare, summary.agreeButStopped]).toEqual([8, 8, 100, 5]);
    // Fixture grades are the old ones; only the 8 long/short boxes count: (100+100+50+0×5)/8.
    expect(summary).toMatchObject({ total: 18, scored: 8, score: 31.3, correct: 6, partial: 1, wrong: 11, target: 7, stop: 11, clean: 5, avgWidth: 1387 });
    // Stop-outs and a late C2 are no longer detection errors.
    expect(summary.errors[0]).toMatchObject({ label: "Çelişen kutu", count: 2 });
    expect(summary.misses).toHaveLength(6);
    expect(summary.byDay.reduce((sum, day) => sum + day.n, 0)).toBe(18);
  });

  it("reads the detailed check: entry, rules, R and why it won or lost", () => {
    const page = (kutu: string, giris: string, r: number | null, neden: string[], uymayan: string[], sonuc: string) => ({ properties: {
      Kutu: { title: [{ plain_text: kutu }] },
      "Site etiketi": { select: { name: "short" } },
      "Site doğru mu": { select: { name: "Doğru" } },
      Sonuç: { select: { name: sonuc } },
      Giriş: { select: { name: giris } },
      "OpenMarket CRT": { select: { name: "Var" } },
      "Uyan kurallar": { multi_select: [{ name: "Key level" }] },
      "Uymayan kurallar": { multi_select: uymayan.map((name) => ({ name })) },
      R: { number: r },
      Neden: { multi_select: neden.map((name) => ({ name })) },
      "Range mumu": { date: { start: `2026-12-0${kutu.length}` } }
    } });
    const boxes = filterBoxes([
      page("a", "Doldu", 2.5, ["T2 DOL alındı"], [], "Hedefe ulaştı"),
      page("bb", "Doldu", -1, ["Stop: key level tutmadı"], ["HTF yönü"], "Stop önce kırıldı"),
      page("ccc", "Dolmadı", null, ["Giriş dolmadı"], ["C3 açılış tarafı"], "Hedefe ulaştı"),
      page("dddd", "Doldu", -0.4, ["Hâlâ açık"], [], "Açık"),
      page("eeeee", "Dolmadı", null, ["Giriş dolmadı"], [], "Açık")
    ].map(rowFromNotionPage));
    const summary = summarizeCrtReport(boxes);
    expect(summary.trades).toMatchObject({ filled: 3, closed: 2, wins: 1, losses: 1, totalR: 1.1, notFilled: 2 });
    expect(summary.running.map((box) => box.kutu)).toEqual(["dddd"]);
    expect(summary.byReason.map((row) => [row.label, row.count, row.totalR]).slice(0, 2)).toEqual([["T2 DOL alındı", 1, 2.5], ["Stop: key level tutmadı", 1, -1]]);
    expect(summary.rules.find((row) => row.label === "HTF yönü")).toMatchObject({ ok: 0, failed: 1, failedStopped: 1 });
    expect(summary.rules.find((row) => row.label === "Key level")).toMatchObject({ ok: 5, failed: 0 });
    expect(summary.openMarket.find((row) => row.label === "Var")?.count).toBe(5);
    expect(summary.all.map((box) => box.kutu)).toEqual(["eeeee", "dddd", "ccc", "bb", "a"]);
  });

  it("filters by symbol and date", () => {
    expect(filterBoxes(rows, { sembol: "EUR/USD" })).toHaveLength(0);
    const window = filterBoxes(rows, { bas: "2026-11-24", bit: "2026-11-24" });
    expect(window.length).toBeGreaterThan(0);
    expect(window.every((box) => box.tarih === "2026-11-24")).toBe(true);
    expect(summarizeCrtReport([]).score).toBeNull();
  });

  it("pages through the Notion query with the token on the server", async () => {
    const calls: Array<{ url: string; auth: string; body: string }> = [];
    const fetchImpl = async (url: string, init: { headers: Record<string, string>; body: string }) => {
      calls.push({ url, auth: init.headers.authorization, body: init.body });
      const first = calls.length === 1;
      return { ok: true, status: 200, json: async () => ({ results: first ? pages.slice(0, 10) : pages.slice(10), has_more: first, next_cursor: first ? "c2" : null }) };
    };
    const result = await fetchCrtReportRows("secret", "ds-1", fetchImpl);
    expect(result).toHaveLength(18);
    expect(calls).toHaveLength(2);
    expect(calls[0].url).toBe("https://api.notion.com/v1/data_sources/ds-1/query");
    expect(calls[0].auth).toBe("Bearer secret");
    expect(JSON.parse(calls[1].body).start_cursor).toBe("c2");
  });

  it("fails loudly when Notion refuses", async () => {
    const fetchImpl = async () => ({ ok: false, status: 401, json: async () => ({}) });
    await expect(fetchCrtReportRows("bad", "ds-1", fetchImpl)).rejects.toThrow("Notion 401");
  });
});
