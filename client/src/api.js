// Thin wrapper around the server API. Every call returns parsed JSON or throws an Error
// carrying the server's message and HTTP status.
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

async function request(path, { method = "GET", body } = {}, retried = false) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body ? { "Content-Type": "application/json" } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw Object.assign(new Error("Can't reach the app's server. Check that it's running."), { status: 0 });
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    // The app's server always answers an error with { error }. A 5xx without one came from the dev proxy: the
    // connection to the server dropped, most often because it was restarting.
    const lost = res.status >= 500 && !data?.error;
    // Reading is safe to ask again once the server is back; a change isn't, since it may already have been made
    if (lost && method === "GET" && !retried) {
      await wait(1500);
      return request(path, { method, body }, true);
    }
    const fallback = lost
      ? method === "GET"
        ? "Lost the connection to the app's server; it may be restarting. Try again in a few seconds."
        : "Lost the connection to the app's server before it answered; it may have restarted. The change may have been saved: reload the page to check before trying again."
      : res.status >= 500
        ? `The server hit a problem (${res.status}). Try again in a moment; if it keeps happening, check the server log.`
        : `Request failed (${res.status}).`;
    throw Object.assign(new Error(data?.error || fallback), { status: res.status });
  }
  return data;
}

export const api = {
  /** The databases with a schema file: { databases: [{ name, tables }] }. */
  databases: () => request("/databases"),
  /**
   * messages: [{role: "user", content} | {role: "assistant", sql, explanation}].
   * Returns { sql, explanation, columns, table, databases }: the AI picks the databases and works out the columns,
   * since the query is never run. `databases` are the ones the query reads, the main one first.
   */
  aiQuery: (environment, messages, sql) => request("/ai/query", { method: "POST", body: { environment, messages, sql } }),
  /** The columns of a query the user wrote themselves: { columns, table, note, databases }. */
  aiColumns: (environment, sql) => request("/ai/columns", { method: "POST", body: { environment, sql } }),
  /** Every knowledge item, how sure we are of it, and its open questions: { items, stages }. */
  knowledge: () => request("/knowledge"),
  /** Every column of every table file, with its data type and definition, and every table file: { rows, tables }. */
  knowledgeColumns: () => request("/knowledge/columns"),
  /** How complete the knowledge base is: { databases, reports, totals, outOfScopeFile, warnings }. */
  coverage: () => request("/coverage"),
  /**
   * Sets one column of a table file to "undefined" (not defined yet), "not_used" or "defined" (with `definition`):
   * { file, column, status, changed, undo }. `version` is the one knowledgeColumns gave the row.
   */
  setColumnStatus: (row, status, definition = "") => request("/knowledge/column",
    { method: "PUT", body: { file: row.file, column: row.column, status, definition, version: row.version } }),
  /** Sets the data type of a column whose table isn't in the schema file (blank takes it out): { file, column, type, changed, undo }. */
  setColumnType: (row, type) => request("/knowledge/column/type",
    { method: "PUT", body: { file: row.file, column: row.column, type, version: row.version } }),
  /**
   * Adds a column the table doesn't have yet to its table file (`table` is any row of that table): defined when
   * `definition` is given, else incomplete, with `type` when given. { file, column, status, type, added, undo }.
   */
  addColumn: (table, column, definition = "", type = "") => request("/knowledge/column",
    { method: "POST", body: { file: table.file, column, definition, type, version: table.version } }),
  /** Starts the table file for a table that has none, so its first column can be added: { file, version }. */
  createTable: (database, table) => request("/knowledge/table", { method: "POST", body: { database, table } }),
  /** Takes back a column change: `change` is what setColumnStatus, setColumnType or addColumn returned. { file, changed }. */
  undoColumnChange: (change) => request("/knowledge/column/undo",
    { method: "POST", body: { file: change.file, backup: change.undo.backup, version: change.undo.version } }),
  /** One golden query or SSRS sample for its page (#/reports/<id>): its fields, version, tables and terms. */
  report: (id) => request(`/reports/item?id=${encodeURIComponent(id)}`),
  /** A report's tables, terms and readiness for its fields as edited, before a save: { readiness, tables, terms }. */
  previewReport: (fields) => request("/reports/preview", { method: "POST", body: fields }),
  /** Saves a report's fields into its file: { id, changed, version }. `version` is the one report returned. */
  saveReport: (fields) => request("/reports/item", { method: "PUT", body: fields }),
  /** One knowledge item with everything about it: { ...item, format, text, version, value, related }. */
  knowledgeItem: (id) => request(`/knowledge/item?id=${encodeURIComponent(id)}`),
  /** Saves an edited item into its file: { id, changed }. `version` is the one knowledgeItem returned. */
  saveKnowledgeItem: (id, text, version) => request("/knowledge/item", { method: "PUT", body: { id, text, version } }),
  /** Marks an item confirmed, by whoever checked it (optional): { id, changed }. */
  confirmKnowledgeItem: (id, by, version) => request("/knowledge/confirm", { method: "POST", body: { id, by, version } }),
  /** Takes an item's confirmation back (removes confirmed and confirmed_by): { id, changed }. */
  unconfirmKnowledgeItem: (id, version) => request("/knowledge/unconfirm", { method: "POST", body: { id, version } }),
  /**
   * The AI's version of the draft: { text, summary, stillOpen }. `input` is { request } (a change to make) or
   * { answers: [{ question, where, answer }], notes, concise } (what the analyst knows, for a refined definition).
   * Nothing is saved.
   */
  refineKnowledge: (id, text, input) => request("/knowledge/refine", { method: "POST", body: { id, text, ...input } }),
  rdl: (payload) => request("/rdl", { method: "POST", body: payload }),
  listTemplates: () => request("/templates"),
  saveTemplate: (tpl) => request(`/templates/${encodeURIComponent(tpl.name)}`, { method: "PUT", body: tpl }),
  deleteTemplate: (name) => request(`/templates/${encodeURIComponent(name)}`, { method: "DELETE" }),
};
