import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
const NO_TYPE = "-"; // the data-type filter's choice for columns without one
/** A data type without its size, for the filter: "varchar(50)" -> "varchar". */
const baseType = (t) => (t ? t.split("(")[0].trim().toLowerCase() : NO_TYPE);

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
  const [type, setType] = useState(""); // a base data type, NO_TYPE, or "" for all
  const [status, setStatus] = useState("used"); // not-used columns are hidden until asked for; incomplete ones show
  const [sort, setSort] = useState({ key: null, dir: 1 });
  const [saved, setSaved] = useState(0); // counts column changes, to read the files again
  const [change, setChange] = useState(null); // the last column change, for its Undo
  const [adding, setAdding] = useState(""); // the table ("db.table") with the add-a-column row open
  const [files, setFiles] = useState([]); // every table file, so one with no columns still shows

  useEffect(() => {
    // A not-used column keeps its type and the reason it isn't used, but not its values
    const hide = (r) => (r.status === "not_used" ? { ...r, values: [] } : r);
    api.knowledgeColumns().then((d) => {
      const all = d.tables || d.rows;
      setRows(d.rows.map(hide));
      setFiles(d.tables || []);
      setTable((t) => (t === DEFAULT_TABLE && !all.some((r) => `${r.database}.${r.table}` === t) ? "" : t));
      setDatabase((db) => (db === DEFAULT_DB && !all.some((r) => r.database === db) ? "" : db));
    }).catch((e) => setError(e.message));
  }, [reload, saved]);
  const afterSave = (c) => { setSaved((n) => n + 1); if (c?.undo) setChange(c); onSaved?.(); };
  const afterUndo = () => { setSaved((n) => n + 1); onSaved?.(); };

  const databases = useMemo(() => [...new Set([...files, ...(rows || [])].map((r) => r.database))].sort(), [rows, files]);
  const inDb = useMemo(() => (rows || []).filter((r) => !database || r.database === database), [rows, database]);
  // The table list only has the chosen database's tables
  const tables = useMemo(() => [...new Set([...files.filter((f) => !database || f.database === database), ...inDb].map((r) => `${r.database}.${r.table}`))]
    .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), [inDb, files, database]);
  // The data types in the chosen database and table, without their sizes; columns without one come last
  const types = useMemo(() => [...new Set(inDb.filter((r) => !table || `${r.database}.${r.table}` === table).map((r) => baseType(r.type)))]
    .sort((a, b) => (a === NO_TYPE) - (b === NO_TYPE) || a.localeCompare(b)), [inDb, table]);
  const totals = useMemo(() => {
    const out = {};
    for (const r of rows || []) {
      const t = (out[`${r.database}.${r.table}`] ||= {});
      t[r.status] = (t[r.status] || 0) + 1;
    }
    return out;
  }, [rows]);
  // Each database's data types in use, most used first, to offer when setting a column's type
  const typesByDb = useMemo(() => {
    const n = {};
    for (const r of rows || []) if (r.type && !r.typeFromText) ((n[r.database] ||= {})[r.type.toLowerCase()] = (n[r.database][r.type.toLowerCase()] || 0) + 1);
    return Object.fromEntries(Object.entries(n).map(([db, c]) => [db, Object.keys(c).sort((a, b) => c[b] - c[a]).slice(0, 12)]));
  }, [rows]);
  const pickDatabase = (db) => {
    setDatabase(db);
    if (db && table && !table.startsWith(`${db}.`)) setTable("");
  };

  if (error) return <div className="panel"><p className="error">{error}</p></div>;
  if (!rows) return <div className="panel muted">Loading the columns…</div>;
  if (!rows.length && !files.length) return <div className="panel muted">No table files in <code>knowledge/tables/</code> yet.</div>;

  const q = query.trim().toLowerCase();
  const scoped = inDb.filter((r) => (!table || `${r.database}.${r.table}` === table)
    && (!type || baseType(r.type) === type)
    && (!q || [r.table, r.column, r.type, r.definition, ...r.values.flatMap((v) => [v.value, v.meaning])].some((s) => s.toLowerCase().includes(q))));
  const counts = countBy(scoped);
  const shown = scoped.filter((r) => !status || (status === "used" ? r.status !== "not_used" : r.status === status));

  // Grouped by table, tables in A–Z order; within a table columns are in A–Z order, whatever their status, unless a
  // heading sorts them
  const groups = [];
  const byKey = new Map();
  for (const r of shown) {
    const key = `${r.database}.${r.table}`;
    if (!byKey.has(key)) { byKey.set(key, { key, database: r.database, table: r.table, info: r, rows: [] }); groups.push(byKey.get(key)); }
    byKey.get(key).rows.push(r);
  }
  // A table file with no columns yet shows as an empty table, so its first column can be added; not when filtering
  // by data type, or by a status other than Used or All
  if (!type && (status === "used" || !status)) {
    for (const f of files) {
      const key = `${f.database}.${f.table}`;
      if (totals[key] || (database && f.database !== database) || (table && key !== table) || (q && !f.table.toLowerCase().includes(q))) continue;
      groups.push({ key, database: f.database, table: f.table, info: f, rows: [] });
    }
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
        <select className="sel kn-cols-pick" value={type} onChange={(e) => setType(e.target.value)} aria-label="Data type">
          <option value="">All data types</option>
          {type && !types.includes(type) && <option value={type}>{type === NO_TYPE ? "No data type" : type}</option>}
          {types.map((t) => <option key={t} value={t}>{t === NO_TYPE ? "No data type" : t}</option>)}
        </select>
        <div className="kn-cols-status" role="group" aria-label="Status">
          {[["used", "Used", scoped.length - (counts.not_used || 0)], ...STATUS.map(([id, name]) => [id, name, counts[id] || 0]), ["", "All", scoped.length]].map(([id, name, n]) => (
            <button key={id || "all"} type="button" aria-pressed={status === id} onClick={() => setStatus(id)}>
              {id && id !== "used" && <i className={`kn-cs-dot kn-cs-${id}`} />}{name}<span className="kn-cs-n">{n.toLocaleString()}</span>
            </button>
          ))}
        </div>
      </div>

      {groups.length === 0 ? <p className="muted kn-cols-empty">Nothing matches.</p> : (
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
                  <th colSpan={cols} scope="colgroup">
                    <TableHead g={g} total={totals[g.key] || {}} adding={adding === g.key}
                      onAdd={() => setAdding((a) => (a === g.key ? "" : g.key))} />
                  </th>
                </tr>
                {adding === g.key && (
                  <AddColumn table={g.info} cols={cols} choices={typesByDb[g.database]}
                    taken={(rows || []).filter((r) => `${r.database}.${r.table}` === g.key).map((r) => r.column)}
                    onCancel={() => setAdding("")} onSaved={(c) => { setAdding(""); afterSave(c); }} />
                )}
                {!g.rows.length && adding !== g.key && (
                  <tr className="kn-cols-row"><td colSpan={cols} className="muted">No columns yet. Use + Add column to add the first one.</td></tr>
                )}
                {g.rows.map((r) => <Row key={`${r.file}#${r.column}`} r={r} cols={cols} choices={typesByDb[r.database]} onSaved={afterSave} />)}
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
function TableHead({ g, total, adding, onAdd }) {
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
      <button type="button" className="kn-cols-add" aria-expanded={adding} onClick={onAdd}
        title={`Add a column to ${g.table}`}>+ Add column</button>
    </div>
  );
}

/**
 * The row for adding a column to a table: its name, data type (optional) and definition (optional; without one the
 * column is incomplete). `taken` are the table's column names already, `choices` the database's usual types. A table
 * with no file yet ({ database, table } only) has its file started when the column is saved.
 */
export function AddColumn({ table, cols, choices = [], taken, onCancel, onSaved }) {
  const [name, setName] = useState("");
  const [type, setType] = useState("");
  const [definition, setDefinition] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const n = name.trim();
  const bad = n && !/^[A-Za-z_]\w*$/.test(n) ? "Only letters, digits and _, not starting with a digit."
    : taken.some((c) => c.toLowerCase() === n.toLowerCase()) ? `${table.table} already has ${n}.` : "";
  const save = async (e) => {
    e.preventDefault();
    if (!n || bad || busy) return;
    setBusy(true); setError("");
    try {
      // A table with no file yet (shown on Coverage as missing) gets one first
      const target = table.file ? table : { ...table, ...(await api.createTable(table.database, table.table)) };
      onSaved(await api.addColumn(target, n, definition.trim(), type.trim()));
    }
    catch (err) { setError(err.message); setBusy(false); }
  };
  const esc = (e) => { if (e.key === "Escape") onCancel(); };
  const listId = `kn-add-types-${table.database}-${table.table}`;
  return (
    <tr className="kn-cols-row kn-cols-addrow">
      <td colSpan={cols}>
        <form className="kn-add-form" onSubmit={save} onKeyDown={esc}>
          <input className="inp" autoFocus value={name} disabled={busy} placeholder="column_name" aria-label="Column name"
            onChange={(e) => setName(e.target.value)} />
          <input className="inp" value={type} disabled={busy} placeholder="Data type, e.g. int" aria-label="Data type"
            list={listId} onChange={(e) => setType(e.target.value)} />
          <datalist id={listId}>
            {[...new Set([...choices, ...COMMON_TYPES])].map((t) => <option key={t} value={t} />)}
          </datalist>
          <textarea className="ta" rows={2} value={definition} disabled={busy} aria-label="Definition"
            placeholder="What this column holds, in business terms (leave blank to mark it incomplete)"
            onChange={(e) => setDefinition(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save(e); }} />
          <span className="kn-def-actions">
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !n || !!bad}>{busy ? "Adding…" : "Add column"}</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={onCancel}>Cancel</button>
            {(bad || error) && <span className="error">{bad || error}</span>}
          </span>
        </form>
      </td>
    </tr>
  );
}

/** The usual SQL Server types, offered for a column whose table isn't in the schema file. */
const COMMON_TYPES = ["int", "bigint", "smallint", "tinyint", "bit", "decimal(18,2)", "money", "float", "date", "datetime",
  "datetime2", "char(1)", "varchar(50)", "varchar(255)", "varchar(max)", "nvarchar(50)", "nvarchar(255)", "nvarchar(max)",
  "uniqueidentifier"];

/**
 * A column's data type, from the schema file, or read from its definition (marked *) when the table isn't in one.
 * When the schema file doesn't give it and `onSaved` is passed, clicking it opens a menu that sets it in the table
 * file, as the column's type: (`choices` are offered first, then the usual types; the box at the top filters them or takes any type).
 */
export function DataType({ r, choices = [], onSaved }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(null); // where the open menu goes, or null
  const [find, setFind] = useState(""); // what's typed in the menu: filters the list, or a type of its own
  const [own, setOwn] = useState(false); // typing a type of one's own: the list goes, Enter saves what's typed
  const findRef = useRef(null);
  const cellRef = useRef(null);
  const popRef = useRef(null);
  // The menu closes on a click anywhere else, Escape, scroll or resize, like a definition's
  useEffect(() => {
    if (!menu) return undefined;
    const away = (e) => { if (!cellRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setMenu(null); };
    const esc = (e) => { if (e.key === "Escape") setMenu(null); };
    const close = (e) => { if (!popRef.current?.contains(e.target)) setMenu(null); }; // its own list scrolls
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [menu]);

  if (r.typeEditable && onSaved) {
    const set = r.typeFromText ? "" : r.type.toLowerCase(); // a type read from the definition isn't saved yet
    const guess = r.typeFromText ? r.type.toLowerCase() : "";
    const list = [...new Set([guess, ...choices.map((c) => c.toLowerCase()), ...COMMON_TYPES].filter(Boolean))];
    const q = find.trim().toLowerCase().replace(/\s+/g, " ");
    const shown = own ? [] : q ? list.filter((t) => t.includes(q)) : list;
    // Like int, varchar(50), nvarchar(max) or decimal(18,2); the server checks it too
    const valid = /^[a-z][a-z0-9_]*(?: ?\(\s*(?:\d+|max)\s*(?:,\s*\d+\s*)?\))?$/.test(q);
    const save = async (t) => {
      setMenu(null);
      if (t === set) return;
      setBusy(true); setError("");
      try { onSaved(await api.setColumnType(r, t)); }
      catch (e) { setError(e.message); }
      finally { setBusy(false); }
    };
    const open = (e) => {
      if (menu) { setMenu(null); return; }
      // Placed on the window with a corner at the click, growing out of it; upwards near the bottom of the window
      const x = e.clientX, y = e.clientY;
      const left = Math.max(4, Math.min(x, window.innerWidth - 200));
      const up = y + 320 > window.innerHeight;
      setFind(""); setOwn(false); setError("");
      setMenu({ left, ...(up ? { bottom: window.innerHeight - y } : { top: y }), transformOrigin: `${x - left}px ${up ? "100%" : "0"}` });
    };
    return (
      <span className="kn-type-edit" ref={cellRef}>
        <button type="button" className="kn-type-quiet" aria-haspopup="menu" aria-expanded={!!menu} disabled={busy}
          title={error || (guess ? "Read from the definition; click to save it or pick another" : set ? "Change the data type" : "Set the data type")}
          onClick={open}>
          {busy ? <span className="kn-cols-none">…</span>
            : set ? <span className="kn-type">{set}</span>
            : guess ? <span className="kn-type is-guess">{guess}*</span>
            : <span className="kn-type-add">Add type</span>}
        </button>
        {error && <span className="error kn-type-err">{error}</span>}
        {menu && createPortal(
          <div className="kn-def-menu kn-type-menu" role="menu" style={menu} ref={popRef}>
            <input ref={findRef} className="kn-type-find" autoFocus value={find}
              placeholder={own ? "Type it, e.g. varchar(20)" : "Find a type"}
              aria-label={`Data type of ${r.column}`} onChange={(e) => setFind(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" || !q) return;
                e.preventDefault();
                if (shown.includes(q) || (!shown.length && valid)) save(q); else if (shown.length) save(shown[0]);
              }} />
            {q && !list.includes(q) && (valid
              ? <button type="button" role="menuitem" className="kn-type-use" onClick={() => save(q)}>Use <code>{q}</code></button>
              : own && <span className="kn-type-hint">Write it like int, varchar(50) or decimal(18,2)</span>)}
            <div className="kn-type-list">
              {shown.map((t) => (
                <button key={t} type="button" role="menuitem" className={t === set ? "on" : ""} onClick={() => save(t)}>
                  <code>{t}</code>{t === guess && <span className="kn-type-note">from the definition</span>}
                </button>
              ))}
            </div>
            {!own && (
              <button type="button" role="menuitem" className="kn-type-own"
                onClick={() => { setOwn(true); findRef.current?.focus(); }}>Type your own…</button>
            )}
            {set && <button type="button" role="menuitem" className="kn-type-clear" onClick={() => save("")}>Remove type</button>}
          </div>,
          cellRef.current?.closest(".rb") || document.body
        )}
      </span>
    );
  }
  if (!r.type) return <span className="kn-cols-none" title="This table isn't in a schema file">—</span>;
  return (
    <span className={`kn-type${r.typeFromText ? " is-guess" : ""}`}
      title={r.typeFromText ? "Read from the definition; the table isn't in the schema file" : undefined}>
      {r.type}{r.typeFromText && "*"}
    </span>
  );
}

const ROW_CLASS = { todo: " is-todo", undefined: " is-undefined", not_used: " is-unused" };

/** A column's row; the definition stays in its own column, and a column with no values leaves the Values cell empty. An incomplete
 *  column keeps its data type and says so where the definition goes; a not-used one is faded, with a Not used tag and
 *  its reason. Each definition has a dropdown to change the column's status. */
function Row({ r, cols, choices, onSaved }) {
  return (
    <tr className={`kn-cols-row${ROW_CLASS[r.defStatus || r.status] || ""}${r.noType ? " is-notype" : ""}`}>
      <td><code className="kn-cols-name">{r.column}</code></td>
      <td><DataType r={r} choices={choices} onSaved={onSaved} /></td>
      <td className="kn-cols-def"><Definition row={r} onSaved={onSaved} /></td>
      {cols > 3 && <td>{r.values.length > 0 && <Values list={r.values} />}</td>}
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
  const def = row.defStatus || row.status; // what the definition says, even when a missing type makes the column incomplete
  const current = def === "todo" ? "defined" : def;
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(null); // where the open menu goes, { left, top }, or null
  const menuRef = useRef(null); // the cell
  const popRef = useRef(null); // the menu, which sits on the app's root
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
    const away = (e) => {
      if (!menuRef.current?.contains(e.target) && !popRef.current?.contains(e.target)) setMenu(null);
    };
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
            // Placed on the window, with a corner at the click, so the table's scroll area doesn't cut it off; it grows
            // out of that point, and opens upwards near the bottom of the window
            if (menu) { setMenu(null); return; }
            const x = e.clientX, y = e.clientY;
            const left = Math.max(4, Math.min(x, window.innerWidth - 190));
            const up = y + 130 > window.innerHeight;
            setMenu({ left, ...(up ? { bottom: window.innerHeight - y } : { top: y }), transformOrigin: `${x - left}px ${up ? "100%" : "0"}` });
          }}>
          {current === "undefined" ? <span className="kn-cols-pending">Incomplete</span>
            : current === "not_used" ? <NotUsed reason={row.definition} /> : row.definition}
          {error && <span className="error"> {error}</span>}
        </button>
        {/* On the app's root (which holds the theme colours), not in the cell: inside a dialog or an animated panel, a
            transform there would move a fixed menu */}
        {menu && createPortal(
          <div className="kn-def-menu" role="menu" style={menu} ref={popRef}>
            {choices.map(([id, name]) => (
              <button key={id} type="button" role="menuitem" onClick={() => pick(id)}>{name}</button>
            ))}
          </div>,
          menuRef.current?.closest(".rb") || document.body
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
      <span><code>{change.column}</code> {change.added ? <>was added to the table{change.status === "undefined" ? ", incomplete" : ""}</> : "type" in change
        ? (change.type ? <>is now <code>{change.type}</code></> : "has no data type now") : <>is now {STATUS_COUNT[change.status]}</>}.</span>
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
