import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { parse } from "yaml";
import { KNOWLEDGE_DIR, knowledgeFiles, readText } from "./knowledge.js";

// The schemas and knowledge base split into pieces, so a request can be sent only the ones it needs:
// - always: joins.yaml and gotchas.md, small and needed by almost every query
// - topics: each glossary file and every other top-level knowledge file
// - tables: each table or view, its line from the schema file plus its notes file under knowledge/tables/ if any
// A selection is { everything: true } or { topics: Set, tables: Set } of lowercased ids.

export const ALWAYS = new Set(["joins.yaml", "gotchas.md"]);
export const EVERYTHING = Object.freeze({ everything: true });

const lower = (s) => String(s).toLowerCase();
const TABLE_LINE = /^(\S+) \((table|view)\): /;

/** A schema file's text as table lines ({ name: "dbo.loan", line }) and foreign keys ({ from, to, line }, two-part names). */
export function splitSchema(text) {
  const tables = [], foreignKeys = [];
  let inKeys = false;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^foreign keys:\s*$/i.test(line.trim())) { inKeys = true; continue; }
    const table = line.match(TABLE_LINE);
    if (table) { tables.push({ name: table[1], line }); continue; }
    const fk = inKeys && line.trim().match(/^(\S+)\.[^.\s]+\s*->\s*(\S+)\.[^.\s]+$/);
    if (fk) foreignKeys.push({ from: fk[1], to: fk[2], line: line.trim() });
  }
  return { tables, foreignKeys };
}

/** Text squeezed onto one line and cut to `max` characters. */
const oneLine = (s, max) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

const parseYaml = (text) => { try { return parse(text); } catch { return null; } };

