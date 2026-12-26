/** Writes an event as an iCalendar (RFC 5545) file that any calendar can import. */
import type { Recurrence } from "./recurrence.js";
import { wallClock } from "./recurrence.js";

export type IcsEvent = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  recurrence: Recurrence | null;
  recurrenceUntil: string | null;
  updatedAt: string;
  attendees: Array<{ name: string; email: string | null }>;
};

const RULES: Record<Recurrence, string> = {
  DAILY: "FREQ=DAILY",
  WEEKDAYS: "FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR",
  WEEKLY: "FREQ=WEEKLY",
  BIWEEKLY: "FREQ=WEEKLY;INTERVAL=2",
  MONTHLY: "FREQ=MONTHLY",
  YEARLY: "FREQ=YEARLY",
};

function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** A parameter value can't hold quotes or line breaks. */
function quoteParam(value: string): string {
  return `"${value.replace(/["\r\n]/g, " ").trim()}"`;
}

const stamp = (iso: string) =>
  new Date(iso)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
const dateOnly = (iso: string) => stamp(iso).slice(0, 8);

function localStamp(iso: string, timezone: string): string {
  const wall = wallClock(Date.parse(iso), timezone);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${wall.y}${two(wall.m)}${two(wall.d)}T${two(wall.h)}${two(wall.min)}00`;
}

/** Lines hold at most 75 octets; a longer one goes on after a line break and a space. */
function fold(line: string): string {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > (parts.length === 0 ? 75 : 74)) {
      parts.push(current);
      current = "";
      size = 0;
    }
    current += char;
    size += bytes;
  }
  parts.push(current);
  return parts.join("\r\n ");
}

export function eventToIcs(
  event: IcsEvent,
  options: {
    url?: string | null;
    organizer?: { name: string; email: string } | null;
  } = {},
): string {
  const { url, organizer } = options;
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Powerhouse//Calendar//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.id}@powerhouse-calendar`,
    `DTSTAMP:${stamp(event.updatedAt)}`,
  ];
  if (event.allDay) {
    lines.push(`DTSTART;VALUE=DATE:${dateOnly(event.startAt)}`);
    lines.push(`DTEND;VALUE=DATE:${dateOnly(event.endAt)}`);
  } else if (event.recurrence && event.timezone !== "UTC") {
    // A repeating event needs its timezone, or it moves with daylight saving time.
    lines.push(
      `DTSTART;TZID=${event.timezone}:${localStamp(event.startAt, event.timezone)}`,
    );
    lines.push(
      `DTEND;TZID=${event.timezone}:${localStamp(event.endAt, event.timezone)}`,
    );
  } else {
    lines.push(`DTSTART:${stamp(event.startAt)}`);
    lines.push(`DTEND:${stamp(event.endAt)}`);
  }
  if (event.recurrence) {
    const until = event.recurrenceUntil
      ? `;UNTIL=${event.allDay ? dateOnly(event.recurrenceUntil) : stamp(event.recurrenceUntil)}`
      : "";
    lines.push(`RRULE:${RULES[event.recurrence]}${until}`);
  }
  lines.push(`SUMMARY:${escapeText(event.title)}`);
  const description = [
    event.description,
    url ? `Join the video call: ${url}` : null,
  ]
    .filter(Boolean)
    .join("\n\n");
  if (description) lines.push(`DESCRIPTION:${escapeText(description)}`);
  const location = event.location ?? url;
  if (location) lines.push(`LOCATION:${escapeText(location)}`);
  if (url) lines.push(`URL:${url}`);
  if (organizer) {
    lines.push(
      `ORGANIZER;CN=${quoteParam(organizer.name)}:mailto:${organizer.email}`,
    );
  }
  for (const attendee of event.attendees) {
    if (!attendee.email) continue;
    lines.push(
      `ATTENDEE;CN=${quoteParam(attendee.name)};RSVP=TRUE:mailto:${attendee.email}`,
    );
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
