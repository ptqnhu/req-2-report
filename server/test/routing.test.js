import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { loadIndex, buildContext, toSelection, mergeSelections, expandSelection, tablesNamed, selectionToJson, splitSchema, EVERYTHING } from "../src/services/ai/context.js";
import { routerMap, routeRequest } from "../src/services/ai/router.js";
import { readContext } from "../src/routes/ai.js";

const SCHEMAS = [
  { database: "APM", sqlName: "Repl_APM", schema: "dbo.loan (table): loan_no int, dealer_no int\ndbo.dealer (table): dealer_no int, dealer_nm varchar\n\nForeign keys:\ndbo.loan.dealer_no -> dbo.dealer.dealer_no" },
  { database: "NLS", sqlName: "NLS", schema: "dbo.loanacct (table): acctrefno int, loan_number varchar\ndbo.loanacct_statuses (table): acctrefno int, status_code_no int\ndbo.task (table): task_refno int" },
];

async function knowledgeDir() {
  const dir = await mkdtemp(join(tmpdir(), "routing-"));
  const files = {
    "joins.yaml": "key: loan number\n",
    "gotchas.md": "# Gotchas\n- trap\n",
    "loan-stages.yaml": "# The stages a loan goes through.\nstages: []\n",
    "glossary/bankruptcy.yaml": "# ══ Bankruptcy (NLS) ══\n# NLS terms for accounts in bankruptcy.\n- term: Account in Bankruptcy\n  synonyms: [BK account, in BK]\n  sql: NLS.dbo.loanacct a WHERE EXISTS (SELECT 1 FROM NLS.dbo.loanacct_statuses s)\n",
    "glossary/dealer.yaml": "- term: Dealer Name\n  sql: APM.dbo.dealer.dealer_nm\n",
    "tables/NLS/loanacct.yaml": "name: NLS.dbo.loanacct\nrow_means: one row per loan account\nuse_for: servicing\n",
    "tables/APM/loan.yaml": "name: APM.dbo.loan\nrow_means: one row per application\n",
  };
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(dir, name)), { recursive: true });
    await writeFile(join(dir, name), text, "utf8");
  }
  return dir;
}

const sel = (topics, tables) => ({ topics: new Set(topics.map((s) => s.toLowerCase())), tables: new Set(tables.map((s) => s.toLowerCase())) });

test("a schema file splits into table lines and foreign keys", () => {
  const { tables, foreignKeys } = splitSchema(SCHEMAS[0].schema);
  assert.deepEqual(tables.map((t) => t.name), ["dbo.loan", "dbo.dealer"]);
  assert.deepEqual(foreignKeys.map(({ from, to }) => [from, to]), [["dbo.loan", "dbo.dealer"]]);
});

test("the index: tables from schemas and notes, joins and gotchas always sent, the rest topics with summaries", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  assert.deepEqual(index.tables.map((t) => t.id), ["APM.dbo.loan", "APM.dbo.dealer", "NLS.dbo.loanacct", "NLS.dbo.loanacct_statuses", "NLS.dbo.task"]);
  assert.deepEqual(index.pieces.map((p) => [p.path, p.kind]), [
    ["glossary/bankruptcy.yaml", "topic"], ["glossary/dealer.yaml", "topic"], ["gotchas.md", "always"], ["joins.yaml", "always"],
    ["loan-stages.yaml", "topic"], ["tables/APM/loan.yaml", "table"], ["tables/NLS/loanacct.yaml", "table"],
  ]);
  const bk = index.pieces.find((p) => p.path === "glossary/bankruptcy.yaml");
  assert.equal(bk.summary, "Bankruptcy (NLS) NLS terms for accounts in bankruptcy. Terms: Account in Bankruptcy (BK account, in BK)");
  const map = routerMap(index);
  assert.match(map, /How the databases link \(joins\.yaml\):\nkey: loan number/);
  assert.match(map, /- loan-stages\.yaml: The stages a loan goes through\n/);
  assert.match(map, /- NLS\.dbo\.loanacct: one row per loan account; servicing\n- NLS\.dbo\.loanacct_statuses\n/);
});

test("tables named in full are found, as named in the environment or by their own name", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  const sql = "SELECT * FROM [Repl_APM].[dbo].[loan] l JOIN nls.dbo.LoanAcct a ON 1=1 JOIN NLS.dbo.nope x ON 1=1 JOIN MyNLS.dbo.task t ON 1=1";
  assert.deepEqual([...tablesNamed(index, sql)], ["apm.dbo.loan", "nls.dbo.loanacct"]);
});

