import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCoverage, tablesInSql } from "../src/services/coverage.js";

test("coverage: finds the tables a query reads, in three- and two-part names", () => {
  const sql = `SELECT * FROM APM.dbo.loan l
    JOIN Repl_APM..loan_lot ll ON ll.loan_no = l.loan_no -- NLS.dbo.ignored
    JOIN [NLS].[dbo].[loanacct] a ON a.loan_number = l.loan_no
    JOIN dbo.lot t ON t.lot_no = ll.lot_no
    JOIN Other.dbo.x ON 1 = 1`;
  assert.deepEqual(tablesInSql(sql, ["APM", "NLS"], "APM").map((t) => `${t.database}.${t.table}`),
    ["APM.loan", "APM.loan_lot", "NLS.loanacct", "APM.lot"]);
});

test("coverage: every table's decision, and whether each report's tables are ready", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(join(dir, "golden"));
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"),
    "dbo.loan (table): loan_no int, old_cd char\ndbo.lot (table): lot_no int\ndbo.audit (table): id int\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"),
    "columns:\n  loan_no: the loan\nnot_used:\n  old_cd: don't\nconfirmed: true\n", "utf8");
  await writeFile(join(dir, "tables", "out-of-scope.yaml"), "APM:\n  audit: system table\n", "utf8");
  await writeFile(join(dir, "golden", "a.yaml"), "request: loans\ndatabase: APM\nsql: SELECT * FROM APM.dbo.loan\nverified_by: Jo\n", "utf8");
  await writeFile(join(dir, "golden", "b.yaml"), "request: lots\ndatabase: APM\nsql: SELECT * FROM dbo.loan JOIN dbo.lot ON 1=1\n", "utf8");

  const c = await loadCoverage(dir, schemas);
  const apm = c.databases.find((d) => d.name === "APM");
  const state = Object.fromEntries(apm.tables.map((t) => [t.name, [t.state, t.detail]]));
  assert.deepEqual(state, { lot: ["needs", "missing"], loan: ["confirmed", "confirmed"], audit: ["out", "out"] });
  const loan = apm.tables.find((t) => t.name === "loan");
  assert.deepEqual(loan.columns, { defined: 1, todo: 0, not_used: 1, undefined: 0 });
  assert.deepEqual(loan.usedBy, ["golden/a.yaml", "golden/b.yaml"]);
  assert.equal(apm.tables.find((t) => t.name === "audit").why, "system table");
  assert.deepEqual(c.reports.map((r) => [r.name, r.readiness, r.verified]), [["a", "ready", true], ["b", "gaps", false]]);
  assert.equal(c.totals.needsUsed, 1);
  assert.equal(c.totals.ready, 1);
});

test("coverage: a confirmed table with a column not defined yet, or a TODO, isn't complete", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"), "dbo.loan (table): loan_no int, rate money\ndbo.lot (table): lot_no int\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  loan_no: the loan\nconfirmed: true\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "lot.yaml"), "columns:\n  lot_no: the lot. TODO which one\nconfirmed: true\n", "utf8");

  const c = await loadCoverage(dir, schemas);
  const state = Object.fromEntries(c.databases[0].tables.map((t) => [t.name, [t.state, t.detail]]));
  assert.deepEqual(state.loan, ["needs", "columns"]);
  assert.equal(state.lot[0], "needs");
  assert.equal(c.totals.confirmed, 0);
});

test("coverage: counts the complete columns of the tables in use", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"),
    "dbo.loan (table): loan_no int, old_cd char, rate money\ndbo.lot (table): lot_no int\ndbo.audit (table): id int\n", "utf8");
  // Confirmed with one column left: loan_no and old_cd are complete, rate isn't
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  loan_no: the loan\nnot_used:\n  old_cd: x\nconfirmed: true\n", "utf8");
  // Defined but not confirmed: not complete
  await writeFile(join(dir, "tables", "APM", "lot.yaml"), "columns:\n  lot_no: the lot\n", "utf8");
  await writeFile(join(dir, "tables", "out-of-scope.yaml"), "APM:\n  audit: system table\n", "utf8");

  const { totals } = await loadCoverage(dir, schemas);
  assert.deepEqual([totals.columnsComplete, totals.columns], [2, 4]);
});
