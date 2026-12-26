/** Ways to pass an event on to people outside the calendar. */
import { eventToIcs } from "../../../lib/ics.js";
import type { CalendarEvent, CalendarSnapshot } from "./api.js";
import {
  entriesBetween,
  entryWhen,
  LOCAL_TIMEZONE,
  REPEAT_LABELS,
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
  const when = first ? entryWhen(first) : start.toLocaleString();
  const zone = event.allDay ? "" : ` (${LOCAL_TIMEZONE.replaceAll("_", " ")})`;
  return `${when}${zone}${event.recurrence ? `, ${REPEAT_LABELS[event.recurrence].toLowerCase()}` : ""}`;
}

/** A draft in the reader's own mail program. The calendar sends no email itself. */
export function mailtoLink(event: CalendarEvent, link: string | null): string {
  const to = outsideGuests(event)
    .map((guest) => encodeURIComponent(guest.email ?? ""))
    .join(",");
  const body = [
    event.title,
    firstWhen(event),
    event.location,
    link ? `Join the video call: ${link}` : null,
    event.description,
  ]
    .filter(Boolean)
    .join("\n\n");
  return `mailto:${to}?subject=${encodeURIComponent(`Invitation: ${event.title}`)}&body=${encodeURIComponent(body)}`;
}

export function downloadIcs(
  event: CalendarEvent,
  snapshot: CalendarSnapshot,
  link: string | null,
): void {
  const creator = snapshot.members.find(
    (member) => member.id === event.createdBy,
  );
  const file = eventToIcs(event, {
    url: link,
    organizer: creator?.email
      ? { name: creator.name, email: creator.email }
      : null,
  });
  const url = URL.createObjectURL(
    new Blob([file], { type: "text/calendar;charset=utf-8" }),
  );
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `${event.title.replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "event"}.ics`;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
