import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ENVIRONMENTS } from "@req-2-report/shared";
import { api } from "../api.js";
import Sparkle from "./Sparkle.jsx";
import { Icon } from "./Icon.jsx";
import SqlCode from "./SqlCode.jsx";
import RequestPicks, { useRequestPicks } from "./RequestPicks.jsx";

let usedSeed = 0; // the last `seed.n` typed into the box

/**
 * Describe the report in plain English and the AI writes the query into the editor, from every database's schema file:
 * it works out which database holds each piece of information (APM, NLS...) and joins them when it needs more than one.
 * Follow-up messages ("only last month", "add the customer's email") refine the query in the editor.
 * `onReadColumns()` moves on with the query in use (its "Read columns" button sits on that answer); `readError` is
 * why it couldn't, shown there.
 * `onAnswer(answer)` gets each answer with its columns, so the next step needn't ask for them again.
 * `locked` (the columns are being read) stops new requests and "Use this query" changing the query meanwhile;
 * `onBusy(true|false)` tells the builder while an answer is coming, so it doesn't move on without it.
 * `seed` ({ text, n }, from another page) types a request into the box for the user to check and generate from.
 * The pick chips (+ Time, + Store, …) write what's picked into the box as a request, to change and generate from.
 * `dock` (an element) is where the input goes, pinned to the window's bottom; the conversation stays in place.
 * The environment chip (Production, Sandbox, QA) picks where the report runs; `setEnvironment` renames the databases.
 */
