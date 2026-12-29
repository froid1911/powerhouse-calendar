/**
 * Put out means out. LiveKit renews the pass of whoever is in a call and takes
 * none back, so here somebody comes back with it, again and again.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADA,
  GIL,
  MEL,
  OLA,
  passOf,
  setUpWorld,
  standInLiveKit,
  useFakeClock,
} from "../world.fixture.js";

const room = { roomId: "room-1" };
const drive = { driveId: "drive-1" };

let liveKit: ReturnType<typeof standInLiveKit>;
let world: ReturnType<typeof setUpWorld>;
let link: string;
let ola: string;

beforeEach(async () => {
  useFakeClock("2027-03-02T14:00:00.000Z");
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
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

const letIn = (name?: string) => world.letIn(liveKit, OLA, link, name);
const here = async () => liveKit.inside(await world.roomName());
const remove = (id: string) =>
  world.call("calendarRemoveFromRoom", OLA, { ...room, participantId: id });
const stop = () => world.call("calendarStopGuestLink", MEL, room);
const end = () => world.call("calendarEndRoom", OLA, room);
const switchOff = () =>
  world.call("calendarUpdateRoomSettings", OLA, {
    ...{ ...room, allowGuests: false },
  });
const takeOff = (memberId: string) =>
  world.call("calendarRemoveMember", OLA, { ...drive, memberId });
/** No pass, no name of the new room, and not in it. */
const isOut = async (key: string, id: string) => {
  const name = await world.roomName();
  const heard = [
    await world.ask("state", { key }),
    await world.ask("pass", { key }),
    await world.ask("knock", { link, name: "", key }),
  ];
  for (const { token } of heard) expect(token).toBeUndefined();
  expect(JSON.stringify(heard)).not.toContain(name);
  expect(liveKit.inside(name)).not.toContain(id);
};

describe("a guest who comes back with an old pass", () => {
  it.each<[string, (id: string) => Promise<unknown>]>([
    ["was removed", remove],
    ["came by a link that was stopped", stop],
    ["is there when guests are switched off", switchOff],
    ["came by the link of somebody who was removed", () => takeOff(MEL)],
  ])("and %s is left in the old room", async (_what, putOut) => {
    const { key, id } = await letIn();
    liveKit.clings("room-1", id);
    await putOut(id);
    await world.seconds(2);
    expect(liveKit.inside("room-1")).toEqual([ola, id]);
    await world.seconds(2);
    // Closed under everybody, whose pages now ask for a pass again.
    expect(await world.roomName()).not.toBe("room-1");
    expect(liveKit.inside("room-1")).not.toContain(ola);
    await world.comeIn(liveKit, OLA);
    for (let minute = 0; minute < 3; minute += 1) {
      await isOut(key, id);
      expect(await here()).toEqual([ola]);
      await world.seconds(60);
    }
  });

  it("takes nobody else out: they move once a member is there", async () => {
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    liveKit.clings("room-1", anna.id);
    await remove(anna.id);
    await world.seconds(4);
    expect(await world.ask("pass", { key: ben.key })).toMatchObject({
      ...{ status: 409, state: "IN", error: "NOBODY_HERE" },
    });
    await world.comeIn(liveKit, OLA);
    expect(await world.goIn(liveKit, ben.key)).toEqual({
      ...{ id: ben.id, room: await world.roomName() },
    });
    await world.seconds(60);
    expect(await here()).toEqual([ola, ben.id]);
    expect(await world.ask("state", { key: ben.key })).toMatchObject({
      state: "IN",
    });
  });

  it("may have been away when they were removed", async () => {
    const { key, id } = await letIn();
    liveKit.leave("room-1", id);
    await remove(id);
    await world.seconds(60);
    liveKit.clings("room-1", id);
    liveKit.enter("room-1", id);
    await world.seconds(40);
    await world.comeIn(liveKit, OLA);
    await isOut(key, id);
    expect(await here()).toEqual([ola]);
  });

  it("is not in the next call after End for all", async () => {
    const { key, id } = await letIn();
    liveKit.clings("room-1", id);
    await end();
    expect(await world.roomName()).not.toBe("room-1");
    await world.comeIn(liveKit, OLA);
    await world.seconds(60);
    expect(await here()).toEqual([ola]);
    expect((await world.ask("pass", { key })).token).toBeUndefined();
  });

  it("is not in the next call after the team left them alone", async () => {
    const { id } = await letIn();
    liveKit.clings("room-1", id);
    liveKit.leave("room-1", ola);
    await world.seconds(180);
    await world.comeIn(liveKit, OLA);
    await world.seconds(40);
    expect(await world.roomName()).not.toBe("room-1");
    expect(await here()).toEqual([ola]);
  });

  it("stays out of the same room where LiveKit takes passes back", async () => {
    liveKit.state.revokes = true;
    const { id } = await letIn();
    liveKit.clings("room-1", id);
    await remove(id);
    await world.seconds(60);
    expect(await world.roomName()).toBe("room-1");
    expect(await here()).toEqual([ola]);
  });
});

