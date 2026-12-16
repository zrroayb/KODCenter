import type { MarketSymbol } from "../ict/types";

export type UserRules = {
  stopProfile: "aggressive" | "normal" | "conservative";
  useExecutionCosts: boolean;
  slippageStress: "normal" | "high";
  minimumRR: number;
  // CRT: half at EQ (T1), the rest to T2 with the original stop; its READY gate is the T2 net RR.
  crtExitMinimumRR: number;
  minimumScore: number;
  maxDailyRiskPct: number;
  // Account model (was a hard-coded constant): sizing and daily-risk warnings read these.
  accountSize: number;
  riskPerTradePct: number;
  maxTradesPerDay: number;
  avoidNews: boolean;
  allowedSymbols: MarketSymbol[];
  maxSignalsPerScan: number;
};
