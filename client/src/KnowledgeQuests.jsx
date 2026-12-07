import { useEffect, useState } from "react";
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
 * `onStart(task)` opens the task's item at the right place (its question, or its Confirm form).
 */
export default function KnowledgeQuests({ items, query, onStart }) {
  const stats = useQuestStats();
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
    <div className="qb">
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
          <div><dt><Icon name="target" size={15} />Known</dt><dd>{known}% confirmed</dd></div>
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
        <section className="qb-next" aria-label="Next task">
          <p className="qb-next-label">Next quest</p>
          <TaskBody task={next} big />
          <button type="button" className="btn btn-primary qb-start" onClick={() => onStart(next)}>
            {next.kind === "confirm" ? "Confirm it" : "Answer it"} <Icon name="arrow" size={16} />
          </button>
        </section>
      )}

      {sections.filter((sec) => sec.tasks.length).map((sec) => (
        <QuestSection key={sec.name} section={sec} open={!closed.has(sec.name) || !!q} onToggle={() => toggle(sec.name)}
          onStart={onStart} resetKey={`${kind}|${q}`} />
      ))}
    </div>
  );
}

/** One section of tasks (a database's tables, the glossary…): its progress, then its task cards, a few at a time. */
function QuestSection({ section, open, onToggle, onStart, resetKey }) {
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
              <li key={t.key} className="qb-task">
                <TaskBody task={t} />
                <button type="button" className="btn btn-sm qb-go" onClick={() => onStart(t)}>
                  {t.kind === "confirm" ? "Confirm" : "Answer"}
                </button>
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
