/** What a call tells people of each other, and who is put out of it. */
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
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
  WIL,
} from "./world.fixture.js";

// Members have READ; those from 1.0.9 may still have WRITE.
describe.each(["READ", "WRITE"] as const)("with %s for members", (level) => {
  const room = { roomId: "room-1" };
  const drive = { driveId: "drive-1" };
  let liveKit: ReturnType<typeof standInLiveKit>;
  let world: ReturnType<typeof setUpWorld>;

  beforeEach(() => {
    useFakeClock();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    liveKit = standInLiveKit();
    world = setUpWorld(level);
  });
  afterEach(async () => {
    await world.restart();
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const seconds = (count: number) => world.seconds(count);

  describe("ids in a call", () => {
    it("tell nobody's wallet address, and are others in each meeting", async () => {
      await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
      const { token } = await world.call<{ token: string }>(
        "calendarVoicePass",
        MEL,
        room,
      );
      expect(JSON.stringify(passOf(token)).toLowerCase()).not.toContain("0x");
      const here = await world.comeIn(liveKit, MEL);
      // The same after a lost connection, or "in another window" wouldn't work.
      expect(await world.comeIn(liveKit, MEL)).toBe(here);
      expect(await world.comeIn(liveKit, MEL, "room-2")).not.toBe(here);
      expect(await world.comeIn(liveKit, OLA)).not.toBe(here);
    });

    it("come with the meeting, also for somebody who is just coming in", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      await world.call("calendarJoinRoom", OLA, { ...room, name: "Ola" });
      const seen = await world.call("calendarRoom", MEL, room);
      expect(seen.members.map(({ id }) => id)).toEqual([MEL]);
      expect(seen.callIds).toContainEqual({ callId: mel, id: MEL });
      expect(seen.callIds.map(({ id }) => id)).toEqual([MEL, OLA]);
    });

    it("aren't made where calls aren't set up", async () => {
      vi.stubEnv("LIVEKIT_API_SECRET", "");
      const seen = await world.call("calendarJoinRoom", MEL, {
        ...room,
        name: "Mel",
      });
      expect(seen.callIds).toEqual([]);
    });

    it("count who is in the call, whichever version let them in", async () => {
      await world.comeIn(liveKit, MEL);
      await world.call("calendarJoinRoom", OLA, { ...room, name: "Ola" });
      await world.call("calendarJoinRoom", ADA, { ...room, name: "Ada" });
      liveKit.enter("room-1", OLA);
      const seen = await world.call("calendarRoom", GIL, room);
      expect(seen.members.map(({ id }) => id)).toEqual([MEL, OLA]);
    });

    it("show hands to a page that knows people only by LiveKit's id", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      await world.comeIn(liveKit, OLA);
      await world.call("calendarSetHand", MEL, { ...room, raised: true });
      const seen = await world.call("calendarRoom", OLA, room);
      expect(seen.raisedHands).toEqual([MEL, mel]);
      const lowered = await world.call("calendarSetHand", OLA, {
        ...room,
        raised: false,
        participantId: mel,
      });
      expect(lowered.raisedHands).toEqual([]);
    });

    it("take somebody for themselves by either id", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      const seen = await world.call("calendarSetHand", MEL, {
        ...room,
        raised: true,
        participantId: mel,
      });
      expect(seen.raisedHands).toContain(MEL);
    });
  });

  describe("calendarRemoveFromRoom", () => {
    it.each(["their id", "their call id"])("takes %s", async (which) => {
      const mel = await world.comeIn(liveKit, MEL);
      const ola = await world.comeIn(liveKit, OLA);
      const after = await world.call("calendarRemoveFromRoom", OLA, {
        ...room,
        participantId: which === "their id" ? MEL : mel,
      });
      expect(after.members.map(({ id }) => id)).toEqual([OLA]);
      expect(liveKit.inside("room-1")).toEqual([ola]);
    });

    it("reaches somebody who came in with 1.0.9", async () => {
      await world.comeIn(liveKit, OLA);
      await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
      liveKit.enter("room-1", MEL);
      await world.call("calendarRemoveFromRoom", OLA, {
        ...room,
        participantId: MEL,
      });
      expect(liveKit.inside("room-1")).not.toContain(MEL);
    });

    it.each([true, false])(
      "asks LiveKit also about somebody whom the room has forgotten (call id: %s)",
      async (byCallId) => {
        const mel = await world.comeIn(liveKit, MEL);
        await world.comeIn(liveKit, OLA);
        world.change("room-1", [MeetingRoom.actions.leaveRoom({ id: MEL })]);
        await world.call("calendarRemoveFromRoom", OLA, {
          ...room,
          participantId: byCallId ? mel : MEL,
        });
        expect(liveKit.inside("room-1")).not.toContain(mel);
      },
    );

    it("is still for hosts", async () => {
      const ola = await world.comeIn(liveKit, OLA);
      await world.comeIn(liveKit, MEL);
      await expect(
        world.call("calendarRemoveFromRoom", MEL, {
          ...room,
          participantId: ola,
        }),
      ).rejects.toThrow("to control this meeting");
      expect(liveKit.inside("room-1")).toContain(ola);
    });
  });

  describe("a call that runs during the update", () => {
    it("has nobody twice who comes back with the new version", async () => {
      await world.call("calendarJoinRoom", MEL, { ...room, name: "Mel" });
      liveKit.enter("room-1", MEL);
      const mel = await world.comeIn(liveKit, MEL);
      await seconds(0);
      expect(liveKit.inside("room-1")).toEqual([mel]);
    });

    it("is found again after a restart, and leaves those who may be there", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      await world.call("calendarJoinRoom", ADA, { ...room, name: "Ada" });
      liveKit.enter("room-1", ADA);
      await world.restart();
      // Every page in a meeting reads it again when its line comes back.
      await world.call("calendarRoom", ADA, room);
      await seconds(60);
      expect(liveKit.inside("room-1")).toEqual([mel, ADA]);
      world.levels.delete(ADA);
      world.levels.delete(MEL);
      await seconds(20);
      expect(liveKit.inside("room-1")).toEqual([]);
    });
  });

  describe("calendarMayJoin says whether calendarJoinRoom would work", () => {
    const joins = async (who: string) => {
      const may = await world
        .call<unknown>("calendarMayJoin", who, room)
        .catch(() => false);
      const done = world.call("calendarJoinRoom", who, { ...room, name: "X" });
      if (may) await done;
      else await expect(done).rejects.toThrow();
      return may;
    };

    it("yes, after a host took them out of the call", async () => {
      await world.comeIn(liveKit, OLA);
      await world.comeIn(liveKit, MEL);
      await world.call("calendarRemoveFromRoom", OLA, {
        ...room,
        participantId: MEL,
      });
      expect(await joins(MEL)).toBe(true);
    });

    it.each([OLA, ADA])(
      "no, after they were taken off the calendar",
      async (by) => {
        await world.comeIn(liveKit, OLA);
        await world.comeIn(liveKit, MEL);
        // Ada doesn't manage the drive, so there Mel can still read it.
        await world.call("calendarRemoveMember", by, {
          ...drive,
          memberId: MEL,
        });
        const kept = world.levels.get(MEL);
        expect(kept).toBe(by === OLA ? undefined : level);
        // Whoever may write to the drive comes in without being a member.
        expect(await joins(MEL)).toBe(kept === "WRITE");
      },
    );

    it("no for a locked room, but yes for its host", async () => {
      await world.call("calendarUpdateRoomSettings", OLA, {
        ...{ ...room, locked: true },
      });
      expect(await joins(MEL)).toBe(false);
      expect(await joins(OLA)).toBe(true);
    });

    it("no for whoever isn't a member, once others are kept out", async () => {
      expect(await joins(WIL)).toBe(true);
      await world.call("calendarLeaveRoom", WIL, room);
      await world.call("calendarUpdateRoomSettings", OLA, {
        ...{ ...room, allowGuests: false },
      });
      expect(await joins(WIL)).toBe(false);
    });
  });

  describe("who is put out of a running call", () => {
    it("somebody who is removed from the calendar, at once and everywhere", async () => {
      await world.comeIn(liveKit, MEL);
      await world.comeIn(liveKit, MEL, "room-2");
      const ola = await world.comeIn(liveKit, OLA);
      await world.call("calendarRemoveMember", OLA, {
        ...drive,
        memberId: MEL,
      });
      expect(liveKit.inside("room-1")).toEqual([ola]);
      expect(liveKit.inside("room-2")).toEqual([]);
    });

    it("somebody who is removed and keeps their access to the drive", async () => {
      world.levels.set(MEL, "WRITE");
      await world.comeIn(liveKit, MEL);
      // Ada manages the calendar and not the drive.
      await world.call("calendarRemoveMember", ADA, {
        ...drive,
        memberId: MEL,
      });
      expect(liveKit.inside("room-1")).toEqual([]);
      expect(world.levels.get(MEL)).toBe("WRITE");
    });

    it("somebody who loses their access to the drive, within 20 seconds", async () => {
      await world.comeIn(liveKit, MEL);
      const ola = await world.comeIn(liveKit, OLA);
      world.levels.delete(MEL);
      await seconds(20);
      expect(liveKit.inside("room-1")).toEqual([ola]);
    });

    it("somebody who comes back with a pass from before", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      await world.comeIn(liveKit, OLA);
      await world.call("calendarRemoveMember", OLA, {
        ...drive,
        memberId: MEL,
      });
      world.change("room-1", [MeetingRoom.actions.leaveRoom({ id: MEL })]);
      liveKit.enter("room-1", mel);
      await seconds(20);
      expect(liveKit.inside("room-1")).not.toContain(mel);
    });

    it("nobody else: members, and whoever may write to the drive", async () => {
      const all = [];
      for (const one of [OLA, MEL, WIL])
        all.push(await world.comeIn(liveKit, one));
      // Not ours to judge, such as a recorder.
      liveKit.enter("room-1", "EG_recorder");
      await seconds(120);
      expect(liveKit.inside("room-1")).toEqual([...all, "EG_recorder"]);
    });

    it("nobody while LiveKit or the rights can't be asked", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      world.levels.delete(MEL);
      liveKit.state.isAway = true;
      await seconds(600);
      expect(liveKit.inside("room-1")).toEqual([mel]);
      liveKit.state.isAway = false;
      await seconds(20);
      expect(liveKit.inside("room-1")).toEqual([]);
    });
  });

  describe("what the check costs", () => {
    it("asks for nothing while no call is running", async () => {
      await world.call("calendarRoom", MEL, room);
      const [asked, reads] = [liveKit.asked.length, world.counts.reads];
      await seconds(3600);
      expect(liveKit.asked).toHaveLength(asked);
      expect(world.counts.reads).toBe(reads);
    });

    it("reads two documents every 20 seconds of a call, and stops after it", async () => {
      const mel = await world.comeIn(liveKit, MEL);
      world.counts.reads = 0;
      await seconds(600);
      expect(world.counts.reads).toBeLessThanOrEqual(2 * 30);
      liveKit.leave("room-1", mel);
      await seconds(40);
      const [asked, reads] = [liveKit.asked.length, world.counts.reads];
      await seconds(3600);
      expect(liveKit.asked).toHaveLength(asked);
      expect(world.counts.reads).toBe(reads);
    });
  });
});
