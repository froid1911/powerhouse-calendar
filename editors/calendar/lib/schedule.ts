/** Dates of the views, and the entries that each view shows. */
import { fromWallClock, occurrences } from "../../../lib/recurrence.js";
import type {
  CalendarEvent,
  CalendarSnapshot,
  Recurrence,
  Weekday,
} from "./api.js";

export type ScheduleView = "day" | "week" | "month" | "agenda";

/** One occurrence of an event, in the reader's local time. */
export type Entry = {
  key: string;
  event: CalendarEvent;
  start: Date;
  end: Date;
};

const MINUTE = 60_000;
const DAY = 86_400_000;

export const WEEKDAY_NAMES: Weekday[] = [
  "SUNDAY",
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
];

export const REPEAT_LABELS: Record<Recurrence, string> = {
  DAILY: "Every day",
  WEEKDAYS: "Every weekday",
  WEEKLY: "Every week",
  BIWEEKLY: "Every two weeks",
  MONTHLY: "Every month",
  YEARLY: "Every year",
};

/** English like the rest of the app, with the reader's 12 or 24 hour clock. */
const LOCALE = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
}).resolvedOptions().hour12
  ? "en-US"
  : "en-GB";

export const LOCAL_TIMEZONE =
  new Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function firstWeekday(): number {
  try {
    const locale = new Intl.Locale(navigator.language) as Intl.Locale & {
      getWeekInfo?: () => { firstDay: number };
      weekInfo?: { firstDay: number };
    };
    return (
      (locale.getWeekInfo?.() ?? locale.weekInfo ?? { firstDay: 1 }).firstDay %
      7
    );
  } catch {
    return 1;
  }
}

export const WEEK_START = firstWeekday();

const pad = (value: number) => String(value).padStart(2, "0");

export function dateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export const timeValue = (date: Date) =>
  `${pad(date.getHours())}:${pad(date.getMinutes())}`;

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    date.getHours(),
    date.getMinutes(),
  );
}

export const addMinutes = (date: Date, minutes: number) =>
  new Date(date.getTime() + minutes * MINUTE);

export function startOfWeek(date: Date): Date {
  return addDays(startOfDay(date), -((date.getDay() - WEEK_START + 7) % 7));
}

export const isSameDay = (a: Date, b: Date) => dateKey(a) === dateKey(b);

export function weekDays(date: Date): Date[] {
  const start = startOfWeek(date);
  return Array.from({ length: 7 }, (_, index) => addDays(start, index));
}

/** The six weeks a month view shows. */
export function monthDays(date: Date): Date[] {
  const start = startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1));
  return Array.from({ length: 42 }, (_, index) => addDays(start, index));
}

export function shiftDate(
  date: Date,
  view: ScheduleView,
  amount: number,
): Date {
  if (view === "month") {
    const target = new Date(date.getFullYear(), date.getMonth() + amount, 1);
    const last = new Date(
      target.getFullYear(),
      target.getMonth() + 1,
      0,
    ).getDate();
    target.setDate(Math.min(date.getDate(), last));
    return target;
  }
  return addDays(date, view === "week" ? amount * 7 : amount);
}

const time = new Intl.DateTimeFormat(LOCALE, {
  hour: "numeric",
  minute: "2-digit",
});
const formatWith = (options: Intl.DateTimeFormatOptions) => {
  const formatter = new Intl.DateTimeFormat(LOCALE, options);
  return (date: Date) => formatter.format(date);
};
export const formatTime = (date: Date) => time.format(date);
export const formatDay = formatWith({
  weekday: "long",
  month: "long",
  day: "numeric",
});
export const formatShortDay = formatWith({
  weekday: "short",
  month: "short",
  day: "numeric",
});
export const formatWeekday = formatWith({ weekday: "short" });
export const formatMonth = formatWith({ month: "long", year: "numeric" });
export const formatShortMonth = formatWith({ month: "short" });

export function formatRange(start: Date, end: Date): string {
  return `${formatTime(start)} – ${formatTime(end)}`;
}

export function formatDuration(minutes: number): string {
  const rounded = Math.max(0, Math.round(minutes));
  if (rounded < 60) return `${rounded} min`;
  const hours = Math.floor(rounded / 60);
  if (hours >= 48) return `${Math.round(hours / 24)} days`;
  return rounded % 60 ? `${hours} h ${rounded % 60} min` : `${hours} h`;
}

