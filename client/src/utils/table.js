import { totalKind } from "@req-2-report/shared";

export const WIDTHS = { auto: undefined, narrow: 90, medium: 160, wide: 260 };

/** Sum for numbers, average for percentages. Returns null when nothing is totalled. */
export function computeTotals(cols, rows) {
  const out = {};
  let any = false;
  cols.forEach((c) => {
    const kind = totalKind(c);
    if (!kind) return;
    const vals = rows.map((r) => r[c.key]).filter((v) => typeof v === "number");
    if (!vals.length) return;
    const sum = vals.reduce((a, b) => a + b, 0);
    out[c.key] = { value: kind === "avg" ? sum / vals.length : sum, kind };
    any = true;
  });
  return any ? out : null;
}
