/**
 * What a bot of another app may propose to change in the Calendar: add a
 * meeting, change one, cancel one, and answer an invitation. Each is worked
 * out for a card first and done through this API's own mutations, as its app
 * does, so the same rules and rooms and defaults hold.
 *
 * A change runs in the name of the bot's owner, whoever says yes. So both must
 * be allowed to do it in the app: the API sees to the owner, `wasAllowed` to
 * whoever said yes. And nobody is put down as coming by somebody else: only
 * where the owner alone reads does adding a meeting say so, as in the app.
 */
import { createHash } from "node:crypto";
import { findById, sameId } from "../../lib/address.js";
import {
  fromWallClock,
  wallClock,
  type Recurrence,
  type Repeating,
} from "../../lib/recurrence.js";
import {
  asCalendar,
  clockOf,
  dayIn,
  dayPlus,
  daysBetween,
  daysOf,
  FIELDS,
  isOutside,
  listed,
  longDay,
  may,
  meetingIn,
  membersNamed,
  momentOf,
  nameOf,
  occasions,
  oneLine,
  open,
  Refusal,
  repeatsOf,
  REPEATS,
  textIn,
  textsIn,
  timeIn,
  titleOf,
  untilDayOf,
  utcOf,
  whenOf,
  words,
  type Args,
  type AssistantContext,
  type Calendar,
  type Meeting,
  type Member,
  type Timing,
} from "./assistant-calendar.js";

export interface ChangeContext extends AssistantContext {
  /** A mutation to a subgraph by name, as the bot's owner. */
  change(
    subgraph: string | null,
    mutation: string,
    variables?: Record<string, unknown>,
  ): Promise<Record<string, unknown>>;
  /** Names of people, as the chat has them. */
  by: { bot: string; owner: string; asker: string; decided: string };
  /** The same whenever this change is run. */
  changeId: string;
}
type Line = { label: string; before?: string; after: string };
/**
 * Where the chat can lead people: `at` is what follows the address of the
 * calendar's drive in Connect, which only Connect knows.
 */
export type Link = { label: string; at: string };
type Done = { text: string; links: Link[] };
type Plan = { title: string; lines: Line[]; about: string; todo: unknown };

const ADD = "calendarCreateEvent";
const MINUTE = 60_000;
const MOST_TITLE = 160;
const MOST_PLACE = 300;
const MOST_NOTES = 2_000;
const MOST_PEOPLE = 50;
/** What the app's form starts with. */
const USUAL_REMINDER = 10;
const REMINDERS = ["none", "0", "5", "10", "30", "60", "1440"] as const;
const NEVER = "never";
const REPEAT_WORDS = Object.values(REPEATS);

const CHANGED =
  "Nothing was changed: this meeting is different now from when this was proposed. Ask again.";

/** A title that fits on a card. */
const short = (title: string) =>
  title.length > 70 ? `${title.slice(0, 69)}…` : title;

function sentIn(args: Args, name: string, most: number): string | null {
  const text = textIn(args, name);
  if (text === null) return null;
  if (text.length > most)
    throw new Refusal(`"${name}" can have up to ${most} letters.`);
  if (text.includes("left out)"))
    throw new Refusal(
      `Something was left out of the text for "${name}", so writing it back would lose it. That goes in the Calendar itself.`,
    );
  return name === "notes" ? text : oneLine(text);
}

function reminderIn(args: Args): number | null | undefined {
  const given = args.reminder;
  if (given === undefined || given === null || given === "") return undefined;
  const reminder = REMINDERS.find(
    (one) => one === (typeof given === "number" ? `${given}` : given),
  );
  if (!reminder)
    throw new Refusal(
      `A reminder can be ${REMINDERS.slice(1).join(", ")} minutes before, or none.`,
    );
  return reminder === "none" ? null : Number(reminder);
}
const reminderText = (minutes: number | null | undefined) =>
  minutes === null || minutes === undefined
    ? "None"
    : minutes === 0
      ? "When it starts"
      : `${minutes} minutes before`;

function repeatIn(args: Args): Recurrence | null | undefined {
  const said = textIn(args, "repeat");
  if (said === null) return undefined;
  if (said === NEVER) return null;
  const found = (Object.keys(REPEATS) as Recurrence[]).find(
    (one) => REPEATS[one] === said,
  );
  if (!found)
    throw new Refusal(
      `A meeting can repeat ${REPEAT_WORDS.join(", ")}, or never. Nothing else is possible.`,
    );
  return found;
}
/** All of that day counts. Whole days are kept in UTC, and noon is that date nearly everywhere. */
const untilOf = (day: string, allDay: boolean, zone: string) =>
  allDay
    ? `${day}T12:00:00.000Z`
    : new Date(momentOf(day, "23:59", zone) + 59_000).toISOString();

