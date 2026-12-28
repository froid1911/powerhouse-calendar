import { describe, expect, it } from "vitest";
import { eventToIcs } from "./ics.js";
import { overlapColumns, tileGrid } from "./layout.js";
import { fromWallClock, occurrences, type Repeating } from "./recurrence.js";

const berlin: Repeating = {
  startAt: "2027-03-22T09:00:00.000Z", // Monday 10:00 in Berlin, winter time
  endAt: "2027-03-22T09:30:00.000Z",
  allDay: false,
  timezone: "Europe/Berlin",
  recurrence: "WEEKLY",
  recurrenceUntil: null,
};
const range = (from: string, to: string) =>
  [Date.parse(from), Date.parse(to)] as const;
const starts = (event: Repeating, from: string, to: string) =>
  occurrences(event, ...range(from, to)).map((item) => item.startAt);

describe("occurrences", () => {
  it("keeps the wall-clock time over a daylight saving change", () => {
    expect(
      starts(berlin, "2027-03-20T00:00:00Z", "2027-04-06T00:00:00Z"),
    ).toEqual([
      "2027-03-22T09:00:00.000Z",
      "2027-03-29T08:00:00.000Z",
      "2027-04-05T08:00:00.000Z",
    ]);
  });

  it("finds occurrences years after the first one", () => {
    expect(
      starts(
        { ...berlin, recurrence: "DAILY" },
        "2037-01-05T00:00:00Z",
        "2037-01-06T00:00:00Z",
      ),
    ).toEqual(["2037-01-05T09:00:00.000Z"]);
    expect(
      starts(
        { ...berlin, recurrence: "YEARLY" },
        "2040-01-01T00:00:00Z",
        "2041-01-01T00:00:00Z",
      ),
    ).toHaveLength(1);
    expect(
      starts(
        { ...berlin, recurrence: "MONTHLY" },
        "2030-01-01T00:00:00Z",
        "2030-03-01T00:00:00Z",
      ),
    ).toHaveLength(2);
  });

  it("skips weekends and dates a month doesn't have", () => {
    expect(
      starts(
        { ...berlin, recurrence: "WEEKDAYS" },
        "2027-03-26T00:00:00Z",
        "2027-03-30T00:00:00Z",
      ),
    ).toHaveLength(2);
    const last = {
      ...berlin,
      startAt: "2027-01-31T09:00:00.000Z",
      endAt: "2027-01-31T10:00:00.000Z",
      recurrence: "MONTHLY" as const,
    };
    expect(
      starts(last, "2027-01-01T00:00:00Z", "2027-04-30T00:00:00Z").map((at) =>
        at.slice(0, 10),
      ),
    ).toEqual(["2027-01-31", "2027-03-31"]);
  });

  it("stops at the end date and shows a single event once", () => {
    expect(
      starts(
        { ...berlin, recurrenceUntil: "2027-03-29T21:59:59.000Z" },
        "2027-03-01T00:00:00Z",
        "2027-05-01T00:00:00Z",
      ),
    ).toHaveLength(2);
    expect(
      starts(
        { ...berlin, recurrence: null },
        "2027-03-22T09:15:00Z",
        "2027-03-23T00:00:00Z",
      ),
    ).toHaveLength(1);
    expect(
      starts(
        { ...berlin, recurrence: null },
        "2027-03-22T09:30:00Z",
        "2027-03-23T00:00:00Z",
      ),
    ).toHaveLength(0);
    expect(
      starts(
        { ...berlin, endAt: berlin.startAt },
        "2027-03-01T00:00:00Z",
        "2027-05-01T00:00:00Z",
      ),
    ).toEqual([]);
  });

  it("reads an unknown timezone as UTC", () => {
    expect(
      fromWallClock({ y: 2027, m: 1, d: 1, h: 5, min: 0 }, "Nowhere/None"),
    ).toBe(Date.UTC(2027, 0, 1, 5));
  });
});

describe("layout", () => {
  it("shares the width only between events that overlap", () => {
    expect(
      overlapColumns([
        { start: 0, end: 60 },
        { start: 30, end: 90 },
        { start: 60, end: 120 },
        { start: 120, end: 150 },
      ]),
    ).toEqual([
      { column: 0, columns: 2 },
      { column: 1, columns: 2 },
      { column: 0, columns: 2 },
      { column: 0, columns: 1 },
    ]);
  });

  it("fills the stage with tiles", () => {
    expect(tileGrid(1, 1600, 900).columns).toBe(1);
    expect(tileGrid(2, 1600, 900).columns).toBe(2);
    expect(tileGrid(4, 1600, 900).columns).toBe(2);
    expect(tileGrid(2, 400, 900).columns).toBe(1);
    const grid = tileGrid(5, 1600, 900);
    expect(grid.columns * grid.tileWidth).toBeLessThanOrEqual(1600);
  });
});

describe("eventToIcs", () => {
  const event = {
    ...berlin,
    id: "evt-1",
    title: "Plan; review, ship",
    description: "Line one\nLine two",
    location: null,
    updatedAt: "2027-03-01T00:00:00.000Z",
    createdBy: "ada",
    attendees: [
      { id: "ada", name: "Ada", email: "ada@example.com" },
      { id: "mailto:lin", name: "Lin", email: "lin@example.com" },
    ],
  };

  it("escapes text and folds long lines", () => {
    const ics = eventToIcs(event, {
      url: "https://calendar.example.com/d/team?meet=room",
    });
    expect(ics).toContain("SUMMARY:Plan\\; review\\, ship\r\n");
    expect(ics).toContain("DTSTART;TZID=Europe/Berlin:20270322T100000\r\n");
    expect(ics).toContain("RRULE:FREQ=WEEKLY\r\n");
    expect(ics.replace(/\r\n /g, "")).toContain(
      "Line one\\nLine two\\n\\nJoin the video call: https://",
    );
    for (const line of ics.split("\r\n"))
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
  });

  it("names nobody, as guests get the file", () => {
    const ics = eventToIcs(event).replace(/\r\n /g, "");
    expect(ics).not.toMatch(/ATTENDEE|ORGANIZER|mailto:|example\.com|Ada/);
  });

  it("writes all-day and single events", () => {
    const allDay = eventToIcs({
      ...event,
      allDay: true,
      startAt: "2027-03-22T00:00:00.000Z",
      endAt: "2027-03-23T00:00:00.000Z",
      recurrenceUntil: "2027-04-22T00:00:00.000Z",
    });
    expect(allDay).toContain(
      "DTSTART;VALUE=DATE:20270322\r\nDTEND;VALUE=DATE:20270323",
    );
    expect(allDay).toContain("UNTIL=20270422");
    expect(eventToIcs({ ...event, recurrence: null })).toContain(
      "DTSTART:20270322T090000Z",
    );
  });
});
