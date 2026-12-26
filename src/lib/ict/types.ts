export type Timeframe = "1M" | "1w" | "1d" | "4h" | "1h" | "15m" | "5m";
export type ICTBias = "bullish" | "bearish" | "neutral";
export type TradeDirection = "long" | "short";
export type SignalStage = "watch" | "ready" | "invalidated" | "missed";
export type QualityGrade = "A+" | "A" | "B" | "C" | "D";

export type MarketSymbol =
  | "XAUUSD"
  | "NAS100"
  | "EURUSD"
  | "GBPUSD"
  | "USDJPY"
  | "AUDUSD"
  | "USDCHF"
  | "BTCUSD"
  | "ETHUSD"
  | "XRPUSD"
  | "BNBUSD"
  | "SOLUSD"
  | "ZECUSD"
  | "LTCUSD"
  | "HYPEUSD"
  | "VVVUSD"
  // SMT-only data (CRT Secrets SMT pairs, 2026-12-07): never scanned or traded.
  | "DXY"
  | "XAGUSD"
  | "ES"
  | "YM";

export type Ohlc = {
  open: number;
  high: number;
  low: number;
  close: number;
};

export type Candle = {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  closed?: boolean;
  mid?: Ohlc;
  bid?: Ohlc;
  ask?: Ohlc;
  priceComponent?: "mid" | "bid" | "ask";
  feed?: "broker-bid-ask" | "synthetic-bid-ask" | "mid-only" | "demo";
};

export type DealingRange = {
  high: number;
  low: number;
  midpoint: number;
  source: string;
  // Candle 1's open (CRT ranges only) — Romeo's T2A target, measured via t2Target: "c1-open".
  open?: number;
};

// Yapı temelli HTF bias okuması (structuralBias.ts üretir, UI/context tüketir).
export type StructuralBiasRead = {
  bias: ICTBias;
  pattern: "uptrend" | "downtrend" | "expanding" | "contracting" | "unclear";
  confidence: "strong" | "moderate" | "weak";
  protectedHigh?: number;
  protectedLow?: number;
  lastEvent?: { kind: "bos" | "choch"; direction: TradeDirection; level: number; candleIndex: number };
  reasons: string[];
};

export type CrtBiasKind = "bullish-continuation" | "bearish-continuation" | "bullish-reversal" | "bearish-reversal" | "neutral";

export type CrtBiasContext = {
  timeframe: Extract<Timeframe, "1M" | "1w" | "1d" | "4h" | "1h">;
  kind: CrtBiasKind;
  direction: TradeDirection | "neutral";
  drawLevel: number;
  drawSide: "buy-side" | "sell-side" | "none";
  rangeHigh: number;
  rangeLow: number;
  midpoint: number;
  previousHigh?: number;
  previousLow?: number;
  currentHigh?: number;
  currentLow?: number;
  strength: "strong" | "moderate" | "weak";
  summary: string;
};

export type CrtPoi = {
  type: "fvg" | "ob" | "breaker" | "ote";
  direction: TradeDirection;
  low: number;
  high: number;
  midpoint: number;
  candleIndex?: number;
  mitigated: boolean;
  label: string;
};

export type CrtContext = {
  rangeTimeframe: Extract<Timeframe, "1M" | "1w" | "1d" | "4h">;
  activeRange: DealingRange;
  selectedBias: CrtBiasContext;
  macroBiases: CrtBiasContext[];
  validPullback: boolean;
  pullbackSummary: string;
  pois: CrtPoi[];
};

export type PremiumDiscountContext = {
  zone: "premium" | "discount" | "equilibrium";
  positionPct: number;
  midpoint: number;
};

export type Killzone = {
  name: "Asia" | "London" | "New York AM" | "London Close" | "Outside";
  active: boolean;
  startHourUtc: number;
  endHourUtc: number;
};

export type LiquidityPool = {
  id: string;
  side: "buy-side" | "sell-side";
  level: number;
  label: string;
  strength: "weak" | "moderate" | "strong";
};

