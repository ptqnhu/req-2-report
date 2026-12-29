import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./components/Icon.jsx";
import RichText from "./components/RichText.jsx";
import Segmented from "./components/Segmented.jsx";

const STATE_NAME = { open: "Open questions", seen: "Seen in data", confirmed: "Confirmed" };
/** Fields whose value is SQL or a column, shown as code. */
const CODE_FIELDS = /^(sql|enters_when|date_column|column|table|key|type)$/;
/** In a table's metadata only column names and data types are code; its values, field names and tables are plain text. */
const TABLE_CODE_FIELDS = /^(type|primary_key)$/;
const InTable = createContext(false);

const ACRONYMS = { sql: "SQL", id: "ID", dpd: "DPD", url: "URL" };
const label = (k) => {
  if (k === "type") return "Data type"; // a column's type: field
  const t = String(k).replace(/_/g, " ").replace(/(sql|id|dpd|url)/gi, (w) => ACRONYMS[w.toLowerCase()]);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** Only a filled-in YAML item can be confirmed: one with open questions stays "Open questions" whatever it says. */
const canConfirm = (d) => d.state === "seen" && d.format === "yaml";

/** A confirmed YAML item can have its confirmation taken back. */
const canUnconfirm = (d) => d.confirmed && d.format === "yaml";

/** Who confirms by default: filled in for you, and used when the field is left blank. */
const DEFAULT_CONFIRMER = "Jillian P.";

/** The narrowest the panel can be dragged to. */
const MIN_WIDTH = 420;

/** Who checked the item, then Confirm: writes `confirmed: true` and `confirmed_by:` into its file. */
function ConfirmForm({ detail, onCancel, onSaved }) {
  const [by, setBy] = useState(DEFAULT_CONFIRMER);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError("");
    try {
      const r = await api.confirmKnowledgeItem(detail.id, by.trim() || DEFAULT_CONFIRMER, detail.version);
      onSaved(r.id);
    } catch (err) { setError(err.message); setBusy(false); }
  };
  return (
    <form className="kn-confirm" onSubmit={submit}>
      <label htmlFor="kn-confirm-by">Who checked it?</label>
      <div className="row kn-confirm-row">
        <input id="kn-confirm-by" className="kn-ai-input kn-answer-input" autoFocus value={by} maxLength={200}
          placeholder="Name and team, e.g. Jane Doe, Collections" onChange={(e) => setBy(e.target.value)} disabled={busy} />
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>{busy ? "Saving…" : "Confirm"}</button>
        <button type="button" className="btn btn-sm" onClick={onCancel} disabled={busy}>Cancel</button>
      </div>
      <p className="muted kn-confirm-note">Adds <code>confirmed: true</code> and <code>confirmed_by</code> to the file. The old file is kept in <code>knowledge/.history/</code>.</p>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

/** The first `limit` children, and a button to show the rest. */
function Folded({ children, limit = 10, noun = "more" }) {
  const [all, setAll] = useState(false);
  const list = [].concat(children).filter(Boolean);
  if (list.length <= limit + 2 || all) return list;
  return [...list.slice(0, limit),
    <button key="more" type="button" className="kn-answer kn-more" onClick={() => setAll(true)}>Show {list.length - limit} {noun}</button>];
}

/** What the side panel needs from the knowledge index ({ items, stages }): items by id, and stage names by id. */
export function useKnowledgeLookup(index) {
  return useMemo(() => ({
    byId: Object.fromEntries((index?.items || []).map((i) => [i.id, i])),
    stageName: Object.fromEntries((index?.stages || []).map((s) => [s.id, s.name])),
  }), [index]);
}

/**
 * One knowledge item in a side panel: its open questions, its definition, everything it's connected to, and an editor
 * that saves back to its file, with the AI to help write the answer. `byId` resolves related item ids to names.
 */
export default function KnowledgeItem({ id, byId, stageName, onOpen, onClose, onSaved }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [start, setStart] = useState({ mode: "answers", focus: null }); // how the editor opens
  const [confirming, setConfirming] = useState(false);
  const [unconfirming, setUnconfirming] = useState(false);
  // Wide panel: remembered between items and visits
  const [wide, setWide] = useState(() => localStorage.getItem("kn-drawer-wide") === "1");
  const toggleWide = () => setWide((w) => { localStorage.setItem("kn-drawer-wide", w ? "0" : "1"); return !w; });

  // Width set by dragging the panel's left edge (null: the default width); also remembered
  const [width, setWidth] = useState(() => Number(localStorage.getItem("kn-drawer-width")) || null);
  const [dragging, setDragging] = useState(false);
  const resizeTo = (w) => {
    const next = w == null ? null : Math.round(Math.min(window.innerWidth - 48, Math.max(MIN_WIDTH, w)));
    setWidth(next);
    if (next == null) localStorage.removeItem("kn-drawer-width"); else localStorage.setItem("kn-drawer-width", next);
    if (wide) { setWide(false); localStorage.setItem("kn-drawer-wide", "0"); }
  };
  const startResize = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
  };
  const onResizeKey = (e) => {
    const now = panel.current?.offsetWidth ?? 760;
    if (e.key === "ArrowLeft") { e.preventDefault(); resizeTo(now + 40); }
    if (e.key === "ArrowRight") { e.preventDefault(); resizeTo(now - 40); }
  };

  // Takes the confirmation back after asking, since the confirmed_by name is lost (a backup of the file is kept)
  const unconfirm = async () => {
    const who = detail.confirmedBy ? ` by ${detail.confirmedBy}` : "";
    if (!window.confirm(`Take back the confirmation${who}? It goes back to "Seen in data".`)) return;
    setUnconfirming(true); setError("");
    try {
      const r = await api.unconfirmKnowledgeItem(detail.id, detail.version);
      onSaved(r.id);
    } catch (e) { setError(e.message); setUnconfirming(false); }
  };
  const panel = useRef(null);

  useEffect(() => {
    let live = true;
    api.knowledgeItem(id).then((d) => live && setDetail(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [id]);

  useEffect(() => { panel.current?.scrollTo(0, 0); }, [id, editing]);

  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== "Escape" || editing) return;
      if (confirming) setConfirming(false); else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, confirming, onClose]);

  const open = (mode, focus = null) => { setStart({ mode, focus }); setEditing(true); };

  return (
    <div className="kn-drawer-wrap" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !editing) onClose(); }}>
      <div className="kn-resize" role="separator" aria-orientation="vertical" aria-label="Resize panel" tabIndex={0}
        title="Drag to resize · double-click to reset"
        onPointerDown={startResize}
        onPointerMove={(e) => dragging && resizeTo(window.innerWidth - e.clientX)}
        onPointerUp={() => setDragging(false)} onPointerCancel={() => setDragging(false)}
        onDoubleClick={() => resizeTo(null)} onKeyDown={onResizeKey} />
      <aside className={`kn-drawer${wide ? " kn-drawer-wide" : ""}${dragging ? " kn-drawer-dragging" : ""}`} ref={panel}
        style={!wide && width ? { width: `min(${width}px, 100%)` } : undefined} role="dialog" aria-modal="true" aria-label={detail?.name || "Knowledge item"}>
        <div className="kn-drawer-head">
          <div>
            <p className="stepno">{detail ? `${detail.group} · ${detail.file}` : "Loading…"}</p>
            <h2>{detail?.name ?? byId[id]?.name ?? ""}</h2>
            {detail && (
              <p className="kn-drawer-state">
                <i className={`kn-dot kn-${detail.state}`} />
                {detail.state === "confirmed" && detail.confirmedBy ? `Confirmed by ${detail.confirmedBy}` : STATE_NAME[detail.state]}
                {detail.ask && <span className="kn-ask">Ask {detail.ask}</span>}
                {canUnconfirm(detail) && !editing && (
                  <button type="button" className="btn btn-sm kn-confirm-btn" onClick={unconfirm} disabled={unconfirming}>
                    {unconfirming ? "Saving…" : "Unconfirm"}
                  </button>
                )}
                {canConfirm(detail) && !editing && !confirming && (
                  <button type="button" className="btn btn-sm kn-confirm-btn" onClick={() => setConfirming(true)}>
                    <Icon name="check" /> Confirm
                  </button>
                )}
              </p>
            )}
            {detail && confirming && (
              <ConfirmForm detail={detail} onCancel={() => setConfirming(false)}
                onSaved={(newId) => { setConfirming(false); onSaved(newId); }} />
            )}
          </div>
          <div className="row kn-drawer-actions">
            {detail && !editing && <button type="button" className="btn btn-sm" onClick={() => open("request")}>Edit</button>}
            {detail && !editing && (
              <button type="button" className="btn btn-sm" onClick={() => open(detail.questions.length ? "answers" : "refine")}>
                <Icon name="spark" /> {detail.questions.length ? "Answer with AI" : "Refine with AI"}
              </button>
            )}
            <button type="button" className="kn-close kn-wide-btn" onClick={toggleWide}
              aria-label={wide ? "Shrink panel" : "Expand panel"} title={wide ? "Shrink" : "Expand"} aria-pressed={wide}>
              <Icon name={wide ? "minimize" : "maximize"} />
            </button>
            <button type="button" className="kn-close" aria-label="Close" onClick={onClose} disabled={editing}>×</button>
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        {!detail && !error && <p className="muted">Loading…</p>}

        {detail && editing && (
          <Editor detail={detail} start={start}
            onCancel={() => setEditing(false)}
            onSaved={(newId) => { setEditing(false); onSaved(newId); }} />
        )}

        {detail && !editing && (
          <>
            {detail.questions.length > 0 && (
              <section className="kn-sec">
                <h3>Open questions</h3>
                <ul className="kn-questions kn-drawer-questions">
                  <Folded limit={8} noun="more questions">
                    {detail.questions.map((q, n) => (
                      <li key={n}>
                        <Where q={q} detail={detail} />
                        <span>{q.text}</span>
                        {q.ask && q.ask !== detail.ask && <span className="kn-ask">Ask {q.ask}</span>}
                        <button type="button" className="kn-answer" onClick={() => open("answers", n)}>Answer</button>
                      </li>
                    ))}
                  </Folded>
                </ul>
              </section>
            )}

            <section className="kn-sec">
              <div className="row between kn-def-head">
                <h3>Definition</h3>
                {detail.questions.length === 0 && (
                  <button type="button" className="kn-answer" onClick={() => open("refine")}>
                    <Icon name="spark" /> Refine definition
                  </button>
                )}
              </div>
              {detail.format === "markdown"
                ? <RichText className="kn-md" text={detail.text} />
                : detail.value ? <InTable.Provider value={detail.section === "Tables"}><Fields value={detail.value} skip={["term"]} /></InTable.Provider> : <pre className="kn-code">{detail.text}</pre>}
            </section>

            <Related related={detail.related} byId={byId} stageName={stageName} onOpen={onOpen} self={detail} />
          </>
        )}
      </aside>
    </div>
  );
}

