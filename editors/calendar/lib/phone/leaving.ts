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

/** What it was last, for as long as it still moves away. */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
