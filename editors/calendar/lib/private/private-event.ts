/** A private event as it is kept: nobody is invited, so it holds no people. */
import type { CalendarEvent, Conference, Recurrence } from "../api.js";
import { REPEAT_LABELS } from "../schedule.js";

export type PrivateEvent = Pick<
  CalendarEvent,
  | "id"
  | "title"
  | "description"
  | "location"
  | "startAt"
  | "endAt"
  | "allDay"
  | "timezone"
  | "conference"
  | "conferenceUrl"
  | "roomId"
  | "color"
  | "recurrence"
  | "recurrenceUntil"
  | "updatedAt"
> & { reminderMinutes: number | null };

export type Owner = { id: string; name: string };

const text = (value: unknown) =>
  typeof value === "string" && value.trim() !== "" ? value : null;
const moment = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString()
    : null;
const isId = (id: string | null) => id !== null && /^[\w-]{1,100}$/.test(id);
const isHttps = (url: string | null): url is string =>
  url !== null && url.length <= 2000 && /^https:\/\/[^\s/]+\S*$/i.test(url);

/**
 * An event from wherever it was kept: the document, this browser's copy or a
 * file. Null for what isn't one. The same event always comes out the same, so
 * two of them can be compared as text.
 */
export function readEvent(value: unknown): PrivateEvent | null {
  if (typeof value !== "object" || value === null) return null;
  const from = value as Record<string, unknown>;
  const [id, startAt, endAt] = [
    text(from.id),
    moment(from.startAt),
    moment(from.endAt),
  ];
  if (!id || !startAt || !endAt || endAt <= startAt) return null;
  const url = text(from.conferenceUrl);
  const room = text(from.roomId);
  const conference: Conference =
    from.conference === "LINK" && isHttps(url)
      ? "LINK"
      : from.conference === "ROOM" && isId(room)
        ? "ROOM"
        : "NONE";
  const recurrence =
    text(from.recurrence) && String(from.recurrence) in REPEAT_LABELS
      ? (from.recurrence as Recurrence)
      : null;
  const [reminder] = Array.isArray(from.reminders)
    ? (from.reminders as Array<{ minutesBefore?: unknown }>)
    : [];
  const minutes = reminder ? reminder.minutesBefore : from.reminderMinutes;
  return {
    id,
    title: text(from.title) ?? "Untitled",
    description: text(from.description),
    location: text(from.location),
    startAt,
    endAt,
    allDay: from.allDay === true,
    timezone: text(from.timezone) ?? "UTC",
    conference,
    conferenceUrl: conference === "LINK" ? url : null,
    roomId: conference === "ROOM" ? room : null,
    color: text(from.color),
    recurrence,
    recurrenceUntil: recurrence && moment(from.recurrenceUntil),
    updatedAt: moment(from.updatedAt) ?? startAt,
    reminderMinutes:
      typeof minutes === "number" && minutes >= 0 && minutes <= 10_080
        ? Math.round(minutes)
        : null,
  };
}

export const isSameEvent = (a: PrivateEvent, b?: PrivateEvent) =>
  b !== undefined && JSON.stringify(a) === JSON.stringify(b);

/** As the calendar shows it: its owner made it, and is the only one there. */
export function shownEvent(
  { reminderMinutes, ...event }: PrivateEvent,
  owner: Owner,
): CalendarEvent {
  return {
    ...event,
    ...{ isPrivate: true, status: "PLANNED" },
    createdBy: owner.id,
    attendees: [{ ...owner, email: null, response: "YES" }],
    reminders:
      reminderMinutes === null
        ? []
        : [{ id: "default", minutesBefore: reminderMinutes }],
  };
}
