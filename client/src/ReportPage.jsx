import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import TopBar from "./components/TopBar.jsx";
import { Icon } from "./components/Icon.jsx";
import SqlEditor from "./components/SqlEditor.jsx";
import KnowledgeItem from "./KnowledgeItem.jsx";

const READINESS = {
  ready: ["Ready", "Every table it reads is complete"],
  gaps: ["Incomplete", "It reads a table that's incomplete"],
};
const FIELDS = ["request", "database", "sql", "verifiedBy", "must"];
// The state dots, as the Coverage and Business terms pages name them
const TABLE_STATES = [["complete", "Complete"], ["incomplete", "Incomplete"]];
const TERM_STATES = [["confirmed", "Confirmed"], ["seen", "Seen in data"], ["open", "Open questions"]];

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A report's file name as a title: "store-information" and "TurndownReport" read "Store information", "Turndown report". */
function titleOf(name) {
  const words = name.replace(/[-_]+/g, " ").replace(/([a-z0-9])([A-Z])/g, "$1 $2").trim().split(/\s+/);
  const text = words.map((w, i) => (i && !/^[A-Z0-9]{2,}$/.test(w) ? w.toLowerCase() : w)).join(" ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** One line on what the report reads: "Reads 5 tables, all complete · Names 3 business terms". */
function summaryOf({ tables, terms }) {
  const gaps = tables.filter((t) => t.state !== "complete").length;
  const reads = !tables.length ? "No tables found in its SQL"
    : `Reads ${plural(tables.length, "table")}, ${gaps ? `${gaps} incomplete` : tables.length === 1 ? "complete" : "all complete"}`;
  return terms.length ? `${reads} · Names ${plural(terms.length, "business term")}` : reads;
}

/** The editable fields of a report as read, with its checks as one per line. */
const draftOf = (r) => ({ request: r.request, database: r.database, sql: r.sql, verifiedBy: r.verifiedBy, must: r.must.join("\n") });

/**
 * One golden query or SSRS sample on its own page (#/reports/<id>, opened from Coverage › Reports): its request,
 * database, SQL, the checks a correct answer has to pass and, for a golden query, who verified it, all editable and
 * saved back into its file. Beside them, the tables it reads and the business terms it names; a term opens its
 * definition in the side panel.
 */
export default function ReportPage() {
  const id = decodeURIComponent(location.hash.split("/").slice(2).join("/"));
  const [report, setReport] = useState(null);
  const [draft, setDraft] = useState(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  const load = () => api.report(id).then((r) => { setReport(r); setDraft(draftOf(r)); setError(""); })
    .catch((e) => setError(e.message));
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dirty = report && draft && FIELDS.some((k) => draft[k] !== draftOf(report)[k]);
  // Leaving the app with unsaved edits asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const set = (k) => (e) => { setDraft((d) => ({ ...d, [k]: e.target.value })); setNotice(""); };
  const save = async () => {
    setSaving(true); setError(""); setNotice("");
    try {
      const res = await api.saveReport({ id: report.id, version: report.version, ...draft,
        must: draft.must.split("\n").map((m) => m.trim()).filter(Boolean) });
      await load();
      setNotice(res.changed ? "Saved. The old file is kept in knowledge/.history/." : "Nothing to save: no changes.");
    } catch (e) { setError(e.message); }
    setSaving(false);
  };

  // The tables, terms and readiness follow the edit: the saved file's until a field that changes them is edited, then
  // a preview of the edit (asked for once typing pauses; a late answer for an older edit is dropped)
  const [live, setLive] = useState(null);
  const asked = useRef(0);
  useEffect(() => {
    if (!report || !draft) return undefined;
    const ask = ++asked.current;
    if (draft.request === report.request && draft.sql === report.sql && draft.database === report.database) {
      setLive(null);
      return undefined;
    }
    const wait = setTimeout(() => {
      api.previewReport({ id: report.id, request: draft.request, sql: draft.sql, database: draft.database })
        .then((p) => { if (ask === asked.current) setLive(p); })
        .catch(() => {}); // the saved lists stay until a preview works
    }, 400);
    return () => clearTimeout(wait);
  }, [report, draft?.request, draft?.sql, draft?.database]); // eslint-disable-line react-hooks/exhaustive-deps
  const shown = live || report;

  // "Not verified" takes you to the field that verifies it
  const verifiedField = useRef(null);
  const toVerified = () => {
    verifiedField.current?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    verifiedField.current?.focus({ preventScroll: true });
  };

  // A business term's definition in the side panel
  const [meta, setMeta] = useState(null);
  const [kn, setKn] = useState(null);
  const openTerm = (termId) => { if (!kn) api.knowledge().then(setKn).catch(() => setKn({ items: [], stages: [] })); setMeta(termId); };
  const byId = useMemo(() => Object.fromEntries((kn?.items || []).map((i) => [i.id, i])), [kn]);
  const stageName = useMemo(() => Object.fromEntries((kn?.stages || []).map((s) => [s.id, s.name])), [kn]);

  const golden = report?.kind === "golden";
  return (
    <div className="rb">
      <div className="rb-shell">
        <TopBar>
          <a className="btn" href="#/coverage/reports"><Icon name="back" size={14} />Coverage</a>
        </TopBar>
        <main className="rb-main">
          {!report && !error && <div className="panel muted">Reading the report…</div>}
          {!report && error && <div className="panel"><p className="error">{error}</p></div>}
          {report && draft && (
            <>
              <div className="page-head">
                <h1>{titleOf(report.name)}</h1>
                <p className="rp-file">{golden ? "Golden query" : "SSRS sample"} · <span className="rp-path">{report.file}</span></p>
                <div className="rp-status">
                  {shown.readiness && (
                    <span className={`cv-ready cv-ready-${shown.readiness}`} title={READINESS[shown.readiness][1]}>
                      {READINESS[shown.readiness][0]}
                    </span>
                  )}
                  {golden && (report.verifiedBy && !/^TODO\b/i.test(report.verifiedBy)
                    ? <span className="rp-verified">Verified by {report.verifiedBy}</span>
                    : <button type="button" className="rp-verify" onClick={toVerified}>Not verified: add who checked it</button>)}
                  <span className="rp-summary">{summaryOf(shown)}</span>
                </div>
              </div>

              <div className="rp-layout">
                <section className="panel rp-form">
                  <label className="fld">
                    <span className="fld-label">Request</span>
                    <span className="fld-hint">What the report writer asked for, in their words.</span>
                    <textarea className="ta" rows={4} value={draft.request} onChange={set("request")} />
                  </label>
                  <label className="fld">
                    <span className="fld-label">Database</span>
                    <select className="sel" value={draft.database} onChange={set("database")}>
                      {!report.databases.includes(draft.database) && <option value={draft.database}>{draft.database || "None"}</option>}
                      {report.databases.map((d) => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </label>
                  <div className="fld">
                    <label className="fld-label" htmlFor="rp-sql">SQL</label>
                    <SqlEditor id="rp-sql" value={draft.sql} onChange={set("sql")} fit />
                  </div>
                  <label className="fld">
                    <span className="fld-label">Checks</span>
                    <span className="fld-hint">What a correct answer has to get right, one per line. Used to grade the AI's SQL.</span>
                    <textarea className="ta" rows={Math.min(10, Math.max(3, draft.must.split("\n").length + 1))} value={draft.must} onChange={set("must")} />
                  </label>
                  {golden && (
                    <label className="fld">
                      <span className="fld-label">Verified by</span>
                      <span className="fld-hint">Who checked the SQL against the database. Leave blank or TODO until someone has.</span>
                      <input className="inp" ref={verifiedField} value={draft.verifiedBy} onChange={set("verifiedBy")} placeholder="e.g. Jillian P." />
                    </label>
                  )}
                  <div className={`row rp-actions${dirty ? " is-dirty" : ""}`}>
                    {error && <span className="error" role="alert">{error}</span>}
                    {notice && <span className="muted" role="status">{notice}</span>}
                    {dirty && !error && <span className="rp-unsaved">Unsaved changes</span>}
                    <button type="button" className="btn" disabled={!dirty || saving} onClick={() => { setDraft(draftOf(report)); setError(""); }}>Discard changes</button>
                    <button type="button" className="btn btn-primary" disabled={!dirty || saving} onClick={save}>{saving ? "Saving…" : "Save"}</button>
                  </div>
                </section>

                <aside className="panel rp-side">
                  <h2 className="rp-side-head">Tables it reads</h2>
                  {shown.tables.length ? (
                    <>
                    <p className="rp-legend">
                      {TABLE_STATES.filter(([k]) => shown.tables.some((t) => t.state === k)).map(([k, label]) => <span key={k}><i className={`cv-swatch cv-${k}`} />{label}</span>)}
                    </p>
                    <div className="cv-report-tables">
                      {shown.tables.map((x) => (
                        <a key={`${x.database}.${x.table}`} className={`cv-chip cv-chip-${x.state}`} title={`${x.database}.dbo.${x.table}: open it on Coverage`}
                          href={`#/coverage/${encodeURIComponent(x.database)}/${encodeURIComponent(x.table)}`}>
                          <i className={`cv-swatch cv-${x.state}`} />{x.table}
                        </a>
                      ))}
                    </div>
                    </>
                  ) : <p className="muted">No tables found in its SQL.</p>}
                  <h2 className="rp-side-head">Business terms it names</h2>
                  {shown.terms.length ? (
                    <>
                    <p className="rp-legend">
                      {TERM_STATES.filter(([k]) => shown.terms.some((t) => t.state === k))
                        .map(([k, label]) => <span key={k}><i className={`kn-dot kn-${k}`} />{label}</span>)}
                    </p>
                    <div className="cv-report-tables">
                      {shown.terms.map((x) => (
                        <button key={x.id} type="button" className="cv-chip cv-term" title={`${x.name}: open its business definition`} onClick={() => openTerm(x.id)}>
                          <i className={`kn-dot kn-${x.state}`} />{x.name}
                        </button>
                      ))}
                    </div>
                    </>
                  ) : <p className="muted">None of the business terms is named in its request or column names.</p>}
                </aside>
              </div>
            </>
          )}

          {meta && kn && (
            <KnowledgeItem key={meta} id={meta} byId={byId} stageName={stageName} onOpen={setMeta}
              onClose={() => setMeta(null)} onSaved={(tid) => { setMeta(null); setTimeout(() => setMeta(tid), 0); }} />
          )}
        </main>
      </div>
    </div>
  );
}
