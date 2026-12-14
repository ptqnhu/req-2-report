import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { isMap, isScalar, Pair, parse, parseDocument, Scalar, stringify, YAMLMap } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { readSchemaFile, SCHEMA_DIR } from "./ai/schema.js";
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
  await writeWithBackup(dir, file, raw, restore(next));
  return { id: newId, changed: true };
}

const backupPrefix = (file) => `${file.replace(/[\\/]/g, "__")}.`;

/** Copies the old file to knowledge/.history/, then writes the new one. Returns the copy's file name. */
async function writeWithBackup(dir, file, raw, next) {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const name = `${backupPrefix(file)}${stamp}.bak`;
  const backup = join(dir, ".history", name);
  await mkdir(dirname(backup), { recursive: true });
  await writeFile(backup, raw, "utf8");
  await writeFile(join(dir, file), next, "utf8");
  return name;
}

/** The version a file's text has, as readItem and the column dictionary give it: the hash of it with LF and no BOM. */
export const versionOf = (raw) => hash(String(raw).replace(/^﻿/, "").replace(/\r\n/g, "\n"));

export const COLUMN_STATUSES = ["undefined", "not_used", "defined"];

/**
 * The schema file's data type for a column of the table file's table (tables/<db>/<table>.yaml): its type ("" when
 * the line gives none), or null when the schema file doesn't list the column.
 */
async function schemaColumn(file, column, schemaDir) {
  const [, db, f] = file.split("/");
  const table = f.replace(/\.ya?ml$/i, "").toLowerCase();
  for (const line of String((await readSchemaFile(db, schemaDir)) || "").split(/\r?\n/)) {
    const m = line.match(/^(?:\w+\.)?(\w+) \((?:table|view)\):\s*(.*)$/);
    if (m && m[1].toLowerCase() === table) {
      for (const p of m[2].split(",")) {
        const [name, ...type] = p.trim().split(/\s+/);
        if (name && name.toLowerCase() === column.toLowerCase()) return type.join(" ");
      }
      return null;
    }
  }
  return null;
}

/** The sections of a table file whose keys are column names. */
const COLUMN_SECTIONS = ["columns", "not_used", "incomplete"];

/**
 * Where a column is in a table file: { section, name, first, last, indent, value, block } (its first and last line,
 * and block: its lines moved left to column 0), or null when the file doesn't list it.
 */
function findColumn(body, doc, column) {
  const lines = body.split("\n");
  const lineOf = (offset) => body.slice(0, offset).split("\n").length - 1;
  const tops = doc.contents?.items || [];
  for (const section of COLUMN_SECTIONS) {
    const at = tops.findIndex((p) => text(p.key?.value) === section);
    const map = tops[at]?.value;
    const i = map?.items?.findIndex((p) => text(p.key?.value).toLowerCase() === column.toLowerCase()) ?? -1;
    if (i < 0) continue;
    const pair = map.items[i];
    if (map.flow) throw new HttpError(422, `${section}: is written on one line in this file. Change it in the Knowledge quest instead.`);
    const first = lineOf(pair.key.range[0]);
    // Up to its value's end, but never into the next column or section: a comment after its last value can stretch
    // the value's range onto the next key's line. Blank lines after it stay where they are.
    const next = map.items[i + 1]?.key?.range?.[0] ?? tops[at + 1]?.key?.range?.[0];
    let last = lineOf(Math.max(pair.key.range[1], pair.value?.range?.[1] ?? 0) - 1);
    if (next != null) last = Math.min(last, lineOf(next) - 1);
    while (last > first && !lines[last].trim()) last--;
    const indent = lines[first].length - lines[first].trimStart().length;
    return { section, first, last, indent, name: text(pair.key.value), value: pair.value,
      block: lines.slice(first, last + 1).map((l) => l.slice(Math.min(indent, l.length - l.trimStart().length))) };
  }
  return null;
}

/** A column's data type as its table file gives it (its type: field), or "". */
const typeIn = (value) => (isMap(value) ? text(value.get("type")) : "");

/**
 * A column's lines (at column 0, `name:` first) with its data type `t` written under it as type:, right after its
 * meaning:, or taken out when `t` is blank. A one-line definition becomes meaning: and type:, and goes back to one
 * line when its type is taken out.
 */
