import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { parse, parseDocument } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { readSchemaFile } from "./ai/schema.js";
import { splitSchema } from "./ai/context.js";
import { askJson } from "./ai/queryWriter.js";
import { loadKnowledgeTracker } from "./knowledgeTracker.js";
import { HttpError } from "../lib/errors.js";

// Reading, editing and AI-refining one item of the knowledge base for the Knowledge page. An item is a glossary term
// or a loan stage (one entry in a YAML list) or a whole file (a table file, joins.yaml, gotchas.md). Saving replaces
// only that entry's lines, so the rest of the file (comments, layout) stays exactly as it was, and keeps a copy of
// the old file in knowledge/.history/, since these files aren't in git.

const text = (v) => (v == null ? "" : String(v).trim());
const hash = (s) => createHash("sha1").update(s).digest("hex");
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A file's text with LF line endings and no BOM, and how to put them back. */
async function readRaw(path) {
  let raw;
  try { raw = await readFile(path, "utf8"); } catch { throw new HttpError(404, "That knowledge file is missing. Reload the page."); }
  const bom = raw.startsWith("﻿");
  const crlf = raw.includes("\r\n");
  return { raw, body: raw.replace(/^﻿/, "").replace(/\r\n/g, "\n"), restore: (s) => (bom ? "﻿" : "") + (crlf ? s.replace(/\n/g, "\r\n") : s) };
}

/**
 * Where an item lives: { file, entry } where entry is { list: [...path to the YAML list], match } for one list entry,
 * or null for a whole file. Only ids the tracker lists are accepted, so a request can never name another path.
 */
function locate(id, items) {
  const item = items.find((i) => i.id === id);
  if (!item) throw new HttpError(404, "That item isn't in the knowledge base any more. Reload the page.");
  if (id.startsWith("glossary/") && id.includes("#")) {
    const term = id.slice(id.indexOf("#") + 1);
    return { item, file: item.file, entry: { list: [], key: "term", match: term } };
  }
  if (id.startsWith("stage:")) return { item, file: item.file, entry: { list: ["stages"], key: "id", match: id.slice(6) } };
  return { item, file: item.file, entry: null };
}

/** The YAML list an entry is in, and the entry's index in it. */
function findEntry(doc, entry) {
  const seq = entry.list.length ? doc.getIn(entry.list, true) : doc.contents;
  const items = seq?.items || [];
  const index = items.findIndex((n) => text(n?.get?.(entry.key)) === entry.match);
  if (index < 0) throw new HttpError(404, "That entry isn't in its file any more. Reload the page.");
  return { seq, index, node: items[index] };
}

/** An entry's lines from the file, moved left to column 0 for editing: { text, start, end, indent, tail }. */
function entrySlice(body, node) {
  const [start, end] = node.range;
  const indent = start - body.lastIndexOf("\n", start - 1) - 1;
  const slice = body.slice(start, end);
  const tail = slice.match(/\s*$/)[0];
  const lines = slice.slice(0, slice.length - tail.length).split("\n");
  const pad = " ".repeat(indent);
  const out = [lines[0], ...lines.slice(1).map((l) => (l.startsWith(pad) ? l.slice(indent) : l.trimStart()))].join("\n");
  return { text: out, start, end, indent, tail };
}

/** Parsed YAML as plain data that keeps key order: maps become { map: [[key, value], ...] }. */
function ordered(v) {
  if (v instanceof Map) return { map: [...v].map(([k, x]) => [String(k), ordered(x)]) };
  if (Array.isArray(v)) return v.map(ordered);
  return v;
}

const isMd = (file) => /\.md$/i.test(file);

/** Words to look for when finding what mentions an item: a term's name, or a table's full name. */
function namesOf(item) {
  if (item.section === "Glossary") return [item.name];
  if (item.section === "Tables") return [item.name];
  return [];
}

/** A matcher for a name in text: whole words; a term with capitals matches case-sensitively, a table name never. */
function matcher(name, { table } = {}) {
  const flags = table || name === name.toLowerCase() ? "i" : "";
  return new RegExp(`(^|[^\\w.])${escapeRe(name)}(?![\\w])`, flags);
}

