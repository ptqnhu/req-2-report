import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readItem, saveItem, refineItem } from "../src/services/knowledgeEditor.js";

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
