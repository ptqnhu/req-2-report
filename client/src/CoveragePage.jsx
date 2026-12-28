import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import TopBar from "./components/TopBar.jsx";
import { Icon } from "./components/Icon.jsx";
import Segmented from "./components/Segmented.jsx";
import KnowledgeItem from "./KnowledgeItem.jsx";
import SqlCode from "./components/SqlCode.jsx";
import KnowledgeColumns, { AddColumn, COLUMN_STATUS, DataType, Definition, UndoNotice, Values } from "./KnowledgeColumns.jsx";

/** A table's state, worst first: [id, name, help]. */
const STATES = [
  ["incomplete", "Incomplete", "No table file yet, columns still to define, or a TODO"],
  ["complete", "Complete", "Every column is defined or not used, with no TODO"],
];
const STATE_NAME = Object.fromEntries(STATES.map(([id, name]) => [id, name]));
/** Why a table is incomplete, from its detail. */
const NEEDS_WHY = { missing: "no table file yet", columns: "columns still to define", todo: "has a TODO", unconfirmed: "not confirmed yet" };
const stateText = (t) => `${STATE_NAME[t.state]}${NEEDS_WHY[t.detail] ? `: ${NEEDS_WHY[t.detail]}` : ""}`;
const COLUMN_STATES = COLUMN_STATUS.map(([id, , count]) => [id, count]);
const READINESS = {
  ready: ["Ready", "Every table it reads is complete"],
  gaps: ["Incomplete", "It reads a table that's incomplete"],
};

const LAYOUT_KEY = "coverage.layout";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const tableKey = (db, name) => `${db}.${name}`;

/**
 * How complete the knowledge base is (#/coverage). Each table is complete or incomplete (tables in
 * tables/out-of-scope.yaml are left out); the knowledge base is complete when no table is incomplete and every report
 * we test against reads only complete tables. Tables shows every table we know of, from the schema files, the table files and the reports' SQL, as cards or as a list; Columns shows
 * every described column, filtered by database, table and status; Reports shows each golden query and SSRS sample with
 * the state of the tables it reads.
 */
