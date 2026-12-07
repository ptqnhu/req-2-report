import { useLayoutEffect, useRef, useState } from "react";

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** A row of mutually exclusive buttons. options: [[value, label], ...]
 *  A white pill slides behind the chosen button when the choice changes: it stretches toward the new button first
 *  (its leading edge arrives while its trailing edge is still leaving), then shrinks onto it and settles, with no
 *  overshoot. */
export default function Segmented({ label, value, options, onChange }) {
  const track = useRef(null);
  const thumbEl = useRef(null);
  const last = useRef(null); // where the thumb sits now, to animate from
  const [thumb, setThumb] = useState(null);

  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const place = (animate) => {
      const on = el.querySelector("button[aria-pressed=true]");
      const next = on ? { left: on.offsetLeft, top: on.offsetTop, width: on.offsetWidth, height: on.offsetHeight } : null;
      const prev = last.current;
      last.current = next;
      setThumb(next);
      if (animate && prev && next && thumbEl.current && (prev.left !== next.left || prev.top !== next.top) && !reducedMotion()) {
        stretchAndSettle(thumbEl.current, prev, next);
      }
    };
    place(true); // the choice changed: animate
    const ro = new ResizeObserver(() => place(false)); // the layout changed: just follow
    ro.observe(el);
    for (const b of el.children) ro.observe(b);
    return () => ro.disconnect();
  }, [value, options.map(([v]) => v).join("|")]);

  return (
    <div ref={track} className={`seg${thumb ? " has-thumb" : ""}`} role="group" aria-label={label}>
      {thumb && (
        <span ref={thumbEl} className="seg-thumb" aria-hidden="true"
          style={{ transform: `translate(${thumb.left}px, ${thumb.top}px)`, width: thumb.width, height: thumb.height }} />
      )}
      {options.map(([v, l]) => (
        <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>
      ))}
    </div>
  );
}

/**
 * Moves the thumb from `a` to `b` ({ left, top, width, height }) in two beats:
 * 1. stretch: the leading edge races to the new button while the trailing edge stays, so the pill spans both
 * 2. settle: the trailing edge catches up and the pill eases to rest on the new button, never passing it
 */
function stretchAndSettle(thumb, a, b) {
  const frame = (left, width, sx = 1, sy = 1) =>
    ({ transform: `translate(${left}px, ${b.top}px) scale(${sx}, ${sy})`, width: `${width}px`, height: `${b.height}px` });
  const spanLeft = Math.min(a.left, b.left);
  const spanWidth = Math.max(a.left + a.width, b.left + b.width) - spanLeft;
  thumb.style.transformOrigin = "center";
  thumb.animate([
    { ...frame(a.left, a.width), easing: "cubic-bezier(.5, 0, .3, 1)" },
    // 1. stretch: spanning both buttons, thinner
    { offset: 0.42, ...frame(spanLeft, spanWidth, 1, 0.86), easing: "cubic-bezier(.2, 0, 0, 1)" },
    // 2. settle: the trailing edge catches up and the pill eases onto the new button, no overshoot
    frame(b.left, b.width),
  ], { duration: 460 });
}
