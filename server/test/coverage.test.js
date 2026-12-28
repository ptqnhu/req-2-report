import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadCoverage, tablesInSql, termsIn } from "../src/services/coverage.js";

test("coverage: finds the tables a query reads, in three- and two-part names", () => {
  const sql = `SELECT * FROM APM.dbo.loan l
    JOIN Repl_APM..loan_lot ll ON ll.loan_no = l.loan_no -- NLS.dbo.ignored
    JOIN [NLS].[dbo].[loanacct] a ON a.loan_number = l.loan_no
    JOIN dbo.lot t ON t.lot_no = ll.lot_no
    JOIN Other.dbo.x ON 1 = 1`;
  assert.deepEqual(tablesInSql(sql, ["APM", "NLS"], "APM").map((t) => `${t.database}.${t.table}`),
    ["APM.loan", "APM.loan_lot", "NLS.loanacct", "APM.lot"]);
});

test("coverage: the business terms a report names, from its request and its column names", () => {
  const terms = [
    { id: "g#Funding Store", name: "Funding Store", state: "confirmed" },
    { id: "g#Edge Score", name: "Edge Score", state: "seen" },
    { id: "g#Lead", name: "Lead", state: "seen" },
    { id: "g#App", name: "App", state: "seen" },
    { id: "g#Store", name: "Store", state: "seen" },
    { id: "g#Completed", name: "Completed", state: "seen" },
  ];
  const sql = "SELECT s.lot_nm AS [Funding Store], 1 AS misleading FROM APM.dbo.lot s";
  assert.deepEqual(termsIn("Show the Edge Score and the lead time, by App, and Sophtron Completed", sql, terms).map((t) => t.name),
    ["Edge Score", "Funding Store"]); // lowercase "lead" and the 3-letter "App" don't count; "Store" and "Completed" only sit inside longer names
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
  assert.deepEqual(state, { lot: ["incomplete", "missing"], loan: ["complete", "complete"] }); // audit is out of scope
  const loan = apm.tables.find((t) => t.name === "loan");
  assert.deepEqual(loan.columns, { defined: 1, todo: 0, not_used: 1, undefined: 0 });
  assert.deepEqual(loan.usedBy, ["golden/a.yaml", "golden/b.yaml"]);
  assert.deepEqual(c.reports.map((r) => [r.name, r.readiness, r.verified]), [["a", "ready", true], ["b", "gaps", false]]);
  assert.equal(c.totals.incompleteUsed, 1);
  assert.equal(c.totals.tables, 2);
  assert.equal(c.totals.ready, 1);
});

test("coverage: a draft of one report's fields stands in for its file, before it's saved", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(join(dir, "golden"));
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"), "dbo.loan (table): loan_no int\ndbo.lot (table): lot_no int\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  loan_no: the loan\nconfirmed: true\n", "utf8");
  await writeFile(join(dir, "golden", "a.yaml"), "request: loans\ndatabase: APM\nsql: SELECT * FROM APM.dbo.loan\n", "utf8");
  await writeFile(join(dir, "golden", "b.yaml"), "request: more loans\ndatabase: APM\nsql: SELECT * FROM APM.dbo.loan\n", "utf8");

  const draft = { id: "golden/a.yaml", request: "loans and lots", database: "APM", sql: "SELECT * FROM dbo.loan JOIN dbo.lot ON 1=1" };
  const c = await loadCoverage(dir, schemas, draft);
  const a = c.reports.find((r) => r.id === "golden/a.yaml");
  assert.deepEqual(a.tables.map((t) => [t.table, t.state]), [["loan", "complete"], ["lot", "incomplete"]]);
  assert.equal(a.readiness, "gaps");
  assert.equal(c.reports.find((r) => r.id === "golden/b.yaml").readiness, "ready"); // the other report keeps its file
  assert.equal((await loadCoverage(dir, schemas)).reports[0].readiness, "ready"); // and the file itself is untouched
});

test("coverage: complete when its table file is confirmed, whatever its columns say", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"), "dbo.loan (table): loan_no int, rate money\ndbo.lot (table): lot_no int\ndbo.lid (table): lid_no int\ndbo.lap (table): lap_no int\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "lid.yaml"), "columns:\n  lid_no: the lid. TODO which one\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "lap.yaml"), "row_means: TODO what a row is\ncolumns:\n  lap_no: the lap\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  loan_no: the loan\nconfirmed: true\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "lot.yaml"), "# TODO a comment, ignored\ncolumns:\n  lot_no: the lot\n", "utf8");

  const c = await loadCoverage(dir, schemas);
  const state = Object.fromEntries(c.databases[0].tables.map((t) => [t.name, [t.state, t.detail]]));
  assert.deepEqual(state.loan, ["complete", "complete"]); // confirmed, though rate isn't defined
  assert.deepEqual(state.lot, ["incomplete", "unconfirmed"]); // everything defined, but not confirmed
  assert.deepEqual(state.lid, ["incomplete", "todo"]); // a TODO in a column
  assert.deepEqual(state.lap, ["incomplete", "todo"]); // a TODO outside the columns
  assert.equal(c.totals.complete, 1);
});

test("coverage: counts the complete columns, leaving out-of-scope tables out", async () => {
  const dir = await mkdtemp(join(tmpdir(), "coverage-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"),
    "dbo.loan (table): loan_no int, old_cd char, rate money\ndbo.lot (table): lot_no int\ndbo.audit (table): id int\n", "utf8");
  // One column left: loan_no and old_cd are complete, rate isn't
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  loan_no: the loan\nnot_used:\n  old_cd: x\nconfirmed: true\n", "utf8");
  // Defined but not confirmed: its column still counts
  await writeFile(join(dir, "tables", "APM", "lot.yaml"), "columns:\n  lot_no: the lot\n", "utf8");
  await writeFile(join(dir, "tables", "out-of-scope.yaml"), "APM:\n  audit: system table\n", "utf8");

  const { totals } = await loadCoverage(dir, schemas);
  assert.deepEqual([totals.columnsComplete, totals.columns], [3, 4]);
});
