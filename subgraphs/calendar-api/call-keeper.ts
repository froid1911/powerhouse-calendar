/**
 * Puts people out of a running call who may no longer be in it. Rights are
 * asked for on the way in, and LiveKit renews the pass of whoever is
 * connected, so somebody who loses their access would stay until they hang up.
 *
 * It watches the rooms that somebody got a pass for or that were seen with
 * people in them. It asks nothing while there are none, and forgets a room
 * that stays empty, once there is nothing left to settle for its guests.
 */
import { identitiesInCall, removeFromCall } from "./livekit.js";

const CHECK_EVERY_MS = 20_000;

/** Somebody who was just taken off the calendar of a drive. */
export type Gone = { driveId: string; id: string };

export type Verdict = {
  /** Those of a room's identities who may not be there. */
  out: readonly string[];
  /** Whether to look again although nobody is there. */
  goOn: boolean;
};

export class CallKeeper {
  /** Until when a room is watched while nobody is in it. */
  private readonly rooms = new Map<string, number>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly judge: (
      roomId: string,
      identities: readonly string[],
      gone: Gone | undefined,
    ) => Promise<Verdict>,
    /** How long somebody with a pass may take to come in. */
    private readonly graceMs: number,
  ) {}

  watch(roomId: string): void {
    this.rooms.set(roomId, Date.now() + this.graceMs);
    this.plan();
  }

  stop(): void {
    this.stopped = true;
    this.rooms.clear();
    clearTimeout(this.timer);
  }

  async check(gone?: Gone): Promise<void> {
    await Promise.all(
      [...this.rooms.keys()].map((roomId) =>
        this.checkRoom(roomId, gone).catch((error: unknown) => {
          // What can't be told now stays as it is until the next time.
          console.warn("[calendar-api] couldn't check a call", error);
        }),
      ),
    );
  }

  private plan(): void {
    if (this.stopped || this.timer || this.rooms.size === 0) return;
    this.timer = setTimeout(() => {
      void this.check().finally(() => {
        this.timer = undefined;
        this.plan();
      });
    }, CHECK_EVERY_MS);
    this.timer.unref();
  }

  private async checkRoom(roomId: string, gone?: Gone): Promise<void> {
    const identities = await identitiesInCall(roomId);
    if (!identities) return;
    const { out, goOn } = await this.judge(roomId, identities, gone);
    await Promise.all(out.map((identity) => removeFromCall(roomId, identity)));
    if (
      identities.length === 0 &&
      !goOn &&
      (this.rooms.get(roomId) ?? 0) < Date.now()
    )
      this.rooms.delete(roomId);
  }
}
