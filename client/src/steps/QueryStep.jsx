import { useEffect, useRef, useState } from "react";
import SqlEditor from "../components/SqlEditor.jsx";
import { databaseName } from "@req-2-report/shared";

/** Shown greyed out in the empty SQL box; "Use example" or Tab puts it in the box. `apm` is APM's name in the environment. */
const exampleSql = (apm) => `SELECT\n      l.loan_no\n    , l.application_recvd_dtm\nFROM ${apm}.dbo.loan AS l\nWHERE\n    l.application_recvd_dtm >= DATEADD(DAY, -30, l.application_recvd_dtm)`;

/**
 * environment: production, sandbox or qa, which decides the database's name in queries (APM is Repl_APM outside QA).
 */
export default function QueryStep({ environment, sql, setSql, busy, onSubmit }) {
  const [copied, setCopied] = useState(""); // a note in place of the hint, for a few seconds after copying
  const timer = useRef();
  const EXAMPLE_SQL = exampleSql(databaseName("APM", environment));
  useEffect(() => () => clearTimeout(timer.current), []);

  function copy() {
    clearTimeout(timer.current);
    navigator.clipboard.writeText(sql)
      .then(() => setCopied("Query copied."))
      .catch(() => setCopied("Copying is blocked here. Select the query and press Ctrl+C."))
      .finally(() => { timer.current = setTimeout(() => setCopied(""), 3000); });
  }

  return (
    <>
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