/**
 * What an item is connected to: the stages that use it, the tables and terms its text names, the items that name it,
 * and the gotchas lines that mention it. Items are given by id; tables with no file of their own by name.
 */
function relatedTo(item, items, gotchas) {
  const tableIds = new Map(items.filter((i) => i.section === "Tables").map((i) => [i.name.toLowerCase(), i.id]));
  const own = item.text || "";
  const tables = [...new Set([...own.matchAll(/\b(APM|NLS|GenesysCloud)\.dbo\.(\w+)/gi)].map((m) => `${m[1]}.dbo.${m[2]}`))]
    .filter((t) => t.toLowerCase() !== item.name.toLowerCase())
    .map((t) => ({ id: tableIds.get(t.toLowerCase()) || null, name: t }));
  const terms = items.filter((i) => i.section === "Glossary" && i.id !== item.id && i.name.length >= 4);
  const mentions = terms.filter((t) => matcher(t.name).test(own)).map((t) => t.id).slice(0, 40);
  const names = namesOf(item);
  const mentionedBy = names.length
    ? items.filter((i) => i.id !== item.id && i.section !== "Other" && !item.stages.some((s) => i.id === `stage:${s}`)
      && names.some((n) => matcher(n, { table: item.section === "Tables" }).test(i.text || ""))).map((i) => i.id).slice(0, 40)
    : [];
  const gotchaLines = names.length
    ? gotchas.split("\n").filter((l) => names.some((n) => matcher(n, { table: item.section === "Tables" }).test(l)))
      .map((l) => l.replace(/^\s*(?:[-*]|\d+\.)\s*/, "").trim()).filter(Boolean).slice(0, 20)
    : [];
  return { stages: item.stages, tables, mentions, mentionedBy, gotchas: gotchaLines };
}

/**
 * One item for the detail view: { id, name, file, format, text, version, value, related }. `text` is what the editor
 * shows (the entry's YAML at column 0, or the whole file), `version` identifies the file as read, so a save can tell
 * when the file changed since, and `value` is the parsed content in order (null for Markdown).
 */
export async function readItem(id, dir = KNOWLEDGE_DIR) {
  const { items } = await loadKnowledgeTracker(dir, { withText: true });
  const { item, file, entry } = locate(id, items);
  const { body } = await readRaw(join(dir, file));
  let editable = body;
  if (entry) {
    const doc = parseDocument(body);
    editable = entrySlice(body, findEntry(doc, entry).node).text;
  }
  let value = null;
  if (!isMd(file)) { try { value = ordered(parse(editable, { mapAsMap: true })); } catch { value = null; } }
  const gotchas = await readFile(join(dir, "gotchas.md"), "utf8").catch(() => "");
  const { text: _t, ...shown } = item;
  return { ...shown, format: isMd(file) ? "markdown" : "yaml", text: editable, version: hash(body), value,
    related: relatedTo(item, items, gotchas) };
}

/** Checks edited YAML for an item: it parses, and an entry keeps a name and id that no other entry in its file has. */
function checkYaml(edited, entry, siblings) {
  const doc = parseDocument(edited);
  if (doc.errors.length) throw new HttpError(422, `That isn't valid YAML: ${doc.errors[0].message.split("\n")[0]}`);
  if (!entry) return;
  const value = doc.toJS();
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new HttpError(422, `An entry must be a set of fields, starting with ${entry.key}:`);
  }
  const key = text(value[entry.key]);
  if (!key) throw new HttpError(422, `Keep the entry's ${entry.key}: line.`);
  if (siblings.some((s, i) => i !== siblings.self && text(s?.get?.(entry.key)) === key)) {
    throw new HttpError(422, `Another entry in this file is already called "${key}".`);
  }
  if (entry.key === "id" && !text(value.phase)) throw new HttpError(422, "Keep the stage's phase: line.");
  return key;
}

/**
 * Saves an edited item: replaces only its entry's lines (or the whole file), after checking the file hasn't changed
 * since `version` and the result still parses. The old file is copied to knowledge/.history/ first. Returns { id },
 * which changes when a term or stage is renamed.
 */
