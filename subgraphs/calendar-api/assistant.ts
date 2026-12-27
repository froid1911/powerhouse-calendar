/**
 * What the Calendar brings along for an AI of another app on this Switchboard,
 * such as a bot in Power Chat: how the calendar works, tools to read it, and
 * what may be proposed to change in it (assistant-changes.ts).
 *
 * It is left in a registry that all packages share (`powerhouse.assistants` on
 * globalThis, a Map by package name), so neither side imports the other. Who
 * uses it passes `ask` and `change`, which act as the bot's owner through this
 * very API, and `readers`: everybody who will read the answer, all of whom can
 * open the drive.
 */
import {
  atMinutes,
  attendanceOf,
  clockOf,
  dayIn,
  dayPlus,
  daysBetween,
  daysOf,
  meetingIn,
  membersNamed,
  minutesOf,
  nameOf,
  nextDates,
  occasions,
  oneLine,
  open,
  peopleOf,
  plainDay,
  refOf,
  Refusal,
  repeatsOf,
  textIn,
  textsIn,
  timeIn,
  titleOf,
  weekdayOf,
  whenOf,
  words,
  type Args,
  type AssistantContext,
  type Calendar,
  type Meeting,
  type Occasion,
} from "./assistant-calendar.js";
import { calendarChanges } from "./assistant-changes.js";

const REGISTRY = Symbol.for("powerhouse.assistants");
const PACKAGE = "@froid1911/powerhouse-calendar";

const MOST_ROWS = 60;
const MOST_PEOPLE = 12;
const MOST_DAYS = 366;
const MOST_FREE_DAYS = 31;
const MOST_NOTES = 4_000;
const MINUTE = 60_000;
/** Where a calendar has no working hours of its own. */
const USUAL_HOURS = { from: 9 * 60, until: 17 * 60 };

const PERIODS = [
  "today",
  "tomorrow",
  "this week",
  "next week",
  "next 7 days",
] as const;

/** The days that are asked for, both counted. Weeks start on Monday. */
function periodIn(args: Args, today: string, most: number) {
  const from = dayIn(args, "from");
  const until = dayIn(args, "until");
  if (from || until) {
    const first = from ?? today;
    const last = until ?? first;
    if (last < first) throw new Refusal('"until" is before "from".');
    if (daysBetween(first, last) >= most)
      throw new Refusal(`That is too long. Ask for up to ${most} days.`);
    return { from: first, until: last };
  }
  const monday = dayPlus(today, -((new Date(today).getUTCDay() + 6) % 7));
  switch (textIn(args, "period")) {
    case "today":
      return { from: today, until: today };
    case "tomorrow":
      return { from: dayPlus(today, 1), until: dayPlus(today, 1) };
    case "this week":
      return { from: monday, until: dayPlus(monday, 6) };
    case "next week":
      return { from: dayPlus(monday, 7), until: dayPlus(monday, 13) };
    default:
      return { from: today, until: dayPlus(today, 6) };
  }
}

const CALLS = {
  ROOM: "its own online room",
  LINK: "a call somewhere else",
  NONE: null,
} as const;

function timesOf(occasion: Occasion, zone: string) {
  const { day, lastDay } = daysOf(occasion, zone);
  return {
    day: plainDay(day),
    ...(occasion.allDay
      ? { allDay: true }
      : {
          start: clockOf(Date.parse(occasion.startAt), zone).time,
          end: clockOf(Date.parse(occasion.endAt), zone).time,
        }),
    ...(day === lastDay ? {} : { lastDay: plainDay(lastDay) }),
  };
}

function rowOf(occasion: Occasion, zone: string) {
  const { meeting } = occasion;
  const { people, ...outside } = attendanceOf(meeting);
  const repeats = repeatsOf(meeting, zone);
  const call = CALLS[meeting.conference];
  return {
    ref: refOf(meeting),
    title: titleOf(meeting),
    ...timesOf(occasion, zone),
    ...(repeats ? { repeats } : {}),
    ...(meeting.location ? { place: words(oneLine(meeting.location)) } : {}),
    ...(call ? { call } : {}),
    people: people.slice(0, MOST_PEOPLE),
    ...(people.length > MOST_PEOPLE
      ? { morePeople: people.length - MOST_PEOPLE }
      : {}),
    ...outside,
  };
}

