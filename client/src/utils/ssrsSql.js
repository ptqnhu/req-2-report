// Reading an SSRS report's SQL for its page: how many statements it runs (often several, building temp tables one
// after another) and the report parameters it filters on (@Event, @StartDate...). Heuristic: it reads the SQL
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

/** Where each statement starts: at a top-level keyword that can't be part of the statement before it. */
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
  return cuts;
}

/** How many statements the SQL runs, setup (SET, DECLARE) included. */
export const statementCount = (sql) => statements(sql || "").length;

/**
 * The report parameters it filters on: [{ name, start, end, condition, multi, optional }], in the order they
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
    if (declared.has(key) || found.has(key)) continue;
    const ls = text.lastIndexOf("\n", m.index) + 1;
    const le = text.indexOf("\n", m.index);
    const condition = text.slice(ls, le < 0 ? text.length : le).replace(/--.*$/, "").trim()
      .replace(/^(and|or|where|on)\s+/i, "").replace(/;$/, "");
    found.set(key, {
      name: `@${m[1]}`, start: m.index, end: m.index + m[0].length, condition,
      multi: new RegExp(String.raw`\bin\s*\(\s*@${key}\s*\)`, "i").test(code),
      optional: new RegExp(String.raw`@${key}\s+is\s+null\b`, "i").test(code),
    });
  }
  return [...found.values()];
}
