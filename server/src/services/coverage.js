import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { readSchemaFile, SCHEMA_DIR } from "./ai/schema.js";
import { loadKnowledgeTracker } from "./knowledgeTracker.js";
import { loadColumnDictionary } from "./columnDictionary.js";

// How complete the knowledge base is, for the Coverage page. It measures two things:
//   tables   every table we know of (in a schema file, with a table file, or read by a report's SQL), in one of three
//            states: "confirmed" (complete: its table file is confirmed and every column in it is defined or not
//            used, with no TODO), "out" (not used: a line in tables/out-of-scope.yaml) or "needs" (incomplete: no
//            table file yet, open questions, not confirmed yet, or confirmed with columns still to do).
//            `detail` says which of those it is: "missing", "open", "seen", "columns", "confirmed" or "out".
//   reports  every golden query and SSRS sample, and whether the tables its SQL reads are all confirmed.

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
 * Each table: { name, state, detail, itemId, file, inSchema, why, questions, columns: { defined, todo, not_used,
 * undefined }, columnList: [{ column, status }], usedBy: [report id] }. state is "confirmed", "needs" or "out"; detail
 * is "confirmed", "columns", "seen", "open", "out" or "missing". Each report: { id, kind, name, request, verified, tables:
 * [{ database, table, state, detail }], readiness }, readiness being "ready" (every table confirmed) or "gaps".
 */
export async function loadCoverage(dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR) {
  const [{ items }, { rows }, { out, error }, reports] = await Promise.all([
    loadKnowledgeTracker(dir), loadColumnDictionary(dir, schemaDir), outOfScope(dir), reportFiles(dir),
  ]);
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
      tables.set(k, { database: db, name, state: "missing", itemId: null, file: null, inSchema: false, why: "", questions: 0,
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
    Object.assign(t, { state: i.state, itemId: i.id, file: i.file, questions: i.questions.length, columnList: [] });
  }
  for (const r of rows) tableOf(dbNames.get(r.database.toLowerCase()) || r.database, r.table).columnList.push({ column: r.column, status: r.status });
  // Complete only when every column is defined or not used, with no TODO: a confirmed file with columns still to do isn't
  for (const t of tables.values()) {
    if (t.state === "confirmed" && t.columnList.some((c) => c.status === "undefined" || c.status === "todo")) t.state = "columns";
  }
  // Out of scope, unless there's a table file after all
  for (const [k, why] of out) {
    const [db, ...rest] = k.split(".");
    const t = tableOf(dbNames.get(db) || db, rest.join("."));
    if (t.state === "missing") Object.assign(t, { state: "out", why });
  }

  // Three states; the finer one stays as `detail`, for saying why a table needs information
  const stateOf = (detail) => (detail === "confirmed" || detail === "out" ? detail : "needs");
  const settle = (t) => { if (!t.detail || t.state !== stateOf(t.detail)) { t.detail = t.state; t.state = stateOf(t.state); } };
  for (const t of tables.values()) settle(t);

  // The reports and the tables they read
  const reportList = reports.map((r) => {
    const used = tablesInSql(r.sql, databases, r.database).map(({ database, table }) => {
      const t = tableOf(database, tables.get(key(database, table))?.name || table);
      settle(t); // a table only a report names is new here: no decision yet
      if (!t.usedBy.includes(r.id)) t.usedBy.push(r.id);
      return t;
    });
    const readiness = !r.broken && used.length && used.every((t) => t.state === "confirmed") ? "ready" : "gaps";
    return {
      id: r.id, kind: r.kind, name: r.name, request: r.request, verified: r.verified, readiness, broken: r.broken,
      tables: used.map((t) => ({ database: t.database, table: t.name, state: t.state, detail: t.detail, itemId: t.itemId })),
    };
  });

  for (const t of tables.values()) {
    for (const c of t.columnList) t.columns[c.status] = (t.columns[c.status] || 0) + 1;
  }
  const STATE_ORDER = { needs: 0, confirmed: 1, out: 2 };
  const byDb = databases.map((name) => ({
    name,
    tables: [...tables.values()].filter((t) => t.database === name)
      .sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state] || b.usedBy.length - a.usedBy.length || a.name.localeCompare(b.name)),
  })).filter((d) => d.tables.length);

  const all = [...tables.values()];
  const count = (state) => all.filter((t) => t.state === state).length;
  // Columns of the tables in use: complete when not used, or defined with no TODO in a confirmed table file
  const inUse = all.filter((t) => t.state !== "out");
  const fileConfirmed = (t) => t.detail === "confirmed" || t.detail === "columns";
  const totals = {
    tables: all.length,
    columns: inUse.reduce((n, t) => n + t.columnList.length, 0),
    columnsComplete: inUse.reduce((n, t) => n + t.columnList
      .filter((c) => c.status === "not_used" || (c.status === "defined" && fileConfirmed(t))).length, 0),
    needs: count("needs"), confirmed: count("confirmed"), out: count("out"),
    needsUsed: all.filter((t) => t.state === "needs" && t.usedBy.length).length,
    reports: reportList.length,
    ready: reportList.filter((r) => r.readiness === "ready").length,
    gaps: reportList.filter((r) => r.readiness === "gaps").length,
  };
  return { databases: byDb, reports: reportList, totals, outOfScopeFile: OUT_OF_SCOPE_FILE, warnings };
}