export type LiquidityObjectiveKind = "PDH" | "PDL" | "PWH" | "PWL" | "PMH" | "PML" | "DRH" | "DRL" | "EQH" | "EQL";

export type LiquidityObjective = {
  id: string;
  kind: LiquidityObjectiveKind;
  side: "buy-side" | "sell-side";
  level: number;
  label: string;
  timeframe: Timeframe;
  source: string;
  strength: "weak" | "moderate" | "strong";
};

export type Sweep = {
  side: "buy-side" | "sell-side";
  level: number;
  candleIndex: number;
  reclaimed: boolean;
};

export type SwingPoint = {
  side: "high" | "low";
  level: number;
  candleIndex: number;
  strength: "minor" | "major";
};

export type JudasSwing = {
  direction: TradeDirection;
  session: string;
  sweepLevel: number;
};

export type Displacement = {
  direction: TradeDirection;
  candleIndex: number;
  bodyRatio: number;
  rangeAtr: number;
};

export type MarketStructureShift = {
  direction: TradeDirection;
  level: number;
  candleIndex: number;
  kind?: "bos" | "choch" | "mss";
  brokenIndex?: number;
};

export type FairValueGap = {
  direction: TradeDirection;
  low: number;
  high: number;
  midpoint: number;
  candleIndex: number;
  mitigated: boolean;
  mitigatedIndex?: number;
};

export type OrderBlock = {
  direction: TradeDirection;
  low: number;
  high: number;
  midpoint: number;
  candleIndex: number;
  mitigated: boolean;
  mitigatedIndex?: number;
  volumeScore: number;
  strengthPct: number;
};

export type RetracementContext = {
  direction: "bullish" | "bearish" | "neutral";
  currentPct: number;
  deepestPct: number;
  swingHigh?: number;
  swingLow?: number;
  summary: string;
};

export type SmtDivergence = {
  partner: MarketSymbol;
  direction: TradeDirection;
  side: "buy-side" | "sell-side";
  candleIndex: number;
  time: number;
  localLevel: number;
  partnerLevel: number;
  localExtreme: number;
  partnerExtreme: number;
  note: string;
};

export type VolatilityContext = {
  atr: number;
  averageRange: number;
};

export type MarketRegimeType = "trend" | "range" | "chop" | "news-expansion" | "post-sweep-continuation";

export type MarketRegimeContext = {
  type: MarketRegimeType;
  tradeability: "good" | "caution" | "blocked";
  scoreImpact: number;
  efficiency: number;
  volatilityRatio: number;
  rangePosition: "upper" | "middle" | "lower";
  summary: string;
  warnings: string[];
};

export type EventRiskLevel = "clear" | "watch" | "high";

export type EventRiskContext = {
  level: EventRiskLevel;
  noTrade: boolean;
  activeEvents: string[];
  upcomingEvents: string[];
  minutesToNext?: number;
  summary: string;
  warnings: string[];
};

export type DataConfidenceGrade = "A" | "B" | "C" | "D";

export type DataConfidenceContext = {
  score: number;
  grade: DataConfidenceGrade;
  stale: boolean;
  source: "broker-bid-ask" | "synthetic-bid-ask" | "mid-only" | "demo";
  summary: string;
  warnings: string[];
};

export type StopSource = "sweep" | "fvg" | "swing" | "manipulation" | "volatility-floor";
export type TargetSource = "dealing-range" | "liquidity" | "crt-dol" | "equilibrium" | "projection";
export type ExecutionCostStress = "off" | "normal" | "high";
export type EntrySource = "fvg-retest" | "ifvg-retest" | "mss-close" | "choch-close" | "poi-retest" | "turtle-soup-open" | "fallback-close";
export type EntryStatus = "confirmed" | "pending" | "fallback";

