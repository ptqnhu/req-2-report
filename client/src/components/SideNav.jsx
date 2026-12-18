import { useLayoutEffect, useRef, useState } from "react";
import Logo from "./Logo.jsx";
import { Icon } from "./Icon.jsx";
import UserBadge from "./UserBadge.jsx";
import { applyTheme, loadTheme, THEMES, THEME_ICON, THEME_MODE, THEME_NAME } from "../theme.js";

/** The main menu, in groups: [heading, [[id, link, label, icon], …]]. `id` matches what SideNav's `current` gets. */
const GROUPS = [
  ["Reports", [
    ["build", "#/build", "SSRS Report", "file"],
    ["templates", "#/templates", "Templates", "layers"],
  ]],
  ["Reference", [
    ["knowledge", "#/knowledge", "Business Terms", "book"],
    ["coverage", "#/coverage", "Coverage", "target"],
  ]],
];

/** Every page in the menu, in order (the top bar's search goes through these). */
export const MENU = GROUPS.flatMap(([, links]) => links);

/**
 * The menu on the left of every page: a white panel with the app's logo and a button to minimize it at the top,
 * then the report tools in groups, and the signed-in person at the bottom. Minimized, only the icons show; click the
 * logo to expand it again.
 * `current` is the page on show ("build", "templates", "knowledge" or "coverage").
 */
export default function SideNav({ current }) {
  const here = (on) => (on ? { className: "side-link current", "aria-current": "page" } : { className: "side-link" });
  const [mini, setMini] = useState(() => loadFlag(MINI_KEY));
  const toggle = () => setMini((m) => { saveFlag(MINI_KEY, !m); return !m; });
  // Light mode (Coast) or dark mode (Cosmos)
  const [theme, setTheme] = useState(loadTheme);
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
  const switchTheme = () => { applyTheme(nextTheme, { save: true }); setTheme(nextTheme); };
  // Minimized, only the icons show, so each link's name is its tooltip
  const tip = (label) => (mini ? { title: label, "aria-label": label } : {});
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
          <Logo size={28} /><span className="side-label">LoanMart Insights</span>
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
        <button type="button" className="theme-switch" onClick={switchTheme}
          title={`Switch to ${THEME_NAME[nextTheme]} (${THEME_MODE[nextTheme]})`} aria-label={`Switch to ${THEME_NAME[nextTheme]} (${THEME_MODE[nextTheme]})`}>
          <Icon name={THEME_ICON[nextTheme]} size={18} />
          <span className="side-label">{THEME_NAME[nextTheme]}</span>
        </button>
        <UserBadge mini={mini} />
      </div>
    </aside>
  );
}

/** Where the pill sat last ({ x, y, w, h }), kept outside the component so it still animates if the menu remounts. */
let lastPill = null;

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/**
 * Moves the pill from `a` to `b` like the Segmented thumb: it stretches along the move until it spans both links
 * (thinner across), then the trailing edge catches up and it eases to rest on the new link, never passing it.
 * Vertical moves stretch its height; sideways moves (the narrow-screen menu) stretch its width.
 */
function stretchAndSettle(pill, a, b) {
  if (!pill) return;
  const vertical = a.y !== b.y;
  // On wide screens the pill spans the menu's width (CSS left/right), so it only moves down; keep x at 0 there
  const fullWidth = getComputedStyle(pill).right !== "auto";
  const pos = (r) => (vertical ? r.y : r.x);
  const len = (r) => (vertical ? r.h : r.w);
  const frame = (p, size, squash = 1) => {
    const x = vertical ? (fullWidth ? 0 : b.x) : p;
    const y = vertical ? p : b.y;
    return {
      transform: `translate(${x}px, ${y}px) scale(${vertical ? squash : 1}, ${vertical ? 1 : squash})`,
      [vertical ? "height" : "width"]: `${size}px`,
    };
  };
  const start = Math.min(pos(a), pos(b));
  const span = Math.max(pos(a) + len(a), pos(b) + len(b)) - start;
  pill.style.transformOrigin = "center";
  pill.animate([
    { ...frame(pos(a), len(a)), easing: "cubic-bezier(.5, 0, .3, 1)" },
    // 1. stretch: spanning both links, a little thinner across
    { offset: 0.42, ...frame(start, span, 0.94), easing: "cubic-bezier(.2, 0, 0, 1)" },
    // 2. settle onto the new link, no overshoot
    frame(pos(b), len(b)),
  ], { duration: 460 });
}

/** Whether the menu is minimized, kept in this browser. */
const MINI_KEY = "req-2-report.menuMinimized";
function loadFlag(key) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function saveFlag(key, on) {
  try { localStorage.setItem(key, on ? "1" : "0"); } catch { /* storage unavailable */ }
}