/** Keys whose own keys are column names: shown as written, underscores kept. */
const COLUMN_MAPS = /^(columns|not_used|incomplete)$/;

/** Where in the item a question is. In a table that's a column, as code, or one of the file's own fields, as a label. */
function Where({ q, detail }) {
  if (!q.where) return null;
  const isField = detail.section === "Tables" && detail.value?.map?.some(([k]) => k === q.where);
  return isField ? <span className="kn-where">{label(q.where)}</span> : <code className="kn-where">{q.where}</code>;
}

/** Parsed YAML in order: maps ({ map: [[key, value]] }) as labelled fields, lists as lists, text as rich text.
 *  `raw` shows the keys as written (column names) instead of as labels. */
function Fields({ value, skip = [], raw = false }) {
  const inTable = useContext(InTable);
  return (
    <dl className="kn-fields">
      {value.map.filter(([k]) => !skip.includes(k)).map(([k, v]) => (
        <div key={k} className={`kn-field${inTable && COLUMN_MAPS.test(k) ? " kn-field-full" : ""}`}>
          <dt>{raw ? <code className="kn-inline-code">{k}</code> : label(k)}</dt>
          <dd>{raw && (v == null || v === "") ? null : <Value k={raw ? "" : k} v={v} />}</dd>
        </div>
      ))}
    </dl>
  );
}

