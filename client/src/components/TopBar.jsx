import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Icon } from "./Icon.jsx";
import { MENU } from "./SideNav.jsx";
import NewReportButton from "./NewReportButton.jsx";
import { api } from "../api.js";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Every page's sticky top bar, all on the right: the page's own buttons (`children`), a search that jumps to a page
 * or, given a column name, lists the tables that have that column (Ctrl K or ⌘K focuses it), then "New report" in the corner. The signed-in person is at the bottom of the side menu.
 */
export default function TopBar({ children }) {
  return (
    <header className="rb-rail">
      <div className="rail-end">
        {children}
        <GridToggle />
        <PageSearch />
        <NewReportButton />
      </div>
    </header>
  );
}

/* The grid overlay: a class on <html>, kept between visits. Every page's top bar reads the same value. */
const GRID_KEY = "show-grid";
const gridListeners = new Set();
const gridOn = () => document.documentElement.classList.contains(GRID_KEY);
if (typeof localStorage !== "undefined" && localStorage.getItem(GRID_KEY) === "1") document.documentElement.classList.add(GRID_KEY);
const setGrid = (on) => {
  document.documentElement.classList.toggle(GRID_KEY, on);
  localStorage.setItem(GRID_KEY, on ? "1" : "0");
  gridListeners.forEach((f) => f());
};
const onGridChange = (f) => { gridListeners.add(f); return () => gridListeners.delete(f); };

/** Shows or hides the 12-column layout grid over the page. */
function GridToggle() {
  const on = useSyncExternalStore(onGridChange, gridOn);
  return (
    <button type="button" className="btn btn-sm grid-toggle" aria-pressed={on} onClick={() => setGrid(!on)}
      title={on ? "Hide the 12-column grid" : "Show the 12-column grid"}>
      <Icon name="columns" size={15} />Grid
    </button>
  );
}

/** At most this many tables are listed for a column. */
const MAX_TABLES = 12;

/** Every column we know of, from the coverage data: [{ db, table, column }]. */
const toColumns = (data) => (data?.databases || []).flatMap((db) =>
  db.tables.flatMap((t) => t.columnList.map((c) => ({ db: db.name, table: t.name, column: c.column }))));

/**
 * The tables that have the typed column: an exact name match (any case) if there is one, otherwise (3 letters or
 * more) columns whose names start with it. A–Z by column, then database and table.
 */
function tablesWith(all, text) {
  const q = text.trim().toLowerCase();
  if (q.length < 2) return [];
  let hits = all.filter((c) => c.column.toLowerCase() === q);
  if (!hits.length && q.length >= 3) hits = all.filter((c) => c.column.toLowerCase().startsWith(q));
  const cmp = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return hits.sort((a, b) => cmp(a.column, b.column) || cmp(a.db, b.db) || cmp(a.table, b.table));
}

function PageSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const [columns, setColumns] = useState([]);
  const input = useRef(null);
  const listId = useId();
  const pages = MENU.filter(([, , label]) => label.toLowerCase().includes(q.trim().toLowerCase()))
    .map(([id, href, label, icon]) => ({ key: id, href, label, icon }));
  const tableHits = tablesWith(columns, q);
  const tables = tableHits.slice(0, MAX_TABLES).map((c) => ({
    key: `${c.db}.${c.table}.${c.column}`, column: c.column, db: c.db, table: c.table,
    href: `#/coverage/${encodeURIComponent(c.db)}/${encodeURIComponent(c.table)}/${encodeURIComponent(c.column)}`,
  }));
  const found = [...pages, ...tables];
  // The columns are read each time the search is focused, so they follow edits made since
  const loadColumns = () => api.coverage().then((d) => setColumns(toColumns(d))).catch(() => {});

  // Ctrl K / ⌘K focuses the search on whichever page is showing
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && input.current?.offsetParent) {
        e.preventDefault();
        input.current.focus();
        input.current.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const go = (href) => { setQ(""); setOpen(false); input.current.blur(); location.hash = href; };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, found.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && found[at]) go(found[at].href);
    else if (e.key === "Escape") { setOpen(false); input.current.blur(); }
  };

  const option = (item, i, body) => (
    <li key={item.key} id={`${listId}-${i}`} role="option" aria-selected={i === at}
      className={i === at ? "on" : ""} onMouseEnter={() => setAt(i)}
      onMouseDown={(e) => { e.preventDefault(); go(item.href); }}>
      {body}
    </li>
  );
  const columnNames = [...new Set(tableHits.map((c) => c.column))];

  return (
    <div className="top-search">
      <Icon name="search" size={17} />
      <input ref={input} type="search" placeholder="Go to a page or find a column…" value={q}
        aria-label="Go to a page, or find the tables that have a column"
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && found[at] ? `${listId}-${at}` : undefined}
        onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
        onFocus={() => { setOpen(true); loadColumns(); }} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd>
      {open && (
        <ul className="top-search-list" id={listId} role="listbox">
          {pages.map((p, i) => option(p, i, <><Icon name={p.icon} size={16} />{p.label}</>))}
          {tables.length > 0 && (
            <li className="top-search-head" role="presentation">
              {columnNames.length === 1
                ? <>Tables with <code>{columnNames[0]}</code> ({tableHits.length})</>
                : <>Columns starting with “{q.trim()}” ({tableHits.length})</>}
            </li>
          )}
          {tables.map((t, j) => option(t, pages.length + j, (
            <><Icon name="database" size={16} />
              <span className="top-search-table">{t.table}<span className="top-search-db">{t.db}</span></span>
              {columnNames.length > 1 && <code className="top-search-col">{t.column}</code>}</>
          )))}
          {tableHits.length > MAX_TABLES && (
            <li className="top-search-none" role="presentation">
              and {tableHits.length - MAX_TABLES} more: see Coverage › Columns
            </li>
          )}
          {!found.length && <li className="top-search-none">No page or column matches “{q.trim()}”</li>}
        </ul>
      )}
    </div>
  );
}
