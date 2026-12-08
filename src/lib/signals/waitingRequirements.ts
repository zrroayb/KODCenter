import type { TradingSignal } from "../ict/types";
import { formatR } from "../ict/format";
import { signalConfirmTimeframe } from "../charts/selectedSignal";
import { signalHardInvalidReason } from "./signalClassification";
import { closeConfirmationRequirement, entryRetestRequirement } from "./waitingGuidance";

// What a setup still needs before it can be traded, in plain words (max 3 items).
function simpleDirectionText(signal: TradingSignal) {
  return signal.direction === "long" ? "yukarı" : "aşağı";
}

function simpleSweepText(signal: TradingSignal) {
  const rangeTf = (signal.crtAnchor?.rangeTf ?? "4h").toUpperCase();
  return signal.direction === "long"
    ? `${rangeTf} CRT low fitille alınsın, C2 mumu range içinde kapansın (sadece Candle 3 işlenir).`
    : `${rangeTf} CRT high fitille alınsın, C2 mumu range içinde kapansın (sadece Candle 3 işlenir).`;
}

export function waitingRequirements(signal: TradingSignal): string[] {
  return waitingRequirementsForMinimumRR(signal, 1.5);
}

export function waitingRequirementsForMinimumRR(signal: TradingSignal, minimumRR: number): string[] {
  if (signal.stage === "ready") return ["Plan hazır: giriş, stop ve hedef belli."];
  if (signal.stage === "invalidated") return ["Bu fikir bozuldu. Kovalamadan yeni setup bekle."];
  if (signal.stage === "missed") {
    const entryMissed = signal.plan.planWarnings.find((warning) => warning.includes("Entry kaçtı"));
    return [entryMissed ?? "Fiyat hedefe gitmiş veya entry kaçmış. Geç kalındı, yeni giriş bekle."];
  }
  const hardInvalid = signalHardInvalidReason(signal);
  if (hardInvalid) return [hardInvalid];
  const confTf = signalConfirmTimeframe(signal);
  const needs: string[] = [];
  const closeRequirement = closeConfirmationRequirement(signal);
  const retestRequirement = entryRetestRequirement(signal);
  const passedLabels = new Set(signal.decisionSummary.checklist.filter((item) => item.status === "pass").map((item) => item.label));
  if (!passedLabels.has("Manipulation")) {
    needs.push(simpleSweepText(signal));
  }
  if (!signal.plan.entryModel.cisdConfirmed) {
    needs.push(closeRequirement
      ? `${closeRequirement.label} kapanmalı. ${closeRequirement.reason}`
      : `${confTf} mum ${simpleDirectionText(signal)} tarafa iç yapıyı kırarak kapanmalı.`);
  }
  if (signal.plan.entryModel.cisdConfirmed && signal.plan.entryStatus !== "confirmed") {
    needs.push(retestRequirement ?? "Dağılım kapanışı onaylansın; sonra giriş planı aktif olsun.");
  }
  // The plan carries the RR its own strategy gates with (CRT: EQ exit RR).
  minimumRR = signal.plan.minimumRR ?? minimumRR;
  if (signal.plan.executionCosts.stress !== "off" && signal.plan.grossRR >= minimumRR && signal.plan.rr < minimumRR) {
    needs.push(`Spread/slippage fazla. Kağıt üstünde ${formatR(signal.plan.grossRR)}, gerçek hesapta ${formatR(signal.plan.rr)}.`);
  }
  if (signal.plan.rr < minimumRR) {
    needs.push(`Kazanç mesafesi yetmiyor. En az ${formatR(minimumRR)} lazım, şu an ${formatR(signal.plan.rr)}.`);
  }
  if (signal.actionWindow.status === "expired" || signal.actionWindow.status === "inactive") {
    needs.push(signal.actionWindow.summary);
  }
  for (const blocker of signal.governance.blockers) {
    if (blocker.includes("Manipulation") || blocker.includes("ChoCH") || blocker.includes("RR minimum")) continue;
    needs.push(blocker);
  }
  return Array.from(new Set(needs)).slice(0, 3);
}
