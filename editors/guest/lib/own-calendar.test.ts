/** The entry that a guest saves, in each of the four calendars. */
import { describe, expect, it, vi } from "vitest";
import { eventToIcs } from "../../../lib/ics.js";
import { LOCAL_TIMEZONE } from "../../calendar/lib/schedule.js";
import type { Card } from "./guest-api.js";
import {
  entryOf,
  googleLink,
  microsoft365Link,
  outlookLink,
  saveFile,
} from "./own-calendar.js";

const URL_ =
  "https://sb.example/api/@froid1911/x/call#AAAABBBBCCCCDDDD.seal-1_";
const ABOUT = "You need no account. Somebody from the team lets you in.";
const now = new Date("2027-03-02T09:00:00.000Z");

const entry = (more: Partial<Card> = {}) =>
  entryOf(
    {
      ...{ title: "Planning", allDay: false },
      startsAt: "2027-03-08T14:00:00.000Z",
      endsAt: "2027-03-08T15:00:00.000Z",
      ...more,
    },
    URL_,
    now,
  )!;
const days = {
  ...{ allDay: true, startsAt: "2027-03-08T00:00:00.000Z" },
  endsAt: "2027-03-10T00:00:00.000Z",
};
const weekly = (until: string | null = null): Partial<Card> => ({
  repeats: { every: "WEEKLY", until, timezone: "Europe/Berlin" },
});

/** What the calendar reads out of the address. */
const read = (link: string) => {
  const { origin, pathname, searchParams, hash } = new URL(link);
  // The guest link has a "#" of its own, which must not end the address.
  expect(hash).toBe("");
  return { at: origin + pathname, ...Object.fromEntries(searchParams) };
};
const file = (more?: Partial<Card>) => {
  const { event, url } = entry(more);
  // Long lines go on after a break and a space.
  return eventToIcs(event, { url }).replaceAll("\r\n ", "").split("\r\n");
};

describe("Google Calendar", () => {
  it("gets the title, the time and the link", () => {
    expect(read(googleLink(entry()))).toEqual({
      at: "https://calendar.google.com/calendar/render",
      ...{ action: "TEMPLATE", text: "Planning", location: URL_ },
      dates: "20270308T140000Z/20270308T150000Z",
      ctz: LOCAL_TIMEZONE,
      details: [ABOUT, "", "Join the video call: " + URL_].join("\n"),
    });
  });

  it("gets whole days, the day after the last one as the end", () => {
    const seen = read(googleLink(entry(days)));
    expect(seen).toMatchObject({ dates: "20270308/20270310" });
    expect(seen).not.toHaveProperty("ctz");
  });

  it("gets a repetition by the clock of the meeting", () => {
    expect(read(googleLink(entry(weekly())))).toMatchObject({
      dates: "20270308T150000/20270308T160000",
      ...{ ctz: "Europe/Berlin", recur: "RRULE:FREQ=WEEKLY" },
    });
    // The same hour there after the change to summer time on 28 March.
    const summer = {
      startsAt: "2027-03-29T13:00:00.000Z",
      endsAt: "2027-03-29T14:00:00.000Z",
    };
    expect(read(googleLink(entry({ ...summer, ...weekly() })))).toMatchObject({
      dates: "20270329T150000/20270329T160000",
    });
  });

  it("gets the end of a repetition", () => {
    const until = "2027-06-30T21:59:59.000Z";
    expect(read(googleLink(entry(weekly(until))))).toMatchObject({
      recur: "RRULE:FREQ=WEEKLY;UNTIL=20270630T215959Z",
    });
    expect(
      read(googleLink(entry({ ...days, ...weekly(until) }))),
    ).toMatchObject({ recur: "RRULE:FREQ=WEEKLY;UNTIL=20270630" });
  });
});