describe("the team notices nothing", () => {
  it("when the link is stopped and the guests go; the next call has a new room", async () => {
    await letIn();
    await stop();
    await world.seconds(300);
    expect(await world.roomName()).toBe("room-1");
    expect(liveKit.inside("room-1")).toEqual([ola]);
    liveKit.leave("room-1", ola);
    await world.comeIn(liveKit, OLA);
    expect(await world.roomName()).not.toBe("room-1");
    expect(await here()).toEqual([ola]);
  });

  it("when a connection was lost while a guest was there", async () => {
    const { id } = await letIn();
    liveKit.leave("room-1", ola);
    await world.comeIn(liveKit, OLA);
    expect(liveKit.inside("room-1")).toEqual([id, ola]);
    expect(await world.roomName()).toBe("room-1");
  });

  it("when no guest was ever there", async () => {
    await end();
    await world.comeIn(liveKit, OLA);
    await world.seconds(60);
    expect(await world.roomName()).toBe("room-1");
    expect(liveKit.asked).not.toContain("ListRooms");
  });
});

describe("a member who comes back with an old pass", () => {
  it.each<[string, () => unknown]>([
    ["was taken off the calendar", () => takeOff(GIL)],
    ["lost their access to the drive", () => world.levels.delete(GIL)],
  ])("and %s is left in the old room", async (_what, putOut) => {
    const gil = await world.comeIn(liveKit, GIL);
    liveKit.clings("room-1", gil);
    await putOut();
    await world.seconds(60);
    expect(await world.roomName()).not.toBe("room-1");
    await world.comeIn(liveKit, OLA);
    await world.seconds(60);
    expect(await here()).toEqual([ola]);
  });

  it("may do so when a host only took them out of the call", async () => {
    const ada = await world.comeIn(liveKit, ADA);
    await remove(ada);
    expect(liveKit.inside("room-1")).toEqual([ola]);
    await world.comeIn(liveKit, ADA);
    await world.seconds(60);
    expect(await world.roomName()).toBe("room-1");
    expect(liveKit.inside("room-1")).toEqual([ola, ada]);
  });
});

describe("passes that LiveKit is asked to take back", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["the link is stopped", stop],
    ["guests are switched off", switchOff],
    ["the call ends for all", end],
  ])("are those of all who were let in when %s", async (_what, putOut) => {
    const until = Date.parse("2027-03-02T14:00:30.000Z") / 1000;
    const anna = await letIn("Anna");
    const ben = await letIn("Ben");
    await world.ask("knock", { link, name: "Cleo" });
    liveKit.leave("room-1", ben.id);
    liveKit.removed.length = 0;
    await putOut();
    expect(liveKit.removed).toHaveLength(2);
    for (const { id } of [anna, ben])
      expect(liveKit.removed).toContainEqual({
        ...{ room: "room-1", identity: id, until },
      });
  });

  it("are never those of a member", async () => {
    const gil = await world.comeIn(liveKit, GIL);
    const ada = await world.comeIn(liveKit, ADA);
    await remove(ada);
    await takeOff(GIL);
    const asked = liveKit.removed.filter(({ identity }) =>
      [ada, gil].includes(identity),
    );
    expect(asked.map(({ until }) => until)).toEqual([null, null]);
  });
});

