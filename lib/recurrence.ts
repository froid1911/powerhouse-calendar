/**
 * Expands repeating events into the occurrences a view shows. An event repeats
 * at the same wall-clock time in its own timezone, so a 10:00 stand-up stays
 * at 10:00 when daylight saving time starts or ends.
 */
export type Recurrence =
  | "DAILY"
  | "WEEKDAYS"
  | "WEEKLY"
  | "BIWEEKLY"
  | "MONTHLY"
  | "YEARLY";

export type Repeating = {
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  recurrence: Recurrence | null;
  recurrenceUntil: string | null;
};

export type Occurrence = { startAt: string; endAt: string };

type Wall = { y: number; m: number; d: number; h: number; min: number };

const DAY = 86_400_000;
const MAX_STEPS = 1500;
const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string): Intl.DateTimeFormat {
  const cached = formatters.get(timezone);
  if (cached) return cached;
  const options = {
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  } as const;
  let created: Intl.DateTimeFormat;
  try {
    created = new Intl.DateTimeFormat("en-US", {
      ...options,
      timeZone: timezone,
    });
  } catch {
    created = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  }
  formatters.set(timezone, created);
  return created;
}

/** The timezone as browsers and calendars know it. An unknown one is UTC. */
export const knownZone = (timezone: string): string =>
  formatter(timezone).resolvedOptions().timeZone;

export function wallClock(instant: number, timezone: string): Wall {
  const parts: Record<string, number> = {};
  for (const part of formatter(timezone).formatToParts(instant)) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    y: parts.year,
    m: parts.month,
    d: parts.day,
    h: parts.hour,
    min: parts.minute,
  };
}

/** The instant a wall clock in `timezone` shows this time. */
export function fromWallClock(wall: Wall, timezone: string): number {
  const target = Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.min);
  let guess = target;
  // Two passes settle the offset, also next to a daylight saving change.
  for (let pass = 0; pass < 2; pass += 1) {
    const shown = wallClock(guess, timezone);
    guess +=
      target - Date.UTC(shown.y, shown.m - 1, shown.d, shown.h, shown.min);
  }
  return guess;
}

/** The date of step `n`, or null when the rule has none, such as 31 February. */
function stepDate(base: Wall, recurrence: Recurrence, n: number): Wall | null {
  if (recurrence === "MONTHLY" || recurrence === "YEARLY") {
    const months = recurrence === "MONTHLY" ? n : n * 12;
    const date = new Date(Date.UTC(base.y, base.m - 1 + months, base.d));
    if (date.getUTCDate() !== base.d) return null;
    return { ...base, y: date.getUTCFullYear(), m: date.getUTCMonth() + 1 };
  }
  const days =
    recurrence === "WEEKLY" ? n * 7 : recurrence === "BIWEEKLY" ? n * 14 : n;
  const date = new Date(Date.UTC(base.y, base.m - 1, base.d + days));
  const weekday = date.getUTCDay();
  if (recurrence === "WEEKDAYS" && n > 0 && (weekday === 0 || weekday === 6))
    return null;
  return {
    ...base,
    y: date.getUTCFullYear(),
    m: date.getUTCMonth() + 1,
    d: date.getUTCDate(),
  };
}

const STEP_DAYS: Record<Recurrence, number> = {
  DAILY: 1,
  WEEKDAYS: 1,
  WEEKLY: 7,
  BIWEEKLY: 14,
  MONTHLY: 31,
  YEARLY: 366,
};

/** The occurrences that touch [from, to). */
export function occurrences(
  event: Repeating,
  from: number,
  to: number,
): Occurrence[] {
  const start = Date.parse(event.startAt);
  const duration = Date.parse(event.endAt) - start;
  if (!Number.isFinite(start) || !(duration > 0)) return [];
  if (!event.recurrence) {
    return start < to && start + duration > from
      ? [{ startAt: event.startAt, endAt: event.endAt }]
      : [];
  }
  const timezone = event.allDay ? "UTC" : event.timezone;
  const base = wallClock(start, timezone);
  const until = event.recurrenceUntil
    ? Date.parse(event.recurrenceUntil)
    : Infinity;
  const skipped =
    Math.floor(
      (from - duration - start) / (STEP_DAYS[event.recurrence] * DAY),
    ) - 1;
  const first = Math.max(0, skipped);
  const found: Occurrence[] = [];
  for (let n = first; n < first + MAX_STEPS; n += 1) {
    const wall = stepDate(base, event.recurrence, n);
    if (!wall) continue;
    const at = n === 0 ? start : fromWallClock(wall, timezone);
    if (at >= to || at > until) break;
    if (at + duration > from) {
      found.push({
        startAt: new Date(at).toISOString(),
        endAt: new Date(at + duration).toISOString(),
      });
    }
  }
  return found;
}
