import { HttpError } from "../../lib/errors.js";
import { askWithCli } from "./cliBackend.js";
import { askWithApi } from "./apiBackend.js";
import { INSTRUCTIONS, OUTPUT_SCHEMA, databaseContext, toAnswer } from "./prompt.js";

/** AI_BACKEND picks how the app reaches Claude: "cli" (Claude Code, headless) or "api" (ANTHROPIC_API_KEY). */
const BACKENDS = { cli: askWithCli, api: askWithApi };
export const AI_BACKENDS = Object.keys(BACKENDS);

/**
 * Asks Claude for a JSON answer in the shape of `schema`.
 * @param {{system: {text: string, cache?: boolean}[], schema: object, messages: {role: "user"|"assistant", content: string}[]}} input
 * @param {{backend?: "cli"|"api", model?: string, effort?: string, timeoutMs?: number}} options the rest go to the backend
 */
export async function askJson(input, { backend = "cli", ...options } = {}) {
  const ask = BACKENDS[backend];
  if (!ask) throw new HttpError(503, `Unknown AI_BACKEND "${backend}". Use ${AI_BACKENDS.join(" or ")}.`);
  return ask(input, options);
}

/**
 * Asks Claude for a query.
 * @param {{databases: {database: string, sqlName?: string, schema: string}[], knowledge?: string, partial?: boolean, messages: {role: "user"|"assistant", content: string}[]}} input
 * @param {{backend?: "cli"|"api", model?: string, effort?: string, timeoutMs?: number}} options
 * @returns {Promise<{sql: string, explanation: string, columns: {name: string, type: string}[]}>}
 */
export async function writeQuery({ databases, knowledge, partial, messages }, options) {
  const system = [
    { text: INSTRUCTIONS },
    // The schemas and knowledge base are the large part, and stay the same through a conversation, so they're cached.
    { text: databaseContext({ databases, knowledge, partial }), cache: true },
  ];
  return toAnswer(await askJson({ system, schema: OUTPUT_SCHEMA, messages }, options));
}
