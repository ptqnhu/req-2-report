import { useEffect, useState } from "react";
import { USER } from "./UserBadge.jsx";

/** "Good morning" before noon, "Good afternoon" until 5 pm, then "Good evening". */
const partOfDay = (h) => (h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

/**
 * The row under every page's top bar: a small pill greeting the signed-in person, then, with `ask` (home page only),
 * the display-size question.
 * It follows the clock, so a page left open turns from morning to afternoon; today's date shows on hovering the pill.
 */
export default function Greeting({ ask = false }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(tick);
  }, []);
  const first = USER.name.split(/\s+/)[0];
  const date = now.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
  return (
    <div className="greet-row no-print">
      <div className="greet-text">
        <p className="greet-chip" title={date}><span className="greet-dot" aria-hidden="true" />Good {partOfDay(now.getHours())}, {first}</p>
        {ask && <p className="greet">What data will you need today?</p>}
      </div>
    </div>
  );
}