describe.each([
  ["Outlook", outlookLink, "https://outlook.live.com"],
  ["Microsoft 365", microsoft365Link, "https://outlook.office.com"],
])("%s", (_name, link, host) => {
  it("gets the title, the time and the link", () => {
    expect(read(link(entry()))).toEqual({
      at: host + "/calendar/0/deeplink/compose",
      ...{ path: "/calendar/action/compose", rru: "addevent" },
      ...{ subject: "Planning", location: URL_, allday: "false" },
      startdt: "2027-03-08T14:00:00Z",
      enddt: "2027-03-08T15:00:00Z",
      body: ABOUT + " Join the video call: " + URL_,
    });
  });

  it("gets whole days, the day after the last one as the end", () => {
    expect(read(link(entry(days)))).toMatchObject({
      ...{ startdt: "2027-03-08", enddt: "2027-03-10", allday: "true" },
    });
  });

  it("gets the next date only of a repetition", () => {
    expect(link(entry(weekly()))).toBe(link(entry()));
  });
});

describe("a file for every other calendar", () => {
  it("has the title, the time and the link to click, and names nobody", () => {
    const lines = file();
    for (const line of [
      "UID:guest-AAAABBBBCCCCDDDD@powerhouse-calendar",
      "DTSTAMP:20270302T090000Z",
      "DTSTART:20270308T140000Z",
      "DTEND:20270308T150000Z",
      "SUMMARY:Planning",
      "LOCATION:" + URL_,
      "URL:" + URL_,
      "DESCRIPTION:" + ABOUT + "\\n\\nJoin the video call: " + URL_,
    ])
      expect(lines).toContain(line);
    expect(lines.join()).not.toMatch(/ORGANIZER|ATTENDEE|RRULE/);
  });

  it("has whole days, and a repetition in its own timezone", () => {
    expect(file(days)).toEqual(
      expect.arrayContaining([
        ...["DTSTART;VALUE=DATE:20270308", "DTEND;VALUE=DATE:20270310"],
      ]),
    );
    expect(file(weekly("2027-06-30T21:59:59.000Z"))).toEqual(
      expect.arrayContaining([
        "DTSTART;TZID=Europe/Berlin:20270308T150000",
        "RRULE:FREQ=WEEKLY;UNTIL=20270630T215959Z",
      ]),
    );
  });

  it("is saved under the name of the meeting", async () => {
    const anchor = { href: "", download: "", click: vi.fn() };
    const made = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    const freed = vi.spyOn(URL, "revokeObjectURL").mockReturnValue();
    vi.stubGlobal("document", { createElement: () => anchor });
    vi.useFakeTimers();
    saveFile(entry({ title: "Q&A / #1" }));
    vi.runAllTimers();
    expect(anchor).toMatchObject({ href: "blob:x", download: "Q-A-1.ics" });
    expect(anchor.click).toHaveBeenCalledOnce();
    const [blob] = made.mock.calls[0];
    expect((blob as Blob).type).toContain("text/calendar");
    expect(freed).toHaveBeenCalledWith("blob:x");
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
});

describe("a title with everything in it", () => {
  const title = 'Q&A #1: "50% off" + ok; 👩‍💻, a=b\r\nand\tmore?';
  const clean = 'Q&A #1: "50% off" + ok; 👩‍💻, a=b and more?';

  it("comes out the same in all four, on one line", () => {
    const one = entry({ title });
    expect(read(googleLink(one))).toMatchObject({ text: clean });
    for (const link of [outlookLink, microsoft365Link]) {
      expect(read(link(one))).toMatchObject({ subject: clean });
      // Outlook would show a plus where a space should be.
      expect(link(one)).not.toContain("+");
    }
    const escaped = clean.replace(";", "\\;").replace(",", "\\,");
    expect(file({ title })).toContain("SUMMARY:" + escaped);
  });

  it("half a letter breaks nothing, and an empty one gets a name", () => {
    expect(read(googleLink(entry({ title: "Hi \ud83d" })))).toMatchObject({
      text: "Hi",
    });
    expect(entry({ title: " \n " }).event.title).toBe("Meeting");
  });
});

it("there is no entry for a meeting without a time", () => {
  const card = { title: "", startsAt: null, endsAt: null, allDay: false };
  expect(entryOf(card, URL_)).toBeNull();
});