export async function saveItem(id, edited, version, dir = KNOWLEDGE_DIR) {
  const { items } = await loadKnowledgeTracker(dir);
  const { file, entry } = locate(id, items);
  const path = join(dir, file);
  const { raw, body, restore } = await readRaw(path);
  if (hash(body) !== version) {
    throw new HttpError(409, "Someone changed this file since you opened it. Copy your edit, reload, and try again.");
  }
  const clean = String(edited).replace(/\r\n/g, "\n").replace(/\s+$/, "");
  let next;
  let newId = id;
  if (entry) {
    const doc = parseDocument(body);
    const { seq, index, node } = findEntry(doc, entry);
    const siblings = Object.assign([...seq.items], { self: index });
    const key = checkYaml(clean, entry, siblings);
    const { start, end, indent, tail } = entrySlice(body, node);
    const pad = " ".repeat(indent);
    const placed = clean.split("\n").map((l, i) => (i === 0 || !l ? l : pad + l)).join("\n");
    // A line break after the entry only when what follows doesn't start with one, so saving the last entry in a
    // file doesn't add a blank line at its end each time
    const rest = body.slice(end);
    next = body.slice(0, start) + placed + (tail || (rest === "" || rest.startsWith("\n") ? "" : "\n")) + rest;
    newId = id.startsWith("stage:") ? `stage:${key}` : `${file}#${key}`;
  } else {
    if (!isMd(file)) checkYaml(clean, null);
    next = `${clean}\n`;
  }
  if (!isMd(file)) {
    const check = parseDocument(next);
    if (check.errors.length) throw new HttpError(422, `The file wouldn't be valid YAML after this edit: ${check.errors[0].message.split("\n")[0]}`);
  }
  if (next === body) return { id: newId, changed: false };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backup = join(dir, ".history", `${file.replace(/[\\/]/g, "__")}.${stamp}.bak`);
  await mkdir(dirname(backup), { recursive: true });
  await writeFile(backup, raw, "utf8");
  await writeFile(path, restore(next), "utf8");
  return { id: newId, changed: true };
}

/**
 * An item's text with its `confirmed:` and `confirmed_by:` replaced: `{ by }` sets `confirmed: true` (and
 * `confirmed_by: <by>` when `by` isn't blank); null removes both. A block entry or file has its old lines dropped and
 * the new ones added at its end so nothing else moves; a one-line `{ ... }` entry is changed inside its braces.
 */
