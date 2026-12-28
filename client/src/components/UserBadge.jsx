import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Icon } from "./Icon.jsx";

/** The signed-in person. A demo stand-in; add `photo` (an image URL) to show a picture. */
export const USER = { name: "Jillian Phan", role: "BI Developer" };

/**
 * Signing out: the app has no accounts yet, so this starts over on the home page.
 */
const signOut = () => { location.href = location.pathname; };

const CARD_WIDTH = 240;

/**
 * The signed-in person, at the bottom of the side menu: a row with the picture (or initials when there's no picture
 * or it can't load), name and role. Clicking it opens a card with the name, role and Sign out; a click elsewhere or
 * Escape closes it. The card is placed on the screen beside the button (above it when the button is low on the
 * screen). It is drawn in the app's frame (for the theme), not inside the menu, so the menu's edges don't cut it off, even when the
 * menu is minimized.
 */
export default function UserBadge({ user = USER, mini = false }) {
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState(null);
  const [broken, setBroken] = useState(false);
  const ref = useRef(null);
  const button = useRef(null);
  const card = useRef(null);
  const cardId = useId();
  useEffect(() => {
    if (!open) return;
    const away = (e) => { if (!ref.current.contains(e.target) && !card.current?.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === "Escape") { setOpen(false); button.current.focus(); } };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
      window.removeEventListener("resize", close);
    };
  }, [open]);

  const toggle = () => {
    if (!open) {
      const r = button.current.getBoundingClientRect();
      const up = r.top > window.innerHeight / 2;
      setPlace({
        left: Math.max(8, Math.min(r.left, document.documentElement.clientWidth - CARD_WIDTH - 8)),
        ...(up ? { bottom: window.innerHeight - r.top + 8 } : { top: r.bottom + 8 }),
        up,
      });
    }
    setOpen((o) => !o);
  };

  const initials = user.name.split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
  const avatar = (size) => (broken || !user.photo
    ? <span className="user-avatar" style={{ width: size, height: size }} aria-hidden="true">{initials}</span>
    : <img className="user-avatar" src={user.photo} alt="" width={size} height={size} onError={() => setBroken(true)} />);

  return (
    <div className="user-badge" ref={ref}>
      <button type="button" className="user-btn" ref={button} onClick={toggle}
        aria-expanded={open} aria-controls={cardId} aria-label={`${user.name}: account`} title={mini ? user.name : undefined}>
        {avatar(30)}
        <span className="user-text side-label">
          <span className="user-name">{user.name}</span>
          <span className="user-role">{user.role}</span>
        </span>
        <Icon name="down" size={15} />
      </button>
      {open && place && createPortal(
        <div className={`user-card${place.up ? " up" : ""}`} id={cardId} ref={card}
          style={{ left: place.left, top: place.top, bottom: place.bottom }}>
          <div className="user-card-head">
            {avatar(40)}
            <div className="user-text">
              <p className="user-name">{user.name}</p>
              <p className="user-role">{user.role}</p>
            </div>
          </div>
          <button type="button" className="user-signout" onClick={signOut}>Sign out</button>
        </div>,
        button.current.closest(".rb") ?? document.body
      )}
    </div>
  );
}
