import { expect, it } from "vitest";
import type { CalendarEvent } from "./api.js";
import {
  callOf,
  formOf,
  inputOf,
  isTouched,
  problemOf,
  rangeOf,
  withAllDay,
  withRange,
  withStart,
  type EventForm,
} from "./event-form.js";

const start = new Date("2027-01-06T10:00");
const end = new Date("2027-01-06T11:00");
const me = { id: "0xme", name: "Me", email: null };
const form = formOf({ start, end, allDay: false, guests: [me] }, true);

it("starts as an event with a room, a reminder and oneself", () => {
  expect(form).toMatchObject({
    ...{ title: "", conference: "ROOM", reminder: "10" },
    ...{ startDate: "2027-01-06", startTime: "10:00", endTime: "11:00" },
  });
  expect(rangeOf(form)).toEqual({ start, end });
  expect(
    formOf({ start, end, allDay: false, guests: [] }, false),
  ).toHaveProperty("conference", "NONE");
});

it("keeps the length when the start changes, and waits for a whole date", () => {
  const later = withStart(form, "2027-01-08", "23:30");
  expect([later.endDate, later.endTime]).toEqual(["2027-01-09", "00:30"]);
  expect(withStart(form, "", "10:00")).toMatchObject({ endTime: "11:00" });
  expect(rangeOf(withStart(form, "", "10:00"))).toBeNull();
});

it("counts the last whole day in full, and gives it hours again", () => {
  const days = withAllDay({ ...form, endDate: "2027-01-07" }, true);
  expect(rangeOf(days)).toEqual({
    start: new Date("2027-01-06T00:00"),
    end: new Date("2027-01-08T00:00"),
  });
  const day = formOf(
    {
      start: new Date("2027-01-06T00:00"),
      end: new Date("2027-01-07T00:00"),
      ...{ allDay: true, guests: [] },
    },
    true,
  );
  expect(day.endDate).toBe("2027-01-06");
  expect(withAllDay(day, false)).toMatchObject({
    ...{ startTime: "09:00", endTime: "10:00" },
  });
});

it("asks before typed words go, not before a time does", () => {
  const moved = withRange(form, {
    start: end,
    end: new Date("2027-01-06T12:00"),
  });
  expect(isTouched(moved, form, true)).toBe(false);
  expect(isTouched(moved, form, false)).toBe(true);
  expect(isTouched({ ...moved, title: "Lunch" }, form, true)).toBe(true);
});

it("takes guests away from a private event, and gives them back", () => {
  const range = { start, end };
  const ben = { id: "0xben", name: "Ben", email: null };
  const shared = { ...form, guests: [me, ben] };
  const mine = { ...shared, calendar: "private" as const };
  expect(inputOf(mine, range)).toMatchObject({
    ...{ conference: "NONE", attendeeIds: [], guestEmails: [] },
  });
  expect(inputOf({ ...mine, calendar: "shared" }, range)).toMatchObject({
    ...{ conference: "ROOM", attendeeIds: [me.id, "0xben"] },
  });
  const link = { conference: "LINK", conferenceUrl: "https://a.example/b" };
  expect(inputOf({ ...mine, ...link } as EventForm, range)).toMatchObject(link);
  // The calendar of a new event is chosen again with one press.
  expect(isTouched({ ...form, calendar: "private" }, form, true)).toBe(false);
  expect(isTouched({ ...form, calendar: "private" }, form, false)).toBe(true);
});

it("gives a private event a room only when one was made for it", () => {
  const range = { start, end };
  const mine: EventForm = { ...form, calendar: "private" };
  // A new event of a calendar with calls has one chosen from the start.
  expect(mine.conference).toBe("ROOM");
  expect(callOf(mine)).toBe("NONE");
  const made: EventForm = { ...mine, roomId: "room-1" };
  expect(callOf(made)).toBe("ROOM");
  expect(inputOf(made, range)).toMatchObject({
    ...{ conference: "ROOM", roomId: "room-1" },
  });
  expect(inputOf({ ...made, conference: "NONE" }, range)).toMatchObject({
    ...{ conference: "NONE", roomId: null },
  });
  // The link may have been sent, so it asks before that is lost.
  expect(isTouched(made, mine, true)).toBe(true);
  // The server makes the room of a shared event, and is told of no other.
  expect(inputOf({ ...made, calendar: "shared" }, range)).not.toHaveProperty(
    "roomId",
  );
});

it("keeps the room of a private event, and never takes over a shared one", () => {
  const roomOf = (isPrivate?: true) => {
    const event = {
      ...{ isPrivate, reminders: [], conference: "ROOM", roomId: "room-1" },
    } as unknown as CalendarEvent;
    return formOf({ start, end, allDay: false, guests: [me], event }, true)
      .roomId;
  };
  expect(roomOf(true)).toBe("room-1");
  expect(roomOf()).toBeNull();
});

it("opens a new event in the calendar that is asked for", () => {
  const draft = { start, end, allDay: false, guests: [me] };
  expect(formOf(draft, true).calendar).toBe("shared");
  expect(formOf({ ...draft, calendar: "private" }, true).calendar).toBe(
    "private",
  );
  const event = { isPrivate: true, reminders: [] } as unknown as CalendarEvent;
  expect(formOf({ ...draft, event }, true).calendar).toBe("private");
});

it("says what is wrong, and hands over what is right", () => {
  expect(problemOf({ ...form, endTime: "09:00" })).toMatch(/ends before/);
  const link = { ...form, conference: "LINK" as const, conferenceUrl: "zoom" };
  expect(problemOf(link)).toMatch(/full link/);
  expect(problemOf(form)).toBeNull();
  const anna = {
    id: "mailto:anna@a.example",
    name: "anna",
    email: "anna@a.example",
  };
  expect(
    inputOf(
      { ...form, title: "  ", guests: [me, anna] },
      { start, end },
      "UTC",
    ),
  ).toMatchObject({
    ...{ title: "Untitled", startAt: start.toISOString(), timezone: "UTC" },
    ...{ attendeeIds: ["0xme"], guestEmails: ["anna@a.example"] },
    ...{ reminderMinutes: 10, recurrence: null, conferenceUrl: null },
  });
});