export default function CoveragePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("tables");
  const [show, setShow] = useState("all");
  const [selected, setSelected] = useState(null);
  const [columns, setColumns] = useState(null);
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0); // counts refreshes, so the Columns view reads the files again
  const [change, setChange] = useState(null); // the last column change made in a table's details, for its Undo
  // Cards or list, remembered between visits
  const [layout, setLayoutRaw] = useState(() => (localStorage.getItem(LAYOUT_KEY) === "list" ? "list" : "cards"));
  const setLayout = (v) => { setLayoutRaw(v); localStorage.setItem(LAYOUT_KEY, v); };
  const load = () => {
    setColumns(null); setReload((n) => n + 1);
    api.coverage().then(setData).catch((e) => setError(e.message));
  };
  useEffect(() => { load(); }, []);
  // After a column's status changes: read the columns and the counts again, without clearing what's on screen
  const refresh = () => {
    api.knowledgeColumns().then((d) => setColumns(d.rows)).catch((e) => setColumns({ error: e.message }));
    api.coverage().then(setData).catch((e) => setError(e.message));
  };
  const changed = (c) => { refresh(); if (c?.undo) setChange(c); };

  // A table's metadata (its knowledge item) in a side panel, so it opens without leaving Coverage
  const [meta, setMeta] = useState(null);
  const [kn, setKn] = useState(null); // the knowledge index, for the panel's related items and stages
  const loadKn = () => api.knowledge().then(setKn).catch(() => setKn({ items: [], stages: [] }));
  const openMeta = (id) => { if (!kn) loadKn(); setMeta(id); };
  const byId = useMemo(() => Object.fromEntries((kn?.items || []).map((i) => [i.id, i])), [kn]);
  const stageName = useMemo(() => Object.fromEntries((kn?.stages || []).map((s) => [s.id, s.name])), [kn]);

  const reportName = useMemo(() => Object.fromEntries((data?.reports || []).map((r) => [r.id, r.name])), [data]);
  const t = data?.totals;
  // Every described column (knowledge/tables), read when a table is first opened
  const open = (db, name, toggle) => {
    const key = tableKey(db, name);
    if (!columns) api.knowledgeColumns().then((d) => setColumns(d.rows)).catch((e) => setColumns({ error: e.message }));
    // Opening a table keeps the Show filter; only a jump from the Reports view clears it, so the table is sure to show
    if (!toggle) setShow("all");
    setView("tables"); setSelected((s) => (toggle && s === key ? null : key));
  };

  // "#/coverage/<database>/<table>/<column>" (from the top bar's search) opens that table with the column picked out;
  // "#/coverage/reports" (back from a report's page) shows the Reports view
  const [focus, setFocus] = useState(null); // { key, column }
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(() => {
    const fromHash = () => {
      const [, page, db, name, column] = location.hash.split("/").map((p) => decodeURIComponent(p));
      if (page === "coverage" && db === "reports" && !name) { setView("reports"); history.replaceState(null, "", "#/coverage"); return; }
      if (page !== "coverage" || !db || !name) return;
      openRef.current(db, name, false);
      setFocus({ key: tableKey(db, name), column: column || null, n: Date.now() });
      history.replaceState(null, "", "#/coverage"); // so picking the same table again works
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    return () => window.removeEventListener("hashchange", fromHash);
  }, []);
  const focusOf = (db, name) => (focus?.key === tableKey(db, name) ? focus : null);

  return (
    <div className="rb">
      <div className="rb-shell">
        <TopBar>
          <button type="button" className="btn" onClick={load} title="Read the knowledge files again">Refresh</button>
        </TopBar>

        <main className="rb-main">
          <div className="page-head">
            <p className="stepno">Coverage</p>
            <h1>How complete the knowledge base is</h1>
            <p className="help">
              To close the gaps, open a table below to answer its questions and confirm it, and define the <a href="#/knowledge">business terms</a>.
            </p>
          </div>

          {!data && !error && <div className="panel muted">Reading the knowledge base…</div>}
          {error && <div className="panel"><p className="error">{error}</p></div>}
          {data?.warnings.map((w) => <p key={w} className="notice">{w}</p>)}

          {t && t.tables === 0 && (
            <div className="panel"><p>There are no schema files or table files yet, so there's nothing to measure.</p></div>
          )}

          {t && t.tables > 0 && (
            <>
              <div className="panel cv-summary">
                <div className="kn-tiles">
                  <div className="kn-tile cv-lead" title="Golden queries and SSRS samples whose tables are all complete">
                    <span className="kn-tile-num">{t.ready}<span className="cv-of">/ {t.reports}</span></span>
                    <span className="kn-tile-label">reports ready</span>
                  </div>
                  <button type="button" className={`kn-tile kn-tile-btn${show === "incomplete" ? " on" : ""}`}
                    onClick={() => { setView("tables"); setShow(show === "incomplete" ? "all" : "incomplete"); }}
                    title={STATES[0][2]} aria-pressed={show === "incomplete"}>
                    <span className="kn-tile-num"><i className="cv-swatch cv-incomplete" />{t.incomplete}</span>
                    <span className="kn-tile-label">
                      tables incomplete{t.incompleteUsed ? `, ${t.incompleteUsed} read by reports` : ""}
                    </span>
                  </button>
                  <div className="kn-tile" title="Columns that are defined with no TODO, or not used">
                    <span className="kn-tile-num">
                      {t.columnsComplete.toLocaleString()}<span className="cv-of">/ {t.columns.toLocaleString()}</span>
                    </span>
                    <span className="kn-tile-label">columns complete</span>
                  </div>
                  <div className="kn-tile" title="Complete tables, out of every table">
                    <span className="kn-tile-num">
                      <i className="cv-swatch cv-complete" />{t.tables ? Math.round((t.complete / t.tables) * 100) : 0}%
                    </span>
                    <span className="kn-tile-label">{t.complete} of {plural(t.tables, "table")} complete</span>
                  </div>
                </div>
                <StateBar counts={t} total={t.tables} />
                <Legend />
              </div>

              <div className="kn-controls view-controls">
                <Segmented label="View" value={view} onChange={setView}
                  options={[["tables", "Tables"], ["columns", "Columns"], ["reports", `Reports (${t.reports})`]]} />
                {view === "tables" && (
                  <>
                    <Segmented label="Show" value={show} onChange={setShow}
                      options={[["all", "All"], ...STATES.map(([id, name]) => [id, name]), ["used", "Read by reports"]]} />
                    <span className="cv-layout">
                      <Segmented label="Layout" value={layout} onChange={setLayout}
                        options={[["cards", <><Icon name="grid" size={14} />Cards</>], ["list", <><Icon name="list" size={14} />List</>]]} />
                    </span>
                  </>
                )}
                {view === "columns" && (
                  <label className="kn-search">
                    <Icon name="search" />
                    <input type="search" value={query} placeholder="Search columns, types, definitions…"
                      onChange={(e) => setQuery(e.target.value)} aria-label="Search columns" />
                  </label>
                )}
              </div>

              {/* The views share one area that keeps its height, so switching between them doesn't shift the page */}
              <div className="view-area">
              {view === "tables" && data.databases.map((db) => (
                <TableMap key={db.name} db={db} show={show} layout={layout} selected={selected} columns={columns} focusOf={focusOf}
                  onSelect={(name) => open(db.name, name, true)} onSaved={changed} onMeta={openMeta} />
              ))}
              {view === "columns" && <KnowledgeColumns query={query} reload={reload} onSaved={refresh} />}
              {view === "tables" && <UndoNotice change={change} onUndone={refresh} onClose={() => setChange(null)} />}
              {view === "reports" && <Reports reports={data.reports} onTable={(db, name) => open(db, name, false)} onTerm={openMeta} />}
              </div>
            </>
          )}

          {meta && kn && (
            <KnowledgeItem key={meta} id={meta} byId={byId} stageName={stageName} onOpen={setMeta}
              onClose={() => setMeta(null)}
              onSaved={(id) => { refresh(); loadKn(); setMeta(null); setTimeout(() => setMeta(id), 0); }} />
          )}
        </main>
      </div>
    </div>
  );
}

