import { Router } from "express";
import { asyncHandler, HttpError } from "../lib/errors.js";
import { requireString } from "../lib/validate.js";
import { settings } from "../lib/config.js";
import { loadKnowledgeTracker } from "../services/knowledgeTracker.js";
import { readItem, saveItem, refineItem, confirmItem, unconfirmItem, setColumnStatus, setColumnType, addColumn, createTableFile, undoColumnChange } from "../services/knowledgeEditor.js";
import { loadColumnDictionary } from "../services/columnDictionary.js";

const router = Router();
const readId = (v) => requireString(v, "id", { max: 500, allowEmpty: false });

/** GET /api/knowledge -> { items, stages }: every knowledge item, how sure we are of it, and its open questions. */
router.get("/knowledge", asyncHandler(async (req, res) => {
  res.json(await loadKnowledgeTracker());
}));

/** GET /api/knowledge/columns -> { rows }: every column of every table file, with its data type and definition. */
router.get("/knowledge/columns", asyncHandler(async (req, res) => {
  res.json(await loadColumnDictionary());
}));

/**
 * PUT /api/knowledge/column { file, column, status, definition?, version } -> { file, column, status, changed, undo }: sets
 * one column of a table file to "undefined" (not defined yet), "not_used" or "defined" (with `definition`). Only that
 * column's lines change; the old file is kept in knowledge/.history/. 409 when the file changed since `version`.
 */
router.put("/knowledge/column", asyncHandler(async (req, res) => {
  const file = requireString(req.body?.file, "file", { max: 500, allowEmpty: false });
  const column = requireString(req.body?.column, "column", { max: 200, allowEmpty: false });
  const status = requireString(req.body?.status, "status", { max: 20, allowEmpty: false });
  const definition = requireString(req.body?.definition ?? "", "definition", { max: 20_000 });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await setColumnStatus(file, column, status, definition, version));
}));

/**
 * PUT /api/knowledge/column/type { file, column, type, version } -> { file, column, type, changed, undo }: sets the data
 * type of a column whose table isn't in the schema file, as the column's type: in its table file (blank takes it out).
 */
router.put("/knowledge/column/type", asyncHandler(async (req, res) => {
  const file = requireString(req.body?.file, "file", { max: 500, allowEmpty: false });
  const column = requireString(req.body?.column, "column", { max: 200, allowEmpty: false });
  const type = requireString(req.body?.type ?? "", "type", { max: 60 });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await setColumnType(file, column, type, version));
}));

/**
 * POST /api/knowledge/column { file, column, definition?, type?, version } -> { file, column, status, type, added, undo }:
 * adds a column the table doesn't have yet: defined when `definition` is given, else incomplete. 422 when the table
 * already has it; 409 when the file changed since `version`.
 */
router.post("/knowledge/column", asyncHandler(async (req, res) => {
  const file = requireString(req.body?.file, "file", { max: 500, allowEmpty: false });
  const column = requireString(req.body?.column, "column", { max: 128, allowEmpty: false });
  const definition = requireString(req.body?.definition ?? "", "definition", { max: 20_000 });
  const type = requireString(req.body?.type ?? "", "type", { max: 60 });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await addColumn(file, column, definition, type, version));
}));

/**
 * POST /api/knowledge/table { database, table } -> { file, version }: starts the table file for a table that has none, so
 * its first column can be added. 422 when it already has one.
 */
router.post("/knowledge/table", asyncHandler(async (req, res) => {
  const database = requireString(req.body?.database, "database", { max: 128, allowEmpty: false });
  const table = requireString(req.body?.table, "table", { max: 128, allowEmpty: false });
  res.json(await createTableFile(database, table));
}));

/**
 * POST /api/knowledge/column/undo { file, backup, version } -> { file, changed }: takes back a column change, putting
 * the table file back as it was (`backup` and `version` are the change's `undo`). 409 when the file changed since.
 */
router.post("/knowledge/column/undo", asyncHandler(async (req, res) => {
  const file = requireString(req.body?.file, "file", { max: 500, allowEmpty: false });
  const backup = requireString(req.body?.backup, "backup", { max: 600, allowEmpty: false });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await undoColumnChange(file, backup, version));
}));

/**
 * GET /api/knowledge/item?id= -> one item with everything about it: { ...item, format, text, version, value, related }.
 * `text` is what the editor shows; `version` goes back with a save.
 */
router.get("/knowledge/item", asyncHandler(async (req, res) => {
  res.json(await readItem(readId(req.query.id)));
}));

/**
 * PUT /api/knowledge/item { id, text, version } -> { id, changed }: saves the edited item into its file (only its own
 * lines change; the old file is kept in knowledge/.history/). 409 when the file changed since `version`.
 */
router.put("/knowledge/item", asyncHandler(async (req, res) => {
  const text = requireString(req.body?.text, "text", { max: 500_000, allowEmpty: false });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await saveItem(readId(req.body?.id), text, version));
}));

/**
 * POST /api/knowledge/confirm { id, by?, version } -> { id, changed }: marks the item `confirmed: true`, with
 * `confirmed_by: <by>` when given. Saved like an edit: 409 when the file changed since `version`.
 */
router.post("/knowledge/confirm", asyncHandler(async (req, res) => {
  const by = requireString(req.body?.by ?? "", "by", { max: 200 });
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await confirmItem(readId(req.body?.id), by, version));
}));

/**
 * POST /api/knowledge/unconfirm { id, version } -> { id, changed }: removes the item's `confirmed:` and `confirmed_by:`.
 * Saved like an edit: 409 when the file changed since `version`.
 */
router.post("/knowledge/unconfirm", asyncHandler(async (req, res) => {
  const version = requireString(req.body?.version, "version", { max: 100, allowEmpty: false });
  res.json(await unconfirmItem(readId(req.body?.id), version));
}));

/** The answers given in the "Answer questions" form: [{ question, where, answer }], at most 200. */
function readAnswers(list) {
  if (list == null) return [];
  if (!Array.isArray(list) || list.length > 200) throw new HttpError(400, "The answers aren't in the right shape.");
  return list.map((a) => ({
    question: requireString(a?.question, "question", { max: 4000 }),
    where: requireString(a?.where ?? "", "where", { max: 300 }),
    answer: requireString(a?.answer ?? "", "answer", { max: 20_000 }),
  }));
}

/**
 * POST /api/knowledge/refine { id, text, request?, answers?, notes?, concise? } -> { text, summary, stillOpen }: the
 * AI's version of the draft in the editor. `answers` ([{ question, where, answer }]) and `notes` are what the analyst
 * knows, to fold in; `concise` asks for a refined, concise definition, and is enough on its own. Nothing is saved.
 */
router.post("/knowledge/refine", asyncHandler(async (req, res) => {
  const draft = requireString(req.body?.text, "text", { max: 500_000, allowEmpty: false });
  const request = requireString(req.body?.request ?? "", "request", { max: 20_000 }).trim();
  const notes = requireString(req.body?.notes ?? "", "notes", { max: 20_000 }).trim();
  const answers = readAnswers(req.body?.answers);
  const concise = req.body?.concise === true;
  // A concise rewrite needs nothing else: "Refine definition" on an item that's only been seen in the data
  if (!request && !notes && !concise && !answers.some((a) => a.answer.trim())) {
    throw new HttpError(400, "Answer at least one question, add a note, or say what to change.");
  }
  const options = { backend: settings.aiBackend, model: settings.aiModel, effort: settings.aiEffort, timeoutMs: settings.aiTimeoutMs };
  const input = { request, answers, notes, concise };
  res.json(await refineItem(readId(req.body?.id), draft, input, options));
}));

export default router;
