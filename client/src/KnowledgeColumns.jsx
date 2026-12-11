import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import Segmented from "./components/Segmented.jsx";

// Incomplete: in the schema but not in the table's file, so nobody has said what it is. Not used: listed under
// not_used: in the table's file, so someone has decided reports don't need it.
/** A column's statuses, the one set of labels for every page: [id, label, how a count reads ("3 …")]. */
export const COLUMN_STATUS = [
  ["defined", "Defined", "defined"],
  ["todo", "Open questions", "with open questions"],
  ["undefined", "Incomplete", "incomplete"],
  ["not_used", "Not used", "not used"],
];
const STATUS = COLUMN_STATUS;
const STATUS_COUNT = Object.fromEntries(COLUMN_STATUS.map(([id, , count]) => [id, count]));

/** A not-used column's cell: a neutral tag, a decision rather than a gap, and why, when the file says. */
const NotUsed = ({ reason }) => (
  <><span className="kn-tag-unused">Not used</span>{reason && <span className="kn-unused-why">{reason}</span>}</>
);
const SORTS = [["column", "Column"], ["type", "Data type"], ["definition", "Definition"]];
const plural = (n, one, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const countBy = (rows) => rows.reduce((a, r) => ({ ...a, [r.status]: (a[r.status] || 0) + 1 }), {});
const FIRST_VALUES = 3; // a coded column shows this many values, then "…", until clicked
const DEFAULT_DB = "APM";
const DEFAULT_TABLE = "APM.loan";

/**
 * Every column of every table file: its data type (from the schema files), its definition and, for a column with a set
 * of codes, what each value means (both from knowledge/tables). Filter by database, table and status (used columns by default), search, and
 * sort by any heading. Rows are grouped under their table, in A–Z order whatever their status. `reload` changes after a save,
 * to read the files again.
 */
export default function KnowledgeColumns({ query, reload, onSaved }) {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  // Opens on APM.loan; falls back to everything if that table has no file
  const [database, setDatabase] = useState(DEFAULT_DB);
  const [table, setTable] = useState(DEFAULT_TABLE);
  const [status, setStatus] = useState("used"); // not-used columns are hidden until asked for; incomplete ones show
  const [sort, setSort] = useState({ key: null, dir: 1 });
  const [saved, setSaved] = useState(0); // counts column changes, to read the files again
  const [change, setChange] = useState(null); // the last column change, for its Undo

  useEffect(() => {
    // A not-used column keeps its type and the reason it isn't used, but not its values
    const hide = (r) => (r.status === "not_used" ? { ...r, values: [] } : r);
    api.knowledgeColumns().then((d) => {
      setRows(d.rows.map(hide));
      setTable((t) => (t === DEFAULT_TABLE && !d.rows.some((r) => `${r.database}.${r.table}` === t) ? "" : t));
      setDatabase((db) => (db === DEFAULT_DB && !d.rows.some((r) => r.database === db) ? "" : db));
    }).catch((e) => setError(e.message));
  }, [reload, saved]);
  const afterSave = (c) => { setSaved((n) => n + 1); if (c?.undo) setChange(c); onSaved?.(); };
  const afterUndo = () => { setSaved((n) => n + 1); onSaved?.(); };

  const databases = useMemo(() => [...new Set((rows || []).map((r) => r.database))], [rows]);
  const inDb = useMemo(() => (rows || []).filter((r) => !database || r.database === database), [rows, database]);
  // The table list only has the chosen database's tables
  const tables = useMemo(() => [...new Set(inDb.map((r) => `${r.database}.${r.table}`))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [inDb]);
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
  const shown = scoped.filter((r) => !status || (status === "used" ? r.status !== "not_used" : r.status === status));

  // Grouped by table, tables in A–Z order; within a table columns are in A–Z order, whatever their status, unless a
  // heading sorts them
  const groups = [];
  const byKey = new Map();
  for (const r of shown) {
    const key = `${r.database}.${r.table}`;
    if (!byKey.has(key)) { byKey.set(key, { key, database: r.database, table: r.table, rows: [] }); groups.push(byKey.get(key)); }
    byKey.get(key).rows.push(r);
  }
  groups.sort((a, b) => a.key.localeCompare(b.key, undefined, { sensitivity: "base" }));
  const byName = (a, b) => a.column.localeCompare(b.column, undefined, { sensitivity: "base" });
  for (const g of groups) {
    const az = [...g.rows].sort(byName);
    g.rows = sort.key ? az.sort((a, b) => (a[sort.key] || "").localeCompare(b[sort.key] || "") * sort.dir) : az;
  }
  const hasValues = shown.some((r) => r.values.length > 0); // no Values column when nothing in view has any
  const cols = hasValues ? 4 : 3;
  const missingTypes = shown.filter((r) => !r.type && r.status !== "not_used").length;
  // Click a heading: ascending, descending, then back to A–Z order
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
          {[["used", "Used", scoped.length - (counts.not_used || 0)], ...STATUS.map(([id, name]) => [id, name, counts[id] || 0]), ["", "All", scoped.length]].map(([id, name, n]) => (
            <button key={id || "all"} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}>
              {id && id !== "used" && <i className={`kn-cs-dot kn-cs-${id}`} />}{name}<span className="kn-cs-n">{n.toLocaleString()}</span>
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
                {g.rows.map((r) => <Row key={`${r.file}#${r.column}`} r={r} cols={cols} onSaved={afterSave} />)}
              </tbody>
            ))}
          </table>
        </div>
      )}

      <UndoNotice change={change} onUndone={afterUndo} onClose={() => setChange(null)} />
      <p className="kn-cols-foot muted">
        {plural(shown.length, "column")} in {plural(groups.length, "table")}
        {missingTypes > 0 && <> · {plural(missingTypes, "column")} without a data type, because their table isn't in <code>server/schemas/</code>; * = read from the definition</>}
      </p>
    </div>
  );
}

