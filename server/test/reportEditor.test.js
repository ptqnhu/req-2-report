import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readReport, saveReport } from "../src/services/reportEditor.js";

const FILE = `# A comment at the top stays.
request: >-
  Loans funded last month.
database: APM

sql: |
  SELECT loan_no
  FROM APM.dbo.loan

# What a correct answer has to get right.
must:
  - reads loan
notes: a very long note that is not edited and must keep its exact wrapping, however long this line happens to get here
verified_by: TODO
`;

test("reports: a save changes only the edited fields, keeping comments and other keys", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reports-"));
  await mkdir(join(dir, "golden"));
  await writeFile(join(dir, "golden", "a.yaml"), FILE, "utf8");
  const r = await readReport("golden/a.yaml", dir);
  assert.equal(r.request, "Loans funded last month.");
  assert.deepEqual(r.must, ["reads loan"]);
  assert.equal((await saveReport(r.id, r, r.version, dir)).changed, false);

  const res = await saveReport(r.id, { ...r, sql: "SELECT 1\nFROM APM.dbo.loan", must: ["reads loan", "one row"], verifiedBy: "Jo" }, r.version, dir);
  assert.equal(res.changed, true);
  const after = await readFile(join(dir, "golden", "a.yaml"), "utf8");
  assert.equal(after, FILE.replace("  SELECT loan_no\n", "  SELECT 1\n").replace("  - reads loan\n", "  - reads loan\n  - one row\n")
    .replace("verified_by: TODO", "verified_by: Jo"));
  // An old version is refused, and a path outside the two folders is never read
  await assert.rejects(saveReport(r.id, r, r.version, dir), /changed this file/);
  await assert.rejects(readReport("../secrets.yaml", dir), /isn't in the knowledge base/);
  await assert.rejects(readReport("golden/../../x.yaml", dir), /isn't in the knowledge base/);
});

test("reports: an SSRS sample saves its notes and who verified it, and leaves out fields it doesn't send", async () => {
  const dir = await mkdtemp(join(tmpdir(), "reports-"));
  await mkdir(join(dir, "ssrs-samples"));
  const file = "request: Turned-down loans\nsql: |\n  SELECT 1\nnotes: |\n  Source: an SSRS report.\n  - code 5 = pre-qualified\nverified_by: TODO\n";
  await writeFile(join(dir, "ssrs-samples", "s.yaml"), file, "utf8");
  const r = await readReport("ssrs-samples/s.yaml", dir);
  assert.equal(r.kind, "sample");
  assert.equal(r.notes, "Source: an SSRS report.\n- code 5 = pre-qualified");
  // Unchanged notes are left exactly as written
  assert.equal((await saveReport(r.id, { request: r.request, sql: r.sql, notes: r.notes, verifiedBy: "TODO" }, r.version, dir)).changed, false);

  await saveReport(r.id, { request: r.request, sql: r.sql, notes: `${r.notes}\n- code 7 = turned down`, verifiedBy: "Jo" }, r.version, dir);
  const after = await readFile(join(dir, "ssrs-samples", "s.yaml"), "utf8");
  assert.equal(after, file.replace("pre-qualified\n", "pre-qualified\n  - code 7 = turned down\n").replace("verified_by: TODO", "verified_by: Jo"));
  assert.doesNotMatch(after, /database|must/);
});
