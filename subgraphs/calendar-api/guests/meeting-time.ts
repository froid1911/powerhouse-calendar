/** When a guest link is open: 30 minutes before a date until 2 hours after it. */
import {
  fromWallClock,
  occurrences,
  type Occurrence,
  type Repeating,
} from "../../../lib/recurrence.js";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const OPENS_BEFORE = 30 * MINUTE;
const CLOSES_AFTER = 120 * MINUTE;
export const MEET_NOW_LASTS = DAY;

export type MeetingTime = {
  phase: "EARLY" | "OPEN" | "OVER";
  /** Over for good: no date is left. */
  isPast: boolean;
  startsAt: string | null;
  endsAt: string | null;
  /** The moment this date is over, also for whole days. */
  over: number | null;
};

type Date_ = Occurrence & { from: number; to: number };

/**
 * An all-day event is stored as whole UTC days and means those dates. Its days
 * begin and end at midnight in its own timezone.
 */
function real(event: Repeating, date: Occurrence): Date_ {
  const instant = (iso: string) => {
    const at = new Date(iso);
    if (!event.allDay) return at.getTime();
    const midnight = {
      y: at.getUTCFullYear(),
      m: at.getUTCMonth() + 1,
      d: at.getUTCDate(),
      h: 0,
      min: 0,
    };
    return fromWallClock(midnight, event.timezone);
  };
  return { ...date, from: instant(date.startAt), to: instant(date.endAt) };
}

const between = (event: Repeating, from: number, to: number) =>
  occurrences(event, from - DAY, to + DAY).map((date) => real(event, date));

/** Looks further only for what repeats seldom: 29 February is 8 years off at most. */
const REACHES = [40, 400, 9 * 366];

function next(event: Repeating, now: number): Date_ | undefined {
  for (const days of REACHES) {
    const found = between(event, now, now + days * DAY).find(
      ({ from }) => from > now,
    );
    if (found) return found;
  }
  return undefined;
}

/** When the last date is over, or null for an event that repeats for ever. */
export function lastOver(event: Repeating): number | null {
  if (event.recurrence && !event.recurrenceUntil) return null;
  const until = Date.parse(event.recurrenceUntil ?? "");
  if (event.recurrence)
    for (const days of REACHES) {
      const last = between(event, until - days * DAY, until).at(-1);
      if (last) return last.to;
    }
  return real(event, event).to;
}

const say = (
  phase: MeetingTime["phase"],
  date?: Occurrence & { to?: number },
  isPast = false,
): MeetingTime => ({
  phase,
  isPast,
  startsAt: date?.startAt ?? null,
  endsAt: date?.endAt ?? null,
  over: date?.to ?? null,
});

/** `endedAt` is when a host last ended the call and nobody started it again. */
export function meetingTime(
  event: Repeating,
  endedAt: string | null | undefined,
  now: number,
): MeetingTime {
  const ended = endedAt ? Date.parse(endedAt) : -Infinity;
  const near = between(event, now - CLOSES_AFTER, now + OPENS_BEFORE).filter(
    ({ from, to }) => from - OPENS_BEFORE <= now && now < to + CLOSES_AFTER,
  );
  // A call that was ended before the date began wasn't that date's.
  const open = near.filter(({ from }) => ended < from);
  // Two dates can be open at once: the running one counts, then the next.
  const best = (dates: Date_[]) =>
    dates.find(({ from, to }) => from <= now && now < to) ??
    dates.find(({ from }) => from > now) ??
    dates.at(-1);
  if (open.length > 0) return say("OPEN", best(open));
  if (near.length > 0) return say("OVER", best(near));
  const coming = next(event, now);
  if (coming) return say("EARLY", coming);
  return say("OVER", event.recurrence ? undefined : event, true);
}
