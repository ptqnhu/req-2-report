import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api } from "../api.js";
import { Icon } from "./Icon.jsx";

/** The time periods offered; "custom" asks for two dates. */
const PERIODS = [
  ["today", "Today"], ["yesterday", "Yesterday"], ["7d", "Last 7 days"], ["30d", "Last 30 days"],
  ["90d", "Last 90 days"], ["month", "This month"], ["last-month", "Last month"], ["ytd", "Year to date"],
  ["1y", "Last 12 months"], ["custom", "Custom range"],
];
const PERIOD_TEXT = {
  today: "today", yesterday: "yesterday", "7d": "the last 7 days", "30d": "the last 30 days", "90d": "the last 90 days",
  month: "this month so far", "last-month": "last month", ytd: "this year so far", "1y": "the last 12 months",
};

/** The shape of the report. */
const SHAPES = [
  ["list", "List of loans", "one row per loan"],
  ["counts", "Counts and totals", "counts and totals, no row per loan"],
  ["trend", "Trend over time", "counts over time, by day, week or month"],
];

/** Which store a loan's store means: a loan has one per role. */
const STORE_ROLES = [["originating", "Originating"], ["funding", "Funding"], ["signing", "Signing"]];
/** Which state: the one whose laws govern the loan, or where the borrower lives. */
const STATE_KINDS = [["loan", "Loan state", "loan state (the state that governs the loan)"], ["home", "Borrower's home state", "borrower's home state"]];
const US_STATES = ("AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH "
  + "OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY").split(" ");

