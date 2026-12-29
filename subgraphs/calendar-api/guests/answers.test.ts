/** What somebody with the link says to an invitation, and who learns of it. */
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
  type MockInstance,
} from "vitest";
import { Calendar } from "../../../document-models/calendar/index.js";
import { subscribe } from "../bus.js";
import {
  ADA,
  GIL,
  MEL,
  NIL,
  OLA,
  REA,
  setUpWorld,
  standInLiveKit,
  useFakeClock,
  WIL,
  type GuestAnswerLine,
} from "../world.fixture.js";
import { addAnswer, answersTo, MOST_ANSWERS } from "./store.js";

const room = { roomId: "room-1" };
const drive = { driveId: "drive-1" };
const START = "2027-03-08T14:00:00.000Z";
const END = "2027-03-08T15:00:00.000Z";
const GONE = { status: 200, state: "GONE" };

let liveKit: ReturnType<typeof standInLiveKit>;
let world: ReturnType<typeof setUpWorld>;
let warn: MockInstance<typeof console.warn>;
let link: string;

const clock = (at: string) => vi.setSystemTime(Date.parse(at));
/** The planning of Mel with its call in room-1, next Monday from 14:00. */
const plan = (more: Record<string, unknown> = {}) =>
  world.change("cal-1", [
    Calendar.actions.createEvent({
      ...{ id: "evt-1", title: "Planning", createdBy: MEL, startAt: START },
      ...{ endAt: END, allDay: false, timezone: "Europe/Berlin" },
      ...{ conference: "ROOM", roomId: "room-1", attendees: [] },
      ...{ updatedAt: START, allowOverlap: true },
      ...more,
    }),
  ]);
const update = (more: Record<string, unknown>) =>
  world.change("cal-1", [
    Calendar.actions.updateEvent({
      ...{ id: "evt-1", updatedAt: START, allowOverlap: true, ...more },
    }),
  ]);
const moveTo = (day: string) =>
  update({ startAt: `${day}T14:00:00.000Z`, endAt: `${day}T15:00:00.000Z` });
const answer = (more: Record<string, unknown> = {}, address?: string) =>
  world.ask(
    "answer",
    { link, name: "Anna", answer: "YES", ...more },
    address ? { "x-forwarded-for": address } : {},
  );
const look = (key?: string) => world.ask("look", { link, key });
const listed = (caller = OLA) =>
  world.call<GuestAnswerLine[]>("calendarGuestAnswers", caller, room);
const names = async () => (await listed()).map(({ name }) => name);
const rows = async () => {
  const [id] = link.split(".");
  return answersTo(await world.tables(), id);
};
/** How many are left once the server has cleaned up at this time. */
const cleanAt = async (at: string) => {
  clock(at);
  await world.start();
  return (await rows()).length;
};

