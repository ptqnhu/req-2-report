import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { KNOWLEDGE_DIR } from "./knowledgeBase.js";

// What the knowledge base knows and what it doesn't, for the Knowledge page. Every glossary term, table file, loan
// stage and the joins and gotchas files is one item, in one of three states:
//   open       it has open questions (a TODO, a `todo:` entry, or no meaning / SQL yet)
//   seen       filled in, but nobody has confirmed it (usually worked out from the data)
//   confirmed  `confirmed: true`, optionally with `confirmed_by: <who>`
// `ask: <team>` on an item, or on one `todo:` entry ({ question, ask }), says who can answer its questions.

const text = (v) => (v == null ? "" : String(v).replace(/\s+/g, " ").trim());
const list = (v) => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const isYaml = (f) => /\.ya?ml$/i.test(f);

/** Keys that hold the item's own text, so they say nothing about where in the item a TODO is. */
const PLAIN_KEYS = new Set(["meaning", "values", "sql", "columns", "notes", "sources", "codes", "note", "description"]);
/** Keys that aren't content: who confirmed it, who to ask, or the open-question list itself. */
const SKIP_KEYS = new Set(["todo", "ask", "confirmed", "confirmed_by", "term", "synonyms", "id", "phase", "kind", "next", "path"]);

