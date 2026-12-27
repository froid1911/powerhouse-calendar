/**
 * The calendar for an assistant of another app (assistant.ts): read as the
 * bot's owner, in the calendar's own time zone, with meetings and people found
 * by what a chat calls them.
 *
 * Whoever may open the drive sees all of the calendar in the app, and only
 * such people read an answer. What doesn't belong in a chat all the same stays
 * here: addresses of people, links of calls, and guests from outside, who are
 * known by their mail alone.
 */
import { createHash } from "node:crypto";
import { findById, sameId } from "../../lib/address.js";
import {
  fromWallClock,
  occurrences,
  wallClock,
  type Recurrence,
} from "../../lib/recurrence.js";
import { can, type CalendarRole } from "../../lib/schedule.js";

export interface AssistantContext {
  driveId: string;
  /** The bot's owner first, then everybody else who will read the answer. */
  readers: readonly string[];
  now: number;
  /** A query to a subgraph by name, as the bot's owner. Rejects on any error. */
  ask(
    subgraph: string | null,
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** What the chat calls people, by their address in small letters. */
  names(addresses: readonly string[]): Promise<ReadonlyMap<string, string>>;
}
export type Args = Record<string, unknown>;

export type Member = { id: string; name: string; role: CalendarRole };
export type Meeting = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  status: "PLANNED" | "CANCELLED";
  createdBy: string;
  conference: "ROOM" | "LINK" | "NONE";
  roomId: string | null;
  attendees: Array<{
    id: string;
    name: string;
    response: "YES" | "NO" | "MAYBE" | null;
  }>;
  reminders: Array<{ minutesBefore: number }>;
  recurrence: Recurrence | null;
  recurrenceUntil: string | null;
  updatedAt: string;
};
export type Calendar = {
  calendarId: string;
  name: string;
  timezone: string;
  defaultDurationMinutes: number;
  members: Member[];
  availability: Array<{
    weekday: string;
    startMinutes: number;
    endMinutes: number;
    kind: string;
  }>;
  events: Meeting[];
};

/** Says why not, in a sentence for people. */
export class Refusal extends Error {}

export const FIELDS = `calendarId name timezone defaultDurationMinutes
  members { id name role }
  availability { weekday startMinutes endMinutes kind }
  events {
    id title description location startAt endAt allDay timezone status createdBy
    conference roomId attendees { id name response } reminders { minutesBefore }
    recurrence recurrenceUntil updatedAt
  }`;

/** An unknown zone counts as UTC, as in the app. */
function zoneOf(timezone: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
    }).resolvedOptions().timeZone;
  } catch {
    return "UTC";
  }
}

export const asCalendar = (given: unknown): Calendar => {
  const calendar = given as Calendar;
  return { ...calendar, timezone: zoneOf(calendar.timezone) };
};

/** The Switchboard and the Calendar say first whether the owner is let in. */
export async function open(
  ctx: AssistantContext,
): Promise<{ calendar: Calendar; live: boolean }> {
  const got = await ctx
    .ask(
      "calendar-api",
      `query Calendar($driveId: String!) {
        calendarGet(driveId: $driveId) { ${FIELDS} }
        calendarFeatures { live }
      }`,
      { driveId: ctx.driveId },
    )
    .catch((error: unknown) => {
      if (error instanceof Error && error.message.includes("no calendar yet"))
        throw new Refusal(
          "Nobody has set this calendar up yet. Somebody does that by opening it.",
        );
      throw error;
    });
  return {
    calendar: asCalendar(got.calendarGet),
    live: (got.calendarFeatures as { live: boolean }).live,
  };
}

// ---- Words ----

