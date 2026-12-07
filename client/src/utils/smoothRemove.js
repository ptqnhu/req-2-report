import { useLayoutEffect, useRef } from "react";

/**
 * Deleting from a list without the jump: the item fades out (`leave`), then, once it's gone, the items after it
 * glide into its place and the list's height shrinks smoothly (`useFlip`), so what's below the list doesn't jump
 * either.
 */

const reducedMotion = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const EASE = "cubic-bezier(.2, .8, .2, 1)";

/** Fades and shrinks `el` (the item being deleted) a little; resolves when it's done, so the caller can remove it. */
export function leave(el) {
  if (!el || reducedMotion()) return Promise.resolve();
  const anim = el.animate(
    [{ opacity: 1, transform: "none" }, { opacity: 0, transform: "scale(.96)" }],
    { duration: 180, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" },
  );
  // Keep it hidden until React removes it; if the delete fails and it stays, show it again
  return anim.finished.then(() => { setTimeout(() => anim.cancel(), 400); }, () => {});
}

/** Where `list`'s height and its `data-flip` children are now, relative to the list. */
function measure(list) {
  const box = list.getBoundingClientRect();
  const spots = new Map();
  for (const child of list.children) {
    if (!child.dataset.flip) continue;
    const r = child.getBoundingClientRect();
    spots.set(child.dataset.flip, { x: r.left - box.left, y: r.top - box.top });
  }
  return { height: box.height, spots };
}

/**
 * For the list in `ref`, whose children carry a `data-flip` key. Call `remove(el, done)` with the item's element and
 * a function that deletes it: the item fades out, then `done` runs, and the items after it glide from where they were
 * to their new places while the list's height eases between the two. `listKey` (the item keys, joined) tells it
 * when the list has changed.
 */
export function useFlip(ref, listKey) {
  const before = useRef(null); // measured just before a delete
  useLayoutEffect(() => {
    const list = ref.current, was = before.current;
    before.current = null;
    if (!list || !was || reducedMotion()) return;
    const now = measure(list);
    for (const child of list.children) {
      const a = was.spots.get(child.dataset.flip), b = now.spots.get(child.dataset.flip);
      if (!a || !b) continue;
      const dx = a.x - b.x, dy = a.y - b.y;
      if (dx || dy) child.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 340, easing: EASE });
    }
    if (Math.abs(was.height - now.height) > 1) {
      const overflow = list.style.overflow;
      list.style.overflow = "hidden";
      list.animate([{ height: `${was.height}px` }, { height: `${now.height}px` }], { duration: 340, easing: EASE })
        .finished.finally(() => { list.style.overflow = overflow; });
    }
  }, [listKey]);

  return async function remove(el, done) {
    await leave(el);
    const snap = ref.current ? measure(ref.current) : null;
    before.current = snap;
    // If the delete fails (the list doesn't change), forget the measurement so a later change doesn't use it
    setTimeout(() => { if (before.current === snap) before.current = null; }, 1500);
    return done();
  };
}
