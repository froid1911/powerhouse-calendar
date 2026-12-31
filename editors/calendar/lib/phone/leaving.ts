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

/**
 * Which opening of it stands there: from when it has come until it has gone,
 * else 0. What would hold up the slide waits for that: `inert` on what lies
 * behind has the browser go over the styles of all of it, and the entry in the
 * history for "back" has Connect draw its page anew.
 */
export function useStanding(
  phase: "open" | "leaving" | null,
  ms = SLIDE_MS,
): number {
  const [now, setNow] = useState({ phase, turn: 1, stands: false });
  if (now.phase !== phase)
    setNow({
      phase,
      turn: phase === "open" ? now.turn + 1 : now.turn,
      stands: now.stands && phase !== null,
    });
  useEffect(() => {
    if (phase !== "open") return;
    const timer = setTimeout(
      () => setNow((last) => ({ ...last, stands: true })),
      ms,
    );
    return () => clearTimeout(timer);
  }, [phase, ms]);
  return now.stands ? now.turn : 0;
}

/** What it was last, for as long as it still moves away. */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
