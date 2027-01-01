import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CalendarEvent, EventInput } from "../api.js";
import type { Change } from "./calendars.js";
import { makeCopy, readCopy } from "./copy-file.js";
import { forget, onKeptChange } from "./kept.js";
import { PrivateCalendar } from "./private-calendar.js";
import { saveEvent, type Write } from "./save-event.js";
import { memoryStorage } from "./storage.fixture.js";

const ANA = { id: "0xAna0000000000000000000000000000000000001", name: "Ana" };
const BEN = { id: "0xBen0000000000000000000000000000000000002", name: "Ben" };
const KEY = `calendar:private:v1:${ANA.id.toLowerCase()}`;

const input = (title: string, more: Partial<EventInput> = {}): EventInput => ({
  title,
  description: null,
  location: null,
  startAt: "2027-01-12T09:00:00.000Z",
  endAt: "2027-01-12T10:00:00.000Z",
  allDay: false,
  timezone: "Europe/Berlin",
  conference: "NONE",
  conferenceUrl: null,
  color: null,
  recurrence: null,
  recurrenceUntil: null,
  reminderMinutes: 10,
  attendeeIds: [],
  guestEmails: [],
  ...more,
});
const titles = ({ events }: { events: CalendarEvent[] }) =>
  events.map(({ title }) => title);

const ana = new PrivateCalendar(ANA);
let storage: ReturnType<typeof memoryStorage>;

