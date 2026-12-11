import { Router } from "express";
import { asyncHandler } from "../lib/errors.js";
import { loadCoverage } from "../services/coverage.js";

const router = Router();

/** GET /api/coverage -> { databases, reports, totals, outOfScopeFile, warnings }: how complete the knowledge base is. */
router.get("/coverage", asyncHandler(async (req, res) => {
  res.json(await loadCoverage());
}));

export default router;