/** A stacked bar of the tables' states, best first. */
function StateBar({ counts, total }) {
  return (
    <span className="cv-bar" aria-hidden="true">
      {["complete", "incomplete"].map((id) => (
        counts[id] > 0 && <span key={id} className={`cv-${id}`} style={{ width: `${(counts[id] / total) * 100}%` }} />
      ))}
    </span>
  );
}

function Legend() {
  return (
    <p className="cv-legend">
      {STATES.map(([id, name, help]) => (
        <span key={id} title={help}><i className={`cv-swatch cv-${id}`} />{name}</span>
      ))}
    </p>
  );
}

/** One database's tables, in A–Z order, as tiles or as a list, with the selected one's metadata under it. */
function TableMap({ db, show, layout, selected, columns, focusOf, onSelect, onSaved, onMeta }) {
  const tables = db.tables.filter((t) => show === "all" || (show === "used" ? t.usedBy.length > 0 : t.state === show))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  if (!tables.length) return null;
  const counts = Object.fromEntries(STATES.map(([id]) => [id, db.tables.filter((t) => t.state === id).length]));
  const open = tables.find((t) => tableKey(db.name, t.name) === selected);
  return (
    <section className="panel cv-db">
      <header className="cv-db-head">
        <h2><Icon name="database" size={18} />{db.name}</h2>
        <StateBar counts={counts} total={db.tables.length} />
        <span className="cv-db-count">{counts.complete}/{db.tables.length} complete</span>
      </header>
      {layout === "list" ? <TableList db={db.name} tables={tables} open={open} columns={columns} focusOf={focusOf} onSelect={onSelect} onSaved={onSaved} onMeta={onMeta} /> : <>
      <ul className="cv-grid">
        {tables.map((t) => {
          const on = t === open;
          return (
            <li key={t.name}>
              <button type="button" className={`cv-tile cv-${t.state}${on ? " on" : ""}`} aria-expanded={on}
                onClick={() => onSelect(t.name)} title={`${stateText(t)}${t.usedBy.length ? ` · read by ${plural(t.usedBy.length, "report")}` : ""}`}>
                <span className="cv-tile-name">{t.name}</span>
                <span className="cv-tile-meta">
                  <span>{STATE_NAME[t.state]}</span>
                  {t.usedBy.length > 0 && <span className="cv-used"><Icon name="file" size={12} />{t.usedBy.length}</span>}
                </span>
                {t.columnList.length > 0 && <ColumnBar columns={t.columns} total={t.columnList.length} />}
              </button>
            </li>
          );
        })}
      </ul>
      {open && <TableMeta db={db.name} table={open} columns={columns} focus={focusOf(db.name, open.name)} onSaved={onSaved} onMeta={onMeta} />}
      </>}
    </section>
  );
}

