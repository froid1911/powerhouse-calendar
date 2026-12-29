/** When a meeting is, in the reader's own time. */
import {
  addDays,
  addMinutes,
  formatDay,
  formatRange,
  formatShortDay,
  formatTime,
  isSameDay,
} from "../../calendar/lib/schedule.js";
import type { Card } from "./guest-api.js";

/** The server opens the door so long before the start. */
const OPENS_BEFORE = 30;

const day = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};

function dayName(date: Date, now: Date): string {
  if (isSameDay(date, now)) return "Today";
  if (isSameDay(date, addDays(now, 1))) return "Tomorrow";
  return date.getFullYear() === now.getFullYear()
    ? formatDay(date)
    : `${formatDay(date)} ${date.getFullYear()}`;
}

/** Null for a meeting without a time. */
export function when(card: Card, now = new Date()): string | null {
  const { startsAt, endsAt, allDay } = card;
  if (!startsAt) return null;
  if (allDay) {
    const first = day(startsAt);
    const last = endsAt ? addDays(day(endsAt), -1) : first;
    return last <= first
      ? dayName(first, now)
      : `${formatShortDay(first)} – ${formatShortDay(last)}`;
  }
  const start = new Date(startsAt);
  if (!endsAt) return `${dayName(start, now)}, ${formatTime(start)}`;
  const end = new Date(endsAt);
  return isSameDay(start, end)
    ? `${dayName(start, now)}, ${formatRange(start, end)}`
    : `${formatShortDay(start)}, ${formatTime(start)} – ${formatShortDay(end)}, ${formatTime(end)}`;
}

/** From when on somebody can ask to join a meeting that is still to come. */
export function opens({ startsAt, allDay }: Card, now = new Date()): string {
  if (!startsAt) return "Open this same link when it starts.";
  if (allDay) return "Open this same link on the day.";
  const start = new Date(startsAt);
  const at = addMinutes(start, -OPENS_BEFORE);
  const again = isSameDay(at, now)
    ? "Open this same link later today."
    : "Open this same link on the day.";
  // The day of the meeting stands beside this already.
  const day = isSameDay(at, start) ? "" : `${dayName(at, now)}, `;
  return `${again} You can ask to join from ${day.replace(/^To/, "to")}${formatTime(at)}.`;
}