export default function AiAssistant({ environment, setEnvironment, sql, setSql, chat, setChat, onAnswer, onBusy, seed, dock,
  onReadColumns, readError = "", locked = false }) {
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

  // The picks write the request into the box, unless the user has changed what they last wrote there
  const picks = useRequestPicks();
  const written = useRef("");
  useEffect(() => {
    const before = written.current;
    setText((t) => (!t.trim() || t === before ? picks.text : t));
    written.current = picks.text;
  }, [picks.text]);
  const outOfDate = picks.text && text.trim() && text !== picks.text;

  // The box grows with what's in it, up to 40% of the window
  const box = useRef(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight * 0.4)}px`;
  }, [text]);

  async function send() {
    const content = text.trim();
    if (!content || busy || locked) return;
    const messages = [...chat, { role: "user", content }];
    setChat(messages);
    picks.clear();
    written.current = "";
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

  // Sending glides the new message up to the top of the window, under the top bar, and the answer fills in below it,
  // read from its start. The last turn (the newest message and its answer) is at least a window tall so there's room
  // to do that; the answer arriving doesn't move the page. The conversation shown on coming back stays where it is.
  const lastAsk = useRef(null);
  const seen = useRef(chat.length);
  const firstNew = useRef(chat.length); // messages from here on arrived while this page was open, so they fade in
  useEffect(() => {
    const grew = chat.length > seen.current;
    seen.current = chat.length;
    if (!chat.length) firstNew.current = 0; // a new conversation: all of it is new
    if (!grew || chat[chat.length - 1]?.role !== "user") return;
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestAnimationFrame(() => lastAsk.current?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" }));
  }, [chat.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // The pinned input's height, so the last turn fills the window down to it exactly
  const [dockHeight, setDockHeight] = useState(0);
  useEffect(() => {
    if (!dock) return;
    const watch = new ResizeObserver(() => setDockHeight(dock.offsetHeight));
    watch.observe(dock);
    return () => watch.disconnect();
  }, [dock]);
  let turnStart = chat.length;
  while (turnStart > 0 && chat[turnStart - 1].role !== "user") turnStart--;
  if (turnStart > 0) turnStart--; // the turn starts at the newest message

  const composer = (
    <>
      <div className="ai-composer" onClick={(e) => { if (e.target === e.currentTarget) document.getElementById("ai-ask")?.focus(); }}>
        <textarea ref={box} id="ai-ask" className="ai-input" rows={dock ? 2 : 3} value={text} onChange={(e) => setText(e.target.value)} disabled={busy}
          aria-label="Ask AI to write the query"
          onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) send(); }}
          placeholder={chat.length ? "Ask for a change…" : "Describe the report you need…"} />
        <div className="ai-composer-foot">
          <span className="ai-chips">
            <EnvironmentChip environment={environment} setEnvironment={setEnvironment} disabled={busy || locked} />
            <span className="rp-sep" aria-hidden="true" />
            <RequestPicks picks={picks} disabled={busy || locked} />
            {outOfDate && (
              <button type="button" className="rp-update" onClick={() => { setText(picks.text); written.current = picks.text; }}
                disabled={busy} title="Replace the text with the request written from the picks">Update from picks</button>
            )}
          </span>
          <button className="btn ai-send" onClick={send} disabled={busy || locked || !text.trim()} title="Generate (Ctrl+Enter)">
            <Sparkle size={13} />{busy ? "Writing…" : "Generate"}
          </button>
        </div>
      </div>
      {error && <p className="error" style={{ marginTop: 8 }}>{error}</p>}
    </>
  );
  const showChat = chat.length > 0 || busy;

  return (
    <>
    {(showChat || !dock) && <div className="panel ai hero">
      {showChat && (
        <>
          <div className="ai-head">
            <button className="btn btn-quiet btn-sm" onClick={() => { setChat([]); setError(""); }} disabled={busy}>New conversation</button>
          </div>
          <div className="ai-chat" style={{ "--ai-dock-h": `${dockHeight}px` }}>
            {chat.slice(0, turnStart).map((m, i) => message(m, i))}
            <div className="ai-turn">
              {chat.slice(turnStart).map((m, i) => message(m, turnStart + i))}
              {busy && <div className="ai-msg ai-answer muted ai-in">Writing the query…</div>}
            </div>
          </div>
        </>
      )}

      {!dock && composer}
    </div>}
    {dock && createPortal(composer, dock)}
    </>
  );

  function message(m, i) {
    const fresh = i >= firstNew.current ? " ai-in" : "";
    return m.role === "user" ? (
      <div key={i} ref={i === turnStart ? lastAsk : undefined} className={`ai-msg ai-user${fresh}`}>{m.content}</div>
    ) : (
      <div key={i} className={`ai-msg ai-answer${fresh}`}>
        <span className="ai-tag"><Sparkle size={12} />AI-generated{m.databases?.length > 0 && ` · reads ${m.databases.join(" + ")}`}</span>
        {m.explanation && <p>{m.explanation}</p>}
        {m.sql && (
          <>
            <div className="ai-sql-box">
              <pre className="ai-sql"><SqlCode sql={m.sql} /></pre>
              <CopyButton text={m.sql} />
            </div>
            {m.sql !== sql ? (
              <div className="ai-answer-foot">
                <button className="btn btn-quiet btn-sm" onClick={() => { onAnswer(m); setSql(m.sql); }} disabled={busy || locked}>Use this query</button>
              </div>
            ) : (
              <div className="ai-answer-foot">
                <span className="muted">This is the query in use.</span>
                {readError && <span className="error" role="alert">{readError}</span>}
                <button className="btn btn-primary btn-sm" onClick={onReadColumns} disabled={busy || locked}>
                  {locked ? "Reading columns…" : "Read columns"}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
}

/** The copy icon in an answer's query corner: copies the SQL, then shows a check for a moment (or says copying is blocked). */
function CopyButton({ text }) {
  const [state, setState] = useState(""); // "", "done" or "blocked"
  useEffect(() => {
    if (!state) return;
    const t = setTimeout(() => setState(""), 1600);
    return () => clearTimeout(t);
  }, [state]);
  const label = state === "done" ? "Copied" : state === "blocked" ? "Copying is blocked here" : "Copy the query";
  return (
    <button type="button" className={`ai-copy${state ? ` is-${state}` : ""}`} aria-label={label} title={label}
      onClick={() => navigator.clipboard.writeText(text).then(() => setState("done"), () => setState("blocked"))}>
      <Icon name={state === "done" ? "check" : "copy"} size={15} />
    </button>
  );
}

/**
 * The environment chip: looks like the other chips; a click opens the app's own menu (Production, Sandbox, QA) under it,
 * or above it near the window's bottom. The menu is drawn at the page's level, so it sits above everything else. Escape, a click elsewhere, scrolling or resizing
 * closes it.
 */
function EnvironmentChip({ environment, setEnvironment, disabled }) {
  const [menu, setMenu] = useState(null); // where the open menu sits (fixed), or null when closed
  const chip = useRef(null);
  const pop = useRef(null);
  useEffect(() => {
    if (!menu) return;
    const close = () => setMenu(null);
    const away = (e) => { if (!chip.current?.contains(e.target) && !pop.current?.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [menu]);
  useEffect(() => { if (disabled) setMenu(null); }, [disabled]);
  const toggle = () => {
    if (menu) return setMenu(null);
    const r = chip.current.getBoundingClientRect();
    // Above the chip when there's no room under it (the AI box pinned to the window's bottom)
    setMenu(r.bottom + 160 > window.innerHeight
      ? { left: r.left, bottom: window.innerHeight - r.top + 6, transformOrigin: "0 100%" }
      : { left: r.left, top: r.bottom + 6, transformOrigin: "0 0" });
  };
  const label = ENVIRONMENTS.find(([id]) => id === environment)?.[1] || environment;
  const pick = (id) => { setMenu(null); if (id !== environment) setEnvironment(id); };
  return (
    <>
      <button ref={chip} type="button" className="ai-chip ai-chip-pick" aria-haspopup="menu" aria-expanded={!!menu}
        disabled={disabled} title="Where the report runs" onClick={toggle}>
        <span className="ai-chip-dot" aria-hidden="true" />{label}
      </button>
      {menu && createPortal(
        <div className="kn-def-menu ai-env-menu" role="menu" style={menu} ref={pop}>
          {ENVIRONMENTS.map(([id, name]) => (
            <button key={id} type="button" role="menuitem" className={id === environment ? "on" : ""} onClick={() => pick(id)}>
              {name}
            </button>
          ))}
        </div>,
        chip.current?.closest(".rb") || document.body
      )}
    </>
  );
}
