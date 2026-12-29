import { askJson } from "./askJson.js";
import { INSTRUCTIONS, OUTPUT_SCHEMA, databaseContext, toAnswer } from "./prompt.js";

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
