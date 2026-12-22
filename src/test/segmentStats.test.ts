import { describe, expect, it } from "vitest";
import { compare, type Row } from "../../scripts/segmentStats";

const DAY = 24 * 60 * 60 * 1000;
const END = 720 * DAY;
const every = (n: number, r: (i: number) => number): Row[] => Array.from({ length: n }, (_, i) => ({ time: ((i + 0.5) / n) * END, r: r(i) }));
const base = every(48, (i) => (i % 2 ? 1 : -1));

describe("rule × asset class verdict", () => {
  it("a steady gain in every period is a candidate", () => {
    const result = compare(base, every(48, (i) => (i % 2 ? 1.5 : -1)), 0, END);
    expect(result.diff).toBeCloseTo(12);
    expect(result.periodsBetter).toBe(4);
    expect(result.verdict).toBe("aday");
  });
  it("the same gain from one lucky period is not", () => {
    expect(compare(base, every(48, (i) => (i === 47 ? 13 : i % 2 ? 1 : -1)), 0, END).verdict).toBe("geçmedi");
  });
  it("too few trades never decide", () => {
    expect(compare(base.slice(0, 10), every(10, () => 2), 0, END).verdict).toBe("az işlem");
  });
  it("a losing rule that merely loses less is no candidate", () => {
    expect(compare(every(48, () => -1), every(48, () => -0.5), 0, END).verdict).toBe("geçmedi");
  });
});
