import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_TPL, DEFAULT_EXPORT, DEFAULT_ENVIRONMENT, databaseName, switchEnvironment, effectiveColumns, keyBy, applyFilters, prettify, liveSlicers, suggestSlicers, applySlicers, describeSlices } from "@req-2-report/shared";
import { api } from "./api.js";
import { STEPS, FLOW } from "./steps/steps.js";
import StepRail from "./components/StepRail.jsx";
import QueryStep from "./steps/QueryStep.jsx";
import ColumnsStep from "./steps/ColumnsStep.jsx";
import TemplateStep from "./steps/TemplateStep.jsx";
import DetailsStep from "./steps/DetailsStep.jsx";
import ReportStep from "./steps/ReportStep.jsx";
import { useRdlExport } from "./hooks/useRdlExport.js";
import { sortRows } from "./utils/table.js";
import { sampleRows } from "./utils/sampleRows.js";
import { ASK_EVENT } from "./utils/askAi.js";

/** `sql` is the query the columns were read from: the report is built from it, not from whatever is in the editor now. */
const EMPTY_ANALYSIS = { columns: [], table: null, key: null, sql: "", note: "" };

/**
 * The SSRS report builder. The app never connects to a database: the AI writes the query from the databases' schema
 * files and works out its columns, the preview shows sample rows, and the .rdl runs the query on the report server.
 */
