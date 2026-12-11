import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "./api.js";
import { Icon } from "./components/Icon.jsx";
import Segmented from "./components/Segmented.jsx";
import { buildTasks, useQuestStats } from "./utils/quests.js";

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const PAGE = 6; // tasks shown per section before "Show more"

/** The section a task goes in: each database's tables on their own (APM, NLS), then glossary, loan stages and the rest. */
const sectionOf = (item) => (item.section === "Tables" ? item.group.replace(/ tables$/i, "")
  : item.section === "Other" ? item.group : item.section);

/**
 * The Knowledge page's Tasks view: every open question and every item waiting for confirmation as a task to
 * complete, like quests in a game. Your level and XP at the top, the next task in the spotlight, then the rest.
 * `onStart(task)` opens the task's item at the right place (its question, or its Confirm form). Clicking a task card
 * opens a pop-up with where its item fits: its file, the stages that use it, and the tables and terms it's connected
 * to; `onOpen(id)` opens a connected item, `byId` and `stageName` name them.
 */
export default function KnowledgeQuests({ items, query, onStart, onOpen, byId, stageName }) {
  const stats = useQuestStats();
  // Each item's connections, read once when its pop-up first opens; read again after a save reloads the items
  const cache = useMemo(() => new Map(), [items]);
  // The task whose "Where it fits" pop-up is open, and the card it grows out of: { task, from }
  const [fitTask, setFitTask] = useState(null);
  const root = useRef(null);
  // Clicking a card (or Enter / Space on it) opens its pop-up; its own buttons do their own thing
  const cardProps = (t) => ({
    role: "button", tabIndex: 0, "aria-haspopup": "dialog", "aria-label": `Where ${t.item.name} fits`,
    onClick: (e) => { if (!e.target.closest("button, a")) setFitTask({ task: t, from: e.currentTarget }); },
    onKeyDown: (e) => { if (e.target === e.currentTarget && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); setFitTask({ task: t, from: e.currentTarget }); } },
  });
  const [kind, setKind] = useState("all");
  const [closed, setClosed] = useState(() => new Set()); // sections folded away
  const all = buildTasks(items);
  const q = query.trim().toLowerCase();
  const tasks = all.filter((t) => (kind === "all" || t.kind === kind)
    && (!q || [t.item.name, t.item.group, t.text, t.where, t.ask].some((s) => s && s.toLowerCase().includes(q))));

  const answers = all.filter((t) => t.kind === "answer").length;
  const confirms = all.length - answers;
  const confirmed = items.filter((i) => i.state === "confirmed").length;
  const known = Math.round((confirmed / Math.max(1, items.length)) * 100);
  const [next, ...rest] = tasks;

  // The rest of the tasks by section, in the knowledge base's order; each section's progress counts all its items
  const sections = [];
  for (const item of items) {
    const name = sectionOf(item);
    let sec = sections.find((x) => x.name === name);
    if (!sec) sections.push(sec = { name, items: [], tasks: [] });
    sec.items.push(item);
  }
  for (const t of rest) sections.find((x) => x.name === sectionOf(t.item))?.tasks.push(t);
  const toggle = (name) => setClosed((c) => { const n = new Set(c); n.has(name) ? n.delete(name) : n.add(name); return n; });

  return (
    <div className="qb" ref={root}>
      <section className="qb-player" aria-label="Your progress">
        <div className="qb-level">
          <span className="qb-badge" aria-hidden="true"><Icon name="trophy" size={22} /></span>
          <div className="qb-level-text">
            <p className="qb-rank">Level {stats.level} · {stats.rank}</p>
            <div className="qb-xpbar" role="progressbar" aria-label="XP to the next level"
              aria-valuemin={0} aria-valuemax={stats.need} aria-valuenow={stats.into}>
              <span style={{ width: `${(stats.into / stats.need) * 100}%` }} />
            </div>
            <p className="qb-xp">{stats.into} / {stats.need} XP to level {stats.level + 1}</p>
          </div>
        </div>
        <dl className="qb-stats">
          <div><dt><Icon name="spark" size={15} />Today</dt><dd>+{stats.today} XP</dd></div>
          <div><dt><Icon name="flame" size={15} />Streak</dt><dd>{plural(stats.streak, "day")}</dd></div>
          <div><dt><Icon name="check" size={15} />Done</dt><dd>{plural(stats.done, "task")}</dd></div>
          <div><dt><Icon name="target" size={15} />Known</dt><dd><a className="qb-stat-link" href="#/coverage" title="See how complete the knowledge base is">{known}% confirmed</a></dd></div>
        </dl>
      </section>

      <div className="qb-bar">
        <Segmented label="Tasks to show" value={kind} onChange={setKind}
          options={[["all", `All (${all.length})`], ["answer", `Answer (${answers})`], ["confirm", `Confirm (${confirms})`]]} />
        <p className="qb-left">{all.length ? `${plural(all.length, "task")} left in the knowledge base` : ""}</p>
      </div>

      {!all.length && (
        <div className="panel qb-empty">
          <Icon name="trophy" size={28} />
          <p><strong>Every task is done.</strong> No open questions, and everything that can be confirmed is.</p>
        </div>
      )}
      {all.length > 0 && !tasks.length && <div className="panel muted">No tasks match.</div>}

      {next && (
        <section className="qb-next qb-card" {...cardProps(next)}>
          <p className="qb-next-label">Next quest</p>
          <TaskBody task={next} big />
          <button type="button" className="btn btn-primary qb-start" onClick={() => onStart(next)}>
            {next.kind === "confirm" ? "Confirm it" : "Answer it"} <Icon name="arrow" size={16} />
          </button>
          <FitHint />
        </section>
      )}

      {sections.filter((sec) => sec.tasks.length).map((sec) => (
        <QuestSection key={sec.name} section={sec} open={!closed.has(sec.name) || !!q} onToggle={() => toggle(sec.name)}
          onStart={onStart} resetKey={`${kind}|${q}`} cardProps={cardProps} />
      ))}

      {fitTask && (
        <WhereItFits key={fitTask.task.key} task={fitTask.task} from={fitTask.from} cache={cache} items={items} byId={byId} stageName={stageName}
          onOpen={onOpen} onStart={onStart} onClose={() => setFitTask(null)}
          host={root.current?.closest(".rb") || document.body} />
      )}
    </div>
  );
}

