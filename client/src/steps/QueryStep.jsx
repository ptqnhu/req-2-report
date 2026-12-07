import { useEffect, useRef, useState } from "react";
import AiAssistant from "../components/AiAssistant.jsx";
import SqlEditor from "../components/SqlEditor.jsx";
import Segmented from "../components/Segmented.jsx";
import { Icon } from "../components/Icon.jsx";
import { ENVIRONMENTS, databaseName } from "@req-2-report/shared";

/** Shown greyed out in the empty SQL box; "Use example" or Tab puts it in the box. `apm` is APM's name in the environment. */
const exampleSql = (apm) => `SELECT\n      l.loan_no\n    , l.application_recvd_dtm\nFROM ${apm}.dbo.loan AS l\nWHERE\n    l.application_recvd_dtm >= DATEADD(DAY, -30, l.application_recvd_dtm)`;

/**
 * databases: [{ name, tables }] from the schema files, or null while loading.
 * environment: production, sandbox or qa, which decides the database's name in queries (APM is Repl_APM outside QA).
 */
export default function QueryStep({ databases, database, setDatabase, environment, setEnvironment, sql, setSql, aiChat, setAiChat, aiSeed, onAnswer, onAiBusy, busy, onSubmit }) {
  const [copied, setCopied] = useState(""); // a note in place of the hint, for a few seconds after copying
  const timer = useRef();
  const EXAMPLE_SQL = exampleSql(databaseName("APM", environment));
  useEffect(() => () => clearTimeout(timer.current), []);
  // The database cards are one radio group: arrow keys move the choice, as in any radio group
  function onCardKey(e) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step || !databases?.length) return;
    e.preventDefault();
    const group = e.currentTarget;
    const i = databases.findIndex((d) => d.name === database);
    setDatabase(databases[(i + step + databases.length) % databases.length].name);
    requestAnimationFrame(() => group.querySelector('[aria-checked="true"]')?.focus());
  }

  function copy() {
    clearTimeout(timer.current);
    navigator.clipboard.writeText(sql)
      .then(() => setCopied("Query copied."))
      .catch(() => setCopied("Copying is blocked here. Select the query and press Ctrl+C."))
      .finally(() => { timer.current = setTimeout(() => setCopied(""), 3000); });
  }

  return (
    <>
      <section className="panel source" aria-labelledby="source-title">
        <div className="source-head">
          <div>
            <h2 className="source-title" id="source-title">Where the report runs</h2>
            <p className="source-sub">The SSRS environment, and the database the report connects to.</p>
          </div>
          <Segmented label="Environment" value={environment} options={ENVIRONMENTS} onChange={setEnvironment} />
        </div>

        <p className="fld-label" id="db-label">Database</p>
        {!databases ? <p className="source-note">Loading databases…</p>
          : !databases.length ? <p className="source-note">No schema files yet. Add one for each database to server/schemas/, then reload.</p>
          : (
            <div className="db-cards" role="radiogroup" aria-labelledby="db-label" onKeyDown={onCardKey}>
              {databases.map((d) => {
                const on = d.name === database;
                const there = databaseName(d.name, environment);
                return (
                  <button key={d.name} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1}
                    className={`db-card${on ? " on" : ""}`} onClick={() => setDatabase(d.name)}>
                    <span className="db-icon"><Icon name="database" size={18} /></span>
                    <span className="db-text">
                      <span className="db-name">{d.name}</span>
                      <span className="db-meta">
                        {d.tables} {d.tables === 1 ? "table" : "tables"}{there !== d.name && <> · <b>{there}</b> on SSRS</>}
                      </span>
                    </span>
                    <span className="db-check" aria-hidden="true">{on && <Icon name="check" size={13} />}</span>
                  </button>
                );
              })}
            </div>
          )}
        {databases?.length > 0 && (
          <p className="fld-hint">
            The AI finds each piece of information in the database that holds it, and joins databases on the loan
            number when a report needs more than one. The chosen database follows the main database of the AI's query.
          </p>
        )}
      </section>
      {database && <AiAssistant environment={environment} sql={sql} setSql={setSql} chat={aiChat} setChat={setAiChat} seed={aiSeed} onAnswer={onAnswer} onBusy={onAiBusy} locked={busy} />}
      <div className="panel">
        <label className="fld">
          <span className="fld-label">SQL query</span>
          <SqlEditor value={sql} onChange={(e) => setSql(e.target.value)} readOnly={busy} placeholder={EXAMPLE_SQL}
            onKeyDown={(e) => {
              // Tab in the empty box takes the example, as in an IDE; otherwise Tab moves focus as usual
              if (e.key === "Tab" && !e.shiftKey && !sql && !busy) { e.preventDefault(); setSql(EXAMPLE_SQL); }
              // Ctrl+Enter reads the columns, the same as the Read columns button
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit?.(); }
            }} />
        </label>
        <div className="panel-foot">
          <span className="muted" role="status">
            {copied || (sql
              ? "Only SELECT statements (including WITH … SELECT) are allowed. The app never runs the query. Ctrl+Enter reads the columns."
              : "Press Tab or choose Use example to start from the example query. The app never runs the query.")}
          </span>
          {sql
            ? <button type="button" className="btn btn-sm" onClick={copy} disabled={!sql.trim()}>Copy query</button>
            : <button type="button" className="btn btn-sm" onClick={() => setSql(EXAMPLE_SQL)} disabled={busy}>Use example</button>}
        </div>
      </div>
    </>
  );
}
