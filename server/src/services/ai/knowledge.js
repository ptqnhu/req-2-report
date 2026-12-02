import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/** Business meaning the schema doesn't show (glossary, joins, gotchas, table notes), written by analysts. */
export const KNOWLEDGE_DIR = fileURLToPath(new URL("../../../../knowledge/", import.meta.url));

// golden/ is left out on purpose: those verified queries test the assistant, so it mustn't see them.
// glossary/ holds one YAML file per topic (customer, collection...). Every other .yaml or .md file at the top of
// knowledge/ (joins.yaml, gotchas.md...) is shared too, except README.md, which is for people.
const SHARED = /\.(ya?ml|md)$/i;
const NOT_SENT = new Set(["readme.md"]);

/** A file's text, without whole-line `#` comments in YAML (Markdown `#` lines are headings); "" if it's missing. */
export async function readText(file) {
  let raw;
  try { raw = await readFile(file, "utf8"); } catch { return ""; }
  const lines = raw.replace(/^﻿/, "").split(/\r?\n/);
  return (file.endsWith(".md") ? lines : lines.filter((l) => !/^\s*#/.test(l))).join("\n").trim();
}

/** A folder's entries, or [] if it's missing. */
const list = (dir) => readdir(dir).catch(() => []);

/**
 * The knowledge files for these databases (one name or a list), in the order they're sent: glossary/*.yaml, the
 * top-level files (by name), then tables/<database>/*.yaml for each database in turn (the folder matched ignoring case).
 * [{ path, kind: "glossary" | "shared" | "table", database? }], paths relative to `dir`.
 */
export async function knowledgeFiles(databases, dir = KNOWLEDGE_DIR) {
  const glossary = (await list(join(dir, "glossary"))).filter((f) => /\.ya?ml$/i.test(f)).sort();
  const shared = (await list(dir)).filter((f) => SHARED.test(f) && !NOT_SENT.has(f.toLowerCase())).sort();
  const files = [...glossary.map((f) => ({ path: `glossary/${f}`, kind: "glossary" })), ...shared.map((f) => ({ path: f, kind: "shared" }))];
  const folders = await list(join(dir, "tables"));
  for (const database of [].concat(databases || [])) {
    const tablesDir = folders.find((d) => d.toLowerCase() === String(database).toLowerCase());
    if (!tablesDir) continue;
    const tables = (await list(join(dir, "tables", tablesDir))).filter((f) => /\.ya?ml$/i.test(f)).sort();
    files.push(...tables.map((f) => ({ path: `tables/${tablesDir}/${f}`, kind: "table", database })));
  }
  return files;
}

/**
 * The whole knowledge base for these databases as plain text for the AI, one `### <path>` section per file, in the
 * order of knowledgeFiles. "" when there's none.
 */
export async function loadKnowledge(databases, dir = KNOWLEDGE_DIR) {
  const sections = [];
  for (const { path } of await knowledgeFiles(databases, dir)) {
    const text = await readText(join(dir, path));
    if (text) sections.push(`### ${path}\n${text}`);
  }
  return sections.join("\n\n");
}
