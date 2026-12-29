/** What a guest link opens, and what ends it. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Calendar } from "../../../document-models/calendar/index.js";
import { MeetingRoom } from "../../../document-models/meeting-room/index.js";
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
} from "../world.fixture.js";
import { cleanUp, linkOfRoom } from "./store.js";
import { setUpTables } from "./tables.js";

const room = { roomId: "room-1" };
const START = "2027-03-02T14:00:00.000Z";
const GONE = { status: 200, state: "GONE" };

let liveKit: ReturnType<typeof standInLiveKit>;
let world: ReturnType<typeof setUpWorld>;

beforeEach(() => {
  useFakeClock(START);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  liveKit = standInLiveKit();
  world = setUpWorld("READ");
});
afterEach(async () => {
  await world.restart();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const clock = (at: string) => vi.setSystemTime(Date.parse(at));
const look = (link: string) => world.ask("look", { link });
/** An event with its call in room-1, from 14:00 to 15:00. */
const plan = (more: Record<string, unknown> = {}) =>
  world.change("cal-1", [
    Calendar.actions.createEvent({
      ...{ id: "evt-1", title: "Planning", createdBy: OLA, startAt: START },
      ...{ endAt: "2027-03-02T15:00:00.000Z", allDay: false, timezone: "UTC" },
      ...{ conference: "ROOM", roomId: "room-1", attendees: [] },
      ...{ description: "Secret plans", location: "Room 5" },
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

describe("a link, line by line", () => {
  it("one for all dates of a repeating event", async () => {
    plan({ recurrence: "WEEKLY" });
    const link = await world.makeLink();
    expect(await look(link)).toEqual({
      ...{ status: 200, state: "OPEN", title: "Planning", allDay: false },
      ...{ startsAt: START, endsAt: "2027-03-02T15:00:00.000Z" },
      repeats: { every: "WEEKLY", until: null, timezone: "UTC" },
    });
    clock("2027-03-05T12:00:00Z");
    expect(await look(link)).toMatchObject({
      ...{ state: "EARLY", startsAt: "2027-03-09T14:00:00.000Z" },
    });
    clock("2027-03-09T13:30:00Z");
    expect(await look(link)).toMatchObject({ state: "OPEN" });
    expect(await world.makeLink(OLA)).toBe(link);
  });

  it("one date's call has ended: the link is good for the next one", async () => {
    plan({ recurrence: "WEEKLY" });
    const link = await world.makeLink();
    await world.call("calendarEndRoom", OLA, room);
    expect(await look(link)).toMatchObject({ state: "OVER" });
    expect(await world.makeLink()).toBe(link);
    expect(await world.call("calendarGuestLink", MEL, room)).toBeTruthy();
  });

  it("before the time: says when", async () => {
    plan();
    clock("2027-03-01T09:00:00Z");
    const link = await world.makeLink();
    expect(await look(link)).toMatchObject({ state: "EARLY", startsAt: START });
    expect(await world.ask("knock", { link, name: "Anna" })).toMatchObject({
      ...{ status: 409, state: "EARLY", startsAt: START },
    });
  });

  it("two hours after the end: over", async () => {
    plan();
    const link = await world.makeLink();
    clock("2027-03-02T17:00:00Z");
    expect(await look(link)).toMatchObject({ state: "OVER" });
    await expect(world.makeLink()).rejects.toThrow("This meeting is over");
    expect(await world.call("calendarGuestLink", MEL, room)).toBeNull();
  });

  it("the call ends: over, until somebody starts it again", async () => {
    plan();
    const link = await world.makeLink();
    await world.comeIn(liveKit, OLA);
    clock("2027-03-02T14:10:00Z");
    await world.call("calendarEndRoom", OLA, room);
    expect(await look(link)).toMatchObject({ state: "OVER" });
    await world.comeIn(liveKit, MEL);
    expect(await look(link)).toMatchObject({ state: "OPEN" });
  });

  it("meet now: until the host ends the call", async () => {
    const link = await world.makeLink();
    expect(await look(link)).toEqual({
      ...{ status: 200, state: "OPEN", title: "Standup" },
      ...{ startsAt: null, endsAt: null, allDay: false },
    });
    await world.call("calendarEndRoom", OLA, room);
    expect(await look(link)).toMatchObject({ state: "OVER" });
  });

  it("meet now: at most 24 hours, then a member makes another", async () => {
    const link = await world.makeLink();
    clock("2027-03-03T13:59:59Z");
    expect(await look(link)).toMatchObject({ state: "OPEN" });
    clock("2027-03-03T14:00:00Z");
    expect(await look(link)).toMatchObject({ state: "OVER" });
    const other = await world.makeLink();
    expect(other).not.toBe(link);
    expect(await look(other)).toMatchObject({ state: "OPEN" });
    expect(await look(link)).toEqual(GONE);
  });

  it("the event is moved: the link moves with it", async () => {
    plan();
    const link = await world.makeLink();
    update({
      startAt: "2027-03-04T10:00:00.000Z",
      endAt: "2027-03-04T11:00:00.000Z",
    });
    expect(await look(link)).toMatchObject({
      ...{ state: "EARLY", startsAt: "2027-03-04T10:00:00.000Z" },
    });
    clock("2027-03-04T10:00:00Z");
    expect(await look(link)).toMatchObject({ state: "OPEN" });
  });

  it.each([
    [
      "cancelled",
      () =>
        Calendar.actions.setEventStatus({
          ...{ id: "evt-1", status: "CANCELLED", updatedAt: START },
        }),
    ],
    ["deleted", () => Calendar.actions.removeEvent({ id: "evt-1" })],
    [
      "without a call",
      () =>
        Calendar.actions.updateEvent({
          ...{ id: "evt-1", conference: "NONE", updatedAt: START },
          allowOverlap: true,
        }),
    ],
    [
      "on Google Meet",
      () =>
        Calendar.actions.updateEvent({
          ...{ id: "evt-1", conference: "LINK", updatedAt: START },
          ...{ conferenceUrl: "https://meet.google.com/abc" },
          allowOverlap: true,
        }),
    ],
    [
      "in another room",
      () =>
        Calendar.actions.updateEvent({
          ...{ id: "evt-1", roomId: "room-2", updatedAt: START },
          allowOverlap: true,
        }),
    ],
  ])("the event is %s: dead", async (_how, action) => {
    plan();
    const link = await world.makeLink();
    world.change("cal-1", [action()]);
    expect(await look(link)).toEqual(GONE);
    expect(await world.call("calendarGuestLink", MEL, room)).toBeNull();
  });

  it("stopped: dead at once, and a new one has another address", async () => {
    const link = await world.makeLink();
    await world.call("calendarStopGuestLink", ADA, room);
    expect(await look(link)).toEqual(GONE);
    expect(await world.call("calendarGuestLink", MEL, room)).toBeNull();
    const other = await world.makeLink();
    expect(other).not.toBe(link);
    expect(await look(link)).toEqual(GONE);
    expect(await look(other)).toMatchObject({ state: "OPEN" });
  });

  it("its maker is removed: dead, and others' links aren't", async () => {
    const mels = await world.makeLink(MEL);
    const adas = await world.makeLink(ADA, "room-2");
    await world.call("calendarRemoveMember", OLA, {
      ...{ driveId: "drive-1", memberId: MEL },
    });
    expect(await look(mels)).toEqual(GONE);
    expect(await look(adas)).toMatchObject({ state: "OPEN" });
    expect(await world.makeLink(ADA)).not.toBe(mels);
  });

  it("its maker loses access to the drive, or may not invite: dead", async () => {
    const link = await world.makeLink(MEL);
    world.levels.delete(MEL);
    expect(await look(link)).toEqual(GONE);
    world.levels.set(MEL, "READ");
    expect(await look(link)).toMatchObject({ state: "OPEN" });
    world.change("cal-1", [
      Calendar.actions.setMemberRole({ id: MEL, role: "GUEST" }),
    ]);
    expect(await look(link)).toEqual(GONE);
  });

  it("guests are switched off: dead", async () => {
    const link = await world.makeLink();
    await world.call("calendarUpdateRoomSettings", OLA, {
      ...{ ...room, allowGuests: false },
    });
    expect(await look(link)).toEqual(GONE);
    await expect(world.makeLink()).rejects.toThrow("switched off");
  });

  it("the room is locked: says so", async () => {
    const link = await world.makeLink();
    world.change("room-1", [MeetingRoom.actions.updateRoom({ locked: true })]);
    expect(await look(link)).toMatchObject({ state: "LOCKED" });
    expect(await world.ask("knock", { link, name: "Anna" })).toMatchObject({
      ...{ status: 409, state: "LOCKED" },
    });
  });
});

describe("a link never opens", () => {
  it("what isn't in its drive any more", async () => {
    plan();
    const link = await world.makeLink();
    for (const id of ["room-1", "cal-1"]) {
      world.drives.set(id, "drive-2");
      expect(await look(link)).toEqual(GONE);
      world.drives.delete(id);
    }
    expect(await look(link)).toMatchObject({ state: "OPEN" });
  });

  it.each(["room-1", "cal-1", "drive-1"])(
    "anything once %s is deleted",
    async (id) => {
      const link = await world.makeLink();
      world.delete(id);
      expect(await look(link)).toEqual(GONE);
    },
  );

  it("nor dies while the documents can't be read for a moment", async () => {
    const link = await world.makeLink();
    vi.spyOn(world.server()["readClient"], "get").mockRejectedValueOnce(
      new Error("Connection terminated"),
    );
    expect(await look(link)).toMatchObject({ status: 503, error: "TRY_AGAIN" });
    expect(await look(link)).toMatchObject({ state: "OPEN" });
  });

  it("a room of another drive that an event here names", async () => {
    world.drives.set("room-2", "drive-2");
    plan({ roomId: "room-2" });
    await expect(world.makeLink(OLA, "room-2")).rejects.toThrow();
    // A row that says so wouldn't help either.
    const link = await world.makeLink();
    const db = await world.tables();
    await db
      .updateTable("guest_links")
      .set({ room_id: "room-2", event_id: "evt-1" })
      .execute();
    expect(await look(link)).toEqual(GONE);
  });

  it("another event than the one it was made for", async () => {
    plan();
    const link = await world.makeLink();
    world.change("cal-1", [Calendar.actions.removeEvent({ id: "evt-1" })]);
    plan({ id: "evt-2" });
    expect(await look(link)).toEqual(GONE);
  });

  it("anything where calls aren't set up, and nothing else breaks", async () => {
    const link = await world.makeLink();
    vi.stubEnv("LIVEKIT_API_SECRET", "");
    expect(await look(link)).toEqual(GONE);
    await expect(world.makeLink()).rejects.toThrow("aren't set up");
    expect(await world.call("calendarGuestLink", MEL, room)).toBeNull();
    const seen = await world.call("calendarRoom", MEL, room);
    expect(seen.guests).toEqual([]);
    await world.call("calendarEndRoom", OLA, room);
  });

  it("anything after LiveKit's secret was changed", async () => {
    const link = await world.makeLink();
    vi.stubEnv("LIVEKIT_API_SECRET", "another");
    expect(await look(link)).toEqual(GONE);
  });

  it("anything for what was made up, without asking the database", async () => {
    const link = await world.makeLink();
    world.counts.sql = 0;
    for (const body of [
      ...[{}, { link: null }, { link: 7 }, { link: [link] }, "nonsense", "[]"],
      ...[{ link: `${link}x` }, { link: link.replace(".", "x.") }, "null"],
      { link: `${"A".repeat(16)}.${"A".repeat(24)}` },
    ])
      expect(await world.ask("look", body)).toEqual(GONE);
    expect(world.counts.sql).toBe(0);
  });
});

describe("who makes a link", () => {
  it.each([
    ["OLA", OLA, true],
    ["ADA", ADA, true],
    ["MEL", MEL, true],
    ["GIL, who may not create events", GIL, false],
    ["WIL, who isn't a member", WIL, false],
    ["REA, who only looks", REA, false],
    ["NIL, who has no access", NIL, false],
  ])("%s", async (_who, person, may) => {
    await world.makeLink(OLA);
    for (const name of [
      "calendarGuestLink",
      "calendarMakeGuestLink",
      "calendarStopGuestLink",
    ]) {
      const done = world.call(name, person, room);
      if (may) expect(await done).toBeTruthy();
      else await expect(done).rejects.toThrow();
    }
  });

  it("is told, with the time and the path", async () => {
    await world.makeLink();
    expect(await world.call("calendarGuestLink", OLA, room)).toEqual({
      path: expect.stringMatching(
        /^\/api\/@froid1911\/powerhouse-calendar\/call\?m=([\w-]{16})#\1\.[\w-]{24}$/,
      ) as string,
      ...{ madeBy: MEL, madeByName: "Mel", madeAt: START },
    });
  });

  it("gets the same one when two ask at once", async () => {
    const [one, two] = await Promise.all([
      world.makeLink(MEL),
      world.makeLink(ADA),
    ]);
    expect(one).toBe(two);
  });

  it("can't make one for an event whose call is gone", async () => {
    world.change("room-1", [
      MeetingRoom.actions.setUpRoom({
        ...{ title: "Old", calendarId: "cal-1", eventId: "evt-9" },
        ...{ kind: "MEET", hostId: OLA, locked: false, recording: false },
        allowGuests: true,
      }),
    ]);
    await expect(world.makeLink()).rejects.toThrow("was cancelled");
  });
});

it("a guest learns the title and the time, and no more", async () => {
  plan({ title: `Call with bob@acme.com and ${WIL}` });
  const answer = await look(await world.makeLink());
  expect(Object.keys(answer).sort()).toEqual([
    ...["allDay", "endsAt", "startsAt", "state", "status", "title"],
  ]);
  expect(answer.title).toBe("Call with … and …");
});

describe("the preview of a link, for which its id is enough", () => {
  const preview = (id: string | null) => world.preview(id);
  const idOf = (link: string) => link.split(".")[0];

  it("has the meeting's name and no time, without what isn't for guests", async () => {
    plan({ title: `Call with bob@acme.com and ${WIL}` });
    expect(await preview(idOf(await world.makeLink()))).toEqual({
      title: "Call with … and …",
      isPlanned: true,
    });
  });

  it("isn't the key: the id alone opens nothing", async () => {
    const id = idOf(await world.makeLink());
    for (const link of [id, `${id}.`, `${id}.${"A".repeat(24)}`])
      expect(await look(link)).toEqual(GONE);
  });

  it("ends with the link", async () => {
    plan();
    const id = idOf(await world.makeLink());
    await world.call("calendarStopGuestLink", MEL, room);
    expect(await preview(id)).toBeNull();
  });

  it("asks nothing for what is no id, and not for ever for made-up ones", async () => {
    await world.makeLink();
    world.counts.sql = 0;
    for (const id of [null, "", "x", "A".repeat(17), "'; drop table x"])
      expect(await preview(id)).toBeNull();
    expect(world.counts.sql).toBe(0);
    for (let i = 0; i < 500; i++) await preview(String(i).padStart(16, "0"));
    expect(world.counts.sql).toBeLessThanOrEqual(120);
  });
});

describe("what a look costs", () => {
  it("one row, two documents, one header, two places and one right", async () => {
    plan({ recurrence: "WEEKLY" });
    const link = await world.makeLink();
    for (const key of Object.keys(world.counts) as Array<
      keyof typeof world.counts
    >)
      world.counts[key] = 0;
    liveKit.asked.length = 0;
    await look(link);
    expect(world.counts).toEqual({
      ...{ reads: 2, headers: 1, edges: 2, rights: 1, sql: 1 },
    });
    expect(liveKit.asked).toEqual([]);
  });

  it("no more when many ask at the same moment", async () => {
    const link = await world.makeLink();
    Object.assign(world.counts, { reads: 0, sql: 0 });
    await Promise.all(Array.from({ length: 50 }, () => look(link)));
    expect(world.counts).toMatchObject({ reads: 2, sql: 1 });
  });
});

describe("the tables", () => {
  it("can be set up again, also twice at once", async () => {
    await world.makeLink();
    const db = await world.tables();
    await Promise.all([setUpTables(db), setUpTables(db)]);
    expect(await linkOfRoom(db, "room-1")).toBeTruthy();
  });

  it("hold no link that works, only its id", async () => {
    const link = await world.makeLink();
    const rows = await (
      await world.tables()
    )
      .selectFrom("guest_links")
      .selectAll()
      .execute();
    expect(JSON.stringify(rows)).not.toContain(link.split(".")[1]);
  });

  it("forget dead links after 7 days, and keep those of events", async () => {
    plan();
    await world.makeLink();
    await world.makeLink(MEL, "room-2");
    const db = await world.tables();
    const rooms = async () =>
      (await db.selectFrom("guest_links").select("room_id").execute()).map(
        (row) => row.room_id,
      );
    await cleanUp(db, Date.parse("2027-03-09T12:00:00Z"));
    expect((await rooms()).sort()).toEqual(["room-1", "room-2"]);
    await cleanUp(db, Date.parse("2027-03-09T14:00:00Z"));
    expect(await rooms()).toEqual(["room-1"]);
  });
});
