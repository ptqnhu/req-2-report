import { Router } from "express";
import { asyncHandler } from "../lib/errors.js";
import { loadCoverage } from "../services/coverage.js";
import { readReport, saveReport } from "../services/reportEditor.js";
import { requireString } from "../lib/validate.js";

const router = Router();

/** GET /api/coverage -> { databases, reports, totals, outOfScopeFile, warnings }: how complete the knowledge base is. */
router.get("/coverage", asyncHandler(async (req, res) => {
  res.json(await loadCoverage());
}));

const readId = (v) => requireString(v, "id", { max: 300, allowEmpty: false });

/**
 * GET /api/reports/item?id=golden/x.yaml -> one golden query or SSRS sample for its page: { id, file, kind, name,
 * request, database, sql, verifiedBy, must, notes, version }, plus from Coverage its readiness, the tables it reads and the
 * business terms it names.
 */
router.get("/reports/item", asyncHandler(async (req, res) => {
  const report = await readReport(readId(req.query.id));
  const { reports, databases } = await loadCoverage();
  const c = reports.find((r) => r.id === report.id);
  res.json({ ...report, readiness: c?.readiness, tables: c?.tables || [], terms: c?.terms || [], databases: databases.map((d) => d.name) });
}));

/**
 * POST /api/reports/preview { id, request, sql, database } -> { readiness, tables, terms }: what the report's page shows
 * for its fields as edited, before they're saved, so the tables and terms follow the edit.
 */
router.post("/reports/preview", asyncHandler(async (req, res) => {
  const b = req.body || {};
  const draft = {
    id: readId(b.id),
    request: requireString(b.request ?? "", "request", { max: 20_000 }),
    sql: requireString(b.sql ?? "", "sql", { max: 500_000 }),
    database: requireString(b.database ?? "", "database", { max: 100 }),
  };
  const { reports } = await loadCoverage(undefined, undefined, draft);
  const c = reports.find((r) => r.id === draft.id);
  res.json({ readiness: c?.readiness, tables: c?.tables || [], terms: c?.terms || [] });
}));

/**
 * PUT /api/reports/item { id, version, request, sql, database?, verifiedBy?, must?, notes? } -> { id, changed, version }:
 * saves the report's fields into its file (the old file is kept in knowledge/.history/); a field left out stays as it
 * is. 409 when it changed since `version`.
 */
router.put("/reports/item", asyncHandler(async (req, res) => {
  const b = req.body || {};
  const version = requireString(b.version, "version", { max: 100, allowEmpty: false });
  const fields = {
    request: requireString(b.request, "request", { max: 20_000, allowEmpty: false }),
    sql: requireString(b.sql, "sql", { max: 500_000, allowEmpty: false }),
  };
  if (b.database != null) fields.database = requireString(b.database, "database", { max: 100 });
  if (b.verifiedBy != null) fields.verifiedBy = requireString(b.verifiedBy, "verifiedBy", { max: 200 });
  if (b.must != null) fields.must = (Array.isArray(b.must) ? b.must : []).slice(0, 200).map((m) => requireString(m, "must", { max: 2000 }));
  if (b.notes != null) fields.notes = requireString(b.notes, "notes", { max: 50_000 });
  res.json(await saveReport(readId(b.id), fields, version));
}));

export default router;
