/** Sideways swipes on what has no pages: the sidebar, and the agenda. */
import { useLayoutEffect, useRef, useState } from "react";
import { EDGE_SWIPE, leansSide, wayOf } from "./touch.js";

export type Swipe = "left" | "right";

/** Returns the ref of what can be swiped. */
export function useSwipe(onSwipe: (swipe: Swipe) => void) {
  const act = useRef(onSwipe);
  useLayoutEffect(() => {
    act.current = onSwipe;
  });
  const [follow] = useState(() => (area: HTMLElement | null) => {
    if (!area) return;
    let from: { x: number; y: number } | null = null;
    let isSide = false;
    /** It has swiped, and isn't lifted yet. */
    let isDone = false;
    const left = new AbortController();
    const { signal } = left;
    const stop = () => void (from = null);
    area.addEventListener(
      "touchstart",
      ({ touches }) => {
        isSide = false;
        isDone = false;
        const [touch] = Array.from(touches);
        from =
          touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      },
      { signal, passive: true },
    );
    area.addEventListener(
      "touchmove",
      (event) => {
        // What is left of its way would be a scroll as well.
        if (isDone && event.cancelable) event.preventDefault();
        if (!from) return;
        const [touch] = Array.from(event.touches);
        const dx = touch.clientX - from.x;
        const dy = touch.clientY - from.y;
        const way = isSide ? "side" : wayOf(dx, dy);
        if (way === "up") return stop();
        if (!way && leansSide(dx, dy) && event.cancelable)
          event.preventDefault();
        if (way !== "side") return;
        isSide = true;
        // Else the browser takes a quick swipe for a scroll, and the tap that
        // follows it only for a halt.
        if (event.cancelable) event.preventDefault();
        if (Math.abs(dx) < EDGE_SWIPE) return;
        stop();
        isDone = true;
        act.current(dx > 0 ? "right" : "left");
      },
      { signal, passive: false },
    );
    area.addEventListener("touchend", stop, { signal });
    area.addEventListener("touchcancel", stop, { signal });
    return () => left.abort();
  });
  return follow;
}
