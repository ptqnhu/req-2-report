import { useLayoutEffect, useRef, useState } from "react";

/** A row of mutually exclusive buttons. options: [[value, label], ...]
 *  A white pill slides behind the chosen button when the choice changes. */
export default function Segmented({ label, value, options, onChange }) {
  const track = useRef(null);
  const [thumb, setThumb] = useState(null);

  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const place = () => {
      const on = el.querySelector("button[aria-pressed=true]");
      setThumb((prev) => on
        ? { left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight, moved: prev !== null }
        : null);
    };
    place();
    const ro = new ResizeObserver(place);
    ro.observe(el);
    for (const b of el.children) ro.observe(b);
    return () => ro.disconnect();
  }, [value, options.map(([v]) => v).join("|")]);

  return (
    <div ref={track} className={`seg${thumb ? " has-thumb" : ""}`} role="group" aria-label={label}>
      {thumb && (
        <span className={`seg-thumb${thumb.moved ? " moving" : ""}`} aria-hidden="true"
          style={{ transform: `translate(${thumb.left}px, ${thumb.top}px)`, width: thumb.width, height: thumb.height }} />
      )}
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}
