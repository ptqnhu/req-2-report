import { readFileSync } from "node:fs";

// What both AI backends (Claude Code CLI and Claude API) tell Claude, and the answer shape they ask for.

/** The query writer's rules, kept in prompts/query-writer.md so they can be edited as a document. */
export const INSTRUCTIONS = readFileSync(new URL("./prompts/query-writer.md", import.meta.url), "utf8")
  .replace(/\r\n/g, "\n").trim();

/** One database's section: its name, its name where the report runs when that differs, and its schema. */
const databaseSection = ({ database, sqlName, schema }) =>
  `Database: ${database}` +
  (sqlName && sqlName !== database
    ? `\nWhere this report runs the database is named ${sqlName}: write its tables as ${sqlName}.dbo.<table>, even where the schema or knowledge base says ${database}.dbo.<table>.`
    : "") +
  `\n\nSchema:\n${schema}`;

/**
 * The databases' part of the system prompt: each database's schema, then the knowledge base if there is one.
 * `databases` is [{ database, sqlName, schema }]; `sqlName` is what the database is called where the report runs
 * (Repl_APM for APM in production), when that differs from its schema name. `partial` when they hold only the tables
 * and topics picked for this conversation.
 */
export const databaseContext = ({ databases, knowledge, partial }) =>
  (partial ? `${PARTIAL}\n\n` : "") +
  databases.map(databaseSection).join("\n\n") + (knowledge ? `\n\nKnowledge base:\n${knowledge}` : "");

const PARTIAL = `To keep the prompt small, the schemas and knowledge base below hold only the tables and topics picked for this
conversation, not every one there is. If the request needs a table, column or business term that isn't here, don't guess
it: set missing_context to true and leave sql empty, and you'll be asked again with all of them.`;

/** Sent instead of a request when the user wrote the query themselves and the app needs its columns. */
export const describeRequest = (sql) => `Don't write or change a query. Return this query exactly as it is in sql, list the columns it returns in columns, and leave explanation empty unless it uses a table or column that isn't in the schemas; then say which.
\`\`\`sql
${sql}
\`\`\``;

export const OUTPUT_SCHEMA = {
  type: "object",
  properties: {
    sql: { type: "string", description: "The complete T-SQL query, or empty if it can't be written yet." },
    explanation: { type: "string", description: "What the query returns and any assumptions, or the question to ask." },
    columns: {
      type: "array",
      description: "Every column the query returns, in order. Empty when sql is empty.",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "The column name as returned (its alias)." },
          type: { type: "string", description: "Its SQL Server type, e.g. int, decimal(18,2), varchar(50), datetime." },
        },
        required: ["name", "type"],
        additionalProperties: false,
      },
    },
    missing_context: {
      type: "boolean",
      description: "True only when the request needs a table, column or business term that isn't in the schemas or knowledge base you were given.",
    },
  },
  required: ["sql", "explanation", "columns", "missing_context"],
  additionalProperties: false,
};

/** Tidies Claude's { sql, explanation, columns, missing_context } answer. */
export const toAnswer = (out) => ({
  sql: String(out?.sql || "").trim(),
  explanation: String(out?.explanation || "").trim(),
  columns: (Array.isArray(out?.columns) ? out.columns : [])
    .map((c) => ({ name: String(c?.name ?? "").trim(), type: String(c?.type ?? "").trim() })),
  missingContext: out?.missing_context === true,
});
