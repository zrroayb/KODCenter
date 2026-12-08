import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SignalsView } from "../components/SignalsView";
import type { TelegramAlertRecord } from "../lib/telegram/alertPayload";

describe("signals screen Telegram history", () => {
  it("keeps a previously sent XAUUSD SHORT visible with its latest status", () => {
    const alert: TelegramAlertRecord = {
      dedupeKey: "xau-short",
      signalId: "xau-short-signal",
      symbol: "XAUUSD",
      direction: "short",
      grade: "A",
      score: 84,
      sentAt: Date.now(),
      createdAt: Date.now(),
      entry: 2400,
      stopLoss: 2410,
      targets: [2380, 2360],
      rr: 2,
      reasons: ["CRT sırası tamam"],
      alertKind: "ready",
      currentStage: "missed"
    };
    const html = renderToStaticMarkup(
      <SignalsView
        markets={[]}
        signals={[]}
        earlySignals={[]}
        inactiveSignals={[]}
        rejectedSetups={[]}
        telegramAlerts={[alert]}
        dataHealth={{ status: "ok", source: "yahoo-live", feedMode: "synthetic-bid-ask", loadedAt: Date.now(), rows: [], issues: [] } as never}
        dataSource="yahoo-live"
        dataLoading={false}
        dataErrors={[]}
        minimumRR={1}
        onOpenSignal={vi.fn()}
        onOpenSymbol={vi.fn()}
        onOpenAlert={vi.fn()}
      />
    );

    expect(html).toContain("Telegram alarmları");
    expect(html).toContain("XAUUSD");
    expect(html).toContain("SHORT");
    expect(html).toContain("Giriş 2,400");
    expect(html).toContain("giriş penceresi kapandı");
  });
});
