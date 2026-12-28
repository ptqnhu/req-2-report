// Reading an SSRS report's SQL for its page: the steps it runs (it's often several statements, building temp tables
// one after another) and the report parameters it filters on (@Event, @StartDate...). Heuristic: it reads the SQL
// as text, not with a parser, so it only names what it can see.

/**
 * The SQL with comments, strings and [bracketed names] blanked to spaces (same length, so offsets still match), and
 * each character's bracket depth: keywords are then only looked for in the code itself, at the top level.
 */
function scan(sql) {
  const out = [...sql];
  const depth = new Array(sql.length).fill(0);
  let d = 0;
  for (let i = 0; i < sql.length; i++) {
    const c = sql[i];
    const blankTo = (end) => { for (let j = i; j < end; j++) if (out[j] !== "\n") out[j] = " "; for (let j = i; j < end; j++) depth[j] = d; i = end - 1; };
    if (c === "-" && sql[i + 1] === "-") { const nl = sql.indexOf("\n", i); blankTo(nl < 0 ? sql.length : nl); continue; }
    if (c === "/" && sql[i + 1] === "*") { const e = sql.indexOf("*/", i + 2); blankTo(e < 0 ? sql.length : e + 2); continue; }
    if (c === "'") { let j = i + 1; while (j < sql.length && !(sql[j] === "'" && sql[j + 1] !== "'")) j += sql[j] === "'" ? 2 : 1; blankTo(Math.min(j + 1, sql.length)); continue; }
    if (c === "[") { const e = sql.indexOf("]", i); blankTo(e < 0 ? sql.length : e + 1); continue; }
    if (c === "(") d++;
    depth[i] = d;
    if (c === ")") d = Math.max(0, d - 1);
  }
  return { code: out.join(""), depth };
}

const START = /^(select|with|create|drop|insert|update|delete|set|declare|truncate|exec|execute|if|merge)\b/i;
const NAME = String.raw`(#{1,2}\w+|[\w.]+)`;

/** The statements, as [start, end) offsets: a new one starts at a top-level keyword that can't be part of the last. */
function statements(sql) {
  const { code, depth } = scan(sql);
  const cuts = [];
  let open = null; // { kind, hasSelect, hasSet }
  for (let i = 0; i < code.length; i++) {
    if (depth[i] !== 0) continue;
    if (code[i] === ";") { open = null; continue; }
    if (/\w/.test(code[i - 1] || "") || !/[a-z]/i.test(code[i])) continue;
    const m = START.exec(code.slice(i, i + 12));
    if (!m) continue;
    const kw = m[1].toLowerCase();
    const before = code.slice(0, i).trimEnd();
    let joins = false;
    if (kw === "select") joins = /\b(union|all|except|intersect)$/i.test(before) || before.endsWith("(")
      || (open && ["insert", "with"].includes(open.kind) && !open.hasSelect);
    if (kw === "set") joins = open?.kind === "update" && !open.hasSet;
    if (kw === "with") joins = !/^with\s+\w+\s*(\([^)]*\)\s*)?as\s*\(/i.test(code.slice(i, i + 200));
    if (joins) {
      if (open && kw === "select") open.hasSelect = true;
      if (open && kw === "set") open.hasSet = true;
      continue;
    }
    cuts.push(i);
    open = { kind: kw, hasSelect: kw === "select", hasSet: false };
  }
  return { code, depth, ranges: cuts.map((s, k) => [s, k + 1 < cuts.length ? cuts[k + 1] : sql.length]) };
}

/**
 * The comment block right above a statement (blank lines allowed, no code between), as its label: a banner like
 * "-- 1. Base population: ..." between rows of dashes reads "Base population: ...".
 */
function labelAbove(sql, start) {
  const lines = sql.slice(0, start).split("\n").slice(0, -1).reverse();
  const found = [];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    if (!l.startsWith("--")) break;
    const t = l.replace(/^-+\s*/, "").replace(/\s*-+$/, "").trim();
    if (t) found.push(t);
  }
  return found.length ? found[0].replace(/^\d+[.)]\s*/, "") : "";
}

