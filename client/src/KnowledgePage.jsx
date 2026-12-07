import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "./api.js";
import TopBar from "./components/TopBar.jsx";
import { Icon } from "./components/Icon.jsx";
import Segmented from "./components/Segmented.jsx";
import KnowledgeItem from "./KnowledgeItem.jsx";
import KnowledgeColumns from "./KnowledgeColumns.jsx";
import KnowledgeQuests from "./KnowledgeQuests.jsx";
import { award, progressBetween } from "./utils/quests.js";
import Greeting from "./components/Greeting.jsx";

const STATES = [
  ["open", "Open questions", "Has something we don't know yet"],
  ["seen", "Seen in data", "Filled in, but nobody has confirmed it"],
  ["confirmed", "Confirmed", "Checked by someone who knows"],
];
const STATE_NAME = Object.fromEntries(STATES.map(([id, name]) => [id, name]));
const TILE_LABEL = { open: "items with questions", seen: "seen in data", confirmed: "confirmed" };
const NO_TEAM = "No team named yet";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Everything in the knowledge base (#/knowledge): each glossary term, table file, loan stage and the joins and
 * gotchas files, whether it's confirmed, only seen in data, or still has open questions. Grouped by file, or by the
 * team who can answer the questions (`ask:` in the files). Clicking an item opens it in a side panel to read, edit and
 * refine with the AI; "#/knowledge/<id>" opens one directly. The Tasks view (the default) turns every open question
 * and every item waiting for confirmation into a task worth XP, and a save that completes tasks shows the reward.
 */
export default function KnowledgePage() {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [view, setView] = useState("tasks");
  const [show, setShow] = useState("all");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(() => new Set());
  const [saves, setSaves] = useState(0); // counts saves, so the Columns view reads the files again
  const fromHash = () => decodeURIComponent(location.hash.split("/").slice(2).join("/")) || null;
  const [selected, setSelected] = useState(fromHash);
  // A link to another item ("#/knowledge/<id>") while the page is open
  useEffect(() => {
    const onHash = () => { if (location.hash.startsWith("#/knowledge")) setSelected(fromHash()); };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  // A save from the item panel: the knowledge base before it, to see what the save completed once it's read again
  const pending = useRef(null);
  const [reward, setReward] = useState(null);
  const [startAt, setStartAt] = useState(null); // where a task opens its item: { action: "answer", n } or { action: "confirm" }
  const load = () => api.knowledge().then((d) => {
    if (pending.current) {
      const r = award(progressBetween(pending.current, d.items));
      pending.current = null;
      if (r) setReward({ ...r, at: Date.now() });
    }
    setData(d);
  }).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  // The open item is in the address, so it can be linked to; replaceState, so the page doesn't jump to the top
  const select = (id, at = null) => {
    setStartAt(at);
    setSelected(id);
    history.replaceState(null, "", id ? `#/knowledge/${encodeURIComponent(id)}` : "#/knowledge");
  };

  const stageName = useMemo(() => Object.fromEntries((data?.stages || []).map((s) => [s.id, s.name])), [data]);
  const byId = useMemo(() => Object.fromEntries((data?.items || []).map((i) => [i.id, i])), [data]);
  const items = data?.items || [];
  const counts = Object.fromEntries(STATES.map(([id]) => [id, items.filter((i) => i.state === id).length]));
  const questionCount = items.reduce((n, i) => n + i.questions.length, 0);

  const q = query.trim().toLowerCase();
  const matches = (i) => !q || [i.name, i.group, i.file, ...i.questions.map((x) => `${x.where} ${x.text} ${x.ask}`)]
    .some((s) => s.toLowerCase().includes(q));
  const shown = items.filter((i) => (show === "all" || i.state === show) && matches(i));

  const toggle = (key) => setOpen((s) => { const n = new Set(s); n.has(key) ? n.delete(key) : n.add(key); return n; });

  return (
    <div className="rb">
      <div className="rb-shell">
        <TopBar>
          <a className="btn btn-sm rail-cta" href="#/build"><Icon name="file" size={15} />Create SSRS report</a>
        </TopBar>
        <Greeting />

        <main className="rb-main">
          <div className="page-head">
            <p className="stepno">Knowledge</p>
            <h1>What we know, and what we still need to find out</h1>
            <p className="help">
              Everything in <code>knowledge/</code>. Click an item to see its definition and everything related to
              it, answer its questions, and edit or refine it with AI. Mark it <code>confirmed: true</code> (with{" "}
              <code>confirmed_by:</code>) once someone who knows has checked it, and add <code>ask: &lt;team&gt;</code>{" "}
              to say who can answer its questions.
            </p>
          </div>

          {!data && !error && <div className="panel muted">Loading the knowledge base…</div>}
          {error && <div className="panel"><p className="error">{error}</p></div>}

          {data && items.length === 0 && (
            <div className="panel"><p>The knowledge base is empty. Get a copy of <code>knowledge/</code> from the team, then reload.</p></div>
          )}

          {items.length > 0 && (
            <>
              {view !== "tasks" && <div className="panel kn-summary">
                <div className="kn-tiles">
                  <div className="kn-tile">
                    <span className="kn-tile-num">{questionCount}</span>
                    <span className="kn-tile-label">open questions</span>
                  </div>
                  {STATES.map(([id, name, help]) => (
                    <button key={id} type="button" className={`kn-tile kn-tile-btn${show === id ? " on" : ""}`}
                      aria-pressed={show === id} title={help} onClick={() => setShow(show === id ? "all" : id)}>
                      <span className="kn-tile-num"><i className={`kn-dot kn-${id}`} />{counts[id]}</span>
                      <span className="kn-tile-label">{TILE_LABEL[id]}</span>
                    </button>
                  ))}
                </div>
                <StateBar counts={counts} total={items.length} />
                <p className="muted kn-summary-note">
                  {plural(items.length, "item")}: glossary terms, table files, loan stages, joins and gotchas
                </p>
              </div>}

              <div className="kn-controls">
                <Segmented label="Group by" value={view} onChange={setView}
                  options={[["tasks", "Tasks"], ["file", "By file"], ["team", "By team to ask"], ["columns", "Columns"]]} />
                {view === "file" && (
                  <Segmented label="Show" value={show} onChange={setShow}
                    options={[["all", "All"], ...STATES.map(([id, name]) => [id, name])]} />
                )}
                <label className="kn-search">
                  <Icon name="search" />
                  <input type="search" value={query}
                    placeholder={view === "columns" ? "Search columns, types, definitions…" : view === "tasks" ? "Search tasks, items, teams…" : "Search terms, tables, questions…"}
                    onChange={(e) => setQuery(e.target.value)} aria-label="Search the knowledge base" />
                </label>
              </div>

              {view === "tasks" && (
                <KnowledgeQuests items={items} query={query} byId={byId} stageName={stageName} onOpen={select}
                  onStart={(t) => select(t.item.id, t.kind === "confirm" ? { action: "confirm" } : { action: "answer", n: t.n })} />
              )}
              {view === "file" && <ByFile items={shown} open={open} toggle={toggle} searching={!!q} stageName={stageName} onOpen={select} />}
              {view === "team" && <ByTeam items={items.filter(matches)} open={open} toggle={toggle} searching={!!q} stageName={stageName} onOpen={select} />}
              {view === "columns" && <KnowledgeColumns query={query} reload={saves} />}
            </>
          )}

          {selected && data && (
            <KnowledgeItem key={selected} id={selected} byId={byId} stageName={stageName} onOpen={select} startAt={startAt}
              onClose={() => select(null)}
              onSaved={(id) => { pending.current = items; load(); setSaves((n) => n + 1); setSelected(null); setTimeout(() => select(id), 0); }} />
          )}
          {reward && <RewardToast key={reward.at} reward={reward} onDone={() => setReward(null)} />}
        </main>
      </div>
    </div>
  );
}

/** The reward after a save completes tasks: the XP gained, and a level-up when there is one. */
function RewardToast({ reward, onDone }) {
  useEffect(() => {
    const t = setTimeout(onDone, reward.after.level > reward.before.level ? 4200 : 3200);
    return () => clearTimeout(t);
  }, []);
  const up = reward.after.level > reward.before.level;
  return (
    <div className={`qb-toast${up ? " up" : ""}`} role="status">
      <span className="qb-toast-xp">+{reward.gained} XP</span>
      <span className="qb-toast-text">
        {up ? <>Level up! You're now level {reward.after.level}, <b>{reward.after.rank}</b></>
          : reward.tasks ? `${plural(reward.tasks, "task")} done. Nice work.` : "Item finished. Nice work."}
      </span>
      <span className="qb-burst" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} style={{ "--i": i }} />)}</span>
    </div>
  );
}