/** One section of tasks (a database's tables, the glossary…): its progress, then its task cards, a few at a time. */
function QuestSection({ section, open, onToggle, onStart, resetKey, cardProps }) {
  const [shown, setShown] = useState(PAGE);
  useEffect(() => setShown(PAGE), [resetKey]);
  const { name, items, tasks } = section;
  const confirmed = items.filter((i) => i.state === "confirmed").length;
  const xp = tasks.reduce((n, t) => n + t.xp, 0);
  return (
    <section className={`qb-section${open ? " on" : ""}`}>
      <button type="button" className="qb-section-head" aria-expanded={open} onClick={onToggle}>
        <Icon name="down" size={16} />
        <span className="qb-section-name">{name}</span>
        <span className="qb-section-meta">{plural(tasks.length, "task")} · <b>{xp} XP</b></span>
        <span className="qb-section-progress" title={`${confirmed} of ${items.length} items confirmed`}>
          <span className="qb-minibar"><span style={{ width: `${(confirmed / Math.max(1, items.length)) * 100}%` }} /></span>
          {confirmed}/{items.length} confirmed
        </span>
      </button>
      {open && (
        <>
          <ul className="qb-list">
            {tasks.slice(0, shown).map((t) => (
              <li key={t.key} className="qb-task qb-card" {...cardProps(t)}>
                <TaskBody task={t} />
                <div className="qb-task-foot">
                  <button type="button" className="btn btn-sm qb-go" onClick={() => onStart(t)}>
                    {t.kind === "confirm" ? "Confirm" : "Answer"}
                  </button>
                  <FitHint />
                </div>
              </li>
            ))}
          </ul>
          {tasks.length > shown && (
            <button type="button" className="btn btn-sm qb-more" onClick={() => setShown((n) => n + PAGE * 2)}>
              Show {Math.min(PAGE * 2, tasks.length - shown)} more in {name}
            </button>
          )}
        </>
      )}
    </section>
  );
}

const STATE_NAME = { open: "Open questions", seen: "Seen in data", confirmed: "Confirmed" };

/** The hint at the bottom of a task card that clicking it shows where the item fits. */
const FitHint = () => <span className="qb-fit-hint" aria-hidden="true"><Icon name="layers" size={14} />Where it fits</span>;

/**
 * "Where it fits": a pop-up with the task's item's place in the knowledge base (its section, group and file, how far
 * along it is, its other questions) and what it's connected to (stages, tables, terms, gotchas). The connections come
 * from the item's detail, read the first time it opens.
 */
