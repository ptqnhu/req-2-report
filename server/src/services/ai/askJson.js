import { HttpError } from "../../lib/errors.js";
import { askWithCli } from "./cliBackend.js";
import { askWithApi } from "./apiBackend.js";

/** AI_BACKEND picks how the app reaches Claude: "cli" (Claude Code, headless) or "api" (ANTHROPIC_API_KEY). */
const BACKENDS = { cli: askWithCli, api: askWithApi };

/**
 * Asks Claude for a JSON answer in the shape of `schema`.
 * @param {{system: {text: string, cache?: boolean}[], schema: object, messages: {role: "user"|"assistant", content: string}[]}} input
 * @param {{backend?: "cli"|"api", model?: string, effort?: string, timeoutMs?: number}} options the rest go to the backend
 */
export async function askJson(input, { backend = "cli", ...options } = {}) {
  const ask = BACKENDS[backend];
  if (!ask) throw new HttpError(503, `Unknown AI_BACKEND "${backend}". Use ${Object.keys(BACKENDS).join(" or ")}.`);
  return ask(input, options);
}
