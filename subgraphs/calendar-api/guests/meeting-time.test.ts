/** When a link opens and closes, for every kind of date. */
import { describe, expect, it } from "vitest";
import type { Repeating } from "../../../lib/recurrence.js";
import { lastOver, meetingTime } from "./meeting-time.js";

const event = (more: Partial<Repeating> = {}): Repeating => ({
  startAt: "2027-03-02T14:00:00.000Z",
  endAt: "2027-03-02T15:00:00.000Z",
  allDay: false,
  timezone: "Europe/Berlin",
  recurrence: null,
  recurrenceUntil: null,
  ...more,
});
const at = (one: Repeating, now: string, endedAt: string | null = null) => {
  const { phase, startsAt } = meetingTime(one, endedAt, Date.parse(now));
  return startsAt ? `${phase} ${startsAt.slice(0, 16)}` : phase;
};

describe("one date", () => {
  it.each([
    ["2027-03-02T13:29:59Z", "EARLY"],
    ["2027-03-02T13:30:00Z", "OPEN"],
    ["2027-03-02T14:30:00Z", "OPEN"],
    ["2027-03-02T16:59:59Z", "OPEN"],
    ["2027-03-02T17:00:00Z", "OVER"],
    ["2029-01-01T00:00:00Z", "OVER"],
  ])("at %s: %s", (now, phase) => {
    expect(at(event(), now)).toBe(`${phase} 2027-03-02T14:00`);
  });

  it("closes when the call ends, and opens when somebody starts it again", () => {
    const ended = "2027-03-02T14:20:00Z";
    expect(at(event(), "2027-03-02T14:21:00Z", ended)).toContain("OVER");
    expect(at(event(), "2027-03-02T14:21:00Z", null)).toContain("OPEN");
  });

  it("doesn't take an earlier call in the same room for this one", () => {
    const now = "2027-03-02T14:01:00Z";
    expect(at(event(), now, "2027-03-02T13:50:00Z")).toContain("OPEN");
    expect(at(event(), now, "2027-02-23T15:00:00Z")).toContain("OPEN");
  });

  it("crosses midnight", () => {
    const late = event({
      startAt: "2027-03-02T22:30:00.000Z",
      endAt: "2027-03-03T00:30:00.000Z",
    });
    expect(at(late, "2027-03-03T00:15:00Z")).toBe("OPEN 2027-03-02T22:30");
    expect(at(late, "2027-03-03T02:30:00Z")).toBe("OVER 2027-03-02T22:30");
  });

  it("lasts for days", () => {
    const long = event({ endAt: "2027-03-05T15:00:00.000Z" });
    expect(at(long, "2027-03-04T03:00:00Z")).toBe("OPEN 2027-03-02T14:00");
  });

  it("is over when its times make no sense", () => {
    expect(at(event({ endAt: "nonsense" }), "2027-03-02T14:30:00Z")).toContain(
      "OVER",
    );
  });
});

