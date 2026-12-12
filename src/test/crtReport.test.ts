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
    expect(row?.hataTurleri).toEqual(["Gecikmeli süpürme", "Stop kontrolü yok"]);
    expect(rowFromNotionPage({}).kutu).toBe("");
  });

  it("derives candle time, score and width in UTC", () => {
    const box = deriveBox(rows.find((item) => item.kutu === "#7")!);
    expect(box).toMatchObject({ tarih: "2026-11-24", mum: "24 Kas 00:00", mumSaati: "00:00", gun: "Sal", gunSirasi: 1, puan: 0, genislik: 2261.8 });
  });

  it("summarizes the 18 boxes the way the Claude dashboard did", () => {
    const summary = summarizeCrtReport(filterBoxes(rows));
    // Direction accuracy is separate from the trade result: 8 boxes gave a direction, all 8 read the same way, 5 of them stopped out.
    expect([summary.directional, summary.directionAgree, summary.directionShare, summary.agreeButStopped]).toEqual([8, 8, 100, 5]);
    expect(summary).toMatchObject({ total: 18, score: 36.1, correct: 6, partial: 1, wrong: 11, wrongShare: 61.1, target: 7, targetShare: 38.9, stop: 11, stopShare: 61.1, clean: 5, avgWidth: 1387 });
    expect(summary.errors.slice(0, 3).map((row) => [row.label, row.count])).toEqual([["Stop kontrolü yok", 11], ["Gecikmeli süpürme", 5], ["Çelişen kutu", 2]]);
    expect(summary.misses).toHaveLength(12);
    expect(summary.byDay.reduce((sum, day) => sum + day.n, 0)).toBe(18);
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
