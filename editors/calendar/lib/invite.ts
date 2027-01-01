/** Ways to pass an event on to people outside the calendar. */
import { eventToIcs, type IcsEvent } from "../../../lib/ics.js";
import type { CalendarEvent } from "./api.js";
import {
  entriesBetween,
  entryWhen,
  LOCAL_TIMEZONE,
  REPEAT_LABELS,
  type Entry,
} from "./schedule.js";

/** Where the event's call is, or null when it has none. */
export function callLink(
  event: CalendarEvent,
  meetingLink: (roomId: string) => string,
): string | null {
  if (event.conference === "LINK") return event.conferenceUrl;
  return event.conference === "ROOM" && event.roomId
    ? meetingLink(event.roomId)
    : null;
}

const HOUR = 3_600_000;

/** No date is left to join, so there is nothing to invite to. */
export function isPast(event: CalendarEvent, now = Date.now()): boolean {
  const last = event.recurrence ? event.recurrenceUntil : event.endAt;
  // Whole days are kept as UTC and mean the days of the event's own timezone.
  const more = event.recurrence || event.allDay ? 24 * HOUR : 2 * HOUR;
  return last !== null && now > Date.parse(last) + more;
}

/** It has begun, or is over within 24 hours from now. */
export const isWithinADay = (
  { start, end }: Pick<Entry, "start" | "end">,
  now = Date.now(),
): boolean => start.getTime() <= now || end.getTime() <= now + 24 * HOUR;

/** People who were invited by email and aren't members, so they see nothing here. */
export const outsideGuests = (event: CalendarEvent) =>
  event.attendees.filter((attendee) => attendee.id.startsWith("mailto:"));

function firstWhen(event: CalendarEvent): string {
  const start = new Date(event.startAt);
  const [first] = entriesBetween(
    [event],
    new Date(start.getTime() - 86_400_000),
    new Date(Date.parse(event.endAt) + 86_400_000),
  );
  const when = first
    ? entryWhen({ ...first, allDay: event.allDay })
    : start.toLocaleString();
  const zone = event.allDay ? "" : ` (${LOCAL_TIMEZONE.replaceAll("_", " ")})`;
  return `${when}${zone}${event.recurrence ? `, ${REPEAT_LABELS[event.recurrence].toLowerCase()}` : ""}`;
}

/** Windows opens no longer address, and says nothing about it. */
const LONGEST_MAIL = 2000;

/** Mail programs want both signs for a new line. Half an emoji can't be written. */
const encode = (text: string) =>
  encodeURIComponent(text.toWellFormed().replace(/\r\n|\r|\n/g, "\r\n"));

/** The beginning of a text that takes no more than `room` in an address. */
function encodeUpTo(text: string, room: number): string {
  const whole = encode(text);
  if (whole.length <= room) return whole;
  const end = encode("…");
  let begun = "";
  for (const char of text.replace(/\r\n?/g, "\n")) {
    const next = begun + encode(char);
    if (next.length + end.length > room) break;
    begun = next;
  }
  return begun && begun + end;
}

/**
 * A draft in the reader's own mail program. The calendar sends no email itself.
 * Several guests go in bcc, so that they don't see each other's addresses.
 * `link` has to be one that opens without an account.
 */
export function mailtoLink(event: CalendarEvent, link: string | null): string {
  const guests = outsideGuests(event).map((guest) =>
    encodeURIComponent(guest.email ?? ""),
  );
  const [to, bcc] =
    guests.length > 1 ? ["", `bcc=${guests.join(",")}&`] : [guests.join(), ""];
  const body = [
    event.title,
    firstWhen(event),
    event.location,
    link &&
      `Join the video call: ${link}${
        event.conference === "ROOM"
          ? "\nYou need no account. Open the link to say if you're coming, and again on the day to join."
          : ""
      }`,
  ]
    .filter(Boolean)
    .join("\n\n");
  const mail = `mailto:${to}?${bcc}subject=${encode(`Invitation: ${event.title}`)}&body=${encode(body)}`;
  // Last, as it is what can be left out. The link never is.
  const more = event.description ? `\n\n${event.description}` : "";
  return mail + encodeUpTo(more, LONGEST_MAIL - mail.length);
}

/** The link is never part of the page, where Connect counts presses on links. */
export function downloadFile(name: string, content: Blob): void {
  const url = URL.createObjectURL(content);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadIcs(event: IcsEvent, link: string | null): void {
  const file = eventToIcs(event, { url: link });
  downloadFile(
    `${event.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "event"}.ics`,
    new Blob([file], { type: "text/calendar;charset=utf-8" }),
  );
}