export function withType(block, name, t) {
  const one = parseDocument(block.join("\n"));
  const pair = one.contents?.items?.[0];
  const node = pair?.value;
  if (isMap(node)) {
    if (node.flow) throw new HttpError(422, `${name} is written on one line in this file. Change it in the Knowledge quest instead.`);
    const at = node.items.findIndex((p) => text(p.key?.value) === "type");
    if (t && at >= 0) node.items[at].value = new Scalar(t);
    else if (t) node.items.splice(node.items.findIndex((p) => text(p.key?.value) === "meaning") + 1, 0, new Pair(new Scalar("type"), new Scalar(t)));
    else if (at >= 0) node.items.splice(at, 1);
    else return block;
    if (!t && !node.items.length) pair.value = new Scalar("");
    else if (!t && node.items.length === 1 && text(node.items[0].key?.value) === "meaning" && isScalar(node.items[0].value)) {
      pair.value = node.items[0].value;
    }
  } else {
    if (!t) return block;
    const map = new YAMLMap();
    if (text(node?.value)) map.items.push(new Pair(new Scalar("meaning"), node));
    map.items.push(new Pair(new Scalar("type"), new Scalar(t)));
    pair.value = map;
  }
  return one.toString({ lineWidth: 0 }).replace(/\n$/, "").split("\n");
}

/**
 * Puts a column's lines (`block`, at column 0) under the section `target` of a table file's lines `out`, after its
 * last column, adding the section (before not_used:, incomplete: or confirmed:, else at the end) when it isn't there.
 */
function placeUnder(out, target, block) {
  const again = parseDocument(out.join("\n"));
  const pair = again.contents?.items?.find((p) => text(p.key?.value) === target);
  const outBody = out.join("\n");
  const lineIn = (offset) => outBody.slice(0, offset).split("\n").length - 1;
  let at;
  let indent = 2;
  if (pair?.value?.items?.length) {
    if (pair.value.flow) throw new HttpError(422, `${target}: is written on one line in this file. Change it in the Knowledge quest instead.`);
    const lastPair = pair.value.items[pair.value.items.length - 1];
    at = lineIn(Math.max(lastPair.key.range[1], lastPair.value?.range?.[1] ?? 0) - 1) + 1;
    const firstLine = out[lineIn(pair.value.items[0].key.range[0])];
    indent = firstLine.length - firstLine.trimStart().length;
  } else if (pair && (pair.value == null || pair.value.range?.[0] === pair.value.range?.[1])) {
    at = lineIn(pair.key.range[0]) + 1; // the section is there, but empty
    out[at - 1] = out[at - 1].replace(/:\s*(?:\{\s*\}|null|~)?\s*$/, ":");
  } else {
    const before = ["incomplete", "not_used", "confirmed", "confirmed_by"].filter((k) => k !== target).map((k) => again.contents?.items?.find((p) => text(p.key?.value) === k))
      .filter(Boolean).map((p) => lineIn(p.key.range[0]));
    at = before.length ? Math.min(...before) : out.length - (out[out.length - 1] === "" ? 1 : 0);
    out.splice(at, 0, `${target}:`);
    at += 1;
  }
  const pad = " ".repeat(indent);
  out.splice(at, 0, ...block.map((l) => (l ? pad + l : l)));
}

/** Reads a table file for a change to one column: checks the file, the column's name and the version first. */
async function openTable(file, column, version, dir) {
  const { items } = await loadKnowledgeTracker(dir);
  const { item } = locate(file, items);
  if (item.section !== "Tables" || !/\.ya?ml$/i.test(file)) throw new HttpError(422, "Only a table file's columns can be changed.");
  if (!/^\w+$/.test(column)) throw new HttpError(422, "That isn't a column name.");
  const { raw, body, restore } = await readRaw(join(dir, file));
  if (versionOf(raw) !== version) {
    throw new HttpError(409, "Someone changed this table file since the page read it. Reload, and try again.");
  }
  const doc = parseDocument(body);
  if (doc.errors.length) throw new HttpError(422, "The table file isn't valid YAML, so it can't be changed here.");
  return { raw, body, restore, doc };
}

/** Writes a changed table file (after checking it still parses), keeping a copy of the old one for Undo. */
async function writeTable(dir, file, raw, body, restore, next, result) {
  const check = parseDocument(next);
  if (check.errors.length) throw new HttpError(422, `The file wouldn't be valid YAML after this change: ${check.errors[0].message.split("\n")[0]}`);
  if (next === body) return { ...result, changed: false };
  const written = restore(next);
  const backup = await writeWithBackup(dir, file, raw, written);
  return { ...result, changed: true, undo: { backup, version: versionOf(written) } };
}

/**
 * Sets one column of a table file to a status: "undefined" (not defined yet: taken out of columns: and not_used:,
 * and named under incomplete: when the schema file doesn't list it, so it isn't lost), "not_used" (moved under
 * not_used:, keeping what it said) or "defined" (under columns:, with `definition` as its meaning:, or as its whole
 * text when it has no other fields). The column keeps its data type (type:), or takes the schema file's. Only that
 * column's lines change, so the rest of the file keeps its layout and comments; saved like an edit (version check,
 * backup). Returns { file, column, status, changed, undo }.
 */
