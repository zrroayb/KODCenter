import type { MarketSymbol } from "./types";

// Tek sembol tablosu: sembole özgü her sabit burada. Stop buffer, maliyet, sentetik spread,
// nokta değeri, korelasyon kümesi, SMT partnerleri ve Yahoo ticker'ı ayrı dosyalarda
// çoğaltılmaz; yeni sembol = buraya tek satır.
export type SymbolCluster = "dollar-fx" | "metal" | "index" | "crypto" | "other";

export type SymbolSpec = {
  name: string;
  yahoo: string;
  crypto: boolean;
  cluster: SymbolCluster;
  // Sembol yükselince dolar zayıflıyorsa true (EURUSD), tersiyse false (USDJPY).
  usdInverse: boolean;
  // Stop'un yapının ötesine en az ne kadar konacağı (fiyat birimi).
  minBuffer: number;
  // Tahmini işlem maliyeti (fiyat birimi). `spread` aynı zamanda sentetik bid/ask'i kurar.
  spread: number;
  slippage: number;
  commission: number;
  // 1 birimlik pozisyonun 1.0 fiyat hareketindeki USD karşılığı. Brokera göre değişir:
  // `pointValueApprox` true ise boyut "lot" değil yaklaşık "birim" olarak okunmalı.
  pointValue: number;
  pointValueApprox: boolean;
  // CRT Secrets SMT pairs (#6/#8/#9, 2026-12-07): EURUSD–DXY (inverse), EURUSD–GBPUSD, ES–NQ–YM,
  // BTC–ETH, gold–silver. Pairs not in the source were removed. Inverse when usdInverse differs.
  smtPartners: MarketSymbol[];
  // Data for SMT only (DXY, silver, ES, YM): loaded as a partner, never scanned, traded or shown.
  smtOnly?: boolean;
};