/** A table's band: its name, database and how much of it is defined. */
function TableHead({ g, total }) {
  const all = STATUS.reduce((n, [id]) => n + (total[id] || 0), 0) || 1;
  return (
    <div className="kn-cols-ghead">
      <span className="kn-cols-gname">{g.table}</span>
      <span className="kn-cols-gdb">{g.database}</span>
      <span className="kn-cols-gmeta">
        <span>{total.defined || 0} {STATUS_COUNT.defined}</span>
        {total.todo > 0 && <span>{total.todo} {STATUS_COUNT.todo}</span>}
        {total.undefined > 0 && <span>{total.undefined} {STATUS_COUNT.undefined}</span>}
        <span>{total.not_used || 0} {STATUS_COUNT.not_used}</span>
        <span className="kn-cols-gbar" aria-hidden="true">
          {STATUS.map(([id]) => total[id] > 0 && (
            <span key={id} className={`kn-cs-${id}`} style={{ width: `${(total[id] / all) * 100}%` }} />
          ))}
        </span>
      </span>
    </div>
  );
}

/** A column's data type, from the schema file, or read from its definition (marked *) when the table isn't in one. */
export function DataType({ r }) {
  if (!r.type) return <span className="kn-cols-none" title="This table isn't in a schema file">—</span>;
  return (
    <span className={`kn-type${r.typeFromText ? " is-guess" : ""}`}
      title={r.typeFromText ? "Read from the definition; the table isn't in the schema file" : undefined}>
      {r.type}{r.typeFromText && "*"}
    </span>
  );
}

const ROW_CLASS = { todo: " is-todo", undefined: " is-undefined", not_used: " is-unused" };

/** A column's row; with no values its definition takes the Values cell too, so it doesn't wrap early. An incomplete
 *  column keeps its data type and says so where the definition goes; a not-used one is faded, with a Not used tag and
 *  its reason. Each definition has a dropdown to change the column's status. */
function Row({ r, cols, onSaved }) {
  return (
    <tr className={`kn-cols-row${ROW_CLASS[r.status] || ""}`}>
      <td><code className="kn-cols-name">{r.column}</code></td>
      <td><DataType r={r} /></td>
      <td className="kn-cols-def" colSpan={r.values.length ? 1 : cols - 2}><Definition row={r} onSaved={onSaved} /></td>
      {r.values.length > 0 && <td><Values list={r.values} /></td>}
    </tr>
  );
}

/**
 * A column's definition cell: what it says (the definition, "Incomplete" or "Not used") and a dropdown to set
 * the column to incomplete, not used, or defined. Defining opens a box to write the definition in; the other two
 * save straight away. An incomplete column, and a defined one in a confirmed table file, have no dropdown
 * showing: clicking "Incomplete" or the definition opens the choices. `onSaved` runs after a change is written to the table file.
 */