export function entryWhen(entry: Entry): string {
  const lastDay = entry.event.allDay ? addDays(entry.end, -1) : entry.end;
  const oneDay = isSameDay(entry.start, lastDay);
  if (entry.event.allDay) {
    return oneDay
      ? formatDay(entry.start)
      : `${formatShortDay(entry.start)} – ${formatShortDay(lastDay)}`;
  }
  return oneDay
    ? `${formatDay(entry.start)}, ${formatRange(entry.start, entry.end)}`
    : `${formatShortDay(entry.start)}, ${formatTime(entry.start)} – ${formatShortDay(entry.end)}, ${formatTime(entry.end)}`;
}

export function viewTitle(date: Date, view: ScheduleView): string {
  if (view === "day") return formatDay(date);
  if (view !== "week") return formatMonth(date);
  const days = weekDays(date);
  const [first, last] = [days[0], days[6]];
  if (first.getMonth() === last.getMonth()) return formatMonth(first);
  return `${formatShortMonth(first)} – ${formatShortMonth(last)} ${last.getFullYear()}`;
}

/** An all-day event is stored as whole UTC days and means those dates everywhere. */
const localDate = (iso: string) => {
  const date = new Date(iso);
  return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
};
export const allDayIso = (key: string) => `${key}T00:00:00.000Z`;

/** Every occurrence of a planned event between two local times, in order. */
export function entriesBetween(
  events: readonly CalendarEvent[],
  from: Date,
  to: Date,
): Entry[] {
  const entries: Entry[] = [];
  for (const event of events) {
    if (event.status !== "PLANNED") continue;
    const slack = event.allDay ? DAY : 0;
    for (const found of occurrences(
      event,
      from.getTime() - slack,
      to.getTime() + slack,
    )) {
      const start = event.allDay
        ? localDate(found.startAt)
        : new Date(found.startAt);
      const end = event.allDay ? localDate(found.endAt) : new Date(found.endAt);
      if (start < to && end > from) {
        entries.push({
          key: `${event.id}@${found.startAt}`,
          event,
          start,
          end,
        });
      }
    }
  }
  return entries.sort(
    (a, b) =>
      a.start.getTime() - b.start.getTime() ||
      a.event.title.localeCompare(b.event.title),
  );
}

/** What a link says of one date of an event: the day it starts on, in UTC. */
export const dateOf = (entry: Entry) =>
  entry.key.slice(entry.event.id.length + 1).slice(0, 10);

/**
 * The date of an event that a link leads to. Of a repeating event that is the
 * one it names; the next one when it names none, or one that was moved since.
 */
export function entryAt(
  event: CalendarEvent,
  on: string | null,
  now = new Date(),
): Entry | null {
  const around = (at: number, days: number) =>
    entriesBetween([event], new Date(at - 2 * DAY), new Date(at + days * DAY));
  const first = Date.parse(event.startAt);
  if (event.recurrence) {
    const day = on ? Date.parse(`${on}T00:00:00.000Z`) : NaN;
    const named = Number.isFinite(day)
      ? around(day, 3).find((entry) => dateOf(entry) === on)
      : undefined;
    if (named) return named;
    const next = around(Math.max(first, now.getTime()), 2 * 366).find(
      (entry) => entry.end > now,
    );
    if (next) return next;
  }
  return around(first, 3).at(0) ?? null;
}

/** Banner entries sit above the hours: all-day events and those of a day or more. */
export const isBanner = (entry: Entry) =>
  entry.event.allDay || entry.end.getTime() - entry.start.getTime() >= DAY;

/** The working hours of a local day, in minutes from its midnight. */
export function workingHours(
  snapshot: Pick<CalendarSnapshot, "availability" | "timezone">,
  day: Date,
): Array<{ start: number; end: number }> {
  const midnight = startOfDay(day).getTime();
  const at = (minutes: number) => {
    const wall = {
      y: day.getFullYear(),
      m: day.getMonth() + 1,
      d: day.getDate(),
      h: Math.floor(minutes / 60),
      min: minutes % 60,
    };
    return (fromWallClock(wall, snapshot.timezone) - midnight) / MINUTE;
  };
  return snapshot.availability
    .filter(
      (rule) =>
        rule.kind === "WORK" && rule.weekday === WEEKDAY_NAMES[day.getDay()],
    )
    .map((rule) => ({
      start: at(rule.startMinutes),
      end: at(rule.endMinutes),
    }));
}

export function nextEventId(): string {
  return `evt-${crypto.randomUUID()}`;
}

export function initials(name: string): string {
  const words = name
    // The server says so of somebody who came with a link.
    .replace(/ \(guest\)$/, "")
    .replace(/@.*/, "")
    .split(/[\s._-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1
      ? words[0][0] + words[words.length - 1][0]
      : name.slice(0, 1);
  return letters.toUpperCase();
}
