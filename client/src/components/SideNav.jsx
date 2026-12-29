import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import Logo from "./Logo.jsx";
import { Icon } from "./Icon.jsx";
import UserBadge from "./UserBadge.jsx";
import { applyTheme, loadTheme, THEMES, THEME_ICON, THEME_LABEL, THEME_MODE, THEME_NAME } from "../theme.js";
import { reducedMotion } from "../utils/motion.js";

/** The main menu, in groups: [heading, [[id, link, label, icon], …]]. `id` matches what SideNav's `current` gets. */
const GROUPS = [
  ["Create", [
    ["build", "#/build", "Home", "home"],
    ["templates", "#/templates", "Templates", "layers"],
  ]],
  ["Knowledge", [
    ["knowledge", "#/knowledge", "Business Terms", "book"],
    ["coverage", "#/coverage", "Coverage", "target"],
  ]],
];

/** Every page in the menu, in order (the top bar's search goes through these). */
export const MENU = GROUPS.flatMap(([, links]) => links);

/** The menu group a page sits in ("Create", "Knowledge"), for the top bar's breadcrumb. */
export const GROUP_OF = Object.fromEntries(GROUPS.flatMap(([heading, links]) => links.map(([id]) => [id, heading])));

/**
 * The menu on the left of every page: a glass panel with the app's card (logo, name) and a button to minimize it at
 * the top, then the report tools in groups, and at the bottom the light/dark switch and the signed-in
 * person. The page you're on sits on a frosted pill with an aqua icon. Minimized, only the icons show; click the logo
 * to expand it again.
 * `current` is the page on show ("build", "templates", "knowledge" or "coverage").
 */
export default function SideNav({ current }) {
  const here = (on) => (on ? { className: "side-link current", "aria-current": "page" } : { className: "side-link" });
  const [mini, setMini] = useState(loadMini);
  const toggle = () => setMini((m) => { saveMini(!m); return !m; });
  // Light mode (Coast) or dark mode (Cosmos)
  const [theme, setTheme] = useState(loadTheme);
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  // The new look fades in over the old one (a view transition, where the browser has them), while the switch moves
  const pickTheme = (t) => {
    if (t === theme) return;
    const swap = () => flushSync(() => { applyTheme(t, { save: true }); setTheme(t); });
    if (!document.startViewTransition || reducedMotion()) return swap();
    const root = document.documentElement;
    root.classList.add("theme-moving");
    const move = document.startViewTransition(swap);
    const done = () => root.classList.remove("theme-moving");
    move.finished.then(done, done);
  };
  // Minimized, only the icons show, so each link's name is its tooltip
  const tip = (label) => (mini ? { title: label, "aria-label": label } : {});
  // The light/dark switch's raised half moves like the menu's pill: it stretches over both halves, then settles
  const segRef = useRef(null);
  useLayoutEffect(() => {
    const seg = segRef.current;
    const place = (animate) => {
      const on = seg.querySelector("button[aria-pressed=true]");
      const next = on ? { x: on.offsetLeft, y: on.offsetTop, w: on.offsetWidth, h: on.offsetHeight } : null;
      const prev = lastThumb;
      lastThumb = next;
      seg.classList.toggle("has-thumb", !!next);
      if (!next) return;
      seg.style.setProperty("--thumb-x", `${next.x}px`);
      seg.style.setProperty("--thumb-y", `${next.y}px`);
      seg.style.setProperty("--thumb-w", `${next.w}px`);
      seg.style.setProperty("--thumb-h", `${next.h}px`);
      if (animate && prev && prev.x !== next.x && !reducedMotion()) {
        stretchAndSettle(seg.querySelector(".theme-thumb"), prev, next, 350); // a short move, so a shorter time
      }
    };
    place(true);
    // Minimizing and expanding change its width: follow without animating
    const sizes = new ResizeObserver(() => place(false));
    sizes.observe(seg);
    return () => sizes.disconnect();
  }, [theme]);
  // One aqua splash pill sits behind the page you're on and stretches then settles onto the next one when you move
  const navRef = useRef(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    const place = (animate) => {
      const link = nav.querySelector(".side-link.current");
      nav.classList.toggle("has-pill", !!link);
      const next = link ? { x: link.offsetLeft, y: link.offsetTop, w: link.offsetWidth, h: link.offsetHeight } : null;
      const prev = lastPill;
      lastPill = next;
      if (!next) return;
      nav.style.setProperty("--pill-x", `${next.x}px`);
      nav.style.setProperty("--pill-y", `${next.y}px`);
      nav.style.setProperty("--pill-w", `${next.w}px`);
      nav.style.setProperty("--pill-h", `${next.h}px`);
      // Animate only a move between links, so the pill doesn't fly in on load
      if (animate && prev && (prev.x !== next.x || prev.y !== next.y) && !reducedMotion()) {
        stretchAndSettle(nav.querySelector(".side-pill"), prev, next);
      }
    };
    place(true);
    const onResize = () => place(false);
    window.addEventListener("resize", onResize);
    // The names slide open and closed after a resize, so keep the pill on its link while any link changes size
    const sizes = new ResizeObserver(onResize);
    nav.querySelectorAll(".side-link").forEach((link) => sizes.observe(link));
    return () => { window.removeEventListener("resize", onResize); sizes.disconnect(); };
  }, [current]);
  return (
    <aside className={`side-nav no-print${mini ? " mini" : ""}`}>
      <div className="side-head">
        <button type="button" className="side-brand" onClick={mini ? toggle : undefined} tabIndex={mini ? 0 : -1}
          aria-expanded={mini ? false : undefined} title={mini ? "Expand the menu" : undefined}>
          <span className="side-logo"><Logo size={24} /></span>
          <span className="side-label side-brand-text">
            <span className="side-brand-name">LoanMart Insights</span>
          </span>
        </button>
        <button type="button" className="side-collapse" onClick={toggle} aria-expanded={!mini} title="Minimize the menu"
          tabIndex={mini ? -1 : 0}>
          <Icon name="chevron" size={18} />
        </button>
      </div>
      <nav aria-label="Main menu" ref={navRef}>
        <span className="side-pill" aria-hidden="true" />
        {GROUPS.map(([heading, links]) => (
          <div key={heading} className="side-section">
            <p className="side-group">{heading}</p>
            {links.map(([id, href, label, icon]) => (
              <a key={id} href={href} {...here(current === id)} {...tip(label)}>
                <Icon name={icon} size={20} /><span className="side-label">{label}</span>
              </a>
            ))}
          </div>
        ))}
      </nav>
      <div className="side-foot">
        {/* Open menu: both looks side by side, the one on show pressed. Minimized or in the narrow strip there's only
            room for one icon, which switches to the other look */}
        <div className="theme-pick">
        <div className="theme-seg" role="group" aria-label="Look" ref={segRef}>
          <span className="theme-thumb" aria-hidden="true" />
          {THEMES.map((t) => (
            <button key={t} type="button" aria-pressed={t === theme} onClick={() => pickTheme(t)}
              title={`${THEME_NAME[t]} (${THEME_MODE[t]})`}>
              <Icon name={THEME_ICON[t]} size={16} />{THEME_LABEL[t]}
            </button>
          ))}
        </div>
        <button type="button" className="theme-switch" onClick={() => pickTheme(nextTheme)}
          title={`Switch to ${THEME_NAME[nextTheme]} (${THEME_MODE[nextTheme]})`} aria-label={`Switch to ${THEME_NAME[nextTheme]} (${THEME_MODE[nextTheme]})`}>
          <Icon name={THEME_ICON[nextTheme]} size={18} />
        </button>
        </div>
        <UserBadge mini={mini} />
      </div>
    </aside>
  );
}

