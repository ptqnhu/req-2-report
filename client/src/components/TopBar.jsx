import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { MENU } from "./SideNav.jsx";
import NewReportButton from "./NewReportButton.jsx";

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/**
 * Every page's sticky top bar, all on the right: the page's own buttons (`children`), a search that jumps to a page
 * (Ctrl K or ⌘K focuses it), then "New report" in the corner. The signed-in person is at the bottom of the side menu.
 */
export default function TopBar({ children }) {
  return (
    <header className="rb-rail">
      <div className="rail-end">
        {children}
        <PageSearch />
        <NewReportButton />
      </div>
    </header>
  );
}

function PageSearch() {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [at, setAt] = useState(0);
  const input = useRef(null);
  const listId = useId();
  const found = MENU.filter(([, , label]) => label.toLowerCase().includes(q.trim().toLowerCase()));

  // Ctrl K / ⌘K focuses the search on whichever page is showing
  useEffect(() => {
    const onKey = (e) => {
      if (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey) && input.current?.offsetParent) {
        e.preventDefault();
        input.current.focus();
        input.current.select();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const go = (href) => { setQ(""); setOpen(false); input.current.blur(); location.hash = href; };
  const onKeyDown = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, found.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter" && found[at]) go(found[at][1]);
    else if (e.key === "Escape") { setOpen(false); input.current.blur(); }
  };

  return (
    <div className="top-search">
      <Icon name="search" size={17} />
      <input ref={input} type="search" placeholder="Go to a page…" value={q} aria-label="Go to a page"
        role="combobox" aria-expanded={open} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={open && found[at] ? `${listId}-${at}` : undefined}
        onChange={(e) => { setQ(e.target.value); setAt(0); setOpen(true); }}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onKeyDown={onKeyDown} />
      <kbd>{isMac ? "⌘K" : "Ctrl K"}</kbd>
      {open && (
        <ul className="top-search-list" id={listId} role="listbox">
          {found.length ? found.map(([id, href, label, icon], i) => (
            <li key={id} id={`${listId}-${i}`} role="option" aria-selected={i === at}
              className={i === at ? "on" : ""} onMouseEnter={() => setAt(i)}
              onMouseDown={(e) => { e.preventDefault(); go(href); }}>
              <Icon name={icon} size={16} />{label}
            </li>
          )) : <li className="top-search-none">No page matches “{q.trim()}”</li>}
        </ul>
      )}
    </div>
  );
}
