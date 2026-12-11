import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readItem, saveItem, refineItem, confirmItem, unconfirmItem } from "../src/services/knowledgeEditor.js";

const GLOSSARY = `# ══ Funding ══

- term: Funded
  meaning: >-
    money paid out. TODO which date
  sql: x = 22   # the Completed status

# a comment between entries
- { term: Draft, meaning: y, sql: z }
`;

async function setup(eol = "\n") {
  const dir = await mkdtemp(join(tmpdir(), "kn-edit-"));
  await mkdir(join(dir, "glossary"));
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await writeFile(join(dir, "glossary", "funding.yaml"), GLOSSARY.replace(/\n/g, eol), "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "columns:\n  a: the Funded flag, see APM.dbo.loan_history\n", "utf8");
  await writeFile(join(dir, "loan-stages.yaml"), "stages:\n  - id: s1\n    phase: o\n    name: One\n    knowledge: [Funded]\n", "utf8");
  return dir;
}

test("knowledge editor: an entry at column 0, its parsed fields in order, and what it's connected to", async () => {
  const dir = await setup();
  const d = await readItem("glossary/funding.yaml#Funded", dir);
  assert.equal(d.text, "term: Funded\nmeaning: >-\n  money paid out. TODO which date\nsql: x = 22   # the Completed status");
  assert.deepEqual(d.value.map.map(([k]) => k), ["term", "meaning", "sql"]);
  assert.deepEqual(d.related.stages, ["s1"]);
  assert.deepEqual(d.related.mentionedBy, ["tables/APM/loan.yaml"]);
  const t = await readItem("tables/APM/loan.yaml", dir);
  assert.deepEqual(t.related.tables, [{ id: null, name: "APM.dbo.loan_history" }]);
  assert.deepEqual(t.related.mentions, ["glossary/funding.yaml#Funded"]);
});

test("knowledge editor: saving changes only the entry's lines and keeps a copy of the old file", async () => {
  const dir = await setup();
  const d = await readItem("glossary/funding.yaml#Funded", dir);
  const edited = "term: Funded\nmeaning: >-\n  money paid out, dated by Completed\nsql: x = 22   # the Completed status\nconfirmed: true";
  assert.deepEqual(await saveItem(d.id, edited, d.version, dir), { id: d.id, changed: true });
  const after = await readFile(join(dir, "glossary", "funding.yaml"), "utf8");
  assert.equal(after, GLOSSARY.replace("money paid out. TODO which date", "money paid out, dated by Completed")
    .replace("# the Completed status\n", "# the Completed status\n  confirmed: true\n"));
  const backups = await readdir(join(dir, ".history"));
  assert.equal(backups.length, 1);
  assert.equal(await readFile(join(dir, ".history", backups[0]), "utf8"), GLOSSARY);
  // The old version no longer matches the file
  await assert.rejects(saveItem(d.id, edited, d.version, dir), (e) => e.status === 409);
});

test("knowledge editor: renames, refuses broken YAML and duplicate names, keeps Windows line endings", async () => {
  const dir = await setup("\r\n");
  const d = await readItem("glossary/funding.yaml#Draft", dir);
  assert.equal(d.text, "{ term: Draft, meaning: y, sql: z }");
  await assert.rejects(saveItem(d.id, "term: Draft\nmeaning: [unclosed", d.version, dir), (e) => e.status === 422);
  await assert.rejects(saveItem(d.id, "term: Funded\nsql: z", d.version, dir), (e) => e.status === 422 && /already/.test(e.message));
  await assert.rejects(saveItem(d.id, "meaning: no term", d.version, dir), (e) => e.status === 422);
  assert.deepEqual(await saveItem(d.id, "term: Drafted\nmeaning: y\nsql: z", d.version, dir), { id: "glossary/funding.yaml#Drafted", changed: true });
  const after = await readFile(join(dir, "glossary", "funding.yaml"), "utf8");
  assert.ok(after.includes("- term: Drafted\r\n  meaning: y\r\n  sql: z\r\n"));
  assert.ok(!/[^\r]\n/.test(after));
  await assert.rejects(readItem("glossary/funding.yaml#Draft", dir), (e) => e.status === 404);
  await assert.rejects(readItem("../secret.yaml", dir), (e) => e.status === 404);
});

test("knowledge editor: stages save in place inside their list", async () => {
  const dir = await setup();
  const d = await readItem("stage:s1", dir);
  assert.equal(d.text, "id: s1\nphase: o\nname: One\nknowledge: [Funded]");
  await saveItem(d.id, "id: s1\nphase: o\nname: First\nknowledge: [Funded]\ntodo:\n  - a question", d.version, dir);
  assert.equal(await readFile(join(dir, "loan-stages.yaml"), "utf8"),
    "stages:\n  - id: s1\n    phase: o\n    name: First\n    knowledge: [Funded]\n    todo:\n      - a question\n");
  await assert.rejects(saveItem("stage:s1", "id: s1\nname: no phase", (await readItem("stage:s1", dir)).version, dir), (e) => e.status === 422);
});

test("knowledge editor: refine sends the draft, the request and related items, and checks the answer parses", async () => {
  const dir = await setup();
  let sent;
  const fake = { backend: "cli", run: undefined };
  const { askJson } = await import("../src/services/ai/queryWriter.js");
  assert.ok(askJson);
  // A backend stand-in: the CLI backend's `run` hook returns what the CLI would print.
  fake.cliPath = "claude";
  fake.run = async (cli, args, input) => {
    sent = input;
    return JSON.stringify({ structured_output: { text: "term: Funded\nmeaning: money paid out\nsql: x = 22", summary: "Removed the TODO." } });
  };
  const out = await refineItem("glossary/funding.yaml#Funded", "term: Funded\nsql: x = 22", "It's dated by Completed", fake, dir);
  assert.deepEqual(out, { text: "term: Funded\nmeaning: money paid out\nsql: x = 22", summary: "Removed the TODO.", stillOpen: [] });
  assert.match(sent, /It's dated by Completed/);
  assert.match(sent, /Which date/);
  fake.run = async () => JSON.stringify({ structured_output: { text: "term: [broken", summary: "" } });
  await assert.rejects(refineItem("glossary/funding.yaml#Funded", "term: Funded", "x", fake, dir), (e) => e.status === 502);
});

test("knowledge editor: answers and notes go to the AI, blank answers stay open, concise asks for a tighter definition", async () => {
  const dir = await setup();
  let sent;
  const fake = {
    backend: "cli", cliPath: "claude",
    run: async (cli, args, input) => {
      sent = input;
      return JSON.stringify({ structured_output: {
        text: "term: Funded\nmeaning: money paid out on Completed\nsql: x = 22", summary: "Folded in the date.", still_open: ["Who books it?"],
      } });
    },
  };
  const out = await refineItem("glossary/funding.yaml#Funded", "term: Funded\nsql: x = 22", {
    answers: [
      { question: "Which date", where: "", answer: "the date it reached Completed" },
      { question: "Who books it?", where: "", answer: "  " },
    ],
    notes: "Finance reports on it monthly",
    concise: true,
  }, fake, dir);
  assert.deepEqual(out.stillOpen, ["Who books it?"]);
  assert.match(sent, /Question: Which date\n {2}Answer: the date it reached Completed/);
  assert.doesNotMatch(sent, /Who books it\?\n {2}Answer/);
  assert.match(sent, /Finance reports on it monthly/);
  assert.match(sent, /refined and concise/);
});

test("knowledge editor: refine refuses an answer that drops a table column, but a column may move to not_used", async () => {
  const dir = await setup();
  let answer;
  const fake = { backend: "cli", cliPath: "claude", run: async () => JSON.stringify({ structured_output: { text: answer, summary: "" } }) };
  const draft = "columns:\n  a: the Funded flag\n  b: TODO what it is";
  answer = "columns:\n  a: the Funded flag";
  await assert.rejects(refineItem("tables/APM/loan.yaml", draft, { concise: true }, fake, dir), (e) => e.status === 502 && /\(b\)/.test(e.message));
  answer = "columns:\n  a: the Funded flag\nnot_used:\n  b: not used";
  assert.equal((await refineItem("tables/APM/loan.yaml", draft, { concise: true }, fake, dir)).text, answer);
});

test("knowledge editor: confirm adds confirmed and confirmed_by, replaces old ones, and refuses open items", async () => {
  const dir = await setup();
  // Open questions (a TODO) must be answered first
  const open = await readItem("glossary/funding.yaml#Funded", dir);
  await assert.rejects(confirmItem(open.id, "Jane", open.version, dir), (e) => e.status === 422);

  // A table can be confirmed whatever its columns say (b isn't defined): confirming is what makes it complete
  const schemaDir = join(dir, "schemas");
  await mkdir(schemaDir);
  await writeFile(join(schemaDir, "APM.txt"), "loan (table): a int, b varchar\n", "utf8");
  const t = await readItem("tables/APM/loan.yaml", dir);

  // A block file: two lines at the end, nothing else moves
  assert.deepEqual(await confirmItem(t.id, "  Jane Doe,  Collections ", t.version, dir, schemaDir), { id: t.id, changed: true });
  assert.equal(await readFile(join(dir, "tables", "APM", "loan.yaml"), "utf8"),
    'columns:\n  a: the Funded flag, see APM.dbo.loan_history\nconfirmed: true\nconfirmed_by: "Jane Doe, Collections"\n');
  // Confirming again replaces the old lines instead of adding more
  const t2 = await readItem(t.id, dir);
  assert.equal(t2.state, "confirmed");
  assert.equal(t2.confirmedBy, "Jane Doe, Collections");
  await confirmItem(t.id, "", t2.version, dir, schemaDir);
  assert.equal(await readFile(join(dir, "tables", "APM", "loan.yaml"), "utf8"),
    "columns:\n  a: the Funded flag, see APM.dbo.loan_history\nconfirmed: true\n");

  // A one-line { ... } entry stays one line, inside its list
  const d = await readItem("glossary/funding.yaml#Draft", dir);
  await confirmItem(d.id, "Ops", d.version, dir);
  const after = await readFile(join(dir, "glossary", "funding.yaml"), "utf8");
  assert.match(after, /^- \{ term: Draft, meaning: y, sql: z, confirmed: true, confirmed_by: Ops \}$/m);
  assert.equal((await readItem(d.id, dir)).state, "confirmed");
  // Stale version
  await assert.rejects(confirmItem(d.id, "Ops", d.version, dir), (e) => e.status === 409);
});

test("knowledge editor: unconfirm removes confirmed and confirmed_by and leaves the rest as it was", async () => {
  const dir = await setup();
  const before = await readFile(join(dir, "tables", "APM", "loan.yaml"), "utf8");
  // A schema with the table file's one column, so it has a data type
  const schemaDir = join(dir, "schemas");
  await mkdir(schemaDir);
  await writeFile(join(schemaDir, "APM.txt"), "dbo.loan (table): a int\n", "utf8");
  const t = await readItem("tables/APM/loan.yaml", dir);
  await confirmItem(t.id, "Jane Doe", t.version, dir, schemaDir);
  const t2 = await readItem(t.id, dir);
  assert.deepEqual(await unconfirmItem(t.id, t2.version, dir), { id: t.id, changed: true });
  assert.equal(await readFile(join(dir, "tables", "APM", "loan.yaml"), "utf8"), before);
  assert.equal((await readItem(t.id, dir)).state, "seen");

  // A one-line entry, and nothing to undo is no change
  const d = await readItem("glossary/funding.yaml#Draft", dir);
  await confirmItem(d.id, "Ops", d.version, dir);
  await unconfirmItem(d.id, (await readItem(d.id, dir)).version, dir);
  assert.equal(await readFile(join(dir, "glossary", "funding.yaml"), "utf8"), GLOSSARY);
  const d3 = await readItem(d.id, dir);
  assert.deepEqual(await unconfirmItem(d.id, d3.version, dir), { id: d.id, changed: false });
});

test("knowledge editor: sets a column to not defined yet, not used or defined, changing only its lines", async () => {
  const { setColumnStatus, versionOf } = await import("../src/services/knowledgeEditor.js");
  const { readFile: read, mkdir: md, mkdtemp: mt, writeFile: wf } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const dir = await mt(j(td(), "kn-col-"));
  await md(j(dir, "tables", "APM"), { recursive: true });
  const path = j(dir, "tables", "APM", "loan.yaml");
  const start = [
    "# the loan table",
    "name: APM.dbo.loan",
    "row_means: >-",
    "  one row per loan,",
    "  folded",
    "columns:",
    "  loan_no: primary key",
    "  flag_cd:",
    "    meaning: a flag",
    "    values: { Y: yes }",
    "not_used:",
    "  old_cd: don't use it",
    "confirmed: true",
    "",
  ].join("\n");
  await wf(path, start, "utf8");
  const schemas = j(dir, "schemas");
  await md(schemas);
  await wf(j(schemas, "APM.txt"), "dbo.loan (table): loan_no int, flag_cd char, old_cd char, dealer_no int\n", "utf8");
  const file = "tables/APM/loan.yaml";
  const step = async (column, status, def) => setColumnStatus(file, column, status, def, versionOf(await read(path, "utf8")), dir, schemas);

  await step("dealer_no", "defined", "the dealer: who sold it");
  await step("old_cd", "undefined"); // in the schema, so it still shows as incomplete: it just leaves the file
  await step("flag_cd", "defined", "a better flag");
  await step("loan_no", "not_used");
  assert.equal(await read(path, "utf8"), [
    "# the loan table",
    "name: APM.dbo.loan",
    "row_means: >-",
    "  one row per loan,",
    "  folded",
    "columns:",
    "  dealer_no: \"the dealer: who sold it\"",
    "  flag_cd:",
    "    meaning: a better flag",
    "    values: { Y: yes }",
    "not_used:",
    "  loan_no: primary key",
    "confirmed: true",
    "",
  ].join("\n"));
  await assert.rejects(setColumnStatus(file, "x", "defined", "y", "old", dir), /changed this table file/);
  await assert.rejects(step("x", "defined", ""), /definition first/);

  // Not in the schema: it's named under incomplete:, so it doesn't vanish, and leaves it again when defined
  await step("extra_cd", "defined", "an extra code");
  await step("extra_cd", "undefined");
  const listed = await read(path, "utf8");
  assert.match(listed, /\nincomplete:\n  extra_cd: ""\nnot_used:\n/);
  assert.ok(!/columns:[^]*extra_cd: an extra code/.test(listed));
  const { loadColumnDictionary } = await import("../src/services/columnDictionary.js");
  const { rows } = await loadColumnDictionary(dir, schemas);
  assert.equal(rows.find((r) => r.column === "extra_cd")?.status, "undefined");
  assert.equal((await step("extra_cd", "undefined")).changed, false);
  await step("extra_cd", "not_used");
  assert.ok(!(await read(path, "utf8")).includes("incomplete:"));
  assert.match(await read(path, "utf8"), /not_used:\n  loan_no: primary key\n  extra_cd: ""\n/);
});

test("knowledge editor: a column change can be undone, but not after the file changed again", async () => {
  const { setColumnStatus, undoColumnChange, versionOf } = await import("../src/services/knowledgeEditor.js");
  const { readFile: read, mkdir: md, mkdtemp: mt, writeFile: wf } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const dir = await mt(j(td(), "kn-undo-"));
  await md(j(dir, "tables", "APM"), { recursive: true });
  const path = j(dir, "tables", "APM", "loan.yaml");
  const start = "name: APM.dbo.loan\ncolumns:\n  flag_cd:\n    meaning: a flag\n    values: { Y: yes }\n";
  await wf(path, start, "utf8");
  const file = "tables/APM/loan.yaml";
  await md(j(dir, "schemas"));
  await wf(j(dir, "schemas", "APM.txt"), "dbo.loan (table): flag_cd char\n", "utf8");
  const change = await setColumnStatus(file, "flag_cd", "undefined", "", versionOf(start), dir, j(dir, "schemas"));
  assert.ok(!(await read(path, "utf8")).includes("flag_cd"));
  await undoColumnChange(file, change.undo.backup, change.undo.version, dir);
  assert.equal(await read(path, "utf8"), start);
  await assert.rejects(undoColumnChange(file, change.undo.backup, change.undo.version, dir), /changed again/);
  await assert.rejects(undoColumnChange(file, "..__secret.bak", versionOf(start), dir), /isn't a copy/);
});

test("knowledge editor: sets, changes and takes out a column's data type under types:", async () => {
  const { setColumnType, versionOf } = await import("../src/services/knowledgeEditor.js");
  const { loadColumnDictionary } = await import("../src/services/columnDictionary.js");
  const { readFile: read, mkdir: md, mkdtemp: mt, writeFile: wf } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const dir = await mt(j(td(), "kn-type-"));
  await md(j(dir, "tables", "APM"), { recursive: true });
  const path = j(dir, "tables", "APM", "role_code.yaml");
  const start = "# a comment\nname: APM.dbo.role_code\ncolumns:\n  role_no: primary key\n  name_txt: the role's name\n";
  await wf(path, start, "utf8");
  const file = "tables/APM/role_code.yaml";
  const step = async (column, type) => setColumnType(file, column, type, versionOf(await read(path, "utf8")), dir);

  const first = await step("role_no", "INT");
  assert.equal(await read(path, "utf8"), `${start}types:\n  role_no: int\n`);
  assert.ok(first.undo.backup);
  await step("name_txt", "varchar(50)");
  await step("role_no", "smallint");
  assert.equal(await read(path, "utf8"), `${start}types:\n  role_no: smallint\n  name_txt: varchar(50)\n`);
  const { rows } = await loadColumnDictionary(dir, j(dir, "no-schemas"));
  assert.deepEqual(rows.map((r) => [r.column, r.type, r.typeEditable]), [["role_no", "smallint", true], ["name_txt", "varchar(50)", true]]);
  await step("role_no", "");
  await step("name_txt", "");
  assert.equal(await read(path, "utf8"), start);
  await assert.rejects(step("role_no", "int; drop"), /isn't a data type/);
  await assert.rejects(setColumnType(file, "role_no", "int", "old", dir), /changed this table file/);
});

test("column dictionary: a defined column with no data type counts as incomplete, keeping its definition", async () => {
  const { loadColumnDictionary } = await import("../src/services/columnDictionary.js");
  const { mkdir: md, mkdtemp: mt, writeFile: wf } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const dir = await mt(j(td(), "kn-notype-"));
  await md(j(dir, "tables", "APM"), { recursive: true });
  await wf(j(dir, "tables", "APM", "role_code.yaml"),
    "name: APM.dbo.role_code\ncolumns:\n  role_no: primary key\n  name_txt: the role's name\nnot_used:\n  old_flg: \"\"\ntypes:\n  role_no: int\n", "utf8");
  const { rows } = await loadColumnDictionary(dir, j(dir, "no-schemas"));
  assert.deepEqual(rows.map((r) => [r.column, r.status, r.defStatus, r.noType]),
    [["role_no", "defined", "defined", false], ["name_txt", "undefined", "defined", true], ["old_flg", "not_used", "not_used", false]]);
});

test("knowledge editor: adds a new column, defined or incomplete, with its type, and one Undo takes it all back", async () => {
  const { addColumn, undoColumnChange, versionOf } = await import("../src/services/knowledgeEditor.js");
  const { loadColumnDictionary } = await import("../src/services/columnDictionary.js");
  const { readFile: read, mkdir: md, mkdtemp: mt, writeFile: wf } = await import("node:fs/promises");
  const { tmpdir: td } = await import("node:os");
  const { join: j } = await import("node:path");
  const dir = await mt(j(td(), "kn-add-"));
  await md(j(dir, "tables", "APM"), { recursive: true });
  await md(j(dir, "schemas"));
  await wf(j(dir, "schemas", "APM.txt"), "dbo.loan (table): loan_id int, status_cd char\n", "utf8");
  const path = j(dir, "tables", "APM", "loan.yaml");
  const start = "name: APM.dbo.loan\ncolumns:\n  loan_id: the loan's key\n";
  await wf(path, start, "utf8");
  const file = "tables/APM/loan.yaml";
  const schemas = j(dir, "schemas");
  const now = async () => versionOf(await read(path, "utf8"));

  const added = await addColumn(file, "promo_cd", "the promotion code", "VARCHAR(10)", versionOf(start), dir, schemas);
  assert.equal(added.status, "defined");
  assert.equal(await read(path, "utf8"), `${start}  promo_cd: the promotion code\ntypes:\n  promo_cd: varchar(10)\n`);
  await addColumn(file, "note_txt", "", "", await now(), dir, schemas);
  const { rows } = await loadColumnDictionary(dir, schemas);
  assert.deepEqual(rows.filter((r) => r.column !== "loan_id" && r.column !== "status_cd").map((r) => [r.column, r.status, r.type]),
    [["promo_cd", "defined", "varchar(10)"], ["note_txt", "undefined", ""]]);

  // Names the table already has, in its file or only in the schema, and bad names or types are refused
  await assert.rejects(addColumn(file, "PROMO_CD", "", "", await now(), dir, schemas), /already has/);
  await assert.rejects(addColumn(file, "status_cd", "", "", await now(), dir, schemas), /already has/);
  await assert.rejects(addColumn(file, "1bad", "", "", await now(), dir, schemas), /letters, digits/);
  await assert.rejects(addColumn(file, "x_cd", "", "int; drop", await now(), dir, schemas), /isn't a data type/);
  await assert.rejects(addColumn(file, "x_cd", "", "", "old", dir, schemas), /changed this table file/);

  // Undoing the first add (definition and type together) needs the file as that add left it
  const fresh = await mt(j(td(), "kn-add-undo-"));
  await md(j(fresh, "tables", "APM"), { recursive: true });
  await wf(j(fresh, "tables", "APM", "loan.yaml"), start, "utf8");
  const c = await addColumn(file, "promo_cd", "the promotion code", "int", versionOf(start), fresh, schemas);
  await undoColumnChange(file, c.undo.backup, c.undo.version, fresh);
  assert.equal(await read(j(fresh, "tables", "APM", "loan.yaml"), "utf8"), start);
});