beforeEach(() => {
  storage = memoryStorage();
  vi.stubGlobal("localStorage", storage);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a private calendar", () => {
  it("is made with the first event, and holds only its owner", async () => {
    expect(ana.get()).toEqual({ events: [] });
    expect(storage.kept.size).toBe(0);
    const { events } = await ana.createEvent("e1", input("Dentist"));
    expect(events).toEqual(ana.get().events);
    expect(events[0]).toMatchObject({
      ...{ id: "e1", title: "Dentist", isPrivate: true, createdBy: ANA.id },
      attendees: [{ id: ANA.id, response: "YES" }],
      reminders: [{ minutesBefore: 10 }],
    });
  });

  it("changes only what is given, and removes an event", async () => {
    await ana.createEvent("e1", input("Dentist", { color: "#0b8043" }));
    const moved = await ana.updateEvent("e1", {
      startAt: "2027-01-13T09:00:00.000Z",
      endAt: "2027-01-13T10:00:00.000Z",
    });
    expect(moved.events[0]).toMatchObject({
      ...{ title: "Dentist", color: "#0b8043" },
      startAt: "2027-01-13T09:00:00.000Z",
      reminders: [{ minutesBefore: 10 }],
    });
    const quiet = await ana.updateEvent("e1", { reminderMinutes: null });
    expect(quiet.events[0]?.reminders).toEqual([]);
    expect(await ana.removeEvent("e1")).toEqual({ events: [] });
    expect(ana.get()).toEqual({ events: [] });
  });

  it("never holds guests", async () => {
    const { events } = await ana.createEvent(
      "e1",
      input("Talk", { attendeeIds: [BEN.id] }),
    );
    expect(events[0]?.attendees.map(({ id }) => id)).toEqual([ANA.id]);
  });

  it("keeps the meeting room that was made for it", async () => {
    const room = { conference: "ROOM", roomId: "room-1" } as const;
    const { events } = await ana.createEvent("e1", input("Talk", room));
    expect(events[0]).toMatchObject({ ...room, conferenceUrl: null });
    const moved = await ana.updateEvent("e1", {
      endAt: "2027-01-12T11:00:00.000Z",
    });
    expect(moved.events[0]).toMatchObject(room);
    expect(readCopy(makeCopy(moved.events)).events[0]).toMatchObject(room);
    const without = { conference: "NONE", roomId: null } as const;
    const { events: after } = await ana.updateEvent("e1", without);
    expect(after[0]).toMatchObject(without);
  });

  it("has no room without one, or with an address in its place", async () => {
    for (const roomId of [undefined, null, "", "a/b?c", "x".repeat(101)]) {
      const wrong = { conference: "ROOM", roomId } as const;
      const { events } = await ana.createEvent("e1", input("Talk", wrong));
      expect(events[0]).toMatchObject({ conference: "NONE", roomId: null });
      await ana.removeEvent("e1");
    }
  });

  it("asks the browser to keep it, and goes on when that is refused", async () => {
    const persist = vi.fn(() => Promise.reject(new Error("no")));
    const persisted = () => Promise.resolve(false);
    vi.stubGlobal("navigator", { storage: { persist, persisted } });
    await ana.createEvent("e1", input("One"));
    await ana.createEvent("e2", input("Two"));
    expect(persist).toHaveBeenCalledTimes(1);
    expect(titles(ana.get())).toEqual(["One", "Two"]);
  });

  it("belongs to one person of this browser", async () => {
    await ana.createEvent("e1", input("Dentist"));
    const ben = new PrivateCalendar(BEN);
    expect(ben.get()).toEqual({ events: [] });
    await ben.createEvent("e2", input("Gym"));
    expect(titles(ben.get())).toEqual(["Gym"]);
    expect(titles(ana.get())).toEqual(["Dentist"]);
    // The same person, however their address is written.
    const again = new PrivateCalendar({ ...ANA, id: ANA.id.toLowerCase() });
    expect(titles(again.get())).toEqual(["Dentist"]);
  });

  it("keeps what another tab saved", async () => {
    await ana.createEvent("e1", input("Dentist"));
    await new PrivateCalendar(ANA).createEvent("e2", input("Gym"));
    await ana.updateEvent("e1", { title: "Doctor" });
    expect(titles(ana.get())).toEqual(["Doctor", "Gym"]);
    await ana.removeEvent("e2");
    await expect(ana.updateEvent("e2", { title: "Swim" })).rejects.toThrow(
      /isn't in your private calendar any more/,
    );
  });

  it("tells this tab and the others of a change", async () => {
    const page = new EventTarget();
    vi.stubGlobal("window", page);
    const heard = vi.fn();
    const stop = onKeptChange(heard);
    await ana.createEvent("e1", input("Dentist"));
    expect(heard).toHaveBeenCalledTimes(1);
    page.dispatchEvent(new Event("storage"));
    forget(ANA.id);
    expect(heard).toHaveBeenCalledTimes(3);
    stop();
    page.dispatchEvent(new Event("storage"));
    await ana.createEvent("e1", input("Dentist"));
    expect(heard).toHaveBeenCalledTimes(3);
  });

  it("changes nothing when there is no room, and says so", async () => {
    await ana.createEvent("e1", input("Dentist"));
    vi.spyOn(storage, "setItem").mockImplementation(() => {
      throw new Error("QuotaExceededError");
    });
    await expect(ana.createEvent("e2", input("Gym"))).rejects.toThrow(
      /no room for it/,
    );
    expect(titles(ana.get())).toEqual(["Dentist"]);
  });

  it("is never saved over when it can't be read", async () => {
    storage.setItem(KEY, '[{"id":"e1","ti');
    const unreadable = /can't read your private calendar/;
    expect(() => ana.get()).toThrow(unreadable);
    await expect(ana.createEvent("e2", input("Gym"))).rejects.toThrow(
      unreadable,
    );
    expect(storage.getItem(KEY)).toBe('[{"id":"e1","ti');
  });

  it("sends nothing, whatever is done with it", async () => {
    const sent = vi.fn();
    for (const name of ["fetch", "WebSocket", "XMLHttpRequest", "EventSource"])
      vi.stubGlobal(name, sent);
    vi.stubGlobal("navigator", { sendBeacon: sent });
    await ana.createEvent("e1", input("Dentist"));
    const { events } = await ana.updateEvent("e1", { title: "Doctor" });
    await ana.bringIn(readCopy(makeCopy(events)).events);
    await ana.removeEvent("e1");
    forget(ANA.id);
    expect(sent).not.toHaveBeenCalled();
  });
});

