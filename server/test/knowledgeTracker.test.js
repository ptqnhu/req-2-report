import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadKnowledgeTracker, todosIn } from "../src/services/knowledgeTracker.js";

test("knowledge tracker: pulls each TODO's question out of its sentence", () => {
  assert.deepEqual(todosIn("stored as a number. TODO what the numbers mean. Default 0"), ["What the numbers mean"]);
  assert.deepEqual(todosIn("57: PAID FOR LESS (name cut off; TODO full name)"), ["Full name"]);
  assert.deepEqual(todosIn("Voucher: TODO"), ["Voucher: not known yet"]);
  assert.deepEqual(todosIn("TODO"), [null]);
});

test("knowledge tracker: every term, table, stage and file, with its state and open questions", async () => {
  const dir = await mkdtemp(join(tmpdir(), "knowledge-"));
  await mkdir(join(dir, "glossary"));
  await mkdir(join(dir, "tables", "APM"), { recursive: true });
  await writeFile(join(dir, "loan-stages.yaml"), `
stages:
  - id: app
    name: Application
    tables: [APM.dbo.loan]
    knowledge: [Funded]
    enters_when: every row
    date_column: TODO
    todo:
      - plain question
      - { question: a question for Legal, ask: Legal }
`, "utf8");
  await writeFile(join(dir, "glossary", "funding.yaml"), `
- { term: Funded, meaning: money paid out, sql: x = 22, confirmed: true, confirmed_by: Finance }
- { term: Draft, meaning: "TODO", sql: y, ask: Origination }
- { term: Seen, meaning: worked out from data, sql: z }
`, "utf8");
  await writeFile(join(dir, "tables", "APM", "loan.yaml"), "# TODO in a comment\ncolumns:\n  a: one thing\n  b:\n    meaning: a code. TODO the values\n", "utf8");
  await writeFile(join(dir, "joins.yaml"), "databases:\n  GenesysCloud:\n    table: TODO   # which tables carry LoanNumber?\n", "utf8");

  const { items, stages } = await loadKnowledgeTracker(dir);
  assert.deepEqual(stages, [{ id: "app", name: "Application" }]);
  const by = Object.fromEntries(items.map((i) => [i.name, i]));
  assert.deepEqual(items.map((i) => i.name), ["Application", "Funded", "Draft", "Seen", "APM.dbo.loan", "How the databases join"]);

  assert.equal(by.Application.state, "open");
  assert.deepEqual(by.Application.questions.map((q) => [q.text, q.ask]), [
    ["Plain question", ""], ["A question for Legal", "Legal"], ["The date it reached this stage isn't known yet", ""],
  ]);
  assert.deepEqual([by.Funded.state, by.Funded.confirmedBy, by.Funded.stages], ["confirmed", "Finance", ["app"]]);
  assert.deepEqual(by.Draft.questions, [{ text: "No meaning yet", where: "", ask: "Origination" }]);
  assert.equal(by.Seen.state, "seen");
  assert.deepEqual(by["APM.dbo.loan"].questions, [{ text: "The values", where: "b", ask: "" }]);
  assert.deepEqual(by["APM.dbo.loan"].stages, ["app"]);
  assert.deepEqual(by["How the databases join"].questions.map((q) => q.text), ["Which tables carry LoanNumber?"]);
});

test("knowledge tracker: an empty folder has no items", async () => {
  const dir = await mkdtemp(join(tmpdir(), "knowledge-"));
  assert.deepEqual(await loadKnowledgeTracker(dir), { items: [], stages: [] });
});