test("a picked topic brings the tables its terms name, and the conversation's tables come along", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  const picked = expandSelection(index, sel(["glossary/bankruptcy.yaml"], []), ["SELECT 1 FROM Repl_APM.dbo.loan"]);
  assert.deepEqual([...picked.tables].sort(), ["apm.dbo.loan", "nls.dbo.loanacct", "nls.dbo.loanacct_statuses"]);
  assert.equal(expandSelection(index, EVERYTHING, ["x"]), EVERYTHING);
});

test("the context for a selection: only its tables, foreign keys between them, its topics and the always-sent files", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  const ctx = buildContext(index, sel(["glossary/bankruptcy.yaml"], ["NLS.dbo.loanacct", "NLS.dbo.loanacct_statuses"]));
  assert.equal(ctx.partial, true);
  assert.deepEqual(ctx.databases, [{ database: "NLS", sqlName: "NLS", schema: "dbo.loanacct (table): acctrefno int, loan_number varchar\ndbo.loanacct_statuses (table): acctrefno int, status_code_no int" }]);
  assert.deepEqual(ctx.knowledge.match(/^### .*/gm), ["### glossary/bankruptcy.yaml", "### gotchas.md", "### joins.yaml", "### tables/NLS/loanacct.yaml"]);

  const both = buildContext(index, sel([], ["APM.dbo.loan", "APM.dbo.dealer"]));
  assert.match(both.databases[0].schema, /\n\nForeign keys:\ndbo\.loan\.dealer_no -> dbo\.dealer\.dealer_no$/);
  assert.doesNotMatch(buildContext(index, sel([], ["APM.dbo.loan"])).databases[0].schema, /Foreign keys/);

  const all = buildContext(index, EVERYTHING);
  assert.equal(all.partial, false);
  assert.deepEqual(all.databases.map((d) => d.schema), SCHEMAS.map((d) => d.schema));
  assert.equal(all.knowledge.match(/^### /gm).length, 7);
});

test("selections keep only known ids, merge, and travel to the client and back", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  const a = toSelection(index, { topics: ["Glossary/Bankruptcy.yaml", "gotchas.md", "made-up.yaml"], tables: ["nls.dbo.LOANACCT", "x.dbo.y"] });
  assert.deepEqual(selectionToJson(index, a), { topics: ["glossary/bankruptcy.yaml"], tables: ["NLS.dbo.loanacct"] });
  assert.equal(mergeSelections(a, EVERYTHING), EVERYTHING);
  assert.equal(mergeSelections(null, a), a);

  const carried = readContext([
    { role: "user", content: "q1" },
    { role: "assistant", sql: "", context: { topics: ["glossary/bankruptcy.yaml"], tables: ["NLS.dbo.loanacct"] } },
    { role: "user", content: "q2" },
    { role: "assistant", sql: "", context: { topics: ["glossary/dealer.yaml"], tables: [42, "APM.dbo.dealer"] } },
    { role: "user", content: "q3", context: { everything: true } },
  ], index);
  assert.deepEqual(selectionToJson(index, carried), { topics: ["glossary/bankruptcy.yaml", "glossary/dealer.yaml"], tables: ["APM.dbo.dealer", "NLS.dbo.loanacct"] });
  assert.equal(readContext([{ role: "user", content: "q" }], index), null);
  assert.equal(readContext([{ role: "assistant", context: { everything: true } }], index), EVERYTHING);
});

/** A stand-in Claude API client answering with `answer`. */
const fakeClient = (answer) => {
  const calls = [];
  return { calls, beta: { messages: { async create(req) { calls.push(req); return { stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }] }; } } } };
};

test("the router sends the map to a small model and returns what it picked, or everything", async () => {
  const index = await loadIndex(SCHEMAS, await knowledgeDir());
  const client = fakeClient({ topics: ["glossary/bankruptcy.yaml", "nope"], tables: ["APM.dbo.loan"], everything: false });
  const picked = await routeRequest(index, [{ role: "user", content: "BK accounts" }], { backend: "api", model: "claude-haiku-5-5", client });
  assert.deepEqual(selectionToJson(index, picked), { topics: ["glossary/bankruptcy.yaml"], tables: ["APM.dbo.loan"] });
  const req = client.calls[0];
  assert.equal(req.model, "claude-haiku-5-5");
  assert.equal(req.output_config.effort, undefined);
  assert.match(req.system[1].text, /^How the databases link/);

  const opts = { backend: "api", model: "m" };
  assert.equal(await routeRequest(index, [{ role: "user", content: "q" }], { ...opts, client: fakeClient({ topics: [], tables: [], everything: true }) }), EVERYTHING);
  assert.deepEqual(await routeRequest(index, [{ role: "user", content: "q" }], { ...opts, client: fakeClient({ topics: ["x"], tables: [], everything: false }) }), EVERYTHING);
});
