import { askJson } from "./queryWriter.js";
import { toSelection } from "./context.js";

// Before the query is written, a small, fast model reads a map of the knowledge base (topic names with their terms and
// synonyms, table names with what a row means) and picks what the request needs. Only that is sent to write the query.

export const ROUTER_INSTRUCTIONS = `You pick what a SQL-writing assistant at LoanMart needs to answer a report request.
Below is a map: how the databases link, the business-term topics (each with every term and synonym it defines), and the
tables. You don't write SQL; you return the ids of what to send the assistant, exactly as the map writes them.

- topics: every topic whose terms the request uses or will need to filter, decode a status, or join. Think through
  synonyms and abbreviations, and use how the databases link to tell which database holds what.
- tables: every table the query is likely to read, including code tables that decode values and the tables needed to
  join databases on the loan number. You needn't list tables a picked topic's terms already name; they're added for you.
- everything: true when the request is broad, vague, or you can't tell what it needs.

Pick generously: leaving out something the query needs costs far more than sending something extra.
The conversation so far may come first; pick for the latest request, including what the earlier answers relied on.`;

export const ROUTE_SCHEMA = {
  type: "object",
  properties: {
    topics: { type: "array", items: { type: "string" }, description: "Topic ids from the map." },
    tables: { type: "array", items: { type: "string" }, description: "Table ids from the map (Database.schema.table)." },
    everything: { type: "boolean", description: "True to send the whole knowledge base instead." },
  },
  required: ["topics", "tables", "everything"],
  additionalProperties: false,
};

/** The map the router picks from. */
export function routerMap(index) {
  const always = index.pieces.filter((p) => p.kind === "always" && /joins/i.test(p.path)).map((p) => `How the databases link (${p.path}):\n${p.text}`);
  const topics = index.pieces.filter((p) => p.kind === "topic").map((p) => `- ${p.id}: ${p.summary || "(no description)"}`);
  const tables = index.tables.map((t) => `- ${t.id}${t.summary ? `: ${t.summary}` : ""}`);
  return [...always, `Topics:\n${topics.join("\n")}`, `Tables:\n${tables.join("\n")}`].join("\n\n");
}

/**
 * Asks the router what the conversation's latest request needs. Returns a selection (see context.js) of the ids it
 * picked that the index has; { everything: true } when it asked for everything or picked nothing at all.
 */
export async function routeRequest(index, messages, options) {
  const system = [{ text: ROUTER_INSTRUCTIONS }, { text: routerMap(index), cache: true }];
  const out = await askJson({ system, schema: ROUTE_SCHEMA, messages }, options);
  const selection = toSelection(index, out || {});
  if (selection.everything || (!selection.topics.size && !selection.tables.size)) return toSelection(index, { everything: true });
  return selection;
}
