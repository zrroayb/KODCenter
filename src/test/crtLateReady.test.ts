// A trade is taken when its entry candle closes, or not at all (2026-12-28): a setup whose HTF direction only
// appears after that candle must not become READY at the old entry price.
import { describe, expect, it } from "vitest";
import { crtStrategy } from "../lib/strategies/crt/crt.strategy";
import { auditShortScenario } from "./crtAuditScenario";

const HOUR = 60 * 60 * 1000;
const quiet: [number, number, number, number] = [99.6, 99.7, 99.4, 99.5];

// The retest candle is C3's first 15m candle; four quiet candles follow. The daily C2 closed `hours` after C3 opened.
function scan(hours: number, settings: Record<string, string> = {}) {
  const { context, c3Open } = auditShortScenario({ after: [quiet, quiet, quiet, quiet] });
  const daily = [...context.timeframes.daily];
  daily[daily.length - 1] = { ...daily[daily.length - 1], time: c3Open + hours * HOUR };
  return crtStrategy.scan({
    context: { ...context, timeframes: { ...context.timeframes, daily } },
    settings: { ...crtStrategy.defaultSettings, useExecutionCosts: false, c3Open: "off", htfDirection: "dwm-crt", ...settings }
  }).signals.find((item) => item.direction === "short" && item.crtAnchor?.rangeTf === "4h")!;
}

describe("late READY", () => {
  it("direction known at the entry: still READY on later scans (an alert late because the server was down)", () => {
    expect(scan(0).stage).toBe("ready");
  });

  it("direction known only an hour after the entry: missed, never READY, not an open trade", () => {
    expect(scan(1, { lateReady: "allow" }).stage).toBe("ready");
    const signal = scan(1);
    expect(signal.stage).toBe("missed");
    expect(signal.outcome.status).toBe("missed");
    expect(signal.governance.blockers.join(" ")).toContain("Giriş mumu kapandığında kurallar tamam değildi");
  });
});
