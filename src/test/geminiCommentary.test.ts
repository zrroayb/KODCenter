import { describe, expect, it, vi } from "vitest";
import { buildGeminiTradeCommentaryPayload, fetchGeminiTradeCommentary } from "../lib/gemini/tradeCommentary";
import { tradeCommentaryViolation } from "../lib/gemini/commentaryGuard";
import { createCrtSignal } from "./strategyFixtures";

async function signalFixture() {
  return createCrtSignal();
}

describe("Gemini trade commentary", () => {
  it("sends a chart mentor context with candles, levels and decision line", async () => {
    const payload = buildGeminiTradeCommentaryPayload(await signalFixture());

    expect(payload.chart.timeframe).toBe("15m");
    expect(payload.chart.decisionLine).toBeTruthy();
    expect(payload.chart.keyLevels.map((level) => level.label)).toEqual(expect.arrayContaining(["ENTRY", "STOP", "T1 EQ", "T2 DOL", "CRT HIGH", "CRT MID", "CRT LOW", "SWEEP", "ChoCH / Just", "POI BOX"]));
    expect(payload.chart.recentCandles.length).toBeGreaterThan(0);
    expect(payload.chart.recentCandles.some((candle) => candle.role?.includes("liquidity sweep"))).toBe(true);
    expect(payload.chart.annotations.fairValueGap?.low).toBe(99.8);
    expect(payload.structureAudit.headline).toBeTruthy();
    expect(payload.structureAudit.items.map((item) => item.label)).toContain("Distribution");
  });

  it("does not invent a chart FVG when the selected plan has no gap", async () => {
    const crt = await signalFixture();
    // Same CRT plan without a selected gap: no FVG evidence, entry model without a gap.
    const signal = {
      ...crt,
      evidence: crt.evidence.filter((item) => item.id !== "fvg" && item.id !== "poi"),
      plan: { ...crt.plan, entryModel: { ...crt.plan.entryModel, fairValueGap: undefined } }
    };
    const payload = buildGeminiTradeCommentaryPayload(signal);

    expect(payload.entryModel.fairValueGap).toBeUndefined();
    expect(payload.chart.annotations.fairValueGap).toBeUndefined();
    expect(payload.chart.keyLevels.map((level) => level.label)).not.toContain("FVG BOX");
    expect(payload.structureAudit.items.find((item) => item.label === "POI")?.detail).toContain("zone varmış gibi konuşma");
  });

  it("falls back to a local commentary when Gemini times out", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "error", error: "Gemini upstream timeout" }), {
        status: 502,
        headers: { "content-type": "application/json" }
      })
    );

    const result = await fetchGeminiTradeCommentary(await signalFixture());

    expect(result.status).toBe("fallback");
    expect(result.reason).toContain("Gemini upstream timeout");
    expect(result.commentary).toContain("Karar:");
    fetchSpy.mockRestore();
  });

  it("falls back to a local commentary when the request itself fails", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));

    const result = await fetchGeminiTradeCommentary(await signalFixture());

    expect(result.status).toBe("fallback");
    expect(result.reason).toContain("network down");
    expect(result.commentary).toContain("Risk:");
    fetchSpy.mockRestore();
  });

  it("rejects commentary that contradicts the stage or the two-part exit (T1 EQ %50 + T2 DOL)", () => {
    const body = (karar: string, beklenen = "Beklenen: Entry 100; T1 EQ 101'de %50 kâr al, kalan stop BE; T2 DOL 103.") =>
      [`Karar: ${karar}`, "Neden: x", beklenen, "Risk: 1.2R"].join("\n");
    expect(tradeCommentaryViolation(body("Plan hazır; disiplinle uygula."), "ready")).toBeUndefined();
    expect(tradeCommentaryViolation(body("Bekle; ChoCH yok."), "ready")).toContain("Plan hazır");
    expect(tradeCommentaryViolation(body("Plan hazır; gir."), "watch")).toContain("Bekle");
    expect(tradeCommentaryViolation(body("Bekle; retest gelsin."), "watch")).toBeUndefined();
    // Romeo T1 (2026-12-07): half at EQ is the rule now; single-exit language is the violation.
    expect(tradeCommentaryViolation(body("Plan hazır.", "Beklenen: EQ'da kısmi al, kalanı DOL'a taşı."), "ready")).toBeUndefined();
    expect(tradeCommentaryViolation(body("Plan hazır.", "Beklenen: pozisyonun tamamı DOL'da kapanır."), "ready")).toContain("tek çıkış");
    expect(tradeCommentaryViolation(body("Plan hazır.", "Beklenen: pozisyonun tamamı EQ 101'de kapanır."), "ready")).toContain("tek çıkış");
    expect(tradeCommentaryViolation("Serbest metin", "ready")).toContain("Karar");
    expect(tradeCommentaryViolation(body("Kovalama yok."), "missed")).toBeUndefined();
  });

  it("replaces a Gemini answer that breaks the contract with the local fallback", async () => {
    const signal = await signalFixture();
    const wrongKarar = signal.stage === "ready" ? "Bekle; emin değilim." : "Plan hazır; gir.";
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ status: "ready", model: "m", commentary: `Karar: ${wrongKarar}\nNeden: x\nBeklenen: y\nRisk: z` }), {
        status: 200,
        headers: { "content-type": "application/json" }
      })
    );

    const result = await fetchGeminiTradeCommentary({ ...signal, id: `${signal.id}-contract` });

    expect(result.status).toBe("fallback");
    expect(result.commentary).not.toMatch(/kısmi/i);
    if (signal.stage === "watch") expect(result.commentary).toMatch(/^Karar: Bekle/);
    if (signal.stage === "ready") expect(result.commentary).toMatch(/^Karar: Plan hazır/);
    fetchSpy.mockRestore();
  });
});
