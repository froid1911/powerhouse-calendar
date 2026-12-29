/**
 * Tells the guests in a call that something changed, through LiveKit, as they
 * have no line to the server of their own. At most one message a second for
 * each room, and the last change is never left out.
 */
import type { CallRooms } from "../call-rooms.js";

const PAUSE = 1000;

export class News {
  /** Rooms that were just told, and whom to tell after the pause. */
  private readonly rooms = new Map<
    string,
    { timer: ReturnType<typeof setTimeout>; next: Set<string> }
  >();

  constructor(private readonly calls: Pick<CallRooms, "tell">) {}

  tell(roomId: string, guests: readonly string[]): void {
    const told = this.rooms.get(roomId);
    if (told) {
      // Added, as somebody may have asked just before this change.
      for (const guest of guests) told.next.add(guest);
      return;
    }
    if (guests.length === 0) return;
    void this.calls.tell(roomId, guests);
    const timer = setTimeout(() => {
      const next = this.rooms.get(roomId)?.next ?? [];
      this.rooms.delete(roomId);
      this.tell(roomId, [...next]);
    }, PAUSE);
    timer.unref();
    this.rooms.set(roomId, { timer, next: new Set() });
  }

  stop(): void {
    for (const { timer } of this.rooms.values()) clearTimeout(timer);
    this.rooms.clear();
  }
}
