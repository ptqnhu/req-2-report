import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadColumnDictionary } from "../src/services/columnDictionary.js";

test("column dictionary: types from the schema file, definitions from the table file, undefined columns listed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kn-cols-"));
  const schemas = join(dir, "schemas");
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await mkdir(join(dir, "tables", "NLS"), { recursive: true });
  await mkdir(schemas);
  await writeFile(join(schemas, "APM.txt"), "# comment\ndbo.loan (table): loan_no int, dealer_no int, old_cd char\n", "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), [
    "name: APM.dbo.loan",
    "columns:",
    "  loan_no: primary key",
    "  dealer_no: TODO which dealer",
    "  flag_cd:",
    "    meaning: a flag",
    "    values: { Y: yes }",
    "not_used:",
    "  old_cd: don't use it",
  ].join("\n"), "utf8");
  await writeFile(join(dir, "tables", "NLS", "pay.yaml"), "columns:\n  amt: the amount, numeric(16,2)\n  due: the date it's due\n", "utf8");

  const { rows } = await loadColumnDictionary(dir, schemas);
  const pick = (r) => [r.database, r.table, r.column, r.type, r.typeFromText, r.definition, r.status];
  assert.deepEqual(rows.map(pick), [
    ["APM", "loan", "loan_no", "int", false, "primary key", "defined"],
    ["APM", "loan", "dealer_no", "int", false, "TODO which dealer", "todo"],
    ["APM", "loan", "flag_cd", "", false, "a flag", "undefined"], // no data type
    ["APM", "loan", "old_cd", "char", false, "don't use it", "not_used"],
    ["NLS", "pay", "amt", "numeric(16,2)", true, "the amount, numeric(16,2)", "defined"],
    ["NLS", "pay", "due", "", false, "the date it's due", "undefined"],
  ]);
  assert.equal(rows[0].file, "tables/APM/loan.yaml");
  assert.deepEqual(rows[2].values, [{ value: "Y", meaning: "yes" }]);
  assert.deepEqual(rows[0].values, []);
});
