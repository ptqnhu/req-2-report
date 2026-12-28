import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { readSchemaFile, SCHEMA_DIR } from "./ai/schema.js";
import { loadKnowledgeTracker } from "./knowledgeTracker.js";
import { loadColumnDictionary } from "./columnDictionary.js";

// How complete the knowledge base is, for the Coverage page. It measures two things:
//   tables   every table we know of (in a schema file, with a table file, or read by a report's SQL), left out when
//            it's in tables/out-of-scope.yaml with no table file. Each is "complete" (it has a table file and
//            every column is defined or not used, with no TODO anywhere in it; confirmation doesn't count) or
//            "incomplete". `detail` says why: "missing" (no table file yet), "columns" (columns still to define),
//            "todo" (it has a TODO) or "complete".
//   reports  every golden query and SSRS sample, and whether the tables its SQL reads are all complete.

/** Tables we've decided reports don't need: tables/out-of-scope.yaml, { <database>: [table] or { table: why } }. */
export const OUT_OF_SCOPE_FILE = "tables/out-of-scope.yaml";

const isYaml = (f) => /\.ya?ml$/i.test(f);
const text = (v) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
const blank = (v) => !text(v) || /^TODO\b/i.test(text(v));
const key = (db, table) => `${db}.${table}`.toLowerCase();
const listDir = (path) => readdir(path).catch(() => []);

/** { "apm.loan_note": "why" } from out-of-scope.yaml, and the parse error if it isn't valid YAML. */
async function outOfScope(dir) {
  const raw = await readFile(join(dir, OUT_OF_SCOPE_FILE), "utf8").catch(() => null);
  const out = new Map();
  if (raw == null) return { out, error: "" };
  let doc;
  try { doc = parse(raw) || {}; } catch { return { out, error: `${OUT_OF_SCOPE_FILE} isn't valid YAML, so it was skipped.` }; }
  for (const [db, tables] of Object.entries(doc)) {
    const entries = Array.isArray(tables) ? tables.map((t) => [t, ""]) : Object.entries(tables || {});
    for (const [t, why] of entries) out.set(key(db, text(t)), text(why));
  }
  return { out, error: "" };
}

/**
 * The tables a query reads, as [{ database, table }]: three-part names (APM.dbo.loan, Repl_APM..loan) and two-part
 * names (dbo.loan) in `fallback`'s database. Only the databases we know count.
 */
