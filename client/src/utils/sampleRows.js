import { coerce, prettify } from "@req-2-report/shared";

// Made-up rows for the report builder's preview. The app never runs the query, so these only show how the report will
// look; each value fits its column's type so every format and alignment shows up.

const DAY = 86_400_000;
const START = Date.UTC(2026, 0, 5, 9, 30);
const iso = (ms, withTime) => new Date(ms).toISOString().slice(0, withTime ? 16 : 10);

function sampleValue(c, i) {
  switch (c.type) {
    case "Integer": return 100231 + i;
    case "Decimal": return Math.round((12.5 + i * 3.7) * 100) / 100;
    case "Currency": return 1500 + ((i * 737) % 6000);
    case "Percentage": return Math.round((0.1525 + ((i * 0.0125) % 0.09)) * 10000) / 10000;
    case "Date": return iso(START + i * 3 * DAY, false);
    case "DateTime": return iso(START + i * 3 * DAY + i * 47 * 60_000, true);
    case "Boolean": return i % 4 !== 3;
    default: return `${prettify(c.name)} ${i + 1}`;
  }
}

/** `n` typed rows keyed by column key, the shape the report preview uses. */
export function sampleRows(columns, n = 12) {
  return Array.from({ length: n }, (_, i) => Object.fromEntries(columns.map((c) => [c.key, coerce(sampleValue(c, i), c.type)])));
}

// The template designer's sample: a few made-up loans with one column of every type, so each format and alignment
// shows up. Five rows are enough to show alternate shading, and keep the totals row and footer in view while designing.

export const SAMPLE_COLUMNS = [
  { key: "s1", name: "LoanID", type: "Integer" },
  { key: "s2", name: "CustomerName", type: "Text" },
  { key: "s3", name: "Branch", type: "Text" },
  { key: "s4", name: "FundedDate", type: "Date" },
  { key: "s5", name: "LoanAmount", type: "Currency" },
  { key: "s6", name: "InterestRate", type: "Percentage" },
  { key: "s7", name: "TermMonths", type: "Integer" },
  { key: "s8", name: "LastPayment", type: "DateTime" },
  { key: "s9", name: "IsActive", type: "Boolean" },
].map((c) => ({ ...c, selected: true }));

const SAMPLE_VALUES = [
  [100231, "Maria Gonzalez", "Glendale", "2026-01-05", 4500, 0.1899, 24, "2026-03-02T10:14", true],
  [100232, "James Carter", "Anaheim", "2026-01-07", 2800, 0.2149, 18, "2026-03-01T16:40", true],
  [100233, "Linh Tran", "Riverside", "2026-01-12", 6200, 0.1675, 36, "2026-02-27T09:05", true],
  [100234, "Robert Miller", "Glendale", "2026-01-15", 1500, 0.2399, 12, "2026-01-30T13:22", false],
  [100235, "Aisha Khan", "San Diego", "2026-01-19", 3900, 0.1950, 24, "2026-03-03T11:48", true],
];

/** Typed rows keyed by column key, the same shape the live preview uses. */
export const SAMPLE_ROWS = SAMPLE_VALUES.map((r) => Object.fromEntries(SAMPLE_COLUMNS.map((c, i) => [c.key, coerce(r[i], c.type)])));
