import { MARKET_SYMBOLS } from "../ict/symbolSpec";
import type { UserRules } from "./userRules";
import { MIN_VISIBLE_SIGNAL_SCORE } from "./scorePolicy";

export const defaultRules: UserRules = {
  stopProfile: "normal",
  useExecutionCosts: true,
  slippageStress: "normal",
  minimumRR: 1.5,
  crtExitMinimumRR: 1,
  minimumScore: MIN_VISIBLE_SIGNAL_SCORE,
  maxDailyRiskPct: 3,
  accountSize: 10_000,
  riskPerTradePct: 1,
  maxTradesPerDay: 3,
  avoidNews: false,
  allowedSymbols: MARKET_SYMBOLS,
  knownSymbols: MARKET_SYMBOLS,
  maxSignalsPerScan: 18
};