describe("old rooms", () => {
  /** Up to a new room, with somebody who opens the old one again and again. */
  const giveUp = async () => {
    const { id } = await letIn();
    liveKit.clings("room-1", id);
    await remove(id);
    await world.seconds(4);
    await world.comeIn(liveKit, OLA);
  };
  /** How often one was closed in the next two minutes. */
  const closings = async () => {
    const before = liveKit.asked.length;
    await world.seconds(120);
    const asked = liveKit.asked.slice(before);
    return asked.filter((one) => one === "DeleteRoom").length;
  };

  it("are closed again and again, for a day", async () => {
    await giveUp();
    expect(await closings()).toBeGreaterThan(3);
    vi.setSystemTime(Date.now() + 23 * 3_600_000);
    expect(await closings()).toBeGreaterThan(3);
    vi.setSystemTime(Date.now() + 3_600_000);
    await world.seconds(20);
    expect(await closings()).toBe(0);
  });

  it("are closed again after a restart", async () => {
    await giveUp();
    await world.restart();
    expect(await closings()).toBe(0);
    await world.start();
    expect(await closings()).toBeGreaterThan(3);
    expect(await here()).toEqual([ola]);
  });

  it("are closed by a second server when the first is gone", async () => {
    const back = world.another();
    await world.start();
    await world.call("calendarVoicePass", OLA, room);
    await world.seconds(40);
    back();
    await giveUp();
    // Only the second one goes on: what answers from now on wasn't started.
    await world.restart();
    expect(await closings()).toBeGreaterThan(3);
  });

  it("are closed later when LiveKit was away", async () => {
    await giveUp();
    liveKit.state.isAway = true;
    await world.seconds(60);
    liveKit.state.isAway = false;
    expect(await closings()).toBeGreaterThan(3);
  });
});

describe("two servers", () => {
  it("agree on one name when both give the room up at once", async () => {
    const first = world.server()["callRooms"];
    world.another();
    const second = world.server()["callRooms"];
    await Promise.all(
      [first, second].map((one) => one.replace("room-1", "room-1")),
    );
    const { name } = await first.now("room-1");
    expect(name).not.toBe("room-1");
    expect(await second.now("room-1")).toEqual({ name, spent: false });
    // One that is late gives nothing up a second time.
    await second.replace("room-1", "room-1");
    expect((await first.now("room-1")).name).toBe(name);
  });

  it("move the call once when both see somebody come back", async () => {
    const { id } = await letIn();
    liveKit.clings("room-1", id);
    const back = world.another();
    const atSecond = remove(id);
    back();
    await Promise.all([atSecond, remove(id)]);
    await world.seconds(4);
    const name = await world.roomName();
    expect(name).not.toBe("room-1");
    await world.comeIn(liveKit, OLA);
    world.another();
    await world.comeIn(liveKit, MEL);
    await world.seconds(60);
    expect(await world.roomName()).toBe(name);
    expect(liveKit.inside(name)).toHaveLength(2);
    expect(liveKit.inside(name)).not.toContain(id);
  });

  it("know a guest who was removed at the other one", async () => {
    const { key, id } = await letIn();
    liveKit.clings("room-1", id);
    await remove(id);
    world.another();
    await world.seconds(4);
    await isOut(key, id);
    const { token } = await world.call<{ token: string }>(
      "calendarVoicePass",
      OLA,
      room,
    );
    const name = await world.roomName();
    expect(name).not.toBe("room-1");
    expect(passOf(token).video.room).toBe(name);
  });
});
