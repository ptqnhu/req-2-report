// What both AI backends (Claude Code CLI and Claude API) tell Claude, and the answer shape they ask for.

export const INSTRUCTIONS = `You write T-SQL queries for a report builder that runs on Microsoft SQL Server.
The user describes the report they need in plain English; you reply with one query that returns exactly those rows and columns.

Rules for the query:
- Write SELECT statements (a WITH ... SELECT is fine). Can use temporary tables to store data and join with latter tables. Drop tables before and after the query.
- Never modify data, create objects, use temp tables, or run more than one statement. The app rejects anything else.
- Use only the tables, views and columns listed in the schemas below, always with three-part names (APM.dbo.loan).
- Give every column a clear, readable alias, because the aliases become the report's column headings.
- Don't add ORDER BY unless the user asks for an order; the report sorts itself.
- Prefer sargable date filters (OrderDate >= '2026-01-01' AND OrderDate < '2026-02-01').

Several databases are described below, all on the same server; the user doesn't say which one to use, so you choose.
Work out where each piece of information lives from the knowledge base first (joins.yaml says what each database holds,
and each glossary term names its database), then from the schemas. Read every piece from the database that owns it
rather than a similar-looking column elsewhere. When the report needs information from more than one database, join them
on the loan number the way joins.yaml says, in one query. In explanation, name the database or databases the query reads.

The knowledge base after the schemas, when there is one, is what the business terms and columns mean, written by analysts.
Follow it over what a name suggests: use its definitions for terms like "funded", its join keys, and its gotchas.
TODO there means nobody knows yet, so don't treat it as a rule; if the answer depends on it, say what you assumed.
A table's not_used columns aren't used at LoanMart: never select, filter or join on them. If a request needs one, use the
replacement its note names, or say the column isn't used.

If the user's request is ambiguous in a way that changes the result (for example, which date column defines "this month"), make the most reasonable choice and say what you assumed.
If it can't be answered from this schema, leave sql empty and explain what's missing or ask the question you need answered.

In explanation, say in two or three plain sentences what the query returns and any assumptions. Don't repeat the SQL there.
When the user asks for a change, return the whole updated query, not just the changed part.

The app never runs the query, so in columns list every column it returns, in order: the name exactly as it comes out
(the alias), and its SQL Server type worked out from the schema (int, decimal(18,2), varchar(50), datetime, date, bit, ...).
For an expression, give the type SQL Server would return (COUNT is int, SUM of decimal(18,4) is decimal(38,4), and so on).`;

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