function WhereItFits({ task, from, cache, items, byId, stageName, onOpen, onStart, onClose, host }) {
  const [related, setRelated] = useState(() => cache.get(task.item.id)?.value ?? null);
  const [error, setError] = useState("");
  const { item } = task;
  const shade = useRef(null);
  const pop = useRef(null);
  const closing = useRef(false);

  // It grows out of the card that was clicked and shrinks back into it: the transform that lays the pop-up over the card
  const overCard = () => {
    if (!from?.isConnected) return null;
    const a = from.getBoundingClientRect(), b = pop.current.getBoundingClientRect();
    return `translate(${a.left - b.left}px, ${a.top - b.top}px) scale(${a.width / b.width}, ${a.height / b.height})`;
  };
  const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  // The pop-up's content fades in once it has mostly grown, and out before it shrinks, so the scaling never shows
  const fadeContent = (frames, opts) => [...pop.current.children].forEach((c) => c.animate(frames, opts));

  useLayoutEffect(() => {
    if (from) from.style.visibility = "hidden"; // the card becomes the pop-up
    if (!still()) {
      const t = overCard();
      shade.current.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 280, easing: "ease-out" });
      pop.current.animate(t ? [{ transform: t, borderRadius: "16px" }, { transform: "none" }]
        : [{ opacity: 0, transform: "scale(.96)" }, { opacity: 1, transform: "none" }],
      { duration: 440, easing: "cubic-bezier(.2, .9, .25, 1)" });
      fadeContent([{ opacity: 0 }, { opacity: 0, offset: .35 }, { opacity: 1 }], { duration: 440, easing: "ease-out" });
    }
    return () => { if (from) from.style.visibility = ""; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Closes: shrinks back into the card, or at once when going on to the task or another item (`then`)
  const close = (then) => {
    if (closing.current) return;
    closing.current = true;
    if (then || still()) { onClose(); then?.(); return; }
    pop.current.getAnimations({ subtree: true }).forEach((a) => a.cancel());
    const t = overCard();
    const opts = { duration: 300, easing: "cubic-bezier(.4, 0, .2, 1)", fill: "forwards" };
    shade.current.animate([{ opacity: 1 }, { opacity: 0 }], opts);
    fadeContent([{ opacity: 1 }, { opacity: 0, offset: .45 }, { opacity: 0 }], opts);
    pop.current.animate(t ? [{ transform: "none" }, { transform: t, borderRadius: "16px" }]
      : [{ opacity: 1 }, { opacity: 0, transform: "scale(.96)" }], opts).onfinish = onClose;
  };
  const setOpen = (v) => { if (!v) close(); };

  // When its content changes (the connections arrive), the pop-up eases to its new height instead of jumping.
  // offsetHeight ignores the grow transform, so this works mid-grow too.
  const lastHeight = useRef(0);
  const late = useRef(!related); // connections that arrive after it opens fade in
  useLayoutEffect(() => {
    const el = pop.current;
    const before = lastHeight.current, after = el.offsetHeight;
    lastHeight.current = after;
    if (!before || Math.abs(before - after) < 2 || closing.current || still()) return;
    el.style.overflowY = "hidden"; // no scrollbar flashing while it eases
    el.animate([{ height: `${before}px` }, { height: `${after}px` }], { duration: 360, easing: "cubic-bezier(.2, .9, .25, 1)" })
      .onfinish = () => { el.style.overflowY = ""; };
  });
  const fresh = late.current ? " qb-fit-fresh" : "";

  useEffect(() => {
    if (related) return;
    let live = true;
    let entry = cache.get(item.id);
    if (!entry) {
      entry = { promise: api.knowledgeItem(item.id).then((d) => (entry.value = d.related)) };
      cache.set(item.id, entry);
      entry.promise.catch(() => cache.delete(item.id));
    }
    entry.promise.then((r) => live && setRelated(r)).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [related, item.id, cache]);

  const others = task.kind === "answer" ? item.questions.filter((_, n) => n !== task.n) : item.questions;
  const inGroup = items.filter((i) => i.group === item.group);
  const doneInGroup = inGroup.filter((i) => i.state === "confirmed").length;
  const go = (fn) => () => close(fn); // going to another item or the task closes the pop-up first
  const chip = (id) => byId[id] && (
    <button key={id} type="button" className="kn-rel" onClick={go(() => onOpen(id))}>
      <i className={`kn-dot kn-${byId[id].state}`} />{byId[id].name}
      <span className="kn-rel-group">{byId[id].group}</span>
    </button>
  );
  const stages = item.section === "Loan stages" ? [] : (related?.stages ?? item.stages);
  const groups = related ? [
    ["Used in stages", stages.map((s) => (
      <a key={s} className="kn-rel" href={`#/stages/${s}`} onClick={() => close(() => {})}>{stageName[s] ?? s}<Icon name="arrow" /></a>
    ))],
    ["Tables it names", related.tables.map((t) => (t.id ? chip(t.id) : (
      <span key={t.name} className="kn-rel kn-rel-none" title="No table file yet"><code>{t.name}</code></span>
    )))],
    ["Terms it mentions", related.mentions.map(chip)],
    ["Mentioned by", related.mentionedBy.map(chip)],
  ].map(([name, list]) => [name, list.filter(Boolean)]).filter(([, list]) => list.length) : [];
  const SHOW = 8;

  // Escape closes the pop-up
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return createPortal(
        <div className="qb-pop-wrap" role="presentation">
        <div className="qb-pop-shade" ref={shade} onMouseDown={() => close()} />
        <div className="qb-pop" ref={pop} role="dialog" aria-modal="true" aria-label={`Where ${item.name} fits`}>
          <div className="qb-pop-head">
            <div>
              <p className="stepno">Where it fits</p>
              <h2>{item.name}</h2>
              <p className="qb-pop-task">{task.kind === "confirm" ? "Confirm it's right" : task.text}</p>
            </div>
            <button type="button" className="kn-close" aria-label="Close" autoFocus onClick={() => setOpen(false)}>×</button>
          </div>
        <div className="qb-fit-body">
          <p className="qb-fit-path">
            <span>{sectionOf(item)}</span>
            {item.group !== sectionOf(item) && <><Icon name="arrow" size={12} /><span>{item.group}</span></>}
            <Icon name="arrow" size={12} /><code>knowledge/{item.file}</code>
          </p>
          <p className="qb-fit-line">
            <i className={`kn-dot kn-${item.state}`} />{STATE_NAME[item.state]}
            {item.ask && <span className="kn-ask">Ask {item.ask}</span>}
            <span className="qb-fit-muted">· {doneInGroup}/{inGroup.length} confirmed in {item.group}</span>
          </p>
          {others.length > 0 && (
            <div className="qb-fit-block">
              <p className="kn-rel-label">{task.kind === "answer" ? "Its other questions" : "Its open questions"}</p>
              <ul className="qb-fit-qs">
                {others.slice(0, 4).map((q, n) => (
                  <li key={n}>{q.where && <code className="kn-where">{q.where}</code>}{q.text}</li>
                ))}
                {others.length > 4 && <li className="qb-fit-muted">and {others.length - 4} more</li>}
              </ul>
            </div>
          )}
          {!related && !error && <p className="qb-fit-muted">Finding what it's connected to…</p>}
          {error && <p className="error">{error}</p>}
          {related && groups.map(([name, list]) => (
            <div key={name} className={`qb-fit-block${fresh}`}>
              <p className="kn-rel-label">{name}</p>
              <div className="kn-rels">
                {list.slice(0, SHOW)}
                {list.length > SHOW && <span className="qb-fit-muted">+{list.length - SHOW} more</span>}
              </div>
            </div>
          ))}
          {related && related.gotchas.length > 0 && (
            <p className={`qb-fit-muted${fresh}`}>Named in {related.gotchas.length === 1 ? "1 gotcha" : `${related.gotchas.length} gotchas`}.</p>
          )}
          {related && !groups.length && !related.gotchas.length && (
            <p className={`qb-fit-muted${fresh}`}>Nothing else in the knowledge base is connected to it yet.</p>
          )}
        </div>
          <div className="row qb-pop-foot">
            <button type="button" className="btn btn-primary btn-sm" onClick={go(() => onStart(task))}>
              {task.kind === "confirm" ? "Confirm it" : "Answer it"}
            </button>
            <button type="button" className="btn btn-sm" onClick={go(() => onOpen(item.id))}>Open the item</button>
          </div>
        </div>
        </div>,
    host, // inside the page's .rb, where the theme's colours and type are set
  );
}

/** A task's kind, reward, item and what to do. */
function TaskBody({ task, big = false }) {
  const t = task;
  return (
    <div className="qb-body">
      <div className="qb-tags">
        <span className={`qb-kind qb-${t.kind}`}>
          <Icon name={t.kind === "confirm" ? "check" : "question"} size={13} />
          {t.kind === "confirm" ? "Confirm" : "Answer"}
        </span>
        <span className="qb-reward">+{t.xp} XP</span>
        {t.finishes && <span className="qb-bonus">Finishes the item</span>}
        {t.ask && <span className="kn-ask">Ask {t.ask}</span>}
      </div>
      <p className={big ? "qb-title qb-title-big" : "qb-title"}>
        {t.kind === "confirm" ? <>Is <b>{t.item.name}</b> right?</> : t.text}
      </p>
      <p className="qb-where">
        {t.kind === "confirm" ? "Check it with someone who knows, then confirm it." : <><b>{t.item.name}</b>{t.where && <> · <code>{t.where}</code></>}</>}
        {big && <span className="qb-file">{sectionOf(t.item)}</span>}
      </p>
    </div>
  );
}