/** The active products, from the knowledge base (APM.dbo.product_code.product_id's values): [{ id, name, meaning }]. */
const toProducts = (rows) => {
  const row = rows.find((r) => r.database === "APM" && r.table === "product_code" && r.column === "product_id");
  return (row?.values || []).filter((v) => !/^none$/i.test(v.meaning.trim()) && !/inactive/i.test(v.meaning))
    .map((v) => ({ id: v.value, name: v.meaning.split(" (")[0].trim(), meaning: v.meaning }));
};
const joinList = (xs) => (xs.length < 3 ? xs.join(" and ") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const flip = (list, x) => (list.includes(x) ? list.filter((y) => y !== x) : [...list, x]);
const short = (xs, n = 2) => (xs.length > n ? `${xs.slice(0, n).join(", ")} +${xs.length - n}` : xs.join(", "));

const NO_STORE = { role: "", by: false, only: "" };
const NO_STATE = { kind: "", by: false, only: [] };
const NO_PRODUCT = { by: false, only: [] };

/**
 * What the report should cover, picked in the AI box: the time period, the store, state and product (break down by them, or keep only some) and the report's
 * shape. `text` is the picks written as a request for the AI ("" when nothing is picked).
 */
export function useRequestPicks() {
  const [products, setProducts] = useState([]);
  const [period, setPeriod] = useState("");
  const [range, setRange] = useState({ from: "", to: "" });
  const [store, setStore] = useState(NO_STORE); // only: names or external IDs, typed
  const [state, setState] = useState(NO_STATE);
  const [product, setProduct] = useState(NO_PRODUCT); // only: product ids
  const [shape, setShape] = useState("");

  useEffect(() => {
    api.knowledgeColumns().then(({ rows }) => setProducts(toProducts(rows || []))).catch(() => {});
  }, []);

  const periodText = period === "custom"
    ? (range.from && range.to ? `from ${range.from} to ${range.to}` : "")
    : PERIOD_TEXT[period] || "";
  const storeOnly = store.only.split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
  const productNames = products.filter((x) => product.only.includes(x.id)).map((x) => x.name);
  const set = {
    time: !!periodText,
    store: !!store.role || store.by || storeOnly.length > 0,
    state: !!state.kind || state.by || state.only.length > 0,
    product: product.by || product.only.length > 0,
    shape: !!shape,
  };

  const lines = [];
  if (set.time) lines.push(`- Time period: ${periodText}.`);
  const both = (by, only, what) => [only.length && `only ${joinList(only)}`, by && `broken down by ${what}`].filter(Boolean).join(", ");
  if (set.store) {
    const role = STORE_ROLES.find(([id]) => id === store.role)?.[1].toLowerCase();
    lines.push(`- Store${role ? ` (the ${role} store)` : ""}: ${both(store.by, storeOnly, "store") || "show it"}.`);
  }
  if (set.state) {
    const kind = STATE_KINDS.find(([id]) => id === state.kind)?.[2];
    lines.push(`- State${kind ? `, by ${kind}` : ""}: ${both(state.by, state.only, "state") || "show it"}.`);
  }
  if (set.product) lines.push(`- Product: ${both(product.by, productNames, "product")}.`);
  const s = SHAPES.find(([id]) => id === shape);
  if (s) lines.push(`- Show: ${s[2]}.`);
  const text = lines.length ? ["I need a report with these requirements:", ...lines].join("\n") : "";

  // What each chip says once something is picked
  const summary = {
    time: period === "custom" ? (periodText ? `${range.from} – ${range.to}` : "") : PERIODS.find(([id]) => id === period)?.[1] || "",
    store: [STORE_ROLES.find(([id]) => id === store.role)?.[1], storeOnly.length && short(storeOnly), store.by && "by store"]
      .filter(Boolean).join(" · ") || "Store",
    state: [state.only.length ? short(state.only, 3) : STATE_KINDS.find(([id]) => id === state.kind)?.[1], state.by && "by state"]
      .filter(Boolean).join(" · ") || "State",
    product: [short(productNames, 3), product.by && "by product"].filter(Boolean).join(" · "),
    shape: s?.[1] || "",
  };

  const clear = (which) => {
    if (!which || which === "time") { setPeriod(""); setRange({ from: "", to: "" }); }
    if (!which || which === "store") setStore(NO_STORE);
    if (!which || which === "state") setState(NO_STATE);
    if (!which || which === "product") setProduct(NO_PRODUCT);
    if (!which || which === "shape") setShape("");
  };

  return {
    products, period, setPeriod, range, setRange, store, setStore, state, setState,
    product, setProduct, shape, setShape, set, summary, text, clear,
  };
}

/** A choice inside a pop-up: a pill that ticks on and off. */
function Option({ on, label, onClick, disabled, small = false, title }) {
  return (
    <button type="button" className={`rq-chip${on ? " on" : ""}${small ? " rq-chip-sm" : ""}`}
      aria-pressed={on} onClick={onClick} disabled={disabled} title={title}>
      {on && <Icon name="check" size={13} />}{label}
    </button>
  );
}

/**
 * One "+ Time" chip in the AI box's foot. Once something is picked it shows a summary and an × to clear it. A click
 * opens its pop-up: above the chip when it's in the lower half of the window (the AI box is pinned to the bottom),
 * otherwise under it. Escape, a click elsewhere or resizing closes it.
 */
function Pick({ name, active, summary, onClear, disabled, children }) {
  const [pos, setPos] = useState(null);
  const chip = useRef(null);
  const pop = useRef(null);
  useEffect(() => {
    if (!pos) return;
    const close = () => setPos(null);
    const away = (e) => { if (!chip.current?.contains(e.target) && !pop.current?.contains(e.target)) close(); };
    const esc = (e) => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away); document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", close);
    };
  }, [pos]);
  useEffect(() => { if (disabled) setPos(null); }, [disabled]);

  const toggle = () => {
    if (pos) return setPos(null);
    const r = chip.current.getBoundingClientRect();
    const left = Math.max(16, Math.min(r.left, window.innerWidth - 576));
    setPos(r.top > window.innerHeight / 2
      ? { left, bottom: window.innerHeight - r.top + 8, maxHeight: r.top - 24, transformOrigin: "0 100%" }
      : { left, top: r.bottom + 8, maxHeight: window.innerHeight - r.bottom - 24, transformOrigin: "0 0" });
  };

  return (
    <span className={`rp-pick${active ? " on" : ""}`} ref={chip}>
      <button type="button" className="ai-chip ai-chip-pick rp-open" aria-haspopup="dialog" aria-expanded={!!pos}
        onClick={toggle} disabled={disabled} title={active ? `${name}: ${summary}` : `Add ${name.toLowerCase()}`}>
        {active ? summary : <><span className="rp-plus" aria-hidden="true">+</span>{name}</>}
      </button>
      {active && (
        <button type="button" className="rp-x" onClick={onClear} disabled={disabled} aria-label={`Clear ${name.toLowerCase()}`}>×</button>
      )}
      {pos && createPortal(
        <div className="rp-pop" role="dialog" aria-label={name} style={pos} ref={pop}>
          <div className="rp-pop-head">
            <span>{name}</span>
            <button type="button" className="rp-done" onClick={() => setPos(null)}>Done</button>
          </div>
          {children}
        </div>,
        chip.current?.closest(".rb") || document.body
      )}
    </span>
  );
}