function withConfirmed(itemText, confirm) {
  const who = confirm ? text(confirm.by).replace(/\s+/g, " ") : "";
  if (/^\s*\{/.test(itemText)) {
    const doc = parseDocument(itemText);
    if (confirm) doc.set("confirmed", true); else doc.delete("confirmed");
    if (who) doc.set("confirmed_by", who); else doc.delete("confirmed_by");
    return doc.toString({ lineWidth: 0 }).trim();
  }
  const kept = itemText.split("\n").filter((l) => !/^confirmed(_by)?\s*:/.test(l)).join("\n").replace(/\s+$/, "");
  return confirm ? `${kept}\nconfirmed: true${who ? `\nconfirmed_by: ${JSON.stringify(who)}` : ""}` : kept;
}

/** Reads a YAML item for confirming or unconfirming it; Markdown has nowhere to say it. */
async function readYamlItem(id, dir) {
  const detail = await readItem(id, dir);
  if (detail.format !== "yaml") throw new HttpError(422, "Only YAML items can be marked confirmed.");
  return detail;
}

/**
 * Marks an item confirmed (`confirmed: true`, and `confirmed_by: <by>` unless blank), replacing any old ones, and
 * saves it like an edit (version check, backup). An item with open questions has to have them answered first.
 */
export async function confirmItem(id, by, version, dir = KNOWLEDGE_DIR) {
  const detail = await readYamlItem(id, dir);
  if (detail.questions.length) throw new HttpError(422, "Answer this item's open questions before confirming it.");
  return saveItem(id, withConfirmed(detail.text, { by }), version, dir);
}

/** Takes an item's confirmation back: removes `confirmed:` and `confirmed_by:`, saved like an edit (with a backup). */
export async function unconfirmItem(id, version, dir = KNOWLEDGE_DIR) {
  const detail = await readYamlItem(id, dir);
  return saveItem(id, withConfirmed(detail.text, null), version, dir);
}

export const REFINE_INSTRUCTIONS =`You help analysts at LoanMart keep up the knowledge base that a SQL-writing assistant
reads: business terms, loan stages and table notes, written in YAML (Markdown for gotchas.md). You edit ONE item at a
time and return the whole item, edited, in the same format.

- Change only what the request asks, plus what follows directly from it. Keep the same keys, key order and style.
- Use only facts from the request, the item itself and the reference material. Never invent codes, values, column
  names, dates or business rules. If something stays unclear, keep or add a TODO question rather than guess.
- When the request answers a TODO or a question in a todo: list, remove that question and write the answer into the
  right field. Write the actual rule (the SQL condition, the codes and what they mean), not just a name.
- Plain business English, short sentences. No hedging words (probably, looks like) in descriptions: put the doubt in
  a todo question instead.
- In a table file, keep every column under columns: and not_used:, even one that is only a TODO. A column may move
  between the two, but never drop one.
- Never add or change confirmed: or confirmed_by: unless the request says plainly that it is confirmed, and by whom.
- Return a list entry without its leading "- ", starting at column 0, exactly as the editor shows it.
- If the request is a question rather than a change, return the item unchanged and answer in the summary.
- summary: one or two sentences on what you changed, and what is still open.
- still_open: the item's questions that are still unanswered after your edit, as they now read in the item.`;

/** Added when the analyst asks for a refined, concise definition (the "Answer questions" and "Refine definition" forms). */
export const CONCISE_INSTRUCTIONS = `Make the definition refined and concise (after folding in anything the analyst gave):
- The meaning opens with one plain sentence saying what it is in business terms, then the rule a report needs (the
  SQL condition, the codes and what they mean, which date to use), then only the caveats that change a query.
- Merge overlapping sentences, cut repetition, filler and history that doesn't affect a query. Prefer short bullets
  ("- ") over long paragraphs when there are several cases.
- Keep every fact, code, value and caveat that matters; never drop one to save words. Never shorten SQL.
- Keep the other fields (synonyms, sql, date_column...) and their order; tidy their wording only if it's unclear.`;

export const REFINE_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", description: "The whole item, edited, in the same format." },
    summary: { type: "string", description: "What changed, and what is still open." },
    still_open: { type: "array", items: { type: "string" }, description: "Questions still unanswered after the edit." },
  },
  required: ["text", "summary", "still_open"],
  additionalProperties: false,
};

