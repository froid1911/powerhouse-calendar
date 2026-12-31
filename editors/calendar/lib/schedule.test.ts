import { describe, expect, it } from "vitest";
import type { CalendarEvent } from "./api.js";
import { atMinute, dateOf, entryAt, initials, inRows } from "./schedule.js";

const event = (more: Partial<CalendarEvent> = {}) =>
  ({
    ...{ id: "evt-1@x", title: "Standup", status: "PLANNED", allDay: false },
    startAt: "2027-03-01T09:00:00.000Z",
    endAt: "2027-03-01T09:30:00.000Z",
    ...{ timezone: "UTC", recurrence: null, recurrenceUntil: null },
    ...more,
  }) as CalendarEvent;
const NOW = new Date("2027-03-10T12:00:00.000Z");
const startsAt = (of: CalendarEvent, on: string | null) =>
  entryAt(of, on, NOW)?.start.toISOString();

describe("a link to an event", () => {
  it("leads to it, also once it is over", () => {
    expect(startsAt(event(), null)).toBe("2027-03-01T09:00:00.000Z");
  });

  it("leads to the date of a repeating one that was copied", () => {
    const daily = event({ recurrence: "WEEKDAYS" });
    const entry = entryAt(daily, "2027-03-04", NOW)!;
    expect(entry.start.toISOString()).toBe("2027-03-04T09:00:00.000Z");
    expect(dateOf(entry)).toBe("2027-03-04");
  });

  it("leads to the next date where none is named, or it isn't on then", () => {
    const daily = event({ recurrence: "WEEKDAYS" });
    for (const on of [null, "2027-03-06", "nonsense"])
      expect(startsAt(daily, on)).toBe("2027-03-11T09:00:00.000Z");
    // All of its dates are over.
    const ended = { recurrenceUntil: "2027-03-05T23:00:00.000Z" };
    expect(startsAt(event({ recurrence: "DAILY", ...ended }), null)).toBe(
      "2027-03-01T09:00:00.000Z",
    );
  });

  it("leads nowhere once it was cancelled", () => {
    expect(entryAt(event({ status: "CANCELLED" }), null, NOW)).toBeNull();
  });

  it("finds one that lasts all day on its own day", () => {
    const day = event({
      ...{ allDay: true, recurrence: "WEEKLY" },
      startAt: "2027-03-01T00:00:00.000Z",
      endAt: "2027-03-02T00:00:00.000Z",
    });
    expect(dateOf(entryAt(day, "2027-03-08", NOW)!)).toBe("2027-03-08");
  });
});

describe("initials", () => {
  it("are those of the name, not of what the server adds to a guest's", () => {
    expect(initials("Anna Guest (guest)")).toBe("AG");
    expect(initials("Anna (guest)")).toBe("A");
    expect(initials("Olive")).toBe("O");
  });
});

it("says how many whole-day events don't fit, on each of their days", () => {
  const away = [0, 1, 2].map((lane) => ({ lane, start: 0, end: 5 }));
  const { shown, more } = inRows(
    [...away, { lane: 3, start: 0, end: 1 }],
    3,
    7,
  );
  expect(shown).toEqual(away.slice(0, 2));
  expect(more).toEqual([2, 1, 1, 1, 1, 0, 0]);
  expect(inRows(away, 3, 7)).toEqual({ shown: away, more: Array(7).fill(0) });
});

it("takes a time from the clock on the day the clocks change", () => {
  // Whatever the zone, 14:00 is 14:00 on each day of a year.
  for (let day = 1; day <= 365; day++)
    expect(atMinute(new Date(2027, 0, day), 14 * 60).getHours()).toBe(14);
});