/** The first lines of a file's opening `#` comment block, without box-drawing rules: what the file is about. */
function header(raw) {
  const out = [];
  for (const line of raw.replace(/^﻿/, "").split(/\r?\n/)) {
    if (!/^\s*#/.test(line)) break;
    const t = line.replace(/^\s*#+/, "").replace(/[═─]+/g, " ").trim();
    if (t) out.push(t);
    if (out.length === 2) break;
  }
  return out.join(" ");
}

/** A topic for the router's map: its header, then each glossary term with its synonyms. */
function topicSummary(raw, text) {
  const doc = parseYaml(text);
  const terms = Array.isArray(doc)
    ? doc.filter((t) => t?.term).map((t) => (t.synonyms?.length ? `${t.term} (${[].concat(t.synonyms).join(", ")})` : t.term))
    : [];
  return [oneLine(header(raw), 300).replace(/\.$/, ""), terms.length ? `Terms: ${terms.join("; ")}` : ""].filter(Boolean).join(". ");
}

/**
 * Everything the AI could be sent, in pieces. `databases` is [{ database, sqlName, schema }] (sqlName: the database's
 * name where the report runs). Returns { databases: [{ database, sqlName, schema, foreignKeys }], tables, pieces }:
 * `tables` [{ id: "NLS.dbo.loanacct", database, line, notes, summary }] (line null when only its notes exist), and
 * `pieces` the knowledge files in the order they're sent, [{ path, text, kind: "always"|"topic"|"table", id, summary }].
 */
export async function loadIndex(databases, dir = KNOWLEDGE_DIR) {
  const tables = new Map();
  const dbs = databases.map(({ database, sqlName, schema }) => {
    const split = splitSchema(schema);
    for (const t of split.tables) {
      const id = `${database}.${t.name}`;
      tables.set(lower(id), { id, database, line: t.line, notes: null, summary: "" });
    }
    return { database, sqlName: sqlName || database, schema, foreignKeys: split.foreignKeys };
  });

  const pieces = [];
  for (const f of await knowledgeFiles(databases.map((d) => d.database), dir)) {
    const text = await readText(join(dir, f.path));
    if (!text) continue;
    if (f.kind === "table") {
      const doc = parseYaml(text);
      const twoPart = doc?.name ? String(doc.name).split(".").slice(-2).join(".") : `dbo.${basename(f.path).replace(/\.ya?ml$/i, "")}`;
      const id = `${f.database}.${twoPart}`;
      if (!tables.has(lower(id))) tables.set(lower(id), { id, database: f.database, line: null, notes: null, summary: "" });
      const table = tables.get(lower(id));
      table.notes = f.path;
      const key = Array.isArray(doc?.primary_key) && doc.primary_key.length ? `key: ${doc.primary_key.join(" + ")}` : "";
      table.summary = oneLine([key, doc?.row_means, doc?.use_for].filter(Boolean).join("; "), 220);
      pieces.push({ path: f.path, text, kind: "table", id: table.id });
    } else if (ALWAYS.has(lower(f.path))) {
      pieces.push({ path: f.path, text, kind: "always", id: f.path });
    } else {
      const raw = await readFile(join(dir, f.path), "utf8").catch(() => "");
      pieces.push({ path: f.path, text, kind: "topic", id: f.path, summary: topicSummary(raw, text) });
    }
  }
  return { databases: dbs, tables: [...tables.values()], pieces };
}

/** The ids in `ids` that `known` has (ignoring case), lowercased. */
const knownIds = (ids, known) => new Set([].concat(ids || []).map(lower).filter((id) => known.has(id)));

/** A selection made only of ids the index has: { everything } or { topics, tables } sets of lowercased ids. */
export function toSelection(index, { everything, topics, tables } = {}) {
  if (everything) return EVERYTHING;
  return {
    topics: knownIds(topics, new Set(index.pieces.filter((p) => p.kind === "topic").map((p) => lower(p.id)))),
    tables: knownIds(tables, new Set(index.tables.map((t) => lower(t.id)))),
  };
}

/** Both selections together. */
export function mergeSelections(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.everything || b.everything) return EVERYTHING;
  return { topics: new Set([...a.topics, ...b.topics]), tables: new Set([...a.tables, ...b.tables]) };
}

/** The tables of the index that `text` names with three-part names (APM.dbo.loan, [Repl_APM].[dbo].[loan]), lowercased ids. */
export function tablesNamed(index, text) {
  const known = new Set(index.tables.map((t) => lower(t.id)));
  const found = new Set();
  for (const db of index.databases) {
    const names = [...new Set([db.database, db.sqlName])].map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    const re = new RegExp(`(?<![\\w\\[])\\[?(?:${names})\\]?\\.\\[?(\\w+)\\]?\\.\\[?(\\w+)\\]?`, "gi");
    for (const m of String(text || "").matchAll(re)) {
      const id = lower(`${db.database}.${m[1]}.${m[2]}`);
      if (known.has(id)) found.add(id);
    }
  }
  return found;
}

/**
 * `selection` plus the tables its topics' definitions name, and the tables named in `texts` (the conversation and the
 * query in the editor), so a picked term always comes with the tables its SQL reads.
 */
export function expandSelection(index, selection, texts = []) {
  if (selection.everything) return selection;
  const tables = new Set(selection.tables);
  const sources = [...index.pieces.filter((p) => p.kind === "topic" && selection.topics.has(lower(p.id))).map((p) => p.text), ...texts];
  for (const text of sources) for (const id of tablesNamed(index, text)) tables.add(id);
  return { topics: selection.topics, tables };
}

/**
 * What the AI is sent for a selection: { databases: [{ database, sqlName, schema }], knowledge, partial }, in the shape
 * writeQuery takes. A database none of whose tables are picked is left out.
 */
export function buildContext(index, selection) {
  const all = selection.everything;
  const picked = (id) => all || selection.tables.has(lower(id));
  const databases = [];
  for (const db of index.databases) {
    if (all) { databases.push({ database: db.database, sqlName: db.sqlName, schema: db.schema }); continue; }
    const chosen = index.tables.filter((t) => t.database === db.database && t.line && picked(t.id));
    if (!chosen.length) continue;
    const names = new Set(chosen.map((t) => lower(t.id.slice(db.database.length + 1))));
    const keys = db.foreignKeys.filter((fk) => names.has(lower(fk.from)) && names.has(lower(fk.to)));
    const schema = chosen.map((t) => t.line).join("\n") + (keys.length ? `\n\nForeign keys:\n${keys.map((k) => k.line).join("\n")}` : "");
    databases.push({ database: db.database, sqlName: db.sqlName, schema });
  }
  const sent = index.pieces.filter((p) => all || p.kind === "always" || (p.kind === "topic" ? selection.topics.has(lower(p.id)) : picked(p.id)));
  return { databases, knowledge: sent.map((p) => `### ${p.path}\n${p.text}`).join("\n\n"), partial: !all };
}

/** A selection as the client keeps it with an answer: { everything: true } or { topics: [...], tables: [...] }. */
export function selectionToJson(index, selection) {
  if (selection.everything) return { everything: true };
  return {
    topics: index.pieces.filter((p) => p.kind === "topic" && selection.topics.has(lower(p.id))).map((p) => p.id),
    tables: index.tables.filter((t) => selection.tables.has(lower(t.id))).map((t) => t.id),
  };
}
