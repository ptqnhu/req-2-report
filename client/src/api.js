// Thin wrapper around the server API. Every call returns parsed JSON or throws an Error
// carrying the server's message and HTTP status.
async function request(path, { method = "GET", body } = {}) {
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const fallback = res.status >= 500
      ? `The server hit a problem (${res.status}). Try again in a moment; if it keeps happening, check the server log.`
      : `Request failed (${res.status}).`;
    throw Object.assign(new Error(data.error || fallback), { status: res.status });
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
  /** Every column of every table file, with its data type and definition: { rows }. */
  knowledgeColumns: () => request("/knowledge/columns"),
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