export function Definition({ row, onSaved, menuOnly = false }) {
  const current = row.status === "todo" ? "defined" : row.status;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(null); // where the open menu goes, { left, top }, or null
  const menuRef = useRef(null);
  // No dropdown showing for an incomplete column, a defined one in a confirmed table, or anywhere with menuOnly:
  // a click opens the choices
  const quiet = menuOnly || current === "undefined" || (current === "defined" && row.confirmed);
  const choices = {
    undefined: [["defined", "Add definition…"], ["not_used", "Not used"]],
    not_used: [["defined", "Add definition…"], ["undefined", "Incomplete"]],
    defined: [["undefined", "Incomplete"], ["not_used", "Not used"], ["edit", "Edit definition…"]],
  }[current];
  // The menu closes on a click anywhere else, or Escape
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e) => { if (!menuRef.current?.contains(e.target)) setMenu(null); };
    const esc = (e) => { if (e.key === "Escape") setMenu(null); };
    const close = () => setMenu(null); // it's placed on the window, so it would drift on scroll
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [menu]);
  const save = async (status, definition) => {
    setBusy(true); setError("");
    try { const c = await api.setColumnStatus(row, status, definition); setEditing(false); onSaved?.(c); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  const pick = (status) => {
    setMenu(null);
    // A not-used column kept its text under not_used:, so defining it again starts from that
    if (status === "defined" || status === "edit") { setDraft(row.meaning || row.definition || ""); setEditing(true); setError(""); return; }
    if (status === current) return;
    // Incomplete takes the definition out of the file; Not used keeps it
    if (status === "undefined" && current === "defined" && !window.confirm(
      `Remove the definition of ${row.column}?\n\nIts text is taken out of the table file. To keep the text, choose Not used instead.`)) return;
    save(status);
  };

  if (editing) {
    return (
      <form className="kn-def-edit" onSubmit={(e) => { e.preventDefault(); save("defined", draft); }}>
        <textarea className="ta" rows={3} value={draft} autoFocus disabled={busy} aria-label={`Definition of ${row.column}`}
          placeholder="What this column holds, in business terms"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(false);
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); save("defined", draft); }
          }} />
        <span className="kn-def-actions">
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !draft.trim()}>{busy ? "Saving…" : "Save"}</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setEditing(false)}>Cancel</button>
          {error && <span className="error">{error}</span>}
        </span>
      </form>
    );
  }
  if (quiet) {
    return (
      <div className="kn-def" ref={menuRef}>
        <button type="button" className="kn-def-text kn-def-quiet" aria-haspopup="menu" aria-expanded={!!menu}
          title={current === "undefined" ? "Define this column, or mark it not used" : "Change this column"} disabled={busy} onClick={(e) => {
            // Placed on the window, under the click, so the table's scroll area doesn't cut it off; above it near the bottom
            const r = e.currentTarget.getBoundingClientRect();
            const top = e.clientY + 6;
            setMenu(menu ? null : { left: Math.min(e.clientX, window.innerWidth - 190), ...(top + 130 > window.innerHeight ? { bottom: window.innerHeight - r.top + 4 } : { top }) });
          }}>
          {current === "undefined" ? <span className="kn-cols-pending">Incomplete</span>
            : current === "not_used" ? <NotUsed reason={row.definition} /> : row.definition}
          {error && <span className="error"> {error}</span>}
        </button>
        {menu && (
          <div className="kn-def-menu" role="menu" style={menu}>
            {choices.map(([id, name]) => (
              <button key={id} type="button" role="menuitem" onClick={() => pick(id)}>{name}</button>
            ))}
          </div>
        )}
      </div>
    );
  }
  return (
    <div className="kn-def">
      <span className="kn-def-text">
        {current === "not_used" && <NotUsed reason={row.definition} />}
        {current === "defined" && row.definition}
        {error && <span className="error"> {error}</span>}
      </span>
      <select className="sel kn-def-pick" value={current} disabled={busy} aria-label={`Status of ${row.column}`}
        onChange={(e) => pick(e.target.value)}>
        <option value="undefined">Incomplete</option>
        <option value="not_used">Not used</option>
        <option value="defined">{current === "defined" ? "Defined" : "Add definition…"}</option>
        {current === "defined" && <option value="edit">Edit definition…</option>}
      </select>
    </div>
  );
}


/**
 * After a column change: what changed, with Undo, which puts the table file back as it was before the change. It
 * goes by itself after a while. `onUndone` runs after an undo, to read the files again.
 */
export function UndoNotice({ change, onUndone, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setError("");
    if (!change) return undefined;
    const t = setTimeout(onClose, 12_000);
    return () => clearTimeout(t);
  }, [change]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!change) return null;
  const undo = async () => {
    setBusy(true); setError("");
    try { await api.undoColumnChange(change); onClose(); onUndone?.(); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); }
  };
  return (
    <div className="kn-undo" role="status">
      <span><code>{change.column}</code> is now {STATUS_COUNT[change.status]}.</span>
      {error && <span className="kn-undo-err">{error}</span>}
      <button type="button" className="kn-undo-btn" onClick={undo} disabled={busy}>{busy ? "Undoing…" : "Undo"}</button>
      <button type="button" className="kn-undo-x" onClick={onClose} aria-label="Close">×</button>
    </div>
  );
}

/** What each value of a coded column means, as compact chips; a long list shows its first three and "…" until clicked. */
export function Values({ list }) {
  const [all, setAll] = useState(false);
  const long = list.length > FIRST_VALUES;
  const shown = all || !long ? list : list.slice(0, FIRST_VALUES);
  const hidden = list.length - FIRST_VALUES;
  return (
    // Folded, a click anywhere on the values opens them all
    <div className={`kn-vals${long && !all ? " is-folded" : ""}`} onClick={long && !all ? () => setAll(true) : undefined}
      title={long && !all ? `Show all ${list.length} values` : undefined}>
      {shown.map((v) => <span key={v.value} className="kn-val"><code>{v.value}</code>{v.meaning}</span>)}
      {long && (
        <button type="button" className="kn-val-more" aria-expanded={all}
          aria-label={all ? "Show fewer values" : `Show ${hidden} more ${hidden === 1 ? "value" : "values"}`}
          onClick={(e) => { e.stopPropagation(); setAll(!all); }}>
          {all ? "Show fewer" : <>…<span className="kn-val-n">+{hidden}</span></>}
        </button>
      )}
    </div>
  );
}
