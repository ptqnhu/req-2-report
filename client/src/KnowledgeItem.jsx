import { useEffect, useRef, useState } from "react";
import { api } from "./api.js";
import { Icon } from "./components/Icon.jsx";
import RichText from "./components/RichText.jsx";

const STATE_NAME = { open: "Open questions", seen: "Seen in data", confirmed: "Confirmed" };
/** Fields whose value is SQL or a column, shown as code. */
const CODE_FIELDS = /^(sql|enters_when|date_column|column|table|key)$/;

const ACRONYMS = { sql: "SQL", id: "ID", dpd: "DPD", url: "URL" };
const label = (k) => {
  const t = String(k).replace(/_/g, " ").replace(/(sql|id|dpd|url)/gi, (w) => ACRONYMS[w.toLowerCase()]);
  return t.charAt(0).toUpperCase() + t.slice(1);
};

/** The first `limit` children, and a button to show the rest. */
function Folded({ children, limit = 10, noun = "more" }) {
  const [all, setAll] = useState(false);
  const list = [].concat(children).filter(Boolean);
  if (list.length <= limit + 2 || all) return list;
  return [...list.slice(0, limit),
    <button key="more" type="button" className="kn-answer kn-more" onClick={() => setAll(true)}>Show {list.length - limit} {noun}</button>];
}

/**
 * One knowledge item in a side panel: its open questions, its definition, everything it's connected to, and an editor
 * that saves back to its file, with the AI to help write the answer. `byId` resolves related item ids to names.
 */
export default function KnowledgeItem({ id, byId, stageName, onOpen, onClose, onSaved }) {
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);
  const [prompt, setPrompt] = useState("");
  const panel = useRef(null);

  useEffect(() => {
    let live = true;
    setDetail(null); setError(""); setEditing(false); setPrompt("");
    api.knowledgeItem(id).then((d) => live && setDetail(d)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [id]);

  useEffect(() => { panel.current?.scrollTo(0, 0); }, [id, editing]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !editing) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, onClose]);

  const answer = (q) => { setPrompt(`Answer to "${q.text}"${q.where ? ` (${q.where})` : ""}: `); setEditing(true); };

  return (
    <div className="kn-drawer-wrap" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !editing) onClose(); }}>
      <aside className="kn-drawer" ref={panel} role="dialog" aria-modal="true" aria-label={detail?.name || "Knowledge item"}>
        <div className="kn-drawer-head">
          <div>
            <p className="stepno">{detail ? `${detail.group} · ${detail.file}` : "Loading…"}</p>
            <h2>{detail?.name ?? byId[id]?.name ?? ""}</h2>
            {detail && (
              <p className="kn-drawer-state">
                <i className={`kn-dot kn-${detail.state}`} />
                {detail.state === "confirmed" && detail.confirmedBy ? `Confirmed by ${detail.confirmedBy}` : STATE_NAME[detail.state]}
                {detail.ask && <span className="kn-ask">Ask {detail.ask}</span>}
              </p>
            )}
          </div>
          <div className="row kn-drawer-actions">
            {detail && !editing && <button type="button" className="btn btn-sm" onClick={() => setEditing(true)}>Edit</button>}
            {detail && !editing && (
              <button type="button" className="btn btn-sm" onClick={() => { setPrompt(""); setEditing(true); }}>
                <Icon name="spark" /> Refine with AI
              </button>
            )}
            <button type="button" className="kn-close" aria-label="Close" onClick={onClose} disabled={editing}>×</button>
          </div>
        </div>

        {error && <p className="error">{error}</p>}
        {!detail && !error && <p className="muted">Loading…</p>}

        {detail && editing && (
          <Editor detail={detail} initialPrompt={prompt}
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
                        {q.where && <code className="kn-where">{q.where}</code>}
                        <span>{q.text}</span>
                        {q.ask && q.ask !== detail.ask && <span className="kn-ask">Ask {q.ask}</span>}
                        <button type="button" className="kn-answer" onClick={() => answer(q)}>Answer</button>
                      </li>
                    ))}
                  </Folded>
                </ul>
              </section>
            )}

            <section className="kn-sec">
              <h3>Definition</h3>
              {detail.format === "markdown"
                ? <RichText className="kn-md" text={detail.text} />
                : detail.value ? <Fields value={detail.value} skip={["term"]} /> : <pre className="kn-code">{detail.text}</pre>}
            </section>

            <Related related={detail.related} byId={byId} stageName={stageName} onOpen={onOpen} self={detail} />
          </>
        )}
      </aside>
    </div>
  );
}

/** Parsed YAML in order: maps ({ map: [[key, value]] }) as labelled fields, lists as lists, text as rich text. */
function Fields({ value, skip = [] }) {
  return (
    <dl className="kn-fields">
      {value.map.filter(([k]) => !skip.includes(k)).map(([k, v]) => (
        <div key={k} className="kn-field">
          <dt>{label(k)}</dt>
          <dd><Value k={k} v={v} /></dd>
        </div>
      ))}
    </dl>
  );
}