/** A stacked bar of confirmed / seen / open. */
function StateBar({ counts, total }) {
  return (
    <span className="kn-bar" aria-hidden="true">
      {["confirmed", "seen", "open"].map((id) => (
        counts[id] > 0 && <span key={id} className={`kn-${id}`} style={{ width: `${(counts[id] / total) * 100}%` }} />
      ))}
    </span>
  );
}

/** Items grouped by the file or topic they come from, sections in the server's order. */
function ByFile({ items, open, toggle, searching, stageName, onOpen }) {
  const groups = [];
  for (const i of items) {
    const g = groups.find((x) => x.name === i.group);
    g ? g.items.push(i) : groups.push({ name: i.group, section: i.section, items: [i] });
  }
  if (!groups.length) return <div className="panel muted">Nothing matches.</div>;
  return (
    <div className="panel kn-groups">
      {groups.map((g) => {
        const key = `file:${g.name}`;
        const isOpen = searching || open.has(key);
        const counts = Object.fromEntries(STATES.map(([id]) => [id, g.items.filter((i) => i.state === id).length]));
        const qs = g.items.reduce((n, i) => n + i.questions.length, 0);
        return (
          <section key={key} className={`kn-group${isOpen ? " on" : ""}`}>
            <button type="button" className="kn-group-row" aria-expanded={isOpen} onClick={() => toggle(key)}>
              <span className="kn-group-name">
                {g.name}
                {g.section !== g.name && g.section !== "Other" && <span className="kn-group-kind">{g.section}</span>}
              </span>
              <StateBar counts={counts} total={g.items.length} />
              <span className="kn-group-count">{counts.confirmed}/{g.items.length} confirmed</span>
              <span className="kn-group-q">{qs ? plural(qs, "question") : "No questions"}</span>
            </button>
            {isOpen && (
              <ul className="kn-items">
                {g.items.map((i) => <Item key={i.id} item={i} stageName={stageName} onOpen={onOpen} />)}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}

/** One item in a list: its state, the stages that use it, and how many questions it has. Click it for everything. */
function Item({ item, stageName, onOpen }) {
  const note = item.state === "open" ? plural(item.questions.length, "question")
    : item.state === "confirmed" ? (item.confirmedBy ? `Confirmed by ${item.confirmedBy}` : "Confirmed")
    : "Seen in data";
  return (
    <li className="kn-item">
      <div className="kn-item-head">
        <button type="button" className="kn-item-open" onClick={() => onOpen(item.id)}>
          <i className={`kn-dot kn-${item.state}`} title={STATE_NAME[item.state]} />
          <span className="kn-item-name">{item.name}</span>
          <span className={`kn-item-note kn-${item.state}`}>{note}</span>
        </button>
        {item.ask && <span className="kn-ask">Ask {item.ask}</span>}
        {item.stages.length > 0 && item.section !== "Loan stages" && (
          <span className="kn-stages">
            {item.stages.map((id) => <a key={id} className="kn-chip" href={`#/stages/${id}`}>{stageName[id] ?? id}</a>)}
          </span>
        )}
        <span className="kn-file">{item.file}</span>
      </div>
    </li>
  );
}

/** Every open question, grouped by the team named to answer it. */
function ByTeam({ items, open, toggle, searching, stageName, onOpen }) {
  const teams = new Map();
  for (const i of items) {
    for (const x of i.questions) {
      const team = x.ask || NO_TEAM;
      if (!teams.has(team)) teams.set(team, []);
      teams.get(team).push({ ...x, item: i });
    }
  }
  const names = [...teams.keys()].sort((a, b) => (a === NO_TEAM) - (b === NO_TEAM) || a.localeCompare(b));
  if (!names.length) return <div className="panel muted">No open questions match.</div>;
  return (
    <div className="panel kn-groups">
      {names.length === 1 && names[0] === NO_TEAM && (
        <p className="notice kn-team-tip">
          No questions name a team yet. Add <code>ask: Legal</code> (or any team) to an item in its file, or
          <code>{" - { question: ..., ask: Legal }"}</code> to one entry of a <code>todo:</code> list.
        </p>
      )}
      {names.map((team) => {
        const key = `team:${team}`;
        const isOpen = searching || open.has(key) || names.length === 1;
        const qs = teams.get(team);
        return (
          <section key={key} className={`kn-group${isOpen ? " on" : ""}`}>
            <button type="button" className="kn-group-row kn-team-row" aria-expanded={isOpen} onClick={() => toggle(key)}>
              <span className="kn-group-name">{team}</span>
              <span className="kn-group-q">{plural(qs.length, "question")}</span>
            </button>
            {isOpen && (
              <ul className="kn-questions kn-team-questions">
                {qs.map((x, n) => (
                  <li key={n}>
                    <span className="kn-q-item">
                      <button type="button" className="kn-link" onClick={() => onOpen(x.item.id)}>{x.item.name}</button>
                      <span className="kn-file">{x.item.group}</span>
                    </span>
                    {x.where && <code className="kn-where">{x.where}</code>}
                    <span>{x.text}</span>
                    {x.item.stages.length > 0 && x.item.section !== "Loan stages" && (
                      <span className="kn-stages">
                        {x.item.stages.map((id) => <a key={id} className="kn-chip" href={`#/stages/${id}`}>{stageName[id] ?? id}</a>)}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