/** What a statement does: { verb, target } or null when it is setup (SET, DECLARE) the outline leaves out. */
function actionOf(code, depth, start, end) {
  const text = code.slice(start, end);
  const kw = START.exec(text)[1].toLowerCase();
  const topInto = () => {
    const re = new RegExp(String.raw`\binto\s+${NAME}`, "gi");
    for (let m; (m = re.exec(text));) if (depth[start + m.index] === 0) return m[1];
    return null;
  };
  const after = (re) => re.exec(text)?.[1] || "";
  if (kw === "select" || kw === "with") { const into = topInto(); return into ? { verb: "build", target: into } : { verb: "return" }; }
  if (kw === "create") {
    if (/^create\s+(unique\s+)?((non)?clustered\s+)?index\b/i.test(text)) return { verb: "index", target: after(new RegExp(String.raw`\bon\s+${NAME}`, "i")) };
    return { verb: "build", target: after(new RegExp(String.raw`^create\s+table\s+${NAME}`, "i")) };
  }
  if (kw === "drop") return { verb: "drop", target: after(new RegExp(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?${NAME}`, "i")) };
  if (kw === "insert") return { verb: "add", target: after(new RegExp(String.raw`^insert\s+(?:into\s+)?${NAME}`, "i")) };
  if (kw === "update") return { verb: "update", target: after(new RegExp(String.raw`^update\s+${NAME}`, "i")) };
  if (kw === "delete" || kw === "truncate") return { verb: "remove", target: after(new RegExp(String.raw`^(?:delete\s+(?:from\s+)?|truncate\s+table\s+)${NAME}`, "i")) };
  return null;
}

const VERB = {
  build: (t) => `Builds ${t}`, add: (t) => `Adds rows to ${t}`, update: (t) => `Updates ${t}`,
  remove: (t) => `Removes rows from ${t}`, return: () => "Returns the report's rows",
};

/**
 * The steps the SQL runs, in order: [{ start, line, label, verb, target, reads, summary }]. `start` is the offset of
 * the statement, `line` the end of its first line (to select it), `label` the comment above it, `reads` the temp
 * tables it uses. Indexes on a temp table fold into the step that built it; the DROPs at the end become one step.
 * `statements` counts every statement, setup included.
 */
export function outlineOf(sql) {
  const { code, depth, ranges } = statements(sql || "");
  const steps = [];
  const drops = [];
  for (const [start, stmtEnd] of ranges) {
    const act = actionOf(code, depth, start, stmtEnd);
    const label = labelAbove(sql, start);
    if (!act) continue;
    if (act.verb === "index") continue;
    if (act.verb === "drop") { drops.push({ start, target: act.target }); continue; }
    const own = (act.target || "").toLowerCase();
    const reads = [...new Set([...code.slice(start, stmtEnd).matchAll(/#{1,2}\w+/g)].map((m) => m[0]))]
      .filter((t) => t.toLowerCase() !== own);
    const nl = sql.indexOf("\n", start);
    steps.push({ start, line: nl < 0 ? sql.length : nl, label, verb: act.verb, target: act.target || "", reads, summary: VERB[act.verb](act.target || "") });
  }
  if (drops.length) {
    const nl = sql.indexOf("\n", drops[0].start);
    const n = drops.length;
    steps.push({ start: drops[0].start, line: nl < 0 ? sql.length : nl, label: "", verb: "drop", target: "", reads: [],
      summary: `Drops the ${n === 1 ? "temp table" : `${n} temp tables`}` });
  }
  return { steps, statements: ranges.length };
}

/**
 * The report parameters it filters on: [{ name, start, end, uses, condition, multi, optional }], in the order they
 * first appear. `condition` is the line of its first use ("l.last_event_no in (@Event)"); `multi` when it's used as
 * `IN (@x)` (a multi-value parameter in SSRS); `optional` when the SQL lets it be NULL. Declared variables and
 * @@ globals are left out.
 */
export function parametersOf(sql) {
  const text = sql || "";
  const { code } = scan(text);
  const declared = new Set([...code.matchAll(/\bdeclare\s+@(\w+)/gi)].map((m) => m[1].toLowerCase()));
  const found = new Map();
  for (const m of code.matchAll(/(?<![@\w])@(\w+)/g)) {
    const key = m[1].toLowerCase();
    if (declared.has(key)) continue;
    if (!found.has(key)) {
      const ls = text.lastIndexOf("\n", m.index) + 1;
      const le = text.indexOf("\n", m.index);
      const condition = text.slice(ls, le < 0 ? text.length : le).replace(/--.*$/, "").trim()
        .replace(/^(and|or|where|on)\s+/i, "").replace(/;$/, "");
      found.set(key, { name: `@${m[1]}`, start: m.index, end: m.index + m[0].length, uses: 0, condition, multi: false, optional: false });
    }
    found.get(key).uses += 1;
  }
  for (const [key, p] of found) {
    const esc = key.replace(/[^\w]/g, "");
    p.multi = new RegExp(String.raw`\bin\s*\(\s*@${esc}\s*\)`, "i").test(code);
    p.optional = new RegExp(String.raw`@${esc}\s+is\s+null\b`, "i").test(code);
  }
  return [...found.values()];
}