/** The pick chips for the AI box's foot, one per dimension; `picks` is useRequestPicks()'s result. */
export default function RequestPicks({ picks, disabled = false }) {
  const { products, period, setPeriod, range, setRange, store, setStore, state, setState,
    product, setProduct, shape, setShape, set, summary, clear } = picks;
  const opt = (on, label, onClick, more = {}) => <Option key={label} on={on} label={label} onClick={onClick} disabled={disabled} {...more} />;

  return (
    <>
      <Pick name="Time" active={set.time} summary={summary.time} onClear={() => clear("time")} disabled={disabled}>
        <div className="rq-chips">{PERIODS.map(([id, label]) => opt(period === id, label, () => setPeriod(period === id ? "" : id)))}</div>
        {period === "custom" && (
          <div className="rq-range">
            <label>From <input type="date" className="inp" value={range.from} max={range.to || undefined}
              onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></label>
            <label>To <input type="date" className="inp" value={range.to} min={range.from || undefined}
              onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></label>
          </div>
        )}
      </Pick>

      <Pick name="Store" active={set.store} summary={summary.store} onClear={() => clear("store")} disabled={disabled}>
        <div className="rq-chips">
          {STORE_ROLES.map(([id, label]) => opt(store.role === id, `${label} store`,
            () => setStore((x) => ({ ...x, role: x.role === id ? "" : id }))))}
          <span className="rq-gap" aria-hidden="true" />
          {opt(store.by, "Break down by store", () => setStore((x) => ({ ...x, by: !x.by })))}
        </div>
        <input className="inp rq-only" value={store.only} onChange={(e) => setStore((x) => ({ ...x, only: e.target.value }))}
          disabled={disabled} placeholder="Only these stores: names or external IDs, separated by commas (optional)"
          aria-label="Only these stores" />
      </Pick>

      <Pick name="State" active={set.state} summary={summary.state} onClear={() => clear("state")} disabled={disabled}>
        <div className="rq-chips">
          {STATE_KINDS.map(([id, label]) => opt(state.kind === id, label, () => setState((x) => ({ ...x, kind: x.kind === id ? "" : id }))))}
          <span className="rq-gap" aria-hidden="true" />
          {opt(state.by, "Break down by state", () => setState((x) => ({ ...x, by: !x.by })))}
        </div>
        <div className="rq-sub">
          <span className="rq-sub-label">
            {state.only.length ? `Only ${joinList(state.only)}` : "Every state, or pick the ones to keep"}
            {state.only.length > 0 && (
              <button type="button" className="rq-link" onClick={() => setState((x) => ({ ...x, only: [] }))} disabled={disabled}>Clear</button>
            )}
          </span>
          <div className="rq-chips rq-states">
            {US_STATES.map((c) => opt(state.only.includes(c), c, () => setState((x) => ({ ...x, only: flip(x.only, c) })), { small: true }))}
          </div>
        </div>
      </Pick>

      {products.length > 0 && (
        <Pick name="Product" active={set.product} summary={summary.product} onClear={() => clear("product")} disabled={disabled}>
          <div className="rq-chips">
            {products.map((x) => opt(product.only.includes(x.id), x.name,
              () => setProduct((p) => ({ ...p, only: flip(p.only, x.id) })), { title: x.meaning }))}
            <span className="rq-gap" aria-hidden="true" />
            {opt(product.by, "Break down by product", () => setProduct((p) => ({ ...p, by: !p.by })))}
          </div>
        </Pick>
      )}

      <Pick name="Show" active={set.shape} summary={summary.shape} onClear={() => clear("shape")} disabled={disabled}>
        <div className="rq-chips">{SHAPES.map(([id, label]) => opt(shape === id, label, () => setShape(shape === id ? "" : id)))}</div>
      </Pick>
    </>
  );
}
