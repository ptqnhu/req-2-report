import { useEffect, useState } from "react";

/**
 * The knowledge base as a game: every open question and every item waiting for confirmation is a task worth XP.
 * Progress (XP, tasks done, the days you played) is kept in this browser only; the knowledge files don't change.
 */

/** What each kind of task is worth. Finishing an item's last question earns a bonus on top. */
export const XP = { answer: 10, finish: 15, confirm: 25 };

/** A title for each level, from the first; the last one repeats. */
const RANKS = ["Rookie", "Data scout", "Fact finder", "Detail hunter", "Knowledge keeper", "Loan sage", "Oracle"];

/** Each level takes a little more than the last: 100 XP, then 150, 200… */
const toNext = (level) => 100 + 50 * (level - 1);

/** { level, rank, into (XP into this level), need (XP this level takes) } for a total of `xp`. */
export function levelOf(xp) {
  let level = 1, left = xp;
  while (left >= toNext(level)) { left -= toNext(level); level += 1; }
  return { level, rank: RANKS[Math.min(level - 1, RANKS.length - 1)], into: left, need: toNext(level) };
}

const KEY = "req-2-report.quests";
const CHANGED = "rb:quests";
const EMPTY = { xp: 0, done: 0, log: [] }; // log: [{ d: "2026-12-07", xp }], one entry per day played
const today = () => new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local time

function read() {
  try { return { ...EMPTY, ...JSON.parse(localStorage.getItem(KEY)) }; } catch { return { ...EMPTY }; }
}

/**
 * Adds the XP for what was just done ({ answered, finished, confirmed }: how many questions were answered, items
 * finished and items confirmed) and returns { gained, tasks, before, after } (levels as levelOf gives them), or
 * null when nothing was done.
 */
export function award({ answered = 0, finished = 0, confirmed = 0 }) {
  const gained = answered * XP.answer + finished * XP.finish + confirmed * XP.confirm;
  if (gained <= 0) return null;
  const s = read();
  const before = levelOf(s.xp);
  const d = today();
  const log = s.log.filter((e) => e.d !== d);
  log.push({ d, xp: (s.log.find((e) => e.d === d)?.xp || 0) + gained });
  const next = { xp: s.xp + gained, done: s.done + answered + confirmed, log: log.slice(-90) };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
  window.dispatchEvent(new Event(CHANGED));
  return { gained, tasks: answered + confirmed, before, after: levelOf(next.xp) };
}

/** Days in a row with at least one task done, up to today (or yesterday, so the streak survives until you play). */
function streakOf(log) {
  const days = new Set(log.map((e) => e.d));
  const day = new Date();
  if (!days.has(today())) day.setDate(day.getDate() - 1);
  let n = 0;
  while (days.has(day.toLocaleDateString("en-CA"))) { n += 1; day.setDate(day.getDate() - 1); }
  return n;
}

/** The player's progress, kept up to date: { xp, done, today (XP today), streak, ...levelOf(xp) }. */
export function useQuestStats() {
  const [s, setS] = useState(read);
  useEffect(() => {
    const sync = () => setS(read());
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => { window.removeEventListener(CHANGED, sync); window.removeEventListener("storage", sync); };
  }, []);
  return { xp: s.xp, done: s.done, today: s.log.find((e) => e.d === today())?.xp || 0, streak: streakOf(s.log), ...levelOf(s.xp) };
}

/**
 * Every task in the knowledge base, quickest wins first: questions that finish their item, then confirmations, then
 * the rest by how few questions their item has left. Only YAML items can be confirmed (gotchas.md can't).
 */
export function buildTasks(items) {
  const tasks = [];
  for (const item of items) {
    item.questions.forEach((q, n) => tasks.push({
      key: `${item.id}#${n}`, kind: "answer", item, n, text: q.text, where: q.where, ask: q.ask,
      finishes: item.questions.length === 1, xp: XP.answer + (item.questions.length === 1 ? XP.finish : 0),
    }));
    if (item.state === "seen" && !/\.md$/i.test(item.file)) {
      tasks.push({ key: `${item.id}#confirm`, kind: "confirm", item, ask: item.ask, xp: XP.confirm });
    }
  }
  const rank = (t) => (t.finishes ? 0 : t.kind === "confirm" ? 1 : 2);
  return tasks.sort((a, b) => rank(a) - rank(b) || a.item.questions.length - b.item.questions.length);
}

/**
 * What changed between two loads of the knowledge base, as `award` takes it: questions that went away were answered,
 * items that went from open to seen were finished, and items that became confirmed were confirmed.
 */
export function progressBetween(before, after) {
  const was = new Map(before.map((i) => [i.id, i]));
  let answered = 0, finished = 0, confirmed = 0;
  const qs = (list) => list.reduce((n, i) => n + i.questions.length, 0);
  answered = Math.max(0, qs(before) - qs(after));
  for (const i of after) {
    const old = was.get(i.id);
    if (!old) continue;
    if (old.state === "open" && i.state !== "open") finished += 1;
    if (old.state !== "confirmed" && i.state === "confirmed") confirmed += 1;
  }
  return { answered, finished, confirmed };
}