export async function setColumnStatus(file, column, status, definition, version, dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR) {
  if (!COLUMN_STATUSES.includes(status)) throw new HttpError(422, "The status must be incomplete, not used or defined.");
  const def = text(definition);
  if (status === "defined" && !def) throw new HttpError(422, "Write the column's definition first.");
  const { raw, body, restore, doc } = await openTable(file, column, version, dir);

  const found = findColumn(body, doc, column);
  const name = found?.name || column;
  const schemaType = await schemaColumn(file, name, schemaDir);
  // Incomplete: listed under incomplete: when the schema file doesn't list it, or it would vanish
  const keep = status === "undefined" && schemaType === null;
  if (status === "undefined" && (!found || found.section === "incomplete") && (!keep || found)) {
    return { file, column, status, changed: false };
  }
  const type = typeIn(found?.value) || schemaType || "";

  // What goes under the new section, at column 0
  let block = null;
  if (status === "not_used") block = found && found.section !== "incomplete" ? found.block : [`${name}: ""`];
  if (keep) block = [`${name}: ""`];
  if (status === "defined") {
    if (isMap(found?.value) && !found.value.flow) {
      const one = parseDocument(found.block.join("\n"));
      const map = one.contents.items[0].value;
      if (map.has("meaning")) map.set("meaning", def);
      else map.items.unshift(new Pair(new Scalar("meaning"), new Scalar(def)));
      block = one.toString({ lineWidth: 0 }).replace(/\n$/, "").split("\n");
    } else {
      block = stringify({ [name]: def }, { lineWidth: 0 }).replace(/\n$/, "").split("\n");
    }
  }
  if (block && type) block = withType(block, name, type);

  // Take the column out, then put it in its new section after that section's last column
  const out = body.split("\n");
  if (found) out.splice(found.first, found.last - found.first + 1);
  if (block) placeUnder(out, { defined: "columns", not_used: "not_used", undefined: "incomplete" }[status], block);
  // A not_used: or incomplete: with nothing left under it goes too
  for (const section of ["not_used", "incomplete"]) {
    const after = parseDocument(out.join("\n"));
    const emptied = after.contents?.items?.find((p) => text(p.key?.value) === section);
    if (emptied && !emptied.value?.items?.length) {
      const outBody = out.join("\n");
      out.splice(outBody.slice(0, emptied.key.range[0]).split("\n").length - 1, 1);
    }
  }
  return writeTable(dir, file, raw, body, restore, out.join("\n"), { file, column: name, status });
}

// A SQL type, with an optional size: int, varchar(50), nvarchar(max), decimal(18,2)
const SQL_TYPE = /^[a-z][a-z0-9_]*(?: ?\(\s*(?:\d+|max)\s*(?:,\s*\d+\s*)?\))?$/i;

/**
 * Sets the data type of one column of a table file, as the type: under the column (a blank `type` takes it out). A
 * column the file doesn't list yet is added under incomplete:. Only that column's lines change; saved like an edit
 * (version check, backup). Returns { file, column, type, changed, undo }.
 */
export async function setColumnType(file, column, type, version, dir = KNOWLEDGE_DIR) {
  const t = text(type).replace(/\s+/g, " ").toLowerCase();
  if (t && !SQL_TYPE.test(t)) throw new HttpError(422, "That isn't a data type. Write it like int, varchar(50) or decimal(18,2).");
  const { raw, body, restore, doc } = await openTable(file, column, version, dir);
  const found = findColumn(body, doc, column);
  const out = body.split("\n");
  if (found) {
    const pad = " ".repeat(found.indent);
    out.splice(found.first, found.last - found.first + 1, ...withType(found.block, found.name, t).map((l) => (l ? pad + l : l)));
  } else if (t) {
    placeUnder(out, "incomplete", withType([`${column}: ""`], column, t));
  }
  return writeTable(dir, file, raw, body, restore, out.join("\n"), { file, column: found?.name || column, type: t });
}

/**
 * Adds a column the table doesn't have yet, neither in its file nor in the schema file: defined (under columns:) when
 * `definition` isn't blank, else incomplete (named under incomplete:), with its data type as its type: when `type`
 * isn't blank. One change, so one Undo puts the file back as it was. Returns { file, column, status, type, added,
 * changed, undo }.
 */