export type MarketContext = {
  symbol: MarketSymbol;
  timeframes: {
    monthly: Candle[];
    weekly: Candle[];
    daily: Candle[];
    h4: Candle[];
    h1: Candle[];
    m15: Candle[];
    m5: Candle[];
  };
  bias: {
    monthly: ICTBias;
    weekly: ICTBias;
    daily: ICTBias;
    h4: ICTBias;
    h1: ICTBias;
  };
  // Aynı okumanın gerekçeli hali: desen, güven, korunan seviye (Master §3/§6 kanıtı).
  biasDetail: {
    monthly: StructuralBiasRead;
    weekly: StructuralBiasRead;
    daily: StructuralBiasRead;
    h4: StructuralBiasRead;
    h1: StructuralBiasRead;
  };
  dealingRange: DealingRange;
  premiumDiscount: PremiumDiscountContext;
  killzones: Killzone[];
  liquidityPools: LiquidityPool[];
  liquidityObjectives: LiquidityObjective[];
  sweeps: Sweep[];
  swingPoints: SwingPoint[];
  judasSwings: JudasSwing[];
  displacements: Displacement[];
  marketStructureShifts: MarketStructureShift[];
  fairValueGaps: FairValueGap[];
  orderBlocks: OrderBlock[];
  retracement: RetracementContext;
  smtDivergences: SmtDivergence[];
  volatility: VolatilityContext;
  regime: MarketRegimeContext;
  eventRisk: EventRiskContext;
  dataConfidence: DataConfidenceContext;
  dataFeed: {
    source: "broker-bid-ask" | "synthetic-bid-ask" | "mid-only" | "demo";
    executionPrice: "bid-ask" | "mid";
    note: string;
  };
  crt: CrtContext;
};

export type TradePlan = {
  entry: number;
  entrySource: EntrySource;
  entryStatus: EntryStatus;
  entryModel: {
    source: EntrySource;
    status: EntryStatus;
    level: number;
    retested: boolean;
    cisdConfirmed: boolean;
    fairValueGap?: FairValueGap;
    warnings: string[];
  };
  stopLoss: number;
  targets: number[];
  invalidation: number;
  // CRT (2026-12-07): net RR to DOL/TP2 — T2, where the second half of the position closes (the
  // first half closes at EQ/T1 and the rest keeps the original stop (2026-12-16), exitModel
  // "eq-partial-be"). Headline + READY gate.
  rr: number;
  grossRR: number;
  // CRT: net RR to EQ — T1, where half the position closes.
  managementRR?: number;
  // CRT: same EQ (T1) net RR, kept for existing consumers.
  extensionRR?: number;
  // The minimum `rr` the producing strategy gated READY with (UI/rules compare against it).
  minimumRR?: number;
  riskDistance: number;
  stopSource: StopSource;
  stopBuffer: number;
  targetSource: TargetSource;
  executionCosts: {
    stress: ExecutionCostStress;
    spread: number;
    slippage: number;
    commission: number;
    total: number;
    grossReward: number;
    netReward: number;
    riskAfterCosts: number;
  };
  planWarnings: string[];
};

export type DecisionChecklistItem = {
  label: string;
  status: "pass" | "fail" | "neutral";
  explanation: string;
};

export type DecisionSummary = {
  shortSummary: string;
  fullReasoning: string;
  checklist: DecisionChecklistItem[];
  warnings: string[];
  invalidation: string[];
  confidence: number;
};

export type SignalEvidenceItem = {
  id: string;
  label: string;
  status: DecisionChecklistItem["status"] | "warning";
  detail: string;
  timeframe?: Timeframe;
  candleIndex?: number;
  time?: number;
  price?: number;
  metadata?: Record<string, string | number | boolean | undefined>;
};

// CRT exit (2026-12-07): "tp1" = T1 taken (half closed at EQ) and the rest closed at break-even
// before DOL; "tp2" = the rest reached DOL. "breakeven" = the old dol-be scratch (~0R: everything
// ran to DOL, stop at entry after EQ) — kept for old journal entries and the dol-be variant.
export type SignalOutcomeStatus = "not-triggered" | "open" | "tp1" | "tp2" | "stopped" | "breakeven" | "missed";

export type SignalOutcome = {
  status: SignalOutcomeStatus;
  entryTouched: boolean;
  entryCandleIndex?: number;
  exitCandleIndex?: number;
  maxFavorableR: number;
  maxAdverseR: number;
  candlesTracked: number;
  summary: string;
  // CRT exit model: EQ (T1) reached after the fill, half the position closed (Telegram "T1: %50 kâr al").
  t1Taken?: boolean;
};

