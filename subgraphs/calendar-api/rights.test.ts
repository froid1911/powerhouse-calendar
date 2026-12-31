/** Who may do what through the API, now that everybody who reads can ask it. */
import { describe, expect, it, vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import {
  ADA,
  GIL,
  MEL,
  MUTATIONS,
  NIL,
  OLA,
  REA,
  setUpWorld,
  standInLiveKit,
  WIL,
  type GuestAnswerLine,
} from "./world.fixture.js";

const drive = { driveId: "drive-1" };
const room = { roomId: "room-1" };
const event = {
  ...{ title: "Planning", allDay: false, conference: "NONE" },
  ...{ startAt: "2027-01-03T10:00:00.000Z", endAt: "2027-01-03T11:00:00.000Z" },
};
const settings = { name: "Team", timezone: "UTC", defaultDurationMinutes: 45 };
const hours = { weekdays: ["MONDAY"], startMinutes: 540, endMinutes: 1020 };
const NEW = `0x${"1".repeat(40)}`;

/** Every command there is, with what may be done with it by whom. */
const COMMANDS: Record<
  string,
  { args: Record<string, unknown>; may: string[]; inCall?: true }
> = {
  // Sets nothing up here: there is a calendar already.
  calendarSetUp: { args: drive, may: [OLA, WIL] },
  calendarJoin: {
    args: { ...drive, yourName: "Somebody" },
    may: [OLA, ADA, MEL, GIL, WIL],
  },
  calendarUpdateProfile: {
    args: { ...drive, name: "Somebody" },
    may: [OLA, ADA, MEL, GIL],
  },
  calendarSetSettings: { args: { ...drive, ...settings }, may: [OLA, ADA] },
  calendarSetWorkingHours: { args: { ...drive, ...hours }, may: [OLA, ADA] },
  calendarSetMemberRole: {
    args: { ...drive, memberId: GIL, role: "MEMBER" },
    may: [OLA, ADA],
  },
  calendarAddMember: {
    args: { ...drive, address: NEW, name: "New" },
    may: [OLA, ADA],
  },
  calendarRemoveMember: { args: { ...drive, memberId: GIL }, may: [OLA, ADA] },
  calendarCreateEvent: {
    args: { ...drive, ...event, id: "evt-new" },
    may: [OLA, ADA, MEL],
  },
  calendarUpdateEvent: {
    args: { ...drive, id: "evt-mel", title: "Moved" },
    may: [OLA, ADA, MEL],
  },
  calendarCancelEvent: {
    args: { ...drive, id: "evt-mel" },
    may: [OLA, ADA, MEL],
  },
  calendarRemoveEvent: { args: { ...drive, id: "evt-ola" }, may: [OLA, ADA] },
  calendarRsvp: {
    args: { ...drive, id: "evt-ola", response: "YES" },
    may: [OLA, ADA, MEL, GIL],
  },
  calendarStartInstantRoom: { args: drive, may: [OLA, ADA, MEL] },
  calendarJoinRoom: {
    args: { ...room, name: "Somebody" },
    may: [OLA, ADA, MEL, GIL, WIL],
  },
  // Goes nowhere for whoever isn't in it, and changes nothing.
  calendarLeaveRoom: { args: room, may: [OLA, ADA, MEL, GIL, WIL, REA] },
  calendarRemoveFromRoom: {
    args: { ...room, participantId: GIL },
    may: [OLA, ADA],
  },
  calendarEndRoom: { args: room, may: [OLA, ADA] },
  calendarUpdateRoomSettings: {
    args: { ...room, locked: true },
    may: [OLA, ADA],
  },
  calendarSendRoomChat: {
    args: { ...room, text: "Hello" },
    may: [OLA, ADA, MEL, GIL, WIL],
    inCall: true,
  },
  calendarSetHand: {
    args: { ...room, raised: true },
    may: [OLA, ADA, MEL, GIL, WIL],
    inCall: true,
  },
  calendarVoicePass: {
    args: room,
    may: [OLA, ADA, MEL, GIL, WIL],
    inCall: true,
  },
  // Below, a guest has answered the invitation to the event of Mel.
  calendarRemoveGuestAnswer: { args: room, may: [OLA, ADA, MEL] },
  calendarMakeGuestLink: { args: room, may: [OLA, ADA, MEL] },
  calendarStopGuestLink: { args: room, may: [OLA, ADA, MEL] },
  // Below, a guest waits for the answer.
  calendarAnswerGuest: {
    args: { ...room, letIn: true },
    may: [OLA, ADA, MEL, GIL],
    inCall: true,
  },
};

/** What members do in a call without being its host. */
const IN_CALL = [
  ["calendarSendRoomChat", { text: "Hello" }],
  ["calendarSetHand", { raised: true }],
  ["calendarVoicePass", {}],
] as const;

const PEOPLE = { OLA, ADA, MEL, GIL, REA, WIL, NIL };

it("knows every command", () => {
  expect(Object.keys(COMMANDS).sort()).toEqual([...MUTATIONS].sort());
});

describe.each(["READ", "WRITE"] as const)("members have %s", (level) => {
  describe.each(Object.entries(COMMANDS))("%s", (name, command) => {
    it.each(Object.entries(PEOPLE))("for %s", async (_who, person) => {
      const liveKit = standInLiveKit();
      const world = setUpWorld(level);
      if (command.inCall && command.may.includes(person)) {
        await world.comeIn(liveKit, person);
      }
      const args = { ...command.args };
      if (name === "calendarAnswerGuest") {
        const link = await world.makeLink(OLA);
        await world.ask("knock", { link, name: "Anna" });
        const { guests } = await world.call("calendarRoom", OLA, room);
        args.guestId = guests[0].id;
      }
      if (name === "calendarRemoveGuestAnswer") {
        const inHours = (hours: number) =>
          new Date(Date.now() + hours * 3_600_000).toISOString();
        world.change("cal-1", [
          Calendar.actions.updateEvent({
            ...{ id: "evt-mel", conference: "ROOM", roomId: "room-1" },
            ...{ startAt: inHours(24), endAt: inHours(25) },
            ...{ updatedAt: inHours(0), allowOverlap: true },
          }),
        ]);
        const link = await world.makeLink(OLA);
        await world.ask("answer", { link, name: "Anna", answer: "YES" });
        const answers = await world.call<GuestAnswerLine[]>(
          "calendarGuestAnswers",
          OLA,
          room,
        );
        args.answerId = answers[0].id;
      }
      const rows = () => world.guestRows();
      const before = ["cal-1", "room-1"].map(world.stored);
      const guestsBefore = await rows();
      // Setting up is asked of the drive, not of the calendar.
      const may =
        command.may.includes(person) ||
        (name === "calendarSetUp" &&
          level === "WRITE" &&
          [ADA, MEL, GIL].includes(person));
      const done = world.call(name, person, args);
      if (may) await done;
      else {
        await expect(done).rejects.toThrow();
        expect(["cal-1", "room-1"].map(world.stored)).toEqual(before);
        expect(await rows()).toEqual(guestsBefore);
      }
      await world.restart();
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });
  });
});

describe("somebody who may only look", () => {
  it("sees the calendar and doesn't make themselves a member", async () => {
    const world = setUpWorld("READ");
    const seen = await world.call<{ name: string }>("calendarGet", REA, drive);
    expect(seen).toBeTruthy();
    await expect(
      world.call("calendarJoin", REA, { ...drive, yourName: "Rea" }),
    ).rejects.toThrow("Ask one of its owners or admins to add you");
    expect(world.members()).not.toContain(REA);
  });

  it("can do all that a member can once an admin has added them", async () => {
    const world = setUpWorld("READ");
    await world.call("calendarAddMember", ADA, {
      ...{ ...drive, address: REA, name: "Rea" },
    });
    expect(world.levels.get(REA)).toBe("READ");
    await world.call("calendarJoinRoom", REA, { ...room, name: "Rea" });
    await world.call("calendarSendRoomChat", REA, { ...room, text: "Hello" });
  });

  it("gets nothing out of still being on a meeting's list", async () => {
    const world = setUpWorld("READ");
    await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
    // Ada doesn't manage the drive, so Mel can still read it.
    await world.call("calendarRemoveMember", ADA, { ...drive, memberId: MEL });
    expect(world.levels.get(MEL)).toBe("READ");
    for (const [name, args] of [
      ["calendarJoinRoom", { name: "Mel" }],
      ["calendarSendRoomChat", { text: "Hello" }],
      ["calendarSetHand", { raised: true }],
    ] as const)
      await expect(world.call(name, MEL, { ...room, ...args })).rejects.toThrow(
        "members of the calendar",
      );
    await world.call("calendarLeaveRoom", MEL, room);
  });

  it("is refused at once after a removal by another server", async () => {
    const liveKit = standInLiveKit();
    const world = setUpWorld("READ");
    await world.comeIn(liveKit, MEL);
    await world.call("calendarSendRoomChat", MEL, { ...room, text: "Hello" });
    const backToFirst = world.another();
    await world.call("calendarRemoveMember", ADA, { ...drive, memberId: MEL });
    expect(world.levels.get(MEL)).toBe("READ");
    backToFirst();
    for (const [name, args] of IN_CALL)
      await expect(world.call(name, MEL, { ...room, ...args })).rejects.toThrow(
        "members of the calendar",
      );
    await world.restart();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("isn't the host any more after they were removed", async () => {
    const world = setUpWorld("READ");
    await world.call("calendarSetMemberRole", OLA, {
      ...{ ...drive, memberId: ADA, role: "OWNER" },
    });
    await world.call("calendarRemoveMember", ADA, { ...drive, memberId: OLA });
    world.levels.set(OLA, "READ");
    await expect(world.call("calendarEndRoom", OLA, room)).rejects.toThrow(
      "members of the calendar",
    );
  });
});

describe("what a call asks of the rights", () => {
  /** How often write access is asked for, and documents are read. */
  const costs = async (
    world: ReturnType<typeof setUpWorld>,
    person: string,
  ) => {
    const all = [];
    for (const [name, args] of IN_CALL) {
      world.askedToWrite.length = 0;
      world.counts.reads = 0;
      await world.call(name, person, { ...room, ...args });
      all.push([world.askedToWrite.length, world.counts.reads]);
    }
    return all;
  };
  const inCall = async (level: "READ" | "WRITE", person: string) => {
    const liveKit = standInLiveKit();
    const world = setUpWorld(level);
    await world.call("calendarGet", OLA, drive);
    await world.comeIn(liveKit, person);
    return world;
  };
  const done = async (world: ReturnType<typeof setUpWorld>) => {
    await world.restart();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  };

  it("doesn't ask again whether a member who only reads may write", async () => {
    const world = await inCall("READ", MEL);
    expect((await costs(world, MEL)).map(([asked]) => asked)).toEqual([
      0, 0, 0,
    ]);
    await done(world);
  });

  it("reads no calendar for whoever may write", async () => {
    const [member, outsider] = [
      await inCall("WRITE", MEL),
      await inCall("READ", WIL),
    ];
    // Chat and hand read the room before and after, a pass only before.
    const cheap = [
      [1, 2],
      [1, 2],
      [1, 1],
    ];
    expect(await costs(member, MEL)).toEqual(cheap);
    expect(await costs(outsider, WIL)).toEqual(cheap);
    await done(member);
    await done(outsider);
  });

  it("lets a removed member in again who may write by now", async () => {
    const world = await inCall("READ", MEL);
    await world.call("calendarRemoveMember", ADA, { ...drive, memberId: MEL });
    world.levels.set(MEL, "WRITE");
    await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
    expect((await costs(world, MEL)).map(([asked]) => asked)).toEqual([
      1, 1, 1,
    ]);
    await done(world);
  });

  it("raises a hand when room and calendar spell the address differently", async () => {
    const world = setUpWorld("READ");
    const spelled = MEL.toLowerCase();
    world.change("room-1", [
      MeetingRoom.actions.joinRoom({
        ...{ id: spelled, name: "Mel", role: "PARTICIPANT" },
        ...{ canVideo: true, canScreen: true, canRecord: false },
        joinedAt: "2027-01-02T10:00:00.000Z",
      }),
    ]);
    const hand = async (raised: boolean) =>
      (await world.call("calendarSetHand", MEL, { ...room, raised }))
        .raisedHands;
    expect(await hand(true)).toEqual([spelled]);
    expect(await hand(false)).toEqual([]);
  });
});