function Value({ k, v }) {
  if (v == null || v === "") return <span className="lc-missing">Not known yet</span>;
  if (typeof v === "string") {
    if (/^TODO\b/.test(v.trim())) return <span className="lc-missing">{v.trim() === "TODO" ? "Not known yet" : v}</span>;
    return CODE_FIELDS.test(k) ? <code className="kn-inline-code">{v}</code> : <RichText text={v} />;
  }
  if (typeof v !== "object") return <span>{String(v)}</span>;
  if (Array.isArray(v)) {
    if (v.every((x) => x == null || typeof x !== "object")) {
      return k === "todo" || v.some((x) => String(x).length > 60)
        ? <ul className="kn-list">{v.map((x, i) => <li key={i}>{String(x)}</li>)}</ul>
        : <span>{v.join(", ")}</span>;
    }
    return <ul className="kn-list">{v.map((x, i) => <li key={i}>{x?.map ? <Fields value={x} /> : <Value k={k} v={x} />}</li>)}</ul>;
  }
  if (v.map) {
    // A map of codes or values (31: Unsubmitted, BR: branch) reads best as a table
    if (v.map.every(([, x]) => x == null || typeof x !== "object")) {
      return (
        <table className="lc-codes kn-codes">
          <tbody>{v.map.map(([c, x]) => <tr key={c}><td><code>{c}</code></td><td><RichText text={String(x ?? "")} /></td></tr>)}</tbody>
        </table>
      );
    }
    return <Fields value={v} />;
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
      <span key={t.name} className="kn-rel kn-rel-none" title="No table file yet"><code>{t.name}</code><span className="kn-rel-group">no table file</span></span>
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
function Editor({ detail, initialPrompt, onCancel, onSaved }) {
  const [draft, setDraft] = useState(detail.text);
  const [request, setRequest] = useState(initialPrompt);
  const [suggestion, setSuggestion] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [showChanges, setShowChanges] = useState(false);
  const ask = useRef(null);

  useEffect(() => {
    if (!initialPrompt && !ask.current) return;
    ask.current?.focus();
    ask.current?.setSelectionRange(initialPrompt.length, initialPrompt.length);
  }, [initialPrompt]);

  const changed = draft.replace(/\s+$/, "") !== detail.text.replace(/\s+$/, "");
  // A glossary term or a stage is one entry in its file; anything else is the whole file
  const what = detail.id.includes("#") || detail.id.startsWith("stage:") ? "entry" : "file";

  async function refine() {
    setBusy("ai"); setError(""); setSuggestion(null);
    try { setSuggestion(await api.refineKnowledge(detail.id, draft, request)); }
    catch (e) { setError(e.message); }
    finally { setBusy(""); }
  }

  async function save() {
    setBusy("save"); setError("");
    try { const r = await api.saveKnowledgeItem(detail.id, draft, detail.version); onSaved(r.id); }
    catch (e) { setError(e.message); setBusy(""); }
  }

  const rows = Math.min(28, Math.max(8, draft.split("\n").length + 1));
  return (
    <div className="kn-editor">
      <section className="kn-ai">
        <h3><Icon name="spark" /> Refine with AI</h3>
        <p className="muted kn-ai-help">
          Answer a question or say what to change. The AI rewrites the {what} below using only what you tell it and
          what the knowledge base already says; you review the change before anything is saved.
        </p>
        {detail.questions.length > 0 && (
          <div className="kn-ai-chips">
            {detail.questions.slice(0, 8).map((q, n) => (
              <button key={n} type="button" className="lc-chip"
                onClick={() => { setRequest(`Answer to "${q.text}"${q.where ? ` (${q.where})` : ""}: `); ask.current?.focus(); }}>
                {q.where ? `${q.where}: ` : ""}{q.text.length > 70 ? `${q.text.slice(0, 68)}…` : q.text}
              </button>
            ))}
          </div>
        )}
        <textarea ref={ask} className="kn-ai-input" rows={3} value={request} onChange={(e) => setRequest(e.target.value)}
          placeholder='e.g. "The values are 1 = phone, 2 = text, 3 = email" or "Tidy up the meaning"'
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && request.trim() && !busy) refine(); }} />
        <div className="row kn-ai-go">
          <button type="button" className="btn btn-primary btn-sm" onClick={refine} disabled={!request.trim() || !!busy}>
            {busy === "ai" ? "Thinking…" : "Ask the AI"}
          </button>
          <span className="muted kn-hint">Ctrl+Enter</span>
        </div>

        {suggestion && (
          <div className="kn-suggestion">
            {suggestion.summary && <p className="kn-summary-text">{suggestion.summary}</p>}
            {suggestion.text.replace(/\s+$/, "") === draft.replace(/\s+$/, "")
              ? <p className="muted">No changes to the entry.</p>
              : <Diff before={draft} after={suggestion.text} />}
            <div className="row kn-suggestion-actions">
              {suggestion.text.replace(/\s+$/, "") !== draft.replace(/\s+$/, "") && (
                <button type="button" className="btn btn-primary btn-sm" onClick={() => { setDraft(suggestion.text); setSuggestion(null); setRequest(""); }}>
                  Use this
                </button>
              )}
              <button type="button" className="btn btn-sm" onClick={() => setSuggestion(null)}>Discard</button>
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