type Wanted = {
  day: string;
  lastDay: string | null;
  start: string | null;
  end: string | null;
  minutes: number | null;
  allDay: boolean;
};
function wantedIn(args: Args) {
  const given = args.minutes;
  const minutes = given === undefined || given === null ? null : Number(given);
  if (
    minutes !== null &&
    !(Number.isInteger(minutes) && minutes > 0 && minutes <= 14 * 24 * 60)
  )
    throw new Refusal('"minutes" is a length, such as 45.');
  return {
    day: dayIn(args, "day"),
    lastDay: dayIn(args, "last_day"),
    start: timeIn(args, "start"),
    end: timeIn(args, "end"),
    minutes,
    allDay: typeof args.all_day === "boolean" ? args.all_day : null,
  };
}

function timingOf(wanted: Wanted, zone: string): Timing {
  const { day, allDay, start, end, minutes } = wanted;
  const lastDay = wanted.lastDay ?? day;
  if (lastDay < day) throw new Refusal("Its last day is before its first.");
  if (allDay)
    return {
      startAt: `${day}T00:00:00.000Z`,
      endAt: `${dayPlus(lastDay, 1)}T00:00:00.000Z`,
      allDay,
    };
  if (!start)
    throw new Refusal(
      "Nobody said when it starts. Ask for the time, or whether it lasts all day.",
    );
  const from = momentOf(day, start, zone);
  const to = end
    ? momentOf(lastDay, end, zone)
    : from + (minutes ?? 0) * MINUTE;
  if (to <= from)
    throw new Refusal(
      'It would end before it starts. If it ends on another day, "last_day" says which.',
    );
  return {
    startAt: new Date(from).toISOString(),
    endAt: new Date(to).toISOString(),
    allDay,
  };
}

/** What the app's form shows next to guests: whoever has something else then. */
function busyLines(
  calendar: Calendar,
  timing: Timing,
  ids: ReadonlySet<string>,
  own: string | null,
  label: string,
): Line[] {
  if (timing.allDay) return [];
  const { timezone: zone } = calendar;
  const { day, lastDay } = daysOf(timing, zone);
  const busy = occasions(calendar, day, lastDay).flatMap((one) => {
    const isThen =
      !one.allDay &&
      one.meeting.id !== own &&
      Date.parse(one.startAt) < Date.parse(timing.endAt) &&
      Date.parse(one.endAt) > Date.parse(timing.startAt);
    if (!isThen) return [];
    const from = clockOf(Date.parse(one.startAt), zone).time;
    const to = clockOf(Date.parse(one.endAt), zone).time;
    return one.meeting.attendees
      .filter(({ id, response }) => ids.has(id) && response !== "NO")
      .map(
        (person) =>
          `${nameOf(person)}, ${from}–${to}: ${short(titleOf(one.meeting))}`,
      );
  });
  return busy.length > 0
    ? [{ label, after: listed(busy, 1_500).replaceAll(", and", " and") }]
    : [];
}

const hasDate = (meeting: Repeating) =>
  !meeting.recurrence ||
  !meeting.recurrenceUntil ||
  Date.parse(meeting.recurrenceUntil) >= Date.parse(meeting.startAt);

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Whose bot it is, as a member who may do this in the app. */
function ownerOf(
  calendar: Calendar,
  { readers }: AssistantContext,
  meeting: Meeting | null,
): Member {
  const owner = findById(calendar.members, readers[0] ?? "");
  if (!owner)
    throw new Refusal(
      "Whoever this bot belongs to isn't a member of this calendar, so the bot can't change it either. They can join it in the Calendar.",
    );
  if (!may(calendar, owner.id, meeting))
    throw new Refusal(
      meeting
        ? `${nameOf(owner)}, whose bot this is, may not change this meeting: only who added it, and the calendar's owners and admins, may.`
        : `${nameOf(owner)}, whose bot this is, is a guest in this calendar. Guests can't add meetings, so the bot can't either.`,
    );
  return owner;
}

/**
 * Power Chat asks whether somebody may say yes, by the calendar's roles: `may`
 * below. An older one lets whoever can write to the drive, so it is asked here
 * again.
 */
async function wasAllowed(
  ctx: ChangeContext,
  calendar: Calendar,
  meeting: Meeting | null,
): Promise<void> {
  const { decided } = ctx.by;
  const names = await ctx.names(ctx.readers);
  // A name isn't somebody for sure: everybody who has it must be allowed.
  const people = ctx.readers.filter(
    (one) => names.get(one) === decided || one === decided.toLowerCase(),
  );
  if (
    people.length === 0 ||
    !people.every((one) => may(calendar, one, meeting))
  )
    throw new Refusal(
      `Nothing was changed: ${oneLine(decided).slice(0, 60)} may not do this in the Calendar${meeting ? ": only who added the meeting, and the calendar's owners and admins, may" : ""}.`,
    );
}

