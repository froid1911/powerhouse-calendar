/**
 * Keeps what closes on the page until it has moved away: "open", then
 * "leaving" for a moment, then null, and it can go.
 */
import { useEffect, useState } from "react";

/** As long as what slides in and out takes, as in calendar.css. */
export const SLIDE_MS = 200;

export function useLeaving(
  open: boolean,
  ms = SLIDE_MS,
): "open" | "leaving" | null {
  const [isAway, setAway] = useState(!open);
  if (open && isAway) setAway(false);
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setAway(true), ms);
    return () => clearTimeout(timer);
  }, [open, ms]);
  if (open) return "open";
  return isAway ? null : "leaving";
}

/** A slow phone takes this long until a slide begins. */
const FIRST_MS = 50;

/**
 * What would hold up the slide, and so waits: it runs by itself once it has
 * begun.
 *
 * `behind`: what lies behind gets inert, which has the browser go over the
 * styles of all of it. From when the sidebar has come until it is on its way
 * out, so that a finger counts there again at once.
 *
 * `standing`: "back" gets its entry in the history, which has Connect draw its
 * page anew. From when the sidebar has come until it has gone, else 0; another
 * number each time it is opened, also when it was still on its way out.
 */
export function useStanding(phase: "open" | "leaving" | null): {
  behind: boolean;
  standing: number;
} {
  const [now, setNow] = useState({
    phase,
    turn: 1,
    stands: false,
    behind: false,
  });
  if (now.phase !== phase)
    setNow({
      phase,
      turn: phase === "open" ? now.turn + 1 : now.turn,
      stands: now.stands && phase !== null,
      behind: now.behind && phase !== null,
    });
  useEffect(() => {
    if (phase === null) return;
    const isOpen = phase === "open";
    const timer = setTimeout(
      () =>
        setNow((last) => ({
          ...last,
          stands: last.stands || isOpen,
          behind: isOpen,
        })),
      isOpen ? SLIDE_MS : FIRST_MS,
    );
    return () => clearTimeout(timer);
  }, [phase]);
  return { behind: now.behind, standing: now.stands ? now.turn : 0 };
}

/** What it was last, for as long as it still moves away. */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
