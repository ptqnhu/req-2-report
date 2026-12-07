import { useState } from "react";
import Logo from "./Logo.jsx";
import { Icon } from "./Icon.jsx";

/** The main menu, in groups: [heading, [[id, link, label, icon], …]]. `id` matches what SideNav's `current` gets. */
const GROUPS = [
  ["Reports", [
    ["build", "#/build", "SSRS report", "file"],
    ["templates", "#/templates", "Templates", "layers"],
  ]],
  ["Reference", [
    ["knowledge", "#/knowledge", "Knowledge", "book"],
  ]],
];

/**
 * The menu on the left of every page: a white panel with the app's logo and a button to minimize it at the top,
 * then the report tools in groups. Minimized, only the icons show; click the logo to expand it again.
 * `current` is the page on show ("build", "templates" or "knowledge").
 */
export default function SideNav({ current }) {
  const here = (on) => (on ? { className: "side-link current", "aria-current": "page" } : { className: "side-link" });
  const [mini, setMini] = useState(() => loadFlag(MINI_KEY));
  const toggle = () => setMini((m) => { saveFlag(MINI_KEY, !m); return !m; });
  // Minimized, only the icons show, so each link's name is its tooltip
  const tip = (label) => (mini ? { title: label, "aria-label": label } : {});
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
      <nav aria-label="Main menu">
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
    </aside>
  );
}

/** Whether the menu is minimized, kept in this browser. */
const MINI_KEY = "req-2-report.menuMinimized";
function loadFlag(key) {
  try { return localStorage.getItem(key) === "1"; } catch { return false; }
}
function saveFlag(key, on) {
  try { localStorage.setItem(key, on ? "1" : "0"); } catch { /* storage unavailable */ }
}