type Look = { calendar: Calendar; live: boolean; ctx: AssistantContext };

async function calendarInfo({ calendar, live, ctx }: Look) {
  const people = await peopleOf(calendar, ctx);
  return {
    workingHours: hoursOf(calendar),
    usualLength: `${calendar.defaultDurationMinutes} minutes`,
    onlineRooms: live,
    members: people.map(({ member, name, chatName }) => ({
      name,
      role: member.role.toLowerCase(),
      ...(chatName ? { inTheChat: chatName } : {}),
    })),
  };
}

function hoursOf({ availability }: Calendar) {
  const time = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
  const hours = availability
    .filter(({ kind }) => kind === "WORK")
    .map(
      ({ weekday, startMinutes, endMinutes }) =>
        `${weekday.toLowerCase()} ${time(startMinutes)}–${time(endMinutes)}`,
    );
  return hours.length > 0 ? hours : "none set";
}

async function listMeetings({ calendar, ctx }: Look, args: Args) {
  const { timezone: zone } = calendar;
  const today = clockOf(ctx.now, zone).day;
  const { from, until } = periodIn(args, today, MOST_DAYS);
  const who = await membersNamed(calendar, ctx, textsIn(args, "person"));
  const text = textIn(args, "title")?.toLowerCase();
  const found = occasions(calendar, from, until).filter(
    ({ meeting }) =>
      who.every(({ id }) => meeting.attendees.some((one) => one.id === id)) &&
      (!text || meeting.title.toLowerCase().includes(text)),
  );
  return {
    from: plainDay(from),
    until: plainDay(until),
    count: found.length,
    meetings: found.slice(0, MOST_ROWS).map((one) => rowOf(one, zone)),
    ...(found.length > MOST_ROWS
      ? { note: "There are more: ask for fewer days." }
      : {}),
  };
}

function getMeeting({ calendar, ctx }: Look, args: Args) {
  const { timezone: zone } = calendar;
  const meeting = meetingIn(calendar, args);
  const next = nextDates(meeting, ctx.now, 3);
  const creator = calendar.members.find(({ id }) => id === meeting.createdBy);
  const reminder = meeting.reminders.at(0)?.minutesBefore;
  return {
    ...rowOf({ ...meeting, meeting }, zone),
    ...(meeting.recurrence
      ? { note: "The day is that of the first date." }
      : {}),
    nextDates: next.map((one) => whenOf(one, zone)),
    ...(meeting.description
      ? { notes: words(meeting.description).slice(0, MOST_NOTES) }
      : {}),
    addedBy: creator ? nameOf(creator) : "somebody who left",
    reminder:
      reminder === undefined ? "none" : `${reminder} minutes before it starts`,
  };
}

/** What the app counts as busy: an hour of a meeting they haven't declined. */
const attends = ({ attendees }: Meeting, ids: ReadonlySet<string>) =>
  attendees.filter(({ id, response }) => ids.has(id) && response !== "NO");