/** The opening comment block of a file: what its fields mean (loan-stages.yaml documents every stage field there). */
const headerOf = (body) => body.split("\n").filter((l, i, all) => all.slice(0, i + 1).every((x) => /^\s*(#|$)/.test(x))).join("\n").trim();

/**
 * Reference material for refining an item: how the knowledge base is written (README), its file's header, the
 * schema lines of the tables it names, and the items it names or that name it. Cut to `max` characters.
 */
async function refineContext(detail, dir, max = 80_000) {
  const parts = [];
  const readme = await readFile(join(dir, "README.md"), "utf8").catch(() => "");
  if (readme) parts.push(`## How the knowledge base is written (knowledge/README.md)\n${readme}`);
  const { body } = await readRaw(join(dir, detail.file)).catch(() => ({ body: "" }));
  const header = headerOf(body);
  if (header) parts.push(`## The header of ${detail.file}\n${header}`);

  const schemaLines = [];
  const byDb = new Map();
  for (const t of [...detail.related.tables, ...(detail.section === "Tables" ? [{ name: detail.name }] : [])]) {
    const [db, , table] = t.name.split(".");
    if (!byDb.has(db)) byDb.set(db, splitSchema((await readSchemaFile(db)) || "").tables);
    const line = byDb.get(db).find((x) => x.name.toLowerCase() === `dbo.${table}`.toLowerCase());
    if (line) schemaLines.push(`${db}.${line.line}`);
  }
  if (schemaLines.length) parts.push(`## Schema of the tables it names\n${schemaLines.join("\n")}`);

  const { items } = await loadKnowledgeTracker(dir, { withText: true });
  const byId = new Map(items.map((i) => [i.id, i]));
  const linked = [...new Set([
    ...detail.related.tables.map((t) => t.id).filter(Boolean),
    ...detail.related.mentions, ...detail.related.mentionedBy.slice(0, 15),
    ...detail.related.stages.map((s) => `stage:${s}`),
  ])].map((id) => byId.get(id)).filter((i) => i && i.id !== detail.id);
  for (const i of linked) parts.push(`## Related: ${i.name} (${i.file})\n${(i.text || "").slice(0, 6000)}`);

  let out = parts.join("\n\n");
  if (out.length > max) out = `${out.slice(0, max)}\n…(cut)`;
  return out;
}

/** The column names a table file lists under columns: and not_used: (empty when it doesn't parse). */
function columnNames(yamlText) {
  let doc;
  try { doc = parse(yamlText); } catch { return []; }
  const keys = (m) => (m && typeof m === "object" && !Array.isArray(m) ? Object.keys(m) : []);
  return [...keys(doc?.columns), ...keys(doc?.not_used)];
}

/** The analyst's answers as a list for the prompt; blank answers are left out (those questions stay open). */
const answerList = (answers) => (answers || [])
  .filter((a) => text(a?.answer))
  .map((a) => `- Question${a.where ? ` (${a.where})` : ""}: ${text(a.question)}\n  Answer: ${String(a.answer).trim()}`)
  .join("\n");

/**
 * Asks the AI to refine an item's draft: { text, summary, stillOpen }. `draft` is what's in the editor now. `input` is
 * the request (a string), or { request, answers: [{ question, where, answer }], notes, concise }: answers to the
 * item's open questions and anything else the analyst knows, to fold in, and with `concise` a rewrite into a refined,
 * concise definition. The answer is checked to parse before it's returned; nothing is saved.
 */
export async function refineItem(id, draft, input, options, dir = KNOWLEDGE_DIR) {
  const { request = "", answers = [], notes = "", concise = false } = typeof input === "string" ? { request: input } : input || {};
  const detail = await readItem(id, dir);
  const questions = detail.questions.map((q) => `- ${q.where ? `${q.where}: ` : ""}${q.text}`).join("\n");
  const fence = detail.format === "markdown" ? "markdown" : "yaml";
  const given = answerList(answers);
  const content = [
    `The item: ${detail.name} (${detail.file}).`,
    `What's in the editor now:\n\`\`\`${fence}\n${draft}\n\`\`\``,
    questions ? `Its open questions:\n${questions}` : "",
    given ? `The analyst's answers. Fold each into the right field and remove the question it answers; questions without an answer stay open:\n${given}` : "",
    text(notes) ? `More from the analyst, to work in where it belongs:\n${String(notes).trim()}` : "",
    text(request) ? `The request:\n${String(request).trim()}` : "",
    concise ? CONCISE_INSTRUCTIONS : "",
  ].filter(Boolean).join("\n\n");
  const system = [{ text: REFINE_INSTRUCTIONS }, { text: await refineContext(detail, dir) }];
  const out = await askJson({ system, schema: REFINE_SCHEMA, messages: [{ role: "user", content }] }, options);
  const textOut = String(out?.text ?? "").replace(/^```\w*\n|\n```\s*$/g, "").replace(/\s+$/, "");
  if (!textOut) throw new HttpError(502, "The AI assistant didn't return the item. Try again.");
  if (detail.format === "yaml" && parseDocument(textOut).errors.length) {
    throw new HttpError(502, "The AI assistant's version isn't valid YAML. Try again, or make the change by hand.");
  }
  if (detail.section === "Tables" && detail.format === "yaml") {
    const kept = new Set(columnNames(textOut));
    const lost = columnNames(draft).filter((c) => !kept.has(c));
    if (lost.length) {
      throw new HttpError(502, `The AI assistant's version left out ${lost.length === 1 ? "a column" : `${lost.length} columns`} (${lost.join(", ")}). Try again, or make the change by hand.`);
    }
  }
  const stillOpen = Array.isArray(out?.still_open) ? out.still_open.map(text).filter(Boolean) : [];
  return { text: textOut, summary: text(out?.summary), stillOpen };
}
