import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Document, parseDocument, Scalar } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { versionOf, writeWithBackup } from "./knowledgeEditor.js";
import { HttpError } from "../lib/errors.js";

// Reading and editing one golden query (knowledge/golden/) or SSRS sample (knowledge/ssrs-samples/) for its page.
// Only its fields change on a save (request, database, sql, verified_by, must, notes): the file's comments, the order of its
// keys and any other keys stay as they were, and the old file is kept in knowledge/.history/.

const FOLDERS = { golden: "golden", "ssrs-samples": "sample" };
const text = (v) => (v == null ? "" : String(v).trim());

/** The report's file, from its id ("golden/x.yaml"): only a YAML file that is in one of the two folders. */
async function locate(id, dir) {
  const m = /^(golden|ssrs-samples)\/([^/\\]+\.ya?ml)$/i.exec(String(id || ""));
  const files = m ? await readdir(join(dir, m[1])).catch(() => []) : [];
  if (!m || !files.includes(m[2])) throw new HttpError(404, "That report isn't in the knowledge base any more. Go back to Coverage and reload.");
  return { file: `${m[1]}/${m[2]}`, kind: FOLDERS[m[1]], name: m[2].replace(/\.ya?ml$/i, "") };
}

async function readRaw(path) {
  const raw = await readFile(path, "utf8");
  const bom = raw.startsWith("\uFEFF");
  const crlf = raw.includes("\r\n");
  return { raw, body: raw.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n"), restore: (s) => (bom ? "\uFEFF" : "") + (crlf ? s.replace(/\n/g, "\r\n") : s) };
}

/**
 * One report for its page: { id, file, kind, name, request, database, sql, verifiedBy, must, notes, version }. `must`
 * is the list of checks a correct answer has to pass; `notes` where it came from and what to know about it (an SSRS
 * sample's source, codes and quirks); `version` goes back with a save.
 */
export async function readReport(id, dir = KNOWLEDGE_DIR) {
  const { file, kind, name } = await locate(id, dir);
  const { body } = await readRaw(join(dir, file));
  const doc = parseDocument(body);
  if (doc.errors.length) throw new HttpError(422, `${file} isn't valid YAML, so it can't be edited here: ${doc.errors[0].message.split("\n")[0]}`);
  const v = doc.toJS() || {};
  return {
    id: file, file, kind, name,
    request: text(v.request), database: text(v.database), sql: v.sql == null ? "" : String(v.sql).replace(/\s+$/, ""),
    verifiedBy: text(v.verified_by), must: Array.isArray(v.must) ? v.must.map(text).filter(Boolean) : [],
    notes: v.notes == null ? "" : String(v.notes).replace(/\s+$/, ""),
    version: versionOf(body),
  };
}

/** A top-level key and its value as YAML lines, ending in a line break, wrapped like the files (115 wide). */
function render(key, value, style) {
  const v = typeof value === "string" ? Object.assign(new Scalar(value), style ? { type: style } : {}) : value;
  return new Document({ [key]: v }).toString({ lineWidth: 115, minContentWidth: 40 });
}

/**
 * Replaces one top-level key's lines in `body` (or adds them at the end, or removes them when lines is ""). The
 * comments above the key and everything else in the file stay as they were.
 */
function splice(body, key, lines) {
  const doc = parseDocument(body);
  const pair = doc.contents?.items?.find((p) => String(p.key?.value ?? p.key) === key);
  if (!pair) return lines ? `${body.replace(/\n*$/, "\n")}${lines}` : body;
  const start = body.lastIndexOf("\n", pair.key.range[0] - 1) + 1;
  let end = pair.value ? pair.value.range[1] : pair.key.range[1];
  if (body[end - 1] !== "\n") { const nl = body.indexOf("\n", end); end = nl < 0 ? body.length : nl + 1; }
  const tail = body.slice(end);
  return body.slice(0, start) + (lines && !tail && !body.endsWith("\n") ? lines.replace(/\n$/, "") : lines) + tail;
}

/**
 * Saves edited fields into the report's file, after checking it hasn't changed since `version`. edited: { request,
 * database, sql, verifiedBy, must, notes }; a field left out of `edited` stays as it is. -> { id, changed, version }.
 */
export async function saveReport(id, edited, version, dir = KNOWLEDGE_DIR) {
  const { file } = await locate(id, dir);
  const path = join(dir, file);
  const { raw, body, restore } = await readRaw(path);
  if (versionOf(body) !== version) {
    throw new HttpError(409, "Someone changed this file since you opened it. Copy your edit, reload, and try again.");
  }
  const doc = parseDocument(body);
  if (doc.errors.length) throw new HttpError(422, `${file} isn't valid YAML, so it can't be edited here.`);
  const request = text(edited.request);
  const sql = String(edited.sql || "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  if (!request) throw new HttpError(422, "Keep the request: what the report writer asked for.");
  if (!sql.trim()) throw new HttpError(422, "Keep the SQL.");

  const old = doc.toJS() || {};
  const must = (Array.isArray(edited.must) ? edited.must : []).map(text).filter(Boolean);
  const notes = String(edited.notes ?? "").replace(/\r\n/g, "\n").replace(/\s+$/, "");
  const oldNotes = old.notes == null ? "" : String(old.notes).replace(/\s+$/, "");
  const has = (k) => Object.prototype.hasOwnProperty.call(edited, k);
  const fields = [
    ["request", request, request.length > 80 ? Scalar.BLOCK_FOLDED : undefined, text(old.request)],
    ...(has("database") ? [["database", text(edited.database), undefined, text(old.database)]] : []),
    ["sql", `${sql}\n`, Scalar.BLOCK_LITERAL, old.sql == null ? "" : `${String(old.sql).replace(/\s+$/, "")}\n`],
    ...(has("verifiedBy") ? [["verified_by", text(edited.verifiedBy), undefined, text(old.verified_by)]] : []),
    ...(has("must") ? [["must", must, undefined, Array.isArray(old.must) ? old.must.map(text).filter(Boolean) : []]] : []),
    // Notes keep their line breaks: a block, unless it's one short line
    ...(has("notes") ? [["notes", notes.includes("\n") || notes.length > 80 ? `${notes}\n` : notes,
      notes.includes("\n") || notes.length > 80 ? Scalar.BLOCK_LITERAL : undefined,
      oldNotes.includes("\n") || oldNotes.length > 80 ? `${oldNotes}\n` : oldNotes]] : []),
  ];
  let next = body;
  for (const [key, value, style, before] of fields) {
    if (JSON.stringify(value) === JSON.stringify(before)) continue;
    const blank = Array.isArray(value) ? !value.length : !value.trim();
    next = splice(next, key, blank ? "" : render(key, value, style));
  }
  if (parseDocument(next).errors.length) throw new HttpError(422, "The file wouldn't be valid YAML after this edit.");
  if (next === body) return { id: file, changed: false, version };
  await writeWithBackup(dir, file, raw, restore(next));
  return { id: file, changed: true, version: versionOf(next) };
}