describe("a copy", () => {
  it("goes out, and brings in what is missing", async () => {
    await ana.createEvent(
      "e1",
      input("Dentist", {
        ...{ description: "Bring X", location: "Main St", color: "#0b8043" },
        ...{ conference: "LINK", conferenceUrl: "https://meet.example/a" },
        ...{ recurrence: "WEEKLY", reminderMinutes: 30 },
        recurrenceUntil: "2027-03-01T22:59:59.000Z",
      }),
    );
    await ana.createEvent("e2", input("Gym"));
    const before = ana.get();
    const copy = readCopy(makeCopy(before.events));
    expect(copy.unreadable).toBe(0);

    expect((await ana.bringIn(copy.events)).added).toBe(0);
    await ana.removeEvent("e1");
    await ana.updateEvent("e2", { title: "Swim" });
    expect((await ana.bringIn(copy.events)).added).toBe(1);
    expect(titles(ana.get())).toEqual(["Swim", "Dentist"]);

    forget(ANA.id);
    expect(storage.kept.size).toBe(0);
    expect((await ana.bringIn(copy.events)).added).toBe(2);
    expect(ana.get()).toEqual(before);
  });

  it("is refused when it is something else", () => {
    const wrong = /isn't a copy of a private calendar/;
    for (const text of ["hello", "null", "[]", '{"events":[]}'])
      expect(() => readCopy(text)).toThrow(wrong);
    const newer = makeCopy([]).replace('"version": 1', '"version": 2');
    expect(() => readCopy(newer)).toThrow(/newer version/);
  });

  it("says how many entries it couldn't read", () => {
    const copy = JSON.parse(makeCopy([])) as { events: unknown[] };
    copy.events = [{ id: "e1" }, 5, { ...input("Gym"), id: "e2" }];
    const { events, unreadable } = readCopy(JSON.stringify(copy));
    expect(events.map(({ title }) => title)).toEqual(["Gym"]);
    expect(unreadable).toBe(2);
  });
});

describe("moving an event", () => {
  /** The shared calendar as its server would answer. */
  function sharedCalendar(events: CalendarEvent[] = []) {
    const refusals = new Set<string>();
    const now = () => ({ events: [...events] });
    const does = (what: string) => {
      if (refusals.has(what)) throw new Error("We couldn't reach it.");
    };
    return {
      ...{ refusals, now },
      async createEvent(id: string, event: EventInput) {
        does("create");
        events.push({ ...event, id, createdBy: BEN.id } as never);
        return now();
      },
      async updateEvent() {
        does("update");
        return now();
      },
      async removeEvent(id: string) {
        does("remove");
        events = events.filter((event) => event.id !== id);
        return now();
      },
    };
  }

  const writer =
    (shared: ReturnType<typeof sharedCalendar>): Write =>
    async (calendar, _what, change: Change, onError) => {
      try {
        await (calendar === "private" ? change(ana) : change(shared));
        return true;
      } catch (cause) {
        onError?.(String(cause));
        return false;
      }
    };

  it("takes it into the other calendar and out of its own", async () => {
    const shared = sharedCalendar();
    const write = writer(shared);
    const made = await saveEvent(write, "private", input("Plan"));
    const there = await saveEvent(write, "shared", input("Plan"), made!.event);
    expect(titles(shared.now())).toEqual(["Plan"]);
    expect(ana.get()).toEqual({ events: [] });
    expect(there?.isLeft).toBeUndefined();

    const back = await saveEvent(write, "private", input("Mine"), there!.event);
    expect(shared.now().events).toEqual([]);
    expect(titles(ana.get())).toEqual(["Mine"]);
    // A link to the shared event must not lead to the private one.
    expect(back?.event?.id).not.toBe(there?.event?.id);
  });

  it("keeps it in both, and says so, when it can't be taken out", async () => {
    const shared = sharedCalendar();
    const write = writer(shared);
    const plan = await saveEvent(write, "shared", input("Plan"));
    shared.refusals.add("remove");
    const moved = await saveEvent(write, "private", input("Plan"), plan!.event);
    expect(moved?.isLeft).toMatch(/still see it there. Delete it there/);
    expect(titles(shared.now())).toEqual(["Plan"]);
    expect(titles(ana.get())).toEqual(["Plan"]);

    vi.spyOn(ana, "removeEvent").mockRejectedValue(new Error("x"));
    const out = await saveEvent(write, "shared", input("Plan"), moved!.event);
    expect(out?.isLeft).toMatch(/couldn't take it out of your private/);
    expect(titles(ana.get())).toEqual(["Plan"]);
  });

  it("leaves it where it is when it can't be made in the other", async () => {
    const shared = sharedCalendar();
    const write = writer(shared);
    const mine = await saveEvent(write, "private", input("Plan"));
    shared.refusals.add("create");
    const moved = await saveEvent(write, "shared", input("Plan"), mine!.event);
    expect(moved).toBeNull();
    expect(titles(ana.get())).toEqual(["Plan"]);
  });
});
