import { Router } from "express";
import { ENVIRONMENTS, DEFAULT_ENVIRONMENT, databaseName, databasesIn } from "@req-2-report/shared";
import { asyncHandler, HttpError } from "../lib/errors.js";
import { requireString, optionalString } from "../lib/validate.js";
import { settings } from "../lib/config.js";
import { listSchemas, loadSchema } from "../services/ai/schema.js";
import { loadIndex, buildContext, toSelection, mergeSelections, expandSelection, tablesNamed, selectionToJson, EVERYTHING } from "../services/ai/context.js";
import { routeRequest } from "../services/ai/router.js";
import { writeQuery } from "../services/ai/queryWriter.js";
import { describeRequest } from "../services/ai/prompt.js";
import { checkReadOnly } from "../services/queryGuard.js";
import { toColumns } from "../services/columns.js";
import { firstTableName } from "../services/sqlParser.js";

/** Checks the conversation: alternating turns, starting and ending with the user. */
function readMessages(list) {
  if (!Array.isArray(list) || !list.length) throw new HttpError(400, "Describe the report you need.");
  if (list.length > 40) throw new HttpError(413, "The conversation is too long. Start a new one.");
  return list.map((m, i) => {
    const role = i % 2 === 0 ? "user" : "assistant";
    if (m?.role !== role) throw new HttpError(400, "The conversation is out of order.");
    if (role === "user") return { role, content: requireString(m.content, "message", { max: 20_000, allowEmpty: false }) };
    // Earlier answers go back in the same JSON shape the assistant replies in.
    return { role, content: JSON.stringify({ sql: optionalString(m.sql, "sql", 200_000), explanation: optionalString(m.explanation, "explanation", 20_000) }) };
  });
}

/** The environment the report runs in (production, sandbox, qa); production when not given. */
export function readEnvironment(value) {
  const env = optionalString(value, "environment", 32).trim().toLowerCase() || DEFAULT_ENVIRONMENT;
  if (!ENVIRONMENTS.some(([id]) => id === env)) throw new HttpError(400, "Pick Production, Sandbox or QA.");
  return env;
}

/**
 * The selection carried from earlier answers in the conversation (each assistant message brings back the `context` it
 * was answered with), so follow-ups keep what the conversation already needed. null when there's none.
 */
export function readContext(list, index) {
  let carried = null;
  for (const m of Array.isArray(list) ? list : []) {
    const c = m?.role === "assistant" && m.context && typeof m.context === "object" ? m.context : null;
    if (!c) continue;
    const ids = (v) => (Array.isArray(v) ? v.slice(0, 1000).filter((x) => typeof x === "string" && x.length <= 300) : []);
    carried = mergeSelections(carried, toSelection(index, { everything: c.everything === true, topics: ids(c.topics), tables: ids(c.tables) }));
  }
  return carried;
}

/** Every database's schema file and the knowledge base, in pieces, each database named as it is in `environment`. */
async function loadAll(environment) {
  const names = (await listSchemas()).map((d) => d.name);
  if (!names.length) throw new HttpError(404, "There are no schema files yet. Add one per database to server/schemas/.");
  const databases = [];
  let left = settings.aiSchemaMaxChars;
  for (const database of names) {
    const schema = await loadSchema(database, { maxChars: left });
    left -= schema.length;
    databases.push({ database, sqlName: databaseName(database, environment), schema });
  }
  return { names, index: await loadIndex(databases) };
}

const aiOptions = () => ({ backend: settings.aiBackend, model: settings.aiModel, effort: settings.aiEffort, timeoutMs: settings.aiTimeoutMs });

/**
 * Asks the AI with the picked part of the schemas and knowledge base. When that turns out not to be enough (the AI
 * says something it needs is missing), asks once more with everything. Returns { answer, selection }.
 */
