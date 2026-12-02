import { Router } from "express";
import { asyncHandler, HttpError } from "../lib/errors.js";
import { requireString } from "../lib/validate.js";
import { settings } from "../lib/config.js";
import { loadKnowledgeTracker } from "../services/knowledgeTracker.js";
import { readItem, saveItem, refineItem } from "../services/knowledgeEditor.js";

const router = Router();
const readId = (v) => requireString(v, "id", { max: 500, allowEmpty: false });

/** GET /api/knowledge -> { items, stages }: every knowledge item, how sure we are of it, and its open questions. */
router.get("/knowledge", asyncHandler(async (req, res) => {
  res.json(await loadKnowledgeTracker());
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
 * POST /api/knowledge/refine { id, text, request } -> { text, summary }: the AI's version of the draft in the editor,
 * with what it changed. Nothing is saved.
 */
router.post("/knowledge/refine", asyncHandler(async (req, res) => {
  const draft = requireString(req.body?.text, "text", { max: 500_000, allowEmpty: false });
  const request = requireString(req.body?.request, "request", { max: 20_000 }).trim();
  if (!request) throw new HttpError(400, "Say what to change, or answer one of the questions.");
  const options = { backend: settings.aiBackend, model: settings.aiModel, effort: settings.aiEffort, timeoutMs: settings.aiTimeoutMs };
  res.json(await refineItem(readId(req.body?.id), draft, request, options));
}));

export default router;