export function tablesInSql(sql, databases, fallback) {
  const known = new Map(databases.map((d) => [d.toLowerCase(), d]));
  const found = new Map();
  const add = (db, table) => { if (db && table) found.set(key(db, table), { database: db, table }); };
  const src = String(sql || "").replace(/--[^\n]*/g, " ").replace(/\/\*[\s\S]*?\*\//g, " ").replace(/[[\]]/g, "");
  for (const m of src.matchAll(/\b(?:repl_)?(\w+)\.(?:dbo)?\.(\w+)/gi)) add(known.get(m[1].toLowerCase()), m[2]);
  for (const m of src.matchAll(/(?<![\w.])dbo\.(\w+)/gi)) add(known.get(String(fallback || "").toLowerCase()), m[1]);
  return [...found.values()];
}

/**
 * The business terms a report names: each glossary term whose name is in its request or is a column name its SQL
 * gives (AS [Funding Store]), as a whole word, in the same case; a name inside a longer matched one, or inside a longer
 * capitalised name ("Sophtron Completed"), doesn't count. Names under 4 letters are
 * too loose to match.
 * terms: [{ id, name, state }] -> the matches, A–Z.
 */
export function termsIn(request, sql, terms) {
  const aliases = [...String(sql || "").matchAll(/\bAS\s+(?:\[([^\]]+)\]|"([^"]+)"|(\w+))/gi)].map((m) => m[1] || m[2] || m[3]);
  let hay = [request || "", ...aliases].join("\n");
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const found = new Map();
  // Longest names first, each blanked out once found, so "Store" doesn't also match inside "Funding Store"
  for (const t of [...terms].filter((x) => x.name.length >= 4).sort((x, y) => y.name.length - x.name.length)) {
    const re = new RegExp(`(?<![\\w-]|[A-Z][\\w-]* )${esc(t.name)}(?![\\w-]| [A-Z])`, "g");
    if (!re.test(hay)) continue;
    hay = hay.replace(re, " ");
    if (!found.has(t.name)) found.set(t.name, { id: t.id, name: t.name, state: t.state });
  }
  return [...found.values()].sort((x, y) => x.name.localeCompare(y.name));
}

/** Every golden query and SSRS sample: [{ id, kind, name, request, database, sql, verified }]. */
async function reportFiles(dir) {
  const out = [];
  for (const [folder, kind] of [["golden", "golden"], ["ssrs-samples", "sample"]]) {
    for (const f of (await listDir(join(dir, folder))).filter(isYaml).sort()) {
      let doc;
      try { doc = parse(await readFile(join(dir, folder, f), "utf8")) || {}; } catch { doc = null; }
      out.push({
        id: `${folder}/${f}`, kind, name: f.replace(/\.ya?ml$/i, ""),
        request: text(doc?.request), database: text(doc?.database), sql: doc?.sql || "",
        verified: kind === "golden" && !blank(doc?.verified_by), broken: !doc,
      });
    }
  }
  return out;
}

/**
 * -> { databases: [{ name, tables }], reports, totals, outOfScopeFile, warnings }.
 * Each table: { name, state, detail, itemId, file, inSchema, questions, columns: { defined, todo, not_used,
 * undefined }, columnList: [{ column, status }], usedBy: [report id] }. state is "complete" or "incomplete"; detail is
 * "complete" (its table file is confirmed), "unconfirmed", "todo", "columns" or "missing". Each report: { id, kind, name, request, sql, verified, tables:
 * [{ database, table, state, detail }], terms: [{ id, name, state }], readiness }, readiness being "ready" (every
 * table complete) or "gaps"; terms are the business terms it names (termsIn).
 */
export async function loadCoverage(dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR, draft = null) {
  const [{ items }, { rows }, { out, error }, saved] = await Promise.all([
    loadKnowledgeTracker(dir), loadColumnDictionary(dir, schemaDir), outOfScope(dir), reportFiles(dir),
  ]);
  // draft: { id, request, sql, database } stands in for that report's saved fields, to preview an edit before a save
  const reports = saved.map((r) => (draft && r.id === draft.id
    ? { ...r, request: text(draft.request), sql: String(draft.sql || ""), database: text(draft.database) } : r));
  const warnings = error ? [error] : [];

  // The databases: a schema file or a tables/<db>/ folder
  const dbNames = new Map();
  for (const f of await listDir(schemaDir)) if (/\.txt$/i.test(f)) dbNames.set(f.slice(0, -4).toLowerCase(), f.slice(0, -4));
  for (const d of await listDir(join(dir, "tables"))) if (!d.includes(".")) dbNames.set(d.toLowerCase(), d);
  const databases = [...dbNames.values()];

  const tables = new Map();
  const tableOf = (db, name) => {
    const k = key(db, name);
    if (!tables.has(k)) {
      tables.set(k, { database: db, name, state: "missing", itemId: null, file: null, inSchema: false, questions: 0,
        columns: { defined: 0, todo: 0, not_used: 0, undefined: 0 }, columnList: [], usedBy: [] });
    }
    return tables.get(k);
  };

  // From the schema files: every table and its columns
  for (const db of databases) {
    const raw = (await readSchemaFile(db, schemaDir)) || "";
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^(?:\w+\.)?(\w+) \((?:table|view)\):\s*(.*)$/);
      if (!m) continue;
      const t = tableOf(db, m[1]);
      t.inSchema = true;
      t.columnList = m[2].split(",").map((p) => p.trim().split(/\s+/)[0]).filter(Boolean)
        .map((column) => ({ column, status: "undefined" }));
    }
  }
  // From the table files: their state, and each column's status
  for (const i of items.filter((x) => x.section === "Tables")) {
    const [, db, f] = i.file.split("/");
    const t = tableOf(dbNames.get(db.toLowerCase()) || db, f.replace(/\.ya?ml$/i, ""));
    Object.assign(t, { state: i.state, confirmed: i.state === "confirmed", itemId: i.id, file: i.file, questions: i.questions.length, columnList: [] });
  }
  for (const r of rows) tableOf(dbNames.get(r.database.toLowerCase()) || r.database, r.table).columnList.push({ column: r.column, status: r.status });
  // Out of scope: left out, unless there's a table file after all
  for (const k of out.keys()) if (tables.get(k)?.state === "missing") tables.delete(k);

  // Complete when its table file is confirmed, and only then. `detail` says why it's incomplete: no file, columns
  // still to define, a TODO, or nothing left but confirming it.
  const settle = (t) => {
    if (t.detail) return;
    const columnsDone = t.columnList.length && t.columnList.every((c) => c.status === "defined" || c.status === "not_used");
    t.detail = !t.file ? "missing" : t.confirmed ? "complete"
      : !t.columnList.length || t.columnList.some((c) => c.status === "undefined") ? "columns"
      : t.questions || !columnsDone ? "todo" : "unconfirmed";
    t.state = t.detail === "complete" ? "complete" : "incomplete";
  };
  for (const t of tables.values()) settle(t);

  // The reports, the tables they read and the business terms they name
  const glossary = items.filter((i) => i.section === "Glossary");
  const reportList = reports.map((r) => {
    const used = tablesInSql(r.sql, databases, r.database).map(({ database, table }) => {
      const t = tableOf(database, tables.get(key(database, table))?.name || table);
      settle(t); // a table only a report names is new here: no decision yet
      if (!t.usedBy.includes(r.id)) t.usedBy.push(r.id);
      return t;
    });
    const readiness = !r.broken && used.length && used.every((t) => t.state === "complete") ? "ready" : "gaps";
    return {
      id: r.id, kind: r.kind, name: r.name, request: r.request, sql: r.sql, verified: r.verified, readiness, broken: r.broken,
      terms: termsIn(r.request, r.sql, glossary),
      tables: used.map((t) => ({ database: t.database, table: t.name, state: t.state, detail: t.detail, itemId: t.itemId })),
    };
  });

  for (const t of tables.values()) {
    for (const c of t.columnList) t.columns[c.status] = (t.columns[c.status] || 0) + 1;
  }
  const STATE_ORDER = { incomplete: 0, complete: 1 };
  const byDb = databases.map((name) => ({
    name,
    tables: [...tables.values()].filter((t) => t.database === name)
      .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.usedBy.length - a.usedBy.length || a.name.localeCompare(b.name)),
  })).filter((d) => d.tables.length);

  const all = [...tables.values()];
  const count = (state) => all.filter((t) => t.state === state).length;
  // Columns: complete when defined with no TODO, or not used
  const totals = {
    tables: all.length,
    columns: all.reduce((n, t) => n + t.columnList.length, 0),
    columnsComplete: all.reduce((n, t) => n + t.columnList.filter((c) => c.status === "defined" || c.status === "not_used").length, 0),
    complete: count("complete"), incomplete: count("incomplete"),
    incompleteUsed: all.filter((t) => t.state === "incomplete" && t.usedBy.length).length,
    reports: reportList.length,
    ready: reportList.filter((r) => r.readiness === "ready").length,
    gaps: reportList.filter((r) => r.readiness === "gaps").length,
  };
  return { databases: byDb, reports: reportList, totals, outOfScopeFile: OUT_OF_SCOPE_FILE, warnings };
}