async function answerWith(index, selection, messages) {
  let answer = await writeQuery({ ...buildContext(index, selection), messages }, aiOptions());
  if (answer.missingContext && !selection.everything) {
    selection = EVERYTHING;
    answer = await writeQuery({ ...buildContext(index, selection), messages }, aiOptions());
  }
  return { answer, selection };
}

/**
 * What to send for the conversation's latest request: everything when routing is off or the conversation already
 * needed it; otherwise what the router picks, plus what earlier answers used and the tables the picked terms and the
 * conversation name. Everything when the router fails, so a request never fails because of it.
 */
async function pickFor(index, messages, carried) {
  if (!settings.aiRouting || carried?.everything) return EVERYTHING;
  let picked;
  try {
    picked = await routeRequest(index, messages, { backend: settings.aiBackend, model: settings.aiRouterModel, timeoutMs: settings.aiTimeoutMs });
  } catch (e) {
    console.error("AI router:", e.message);
    return EVERYTHING;
  }
  return expandSelection(index, mergeSelections(carried, picked), messages.map((m) => m.content));
}

export default function aiRoutes() {
  const router = Router();

  /** GET /api/databases -> { databases: [{ name, tables }] }: the databases with a schema file to write queries for. */
  router.get("/databases", asyncHandler(async (req, res) => {
    res.json({ databases: await listSchemas() });
  }));

  /**
   * POST /api/ai/query { environment?, messages: [{role: "user", content} | {role: "assistant", sql, explanation, context}], sql? }
   * -> { sql, explanation, columns, table, databases, context }. `sql` is what's in the editor now, so "add a filter for…" works on it.
   * `columns` are the report's columns, worked out by the AI since the query is never run. The AI picks the databases
   * itself; `databases` are the ones the query reads, the one it names first (its main database) first. `context` is
   * what the AI was sent ({ topics, tables } or { everything: true }); the client keeps it with the answer, so the next
   * request in the conversation starts from it.
   */
  router.post("/ai/query", asyncHandler(async (req, res) => {
    const environment = readEnvironment(req.body?.environment);
    const messages = readMessages(req.body?.messages);
    if (messages.at(-1).role !== "user") throw new HttpError(400, "The conversation is out of order.");
    const current = optionalString(req.body?.sql, "sql", 200_000).trim();
    if (current) messages.at(-1).content += `\n\nThe query in the editor right now:\n\`\`\`sql\n${current}\n\`\`\``;

    const { names, index } = await loadAll(environment);
    const picked = await pickFor(index, messages, readContext(req.body.messages, index));
    const { answer, selection } = await answerWith(index, picked, messages);
    const columns = answer.sql && answer.columns.length ? toColumns(answer.columns) : [];
    res.json({ sql: answer.sql, explanation: answer.explanation, columns, table: firstTableName(answer.sql),
      databases: databasesIn(answer.sql, names, environment), context: selectionToJson(index, selection) });
  }));

  /**
   * POST /api/ai/columns { environment?, sql } -> { columns, table, note, databases }: the columns of a query the user
   * wrote themselves. `note` is the AI's warning when the query uses names that aren't in the schemas. Only the tables
   * the query names in full (APM.dbo.loan) are sent; everything when it names none that way.
   */
  router.post("/ai/columns", asyncHandler(async (req, res) => {
    const environment = readEnvironment(req.body?.environment);
    const sql = requireString(req.body?.sql, "sql", { allowEmpty: false });
    const problem = checkReadOnly(sql);
    if (problem) throw new HttpError(422, problem);
    const { names, index } = await loadAll(environment);
    const tables = tablesNamed(index, sql);
    const picked = tables.size ? { topics: new Set(), tables } : EVERYTHING;
    const { answer } = await answerWith(index, picked, [{ role: "user", content: describeRequest(sql) }]);
    res.json({ columns: toColumns(answer.columns), table: firstTableName(sql), note: answer.explanation,
      databases: databasesIn(sql, names, environment) });
  }));

  return router;
}