async function freeTimes({ calendar, ctx }: Look, args: Args) {
  const { timezone: zone, availability } = calendar;
  const now = clockOf(ctx.now, zone);
  const { from, until } = periodIn(args, now.day, MOST_FREE_DAYS);
  const minutes = Number(args.minutes ?? calendar.defaultDurationMinutes);
  if (!(minutes >= 5 && minutes <= 1_440))
    throw new Refusal('"minutes" is a length between 5 and 1440.');
  const named = textsIn(args, "people");
  const people =
    named.length > 0
      ? await membersNamed(calendar, ctx, named)
      : calendar.members;
  const ids = new Set(people.map(({ id }) => id));
  const [earliest, latest] = [timeIn(args, "earliest"), timeIn(args, "latest")];

  const hours = availability.filter(({ kind }) => kind === "WORK");
  const rangesOn = (day: string) => {
    const weekday = weekdayOf(day).toUpperCase();
    if (hours.length === 0)
      return ["SATURDAY", "SUNDAY"].includes(weekday) ? [] : [USUAL_HOURS];
    return hours
      .filter((rule) => rule.weekday === weekday)
      .map((rule) => ({ from: rule.startMinutes, until: rule.endMinutes }))
      .sort((a, b) => a.from - b.from);
  };
  const theirs = occasions(calendar, from, until).filter(
    ({ meeting }) => attends(meeting, ids).length > 0,
  );
  const busy = theirs.filter(({ allDay }) => !allDay);
  const free: Array<{ day: string; free: string[] }> = [];
  for (let day = from; day <= until; day = dayPlus(day, 1)) {
    const gaps = rangesOn(day).flatMap((range) => {
      const start = Math.max(range.from, earliest ? minutesOf(earliest) : 0);
      const end = Math.min(range.until, latest ? minutesOf(latest) : 1_440);
      if (end <= start) return [];
      return gapsIn(
        // Nobody meets in a minute that is over.
        Math.max(atMinutes(day, start, zone), nextQuarter(ctx.now)),
        atMinutes(day, end, zone),
        busy,
      );
    });
    const long = gaps.filter((gap) => gap.to - gap.at >= minutes * MINUTE);
    if (long.length > 0)
      free.push({
        day: plainDay(day),
        free: long.map(
          ({ at, to }) => `${clockOf(at, zone).time}–${clockOf(to, zone).time}`,
        ),
      });
  }
  return {
    from: plainDay(from),
    until: plainDay(until),
    minutes,
    everybodyIn: people.map(nameOf),
    freeForAll: free,
    countedAs: hours.length
      ? "Within the calendar's working hours, without meetings they haven't declined."
      : "No working hours are set in this calendar, so Monday to Friday, 09:00–17:00 were taken. Say so.",
    allDay: theirs
      .filter(({ allDay }) => allDay)
      .slice(0, MOST_ROWS)
      .map((one) => ({
        title: titleOf(one.meeting),
        ...timesOf(one, zone),
        people: attends(one.meeting, ids).map(nameOf),
      })),
  };
}

const nextQuarter = (at: number) => Math.ceil(at / (15 * MINUTE)) * 15 * MINUTE;

/** What is left of a time without what is on in it. */
function gapsIn(from: number, until: number, busy: readonly Occasion[]) {
  const gaps: Array<{ at: number; to: number }> = [];
  let at = from;
  for (const { startAt, endAt } of busy) {
    const [start, end] = [Date.parse(startAt), Date.parse(endAt)];
    if (start >= until) break;
    if (start > at) gaps.push({ at, to: start });
    at = Math.max(at, end);
  }
  if (until > at) gaps.push({ at, to: until });
  return gaps;
}

function changedMeetings({ calendar, ctx }: Look, args: Args) {
  const { timezone: zone, events } = calendar;
  const since = dayIn(args, "since") ?? dayPlus(clockOf(ctx.now, zone).day, -7);
  const from = atMinutes(since, 0, zone);
  const found = events
    .filter(({ updatedAt }) => Date.parse(updatedAt) >= from)
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  return {
    since: plainDay(since),
    count: found.length,
    changed: found.slice(0, MOST_ROWS).map((meeting) => {
      const clock = clockOf(Date.parse(meeting.updatedAt), zone);
      const next = nextDates(meeting, ctx.now).at(0);
      return {
        ref: refOf(meeting),
        title: titleOf(meeting),
        lastChanged: `${plainDay(clock.day)} ${clock.time}`,
        ...(meeting.status === "CANCELLED"
          ? { cancelled: true, was: whenOf(meeting, zone) }
          : { when: whenOf(next ?? meeting, zone) }),
      };
    }),
    note: "The calendar keeps only when a meeting last changed. That can be that it was added, moved, or that somebody answered: what it was, and who, isn't known. Deleted meetings aren't here.",
  };
}

const INSTRUCTIONS = `This is the shared calendar of a team: meetings with their people, repeats, places and online rooms.

- Days and times are those of the calendar's time zone, which every answer names. Say the zone with a time. Take weekday and date together from the tools; never work them out yourself. Weeks start on Monday.
- listMeetings for what is on; getMeeting for one, with notes and answers; freeTimes for when people can meet; changedMeetings for what is new; calendarInfo for members, working hours and the time zone.
- To add a meeting you need its title, day, start, length or end (or that it lasts all day), and who takes part. Ask for whatever nobody said, in one question. Never make up a time, a length or a person. People are the calendar's members, by name. Who asks takes part only if they say so, or if it is clear from their words.
- A new meeting has its own online room, which all its people can join from the card once it is added. That is what people expect: turn it off only if somebody says that they meet in person or want no call.
- To change or cancel a meeting, find it first and use its ref. A repeating meeting is one meeting: every change is for all of its dates, and a single date can't be moved or cancelled alone. Say that before you propose it.
- If the card says that somebody is busy then, say so, and offer another time from freeTimes.
- You only propose: a person says yes on the card, and it is done at once, whatever its people answer later. Afterwards the card says what was stored, with the way into the call. The Calendar writes to nobody: members see a meeting in the app.
- Only people do these in the Calendar: invite guests from outside by mail, put in the link of another call, change notes, delete for good, join a call, and settings, members and working hours. Addresses, links and what is said in a meeting's room aren't here: say that they are in the Calendar.`;

