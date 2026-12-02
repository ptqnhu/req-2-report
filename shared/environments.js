/**
 * Where the report runs. A database can have a different name in each environment: production and sandbox read the
 * replicated copy of APM (Repl_APM), QA reads APM itself. A database not listed here has the same name everywhere.
 */
export const ENVIRONMENTS = [["production", "Production"], ["sandbox", "Sandbox"], ["qa", "QA"]];
export const DEFAULT_ENVIRONMENT = "production";

const NAMES = {
  apm: { production: "Repl_APM", sandbox: "Repl_APM", qa: "APM" },
};

/** The name to write in queries and connect to for `database` (a schema file's name) in `environment`. */
export const databaseName = (database, environment) =>
  NAMES[String(database || "").toLowerCase()]?.[environment] || database;

/**
 * `sql` written for `database` in environment `from`, rewritten for environment `to`: every `Repl_APM.` (or
 * `[Repl_APM].`) becomes `APM.` and the other way round. Names that only end in the database's name are left alone.
 */
export function switchDatabase(sql, database, from, to) {
  const was = databaseName(database, from), now = databaseName(database, to);
  if (!sql || was === now) return sql;
  return sql.replace(nameRef(was, "gi"), `$1${now}$2`);
}

/** `sql` written for environment `from`, rewritten for `to`, for every database whose name differs between them. */
export const switchEnvironment = (sql, from, to) =>
  Object.keys(NAMES).reduce((s, db) => switchDatabase(s, db, from, to), sql);

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** `name.` or `[name].` as a whole name, not the end of a longer one (MyAPM.). */
const nameRef = (name, flags) => new RegExp(`(?<![\\w\\[])(\\[?)${escapeRe(name)}(\\]?)(?=\\.)`, flags);

/**
 * The databases (of `databases`, schema file names) that `sql` reads through three-part names, either as named in
 * `environment` or by their own name, in the order the query first mentions them, so the main one comes first.
 */
export function databasesIn(sql, databases, environment) {
  const found = [];
  for (const db of databases || []) {
    const at = [db, databaseName(db, environment)].map((n) => String(sql || "").search(nameRef(n, "i"))).filter((i) => i >= 0);
    if (at.length) found.push([db, Math.min(...at)]);
  }
  return found.sort((a, b) => a[1] - b[1]).map(([db]) => db);
}