/** A table file's columns (or its not-used or incomplete ones), a row each: name, meaning, data type and, when any
 *  column is coded, what its values mean. A column written as plain text has only its meaning. */
function ColumnTable({ value, optional = false }) {
  const rows = value.map.map(([name, v]) => {
    const own = v?.map && !Array.isArray(v) ? v.map : [["meaning", v]];
    const get = (f) => own.find(([k]) => k === f)?.[1];
    return { name, meaning: get("meaning"), type: get("type"), values: get("values"), rest: own.filter(([k]) => !/^(meaning|type|values)$/.test(k)) };
  });
  const hasValues = rows.some((r) => r.values);
  const none = <span className="kn-col-none">—</span>;
  return (
    <div className="kn-cols-scroll">
      <table className="kn-cols-table kn-col-groups">
        <colgroup><col className="kn-cg-name" /><col /><col className="kn-cw-type" />{hasValues && <col className="kn-cg-vals" />}</colgroup>
        <thead><tr><th>Column</th><th>Meaning</th><th>Data type</th>{hasValues && <th>Values</th>}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.name} className="kn-cols-row">
              <td><code className="kn-inline-code">{r.name}</code></td>
              <td>
                {!r.meaning && optional ? none : <Value k="meaning" v={r.meaning} />}
                {r.rest.length > 0 && <Fields value={{ map: r.rest }} />}
              </td>
              <td>{r.type ? <Value k="type" v={r.type} /> : none}</td>
              {hasValues && <td>{r.values?.map && !Array.isArray(r.values) ? <ColumnValues list={r.values.map} /> : r.values ? <Value k="values" v={r.values} /> : none}</td>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** What each value of a coded column means, a line each; a long list starts folded. */
function ColumnValues({ list }) {
  return (
    <div className="kn-col-values">
      <Folded limit={6} noun="more values">
        {list.map(([c, x]) => <div key={c}><b>{c}</b> <Value k="" v={x} /></div>)}
      </Folded>
    </div>
  );
}

function Value({ k, v }) {
  const inTable = useContext(InTable);
  const isCode = (inTable ? TABLE_CODE_FIELDS : CODE_FIELDS).test(k);
  if (v == null || v === "") return <span className="kn-missing">Not known yet</span>;
  if (typeof v === "string") {
    if (/^TODO\b/.test(v.trim())) return <span className="kn-missing">{v.trim() === "TODO" ? "Not known yet" : v}</span>;
    return isCode ? <code className="kn-inline-code">{v}</code> : <RichText text={v} />;
  }
  if (typeof v !== "object") return <span>{String(v)}</span>;
  if (Array.isArray(v)) {
    if (v.every((x) => x == null || typeof x !== "object")) {
      return k === "todo" || v.some((x) => String(x).length > 60)
        ? <ul className="kn-list">{v.map((x, i) => <li key={i}>{String(x)}</li>)}</ul>
        : isCode ? <span className="kn-code-list">{v.map((x) => <code key={x} className="kn-inline-code">{x}</code>)}</span>
          : <span>{v.join(", ")}</span>;
    }
    return <ul className="kn-list">{v.map((x, i) => <li key={i}>{x?.map ? <Fields value={x} /> : <Value k={k} v={x} />}</li>)}</ul>;
  }
  if (v.map) {
    // Columns read the same in every table: the name as written, then what it means
    if (COLUMN_MAPS.test(k)) return inTable ? <ColumnTable value={v} optional={k === "not_used"} /> : <Fields value={v} raw />;
    // A map of codes or values (31: Unsubmitted, BR: branch) reads best as a table
    if (v.map.every(([, x]) => x == null || typeof x !== "object")) {
      return (
        <table className="kn-codes">
          <tbody>{v.map.map(([c, x]) => <tr key={c}><td>{inTable ? c : <code>{c === "type" && k !== "values" ? "data type" : c}</code>}</td><td><RichText text={String(x ?? "")} /></td></tr>)}</tbody>
        </table>
      );
    }
    return <Fields value={v} raw={COLUMN_MAPS.test(k)} />;
  }
  return <span>{JSON.stringify(v)}</span>;
}

/** Everything the item is connected to; items open in the panel, stages on the Loan stages page. */
function Related({ related, byId, stageName, onOpen, self }) {
  const chip = (id) => byId[id] && (
    <button key={id} type="button" className="kn-rel" onClick={() => onOpen(id)}>
      <i className={`kn-dot kn-${byId[id].state}`} />{byId[id].name}
      <span className="kn-rel-group">{byId[id].group}</span>
    </button>
  );
  const stages = self.section === "Loan stages" ? [] : related.stages;
  const groups = [
    ["Used in stages", stages.length > 0 && stages.map((s) => (
      <a key={s} className="kn-rel" href={`#/stages/${s}`}>{stageName[s] ?? s}<Icon name="arrow" /></a>
    ))],
    ["Tables it names", related.tables.length > 0 && related.tables.map((t) => (t.id ? chip(t.id) : (
      <span key={t.name} className="kn-rel kn-rel-none" title="No table file yet">{self.section === "Tables" ? t.name : <code>{t.name}</code>}<span className="kn-rel-group">no table file</span></span>
    )))],
    ["Terms it mentions", related.mentions.length > 0 && related.mentions.map(chip)],
    ["Mentioned by", related.mentionedBy.length > 0 && related.mentionedBy.map(chip)],
    ["In the gotchas", related.gotchas.length > 0 && (
      <ul className="kn-list">{related.gotchas.map((g, i) => <li key={i}><RichText text={g} /></li>)}</ul>
    )],
  ].filter(([, body]) => body);
  if (!groups.length) return null;
  return (
    <section className="kn-sec">
      <h3>Related</h3>
      {groups.map(([name, body]) => (
        <div key={name} className="kn-rel-block">
          <p className="kn-rel-label">{name}</p>
          <div className="kn-rels">{Array.isArray(body) ? <Folded limit={12}>{body}</Folded> : body}</div>
        </div>
      ))}
    </section>
  );
}

/**
 * Edits the item's YAML (or Markdown) by hand or with the AI. The AI's version shows as changes to accept or discard;
 * nothing reaches the file until Save.
 */
function Editor({ detail, start, onCancel, onSaved }) {
  const hasQuestions = detail.questions.length > 0;
  const [draft, setDraft] = useState(detail.text);
  // "answers" (fill in the open questions), "refine" (no questions left: tighten the definition) or "request"
  const [mode, setMode] = useState(start.mode === "request" ? "request" : hasQuestions ? "answers" : "refine");
  const [request, setRequest] = useState("");
  const [answers, setAnswers] = useState(() => detail.questions.map(() => ""));
  const [notes, setNotes] = useState("");
  const [concise, setConcise] = useState(true);
  const [suggestion, setSuggestion] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showChanges, setShowChanges] = useState(false);
  const ask = useRef(null);

  // Opened from a question's Answer button: put the cursor in that question's box
  useEffect(() => {
    if (mode === "answers" && start.focus != null) document.getElementById(`kn-answer-${start.focus}`)?.focus();
    else if (mode === "refine") document.getElementById("kn-notes")?.focus();
    else if (mode === "request") ask.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const changed = draft.replace(/\s+$/, "") !== detail.text.replace(/\s+$/, "");
  // A glossary term or a stage is one entry in its file; anything else is the whole file
  const what = detail.id.includes("#") || detail.id.startsWith("stage:") ? "entry" : "file";
  const answered = answers.filter((a) => a.trim()).length;
  // A concise rewrite needs nothing else, so "Refine definition" works with the notes box left empty
  const canBuild = answered > 0 || notes.trim().length > 0 || (mode === "refine" && concise);

  async function refine() {
    setBusy("ai"); setError(""); setSuggestion(null);
    try {
      const input = mode === "answers"
        ? {
          answers: detail.questions.map((q, n) => ({ question: q.text, where: q.where, answer: answers[n] })).filter((a) => a.answer.trim()),
          notes, concise,
        }
        : mode === "refine" ? { notes, concise } : { request };
      setSuggestion(await api.refineKnowledge(detail.id, draft, input));
    } catch (e) { setError(e.message); }
    finally { setBusy(""); }
  }

  /** Takes the AI's version into the editor; the answers it used are done with. */
  function useSuggestion() {
    setDraft(suggestion.text);
    setSuggestion(null);
    if (mode === "request") setRequest("");
    else { setAnswers(detail.questions.map(() => "")); setNotes(""); }
  }

  async function save() {
    setBusy("save"); setError("");
    try { const r = await api.saveKnowledgeItem(detail.id, draft, detail.version); onSaved(r.id); }
    catch (e) { setError(e.message); setBusy(""); }
  }

  const onCtrlEnter = (ok) => (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && ok && !busy) { e.preventDefault(); refine(); } };
  const same = suggestion && suggestion.text.replace(/\s+$/, "") === draft.replace(/\s+$/, "");
  const rows = Math.min(28, Math.max(8, draft.split("\n").length + 1));
  return (
    <div className="kn-editor">
      <section className="kn-ai">
        <div className="row between kn-ai-head">
          <h3><Icon name="spark" /> Refine with AI</h3>
          <Segmented label="How to refine" value={mode} onChange={(m) => { setMode(m); setSuggestion(null); }}
            options={[hasQuestions ? ["answers", "Answer questions"] : ["refine", "Refine definition"], ["request", "Ask for a change"]]} />
        </div>

        {mode === "answers" ? (
          <>
            <p className="muted kn-ai-help">
              Write what you know under each question; a few words is enough. Leave a question blank if nobody knows
              yet. The AI folds your answers into the {what} and, if you like, rewrites it as a short, clear definition.
              You review the change before anything is saved.
            </p>
            <ol className="kn-answers">
              {detail.questions.map((q, n) => (
                <li key={n} className={answers[n].trim() ? "done" : ""}>
                  <label htmlFor={`kn-answer-${n}`} className="kn-answer-q">
                    <Where q={q} detail={detail} />
                    <span>{q.text}</span>
                    {q.ask && <span className="kn-ask">Ask {q.ask}</span>}
                  </label>
                  <textarea id={`kn-answer-${n}`} className="kn-ai-input kn-answer-input"
                    rows={Math.min(6, Math.max(1, answers[n].split("\n").length))} value={answers[n]}
                    placeholder="Your answer (leave blank if unknown)"
                    onChange={(e) => { const v = e.target.value; setAnswers((a) => a.map((x, i) => (i === n ? v : x))); }}
                    onKeyDown={onCtrlEnter(canBuild)} />
                </li>
              ))}
            </ol>
            <label className="kn-answer-q" htmlFor="kn-notes">Anything else the AI should know</label>
            <textarea id="kn-notes" className="kn-ai-input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. who uses it, an exception, a better example" onKeyDown={onCtrlEnter(canBuild)} />
            <div className="row kn-ai-go">
              <button type="button" className="btn btn-primary btn-sm" onClick={refine} disabled={!canBuild || !!busy}>
                {busy === "ai" ? "Building…" : concise ? "Build refined definition" : "Fold in my answers"}
              </button>
              <label className="kn-concise">
                <input type="checkbox" checked={concise} onChange={(e) => setConcise(e.target.checked)} />
                Make it concise
              </label>
              <span className="muted kn-hint">{answered} of {detail.questions.length} answered · Ctrl+Enter</span>
            </div>
          </>
        ) : mode === "refine" ? (
          <>
            <p className="muted kn-ai-help">
              This {what} has no open questions: it was worked out from the data. The AI rewrites it as a short, clear
              definition, keeping every fact, code and caveat. Add anything you know that it should correct or include,
              or leave the box empty for a cleaner version of what's there. You review the change before anything is
              saved.
            </p>
            <label className="kn-answer-q" htmlFor="kn-notes">Corrections or anything to add (optional)</label>
            <textarea id="kn-notes" className="kn-ai-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Finance counts it from the funding date, not the contract date" onKeyDown={onCtrlEnter(canBuild)} />
            <div className="row kn-ai-go">
              <button type="button" className="btn btn-primary btn-sm" onClick={refine} disabled={!canBuild || !!busy}>
                {busy === "ai" ? "Refining…" : concise ? "Refine definition" : "Work in my notes"}
              </button>
              <label className="kn-concise">
                <input type="checkbox" checked={concise} onChange={(e) => setConcise(e.target.checked)} />
                Make it concise
              </label>
              <span className="muted kn-hint">Ctrl+Enter</span>
            </div>
          </>
        ) : (
          <>
            <p className="muted kn-ai-help">
              Say what to change, or ask about the {what}. The AI uses only what you tell it and what the knowledge base
              already says; you review the change before anything is saved.
            </p>
            <textarea ref={ask} className="kn-ai-input" rows={3} value={request} onChange={(e) => setRequest(e.target.value)}
              placeholder='e.g. "Tidy up the meaning" or "Add the synonym PIF"' onKeyDown={onCtrlEnter(!!request.trim())} />
            <div className="row kn-ai-go">
              <button type="button" className="btn btn-primary btn-sm" onClick={refine} disabled={!request.trim() || !!busy}>
                {busy === "ai" ? "Thinking…" : "Ask the AI"}
              </button>
              <span className="muted kn-hint">Ctrl+Enter</span>
            </div>
          </>
        )}

        {suggestion && (
          <div className="kn-suggestion">
            {suggestion.summary && <p className="kn-summary-text">{suggestion.summary}</p>}
            {suggestion.stillOpen?.length > 0 && (
              <div className="kn-still-open">
                <p>Still open after this:</p>
                <ul className="kn-list">{suggestion.stillOpen.map((q, i) => <li key={i}>{q}</li>)}</ul>
              </div>
            )}
            {same ? <p className="muted">No changes to the {what}.</p> : <Diff before={draft} after={suggestion.text} />}
            <div className="row kn-suggestion-actions">
              {!same && <button type="button" className="btn btn-primary btn-sm" onClick={useSuggestion}>Use this</button>}
              <button type="button" className="btn btn-sm" onClick={() => setSuggestion(null)}>Discard</button>
              {!same && <span className="muted kn-hint">Then check it below and Save.</span>}
            </div>
          </div>
        )}
      </section>

      <section className="kn-sec">
        <div className="row between kn-editor-head">
          <h3>Edit the {what}</h3>
          {changed && (
            <button type="button" className="kn-answer" onClick={() => setShowChanges((v) => !v)}>
              {showChanges ? "Hide changes" : "Show changes"}
            </button>
          )}
        </div>
        {showChanges && changed && <Diff before={detail.text} after={draft} />}
        <textarea className="kn-code-input" spellCheck={false} rows={rows} value={draft}
          onChange={(e) => setDraft(e.target.value)} aria-label="Item text" />
        <p className="muted kn-hint">
          Saving changes only this {what} in <code>knowledge/{detail.file}</code>;
          a copy of the old file goes to <code>knowledge/.history/</code>. Add <code>confirmed: true</code> and{" "}
          <code>confirmed_by:</code> once someone who knows has checked it.
        </p>
      </section>

      {error && <p className="error">{error}</p>}

      <div className="row kn-editor-foot">
        <button type="button" className="btn btn-primary" onClick={save} disabled={!changed || !!busy}>
          {busy === "save" ? "Saving…" : "Save"}
        </button>
        <button type="button" className="btn" onClick={() => {
          if (!changed || window.confirm("Discard your changes?")) onCancel();
        }} disabled={busy === "save"}>Cancel</button>
      </div>
    </div>
  );
}

/** Line-by-line changes from `before` to `after` (longest common subsequence). */
function diffLines(before, after) {
  const a = before.replace(/\s+$/, "").split("\n");
  const b = after.replace(/\s+$/, "").split("\n");
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Int32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) {
    L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  }
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push([" ", a[i]]); i++; j++; }
    else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  while (i < n) out.push(["-", a[i++]]);
  while (j < m) out.push(["+", b[j++]]);
  return out;
}

/** The changed lines with two lines of context around each change; the rest folded. */
function Diff({ before, after }) {
  const lines = diffLines(before, after);
  const near = lines.map((_, i) => lines.slice(Math.max(0, i - 2), i + 3).some(([t]) => t !== " "));
  const out = [];
  lines.forEach(([t, l], i) => {
    if (near[i]) out.push(<div key={i} className={`kn-diff-line kn-diff-${t === "+" ? "add" : t === "-" ? "del" : "same"}`}><span>{t}</span>{l || " "}</div>);
    else if (near[i - 1] || i === 0) out.push(<div key={i} className="kn-diff-fold">⋯</div>);
  });
  return <pre className="kn-diff">{out}</pre>;
}