const DAY = "A day, as 2026-12-31";
const PERIOD = {
  period: {
    type: "string",
    enum: PERIODS,
    description: "Usually the next 7 days; or give from and until",
  },
  from: { type: "string", description: DAY },
  until: { type: "string", description: `${DAY}; it counts, too` },
};
const PEOPLE = { type: "array", items: { type: "string" } };

const TOOLS = [
  {
    name: "calendarInfo",
    description:
      "The calendar's members with their roles, its working hours, its usual length of a meeting, and the day and time there now.",
    properties: {},
    required: [],
    run: calendarInfo,
  },
  {
    name: "listMeetings",
    description:
      "What is on in the calendar on some days, in order, each date of a repeating meeting by itself, with people and their answers.",
    properties: {
      ...PERIOD,
      person: { type: "string", description: "Only those of this member" },
      title: { type: "string", description: "Only with this in the title" },
    },
    required: [],
    run: listMeetings,
  },
  {
    name: "getMeeting",
    description:
      "One meeting: when, its next dates, place, notes, people and what they answered, who added it, its reminder.",
    properties: {
      meeting: { type: "string", description: "Its ref, or its title" },
    },
    required: ["meeting"],
    run: getMeeting,
  },
  {
    name: "freeTimes",
    description:
      "When everybody named is free at the same time, for at least so many minutes, within the working hours. Also tells what lasts all day for them, such as a holiday, which doesn't count as busy.",
    properties: {
      ...PERIOD,
      people: { ...PEOPLE, description: "Members; usually all of them" },
      minutes: { type: "integer", description: "How long it takes" },
      earliest: { type: "string", description: "Not before, as 13:00" },
      latest: { type: "string", description: "Over by, as 18:00" },
    },
    required: [],
    run: freeTimes,
  },
  {
    name: "changedMeetings",
    description:
      "Meetings that were added, changed, answered or cancelled lately, the newest first.",
    properties: {
      since: { type: "string", description: `${DAY}; usually a week ago` },
    },
    required: [],
    run: changedMeetings,
  },
];

export function calendarAssistant() {
  return {
    version: 1,
    editors: ["calendar"],
    types: ["calendar/calendar", "calendar/meeting-room"],
    name: "Calendar",
    about:
      "The team's meetings: what is on, who comes, when people are free, and what changed.",
    instructions: INSTRUCTIONS,
    tools: TOOLS.map(({ name, description, properties, required, run }) => ({
      name,
      description,
      parameters: { type: "object", properties, required },
      reads: true,
      async run(args: Args, ctx: AssistantContext) {
        let answer: object;
        try {
          const { calendar, live } = await open(ctx);
          const { day, time } = clockOf(ctx.now, calendar.timezone);
          answer = {
            calendar: words(oneLine(calendar.name)),
            timeZone: calendar.timezone,
            now: `${plainDay(day)} ${time}`,
            ...(await run({ calendar, live, ctx }, args)),
          };
        } catch (error) {
          if (!(error instanceof Refusal)) throw error;
          answer = { problem: error.message };
        }
        // The calendar isn't among the drive's nodes, so none is named.
        return { text: JSON.stringify(answer), documents: [] };
      },
    })),
    changes: calendarChanges(),
    /**
     * Neither is for an AI as it is stored: a calendar holds everybody's mail
     * address, a room what was said in it.
     */
    clean: () => Promise.resolve([]),
  } as const;
}

/** Called when the Switchboard sets the subgraph up; again after a reload, which replaces the offer. */
export function offerAssistant(): void {
  const shared = globalThis as { [REGISTRY]?: Map<string, unknown> };
  (shared[REGISTRY] ??= new Map()).set(PACKAGE, calendarAssistant());
}