export const SYMBOL_SPEC: Record<MarketSymbol, SymbolSpec> = {
  XAUUSD: {
    name: "Gold futures proxy · GC=F", yahoo: "GC=F", crypto: false, cluster: "metal", usdInverse: true,
    minBuffer: 0.8, spread: 0.35, slippage: 0.25, commission: 0.05,
    pointValue: 100, pointValueApprox: true, smtPartners: ["XAGUSD"]
  },
  NAS100: {
    name: "Nasdaq futures proxy · NQ=F", yahoo: "NQ=F", crypto: false, cluster: "index", usdInverse: true,
    minBuffer: 12, spread: 4, slippage: 4, commission: 0,
    pointValue: 1, pointValueApprox: true, smtPartners: ["ES", "YM"]
  },
  EURUSD: {
    name: "Euro Dollar", yahoo: "EURUSD=X", crypto: false, cluster: "dollar-fx", usdInverse: true,
    minBuffer: 0.0002, spread: 0.00008, slippage: 0.00004, commission: 0.00002,
    pointValue: 100_000, pointValueApprox: false, smtPartners: ["DXY", "GBPUSD"]
  },
  GBPUSD: {
    name: "Pound Dollar", yahoo: "GBPUSD=X", crypto: false, cluster: "dollar-fx", usdInverse: true,
    minBuffer: 0.0002, spread: 0.0001, slippage: 0.00005, commission: 0.00002,
    pointValue: 100_000, pointValueApprox: false, smtPartners: ["EURUSD"]
  },
  // Yahoo'nun USD-bazlı pariteler için ticker'ı USD önekini atar ("JPY=X" = USD/JPY).
  // USDJPY P&L'i JPY cinsinden: lot başına ~100k / kur (~145) USD — kura göre kayar.
  USDJPY: {
    name: "Dollar Yen", yahoo: "JPY=X", crypto: false, cluster: "dollar-fx", usdInverse: false,
    minBuffer: 0.03, spread: 0.012, slippage: 0.006, commission: 0.003,
    pointValue: 700, pointValueApprox: true, smtPartners: []
  },
  AUDUSD: {
    name: "Aussie Dollar", yahoo: "AUDUSD=X", crypto: false, cluster: "dollar-fx", usdInverse: true,
    minBuffer: 0.0002, spread: 0.0001, slippage: 0.00005, commission: 0.00002,
    pointValue: 100_000, pointValueApprox: false, smtPartners: []
  },
  USDCHF: {
    name: "Dollar Swiss", yahoo: "CHF=X", crypto: false, cluster: "dollar-fx", usdInverse: false,
    minBuffer: 0.0002, spread: 0.00012, slippage: 0.00006, commission: 0.00002,
    pointValue: 110_000, pointValueApprox: true, smtPartners: []
  },
  BTCUSD: {
    name: "Bitcoin", yahoo: "BTC-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 120, spread: 35, slippage: 60, commission: 15,
    pointValue: 1, pointValueApprox: false, smtPartners: ["ETHUSD"]
  },
  ETHUSD: {
    name: "Ethereum", yahoo: "ETH-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 6, spread: 2, slippage: 3.5, commission: 1,
    pointValue: 1, pointValueApprox: false, smtPartners: ["BTCUSD"]
  },
  XRPUSD: {
    name: "XRP", yahoo: "XRP-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 0.005, spread: 0.002, slippage: 0.003, commission: 0.001,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  BNBUSD: {
    name: "BNB", yahoo: "BNB-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 1.5, spread: 0.5, slippage: 0.9, commission: 0.3,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  SOLUSD: {
    name: "Solana", yahoo: "SOL-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 0.4, spread: 0.09, slippage: 0.16, commission: 0.05,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  // Added 2026-12-26 (owner). Buffer 0.2%, spread 0.08%, slippage 0.13%, commission 0.04% of that day's price,
  // the shares they were tested with. HYPE/VVV: candles from Hyperliquid, no Yahoo ticker.
  ZECUSD: {
    name: "Zcash", yahoo: "ZEC-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 1.6, spread: 0.64, slippage: 1.05, commission: 0.32,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  LTCUSD: {
    name: "Litecoin", yahoo: "LTC-USD", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 0.084, spread: 0.034, slippage: 0.055, commission: 0.017,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  HYPEUSD: {
    name: "Hyperliquid", yahoo: "", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 0.134, spread: 0.054, slippage: 0.087, commission: 0.027,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  VVVUSD: {
    name: "Venice", yahoo: "", crypto: true, cluster: "crypto", usdInverse: true,
    minBuffer: 0.06, spread: 0.024, slippage: 0.039, commission: 0.012,
    pointValue: 1, pointValueApprox: false, smtPartners: []
  },
  // SMT-only partners (Yahoo). Costs/buffers are placeholders: these are never traded.
  DXY: {
    name: "Dollar Index · DX-Y.NYB (yalnız SMT)", yahoo: "DX-Y.NYB", crypto: false, cluster: "dollar-fx", usdInverse: false,
    minBuffer: 0.02, spread: 0.01, slippage: 0, commission: 0,
    pointValue: 1, pointValueApprox: true, smtPartners: [], smtOnly: true
  },
  XAGUSD: {
    name: "Silver futures · SI=F (yalnız SMT)", yahoo: "SI=F", crypto: false, cluster: "metal", usdInverse: true,
    minBuffer: 0.02, spread: 0.01, slippage: 0, commission: 0,
    pointValue: 1, pointValueApprox: true, smtPartners: [], smtOnly: true
  },
  ES: {
    name: "S&P 500 futures · ES=F (yalnız SMT)", yahoo: "ES=F", crypto: false, cluster: "index", usdInverse: true,
    minBuffer: 1, spread: 0.25, slippage: 0, commission: 0,
    pointValue: 1, pointValueApprox: true, smtPartners: [], smtOnly: true
  },
  YM: {
    name: "Dow futures · YM=F (yalnız SMT)", yahoo: "YM=F", crypto: false, cluster: "index", usdInverse: true,
    minBuffer: 5, spread: 1, slippage: 0, commission: 0,
    pointValue: 1, pointValueApprox: true, smtPartners: [], smtOnly: true
  }
};

// Tradeable symbols (scanned, shown, alerted). SMT-only data symbols are separate.
export const MARKET_SYMBOLS = (Object.keys(SYMBOL_SPEC) as MarketSymbol[]).filter((symbol) => !SYMBOL_SPEC[symbol].smtOnly);
export const SMT_DATA_SYMBOLS = (Object.keys(SYMBOL_SPEC) as MarketSymbol[]).filter((symbol) => SYMBOL_SPEC[symbol].smtOnly);

export function symbolSpec(symbol: string): SymbolSpec | undefined {
  return SYMBOL_SPEC[symbol as MarketSymbol];
}

// Kullanıcıya gösterilen "veri kaynağı" satırı: fiyatın nereden geldiğini açıkça söyler.
export function dataSourceNote(symbol: string): string {
  const spec = symbolSpec(symbol);
  if (!spec) return "Veri kaynağı: bilinmiyor.";
  const spread = `bid/ask sentetik (sabit spread ${spec.spread})`;
  if (spec.yahoo.endsWith("=F")) {
    return `Veri kaynağı: Yahoo ${spec.yahoo} futures proxy; spot/CFD fiyatı ve seans saatleri farklı olabilir; ${spread}.`;
  }
  if (spec.crypto) return `Veri kaynağı: ${spec.yahoo ? "Binance spot" : "Hyperliquid vadeli"}; ${spread}.`;
  return `Veri kaynağı: Yahoo ${spec.yahoo} gösterge mid kotasyonu (broker fiyatı değil); ${spread}.`;
}

export const SCAN_SOURCE_NOTE =
  "Veri: Yahoo (FX gösterge mid, altın/NAS futures proxy GC=F/NQ=F), kripto Binance spot (HYPE ve VVV: Hyperliquid vadeli), bid/ask sentetik sabit spread. Telegram alert'leri GitHub Actions taramasından gelir; 5 dk cron gerçekte 10-20 dk gecikebilir.";