/** Where the pill sat last ({ x, y, w, h }), kept outside the component so it still animates if the menu remounts. */
let lastPill = null;
/** Where the light/dark switch's raised half sat last, the same way. */
let lastThumb = null;

/**
 * Moves the pill (or the light/dark switch's raised half) from `a` to `b`: it stretches along the move until it spans both links, keeping its width across,
 * then the trailing edge catches up and it eases to rest on the new link, never passing it.
 * Vertical moves stretch its height; sideways moves (the narrow-screen menu) stretch its width.
 */
function stretchAndSettle(pill, a, b, duration = 460) {
  if (!pill) return;
  const vertical = a.y !== b.y;
  // On wide screens the pill spans the menu's width (CSS left/right), so it only moves down; keep x at 0 there
  const fullWidth = getComputedStyle(pill).right !== "auto";
  const pos = (r) => (vertical ? r.y : r.x);
  const len = (r) => (vertical ? r.h : r.w);
  const frame = (p, size) => {
    const x = vertical ? (fullWidth ? 0 : b.x) : p;
    const y = vertical ? p : b.y;
    return { transform: `translate(${x}px, ${y}px)`, [vertical ? "height" : "width"]: `${size}px` };
  };
  const start = Math.min(pos(a), pos(b));
  const span = Math.max(pos(a) + len(a), pos(b) + len(b)) - start;
  pill.animate([
    { ...frame(pos(a), len(a)), easing: "cubic-bezier(.5, 0, .3, 1)" },
    // 1. stretch: spanning both links, at its full width across
    { offset: 0.42, ...frame(start, span), easing: "cubic-bezier(.2, 0, 0, 1)" },
    // 2. settle onto the new link, no overshoot
    frame(pos(b), len(b)),
  ], { duration });
}

/** Whether the menu is minimized, kept in this browser. */
const MINI_KEY = "req-2-report.menuMinimized";
function loadMini() {
  try { return localStorage.getItem(MINI_KEY) === "1"; } catch { return false; }
}
function saveMini(on) {
  try { localStorage.setItem(MINI_KEY, on ? "1" : "0"); } catch { /* storage unavailable */ }
}
