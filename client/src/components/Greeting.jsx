import { useEffect, useState } from "react";
import { USER } from "./UserBadge.jsx";
import NewReportButton from "./NewReportButton.jsx";

/** "Good morning" before noon, "Good afternoon" until 5 pm, then "Good evening". */
const partOfDay = (h) => (h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");

/**
 * The row under every page's top bar: a greeting for the signed-in person with today's date under it, and
 * "New report" at the right. It follows the clock, so a page left open turns from morning to afternoon.
 */
export default function Greeting() {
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
        <p className="greet">Good {partOfDay(now.getHours())}, {first}</p>
        <p className="greet-sub">{date}</p>
      </div>
      <NewReportButton />
    </div>
  );
}
