/**
 * Puts people out of a running call who may no longer be in it. Rights are
 * asked for on the way in, and LiveKit renews the pass of whoever is
 * connected, so somebody who loses their access would stay until they hang up.
 * Whoever comes back after that has a page of their own making: the meeting
 * then moves to a new room.
 *
 * It watches the rooms that somebody got a pass for or that were seen with
 * people in them, and those that were given up. It asks nothing while there are
 * none, and forgets a room that stays empty, once there is nothing left to
 * settle for its guests.
 */
import type { CallRooms } from "./call-rooms.js";
import { identitiesInCall } from "./livekit.js";

const CHECK_EVERY_MS = 20_000;
/** Whoever was put out and comes back does so at once. */
const LOOK_AGAIN_MS = 3000;

/** Somebody who was just taken off the calendar of a drive. */
export type Gone = { driveId: string; id: string };

export type Verdict = {
  /** Those of the identities in a room who may not be there. */
  out: readonly string[];
  /** Whether to look again although nobody is there. */
  goOn: boolean;
  /** The call has ended for everybody who is still there. */
  isOver?: boolean;
};

export class CallKeeper {
  /** Until when a room is watched while nobody is in it. */
  private readonly rooms = new Map<string, number>();
  private readonly soon = new Map<string, ReturnType<typeof setTimeout>>();
  private hasOld = false;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private stopped = false;

  constructor(
    private readonly calls: CallRooms,
    private readonly judge: (
      roomId: string,
      identities: readonly string[],
      gone: Gone | undefined,
    ) => Promise<Verdict>,
    /** How long somebody with a pass may take to come in. */
    private readonly graceMs: number,
  ) {}

  /** `isSoon` when somebody was just put out. */
  watch(roomId: string, isSoon = false): void {
    this.rooms.set(roomId, Date.now() + this.graceMs);
    this.plan();
    if (isSoon) this.lookSoon(roomId);
  }

  /** There may be rooms given up, and whoever has an old pass opens them. */
  watchOld(): void {
    this.hasOld = true;
    this.plan();
  }

  stop(): void {
    this.stopped = true;
    this.rooms.clear();
    clearTimeout(this.timer);
    for (const timer of this.soon.values()) clearTimeout(timer);
    this.soon.clear();
  }

  async check(gone?: Gone): Promise<void> {
    await Promise.all(
      [...this.rooms.keys()].map((roomId) => this.look(roomId, gone)),
    );
  }

  private look(roomId: string, gone?: Gone): Promise<void> {
    return this.checkRoom(roomId, gone).catch((error: unknown) => {
      // What nobody can tell now stays as it is until the next time.
      console.warn("[calendar-api] a call could not be checked", error);
    });
  }

  private lookSoon(roomId: string): void {
    if (this.stopped || this.soon.has(roomId)) return;
    const timer = setTimeout(() => {
      this.soon.delete(roomId);
      void this.look(roomId);
    }, LOOK_AGAIN_MS);
    timer.unref();
    this.soon.set(roomId, timer);
  }

  private async closeOld(): Promise<void> {
    if (!this.hasOld) return;
    // Before the question: another room may be given up meanwhile.
    this.hasOld = false;
    try {
      if (await this.calls.closeOld()) this.hasOld = true;
    } catch (error) {
      this.hasOld = true;
      console.warn("[calendar-api] old calls could not be closed", error);
    }
  }

  private plan(): void {
    if (this.stopped || this.timer || (this.rooms.size === 0 && !this.hasOld))
      return;
    this.timer = setTimeout(() => {
      void Promise.all([this.check(), this.closeOld()]).finally(() => {
        this.timer = undefined;
        this.plan();
      });
    }, CHECK_EVERY_MS);
    this.timer.unref();
  }

  private async checkRoom(roomId: string, gone?: Gone): Promise<void> {
    const { name, spent } = await this.calls.now(roomId);
    // Another server may have given the first room up and be gone since.
    if (name !== roomId) this.hasOld = true;
    const seenAt = Date.now();
    const identities = await identitiesInCall(name);
    if (!identities) return;
    const { out, goOn, isOver } = await this.judge(roomId, identities, gone);
    const isDone =
      identities.length === 0 &&
      !goOn &&
      (this.rooms.get(roomId) ?? 0) < Date.now();
    if (isOver) await this.calls.end(roomId);
    else if (
      this.calls.isBack(name, out, seenAt) ||
      // Before nobody looks any more: the next call is not for those guests.
      (isDone && spent)
    )
      await this.calls.replace(roomId, name);
    else if (out.length > 0) {
      await this.calls.putOut(name, out);
      this.lookSoon(roomId);
      if (!spent) await this.calls.spend(roomId, name);
    }
    this.calls.forget(
      name,
      identities.filter((one) => !out.includes(one)),
    );
    if (!isDone) return;
    this.calls.forget(name);
    this.rooms.delete(roomId);
  }
}
