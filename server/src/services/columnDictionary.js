import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";
import { KNOWLEDGE_DIR } from "./ai/knowledge.js";
import { readSchemaFile, SCHEMA_DIR } from "./ai/schema.js";
import { versionOf } from "./knowledgeEditor.js";

// Every column of every table in knowledge/tables/<db>/, with its data type from server/schemas/<db>.txt and its
// definition from the table's file. Columns in the schema that the file doesn't mention are listed too, undefined.

const TABLE_LINE = /^(?:\w+\.)?(\w+) \((?:table|view)\):\s*(.*)$/;
// Only unambiguous SQL types: words like "date" or "text" are ordinary English unless they carry a size.
const TYPE_IN_TEXT = /\b(?:n?varchar|n?char|decimal|numeric|float)\(\d+(?:, ?\d+)?\)|\b(?:n?varchar|bigint|smallint|tinyint|datetime2?|uniqueidentifier|decimal|numeric)\b/i;

/** table name (lower case) -> Map(column lower case -> { name, type }), from a schema file's table lines. */
function schemaTypes(text) {
  const out = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(TABLE_LINE);
    if (!m) continue;
    const cols = new Map();
    for (const part of m[2].split(",")) {
      const [name, ...type] = part.trim().split(/\s+/);
      if (name) cols.set(name.toLowerCase(), { name, type: type.join(" ") });
    }
    out.set(m[1].toLowerCase(), cols);
  }
  return out;
}

/** A column's definition as one line of text: a plain string, or { meaning, values, ... } without its values. */
function definitionOf(v) {
  if (v == null) return "";
  if (typeof v !== "object") return String(v).trim();
  const parts = [];
  if (v.meaning) parts.push(String(v.meaning).trim());
  for (const [k, x] of Object.entries(v)) {
    if (k !== "meaning" && k !== "values") parts.push(`${k}: ${typeof x === "object" ? JSON.stringify(x) : x}`);
  }
  return parts.join(" ");
}

/** The values a column can hold, from its values: map: [{ value, meaning }]. */
function valuesOf(v) {
  if (!v || typeof v !== "object" || !v.values || typeof v.values !== "object") return [];
  return Object.entries(v.values).map(([value, meaning]) => ({
    value, meaning: meaning != null && typeof meaning === "object" ? JSON.stringify(meaning) : String(meaning ?? ""),
  }));
}

const mapOf = (m) => (m && typeof m === "object" && !Array.isArray(m) ? Object.entries(m) : []);

/**
 * -> { rows: [{ database, table, file, version, confirmed, column, type, typeFromText, definition, values, status }] }.
 * version is the table file's, for a change to one column (setColumnStatus), and confirmed says whether that file is
 * confirmed; meaning is the text a new definition replaces (the
 * whole definition, or its meaning: when it has other fields). values are the
 * codes the column can hold ([{ value, meaning }], from its values: map), kept out of the definition. status is "defined",
 * "todo" (defined, with a TODO), "not_used" or "undefined" (in the schema, not in the file). typeFromText is true when
 * the table isn't in the schema file and the type was read from the definition.
 */
export async function loadColumnDictionary(dir = KNOWLEDGE_DIR, schemaDir = SCHEMA_DIR) {
  const rows = [];
  const dbs = await readdir(join(dir, "tables"), { withFileTypes: true }).catch(() => []);
  for (const db of dbs.filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
    const schema = schemaTypes(await readSchemaFile(db, schemaDir));
    const files = (await readdir(join(dir, "tables", db)).catch(() => [])).filter((f) => f.endsWith(".yaml")).sort();
    for (const f of files) {
      let doc;
      let raw;
      try { raw = await readFile(join(dir, "tables", db, f), "utf8"); doc = parse(raw) || {}; } catch { continue; }
      const version = versionOf(raw);
      const confirmed = doc.confirmed === true;
      const table = f.replace(/\.yaml$/, "");
      const file = `tables/${db}/${f}`;
      const types = schema.get(table.toLowerCase()) || new Map();
      const seen = new Set();
      const add = (column, def, status) => {
        seen.add(column.toLowerCase());
        const definition = definitionOf(def);
        const known = types.get(column.toLowerCase())?.type;
        const guess = !known && definition.match(TYPE_IN_TEXT)?.[0];
        const meaning = def && typeof def === "object" ? String(def.meaning ?? "").trim() : definition;
        rows.push({ database: db, table, file, version, confirmed, column, type: known || guess || "", typeFromText: !!guess, definition, meaning, values: valuesOf(def), status });
      };
      for (const [c, d] of mapOf(doc.columns)) add(c, d, /\bTODO\b/.test(definitionOf(d)) ? "todo" : "defined");
      for (const [c, d] of mapOf(doc.not_used)) add(c, d, "not_used");
      for (const { name, type } of types.values()) {
        if (!seen.has(name.toLowerCase())) {
          rows.push({ database: db, table, file, version, confirmed, column: name, type, typeFromText: false, definition: "", meaning: "", values: [], status: "undefined" });
        }
      }
    }
  }
  return { rows };
}