const LEFT_OUT: ReadonlyArray<readonly [RegExp, string]> = [
  [/[^\s@<>(),;:]+@[^\s@<>(),;]+\.[^\s@<>(),;]+/g, "(mail address left out)"],
  [
    /(?:\b[a-z][a-z\d+.-]*:\/\/|\bwww\.)\S+|\b(?:[a-z\d-]+\.)+[a-z]{2,}\/\S+/gi,
    "(link left out)",
  ],
  [/\+\d[\d ()./-]{7,}\d/g, "(phone number left out)"],
  [
    /\b(pass ?(?:code|word)|pin|(?:access|meeting|conference) (?:code|id))\b\s*(?:is\b|[:=#])\s*\d?[^\s,;]+(?: \d{2,})*/gi,
    "$1 (left out)",
  ],
];
/** What people wrote, without what lets somebody into a call or finds a person. */
export const words = (text: string): string =>
  LEFT_OUT.reduce((said, [what, instead]) => said.replace(what, instead), text);

export const oneLine = (text: string) =>
  text.replace(/[\p{C}\s]+/gu, " ").trim();
const same = (text: string) => oneLine(text.normalize("NFKC")).toLowerCase();

export const titleOf = ({ title }: Pick<Meeting, "title">) =>
  words(oneLine(title));
/** Some are called by their mail address: what stands before the sign is left. */
export const nameOf = ({ name }: { name: string }) =>
  oneLine(name.replace(/@\S*/g, "")) || "somebody";

export const textIn = (args: Args, name: string): string | null => {
  const value = args[name];
  return typeof value === "string" && value.trim() ? value.trim() : null;
};
export const textsIn = (args: Args, name: string): string[] => {
  const value = args[name];
  const list: unknown[] = Array.isArray(value) ? value : [value];
  return list.filter(
    (one): one is string => typeof one === "string" && one.trim() !== "",
  );
};
/** As many as fit into a sentence. */
export function listed(names: readonly string[], most = 160): string {
  let said = "";
  for (const [index, name] of names.entries()) {
    const next = `${said}${said && ", "}${name.slice(0, 60)}`;
    if (next.length > most) return `${said} and ${names.length - index} more`;
    said = next;
  }
  return said;
}

// ---- Days and times, as the calendar's clocks show them ----

const HOUR = 3_600_000;
const DAY = 86_400_000;
export const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;
export const REPEATS: Record<Recurrence, string> = {
  DAILY: "every day",
  WEEKDAYS: "every weekday",
  WEEKLY: "every week",
  BIWEEKLY: "every two weeks",
  MONTHLY: "every month",
  YEARLY: "every year",
};

const pad = (value: number) => String(value).padStart(2, "0");
export const utcOf = (day: string) => Date.parse(`${day}T00:00:00.000Z`);
export const dayPlus = (day: string, days: number) =>
  new Date(utcOf(day) + days * DAY).toISOString().slice(0, 10);
export const daysBetween = (from: string, to: string) =>
  Math.round((utcOf(to) - utcOf(from)) / DAY);
export const weekdayOf = (day: string) =>
  WEEKDAYS[new Date(utcOf(day)).getUTCDay()];

export function clockOf(at: number, zone: string) {
  const { y, m, d, h, min } = wallClock(at, zone);
  return { day: `${y}-${pad(m)}-${pad(d)}`, time: `${pad(h)}:${pad(min)}` };
}

const wallOf = (day: string, minutes: number) => {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d, h: Math.floor(minutes / 60), min: minutes % 60 };
};
/** When a day's clocks show so many minutes since midnight. */
export const atMinutes = (day: string, minutes: number, zone: string) =>
  fromWallClock(wallOf(day, minutes), zone);

export const minutesOf = (time: string) => {
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
};

/** The moment of a day and time that somebody named. */
export function momentOf(day: string, time: string, zone: string): number {
  const at = atMinutes(day, minutesOf(time), zone);
  const isIt = (moment: number) => {
    const clock = clockOf(moment, zone);
    return clock.day === day && clock.time === time;
  };
  if (!isIt(at))
    throw new Refusal(
      `There is no ${time} on ${longDay(day)} in ${zone}: clocks go forward then. Ask for another time.`,
    );
  // When clocks go back it is that time twice; the first counts, as in the app.
  return isIt(at - HOUR) ? at - HOUR : at;
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
export const longDay = (day: string) =>
  LONG_DAY.format(utcOf(day)).replace(",", "");
/** For an AI, which counts better with it. */
export const plainDay = (day: string) => `${weekdayOf(day)} ${day}`;

export function dayIn(args: Args, name: string): string | null {
  const day = textIn(args, name);
  if (day === null) return null;
  const isDay =
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(utcOf(day)) &&
    dayPlus(day, 0) === day;
  if (!isDay)
    throw new Refusal(`"${name}" has to be a day, such as 2026-12-31.`);
  return day;
}
export function timeIn(args: Args, name: string): string | null {
  const time = textIn(args, name)?.padStart(5, "0") ?? null;
  if (time !== null && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new Refusal(`"${name}" has to be a time, such as 14:30.`);
  return time;
}

export type Timing = Pick<Meeting, "startAt" | "endAt" | "allDay">;

/** The days it is on: a whole day is that date everywhere, whatever the zone. */
export function daysOf({ startAt, endAt, allDay }: Timing, zone: string) {
  if (allDay)
    return {
      day: startAt.slice(0, 10),
      lastDay: dayPlus(endAt.slice(0, 10), -1),
    };
  return {
    day: clockOf(Date.parse(startAt), zone).day,
    lastDay: clockOf(Date.parse(endAt), zone).day,
  };
}

/** "Tuesday 29 December 2026, 10:00–10:30 (Europe/Berlin)". */
export function whenOf(timing: Timing, zone: string): string {
  const { day, lastDay } = daysOf(timing, zone);
  if (timing.allDay)
    return day === lastDay
      ? `${longDay(day)}, all day`
      : `${longDay(day)} to ${longDay(lastDay)}, all day`;
  const from = clockOf(Date.parse(timing.startAt), zone).time;
  const to = clockOf(Date.parse(timing.endAt), zone).time;
  return day === lastDay
    ? `${longDay(day)}, ${from}–${to} (${zone})`
    : `${longDay(day)}, ${from} to ${longDay(lastDay)}, ${to} (${zone})`;
}

/** The last day of a repeating meeting, as the app's form shows it. */
export const untilDayOf = (until: string, zone: string) =>
  clockOf(Date.parse(until), zone).day;

export function repeatsOf(
  {
    recurrence,
    recurrenceUntil,
  }: Pick<Meeting, "recurrence" | "recurrenceUntil">,
  zone: string,
): string | null {
  if (!recurrence) return null;
  return recurrenceUntil
    ? `${REPEATS[recurrence]} until ${longDay(untilDayOf(recurrenceUntil, zone))}`
    : REPEATS[recurrence];
}

// ---- Meetings ----

export type Occasion = Timing & { meeting: Meeting };

/** Every date of a planned meeting on these days, both counted, as the app's views have them. */
export function occasions(
  { events, timezone }: Calendar,
  from: string,
  until: string,
): Occasion[] {
  const after = dayPlus(until, 1);
  return events
    .filter(({ status }) => status === "PLANNED")
    .flatMap((meeting) =>
      (meeting.allDay
        ? occurrences(meeting, utcOf(from), utcOf(after))
        : occurrences(
            meeting,
            atMinutes(from, 0, timezone),
            atMinutes(after, 0, timezone),
          )
      ).map((found) => ({ ...found, allDay: meeting.allDay, meeting })),
    )
    .sort(
      (a, b) =>
        startOf(a, timezone) - startOf(b, timezone) ||
        a.meeting.title.localeCompare(b.meeting.title),
    );
}
const startOf = ({ startAt, allDay }: Timing, zone: string) =>
  allDay ? atMinutes(startAt.slice(0, 10), 0, zone) : Date.parse(startAt);

/** The next dates of a meeting from now on; the one that is on counts. */
export function nextDates(meeting: Meeting, now: number, most = 1): Occasion[] {
  const spans = meeting.recurrence ? [40, 400, 3_000] : [36_500];
  for (const days of spans) {
    const found = occurrences(meeting, now, now + days * DAY);
    if (found.length >= most || days === spans.at(-1))
      return found
        .slice(0, most)
        .map((one) => ({ ...one, allDay: meeting.allDay, meeting }));
  }
  return [];
}

/** What a meeting is called between bot and Calendar; its own id is long. */
export const refOf = ({ id }: Pick<Meeting, "id">) =>
  `m-${createHash("sha256").update(id).digest("hex").slice(0, 8)}`;

export function meetingIn(
  { events, timezone }: Calendar,
  args: Args,
  name = "meeting",
): Meeting {
  const said = textIn(args, name) ?? "";
  if (!said)
    throw new Refusal("Say which meeting is meant, by its ref or its title.");
  const byRef = events.filter((one) => refOf(one) === said.toLowerCase());
  const called = (is: (title: string) => boolean) =>
    events.filter(
      (one) =>
        one.status === "PLANNED" &&
        (is(same(one.title)) || is(same(titleOf(one)))),
    );
  const exact = called((title) => title === same(said));
  const found = byRef.length
    ? byRef
    : exact.length
      ? exact
      : called((title) => title.includes(same(said)));
  if (found.length > 1) {
    const which = found
      .slice(0, 4)
      .map((one) => `${refOf(one)} (${daysOf(one, timezone).day})`);
    throw new Refusal(
      `${found.length} meetings are called that: ${which.join(", ")}${found.length > 4 ? " and more" : ""}. Look them up and say which ref is meant.`,
    );
  }
  if (!found[0])
    throw new Refusal(
      "There is no meeting like that in the calendar. Look for it with listMeetings.",
    );
  if (found[0].status !== "PLANNED")
    throw new Refusal("This meeting was cancelled.");
  return found[0];
}

// ---- People ----

export const isOutside = ({ id }: { id: string }) => id.startsWith("mailto:");

/** Members and what the chat calls them, where that is something else. */
export async function peopleOf({ members }: Calendar, ctx: AssistantContext) {
  const inChat = await ctx.names(members.map(({ id }) => id.toLowerCase()));
  return members.map((member) => {
    const name = nameOf(member);
    const chat = inChat.get(member.id.toLowerCase());
    return {
      member,
      name,
      chatName: chat && same(chat) !== same(name) ? nameOf({ name: chat }) : "",
    };
  });
}

/** Members by their names, in the calendar or in the chat. Never a guess. */
export async function membersNamed(
  calendar: Calendar,
  ctx: AssistantContext,
  names: readonly string[],
): Promise<Member[]> {
  const people = await peopleOf(calendar, ctx);
  const found = names.map((given) => {
    if (/\S@\S+\.\S/.test(given))
      throw new Refusal(
        "Only members of the calendar can be named here. Guests from outside are invited by mail in the Calendar itself.",
      );
    const name = same(given.replace(/^\s*@/, ""));
    const called = (is: (label: string) => boolean) =>
      people.filter((one) =>
        [one.name, one.chatName].some((label) => label && is(same(label))),
      );
    const exact = called((label) => label === name);
    const all = exact.length
      ? exact
      : called((label) => label.startsWith(`${name} `));
    if (all.length > 1)
      throw new Refusal(
        `Several members are called ${oneLine(given).slice(0, 40)}: ${listed(all.map((one) => one.name))}. Ask who is meant.`,
      );
    if (!all[0])
      throw new Refusal(
        `Nobody called ${oneLine(given).slice(0, 40)} is a member of this calendar. Its members: ${listed(people.map((one) => one.name))}.`,
      );
    return all[0].member;
  });
  return [...new Set(found)];
}

const ANSWERS = { YES: "coming", NO: "not coming", MAYBE: "maybe" } as const;
/** Who takes part and what they answered; those from outside only by number. */
export function attendanceOf({ attendees }: Meeting) {
  const outside = attendees.filter(isOutside).length;
  return {
    people: attendees
      .filter((one) => !isOutside(one))
      .map(
        (one) =>
          `${nameOf(one)} (${one.response ? ANSWERS[one.response] : "no answer yet"})`,
      ),
    ...(outside ? { guestsFromOutside: outside } : {}),
  };
}

/** Whether somebody may do it in the app: change this meeting, or add one. */
export function may(
  { members }: Calendar,
  who: string,
  meeting: Pick<Meeting, "createdBy"> | null,
): boolean {
  const member = findById(members, who);
  if (!member) return false;
  if (!meeting) return can(member.role, "createEvent", true);
  return (
    can(member.role, "editAnyEvent", false) ||
    can(member.role, "editOwnEvent", sameId(meeting.createdBy, member.id))
  );
}
