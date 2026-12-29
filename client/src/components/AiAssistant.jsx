import { useEffect, useState } from "react";
import { api } from "../api.js";
import Sparkle from "./Sparkle.jsx";
import SqlCode from "./SqlCode.jsx";

let usedSeed = 0; // the last `seed.n` typed into the box

/**
 * Describe the report in plain English and the AI writes the query into the editor, from every database's schema file:
 * it works out which database holds each piece of information (APM, NLS...) and joins them when it needs more than one.
 * Follow-up messages ("only last month", "add the customer's email") refine the query in the editor.
 * `onAnswer(answer)` gets each answer with its columns, so the next step needn't ask for them again.
 * `locked` (the columns are being read) stops new requests and "Use this query" changing the query meanwhile;
 * `onBusy(true|false)` tells the builder while an answer is coming, so it doesn't move on without it.
 * `seed` ({ text, n }, from another page) types a request into the box for the user to check and generate from.
 */
export default function AiAssistant({ environment, sql, setSql, chat, setChat, onAnswer, onBusy, seed, locked = false }) {
  const [text, setText] = useState("");
  useEffect(() => {
    if (!seed || seed.n <= usedSeed) return; // each seed once, not again when the Query step is revisited
    usedSeed = seed.n;
    setText(seed.text);
    document.getElementById("ai-ask")?.focus();
  }, [seed?.n]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busy, setBusyState] = useState(false);
  const setBusy = (b) => { setBusyState(b); onBusy?.(b); };
  const [error, setError] = useState("");

  async function send() {
    const content = text.trim();
    if (!content || busy || locked) return;
    const messages = [...chat, { role: "user", content }];
    setChat(messages);
    setText("");
    setError("");
    setBusy(true);
    try {
      const answer = await api.aiQuery(environment, messages, sql);
      setChat([...messages, { role: "assistant", ...answer }]);
      if (answer.sql) {
        onAnswer(answer);
        setSql(answer.sql);
      }
    } catch (e) {
      setChat(chat); // drop the unanswered message so the conversation stays in order
      setText(content);
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel ai hero">
      {chat.length > 0 && (
        <>
          <div className="ai-head">
            <button className="btn btn-quiet btn-sm" onClick={() => { setChat([]); setError(""); }} disabled={busy}>New conversation</button>
          </div>
          <div className="ai-chat">
            {chat.map((m, i) => m.role === "user" ? (
              <div key={i} className="ai-msg ai-user">{m.content}</div>
            ) : (
              <div key={i} className="ai-msg ai-answer">
                <span className="ai-tag"><Sparkle size={12} />AI-generated{m.databases?.length > 0 && ` · reads ${m.databases.join(" + ")}`}</span>
                {m.explanation && <p>{m.explanation}</p>}
                {m.sql && (
                  <>
                    <pre className="ai-sql"><SqlCode sql={m.sql} /></pre>
                    {m.sql !== sql
                      ? <button className="btn btn-quiet btn-sm" onClick={() => { onAnswer(m); setSql(m.sql); }} disabled={busy || locked}>Use this query</button>
                      : <span className="muted">In the editor below.</span>}
                  </>
                )}
              </div>
            ))}
            {busy && <div className="ai-msg ai-answer muted">Writing the query…</div>}
          </div>
        </>
      )}

      <div className="ai-composer" onClick={(e) => { if (e.target === e.currentTarget) document.getElementById("ai-ask")?.focus(); }}>
        <textarea id="ai-ask" className="ai-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
          aria-label="Ask AI to write the query"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }}
          placeholder={chat.length ? "Ask for a change…" : "Describe the report you need…"} />
        <div className="ai-composer-foot">
          <span className="ai-chips">
            <span className="ai-chip"><span className="ai-chip-dot" aria-hidden="true" />{environment}</span>
          </span>
          <button className="btn ai-send" onClick={send} disabled={busy || locked || !text.trim()} title="Generate (Ctrl+Enter)">
            <Sparkle size={13} />{busy ? "Writing…" : "Generate"}
          </button>
        </div>
      </div>
      {error && <p className="error" style={{ marginTop: 8 }}>{error}</p>}
    </div>
  );
}
