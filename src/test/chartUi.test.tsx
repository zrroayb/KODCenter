import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SignalDetail } from "../components/SignalDetail";
import { createCrtSignal } from "./strategyFixtures";

describe("chart trade plan overlay", () => {
  it("shows one-tap journal actions for every selected setup", async () => {
    const signal = await createCrtSignal();
    const markup = renderToStaticMarkup(
      <SignalDetail signal={signal} onClear={() => undefined} onSaveJournal={() => undefined} />
    );

    expect(markup).toContain("Aldım");
    expect(markup).toContain("Almadım");
    expect(markup).toContain("Stop oldu");
    expect(markup).toContain("Not ve sonuç detayı");
  });
});