export async function addColumn(file, column, definition, type, version, dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR) {
  const name = text(column);
  if (!/^[A-Za-z_]\w*$/.test(name)) throw new HttpError(422, "A column name has only letters, digits and _, and doesn't start with a digit.");
  const t = text(type).replace(/\s+/g, " ").toLowerCase();
  if (t && !SQL_TYPE.test(t)) throw new HttpError(422, "That isn't a data type. Write it like int, varchar(50) or decimal(18,2).");
  const { items } = await loadKnowledgeTracker(dir);
  const { item } = locate(file, items);
  if (item.section !== "Tables" || !/\.ya?ml$/i.test(file)) throw new HttpError(422, "Columns can only be added to a table file.");
  const { raw } = await readRaw(join(dir, file));
  if (versionOf(raw) !== version) {
    throw new HttpError(409, "Someone changed this table file since the page read it. Reload, and try again.");
  }
  let doc;
  try { doc = parse(raw) || {}; } catch { throw new HttpError(422, "The table file isn't valid YAML, so it can't be changed here."); }
  const listed = ["columns", "not_used", "incomplete"].flatMap((s) => (doc[s] && typeof doc[s] === "object" ? Object.keys(doc[s]) : []));
  if (listed.some((c) => c.toLowerCase() === name.toLowerCase()) || (await schemaColumn(file, name, schemaDir)) !== null) {
    throw new HttpError(422, `This table already has a column called ${name}.`);
  }
  const def = text(definition);
  const status = def ? "defined" : "undefined";
  const first = await setColumnStatus(file, name, status, def, version, dir, schemaDir);
  let last = first;
  if (t) last = await setColumnType(file, name, t, first.undo.version, dir);
  return { file, column: name, status, type: t, added: true, changed: true,
    undo: { backup: first.undo.backup, version: last.undo.version } };
}

/**
 * Starts the table file for a table that has none (one a report reads, shown on Coverage as missing), so its first
 * column can be added: knowledge/tables/<database>/<table>.yaml with only its name. The database must be one the
 * knowledge base or the schema files already have. 422 when the table already has a file. Returns { file, version }.
 */
export async function createTableFile(database, table, dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR) {
  const name = text(table);
  if (!/^[A-Za-z_]\w*$/.test(name)) throw new HttpError(422, "A table name has only letters, digits and _, and doesn't start with a digit.");
  const folders = (await readdir(join(dir, "tables"), { withFileTypes: true }).catch(() => [])).filter((d) => d.isDirectory()).map((d) => d.name);
  const schemas = (await readdir(schemaDir).catch(() => [])).filter((f) => f.endsWith(".txt")).map((f) => f.replace(/\.txt$/, ""));
  const db = [...folders, ...schemas].find((d) => d.toLowerCase() === text(database).toLowerCase());
  if (!db) throw new HttpError(422, `There is no ${text(database)} database in the knowledge base.`);
  const files = await readdir(join(dir, "tables", db)).catch(() => []);
  if (files.some((f) => f.toLowerCase() === `${name.toLowerCase()}.yaml`)) throw new HttpError(422, `${name} already has a table file. Reload the page.`);
  const file = `tables/${db}/${name}.yaml`;
  const raw = `# ${db}.dbo.${name}.\n\nname: ${db}.dbo.${name}\n`;
  await mkdir(join(dir, "tables", db), { recursive: true });
  await writeFile(join(dir, file), raw, { encoding: "utf8", flag: "wx" });
  return { file, version: versionOf(raw) };
}

/**
 * Takes back a column change: puts the table file back as it was before it (the copy setColumnStatus kept, named by
 * its `undo.backup`), as long as nothing else changed the file since (`version` is its `undo.version`). The file as it
 * is now is kept in knowledge/.history/ too. Returns { file, changed }.
 */
export async function undoColumnChange(file, backup, version, dir = KNOWLEDGE_DIR) {
  const { items } = await loadKnowledgeTracker(dir);
  const { item } = locate(file, items);
  if (item.section !== "Tables") throw new HttpError(422, "Only a table file's column changes can be undone.");
  // Only that file's own copies, by name: a request can't name another path
  if (!backup.startsWith(backupPrefix(file)) || !/^[\w.-]+\.bak$/.test(backup)) throw new HttpError(422, "That isn't a copy of this table file.");
  const { raw } = await readRaw(join(dir, file));
  if (versionOf(raw) !== version) {
    throw new HttpError(409, "The table file changed again since, so it can't be undone here. Its earlier copies are in knowledge/.history/.");
  }
  let old;
  try { old = await readFile(join(dir, ".history", backup), "utf8"); } catch { throw new HttpError(404, "The copy to undo from is gone."); }
  await writeWithBackup(dir, file, raw, old);
  return { file, changed: true };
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
 * saves it like an edit (version check, backup). An item with open questions has to have them answered first. A
 * confirmed table file is a complete table, whatever its columns say.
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
- A column's data type is its type: field, right after its meaning:. Keep it as it is unless the request changes it.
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