export type SignalGovernance = {
  status: "allow" | "caution" | "block";
  scoreImpact: number;
  blockers: string[];
  warnings: string[];
  checklist: DecisionChecklistItem[];
  summary: string;
};

export type SignalActionWindow = {
  status: "valid" | "waiting" | "expired" | "inactive";
  candlesRemaining: number;
  validUntil?: number;
  summary: string;
};

export type TradingSignal = {
  id: string;
  strategyId: string;
  symbol: MarketSymbol;
  direction: TradeDirection;
  stage: SignalStage;
  grade: QualityGrade;
  score: number;
  createdAt: number;
  timeframe: Timeframe;
  plan: TradePlan;
  context: MarketContext;
  decisionSummary: DecisionSummary;
  evidence: SignalEvidenceItem[];
  riskWarnings: string[];
  outcome: SignalOutcome;
  governance: SignalGovernance;
  actionWindow: SignalActionWindow;
  crtAnchor?: CrtAnchorInfo;
  // Sinyal yönü HTF (daily) yapısal trendine karşı mı. CRT reversal doğası gereği sık sık trende
  // karşıdır; bunu işaretleyip radarda öne çıkmasını kısarız (2026-07-27 denetimi: yön tahtası ile
  // CRT çoğu sembolde ters düşüyordu ve continuation seyrek olduğu için tahta "hep fade" görünüyordu).
  counterTrend?: boolean;
  // Sembolde aynı anda zıt yönlü canlı raid'ler var — yön yok, chop. Bu sinyaller tradeable değil;
  // en dibe sıralanır ve UI'da tek "chop, dur" satırına indirgenir.
  chopConflict?: boolean;
  // READY kilidi (readyHold): motor bu taramada READY demedi ama somut bir bozulma da yok (en fazla 30 dk).
  // UI bunu "kilitli" rozetiyle belirgin gösterir; alert'e etkisi yok.
  readyHoldExpiresAt?: number;
};

export type CrtAnchorInfo = {
  rangeTf: Timeframe;
  confirmTf: Timeframe;
  raidActive: boolean;
  raidClosed: boolean;
  rangeHigh: number;
  rangeLow: number;
  origin?: "standard";
  setupPhase?: "context" | "raid" | "model" | "ready";
  // Master §6 tam lifecycle zinciri (10 durum); setupPhase sıralama için kalan kaba özettir.
  lifecycleState?: "CANDIDATE" | "ACTIVE_RANGE" | "SIDE_SWEPT" | "RETURNED_INSIDE" | "CONFIRMATION_PENDING" | "CONFIRMED" | "TARGETING_MIDPOINT" | "TARGETING_OPPOSITE_EXTREME" | "INVALIDATED" | "COMPLETED";
  crtState?: CrtState;
  // Open trade: opposing SMT + opposing MSS after the fill (CRT Secrets: target cancelled). Warning only.
  exitWarning?: string;
  // "CRT formed" heads-up (2026-12-10, owner: "key level'da CRT varsa haber ver"): Candle 2 closed back
  // inside, the sweep sits at a key level, the HTF direction agrees and Candle 3 is live (not past
  // C2's extreme, EQ not taken). candle3Start = C3's open time. Notification only, not a gate.
  crtFormed?: boolean;
  candle3Start?: number;
  referenceCandleScore?: number;
  referenceCandleGrade?: string;
  turtleSoup?: boolean;
};

// Master §6: the CRT setup lifecycle, not a boolean.
export type CrtState =
  | "CANDIDATE"
  | "ACTIVE_RANGE"
  | "SIDE_SWEPT"
  | "RETURNED_INSIDE"
  | "CONFIRMATION_PENDING"
  | "CONFIRMED"
  | "TARGETING_MIDPOINT"
  | "TARGETING_OPPOSITE_EXTREME"
  | "INVALIDATED"
  | "COMPLETED";