export default function App() {
  // Navigation. `step` is a step id; `reached` is how far along the flow the user has got (an index into it).
  const [step, setStep] = useState("query");
  const [reached, setReached] = useState(0);
  const at = (id) => FLOW.indexOf(id);
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [error, setError] = useState("");

  // Database and report definition
  const [databases, setDatabases] = useState(null);
  const [database, setDatabaseRaw] = useState("");
  const [environment, setEnvironmentRaw] = useState(DEFAULT_ENVIRONMENT); // production, sandbox or qa: names the database
  const [sql, setSql] = useState("");
  const [aiChat, setAiChat] = useState([]); // the conversation with the AI query assistant
  const [aiSeed, setAiSeed] = useState(null); // { text, n }: a request typed into the AI box from another page
  const answers = useRef(new Map()); // the columns of each query the AI wrote, by its SQL
  const [analysis, setAnalysis] = useState(EMPTY_ANALYSIS);
  const [tpl, setTpl] = useState(DEFAULT_TPL);
  const [title, setTitle] = useState("");
  const [desc, setDesc] = useState("");
  const [filters, setFilters] = useState([]);
  // Slicers: the filters readers change in SSRS. Suggested from the sample rows until the user edits them.
  const [slicers, setSlicersRaw] = useState([]);
  const [sliceValues, setSliceValues] = useState({}); // what the preview is sliced by; readers' choices aren't exported
  const slicersEdited = useRef(false);
  const [paramLayout, setParamLayout] = useState({}); // where the slicers sit on the parameter bar grid (exported)
  const setSlicers = (fn) => { slicersEdited.current = true; setSlicersRaw(fn); };
  /** Renames a filter (side: "from"/"to" for one half of a range); "" goes back to the default name. */
  const renameSlicer = (col, side, name) => setSlicers((ss) => ss.map((s) => (s.col === col ? { ...s, prompts: { ...s.prompts, [side || "main"]: name } } : s)));
  const [sort, setSort] = useState(null);
  const [exp, setExp] = useState(DEFAULT_EXPORT);

  const columns = analysis.columns;
  const setColumns = (fn) => setAnalysis((a) => ({ ...a, columns: typeof fn === "function" ? fn(a.columns) : fn }));

  const go = (id) => { setError(""); setStep(id); setReached((r) => Math.max(r, at(id))); };

  // A new step opens at the top of the page. When the user moved on with the Back/Next buttons or the progress
  // bar, focus goes to the step's heading, so keyboard and screen reader users start reading the new step.
  const heading = useRef(null);
  const firstStep = useRef(true);
  useEffect(() => {
    if (firstStep.current) { firstStep.current = false; return; }
    window.scrollTo(0, 0);
    if (document.activeElement?.closest(".rb-nav, .rb-steps")) heading.current?.focus({ preventScroll: true });
  }, [step]);

  // Leaving or reloading the page loses the report, so the browser asks first once there's a query.
  // Only in the built app: in development, Vite's full reloads would ask every time.
  useEffect(() => {
    if (!import.meta.env.PROD || !sql.trim()) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [sql]);

  /**
   * The database the .rdl connects to. The AI reads every database's schema and picks where each piece of information
   * is, so the conversation carries on; its queries name each database in full, so they run from any of them.
   */
  function setDatabase(name) {
    setDatabaseRaw(name);
    setExp((e) => ({ ...e, database: databaseName(name, environment) }));
  }

  /**
   * Where the report runs. APM is Repl_APM in production and sandbox, APM in QA; the .rdl connects to that name,
   * and every database in the query is renamed to match, keeping the columns already worked out for it.
   */
  function setEnvironment(env) {
    const renamed = switchEnvironment(sql, environment, env);
    if (renamed !== sql) {
      const known = answers.current.get(sql);
      if (known) answers.current.set(renamed, known);
      setSql(renamed);
    }
    setEnvironmentRaw(env);
    setExp((e) => ({ ...e, database: databaseName(database, env) }));
  }

  useEffect(() => {
    api.databases()
      .then((r) => {
        setDatabases(r.databases);
        if (r.databases.length) setDatabase(r.databases[0].name);
      })
      .catch((e) => { setDatabases([]); setError(e.message); });
  }, []);

  // Another page (Loan stages) starts a report: open the Query step with the request typed in, not sent.
  const latest = useRef({});
  latest.current = { databases, database, setDatabase, go };
  useEffect(() => {
    const onAsk = (e) => {
      const { databases: have, database: current, setDatabase: pick, go: show } = latest.current;
      const want = (e.detail?.databases || []).map((d) => d.toLowerCase());
      const match = want.map((w) => have?.find((d) => d.name.toLowerCase() === w)).find(Boolean);
      if (match && match.name !== current) pick(match.name);
      show("query");
      setAiSeed((s) => ({ text: e.detail?.text || "", n: (s?.n || 0) + 1 }));
    };
    window.addEventListener(ASK_EVENT, onAsk);
    return () => window.removeEventListener(ASK_EVENT, onAsk);
  }, []);

  // Made-up rows that fit the columns' types: the report's look, not its data
  const rows = useMemo(() => sampleRows(columns), [columns]);
  const effCols = useMemo(() => effectiveColumns(columns, tpl), [columns, tpl]);
  const colsByKey = useMemo(() => keyBy(effCols), [effCols]);
  const sortedAll = useMemo(() => sortRows(rows, sort, colsByKey), [rows, sort, colsByKey]);
  const filteredRows = useMemo(() => sortRows(applyFilters(rows, filters, colsByKey), sort, colsByKey), [rows, filters, colsByKey, sort]);
  const activeSlicers = useMemo(() => liveSlicers(slicers, colsByKey), [slicers, colsByKey]);
  const showing = describeSlices(activeSlicers, sliceValues, colsByKey, tpl);
  const slicedRows = useMemo(() => applySlicers(filteredRows, activeSlicers, sliceValues, colsByKey), [filteredRows, activeSlicers, sliceValues, colsByKey]);

  useEffect(() => {
    if (!slicersEdited.current && analysis.key && rows.length) setSlicersRaw(suggestSlicers(effectiveColumns(columns, tpl), rows));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [analysis.key]);

  const rdlResult = useRdlExport(
    {
      sql: analysis.sql, tpl, title, desc, filters, sort, exp, slicers: activeSlicers, paramLayout,
      columns: columns.map(({ key, name, type, selected, unnamed, dup }) => ({ key, name, type, selected, unnamed, dup })),
    },
    step === "report"
  );

  /** Moves a column to just before (or after) another one, by key; the order is saved in the template by name. */
  function moveColumn(fromKey, toKey, after = false) {
    const names = effCols.map((c) => c.name);
    const from = colsByKey[fromKey]?.name, to = colsByKey[toKey]?.name;
    if (!from || !to || from === to) return;
    names.splice(names.indexOf(from), 1);
    names.splice(names.indexOf(to) + (after ? 1 : 0), 0, from);
    setTpl((t) => ({ ...t, order: [...names, ...t.order.filter((n) => !names.includes(n))] }));
  }

  const toggleSort = (key) =>
    setSort((s) => (s && s.key === key ? (s.dir === "asc" ? { key, dir: "desc" } : null) : { key, dir: "asc" }));

  /** New columns for the query, so filters and sort start over. */
  function applyAnalysis(res, query) {
    setAnalysis({ columns: res.columns, table: res.table, key: query, sql: query, note: res.note || "" });
    setFilters([]);
    setSlicersRaw([]);
    setSliceValues({});
    setParamLayout({});
    slicersEdited.current = false;
    setSort(null);
    if (!title && res.table) setTitle(`${prettify(res.table)} Report`);
    setReached(at("query")); // the steps after this one start again
  }

  /** The report connects to the main database a query reads (the first of `names`), when it has a schema file. */
  const followDatabase = (names) => {
    const main = databases?.find((d) => d.name.toLowerCase() === String(names?.[0] || "").toLowerCase());
    if (main && main.name !== database) setDatabase(main.name);
  };

  /**
   * Keeps the columns of each AI answer, so moving on with that query needs no second request, and points the report
   * at the main database the AI chose.
   */
  const rememberAnswer = (answer) => {
    if (answer.columns?.length) answers.current.set(answer.sql, { columns: answer.columns, table: answer.table });
    followDatabase(answer.databases);
  };

  async function next() {
    setError("");
    if (step === "query") {
      if (!database) return setError("Pick the database the report connects to.");
      if (!sql.trim()) return setError("Write a query, or ask AI to write one.");
      const query = sql;
      if (query !== analysis.key) {
        const known = answers.current.get(query);
        if (known) applyAnalysis(known, query);
        else {
          // Written or edited by hand: the AI works out its columns from the schema
          setBusy(true);
          try {
            const res = await api.aiColumns(environment, query);
            applyAnalysis(res, query);
            followDatabase(res.databases);
          } catch (e) {
            return setError(e.message);
          } finally {
            setBusy(false);
          }
        }
      }
      return go("columns");
    }
    if (step === "columns" && !columns.some((c) => c.selected)) return setError("Select at least one column.");
    if (step === "details" && !title.trim()) return setError("Add a report title to continue.");
    go(FLOW[at(step) + 1]);
  }

  const previewProps = {
    cols: effCols, totalRows: rows.length, moreRows: false, rowTotal: null, counting: false, tpl, title, desc, colsByKey, sort, onSort: toggleSort, onMove: moveColumn, loading: false,
  };
  const S = STEPS[step];
  const stepNo = at(step);
  const showPreviewBar = S.previewBar && analysis.key;
  const edited = step !== "query" && analysis.key && sql !== analysis.sql;

  return (
    <div className="rb">
      <div className="rb-shell">
        <StepRail flow={FLOW} step={step} reached={reached} onGo={go} sql={sql} />

        <main className="rb-main">
          <div className="page-head">
            <p className="stepno">SSRS report · Step {stepNo + 1} of {FLOW.length}</p>
            <h1 ref={heading} tabIndex={-1}>{S.heading}</h1>
            <p className="help">{S.help}</p>
          </div>

          {showPreviewBar && (
            <div className="preview-bar no-print">
              <span>
                Sample rows: made-up values that show the layout. The SSRS report shows the real data from {database}.
                {edited && " The query has changed since its columns were read: go back to Query and choose Read columns."}
              </span>
              {analysis.note && <span className="error">{analysis.note}</span>}
            </div>
          )}

          {step === "query" && (
            <QueryStep databases={databases} database={database} setDatabase={setDatabase} environment={environment}
              setEnvironment={setEnvironment} sql={sql} setSql={setSql}
              aiChat={aiChat} setAiChat={setAiChat} aiSeed={aiSeed} onAnswer={rememberAnswer} onAiBusy={setAiBusy} busy={busy}
              onSubmit={() => { if (!busy && !aiBusy) next(); }} />
          )}

          {step === "columns" && <ColumnsStep columns={columns} setColumns={setColumns} rows={rows} tpl={tpl} setTpl={setTpl} />}

          {step === "template" && (
            <TemplateStep tpl={tpl} setTpl={setTpl} effCols={effCols} previewProps={{ ...previewProps, rows: sortedAll }} />
          )}

          {step === "details" && (
            <DetailsStep
              title={title} setTitle={setTitle} desc={desc} setDesc={setDesc}
              filters={filters} setFilters={setFilters} effCols={effCols} colsByKey={colsByKey} tpl={tpl}
              matchCount={filteredRows.length} totalRows={rows.length}
              previewProps={{ ...previewProps, rows: slicedRows, filters, showing }}
              slicers={activeSlicers} setSlicers={setSlicers} sliceValues={sliceValues} setSliceValues={setSliceValues} filteredRows={filteredRows}
              paramLayout={paramLayout} setParamLayout={setParamLayout} onRename={renameSlicer}
            />
          )}

          {step === "report" && (
            <ReportStep
              exp={exp} setExp={setExp} rdlResult={rdlResult}
              previewProps={{ ...previewProps, rows: slicedRows, filters, showing }}
              slicerProps={{ slicers: activeSlicers, values: sliceValues, setValues: setSliceValues, colsByKey, rows: filteredRows, tpl, layout: paramLayout, setLayout: setParamLayout, onRename: renameSlicer }}
              onEditTemplate={() => go("template")} onEditFilters={() => go("details")}
            />
          )}

          <nav className="rb-nav" aria-label="Steps">
            <div>{stepNo > 0 && <button className="btn" onClick={() => go(FLOW[stepNo - 1])}>Back</button>}</div>
            <div className="row">
              {error && <span className="error" role="alert">{error}</span>}
              {S.next ? (
                <button className="btn btn-primary" onClick={next} disabled={busy || aiBusy}>
                  {busy ? "Reading columns…" : aiBusy ? "Waiting for AI…" : S.next}
                </button>
              ) : (
                <button className="btn" onClick={() => go("query")}>Start a new query</button>
              )}
            </div>
          </nav>
        </main>
      </div>
    </div>
  );
}
