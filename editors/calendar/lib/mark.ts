/** Moving the marked time of an event that is being planned. */
import type { Range } from "./event-form.js";
import { addDays, addMinutes, atMinute, startOfDay } from "./schedule.js";

export const SNAP = 15;
const DAY_MINUTES = 1440;

/** A place in the hours: which day of those shown, and minutes from midnight. */
export type Spot = { day: number; minute: number };
export type Hold = "move" | "start" | "end";

const snap = (minutes: number) => Math.round(minutes / SNAP) * SNAP;
const between = (value: Date, low: Date, high: Date) =>
  value < low ? low : value > high ? high : value;
const minuteOf = (date: Date) => date.getHours() * 60 + date.getMinutes();

/** The range once the finger that held it at `from` is at `to`. */
export function moved(hold: Hold, range: Range, from: Spot, to: Spot): Range {
  const by = snap(to.minute - from.minute);
  const { start, end } = range;
  if (hold === "start") {
    const latest = addMinutes(end, -SNAP);
    return {
      start: between(addMinutes(start, by), startOfDay(start), latest),
      end,
    };
  }
  if (hold === "end") {
    const midnight = addDays(startOfDay(addMinutes(end, -1)), 1);
    return {
      start,
      end: between(addMinutes(end, by), addMinutes(start, SNAP), midnight),
    };
  }
  // It stays within its day. One that goes past midnight only starts there.
  const length = end.getTime() - start.getTime();
  const isOver = end > addDays(startOfDay(start), 1);
  const last = DAY_MINUTES - (isOver ? SNAP : length / 60_000);
  const day = addDays(startOfDay(start), to.day - from.day);
  const minute = minuteOf(start) + by;
  const next = atMinute(day, Math.max(0, Math.min(last, minute)));
  return { start: next, end: new Date(next.getTime() + length) };
}

/** How fast the hours scroll while something is held near their edge. */
export function edgeSpeed(y: number, top: number, bottom: number): number {
  const EDGE = 56;
  const over = y < top + EDGE ? y - top - EDGE : Math.max(0, y - bottom + EDGE);
  return Math.max(-1, Math.min(1, over / EDGE)) * 9;
}

/** Where to scroll so that a mark isn't under the card, or null if it's seen. */
export function revealed(
  mark: { top: number; bottom: number },
  view: { top: number; height: number; covered: number },
): number | null {
  const ROOM = 24;
  const free = view.height - view.covered;
  if (mark.bottom + ROOM > view.top + free)
    return Math.max(0, Math.min(mark.top - ROOM, mark.bottom + ROOM - free));
  if (mark.top - ROOM < view.top) return Math.max(0, mark.top - ROOM);
  return null;
}
