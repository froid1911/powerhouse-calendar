/**
 * The meeting in the guest's own calendar: links that open the entry ready to
 * be saved, and a file for every other calendar. All of it is written here, so
 * nobody hears of the meeting before the guest presses.
 */
import {
  dateOnly,
  localStamp,
  repeatRule,
  stamp,
  type IcsEvent,
} from "../../../lib/ics.js";
import { downloadIcs } from "../../calendar/lib/invite.js";
import { LOCAL_TIMEZONE } from "../../calendar/lib/schedule.js";
import type { Card } from "./guest-api.js";

/** The entry and the guest link in it. */
export type Entry = { event: IcsEvent; url: string };

const ABOUT = "You need no account. Somebody from the team lets you in.";

/** Without line breaks and halves of letters, which break an address. */
const clean = (title: string) =>
  title
    .replace(/\p{Cs}/gu, "")
    .replace(/\s+/g, " ")
    .trim();

/** Null for a meeting without a time. `url` is the whole guest link. */
export function entryOf(
  { title, startsAt, endsAt, allDay, repeats }: Card,
  url: string,
  now = new Date(),
): Entry | null {
  if (!startsAt || !endsAt) return null;
  // The half of the link that opens nothing. With it, a file that is opened
  // again after a new time can take the place of the old entry.
  const [id] = new URL(url).hash.slice(1).split(".");
  return {
    url,
    event: {
      id: `guest-${id}`,
      title: clean(title) || "Meeting",
      description: ABOUT,
      location: null,
      startAt: startsAt,
      endAt: endsAt,
      allDay,
      timezone: repeats?.timezone ?? "UTC",
      recurrence: repeats?.every ?? null,
      recurrenceUntil: repeats?.until ?? null,
      updatedAt: now.toISOString(),
    },
  };
}

/** Not with a plus for a space, which Outlook would show. */
const query = (fields: Record<string, string>) =>
  Object.entries(fields)
    .map((field) => field.map(encodeURIComponent).join("="))
    .join("&");

/** A repeating event keeps its own timezone, or summer time would move it. */
export function googleLink({ event, url }: Entry): string {
  const { startAt, endAt, allDay, timezone } = event;
  const rule = repeatRule(event);
  const write = (iso: string) =>
    allDay ? dateOnly(iso) : rule ? localStamp(iso, timezone) : stamp(iso);
  return `https://calendar.google.com/calendar/render?${query({
    action: "TEMPLATE",
    text: event.title,
    dates: `${write(startAt)}/${write(endAt)}`,
    ...(allDay ? {} : { ctz: rule ? timezone : LOCAL_TIMEZONE }),
    details: `${ABOUT}\n\nJoin the video call: ${url}`,
    location: url,
    ...(rule ? { recur: `RRULE:${rule}` } : {}),
  })}`;
}

/** They know no repetition, so the entry is the next date only. */
function microsoftLink(host: string, { event, url }: Entry): string {
  const { startAt, endAt, allDay } = event;
  const write = (iso: string) =>
    new Date(iso).toISOString().replace(allDay ? /T.*/ : /\.\d+/, "");
  return `https://${host}/calendar/0/deeplink/compose?${query({
    path: "/calendar/action/compose",
    rru: "addevent",
    subject: event.title,
    startdt: write(startAt),
    enddt: write(endAt),
    allday: String(allDay),
    // On one line, as Outlook reads it as a web page.
    body: `${ABOUT} Join the video call: ${url}`,
    location: url,
  })}`;
}
export const outlookLink = (entry: Entry) =>
  microsoftLink("outlook.live.com", entry);
export const microsoft365Link = (entry: Entry) =>
  microsoftLink("outlook.office.com", entry);

export const saveFile = ({ event, url }: Entry) => downloadIcs(event, url);
