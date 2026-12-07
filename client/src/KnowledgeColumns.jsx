import { useEffect, useMemo, useState } from "react";
import { api } from "./api.js";
import Segmented from "./components/Segmented.jsx";

const STATUS = [["defined", "Defined"], ["todo", "Has TODO"], ["not_used", "Not used"]];
// Columns without a definition count as not used, together with those under not_used: in the table's file
const groupOf = (status) => (status === "undefined" ? "not_used" : status);
const SORTS = [["column", "Column"], ["type", "Data type"], ["definition", "Definition"]];
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const countBy = (rows) => rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});
const FIRST_VALUES = 6;
const DEFAULT_DB = "APM";
const DEFAULT_TABLE = "APM.loan";

/**
 * Every column of every table file: its data type (from the schema files), its definition and, for a column with a set
 * of codes, what each value means (both from knowledge/tables). Filter by database, table and status, search, and
 * sort by any heading. Rows are grouped under their table, with not-used columns last. `reload` changes after a save,
 * to read the files again.
 */
export default function KnowledgeColumns({ query, reload }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  // Opens on APM.loan; falls back to everything if that table has no file
  const [database, setDatabase] = useState(DEFAULT_DB);
  const [table, setTable] = useState(DEFAULT_TABLE);
  const [status, setStatus] = useState("");
  const [sort, setSort] = useState({ key: null, dir: 1 });

  useEffect(() => {
    // A not-used column shows nothing but "Not used": no type, no reason, and searching doesn't find them
    const hide = (r) => (groupOf(r.status) === "not_used"
      ? { ...r, status: "not_used", type: "", typeFromText: false, definition: "", values: [] } : r);
    api.knowledgeColumns().then((d) => {
      setRows(d.rows.map(hide));
      setTable((t) => (t === DEFAULT_TABLE && !d.rows.some((r) => `${r.database}.${r.table}` === t) ? "" : t));
      setDatabase((db) => (db === DEFAULT_DB && !d.rows.some((r) => r.database === db) ? "" : db));
    }).catch((e) => setError(e.message));
  }, [reload]);

  const databases = useMemo(() => [...new Set((rows || []).map((r) => r.database))], [rows]);
  const inDb = useMemo(() => (rows || []).filter((r) => !database || r.database === database), [rows, database]);
  // The table list only has the chosen database's tables
  const tables = useMemo(() => [...new Set(inDb.map((r) => `${r.database}.${r.table}`))], [inDb]);
  const totals = useMemo(() => {
    const out = {};
    for (const r of rows || []) {
      const t = (out[`${r.database}.${r.table}`] ||= {});
      t[r.status] = (t[r.status] || 0) + 1;
    }
    return out;
  }, [rows]);
  const pickDatabase = (db) => {
    setDatabase(db);
    if (db && table && !table.startsWith(`${db}.`)) setTable("");
  };

  if (error) return <div className="panel"><p className="error">{error}</p></div>;
  if (!rows) return <div className="panel muted">Loading the columns…</div>;
  if (!rows.length) return <div className="panel muted">No table files in <code>knowledge/tables/</code> yet.</div>;

  const q = query.trim().toLowerCase();
  const scoped = inDb.filter((r) => (!table || `${r.database}.${r.table}` === table)
    && (!q || [r.table, r.column, r.type, r.definition, ...r.values.flatMap((v) => [v.value, v.meaning])].some((s) => s.toLowerCase().includes(q))));
  const counts = countBy(scoped);
  const shown = scoped.filter((r) => !status || r.status === status);

  // Grouped by table, in file order; within a table not-used columns go last, unless a heading sorts them
  const groups = [];
  const byKey = new Map();
  for (const r of shown) {
    const key = `${r.database}.${r.table}`;
    if (!byKey.has(key)) { byKey.set(key, { key, database: r.database, table: r.table, rows: [] }); groups.push(byKey.get(key)); }
    byKey.get(key).rows.push(r);
  }
  for (const g of groups) {
    g.rows = sort.key
      ? [...g.rows].sort((a, b) => (a[sort.key] || "").localeCompare(b[sort.key] || "") * sort.dir)
      : [...g.rows.filter((r) => r.status !== "not_used"), ...g.rows.filter((r) => r.status === "not_used")];
  }
  const hasValues = shown.some((r) => r.values.length > 0); // no Values column when nothing in view has any
  const cols = hasValues ? 4 : 3;
  const missingTypes = shown.filter((r) => !r.type && r.status !== "not_used").length;
  // Click a heading: ascending, descending, then back to file order
  const nextSort = (k) => setSort((s) => (s.key !== k ? { key: k, dir: 1 } : s.dir > 0 ? { key: k, dir: -1 } : { key: null, dir: 1 }));

  return (
    <div className="panel kn-cols">
      <div className="kn-cols-bar">
        <Segmented label="Database" value={database} onChange={pickDatabase}
          options={[["", "All"], ...databases.map((d) => [d, d])]} />
        <select className="sel kn-cols-pick" value={table} onChange={(e) => setTable(e.target.value)} aria-label="Table">
          <option value="">All tables ({tables.length})</option>
          {tables.map((t) => <option key={t} value={t}>{t.slice(t.indexOf(".") + 1)}</option>)}
        </select>
        <div className="kn-cols-status" role="group" aria-label="Status">
          {[["", "All", scoped.length], ...STATUS.map(([id, name]) => [id, name, counts[id] || 0])].map(([id, name, n]) => (
            <button key={id || "all"} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}>
              {id && <i className={`kn-cs-dot kn-cs-${id}`} />}{name}<span className="kn-cs-n">{n.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </div>

      {shown.length === 0 ? <p className="muted kn-cols-empty">Nothing matches.</p> : (
        <div className="kn-cols-scroll">
          <table className="kn-cols-table">
            <colgroup>
              <col className="kn-cw-col" /><col className="kn-cw-type" /><col />{hasValues && <col className="kn-cw-vals" />}
            </colgroup>
            <thead>
              <tr>
                {SORTS.map(([k, name]) => (
                  <th key={k} aria-sort={sort.key === k ? (sort.dir > 0 ? "ascending" : "descending") : "none"}>
                    <button type="button" className={sort.key === k ? "on" : ""} onClick={() => nextSort(k)}>
                      {name}<span className="kn-sort" aria-hidden="true">{sort.key === k ? (sort.dir > 0 ? "↑" : "↓") : "↕"}</span>
                    </button>
                  </th>
                ))}
                {hasValues && <th>Values</th>}
              </tr>
            </thead>
            {groups.map((g) => (
              <tbody key={g.key}>
                <tr className="kn-cols-group">
                  <th colSpan={cols} scope="colgroup"><TableHead g={g} total={totals[g.key] || {}} /></th>
                </tr>
                {g.rows.map((r) => <Row key={`${r.file}#${r.column}`} r={r} cols={cols} />)}
              </tbody>
            ))}
          </table>
        </div>
      )}

      <p className="kn-cols-foot muted">
        {plural(shown.length, "column")} in {plural(groups.length, "table")}
        {missingTypes > 0 && <> · {plural(missingTypes, "column")} without a data type, because their table isn't in <code>server/schemas/</code>; * = read from the definition</>}
      </p>
    </div>
  );
}

/** A table's band: its name, database and how much of it is defined. */
function TableHead({ g, total }) {
  const all = (total.defined || 0) + (total.todo || 0) + (total.not_used || 0) || 1;
  return (
    <div className="kn-cols-ghead">
      <span className="kn-cols-gname">{g.table}</span>
      <span className="kn-cols-gdb">{g.database}</span>
      <span className="kn-cols-gmeta">
        <span>{total.defined || 0} defined</span>
        {total.todo > 0 && <span>{total.todo} TODO</span>}
        <span>{total.not_used || 0} not used</span>
        <span className="kn-cols-gbar" aria-hidden="true">
          {["defined", "todo", "not_used"].map((id) => total[id] > 0 && (
            <span key={id} className={`kn-cs-${id}`} style={{ width: `${(total[id] / all) * 100}%` }} />
          ))}
        </span>
      </span>
    </div>
  );
}

/** A column's row; with no values its definition takes the Values cell too, so it doesn't wrap early. */
function Row({ r, cols }) {
  if (r.status === "not_used") {
    return (
      <tr className="kn-cols-row is-unused">
        <td><code className="kn-cols-name">{r.column}</code></td>
        <td><span className="kn-cols-na">N/A</span></td>
        <td colSpan={cols - 2}><span className="kn-cols-na">Not used</span></td>
      </tr>
    );
  }
  return (
    <tr className={`kn-cols-row${r.status === "todo" ? " is-todo" : ""}`}>
      <td><code className="kn-cols-name">{r.column}</code></td>
      <td>
        {r.type ? (
          <span className={`kn-type${r.typeFromText ? " is-guess" : ""}`}
            title={r.typeFromText ? "Read from the definition; the table isn't in the schema file" : undefined}>
            {r.type}{r.typeFromText && "*"}
          </span>
        ) : <span className="kn-cols-none" title="This table isn't in a schema file">—</span>}
      </td>
      <td className="kn-cols-def" colSpan={r.values.length ? 1 : cols - 2}>{r.definition}</td>
      {r.values.length > 0 && <td><Values list={r.values} /></td>}
    </tr>
  );
}

/** What each value of a coded column means, as compact chips; a long list shows its first few until opened. */
function Values({ list }) {
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, FIRST_VALUES);
  return (
    <div className="kn-vals">
      {shown.map((v) => <span key={v.value} className="kn-val"><code>{v.value}</code>{v.meaning}</span>)}
      {list.length > FIRST_VALUES && (
        <button type="button" className="kn-val-more" onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `+${list.length - FIRST_VALUES} more`}
        </button>
      )}
    </div>
  );
}
