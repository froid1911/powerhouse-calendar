/** From the knock to the end of the call, and everything that puts a guest out. */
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
import { MeetingRoom } from "../../../document-models/meeting-room/index.js";
import { subscribe } from "../bus.js";
import {
  ADA,
  GIL,
  MEL,
  OLA,
  passOf,
  REA,
  setUpWorld,
  standInLiveKit,
  useFakeClock,
  WIL,
  type Answer,
} from "../world.fixture.js";
import type { Door } from "./door.js";
import { openDoor } from "./routes.js";
import { cleanUp } from "./store.js";

const room = { roomId: "room-1" };
const drive = { driveId: "drive-1" };
const GONE = { status: 200, state: "GONE" };

let liveKit: ReturnType<typeof standInLiveKit>;
let world: ReturnType<typeof setUpWorld>;
let warn: MockInstance<typeof console.warn>;
let link: string;
let ola: string;

beforeEach(async () => {
  useFakeClock("2027-03-02T14:00:00.000Z");
  warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  liveKit = standInLiveKit();
  world = setUpWorld("READ");
  link = await world.makeLink();
  ola = await world.comeIn(liveKit, OLA);
});
afterEach(async () => {
  await world.restart();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const knock = async (name = "Anna", more: Record<string, unknown> = {}) =>
  world.ask("knock", { link, name, ...more });
const state = (key: string | undefined) => world.ask("state", { key });
const pass = (key: string | undefined) => world.ask("pass", { key });
const guests = async (caller = OLA) =>
  (await world.call("calendarRoom", caller, room)).guests;
const answer = async (letIn: boolean, by = OLA, at = 0) =>
  world.call("calendarAnswerGuest", by, {
    ...{ ...room, guestId: (await guests())[at]?.id ?? "nobody", letIn },
  });
const letIn = (name?: string) => world.letIn(liveKit, OLA, link, name);
const remove = (id: string) =>
  world.call("calendarRemoveFromRoom", OLA, { ...room, participantId: id });
const write = (key: string | undefined, text: unknown) =>
  world.ask("chat", { key, text });
const inside = () => liveKit.inside("room-1");
/** In the room that the meeting has now, which may be a new one. */
const here = async () => liveKit.inside(await world.roomName());
const say = (text: string, by = OLA) =>
  world.call("calendarSendRoomChat", by, { ...room, text });

describe("waiting", () => {
  it("shows the team who is there, and gives no pass", async () => {
    const { key, ...knocked } = await knock();
    expect(knocked).toEqual({ status: 200, state: "WAITING" });
    expect(key).toMatch(/^[\w-]{43}$/);
    expect(await state(key)).toEqual({
      ...{ status: 200, state: "WAITING", teamIsHere: true },
    });
    expect(await pass(key)).toEqual({ status: 409, state: "WAITING" });
    expect(await guests()).toEqual([
      {
        id: expect.stringMatching(/^g_[\w-]{22}$/) as string,
        ...{ name: "Anna", state: "WAITING", sameName: false },
        ...{ answer: null, answeredAs: null },
      },
    ]);
  });

  it("says when nobody from the team is there", async () => {
    liveKit.leave("room-1", ola);
    const { key } = await knock();
    expect(await state(key)).toMatchObject({ teamIsHere: false });
  });

  it("tells the pages of the team at once", async () => {
    const lines = subscribe("drive-1");
    await knock();
    expect((await lines.next()).value).toMatchObject({
      ...{ kind: "ROOM_UPDATED", roomId: "room-1" },
    });
    await lines.return?.();
  });

  it("ends after 15 seconds without a question, and goes on with one", async () => {
    const { key } = await knock();
    await world.seconds(14);
    expect(await guests()).toHaveLength(1);
    await world.seconds(2);
    expect(await guests()).toEqual([]);
    expect(await state(key)).toMatchObject({ state: "WAITING" });
    expect(await guests()).toHaveLength(1);
  });

  it("isn't lost while the page asks every 3 seconds", async () => {
    const { key } = await knock();
    for (let asked = 0; asked < 20; asked += 1) {
      vi.advanceTimersByTime(3000);
      await state(key);
      expect(await guests()).toHaveLength(1);
    }
  });

  it("hears that the room was locked, and goes on when it is opened", async () => {
    const { key } = await knock();
    world.change("room-1", [MeetingRoom.actions.updateRoom({ locked: true })]);
    expect(await state(key)).toMatchObject({ state: "LOCKED" });
    await expect(answer(true)).rejects.toThrow("locked");
    world.change("room-1", [MeetingRoom.actions.updateRoom({ locked: false })]);
    await world.seconds(5);
    expect(await state(key)).toMatchObject({ state: "WAITING" });
  });

  it("needs a name that can be seen", async () => {
    for (const name of ["", " \u200b", 7, null, { toString: "x" }])
      expect(await knock(name as string)).toMatchObject({
        ...{ status: 400, error: "NAME" },
      });
    expect(await guests()).toEqual([]);
  });

  it("shows a second Anna as Anna 2, and warns of a member's name", async () => {
    await knock("Anna");
    await knock("anna");
    await knock("Mеl"); // With a Cyrillic letter.
    expect((await guests()).map((one) => [one.name, one.sameName])).toEqual([
      ["Anna", false],
      ["anna 2", false],
      ["Mеl", true],
    ]);
  });
});

describe("letting in", () => {
  it("gives a pass for this room, for two minutes, with a guest's rights", async () => {
    const { key } = await knock("Anna");
    const { id } = (await guests())[0];
    await answer(true);
    const { token = "", ...rest } = await pass(key);
    expect(rest).toEqual({
      ...{ status: 200, url: "wss://meet.test", expiresInSeconds: 120 },
    });
    const told = passOf(token);
    expect(told).toMatchObject({ sub: id, name: "Anna (guest)" });
    expect(told.exp - told.iat).toBe(120);
    expect(told.video).toEqual({
      ...{ room: "room-1", roomJoin: true, canSubscribe: true },
      ...{ canPublish: true, canPublishData: true },
      canPublishSources: [
        ...["microphone", "camera", "screen_share", "screen_share_audio"],
      ],
      ...{ canUpdateOwnMetadata: false, hidden: false, roomAdmin: false },
    });
  });

  it("keeps the same guest after a reload or a lost connection", async () => {
    const { key, id } = await letIn();
    liveKit.leave("room-1", id);
    await world.seconds(60);
    expect(await state(key)).toMatchObject({ state: "IN" });
    expect(passOf((await pass(key)).token ?? "").sub).toBe(id);
    expect(await knock("Anna", { key })).toEqual({
      ...{ status: 200, state: "IN", key },
    });
  });

  it("is for members who are in the call", async () => {
    await knock();
    await expect(answer(true, MEL)).rejects.toThrow("Join the meeting first");
    await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
    // On the list and not connected: they see nobody.
    await expect(answer(true, MEL)).rejects.toThrow("Join the meeting first");
    await world.comeIn(liveKit, WIL);
    await expect(answer(true, WIL)).rejects.toThrow("Only members");
    await world.comeIn(liveKit, GIL);
    await answer(true, GIL);
    expect(await guests()).toMatchObject([{ state: "IN" }]);
  });

  it("does it once when two press the button", async () => {
    await knock();
    const [{ id }] = await guests();
    await world.comeIn(liveKit, MEL);
    const both = [OLA, MEL].map((by) =>
      world.call("calendarAnswerGuest", by, {
        ...{ ...room, guestId: id, letIn: true },
      }),
    );
    expect(await Promise.all(both)).toHaveLength(2);
    await expect(
      world.call("calendarAnswerGuest", MEL, {
        ...{ ...room, guestId: id, letIn: false },
      }),
    ).rejects.toThrow("is in already");
  });

  it("takes only ids of guests who wait for this room", async () => {
    const other = await world.makeLink(MEL, "room-2");
    await world.ask("knock", { link: other, name: "Anna" });
    const [{ id }] = (
      await world.call("calendarRoom", MEL, { roomId: "room-2" })
    ).guests;
    for (const guestId of [id, "nobody", ola])
      await expect(
        world.call("calendarAnswerGuest", OLA, {
          ...{ ...room, guestId, letIn: true },
        }),
      ).rejects.toThrow("aren't waiting any more");
  });

  it("waits until nobody is there under their address", async () => {
    const { key } = await letIn();
    liveKit.enter("room-1", MEL);
    expect(await pass(key)).toMatchObject({ status: 409 });
    await knock("Ben");
    await expect(answer(true)).rejects.toThrow("reload the page");
  });

  it("gives no pass while nobody from the team is there", async () => {
    const { key } = await letIn();
    liveKit.leave("room-1", ola);
    expect(await pass(key)).toMatchObject({
      ...{ status: 409, state: "IN", error: "NOBODY_HERE" },
    });
  });

  it("counts for this call, and not a week later", async () => {
    const { key, id } = await letIn();
    // The server was away when the call ended.
    await world.restart();
    liveKit.leave("room-1", id);
    vi.setSystemTime(Date.parse("2027-03-02T15:01:00.000Z"));
    expect(await state(key)).toMatchObject({ state: "LEFT" });
    expect(await pass(key)).toEqual({ status: 409, state: "LEFT" });
  });
});

describe("what a guest gets", () => {
  it("the room as listed here, without addresses", async () => {
    await say("From before");
    await world.seconds(1);
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    await world.seconds(1);
    await say("Welcome");
    const seen = await state(anna.key);
    expect(seen).toEqual({
      ...{ status: 200, state: "IN" },
      room: {
        ...{ title: "Standup", startsAt: null, endsAt: null, allDay: false },
        ...{ locked: false, hand: false, raisedHands: [] },
        you: { callId: anna.id, name: "Anna" },
        people: [
          { callId: ola, name: "Ola", isGuest: false },
          { callId: anna.id, name: "Anna", isGuest: true },
          { callId: ben.id, name: "Ben", isGuest: true },
        ],
        chat: [
          {
            id: expect.any(String) as string,
            ...{ callId: ola, name: "Ola", text: "Welcome" },
            ...{ at: "2027-03-02T14:00:02.000Z", isGuest: false },
          },
        ],
      },
    });
    expect(JSON.stringify(seen)).not.toMatch(/0x[0-9a-f]{4}|room-1|cal-1|drive-1/i);
  });

  it("no address where a member has one for a name", async () => {
    world.change("cal-1", [
      Calendar.actions.updateMember({ id: MEL, name: MEL }),
    ]);
    await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
    const { token } = await world.call<{ token: string }>(
      ...(["calendarVoicePass", MEL, room] as const),
    );
    liveKit.enter("room-1", passOf(token).sub);
    expect(passOf(token).name).toBe("Member");
    const { key } = await letIn();
    expect(JSON.stringify(await state(key))).not.toMatch(/0x[0-9a-f]{4}/i);
  });

  it("nothing while waiting, or after they were sent away", async () => {
    const { key } = await knock();
    expect(Object.keys(await state(key)).sort()).toEqual([
      ...["state", "status", "teamIsHere"],
    ]);
    await answer(false);
    expect(await state(key)).toEqual({ status: 200, state: "REFUSED" });
  });

  it("is told to members only", async () => {
    await knock();
    expect(await guests(MEL)).toHaveLength(1);
    expect(await guests(REA)).toEqual([]);
    expect(await guests(WIL)).toEqual([]);
  });
});

describe("no pass, and out of the call", () => {
  it("after Refuse, until the call ends", async () => {
    const { key } = await knock();
    await answer(false);
    expect(await pass(key)).toEqual({ status: 409, state: "REFUSED" });
    expect(await knock("Another name", { key })).toEqual({
      ...{ status: 409, state: "REFUSED" },
    });
    expect(await guests()).toEqual([]);
    await world.call("calendarEndRoom", OLA, room);
    await world.comeIn(liveKit, OLA);
    expect(await knock("Anna", { key })).toMatchObject({ state: "WAITING" });
  });

  it("after Remove, also with the pass from before", async () => {
    const { key, id } = await letIn();
    const seen = await remove(id);
    expect(seen.guests).toEqual([]);
    expect(inside()).toEqual([ola]);
    expect(await state(key)).toEqual({ status: 200, state: "REMOVED" });
    expect(await pass(key)).toEqual({ status: 409, state: "REMOVED" });
    expect(await knock("Anna", { key })).toMatchObject({ state: "REMOVED" });
    liveKit.enter("room-1", id);
    await world.seconds(20);
    expect(inside()).toEqual([]);
    await world.comeIn(liveKit, OLA);
    expect(await here()).toEqual([ola]);
  });

  it("Remove is for hosts", async () => {
    const { id } = await letIn();
    await world.comeIn(liveKit, MEL);
    await expect(
      world.call("calendarRemoveFromRoom", MEL, { ...room, participantId: id }),
    ).rejects.toThrow("to control this meeting");
    expect(inside()).toContain(id);
  });

  it("a removed guest can't leave and knock again", async () => {
    const { key, id } = await letIn();
    await remove(id);
    expect(await world.ask("leave", { key })).toEqual({ status: 204 });
    expect(await knock("Anna", { key })).toMatchObject({ state: "REMOVED" });
  });

  it("after the link was stopped: at once", async () => {
    const { key } = await letIn();
    const waiting = await knock("Ben");
    await world.call("calendarStopGuestLink", MEL, room);
    expect(inside()).toEqual([ola]);
    for (const one of [key, waiting.key]) {
      expect(await state(one)).toEqual(GONE);
      expect((await pass(one)).token).toBeUndefined();
    }
  });

  it("after guests were switched off: at once", async () => {
    const { key } = await letIn();
    const waiting = await knock("Ben");
    const seen = await world.call("calendarUpdateRoomSettings", OLA, {
      ...{ ...room, allowGuests: false },
    });
    expect(seen.guests).toEqual([]);
    expect(inside()).toEqual([ola]);
    expect(await state(key)).toEqual(GONE);
    expect(await state(waiting.key)).toEqual(GONE);
  });

  it("after the link's maker was removed: at once", async () => {
    const { key } = await letIn();
    await world.call("calendarRemoveMember", OLA, { ...drive, memberId: MEL });
    expect(inside()).toEqual([ola]);
    expect(await state(key)).toEqual(GONE);
    expect((await pass(key)).token).toBeUndefined();
  });

  it("after its maker lost their access: within 20 seconds", async () => {
    const { key } = await letIn();
    world.levels.delete(MEL);
    expect(await pass(key)).toEqual(GONE);
    await world.seconds(20);
    expect(inside()).toEqual([ola]);
  });

  it("after End for all: everybody asks again", async () => {
    const { key, id } = await letIn();
    await world.call("calendarEndRoom", OLA, room);
    expect(inside()).toEqual([]);
    expect(await state(key)).toMatchObject({ state: "OVER" });
    expect((await pass(key)).token).toBeUndefined();
    await world.comeIn(liveKit, OLA);
    expect(await pass(key)).toEqual({ status: 409, state: "LEFT" });
    liveKit.enter("room-1", id);
    await world.seconds(20);
    expect(inside()).toEqual([]);
    expect(await here()).toEqual([ola]);
    const again = await knock("Anna", { key });
    expect(again).toMatchObject({ status: 200, state: "WAITING" });
    expect(again.key).not.toBe(key);
  });

  it("after End for all, also whoever asks at that very moment", async () => {
    const { key } = await letIn();
    // Someone who waits keeps the answer of a moment ago at hand.
    const bo = await knock("Bo");
    await state(bo.key);
    let isEnding = true;
    const ending = world.call("calendarEndRoom", OLA, room).finally(() => {
      isEnding = false;
    });
    const heard = new Set<unknown>();
    while (isEnding) heard.add((await state(key)).state);
    await ending;
    expect(heard).not.toContain("LEFT");
  });

  it("after an older version ended the call", async () => {
    const { key } = await letIn();
    world.change("room-1", [
      MeetingRoom.actions.endRoom({ endedAt: "2027-03-02T14:00:00.000Z" }),
    ]);
    expect(await state(key)).toMatchObject({ state: "OVER" });
    expect(await pass(key)).toMatchObject({ status: 409, state: "OVER" });
    await world.seconds(20);
    // That version closed only the room it knows, which may be an old one.
    expect(await here()).toEqual([]);
  });

  it("two minutes after the last member has left", async () => {
    const { key, id } = await letIn();
    liveKit.leave("room-1", ola);
    await world.seconds(100);
    expect(inside()).toEqual([id]);
    await world.seconds(60);
    expect(inside()).toEqual([]);
    expect(await state(key)).toMatchObject({ state: "LEFT" });
  });

  it("not when a member is back in time", async () => {
    const { id } = await letIn();
    liveKit.leave("room-1", ola);
    await world.seconds(100);
    liveKit.enter("room-1", ola);
    await world.seconds(40);
    liveKit.leave("room-1", ola);
    await world.seconds(100);
    expect(inside()).toEqual([id]);
  });

  it("not when the room is locked or the time is up", async () => {
    const { key, id } = await letIn();
    world.change("room-1", [MeetingRoom.actions.updateRoom({ locked: true })]);
    await world.seconds(40);
    expect(inside()).toContain(id);
    expect(await state(key)).toMatchObject({ room: { locked: true } });
    expect((await pass(key)).token).toBeTruthy();
  });

  it("whoever was never let in", async () => {
    liveKit.enter("room-1", `g_${"x".repeat(22)}`, "EG_recorder");
    await world.seconds(20);
    expect(inside()).toEqual([ola, "EG_recorder"]);
  });

  it("nobody while LiveKit or the database can't be asked", async () => {
    const { key, id } = await letIn();
    liveKit.state.isAway = true;
    await world.seconds(300);
    expect(await pass(key)).toMatchObject({ status: 503, error: "TRY_AGAIN" });
    liveKit.state.isAway = false;
    await world.seconds(20);
    expect(inside()).toContain(id);
  });

  it("also on a Switchboard that is open to everybody", async () => {
    Object.assign(world.server()["authorizationService"].config, {
      policy: "OPEN",
    });
    const { id } = await letIn();
    await remove(id);
    liveKit.enter("room-1", id);
    await world.seconds(20);
    expect(inside()).toEqual([]);
    await world.comeIn(liveKit, OLA);
    expect(await here()).toEqual([ola]);
  });
});

describe("leaving", () => {
  it("takes them off the lists, and they can ask again", async () => {
    const { key, id } = await letIn();
    // What a page sends that is being closed.
    expect(await world.ask("leave", { key })).toEqual({ status: 204 });
    expect(inside()).not.toContain(id);
    expect(await guests()).toEqual([]);
    expect(await state(key)).toEqual({ status: 200, state: "LEFT" });
    expect(await knock("Anna", { key })).toMatchObject({ state: "WAITING" });
  });

  describe("because the page closes", () => {
    const close = (key: string) => world.ask("leave", { key, closing: true });

    it("they have left after 20 seconds, also from the call", async () => {
      const { key, id } = await letIn();
      expect(await close(key)).toEqual({ status: 204 });
      expect(inside()).toContain(id);
      await world.seconds(21);
      expect(inside()).not.toContain(id);
      expect(await state(key)).toEqual({ status: 200, state: "LEFT" });
    });

    it("they stay when another server hears that it was only loading again", async () => {
      const { key } = await letIn();
      const { key: waits = "" } = await knock("Bea");
      await close(key);
      await close(waits);
      world.another();
      for (let i = 0; i < 4; i += 1) {
        await world.seconds(5);
        await world.ask("pass", { key });
        expect(await state(waits)).toMatchObject({ state: "WAITING" });
      }
      await world.seconds(10);
      expect(await state(key)).toMatchObject({ state: "IN" });
      expect(await state(waits)).toMatchObject({ state: "WAITING" });
    });

    it("they stay when it was only loading again", async () => {
      const { key } = await letIn();
      const { key: waits = "" } = await knock("Bea");
      await close(key);
      await close(waits);
      await world.seconds(5);
      expect(await state(key)).toMatchObject({ state: "IN" });
      expect(await knock("Bea", { key: waits })).toMatchObject({
        state: "WAITING",
      });
      await world.seconds(30);
      expect(await state(key)).toMatchObject({ state: "IN" });
      expect(await state(waits)).toMatchObject({ state: "WAITING" });
    });

    it("they have left once, though it closes twice", async () => {
      const { key } = await letIn();
      await close(key);
      await world.seconds(3);
      await close(key);
      await world.seconds(19);
      expect((await guests()).map(({ state }) => state)).toEqual(["IN"]);
      await world.seconds(2);
      expect(await guests()).toEqual([]);
    });
  });

  it("says nothing about a key that nobody has", async () => {
    for (const key of ["A".repeat(43), "x", null, { a: 1 }]) {
      expect(await world.ask("leave", { key })).toEqual({ status: 204 });
      expect(await world.ask("state", { key })).toEqual(GONE);
      expect(await world.ask("pass", { key })).toEqual(GONE);
    }
  });
});

describe("limits", () => {
  const from = (address: string) => ({ "x-forwarded-for": address });

  it("20 knocks in 10 minutes for each address at a link, whatever is before it", async () => {
    const other = await world.makeLink(MEL, "room-2");
    const ask = (at: number, address = "1.2.3.4", to = link) =>
      world.ask(
        "knock",
        { link: to, name: "" },
        from(`${at}.9.9.9, ${address}`),
      );
    for (let at = 0; at < 20; at += 1)
      expect(await ask(at)).toMatchObject({ error: "NAME" });
    expect(await ask(20)).toMatchObject({ status: 429, error: "SLOW_DOWN" });
    expect(await ask(20, "5.6.7.8")).toMatchObject({ error: "NAME" });
    // A whole office has one address, and may have two meetings.
    expect(await ask(20, "1.2.3.4", other)).toMatchObject({ error: "NAME" });
    await world.seconds(600);
    expect(await ask(20)).toMatchObject({ error: "NAME" });
  });

  it("30 knocks in 10 minutes for each link, and a dead one is still dead", async () => {
    const ask = (at: number) =>
      world.ask("knock", { link, name: "" }, from(`1.1.1.${at}`));
    for (let at = 0; at < 30; at += 1)
      expect(await ask(at)).toMatchObject({ error: "NAME" });
    expect(await ask(30)).toMatchObject({ status: 429 });
    await world.call("calendarStopGuestLink", MEL, room);
    expect(await ask(31)).toEqual(GONE);
  });

  it("10 who wait", async () => {
    for (let at = 0; at < 10; at += 1) await knock(`Guest ${at}`);
    expect(await knock()).toMatchObject({ status: 429, error: "FULL" });
    expect(await guests()).toHaveLength(10);
    await world.seconds(16);
    expect(await knock()).toMatchObject({ state: "WAITING" });
  });

  it("10 in the call", async () => {
    for (let at = 0; at < 10; at += 1) await letIn(`Guest ${at}`);
    await knock();
    await expect(answer(true, OLA, 10)).rejects.toThrow("10 guests");
  });

  it("4 KB for each question, open to everybody", async () => {
    const asked: unknown[] = [];
    const post = (path: string, options: object) => {
      asked.push([path, options]);
      return { url: path, dispose: () => undefined };
    };
    openDoor({ post }, {} as Door);
    expect(asked).toEqual(
      ["look", "answer", "knock", "state", "pass", "leave", "chat", "hand"].map(
        (name) => [
          `call/${name}`,
          { auth: "public", body: "parsed", maxBodyBytes: 4096 },
        ],
      ),
    );
  });
});

describe("a dead link", () => {
  it("answers no sooner than an invented one, at every address", async () => {
    vi.useRealTimers();
    const handlers = new Map<string, (request: Request) => Promise<Response>>();
    const post = (path: string, _options: object, handler: never) => {
      handlers.set(path, handler);
      return { url: path, dispose: () => undefined };
    };
    openDoor({ post } as never, world.server()["door"]);
    await world.call("calendarStopGuestLink", MEL, room);
    const took = async (name: string, body: object) => {
      const began = performance.now();
      const answer = await handlers.get(`call/${name}`)!(
        new Request("https://switchboard.test", {
          ...{ method: "POST", body: JSON.stringify(body) },
        }),
      );
      expect([answer.status, await answer.json()]).toEqual([
        ...[200, { state: "GONE" }],
      ]);
      expect(answer.headers.get("cache-control")).toBe("no-store");
      return performance.now() - began;
    };
    for (const name of ["look", "knock", "answer"])
      for (const one of [link, "nonsense"])
        expect(await took(name, { link: one, name: "Anna" })).toBeGreaterThan(
          240,
        );
  });
});

describe("a restart or a second server", () => {
  it("goes on from the tables", async () => {
    const { key, id } = await letIn();
    const waiting = await knock("Ben");
    await world.restart();
    expect(await state(key)).toMatchObject({ state: "IN" });
    expect(await state(waiting.key)).toMatchObject({ state: "WAITING" });
    await world.start();
    await world
      .tables()
      .then((db) =>
        db.updateTable("guest_visits").set({ state: "REMOVED" }).execute(),
      );
    await world.seconds(20);
    expect(inside()).not.toContain(id);
  });

  it("tells its own pages about a knock that it didn't hear", async () => {
    await knock();
    await world.restart();
    await world.call("calendarVoicePass", OLA, room);
    const lines = subscribe("drive-1");
    await world.seconds(1);
    await knock("Ben");
    await world.seconds(20);
    expect((await lines.next()).value).toMatchObject({ roomId: "room-1" });
    await lines.return?.();
  });

  it.each([
    ["message", "chat", { text: "Hello" }],
    ["hand", "hand", { raised: true }],
  ])(
    "tells its own pages about a guest's %s that it didn't hear",
    async (_what, name, input) => {
      const { key } = await letIn();
      // Whoever got a pass from the first server is watched by it.
      await world.seconds(40);
      const lines = subscribe("drive-1");
      expect(await world.ask(name, { key, ...input })).toMatchObject({
        status: 200,
      });
      await lines.next();
      let isTold = false;
      const next = lines.next().then(() => (isTold = true));
      await world.seconds(20);
      expect(isTold).toBe(true);
      await lines.return?.();
      await next;
      // Once, and not every 20 seconds.
      const more = subscribe("drive-1");
      let isToldAgain = false;
      const again = more.next().then(({ done }) => (isToldAgain = !done));
      await world.seconds(60);
      expect(isToldAgain).toBe(false);
      await more.return?.();
      await again;
    },
  );

  it("asks nothing once the last guest's call is over", async () => {
    const { key, id } = await letIn();
    const waiting = await knock("Ben");
    await answer(false, OLA, 1);
    liveKit.leave("room-1", id);
    liveKit.leave("room-1", ola);
    await world.seconds(400);
    // The "no" was for that call.
    expect(await state(waiting.key)).toMatchObject({ state: "LEFT" });
    expect(await state(key)).toMatchObject({ state: "LEFT" });
    // For a day it looks whether somebody opened the old room again.
    vi.setSystemTime(Date.now() + 86_400_000);
    await world.seconds(40);
    const [asked, sql] = [liveKit.asked.length, world.counts.sql];
    await world.seconds(3000);
    expect(liveKit.asked).toHaveLength(asked);
    expect(world.counts.sql).toBe(sql);
  });
});

type Line = {
  callId: string;
  name: string;
  text: string;
  isGuest: boolean;
};
type Seen = { chat: Line[]; raisedHands: string[]; hand: boolean };
const seenBy = (answer: Answer) => answer.room as Seen;
const texts = (answer: Answer) =>
  seenBy(answer).chat.map(({ name, text }) => `${name}: ${text}`);

describe("messages", () => {
  const forTeam = async (caller = OLA) =>
    (await world.call("calendarRoom", caller, room)).chat.map(
      ({ authorName, text }) => `${authorName}: ${text}`,
    );

  it("go both ways, in the order in which they were written", async () => {
    const { key, id } = await letIn();
    await say("Welcome");
    await world.seconds(1);
    const answer = await write(key, " Hello\nthere ");
    expect(answer).toMatchObject({ status: 200, state: "IN" });
    expect(texts(answer)).toEqual(["Ola: Welcome", "Anna: Hello\nthere"]);
    expect(seenBy(answer).chat[1]).toMatchObject({ callId: id, isGuest: true });
    await world.seconds(1);
    await say("How are you?");
    expect(await forTeam()).toEqual([
      ...["Ola: Welcome", "Anna (guest): Hello\nthere", "Ola: How are you?"],
    ]);
    const { chat } = await world.call("calendarRoom", OLA, room);
    expect(chat[1].authorId).toBe(id);
    // The document never hears of it.
    expect(world.stored("room-1")).not.toContain("there");
  });

  it("from before they came in are nobody's business", async () => {
    await say("About Ben");
    await world.seconds(1);
    const anna = await letIn("Anna");
    await world.seconds(1);
    await write(anna.key, "Before Ben");
    await world.seconds(1);
    const ben = await letIn("Ben");
    await world.seconds(1);
    await write(anna.key, "Hello Ben");
    expect(texts(await state(ben.key))).toEqual(["Anna: Hello Ben"]);
    expect(texts(await state(anna.key))).toEqual([
      ...["Anna: Before Ben", "Anna: Hello Ben"],
    ]);
  });

  it("stay for the team when their writer is removed, for 7 days", async () => {
    const { key, id } = await letIn();
    await write(key, "Something bad");
    await remove(id);
    expect(await forTeam()).toEqual(["Anna (guest): Something bad"]);
    const db = await world.tables();
    await cleanUp(db, Date.parse("2027-03-08T14:00:00.000Z"));
    expect(await forTeam()).toHaveLength(1);
    await cleanUp(db, Date.parse("2027-03-09T14:00:00.000Z"));
    expect(await forTeam()).toEqual([]);
  });

  it("are for the team and those in the call", async () => {
    const { key } = await letIn();
    await write(key, "Hello");
    expect(await forTeam(MEL)).toHaveLength(1);
    expect(await forTeam(REA)).toEqual([]);
    expect(await forTeam(WIL)).toEqual([]);
    await world.comeIn(liveKit, WIL);
    expect(await forTeam(WIL)).toHaveLength(1);
    await world.ask("leave", { key });
    expect(await forTeam(ADA)).toHaveLength(1);
  });

  it("need somebody who is in the call", async () => {
    const waits = await knock("Ben");
    expect(await write(waits.key, "Hello")).toEqual({
      ...{ status: 409, state: "WAITING" },
    });
    await answer(false);
    expect(await write(waits.key, "Hello")).toEqual({
      ...{ status: 409, state: "REFUSED" },
    });
    const { key, id } = await letIn();
    liveKit.leave("room-1", id);
    expect(await write(key, "Hello")).toMatchObject({
      ...{ status: 409, error: "NOT_IN_CALL" },
    });
    liveKit.enter("room-1", id);
    liveKit.state.isAway = true;
    expect(await write(key, "Hello")).toMatchObject({ status: 503 });
    liveKit.state.isAway = false;
    await remove(id);
    expect(await write(key, "Hello")).toEqual({
      ...{ status: 409, state: "REMOVED" },
    });
    expect(await write("A".repeat(43), "Hello")).toEqual(GONE);
    await world.call("calendarStopGuestLink", MEL, room);
    expect(await write(key, "Hello")).toMatchObject({ status: 409 });
    expect(await forTeam()).toEqual([]);
  });

  it("can't name another writer", async () => {
    const { key } = await letIn("Anna");
    const ben = await letIn("Ben");
    await world.ask("chat", {
      ...{ key, text: "Hello", name: "Ola", visit_id: ben.id, id: ben.id },
      ...{ callId: ola, authorId: OLA, room_id: "room-2", at: "2020-01-01" },
    });
    const { chat } = seenBy(await state(ben.key));
    expect(chat).toMatchObject([{ name: "Anna", isGuest: true }]);
    expect(chat[0].callId).not.toBe(ben.id);
  });

  it("are text, up to 500 letters", async () => {
    const { key } = await letIn();
    for (const text of ["", " \u200b\n", 7, null, ["a"], { toString: "x" }])
      expect(await write(key, text)).toMatchObject({
        ...{ status: 400, error: "EMPTY" },
      });
    await world.seconds(10);
    expect(await write(key, "a".repeat(501))).toMatchObject({
      ...{ status: 400, error: "TOO_LONG" },
    });
    expect(texts(await write(key, "🎉".repeat(500)))).toHaveLength(1);
  });

  it("10 in 10 seconds and 150 in 10 minutes for each guest", async () => {
    const { key } = await letIn("Anna");
    const ben = await letIn("Ben");
    for (let at = 0; at < 10; at += 1)
      expect(await write(key, "a")).toMatchObject({ status: 200 });
    expect(await write(key, "a")).toMatchObject({
      ...{ status: 429, error: "TOO_FAST", state: "IN" },
    });
    expect(await write(ben.key, "a")).toMatchObject({ status: 200 });
    for (let round = 1; round < 15; round += 1) {
      vi.advanceTimersByTime(10_000);
      for (let at = 0; at < 10; at += 1) await write(key, "a");
    }
    vi.advanceTimersByTime(10_000);
    expect(await write(key, "a")).toMatchObject({ status: 429 });
  });
});

describe("hands", () => {
  const raise = (key: string, raised: unknown = true) =>
    world.ask("hand", { key, raised });
  const forTeam = async () =>
    (await world.call("calendarRoom", OLA, room)).raisedHands;

  it("are seen by everybody, both ways", async () => {
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    expect(await raise(anna.key)).toMatchObject({
      ...{ status: 200, room: { hand: true, raisedHands: [anna.id] } },
    });
    expect(await forTeam()).toEqual([anna.id]);
    await world.call("calendarSetHand", OLA, { ...room, raised: true });
    expect(seenBy(await state(ben.key))).toMatchObject({
      ...{ hand: false, raisedHands: [ola, anna.id] },
    });
    expect(await raise(anna.key, false)).toMatchObject({
      ...{ room: { hand: false, raisedHands: [ola] } },
    });
  });

  it("a guest moves only their own", async () => {
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    await raise(anna.key);
    await world.ask("hand", {
      ...{ key: ben.key, raised: false, id: anna.id, participantId: anna.id },
    });
    expect(await forTeam()).toEqual([anna.id]);
    for (const raised of ["", "false", 0, null])
      expect(await raise(anna.key, raised)).toMatchObject({ status: 400 });
    expect(await forTeam()).toEqual([anna.id]);
  });

  it("a host lowers a guest's, and can't raise it", async () => {
    const { key, id } = await letIn();
    await raise(key);
    const set = (by: string, raised: boolean) =>
      world.call("calendarSetHand", by, { ...room, participantId: id, raised });
    await world.comeIn(liveKit, MEL);
    await expect(set(MEL, false)).rejects.toThrow("to control this meeting");
    expect((await set(OLA, false)).raisedHands).toEqual([]);
    expect(await state(key)).toMatchObject({ room: { hand: false } });
    await expect(set(OLA, true)).rejects.toThrow("your own hand");
  });

  it("go down when the guest leaves", async () => {
    const { key } = await letIn();
    await raise(key);
    await world.ask("leave", { key });
    expect(await forTeam()).toEqual([]);
  });

  it("10 times in 10 seconds", async () => {
    const { key } = await letIn();
    for (let at = 0; at < 10; at += 1) await raise(key, at % 2 === 0);
    expect(await raise(key)).toMatchObject({ status: 429, error: "TOO_FAST" });
  });
});

describe("news for the guests in a call", () => {
  it("goes to them alone, and not to who made it", async () => {
    await say("Nobody to tell");
    await world.settled();
    expect(liveKit.told).toEqual([]);
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    await knock("Cleo");
    await say("Welcome");
    await world.settled();
    expect(liveKit.told).toEqual([[anna.id, ben.id]]);
    await world.seconds(2);
    await write(anna.key, "Hello");
    await world.settled();
    expect(liveKit.told.slice(1)).toEqual([[ben.id]]);
  });

  it("comes once a second at most, and not without the last change", async () => {
    const { key, id } = await letIn();
    for (let at = 0; at < 8; at += 1) await say(`Line ${at}`);
    await write(key, "Hello");
    await world.settled();
    expect(liveKit.told).toHaveLength(1);
    await world.seconds(1);
    expect(liveKit.told).toEqual([[id], [id]]);
    await world.seconds(5);
    expect(liveKit.told).toHaveLength(2);
  });

  it("tells the team's pages at once", async () => {
    const { key } = await letIn();
    const lines = subscribe("drive-1");
    await write(key, "Hello");
    expect((await lines.next()).value).toMatchObject({
      ...{ kind: "ROOM_UPDATED", roomId: "room-1" },
    });
    await lines.return?.();
  });
});

describe("what is kept", () => {
  it("deletes visits and chat before they are 7 days old", async () => {
    const { key } = await knock();
    const db = await world.tables();
    await db
      .insertInto("guest_chat")
      .values({
        ...{ id: "1", room_id: "room-1", visit_id: "g_1", name: "Anna" },
        ...{ text: "Hello", at: "2027-03-02T14:00:00.000Z" },
      })
      .execute();
    const left = async () =>
      (await db.selectFrom("guest_visits").select("id").execute()).length +
      (await db.selectFrom("guest_chat").select("id").execute()).length;
    await cleanUp(db, Date.parse("2027-03-08T14:00:00.000Z"));
    expect(await left()).toBe(2);
    vi.setSystemTime(Date.parse("2027-03-09T13:30:00.000Z"));
    await world.start();
    expect(await left()).toBe(0);
    expect(await state(key)).toEqual(GONE);
  });

  it("cleans up every hour without a call", async () => {
    await knock();
    await world.start();
    const db = await world.tables();
    const left = () => db.selectFrom("guest_visits").select("id").execute();
    vi.setSystemTime(Date.parse("2027-03-09T11:30:00.000Z"));
    for (const visits of [1, 0]) {
      await vi.advanceTimersByTimeAsync(3_600_000);
      await world.settled();
      expect(await left()).toHaveLength(visits);
    }
  });

  it("stores and logs no key, link or secret", async () => {
    const { key } = await letIn();
    const rows = await (
      await world.tables()
    )
      .selectFrom("guest_visits")
      .selectAll()
      .execute();
    expect(JSON.stringify(rows)).not.toContain(key);
    vi.spyOn(world.server()["door"], "state").mockRejectedValue(
      new Error("The database is away"),
    );
    expect(await state(key)).toMatchObject({ status: 503, error: "TRY_AGAIN" });
    expect(warn).toHaveBeenCalled();
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).toContain("The database is away");
    for (const secret of [key, link, link.split(".")[0]])
      expect(logged).not.toContain(secret);
  });
});

describe("what it costs", () => {
  const count = async (task: () => Promise<unknown>) => {
    Object.assign(world.counts, { reads: 0, edges: 0, rights: 0, sql: 0 });
    liveKit.asked.length = 0;
    await task();
    const { reads, sql } = world.counts;
    return { reads, sql, liveKit: liveKit.asked.length };
  };

  it("a knock", async () => {
    expect(await count(() => knock())).toEqual({
      ...{ reads: 2, sql: 3, liveKit: 0 },
    });
  });

  it("ten who wait for a minute", async () => {
    const keys: Array<string | undefined> = [];
    for (let at = 0; at < 10; at += 1) keys.push((await knock(`G ${at}`)).key);
    await world.restart();
    await state("A".repeat(43)); // Sets up the tables.
    const {
      reads,
      sql,
      liveKit: asked,
    } = await count(async () => {
      for (let round = 0; round < 20; round += 1) {
        vi.advanceTimersByTime(3000);
        await Promise.all(keys.map(state));
      }
    });
    // Every second time, one answer about the meeting for all ten.
    expect({ reads, asked }).toEqual({ reads: 20, asked: 10 });
    // One row for each question, and a note of it every 6 seconds. And what
    // LiveKit calls the room, each time it is asked.
    expect(sql).toBe(200 + 100 + 10);
  });

  it("a guest in the call, their pass, and leaving", async () => {
    const { key } = await letIn();
    expect(await count(() => state(key))).toEqual({
      ...{ reads: 2, sql: 4, liveKit: 1 },
    });
    expect(await count(() => write(key, "Hello"))).toEqual({
      ...{ reads: 2, sql: 5, liveKit: 1 },
    });
    expect(await count(() => pass(key))).toEqual({
      ...{ reads: 2, sql: 3, liveKit: 1 },
    });
    expect(await count(() => world.ask("leave", { key }))).toEqual({
      ...{ reads: 0, sql: 3, liveKit: 1 },
    });
  });

  it("ten guests who ask at the same moment", async () => {
    const keys: string[] = [];
    for (let at = 0; at < 10; at += 1) keys.push((await letIn(`G ${at}`)).key);
    await world.seconds(1);
    const { reads, liveKit: asked } = await count(() =>
      Promise.all(keys.map(state)),
    );
    expect({ reads, asked }).toEqual({ reads: 2, asked: 1 });
  });

  it("one check of a call with ten guests", async () => {
    for (let at = 0; at < 10; at += 1) await letIn(`Guest ${at}`);
    await world.seconds(20);
    expect(await count(() => world.seconds(20))).toEqual({
      ...{ reads: 2, sql: 4, liveKit: 1 },
    });
  });

  it("a member's look at a room: three short lists more, and one of who waits", async () => {
    const look = () => world.call("calendarRoom", ADA, room);
    expect(await count(look)).toMatchObject({ reads: 1, sql: 3 });
    await knock();
    expect(await count(look)).toMatchObject({ reads: 2, sql: 4 });
  });
});

describe("two at once, and a second server", () => {
  it("120 questions a minute for each visit", async () => {
    const { key } = await letIn("Anna");
    const ben = await letIn("Ben");
    for (let at = 0; at < 120; at += 1)
      expect(await state(key)).toMatchObject({ status: 200, state: "IN" });
    expect(await state(key)).toMatchObject({ status: 429, error: "TOO_FAST" });
    expect(await state(ben.key)).toMatchObject({ status: 200 });
    // A page that is told to slow down is there all the same.
    await world.seconds(61);
    expect(await state(key)).toMatchObject({ status: 200, state: "IN" });
  });

  it("nobody hears for a second what was true before they were removed", async () => {
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    await Promise.all([state(anna.key), state(ben.key)]);
    await remove(anna.id);
    expect(await state(anna.key)).toEqual({ status: 200, state: "REMOVED" });
    expect(JSON.stringify(await state(ben.key))).not.toContain(anna.id);
  });

  it.each([true, false])(
    "the second of two who answer hears what is true now (first: %s)",
    async (first) => {
      await knock("Ben");
      const [{ id }] = await guests();
      await world.comeIn(liveKit, MEL);
      const [one, other] = await Promise.allSettled(
        [first, !first].map((letIn, at) =>
          world.call("calendarAnswerGuest", [OLA, MEL][at], {
            ...{ ...room, guestId: id, letIn },
          }),
        ),
      );
      const [now] = await guests();
      const lost = [one, other].filter(({ status }) => status === "rejected");
      expect(lost).toHaveLength(1);
      expect(String((lost[0] as PromiseRejectedResult).reason)).toContain(
        now ? "Ben is in already" : "Somebody else has just refused Ben",
      );
    },
  );

  it("a page that loads again at once is heard by the other server", async () => {
    const { key } = await letIn();
    await state(key);
    await world.ask("leave", { key, closing: true });
    const back = world.another();
    await world.seconds(1);
    expect(await state(key)).toMatchObject({ state: "IN" });
    back();
    await world.seconds(30);
    expect(await state(key)).toMatchObject({ state: "IN" });
  });

  it("a start without the database is made up for", async () => {
    const { id } = await letIn();
    await world.restart();
    const { deps } = world.server()["team"] as unknown as {
      deps: { db: () => Promise<unknown> };
    };
    const away = vi
      .spyOn(deps, "db")
      .mockRejectedValue(new Error("The database is away"));
    await world.start();
    await world.seconds(40);
    away.mockRestore();
    const db = await world.tables();
    await db.updateTable("guest_visits").set({ state: "REMOVED" }).execute();
    await world.seconds(20);
    expect(inside()).toContain(id);
    await world.seconds(40);
    expect(inside()).not.toContain(id);
  });
});