beforeEach(async () => {
  useFakeClock("2027-03-02T09:00:00.000Z");
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  liveKit = standInLiveKit();
  world = setUpWorld("READ");
  plan();
  link = await world.makeLink();
});
afterEach(async () => {
  await world.restart();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("answering", () => {
  it("days ahead: gives a key and says what was said", async () => {
    const { key, ...told } = await answer({ name: "  Anna   Lee " });
    expect(key).toHaveLength(43);
    const mine = { name: "Anna Lee", answer: "YES", isOld: false };
    expect(told).toEqual({
      ...{ status: 200, state: "EARLY", title: "Planning", allDay: false },
      ...{ startsAt: START, endsAt: END, mine },
    });
    expect(await look(key)).toMatchObject({ state: "EARLY", mine });
  });

  it("with the key changes that answer, and the key stays", async () => {
    const { key } = await answer();
    const again = await answer({ name: "Anna Lee", answer: "NO", key });
    expect(again).toMatchObject({ status: 200, key, mine: { answer: "NO" } });
    expect(await listed()).toEqual([
      {
        id: expect.stringMatching(/^a_/) as string,
        ...{ name: "Anna Lee", answer: "NO", sameName: false, isOld: false },
      },
    ]);
  });

  it("without the key is another answer, whatever the name", async () => {
    const one = await answer();
    const other = await answer({ answer: "NO" });
    expect(other.key).not.toBe(one.key);
    // Neither hears of the other, not even by a number behind the name.
    expect(other.mine).toMatchObject({ name: "Anna", answer: "NO" });
    expect((await look(one.key)).mine).toMatchObject({ answer: "YES" });
    expect(await names()).toEqual(["Anna", "Anna"]);
  });

  it("a key that nobody knows changes nothing of others", async () => {
    await answer();
    const unknown = "A".repeat(43);
    const other = await answer({ answer: "NO", key: unknown });
    expect(other.key).not.toBe(unknown);
    const said = (await listed()).map((one) => one.answer);
    expect(said.sort()).toEqual(["NO", "YES"]);
  });

  it("a key of another invitation counts for that one only", async () => {
    const { key } = await answer();
    plan({ id: "evt-2", roomId: "room-2" });
    const other = await world.makeLink(MEL, "room-2");
    const seen = await world.ask("look", { link: other, key });
    expect(seen).toMatchObject({ state: "EARLY" });
    expect(seen.mine).toBeUndefined();
    const said = await answer({ link: other, answer: "NO", key });
    expect(said.key).not.toBe(key);
    expect((await listed())[0]).toMatchObject({ answer: "YES" });
  });

  it("says nothing of answers to whoever has no key", async () => {
    await answer();
    expect(Object.keys(await look()).sort()).toEqual([
      ...["allDay", "endsAt", "startsAt", "state", "status", "title"],
    ]);
    for (const key of [undefined, 7, "", {}, "A".repeat(43)])
      expect((await world.ask("look", { link, key })).mine).toBeUndefined();
  });

  it("also while the door is open or locked", async () => {
    clock("2027-03-08T14:10:00Z");
    expect(await answer()).toMatchObject({ status: 200, state: "OPEN" });
    await world.call("calendarUpdateRoomSettings", OLA, {
      ...{ ...room, locked: true },
    });
    expect(await answer()).toMatchObject({ status: 200, state: "LOCKED" });
  });

  it("an all-day event tells its days", async () => {
    update({
      ...{ allDay: true, startAt: "2027-03-08T00:00:00.000Z" },
      endAt: "2027-03-10T00:00:00.000Z",
    });
    const { key, ...told } = await answer();
    expect(told).toMatchObject({
      ...{ state: "EARLY", allDay: true, endsAt: "2027-03-10T00:00:00.000Z" },
    });
    expect((await look(key)).mine).toMatchObject({ isOld: false });
  });

  it("two at the same moment are two", async () => {
    await Promise.all([answer(), answer({ name: "Ben" })]);
    expect((await names()).sort()).toEqual(["Anna", "Ben"]);
  });

  it("tells the pages of the team at once", async () => {
    const lines = subscribe("drive-1");
    await answer();
    expect((await lines.next()).value).toMatchObject({
      ...{ kind: "ROOM_UPDATED", roomId: "room-1" },
    });
    await lines.return?.();
  });

  it("changes no document", async () => {
    const before = ["cal-1", "room-1"].map(world.stored);
    const { key } = await answer();
    await answer({ key, answer: "NO" });
    await look(key);
    expect(["cal-1", "room-1"].map(world.stored)).toEqual(before);
  });

  it("stores and logs neither key nor link", async () => {
    const { key = "" } = await answer();
    expect(JSON.stringify(await world.guestRows())).not.toContain(key);
    vi.spyOn(world.server()["door"], "answer").mockRejectedValue(
      new Error("The database is away"),
    );
    expect(await answer({ key })).toMatchObject({ status: 503 });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("The database is away");
    for (const secret of [key, link, "Anna"])
      expect(logged).not.toContain(secret);
  });
});

describe("no answer", () => {
  it.each([
    [{ name: " " }, "NAME", "Type your name first."],
    [{ name: "\u200b" }, "NAME", "Type your name first."],
    [{ name: 7 }, "NAME", "Type your name first."],
    [{ answer: "PENDING" }, "ANSWER", "Say yes, maybe or no."],
    [{ answer: "yes" }, "ANSWER", "Say yes, maybe or no."],
    [{ answer: ["YES"] }, "ANSWER", "Say yes, maybe or no."],
  ])("for %j", async (more, error, message) => {
    expect(await answer(more)).toEqual({ status: 400, error, message });
    expect(await listed()).toEqual([]);
  });

  it("for a link that is none", async () => {
    const [id] = link.split(".");
    const forged = [id, "A".repeat(24)].join(".");
    for (const one of [undefined, "", "x.y", id, forged])
      expect(await answer({ link: one })).toEqual(GONE);
  });

  it("for a meeting without an event", async () => {
    const other = await world.makeLink(MEL, "room-2");
    expect(await answer({ link: other })).toEqual({
      ...{ status: 409, error: "NO_INVITATION" },
      message: "This meeting has no invitation to answer.",
    });
  });

  it("once the meeting is over", async () => {
    clock("2027-03-08T17:00:00Z");
    expect(await answer()).toMatchObject({ status: 409, state: "OVER" });
    expect(await rows()).toEqual([]);
  });

  const event = { ...drive, id: "evt-1" };
  const ends: Array<[string, () => Promise<unknown>]> = [
    [
      "the link is stopped",
      () => world.call("calendarStopGuestLink", MEL, room),
    ],
    [
      "the event is cancelled",
      () => world.call("calendarCancelEvent", MEL, event),
    ],
    [
      "the event is deleted",
      () => world.call("calendarRemoveEvent", OLA, event),
    ],
    [
      "its maker is removed",
      () =>
        world.call("calendarRemoveMember", OLA, { ...drive, memberId: MEL }),
    ],
    [
      "guests are switched off",
      () =>
        world.call("calendarUpdateRoomSettings", OLA, {
          ...{ ...room, allowGuests: false },
        }),
    ],
  ];
  it.each(ends)("once %s, and the team sees none either", async (_, end) => {
    const { key } = await answer();
    expect(await names()).toEqual(["Anna"]);
    await end();
    expect(await answer({ key })).toEqual(GONE);
    expect(await look(key)).toEqual(GONE);
    expect(await listed()).toEqual([]);
  });

  it("when one address asks too often, and only for that one", async () => {
    for (let at = 0; at < 20; at += 1)
      expect(await answer({ name: "" }, "198.51.100.7")).toMatchObject({
        status: 400,
      });
    expect(await answer({}, "198.51.100.7")).toMatchObject({
      ...{ status: 429, error: "SLOW_DOWN" },
    });
    expect(await answer({}, "198.51.100.8")).toMatchObject({ status: 200 });
    clock("2027-03-02T09:10:01Z");
    expect(await answer({}, "198.51.100.7")).toMatchObject({ status: 200 });
  });

  it("when one link is asked too often, but the door stays open", async () => {
    clock("2027-03-08T14:00:00Z");
    for (let at = 0; at < 30; at += 1) await answer({ name: "" });
    expect(await answer()).toMatchObject({ status: 429, error: "SLOW_DOWN" });
    expect(await world.ask("knock", { link, name: "Anna" })).toMatchObject({
      state: "WAITING",
    });
    await world.call("calendarStopGuestLink", MEL, room);
    expect(await answer()).toEqual(GONE);
  });
});

describe("at most 50", () => {
  const fill = async (count: number) => {
    const { key } = await answer();
    const db = await world.tables();
    const [first] = await rows();
    for (let at = 1; at < count; at += 1)
      await addAnswer(db, { ...first, id: String(at), key_hash: String(at) });
    expect(await rows()).toHaveLength(count);
    return key;
  };

  it("then it says so, and an old one can still be changed", async () => {
    const key = await fill(MOST_ANSWERS);
    expect(await answer()).toEqual({
      ...{ status: 409, error: "TOO_MANY" },
      message: "This invitation has too many answers.",
    });
    expect(await answer({ key, answer: "NO" })).toMatchObject({
      ...{ status: 200, mine: { answer: "NO" } },
    });
    // One less, and there is a place again.
    await world.call("calendarRemoveGuestAnswer", MEL, {
      ...{ ...room, answerId: "7" },
    });
    expect(await answer()).toMatchObject({ status: 200 });
  });

  it("also when several come for the last place at once", async () => {
    await fill(MOST_ANSWERS - 1);
    const all = await Promise.all([answer(), answer(), answer()]);
    expect(all.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    expect(await rows()).toHaveLength(MOST_ANSWERS);
  });
});

describe("the time is changed after an answer", () => {
  it("both sides see it, until the guest answers again", async () => {
    const { key } = await answer();
    moveTo("2027-03-09");
    expect(await look(key)).toMatchObject({
      ...{ startsAt: "2027-03-09T14:00:00.000Z", mine: { isOld: true } },
    });
    expect((await listed())[0]).toMatchObject({ isOld: true });
    expect((await answer({ key })).mine).toMatchObject({ isOld: false });
    expect((await listed())[0]).toMatchObject({ isOld: false });
  });

  it("and back again: the answer counts as before", async () => {
    const { key } = await answer();
    moveTo("2027-03-09");
    moveTo("2027-03-08");
    expect((await look(key)).mine).toMatchObject({ isOld: false });
  });

  it("another title or place is the same time", async () => {
    const { key } = await answer();
    update({ title: "Plans", location: "Room 5", description: "New" });
    expect((await look(key)).mine).toMatchObject({ isOld: false });
  });
});

describe("a repeating event", () => {
  beforeEach(() => void update({ recurrence: "WEEKLY" }));

  it("the answer is for all its dates", async () => {
    const { key } = await answer();
    clock("2027-03-12T09:00:00Z");
    expect(await look(key)).toMatchObject({
      ...{ state: "EARLY", startsAt: "2027-03-15T14:00:00.000Z" },
      ...{ mine: { answer: "YES", isOld: false } },
      repeats: { every: "WEEKLY", until: null, timezone: "Europe/Berlin" },
    });
  });

  it("a later end is the same time, and another rhythm is not", async () => {
    const { key } = await answer();
    update({ recurrenceUntil: "2027-06-01T00:00:00.000Z" });
    expect((await look(key)).mine).toMatchObject({ isOld: false });
    update({ recurrence: "BIWEEKLY" });
    expect((await look(key)).mine).toMatchObject({ isOld: true });
  });
});

describe("asking to join later", () => {
  const knock = (more: Record<string, unknown>) => {
    clock("2027-03-08T13:45:00Z");
    return world.ask("knock", { link, name: "Anna", ...more });
  };
  const waiting = async () =>
    (await world.call("calendarRoom", OLA, room)).guests.map((one) => [
      ...[one.name, one.state, one.answer, one.answeredAs],
    ]);

  it("the same browser is known by its key", async () => {
    const { key } = await answer({ answer: "MAYBE" });
    expect(await knock({ answerKey: key })).toMatchObject({
      ...{ status: 200, state: "WAITING" },
    });
    expect(await waiting()).toEqual([["Anna", "WAITING", "MAYBE", null]]);
  });

  it("another name is shown with the one that answered", async () => {
    const { key } = await answer();
    await knock({ name: "Ben", answerKey: key });
    expect(await waiting()).toEqual([["Ben", "WAITING", "YES", "Anna"]]);
  });

  it("the same name proves nothing, nor does any other key", async () => {
    await answer();
    plan({ id: "evt-2", roomId: "room-2" });
    const other = await world.makeLink(MEL, "room-2");
    const { key: ofOther } = await answer({ link: other });
    await knock({});
    await knock({ name: "Ben", answerKey: "A".repeat(43) });
    await knock({ name: "Cleo", answerKey: ofOther });
    expect(await waiting()).toEqual([
      ["Anna", "WAITING", null, null],
      ["Ben", "WAITING", null, null],
      ["Cleo", "WAITING", null, null],
    ]);
  });

  it("they still have to be let in", async () => {
    const { key } = await answer();
    const ola = await world.comeIn(liveKit, OLA);
    const asked = await knock({ answerKey: key });
    expect(asked.state).toBe("WAITING");
    expect(await world.ask("pass", { key: asked.key })).toMatchObject({
      ...{ status: 409, state: "WAITING" },
    });
    // The key of an answer opens nothing by itself.
    expect(await world.ask("state", { key })).toEqual(GONE);
    expect(liveKit.inside("room-1")).toEqual([ola]);
  });
});

describe("the team", () => {
  it("every member of the calendar sees them, and nobody else", async () => {
    await answer({ name: "ola" });
    for (const one of [OLA, ADA, MEL, GIL])
      expect(await listed(one)).toMatchObject([
        { name: "ola", sameName: true },
      ]);
    for (const one of [REA, WIL]) expect(await listed(one)).toEqual([]);
    await expect(listed(NIL)).rejects.toThrow();
  });

  it("none of a room or a calendar in another drive", async () => {
    await answer();
    world.drives.set("room-1", "drive-2");
    expect(await listed()).toEqual([]);
    world.drives.delete("room-1");
    expect(await names()).toEqual(["Anna"]);
    const db = await world.tables();
    await db.updateTable("guest_links").set({ calendar_id: "cal-2" }).execute();
    expect(await listed()).toEqual([]);
  });

  it("whoever may edit the event removes one, and only of it", async () => {
    await answer();
    // The oldest stands first.
    await world.seconds(1);
    const { key } = await answer({ name: "Ben" });
    const [anna, ben] = await listed();
    plan({ id: "evt-2", roomId: "room-2", createdBy: ADA });
    await world.makeLink(ADA, "room-2");
    const remove = (by: string, roomId: string, answerId: string) =>
      world.call("calendarRemoveGuestAnswer", by, { roomId, answerId });
    await expect(remove(GIL, "room-1", ben.id)).rejects.toThrow();
    expect(await remove(ADA, "room-2", ben.id)).toEqual([]);
    await expect(remove(MEL, "room-2", ben.id)).rejects.toThrow();
    expect(await names()).toEqual(["Anna", "Ben"]);
    expect(await remove(MEL, "room-1", ben.id)).toEqual([anna]);
    // For the guest it is as if they had never answered.
    expect((await look(key)).mine).toBeUndefined();
    expect(await answer({ name: "Ben", key })).toMatchObject({ status: 200 });
    expect(await names()).toEqual(["Anna", "Ben"]);
  });

  it("a stopped link tells the pages, and a new one starts empty", async () => {
    await answer();
    const lines = subscribe("drive-1");
    await world.call("calendarStopGuestLink", MEL, room);
    expect((await lines.next()).value).toMatchObject({
      ...{ kind: "ROOM_UPDATED", roomId: "room-1" },
    });
    await lines.return?.();
    link = await world.makeLink();
    expect(await listed()).toEqual([]);
  });
});

describe("names are deleted", () => {
  it("7 days after the meeting", async () => {
    await answer();
    expect(await cleanAt("2027-03-15T13:00:00Z")).toBe(1);
    expect(await cleanAt("2027-03-15T14:30:00Z")).toBe(0);
  });

  it("7 days after the link was stopped", async () => {
    await answer();
    await world.call("calendarStopGuestLink", MEL, room);
    expect(await cleanAt("2027-03-09T07:00:00Z")).toBe(1);
    expect(await cleanAt("2027-03-09T08:30:00Z")).toBe(0);
  });

  it("after the last date of a repetition with an end", async () => {
    update({
      ...{ recurrence: "WEEKLY", recurrenceUntil: "2027-04-06T00:00:00.000Z" },
    });
    await answer();
    // The last one is on 5 April, an hour earlier by the world's clock.
    expect(await cleanAt("2027-04-12T12:00:00Z")).toBe(1);
    expect(await cleanAt("2027-04-12T13:30:00Z")).toBe(0);
  });

  it("without an end: after the date they last opened the link for", async () => {
    update({ recurrence: "WEEKLY" });
    const { key } = await answer();
    await answer({ name: "Ben" });
    clock("2027-03-12T09:00:00Z");
    await look(key); // For 15 March.
    expect(await cleanAt("2027-03-15T14:30:00Z")).toBe(1);
    expect(await names()).toEqual(["Anna"]);
    expect(await cleanAt("2027-03-22T13:00:00Z")).toBe(1);
    expect(await cleanAt("2027-03-22T14:30:00Z")).toBe(0);
  });

  it("not while the meeting was moved to a later date", async () => {
    await answer();
    moveTo("2027-06-01");
    expect(await cleanAt("2027-05-01T00:00:00Z")).toBe(1);
    expect(await cleanAt("2027-06-08T13:00:00Z")).toBe(1);
    expect(await cleanAt("2027-06-08T14:30:00Z")).toBe(0);
  });

  it("nor a repetition without an end that was moved", async () => {
    update({ recurrence: "WEEKLY" });
    await answer();
    moveTo("2027-06-01");
    expect(await cleanAt("2027-06-08T13:00:00Z")).toBe(1);
    expect(await cleanAt("2027-06-08T14:30:00Z")).toBe(0);
  });

  it("of a deleted event after the date they knew of", async () => {
    await answer();
    await world.call("calendarRemoveEvent", OLA, { ...drive, id: "evt-1" });
    expect(await cleanAt("2027-03-15T13:00:00Z")).toBe(1);
    expect(await cleanAt("2027-03-15T14:30:00Z")).toBe(0);
  });

  it("of an all-day event after its last day, where it takes place", async () => {
    update({
      ...{ allDay: true, startAt: "2027-03-08T00:00:00.000Z" },
      ...{ endAt: "2027-03-10T00:00:00.000Z", timezone: "America/New_York" },
    });
    await answer();
    // Over at midnight there, which is 05:00 by the clock of the world.
    expect(await cleanAt("2027-03-17T03:30:00Z")).toBe(1);
    expect(await cleanAt("2027-03-17T04:30:00Z")).toBe(0);
  });

  it("also when an older version has deleted their link", async () => {
    await answer();
    const db = await world.tables();
    await db.deleteFrom("guest_links").execute();
    expect(await cleanAt("2027-03-02T10:00:00Z")).toBe(0);
  });

  it("but not when the calendar can't be read just now", async () => {
    await answer();
    vi.spyOn(world.server()["readClient"], "get").mockRejectedValue(
      new Error("Connection terminated"),
    );
    expect(await cleanAt("2027-05-01T00:00:00Z")).toBe(1);
  });
});

it("a look with a key costs one row more, and writes only news", async () => {
  const { key } = await answer();
  const cost = async () => {
    Object.assign(world.counts, { reads: 0, sql: 0 });
    await look(key);
    return { ...world.counts };
  };
  expect(await cost()).toMatchObject({ reads: 2, sql: 2 });
  moveTo("2027-03-09");
  expect(await cost()).toMatchObject({ sql: 3 });
  expect(await cost()).toMatchObject({ sql: 2 });
});