/** The tables as rows: state, how many columns are described, and how many reports read it; the open one's metadata
 *  under its row. */
function TableList({ db, tables, open, columns, focusOf, onSelect, onSaved, onMeta }) {
  return (
    <div className="kn-cols-scroll">
      <table className="cv-list">
        <colgroup><col /><col className="cv-lw-state" /><col className="cv-lw-cols" /><col className="cv-lw-num" /></colgroup>
        <thead>
          <tr><th>Table</th><th>State</th><th>Columns</th><th className="cv-list-num">Read by</th></tr>
        </thead>
        <tbody>
          {tables.map((t) => {
            const on = t === open;
            const total = t.columnList.length;
            return [
              <tr key={t.name} className={`cv-list-row cv-${t.state}${on ? " on" : ""}`} onClick={() => onSelect(t.name)}>
                <td>
                  <button type="button" className="cv-list-name" aria-expanded={on}
                    onClick={(e) => { e.stopPropagation(); onSelect(t.name); }}>{t.name}</button>
                </td>
                <td><span className="cv-list-state" title={stateText(t)}><i className={`cv-swatch cv-${t.state}`} />{STATE_NAME[t.state]}{NEEDS_WHY[t.detail] && <span className="cv-why"> · {NEEDS_WHY[t.detail]}</span>}</span></td>
                <td>
                  {total > 0 ? (
                    <span className="cv-list-cols" title={COLUMN_STATES.filter(([id]) => t.columns[id]).map(([id, name]) => `${t.columns[id]} ${name}`).join(", ")}>
                      <ColumnBar columns={t.columns} total={total} />
                      <span>{t.columns.defined || 0}/{total} defined</span>
                    </span>
                  ) : <span className="muted">—</span>}
                </td>
                <td className="cv-list-num">
                  {t.usedBy.length > 0 ? plural(t.usedBy.length, "report") : <span className="muted">—</span>}
                </td>
              </tr>,
              on && (
                <tr key={`${t.name}:meta`} className="cv-list-meta">
                  <td colSpan={4}><TableMeta db={db} table={t} columns={columns} focus={focusOf(db, t.name)} onSaved={onSaved} onMeta={onMeta} /></td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
    </div>
  );
}

/** A thin bar of a table's columns: defined, open questions, incomplete, not used. */
function ColumnBar({ columns, total }) {
  return (
    <span className="cv-colbar" aria-hidden="true">
      {COLUMN_STATES.map(([id]) => (
        columns[id] > 0 && <span key={id} className={`cv-col-${id}`} style={{ width: `${(columns[id] / total) * 100}%` }} />
      ))}
    </span>
  );
}

/** A table's metadata: each defined column, its data type, its definition and what its values mean, and a link to its item in
 *  the table's metadata in a side panel when it has a table file. Incomplete columns (in the schema, not in the table file) and
 *  not-used ones (under not_used: in the file) are hidden until asked for, each on its own; every column showing is
 *  in one A–Z list, whatever its status. */
function TableMeta({ db, table: t, columns, focus, onSaved, onMeta }) {
  const [showUndefined, setShowUndefined] = useState(false);
  const [showUnused, setShowUnused] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addTo, setAddTo] = useState(null); // the table file to add a column to: { file, version, database, table }
  const [addError, setAddError] = useState("");
  const byName = (a, b) => a.column.localeCompare(b.column, undefined, { sensitivity: "base" });
  const mine = Array.isArray(columns) ? columns.filter((r) => r.database === db && r.table === t.name) : [];
  const isUsed = (r) => (r.defStatus || r.status) === "defined" || (r.defStatus || r.status) === "todo"; // defined, even without a type
  const used = mine.filter(isUsed).sort(byName);
  const undefinedCols = mine.filter((r) => !isUsed(r) && r.status === "undefined").sort(byName);
  const unused = mine.filter((r) => r.status === "not_used").sort(byName);
  const rows = [...used, ...(showUndefined ? undefinedCols : []), ...(showUnused ? unused : [])].sort(byName);
  const hasValues = used.some((r) => r.values.length > 0);
  // A column can be added to any table; one with no file yet gets one when its first column is saved
  const canAdd = Array.isArray(columns);
  // Its rows carry the file and its version; a file with no columns is read for its version
  const toggleAdd = async () => {
    if (adding) { setAdding(false); return; }
    setAddError("");
    if (mine.length) { setAddTo(mine[0]); setAdding(true); return; }
    if (!t.file) { setAddTo({ database: db, table: t.name }); setAdding(true); return; }
    try {
      const item = await api.knowledgeItem(t.itemId);
      setAddTo({ file: t.file, version: item.version, database: db, table: t.name });
      setAdding(true);
    } catch (e) { setAddError(e.message); }
  };
  // A column picked in the top bar's search: show it even if it's incomplete or not used, then scroll to it
  const box = useRef(null);
  const want = focus?.column?.toLowerCase();
  const target = want ? mine.find((r) => r.column.toLowerCase() === want) : null;
  useEffect(() => {
    if (!target) return;
    if (target.status === "undefined" && !isUsed(target)) setShowUndefined(true);
    if (target.status === "not_used") setShowUnused(true);
    const id = requestAnimationFrame(() => {
      const row = box.current?.querySelector(`[data-column="${CSS.escape(target.column)}"]`) || box.current;
      row?.scrollIntoView({ block: "center", behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [focus?.n, !!target]); // eslint-disable-line react-hooks/exhaustive-deps
  const hit = (r) => (target && r.column === target.column ? " is-hit" : "");
  const added = (c) => {
    setAdding(false);
    if (c?.status === "undefined") setShowUndefined(true); // a column added without a definition is incomplete
    onSaved?.(c);
  };
  return (
    <div className="cv-detail" ref={box}>
      <div className="cv-detail-head">
        <h3><i className={`cv-swatch cv-${t.state}`} />{db}.dbo.{t.name}</h3>
        <span className="cv-detail-actions">
          {undefinedCols.length > 0 && (
            <button type="button" className="btn btn-sm" aria-pressed={showUndefined} onClick={() => setShowUndefined(!showUndefined)}
              title="Not defined in the table file yet">
              {showUndefined ? "Hide" : "Show"} {plural(undefinedCols.length, "incomplete column")}
            </button>
          )}
          {unused.length > 0 && (
            <button type="button" className="btn btn-sm" aria-pressed={showUnused} onClick={() => setShowUnused(!showUnused)}
              title="Listed under not_used: in the table file">
              {showUnused ? "Hide" : "Show"} {plural(unused.length, "not-used column")}
            </button>
          )}
          {canAdd && (
            <button type="button" className="btn btn-sm" aria-expanded={adding} onClick={toggleAdd}
              title={`Add a column to ${t.name}`}>+ Add column</button>
          )}
          {t.itemId && (
            <button type="button" className="btn btn-sm" onClick={() => onMeta?.(t.itemId)}
              title="The table file's description, keys, joins and open questions">
              Metadata <Icon name="maximize" size={14} />
            </button>
          )}
        </span>
      </div>
      {!columns && <p className="muted">Loading the columns…</p>}
      {columns?.error && <p className="error">{columns.error}</p>}
      {addError && <p className="error">{addError}</p>}
      {Array.isArray(columns) && !rows.length && !adding && <p className="muted">No columns are defined for this table yet.</p>}
      {(rows.length > 0 || adding) && (
        <div className="kn-cols-scroll">
          <table className="kn-cols-table cv-meta">
            <colgroup><col className="kn-cw-col" /><col className="kn-cw-type" /><col />{hasValues && <col className="kn-cw-vals" />}</colgroup>
            <thead><tr><th>Column</th><th>Data type</th><th>Definition</th>{hasValues && <th>Values</th>}</tr></thead>
            <tbody>
              {adding && addTo && (
                <AddColumn table={addTo} cols={hasValues ? 4 : 3} taken={mine.map((r) => r.column)}
                  choices={[...new Set(columns.filter((r) => r.database === db && r.type && !r.typeFromText).map((r) => r.type.toLowerCase()))].slice(0, 12)}
                  onCancel={() => setAdding(false)} onSaved={added} />
              )}
              {rows.map((r) => (!isUsed(r) ? (
                <tr key={r.column} data-column={r.column} className={`kn-cols-row ${r.status === "undefined" ? "is-undefined" : "is-unused"}${hit(r)}`}>
                  <td><code className="kn-cols-name">{r.column}</code></td>
                  <td><DataType r={r} onSaved={onSaved} /></td>
                  <td colSpan={hasValues ? 2 : 1}><Definition row={r} onSaved={onSaved} menuOnly /></td>
                </tr>
              ) : (
                <tr key={r.column} data-column={r.column} className={`kn-cols-row${r.defStatus === "todo" ? " is-todo" : ""}${r.noType ? " is-notype" : ""}${hit(r)}`}>
                  <td><code className="kn-cols-name">{r.column}</code></td>
                  <td><DataType r={r} onSaved={onSaved} /></td>
                  <td className="kn-cols-def" colSpan={hasValues && !r.values.length ? 2 : 1}><Definition row={r} onSaved={onSaved} menuOnly /></td>
                  {r.values.length > 0 && <td><Values list={r.values} /></td>}
                </tr>
              )))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Each golden query and SSRS sample, worst first, with the tables it reads and the business terms it names. Click
 *  a report to see its SQL, or Open to edit it on its own page; a table opens it under Tables, a term opens its
 *  definition in the side panel. */
function Reports({ reports, onTable, onTerm }) {
  const ORDER = { gaps: 0, ready: 1 };
  const [opened, setOpened] = useState(null);
  const list = [...reports].sort((a, b) => ORDER[a.readiness] - ORDER[b.readiness] || a.name.localeCompare(b.name));
  if (!list.length) {
    return <div className="panel muted">No golden queries or SSRS samples yet. Add them to <code>knowledge/golden/</code>.</div>;
  }
  return (
    <div className="panel cv-reports">
      <p className="muted cv-reports-note">
        A report is ready when every table its SQL reads is complete. This checks the knowledge, not the AI's answer.
      </p>
      <ul>
        {list.map((r) => {
          const on = opened === r.id;
          return (
          <li key={r.id} className={`cv-report${on ? " on" : ""}`}>
            <button type="button" className="cv-report-head" aria-expanded={on} onClick={() => setOpened(on ? null : r.id)}
              title={on ? "Hide the SQL" : "Show the SQL"}>
              <span className={`cv-ready cv-ready-${r.readiness}`} title={READINESS[r.readiness][1]}>{READINESS[r.readiness][0]}</span>
              <span className="cv-report-name">{r.name}</span>
              <span className="cv-kind">
                {r.kind === "golden" ? (r.verified ? "Golden, verified" : "Golden, not verified") : "SSRS sample"}
              </span>
              <Icon name="down" size={15} />
            </button>
            <a className="btn btn-sm cv-report-open" href={`#/reports/${encodeURIComponent(r.id)}`} title="Open on its own page, to edit it">
              Open <Icon name="maximize" size={14} />
            </a>
            {r.request && <p className="cv-request">{r.request}</p>}
            {on && (r.sql ? <pre className="kn-code cv-report-sql"><SqlCode sql={r.sql} /></pre> : <p className="kn-missing">No SQL in the file.</p>)}
            {r.broken && <p className="error">The file isn't valid YAML.</p>}
            {!r.broken && !r.tables.length && <p className="kn-missing">No tables found in its SQL.</p>}
            <div className="cv-report-tables">
              {r.tables.map((x) => (
                <button key={`${x.database}.${x.table}`} type="button" className={`cv-chip cv-chip-${x.state}`}
                  title={`${x.database}.dbo.${x.table}: ${stateText(x)}`} onClick={() => onTable(x.database, x.table)}>
                  <i className={`cv-swatch cv-${x.state}`} />{x.table}
                </button>
              ))}
            </div>
            {r.terms?.length > 0 && (
              <div className="cv-report-tables" aria-label="Business terms it names">
                {r.terms.map((x) => (
                  <button key={x.id} type="button" className="cv-chip cv-term" title={`${x.name}: open its business definition`}
                    onClick={() => onTerm(x.id)}>
                    <i className={`kn-dot kn-${x.state}`} />{x.name}
                  </button>
                ))}
              </div>
            )}
          </li>
          );
        })}
      </ul>
    </div>
  );
}