describe("a repeating event", () => {
  const weekly = event({ recurrence: "WEEKLY" });

  it("opens for each date, and tells the next one in between", () => {
    expect(at(weekly, "2027-03-02T14:00:00Z")).toBe("OPEN 2027-03-02T14:00");
    expect(at(weekly, "2027-03-02T17:00:00Z")).toBe("EARLY 2027-03-09T14:00");
    expect(at(weekly, "2027-03-09T13:45:00Z")).toBe("OPEN 2027-03-09T14:00");
  });

  it("isn't over for ever when one date's call ends", () => {
    const ended = "2027-03-02T14:40:00Z";
    expect(at(weekly, "2027-03-02T14:41:00Z", ended)).toContain("OVER");
    expect(at(weekly, "2027-03-02T17:00:00Z", ended)).toContain("EARLY");
    expect(at(weekly, "2027-03-09T14:00:00Z", ended)).toContain("OPEN");
  });

  it("stays at its own clock time when summer time begins and ends", () => {
    // 15:00 in Berlin is 14:00 UTC until 28 March 2027, and 13:00 after it.
    expect(at(weekly, "2027-03-29T00:00:00Z")).toBe("EARLY 2027-03-30T13:00");
    expect(at(weekly, "2027-03-30T12:30:00Z")).toBe("OPEN 2027-03-30T13:00");
    expect(at(weekly, "2027-11-01T00:00:00Z")).toBe("EARLY 2027-11-02T14:00");
  });

  it("ends with its last date", () => {
    const some = event({
      recurrence: "WEEKLY",
      recurrenceUntil: "2027-03-10T00:00:00.000Z",
    });
    expect(at(some, "2027-03-09T14:00:00Z")).toContain("OPEN");
    expect(at(some, "2027-03-09T17:00:00Z")).toBe("OVER");
  });

  it("finds a date that comes seldom", () => {
    const leap = event({
      startAt: "2096-02-29T10:00:00.000Z",
      endAt: "2096-02-29T11:00:00.000Z",
      recurrence: "YEARLY",
    });
    expect(at(leap, "2096-03-01T00:00:00Z")).toBe("EARLY 2104-02-29T10:00");
  });

  it("shows the running date while the next is near", () => {
    const days = event({
      startAt: "2027-03-02T00:00:00.000Z",
      endAt: "2027-03-02T23:50:00.000Z",
      timezone: "UTC",
      recurrence: "DAILY",
    });
    expect(at(days, "2027-03-02T23:45:00Z")).toBe("OPEN 2027-03-02T00:00");
    expect(at(days, "2027-03-02T23:55:00Z")).toBe("OPEN 2027-03-03T00:00");
    // Today's call was ended. Tomorrow's guests are early, and get in.
    expect(at(days, "2027-03-02T23:45:00Z", "2027-03-02T20:00:00Z")).toBe(
      "OPEN 2027-03-03T00:00",
    );
  });
});

describe("an all-day event", () => {
  const day = (timezone: string, more: Partial<Repeating> = {}) =>
    event({
      startAt: "2027-03-02T00:00:00.000Z",
      endAt: "2027-03-03T00:00:00.000Z",
      allDay: true,
      timezone,
      ...more,
    });

  it.each([
    // Midnight there is 11:00 UTC on the day before.
    ["Pacific/Auckland", "2027-03-01T10:29:00Z", "EARLY"],
    ["Pacific/Auckland", "2027-03-01T10:30:00Z", "OPEN"],
    ["Pacific/Auckland", "2027-03-02T13:00:00Z", "OVER"],
    ["America/Los_Angeles", "2027-03-02T07:29:00Z", "EARLY"],
    ["America/Los_Angeles", "2027-03-03T07:59:00Z", "OPEN"],
    ["America/Los_Angeles", "2027-03-03T10:00:00Z", "OVER"],
    ["Not/A_Zone", "2027-03-02T12:00:00Z", "OPEN"],
  ])("is that day in %s: at %s %s", (timezone, now, phase) => {
    expect(at(day(timezone), now)).toBe(`${phase} 2027-03-02T00:00`);
  });

  it("repeats on the right days", () => {
    const weekly = day("Pacific/Auckland", { recurrence: "WEEKLY" });
    expect(at(weekly, "2027-03-02T14:00:00Z")).toBe("EARLY 2027-03-09T00:00");
    expect(at(weekly, "2027-03-08T11:00:00Z")).toBe("OPEN 2027-03-09T00:00");
  });
});

describe("when the last date is over", () => {
  const last = (more: Partial<Repeating> = {}) => {
    const over = lastOver(event(more));
    return over === null ? null : new Date(over).toISOString().slice(0, 16);
  };
  const until = (recurrence: Repeating["recurrence"], day: string) =>
    last({ recurrence, recurrenceUntil: new Date(day).toISOString() });

  it("one date, a repetition with an end, and one without", () => {
    expect(last()).toBe("2027-03-02T15:00");
    expect(until("DAILY", "2027-03-05")).toBe("2027-03-04T15:00");
    expect(until("MONTHLY", "2027-05-01")).toBe("2027-04-02T14:00");
    expect(until("YEARLY", "2031-01-01")).toBe("2030-03-02T15:00");
    expect(last({ recurrence: "WEEKLY" })).toBeNull();
  });

  it("an end before the first date leaves that one", () => {
    expect(until("WEEKLY", "2027-01-01")).toBe("2027-03-02T15:00");
  });

  it("whole days end at midnight where they take place", () => {
    expect(
      last({
        ...{ allDay: true, startAt: "2027-03-02T00:00:00.000Z" },
        endAt: "2027-03-04T00:00:00.000Z",
      }),
    ).toBe("2027-03-03T23:00");
  });
});