/** What was stored, for whoever said yes. */
function storedText(meeting: Meeting, zone: string, how: string): string {
  const repeats = repeatsOf(meeting, zone);
  const people = meeting.attendees.filter((one) => !isOutside(one)).map(nameOf);
  return [
    `“${short(titleOf(meeting))}” ${how}: ${whenOf(meeting, zone)}${repeats ? `, ${repeats}` : ""}.`,
    people.length > 0 ? `With ${listed(people)}.` : "",
    meeting.conference === "ROOM"
      ? meeting.roomId
        ? "It has its own online room."
        : "Its online room couldn't be made: open the meeting in the Calendar and save it once more."
      : "",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Into its room, for everybody who may open the calendar, and to its card. */
function linksTo({ id, conference, roomId }: Meeting): Link[] {
  const at = (name: string, value: string) =>
    `?${new URLSearchParams({ [name]: value }).toString()}`;
  return [
    ...(conference === "ROOM" && roomId
      ? [{ label: "Join the call", at: at("meet", roomId) }]
      : []),
    { label: "Open the meeting", at: at("event", id) },
  ];
}
const stored = (meeting: Meeting, zone: string, how: string): Done => ({
  text: storedText(meeting, zone, how),
  links: linksTo(meeting),
});

/**
 * Runs a mutation and says how the meeting is stored. A meeting is saved
 * before its room is made, so a failure isn't the end of it: what is there
 * then counts.
 */
async function storedAfter(
  ctx: ChangeContext,
  field: string,
  variables: Record<string, unknown>,
  isSaved: (meeting: Meeting | undefined) => boolean,
): Promise<{ meeting: Meeting; zone: string }> {
  let calendar: Calendar;
  try {
    const got = await ctx.change("calendar-api", mutationOf(field, variables), {
      driveId: ctx.driveId,
      ...variables,
    });
    calendar = asCalendar(got[field]);
  } catch (error) {
    ({ calendar } = await open(ctx));
    if (!isSaved(calendar.events.find(({ id }) => id === variables.id)))
      throw error;
  }
  const meeting = calendar.events.find(({ id }) => id === variables.id);
  if (!meeting || !isSaved(meeting))
    throw new Refusal(
      "The Calendar took it, but it isn't stored as proposed. Look at the meeting in the Calendar.",
    );
  return { meeting, zone: calendar.timezone };
}

const holds = (meeting: Meeting, input: Record<string, unknown>) =>
  ["startAt", "endAt", "allDay", "recurrence", "recurrenceUntil"].every(
    (name) =>
      input[name] === undefined ||
      input[name] === meeting[name as keyof Meeting],
  );

const TYPES: Record<string, string> = {
  id: "String!",
  title: "String",
  startAt: "String",
  endAt: "String",
  allDay: "Boolean",
  timezone: "String",
  location: "String",
  description: "String",
  conference: "String",
  recurrence: "String",
  recurrenceUntil: "String",
  reminderMinutes: "Int",
  attendeeIds: "[String!]",
  guestEmails: "[String!]",
  attends: "Boolean",
  response: "String!",
};
const NEW_NEEDS = ["title", "startAt", "endAt", "allDay"];
/** Names only what is given: whatever is named and empty would be cleared. */
function mutationOf(field: string, given: Record<string, unknown>): string {
  const names = Object.keys(given);
  const typeOf = (name: string) =>
    field === ADD && NEW_NEEDS.includes(name) ? `${TYPES[name]}!` : TYPES[name];
  return `mutation Change($driveId: String!, ${names.map((name) => `$${name}: ${typeOf(name)}`).join(", ")}) {
    ${field}(driveId: $driveId, ${names.map((name) => `${name}: $${name}`).join(", ")}) { ${FIELDS} }
  }`;
}

// ---- Add ----

async function planAdd(args: Args, ctx: AssistantContext): Promise<Plan> {
  const { calendar, live } = await open(ctx);
  const { timezone: zone } = calendar;
  const owner = ownerOf(calendar, ctx, null);
  const isAlone = ctx.readers.length === 1;
  const title = sentIn(args, "title", MOST_TITLE);
  if (!title) throw new Refusal("The meeting has no title yet. Ask for one.");
  const wanted = wantedIn(args);
  const { day } = wanted;
  if (!day) throw new Refusal("Nobody said on which day it is. Ask.");
  if (day < clockOf(ctx.now, zone).day)
    throw new Refusal(
      `${longDay(day)} is over. Ask which day is meant; what is over is added in the Calendar itself.`,
    );
  const allDay = wanted.allDay ?? false;
  if (!allDay && wanted.start && !wanted.end && !wanted.minutes)
    throw new Refusal(
      `Nobody said how long it takes. Ask, and say that ${calendar.defaultDurationMinutes} minutes are usual in this calendar.`,
    );
  const timing = timingOf({ ...wanted, day, allDay }, zone);

  const named = await membersNamed(calendar, ctx, textsIn(args, "people"));
  if (!isAlone && named.length === 0)
    throw new Refusal("Nobody said who takes part. Ask for their names.");
  const others = named.filter((one) => one !== owner);
  const people = isAlone ? [owner, ...others] : named;
  if (people.length > MOST_PEOPLE)
    throw new Refusal(`A meeting has room for ${MOST_PEOPLE} people.`);

  const recurrence = repeatIn(args) ?? null;
  const until = dayIn(args, "repeat_until");
  if (until && !recurrence)
    throw new Refusal("It has an end of its repeats, but no repeats. Ask.");
  if (until && until < day)
    throw new Refusal("Its repeats would end before it begins. Ask.");
  const call = textIn(args, "call");
  if (call === "online room" && !live)
    throw new Refusal(
      "Video calls aren't set up on this Switchboard, so nobody could join an online room.",
    );
  const conference = live && call !== "none" ? "ROOM" : "NONE";
  const given = reminderIn(args);
  const reminder = given === undefined ? USUAL_REMINDER : given;
  const place = sentIn(args, "place", MOST_PLACE);
  const notes = sentIn(args, "notes", MOST_NOTES);
  const recurrenceUntil =
    recurrence && until ? untilOf(until, allDay, zone) : null;
  const repeats = repeatsOf({ recurrence, recurrenceUntil }, zone);

  return {
    title: `Add “${short(title)}” to the calendar`,
    lines: [
      { label: "Title", after: title },
      { label: repeats ? "First date" : "When", after: whenOf(timing, zone) },
      ...(repeats ? [{ label: "Repeats", after: upper(repeats) }] : []),
      {
        label: "People",
        after: `${people.map(nameOf).join(", ")}. ${isAlone ? "You are put down as coming; everybody else can say in the Calendar whether they come" : "Each of them can say in the Calendar whether they come"}.`,
      },
      ...busyLines(
        calendar,
        timing,
        new Set(people.map(({ id }) => id)),
        null,
        repeats ? "Busy on the first date" : "Busy then",
      ),
      ...(place ? [{ label: "Place", after: place }] : []),
      ...(notes ? [{ label: "Notes", after: notes }] : []),
      {
        label: "Call",
        after: conference === "ROOM" ? "Its own online room" : "None",
      },
      { label: "Reminder", after: reminderText(reminder) },
      ...(isAlone
        ? []
        : [
            {
              label: "Added by",
              after: `${nameOf(owner)}, whose bot this is. They and the calendar's admins can change it later.`,
            },
          ]),
    ],
    about: calendar.calendarId,
    todo: {
      title,
      ...timing,
      timezone: zone,
      location: place,
      description: notes,
      conference,
      recurrence,
      recurrenceUntil,
      reminderMinutes: reminder,
      attendeeIds: people.map(({ id }) => id),
      attends: isAlone,
    },
  };
}

async function runAdd(todo: unknown, ctx: ChangeContext): Promise<Done> {
  const input = todo as Record<string, unknown>;
  const { calendar } = await open(ctx);
  await wasAllowed(ctx, calendar, null);
  // Made of the change, so that doing it again finds what is there.
  const id = `evt-${createHash("sha256").update(ctx.changeId).digest("hex").slice(0, 32)}`;
  const before = calendar.events.find((one) => one.id === id);
  if (before)
    return stored(before, calendar.timezone, "is in the calendar already");
  const { meeting, zone } = await storedAfter(
    ctx,
    ADD,
    { id, ...input },
    (one) => one !== undefined && holds(one, input),
  );
  return stored(meeting, zone, "is in the calendar");
}

// ---- Change ----

type ChangeTodo = {
  id: string;
  basis: string;
  input: Record<string, unknown>;
  add: string[];
  remove: string[];
};

/** All that a card says of a meeting. An answer to it changes nothing of that. */
const basisOf = ({ updatedAt: _, attendees, ...meeting }: Meeting) =>
  createHash("sha256")
    .update(JSON.stringify([meeting, attendees.map(({ id }) => id)]))
    .digest("hex");

/**
 * The first date of all, once one of its dates goes to another time. The app
 * moves all by the same amount; counted here in days and on the clock, so that
 * it stays right where clocks change in between.
 */
function firstMoved(meeting: Meeting, from: Timing, to: Timing): Timing {
  const zone = meeting.timezone;
  const length = Date.parse(to.endAt) - Date.parse(to.startAt);
  const [was, is, first] = [from, to, meeting].map(({ startAt, allDay }) =>
    clockOf(Date.parse(startAt), allDay ? "UTC" : zone),
  );
  const day = dayPlus(first.day, daysBetween(was.day, is.day));
  const startAt = to.allDay
    ? utcOf(day)
    : fromWallClock(
        { ...wallClock(Date.parse(to.startAt), zone), ...dateIn(day) },
        zone,
      );
  return {
    startAt: new Date(startAt).toISOString(),
    endAt: new Date(startAt + length).toISOString(),
    allDay: to.allDay,
  };
}
const dateIn = (day: string) => {
  const [y, m, d] = day.split("-").map(Number);
  return { y, m, d };
};

async function planChange(args: Args, ctx: AssistantContext): Promise<Plan> {
  const { calendar, live } = await open(ctx);
  const { timezone: zone } = calendar;
  const meeting = meetingIn(calendar, args);
  ownerOf(calendar, ctx, meeting);
  const lines: Line[] = [];
  const input: Record<string, unknown> = {};

  const title = sentIn(args, "title", MOST_TITLE);
  if (title && title !== meeting.title) {
    input.title = title;
    lines.push({ label: "Title", before: titleOf(meeting), after: title });
  }

  const wanted = wantedIn(args);
  const isMoved = Object.values(wanted).some((one) => one !== null);
  const on = dayIn(args, "on");
  let timing: Timing = meeting;
  if (isMoved) {
    if (meeting.recurrence && !on && (wanted.day ?? wanted.lastDay))
      throw new Refusal(
        'This meeting repeats. Say with "on" which of its dates goes to the new day; all others move with it.',
      );
    const from = on
      ? occasions({ ...calendar, events: [meeting] }, on, on).find(
          (one) => daysOf(one, zone).day === on,
        )
      : meeting;
    if (!from) throw new Refusal(`This meeting isn't on ${longDay(on ?? "")}.`);
    const to = movedTo(from, wanted, zone);
    timing = meeting.recurrence ? firstMoved(meeting, from, to) : to;
    if (whenOf(timing, zone) !== whenOf(meeting, zone)) {
      if (meeting.recurrence && on)
        lines.push({
          label: "This date",
          before: whenOf(from, zone),
          after: whenOf(to, zone),
        });
      lines.push({
        label: meeting.recurrence ? "All dates, from the first" : "When",
        before: whenOf(meeting, zone),
        after: whenOf(timing, zone),
      });
      Object.assign(input, timing);
      // Only what was asked for: it may be over, but it can't go there.
      if (daysOf(to, zone).day < clockOf(ctx.now, zone).day && wanted.day)
        throw new Refusal(`${longDay(wanted.day)} is over. Ask what is meant.`);
    }
  }

  const repeat = repeatIn(args);
  const recurrence = repeat === undefined ? meeting.recurrence : repeat;
  const untilGiven = textIn(args, "repeat_until");
  const until =
    untilGiven === NEVER ? null : untilGiven && dayIn(args, "repeat_until");
  if (untilGiven && !recurrence)
    throw new Refusal("This meeting doesn't repeat, so its repeats can't end.");
  const after = {
    ...timing,
    timezone: meeting.timezone,
    recurrence,
    recurrenceUntil: !recurrence
      ? null
      : untilGiven === null
        ? meeting.recurrenceUntil
        : until && untilOf(until, timing.allDay, zone),
  };
  const [repeatsBefore, repeatsAfter] = [meeting, after].map(
    (one) => repeatsOf(one, zone) ?? "doesn't repeat",
  );
  if (repeatsBefore !== repeatsAfter) {
    input.recurrence = after.recurrence;
    input.recurrenceUntil = after.recurrenceUntil;
    lines.push({
      label: "Repeats",
      before: upper(repeatsBefore),
      after: upper(repeatsAfter),
    });
  }
  if (!hasDate(after))
    throw new Refusal(
      `Its repeats end on ${longDay(untilDayOf(after.recurrenceUntil ?? "", zone))}, so no date would be left. Ask what is meant.`,
    );

  const add = (
    await membersNamed(calendar, ctx, textsIn(args, "add_people"))
  ).filter(({ id }) => !meeting.attendees.some((one) => one.id === id));
  const remove = (
    await membersNamed(calendar, ctx, textsIn(args, "remove_people"))
  ).filter(({ id }) => meeting.attendees.some((one) => one.id === id));
  if (remove.some(({ id }) => id === meeting.createdBy))
    throw new Refusal(
      "Whoever added a meeting can't be taken off it. They can answer that they aren't coming.",
    );
  if (meeting.attendees.length + add.length - remove.length > MOST_PEOPLE)
    throw new Refusal(`A meeting has room for ${MOST_PEOPLE} people.`);
  if (add.length > 0)
    lines.push({
      label: "Also invited",
      after: `${add.map(nameOf).join(", ")}. They answer in the Calendar.`,
    });
  if (remove.length > 0)
    lines.push({
      label: "No longer invited",
      after: remove.map(nameOf).join(", "),
    });

  const place = sentIn(args, "place", MOST_PLACE);
  if (place && place !== meeting.location) {
    input.location = place === "none" ? null : place;
    lines.push({
      label: "Place",
      before: meeting.location ? words(oneLine(meeting.location)) : "None",
      after: place === "none" ? "None" : place,
    });
  }
  const call = textIn(args, "call");
  const conference = call && (call === "none" ? "NONE" : "ROOM");
  if (conference && conference !== meeting.conference) {
    if (conference === "ROOM" && !live)
      throw new Refusal(
        "Video calls aren't set up on this Switchboard, so nobody could join an online room.",
      );
    const calls = { ROOM: "Its own online room", LINK: "A link", NONE: "None" };
    input.conference = conference;
    lines.push({
      label: "Call",
      before: calls[meeting.conference],
      after: calls[conference],
    });
  }
  const reminder = reminderIn(args);
  const reminderBefore = meeting.reminders[0]?.minutesBefore ?? null;
  if (reminder !== undefined && reminder !== reminderBefore) {
    input.reminderMinutes = reminder;
    lines.push({
      label: "Reminder",
      before: reminderText(reminderBefore),
      after: reminderText(reminder),
    });
  }
  if (lines.length === 0)
    throw new Refusal(
      "Nothing would change: the meeting is like that already, or it wasn't said what is to change.",
    );

  const gone = new Set(remove.map(({ id }) => id));
  const stay = meeting.attendees.map(({ id }) => id);
  const busy =
    input.startAt || add.length > 0
      ? busyLines(
          calendar,
          timing,
          new Set(
            [...(input.startAt ? stay : []), ...add.map(({ id }) => id)].filter(
              (id) => !gone.has(id),
            ),
          ),
          meeting.id,
          meeting.recurrence ? "Busy on the first date" : "Busy then",
        )
      : [];
  return {
    title: `Change “${short(titleOf(meeting))}”`,
    lines: [
      ...("startAt" in input
        ? []
        : [{ label: "Meeting", after: whenOf(meeting, zone) }]),
      ...lines,
      ...busy,
      ...(meeting.recurrence
        ? [
            {
              label: "All dates",
              after:
                "This is for all dates of this meeting, also those that are over.",
            },
          ]
        : []),
      ...whoMay(calendar, meeting, ctx),
    ],
    about: basisOf(meeting),
    todo: {
      id: meeting.id,
      basis: basisOf(meeting),
      input,
      add: add.map(({ id }) => id),
      remove: [...gone],
    } satisfies ChangeTodo,
  };
}

/** Where a date goes. What isn't said stays, and a new start keeps the length. */
function movedTo(
  from: Timing,
  wanted: ReturnType<typeof wantedIn>,
  zone: string,
): Timing {
  const allDay = wanted.allDay ?? from.allDay;
  const { day, lastDay } = daysOf(from, zone);
  const newDay = wanted.day ?? day;
  if (allDay)
    return timingOf(
      {
        ...wanted,
        day: newDay,
        allDay,
        lastDay:
          wanted.lastDay ??
          (from.allDay ? dayPlus(newDay, daysBetween(day, lastDay)) : null),
      },
      zone,
    );
  if (from.allDay && !(wanted.start && (wanted.end ?? wanted.minutes)))
    throw new Refusal(
      "It lasted all day so far. Ask when it starts and how long it takes.",
    );
  const clocks = [from.startAt, from.endAt].map(
    (at) => clockOf(Date.parse(at), zone).time,
  );
  const start = wanted.start ?? clocks[0];
  const isLength = wanted.end === null && wanted.lastDay === null;
  return timingOf(
    {
      day: newDay,
      lastDay: wanted.lastDay,
      start,
      end: isLength ? null : (wanted.end ?? clocks[1]),
      minutes:
        wanted.minutes ??
        (Date.parse(from.endAt) - Date.parse(from.startAt)) / MINUTE,
      allDay,
    },
    zone,
  );
}

/** Whom a card can't do without; whoever is alone with their bot is asked anyway. */
function whoMay(
  { members }: Calendar,
  { createdBy }: Meeting,
  { readers }: AssistantContext,
): Line[] {
  const creator = findById(members, createdBy);
  const after = `${creator ? `${nameOf(creator)}, who added it, and the` : "The"} calendar's owners and admins`;
  return readers.length === 1 ? [] : [{ label: "Who can say yes", after }];
}

/** The meeting as it was proposed, once whoever said yes may do this. */
async function stillThere(
  { id, basis }: Pick<ChangeTodo, "id" | "basis">,
  ctx: ChangeContext,
) {
  const { calendar } = await open(ctx);
  const meeting = calendar.events.find((one) => one.id === id);
  if (!meeting || basisOf(meeting) !== basis) throw new Refusal(CHANGED);
  await wasAllowed(ctx, calendar, meeting);
  return meeting;
}

async function runChange(todo: unknown, ctx: ChangeContext): Promise<Done> {
  const { id, basis, input, add, remove } = todo as ChangeTodo;
  const before = await stillThere({ id, basis }, ctx);
  const isAboutPeople = add.length + remove.length > 0;
  const members = before.attendees.filter((one) => !isOutside(one));
  const attendeeIds = [
    ...members.map((one) => one.id).filter((one) => !remove.includes(one)),
    ...add,
  ];
  // Whoever isn't named is off the list, so those from outside go along.
  const guestEmails = before.attendees
    .filter(isOutside)
    .map((one) => one.id.slice("mailto:".length));
  const { meeting, zone } = await storedAfter(
    ctx,
    "calendarUpdateEvent",
    { id, ...input, ...(isAboutPeople ? { attendeeIds, guestEmails } : {}) },
    (one) =>
      one !== undefined &&
      holds(one, input) &&
      one.updatedAt !== before.updatedAt,
  );
  return stored(meeting, zone, "was changed");
}

// ---- Cancel ----

async function planCancel(args: Args, ctx: AssistantContext): Promise<Plan> {
  const { calendar } = await open(ctx);
  const { timezone: zone } = calendar;
  const meeting = meetingIn(calendar, args);
  ownerOf(calendar, ctx, meeting);
  const repeats = repeatsOf(meeting, zone);
  const people = meeting.attendees.filter((one) => !isOutside(one));
  const outside = meeting.attendees.length - people.length;
  return {
    title: `Cancel “${short(titleOf(meeting))}”`,
    lines: [
      {
        label: repeats ? "First date" : "When",
        after: whenOf(meeting, zone),
      },
      ...(repeats
        ? [
            {
              label: "Repeats",
              after: `${upper(repeats)}. All of its dates go, also those that are over`,
            },
          ]
        : []),
      { label: "People", after: people.map(nameOf).join(", ") || "None" },
      {
        label: "Then",
        after: `It is gone from the calendar for everybody, and can't be brought back there. Nobody is written to${outside > 0 ? `: ${outside} from outside have to be told by you` : ""}.`,
      },
      ...whoMay(calendar, meeting, ctx),
    ],
    about: basisOf(meeting),
    todo: { id: meeting.id, basis: basisOf(meeting) },
  };
}

async function runCancel(todo: unknown, ctx: ChangeContext): Promise<Done> {
  const { id, basis } = todo as Pick<ChangeTodo, "id" | "basis">;
  await stillThere({ id, basis }, ctx);
  const { meeting, zone } = await storedAfter(
    ctx,
    "calendarCancelEvent",
    { id },
    (one) => one?.status === "CANCELLED",
  );
  return {
    text: `“${short(titleOf(meeting))}” was cancelled (${whenOf(meeting, zone)}${meeting.recurrence ? ", with all its repeats" : ""}). Nobody was written to.`,
    links: [],
  };
}

// ---- Answer ----

const ANSWERS = { yes: "Coming", no: "Not coming", maybe: "Maybe" } as const;
const answerIn = (text: string | null) =>
  Object.hasOwn(ANSWERS, text ?? "") ? (text as keyof typeof ANSWERS) : null;
const ONLY_OWN =
  "A bot answers an invitation only for the person it belongs to, in a direct conversation with it. Everybody else answers in the Calendar.";

async function planAnswer(args: Args, ctx: AssistantContext): Promise<Plan> {
  if (ctx.readers.length !== 1) throw new Refusal(ONLY_OWN);
  const { calendar } = await open(ctx);
  const { timezone: zone } = calendar;
  const me = findById(calendar.members, ctx.readers[0]);
  if (!me)
    throw new Refusal(
      "You aren't a member of this calendar yet. Join it in the Calendar first.",
    );
  const meeting = meetingIn(calendar, args);
  const answer = answerIn(textIn(args, "answer"));
  if (!answer) throw new Refusal("Ask whether it is yes, no or maybe.");
  const mine = meeting.attendees.find(({ id }) => id === me.id);
  const before = answerIn(mine?.response?.toLowerCase() ?? null);
  if (before === answer) throw new Refusal("That is your answer already.");
  const repeats = repeatsOf(meeting, zone);
  return {
    title: `Answer “${short(titleOf(meeting))}”`,
    lines: [
      { label: "Meeting", after: whenOf(meeting, zone) },
      ...(repeats ? [{ label: "For all dates", after: upper(repeats) }] : []),
      {
        label: "Your answer",
        before: before
          ? ANSWERS[before]
          : mine
            ? "No answer yet"
            : "Not invited",
        after: ANSWERS[answer],
      },
    ],
    about: basisOf(meeting),
    todo: { id: meeting.id, response: answer.toUpperCase(), me: me.id },
  };
}

async function runAnswer(todo: unknown, ctx: ChangeContext): Promise<Done> {
  const { id, response, me } = todo as Record<"id" | "response" | "me", string>;
  if (ctx.readers.length !== 1 || ctx.by.decided !== ctx.by.owner)
    throw new Refusal(ONLY_OWN);
  const { meeting } = await storedAfter(
    ctx,
    "calendarRsvp",
    { id, response },
    (one) =>
      one?.attendees.some(
        (person) => person.id === me && person.response === response,
      ) ?? false,
  );
  const said = answerIn(response.toLowerCase()) ?? "maybe";
  return {
    text: `Your answer to “${short(titleOf(meeting))}” is stored: ${ANSWERS[said].toLowerCase()}.`,
    links: linksTo(meeting),
  };
}

// ---- Who may ----

type May = (
  who: string,
  todo: unknown,
  ctx: AssistantContext,
) => Promise<boolean>;

const mayAdd: May = async (who, _todo, ctx) =>
  may((await open(ctx)).calendar, who, null);

const mayChange: May = async (who, todo, ctx) => {
  const { calendar } = await open(ctx);
  const { id } = todo as Pick<ChangeTodo, "id">;
  // One that is gone meanwhile is nobody's: `run` says then what happened.
  const meeting = calendar.events.find((one) => one.id === id) ?? null;
  return may(calendar, who, meeting);
};

/** Only for oneself. */
const mayAnswer: May = async (who, todo, ctx) =>
  sameId(who, (todo as { me: string }).me) &&
  findById((await open(ctx)).calendar.members, who) !== null;

// ---- What the AI is told ----

const text = (description: string) => ({ type: "string", description });
const MEETING = text("Its ref from listMeetings, or its title");
const PEOPLE = { type: "array", items: { type: "string" } };
const SHARED = {
  all_day: { type: "boolean" },
  last_day: text("Only if it ends on another day"),
  reminder: {
    type: "string",
    enum: REMINDERS,
    description: `Minutes before; ${USUAL_REMINDER} if nobody says`,
  },
};

const callOf = (description: string) => ({
  call: { type: "string", enum: ["online room", "none"], description },
});

const KINDS = [
  {
    name: "addMeeting",
    label: "Add a meeting",
    about:
      "Puts a meeting into the calendar, with its people, repeats and an online room. Whose bot it is stands there as who added it.",
    description:
      "Adds a meeting. Needs a title, a day, a start with a length or an end (or all_day), and who takes part. Ask for what nobody said, and never make it up.",
    properties: {
      title: text("What it is called"),
      day: text("As 2026-12-31"),
      start: text("As 14:30, in the calendar's time zone"),
      end: text("As 15:00; or give minutes"),
      minutes: { type: "integer", description: "Its length; or give end" },
      people: {
        ...PEOPLE,
        description:
          "Members by name, with whoever asks if they take part. In a direct conversation with their own bot they are in it anyway",
      },
      place: text("Where"),
      notes: text("An agenda, if somebody gave one"),
      repeat: { type: "string", enum: REPEAT_WORDS },
      repeat_until: text("The last day of its repeats, if it has one"),
      ...callOf(
        "Leave it out: the meeting then has an online room that its people join. none only if somebody says that they meet in person or want no call",
      ),
      ...SHARED,
    },
    required: ["title", "day", "people"],
    careful: false,
    plan: planAdd,
    may: mayAdd,
    run: runAdd,
  },
  {
    name: "changeMeeting",
    label: "Move or change a meeting",
    about:
      "Changes a meeting's time, title, people, place, repeats, call or reminder. A repeating one changes on all of its dates.",
    description:
      "Changes a meeting. Give only what changes: a new start keeps the length. A repeating meeting changes on all dates.",
    properties: {
      meeting: MEETING,
      on: text(
        "For a repeating meeting that goes to another day: which of its dates is meant, as 2026-12-31",
      ),
      title: text("Its new title"),
      day: text("Its new day, as 2026-12-31"),
      start: text("As 14:30, in the calendar's time zone"),
      end: text("As 15:00"),
      minutes: { type: "integer", description: "Its new length" },
      add_people: { ...PEOPLE, description: "Members by name" },
      remove_people: { ...PEOPLE, description: "Members by name" },
      place: text('Its new place, or "none"'),
      repeat: { type: "string", enum: [...REPEAT_WORDS, NEVER] },
      repeat_until: text(`The last day of its repeats, or "${NEVER}"`),
      ...callOf("Only if somebody said so"),
      ...SHARED,
    },
    required: ["meeting"],
    careful: false,
    plan: planChange,
    may: mayChange,
    run: runChange,
  },
  {
    name: "cancelMeeting",
    label: "Cancel a meeting",
    about:
      "Takes a meeting out of the calendar for everybody, a repeating one with all of its dates.",
    description:
      "Cancels a meeting for everybody. Only if somebody clearly wants that; a repeating meeting goes with all its dates.",
    properties: { meeting: MEETING },
    required: ["meeting"],
    careful: true,
    plan: planCancel,
    may: mayChange,
    run: runCancel,
  },
  {
    name: "answerInvitation",
    label: "Answer an invitation",
    about:
      "Says whether you come to a meeting. Only for yourself, in a direct conversation with your own bot.",
    description:
      "Answers for the person whose bot you are whether they come. Only in a direct conversation with them.",
    properties: {
      meeting: MEETING,
      answer: { type: "string", enum: Object.keys(ANSWERS) },
    },
    required: ["meeting", "answer"],
    careful: false,
    plan: planAnswer,
    may: mayAnswer,
    run: runAnswer,
  },
];

export const calendarChanges = () =>
  KINDS.map(({ properties, required, plan, run, ...kind }) => ({
    ...kind,
    parameters: { type: "object", properties, required },
    async plan(args: Args, ctx: AssistantContext) {
      const { title, lines, about, todo } = await plan(args, ctx);
      return {
        title,
        lines,
        // A chat that doesn't ask `may` goes by the right to write to this.
        touches: [ctx.driveId],
        basis: about,
        todo,
      };
    },
    async run(todo: unknown, ctx: ChangeContext) {
      // The calendar isn't among the drive's nodes, so none is named.
      // A chat that doesn't know links leaves them out.
      return { ...(await run(todo, ctx)), documents: [] };
    },
  }));
