// Home Screen widget feed types (2026-12-14). No imports: the server (tsconfig.node) checks it too.
export type WidgetTrade = {
  id: string;
  symbol: string;
  direction: "long" | "short";
  pairing: string;
  entry: number;
  stop: number;
  t1?: number;
  t2?: number;
  rr: number;
  grade: string;
  filledAt?: number;
};

export type WidgetSetup = {
  id: string;
  symbol: string;
  direction: "long" | "short";
  pairing: string;
  // "ready" = confirmed, entry not filled yet; "crt" = CRT formed at a key level, waiting for confirmation.
  state: "ready" | "crt";
  entry?: number;
  stop?: number;
  rr?: number;
  grade: string;
  since?: number;
};

export type WidgetSnapshot = {
  version: 1;
  scannedAt: number;
  markets: number;
  open: WidgetTrade[];
  setups: WidgetSetup[];
};

export function isWidgetSnapshot(value: unknown): value is WidgetSnapshot {
  const item = value as Partial<WidgetSnapshot> | undefined;
  return Boolean(item) && item?.version === 1 && typeof item.scannedAt === "number" && Array.isArray(item.open) && Array.isArray(item.setups);
}