/** "application-status.yaml" -> "Application status". */
const topicName = (file) => {
  const t = file.replace(/\.ya?ml$/i, "").replace(/[-_]+/g, " ");
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Tidy a question: one line, no stray closing bracket, a capital first letter. */
function tidy(q) {
  let s = text(q).replace(/^[:;,\-\s]+/, "");
  if (s.endsWith(")") && !s.includes("(")) s = s.slice(0, -1).trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The questions in one piece of text: each "TODO ..." up to the end of its sentence. A bare TODO ("Voucher: TODO")
 * becomes "<what comes before it>: not known yet", or null when nothing comes before it (the caller names the field).
 */
export function todosIn(s) {
  const out = [];
  for (const m of String(s).matchAll(/\bTODO\b([^]*?)(?=\.\s|\.$|\n\s*\n|$)/g)) {
    const q = tidy(m[1]);
    if (q) { out.push(q); continue; }
    const before = String(s).slice(0, m.index).split("\n").pop().replace(/[:\s\-(]+$/, "").trim();
    out.push(before ? `${tidy(before)}: not known yet` : null);
  }
  return out;
}

/** Where in an item a value sits, in words: the last one or two keys that aren't plain text holders or indexes. */
const where = (path) => path.filter((k) => typeof k === "string" && !PLAIN_KEYS.has(k)).slice(-2).join(" · ");

/**
 * Every TODO in a parsed YAML value, as { text, where }. A bare `key: TODO` takes its question from the comment on
 * that line in `raw` (`table: TODO  # which tables carry LoanNumber?`), else "<where>: not known yet".
 */
function collectTodos(value, raw, path = []) {
  if (typeof value === "string") {
    if (!/\bTODO\b/.test(value)) return [];
    const at = where(path);
    return todosIn(value).map((q) => {
      if (q) return { text: q, where: at };
      const key = [...path].reverse().find((k) => typeof k === "string");
      const comment = key && raw.match(new RegExp(`^\\s*-?\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\s*TODO\\s*#\\s*(.+)$`, "m"));
      // The `where` already names the field, so the text needn't repeat it
      const fallback = at ? "Not known yet" : `${tidy((key || "this").replace(/_/g, " "))}: not known yet`;
      return { text: comment ? tidy(comment[1]) : fallback, where: at };
    });
  }
  if (Array.isArray(value)) return value.flatMap((v, i) => collectTodos(v, raw, [...path, i]));
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([k, v]) => (SKIP_KEYS.has(k) ? [] : collectTodos(v, raw, [...path, k])));
  }
  return [];
}

/** An item's `todo:` list: strings, or { question, ask } to name who can answer that one. */
const todoList = (v) => list(v).map((t) => (t && typeof t === "object"
  ? { text: tidy(t.question ?? t.q ?? ""), ask: text(t.ask) }
  : { text: tidy(t) })).filter((t) => t.text);

/** One tracker item from its parts; `ask` fills in any question without its own. */
function item({ id, section, group, file, name, doc = {}, questions, stages = [], text: content = "" }) {
  const ask = text(doc.ask);
  const qs = questions.map((q) => ({ text: q.text, where: q.where || "", ask: q.ask || ask }));
  const confirmed = doc.confirmed === true;
  return {
    id, section, group, file, name, stages,
    state: qs.length ? "open" : confirmed ? "confirmed" : "seen",
    confirmed, confirmedBy: text(doc.confirmed_by), ask, questions: qs, text: content,
  };
}

const readText = (path) => readFile(path, "utf8").catch(() => null);

/** The loan stages, as items, and which stages use each glossary term and table. */
async function stageItems(dir) {
  const raw = await readText(join(dir, "loan-stages.yaml"));
  const byTerm = new Map();
  const byTable = new Map();
  if (raw == null) return { items: [], stages: [], byTerm, byTable };
  let doc;
  try { doc = parse(raw) || {}; } catch {
    return {
      items: [item({ id: "loan-stages.yaml", section: "Loan stages", group: "Loan stages", file: "loan-stages.yaml",
        name: "loan-stages.yaml", questions: [{ text: "The file isn't valid YAML, so its stages can't be read" }] })],
      stages: [], byTerm, byTable,
    };
  }
  const stages = list(doc.stages).filter((s) => s && text(s.id));
  const link = (map, key, id) => map.set(key.toLowerCase(), [...(map.get(key.toLowerCase()) || []), id]);
  const FIELDS = { enters_when: "The rule for being in this stage", date_column: "The date it reached this stage" };
  const items = stages.map((s) => {
    const id = text(s.id);
    for (const t of list(s.knowledge)) link(byTerm, text(t), id);
    for (const t of list(s.tables)) if (!/^TODO\b/i.test(text(t))) link(byTable, text(t), id);
    const questions = [...todoList(s.todo)];
    for (const [field, label] of Object.entries(FIELDS)) {
      if (!text(s[field]) || /^TODO\b/i.test(text(s[field]))) questions.push({ text: `${label} isn't known yet`, where: field });
    }
    const { enters_when, date_column, ...rest } = s;
    questions.push(...collectTodos(rest, raw).filter((q) => q.where !== "tables"));
    return item({ id: `stage:${id}`, section: "Loan stages", group: "Loan stages", file: "loan-stages.yaml",
      name: text(s.name) || id, doc: s, questions, stages: [id], text: JSON.stringify(s) });
  });
  return { items, stages: stages.map((s) => ({ id: text(s.id), name: text(s.name) || text(s.id) })), byTerm, byTable };
}

/** Every glossary term, one item each. */
async function glossaryItems(dir, byTerm) {
  const files = (await readdir(join(dir, "glossary")).catch(() => [])).filter(isYaml).sort();
  const items = [];
  for (const file of files) {
    const raw = await readText(join(dir, "glossary", file));
    const group = topicName(file);
    let entries;
    try { entries = parse(raw); } catch {
      items.push(item({ id: `glossary/${file}`, section: "Glossary", group, file: `glossary/${file}`, name: file,
        questions: [{ text: "The file isn't valid YAML, so its terms can't be read" }] }));
      continue;
    }
    for (const e of list(entries)) {
      const term = text(e?.term);
      if (!term) continue;
      const blank = (v) => !text(v) || /^TODO$/i.test(text(v));
      const { meaning, sql, ...rest } = e;
      const questions = [];
      if (blank(meaning)) questions.push({ text: "No meaning yet" });
      if (blank(sql) && !list(e.sources).length) questions.push({ text: "No SQL yet" });
      questions.push(...collectTodos({ ...rest, ...(blank(meaning) ? {} : { meaning }), ...(blank(sql) ? {} : { sql }) }, raw),
        ...todoList(e.todo));
      items.push(item({ id: `glossary/${file}#${term}`, section: "Glossary", group, file: `glossary/${file}`,
        name: term, doc: e, questions, stages: byTerm.get(term.toLowerCase()) || [], text: JSON.stringify(e) }));
    }
  }
  return items;
}

/** Every table file, one item each. */
async function tableItems(dir, byTable) {
  const items = [];
  for (const db of (await readdir(join(dir, "tables")).catch(() => [])).sort()) {
    for (const file of (await readdir(join(dir, "tables", db)).catch(() => [])).filter(isYaml).sort()) {
      const path = `tables/${db}/${file}`;
      const raw = (await readText(join(dir, path))) ?? "";
      const name = `${db}.dbo.${file.replace(/\.ya?ml$/i, "")}`;
      let doc;
      try { doc = parse(raw) || {}; } catch { doc = null; }
      const questions = doc
        ? [...collectTodos(doc, raw), ...todoList(doc.todo)]
        : [{ text: "The file isn't valid YAML" }];
      items.push(item({ id: path, section: "Tables", group: `${db} tables`, file: path, name, doc: doc || {},
        questions, stages: byTable.get(name.toLowerCase()) || [], text: raw }));
    }
  }
  return items;
}

/** joins.yaml and gotchas.md, one item each. */
async function otherItems(dir) {
  const items = [];
  const joins = await readText(join(dir, "joins.yaml"));
  if (joins != null) {
    let doc;
    try { doc = parse(joins) || {}; } catch { doc = null; }
    items.push(item({ id: "joins.yaml", section: "Other", group: "Joins & gotchas", file: "joins.yaml",
      name: "How the databases join", doc: doc || {},
      questions: doc ? [...collectTodos(doc, joins), ...todoList(doc.todo)] : [{ text: "The file isn't valid YAML" }], text: joins }));
  }
  const gotchas = await readText(join(dir, "gotchas.md"));
  if (gotchas != null) {
    const questions = gotchas.split("\n").filter((l) => /\bTODO\b/.test(l))
      .flatMap((l) => todosIn(l.replace(/^\s*(?:[-*]|\d+\.)\s*/, "")).map((q) => ({ text: q || "Not known yet" })));
    items.push(item({ id: "gotchas.md", section: "Other", group: "Joins & gotchas", file: "gotchas.md",
      name: "Gotchas", questions, text: gotchas }));
  }
  return items;
}

/**
 * Everything in knowledge/ as tracker items: { items, stages }. Items come stages first, then glossary topics,
 * tables by database, then joins and gotchas; `stages` ({ id, name }) names the stage ids items link to. `withText`
 * keeps each item's content as `text` (for finding what mentions what); otherwise it's left out.
 */
export async function loadKnowledgeTracker(dir = KNOWLEDGE_DIR, { withText = false } = {}) {
  const { items: stageList, stages, byTerm, byTable } = await stageItems(dir);
  const items = [
    ...stageList,
    ...(await glossaryItems(dir, byTerm)),
    ...(await tableItems(dir, byTable)),
    ...(await otherItems(dir)),
  ];
  if (!withText) for (const i of items) delete i.text;
  return { items, stages };
}
