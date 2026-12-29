/**
 * Which LiveKit room a meeting uses. LiveKit gives everybody in a call a new
 * pass every few minutes, and `RemoveParticipant` takes none of them back: who
 * was put out and wants to stay is back in a second. So the meeting gets a new
 * room, whose name they never learn, and the old one is closed again for as
 * long as a pass for it may live. Until the first time, the room is called
 * like the document of the meeting, as in all versions up to 1.0.11.
 */
import { randomUUID } from "node:crypto";
import type { Db } from "./guests/tables.js";
import {
  endCall,
  identitiesInCall,
  isCallId,
  liveKitConfig,
  openRooms,
  removeFromCall,
  removePersonFromCall,
  sendNews,
} from "./livekit.js";

export type CallRoomsDB = {
  /** Only meetings that guests came to, or that somebody was put out of. */
  call_rooms: {
    room_id: string;
    name: string;
    /** Somebody has a pass who may not come to the next call. */
    spent: boolean;
  };
  /** Rooms given up. An old pass still opens them. */
  call_rooms_closed: { name: string; room_id: string; closed_at: string };
};

export async function createCallRooms(db: Db): Promise<void> {
  await db.schema
    .createTable("call_rooms")
    .ifNotExists()
    .addColumn("room_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("spent", "boolean", (col) => col.notNull().defaultTo(false))
    .execute();
  await db.schema
    .createTable("call_rooms_closed")
    .ifNotExists()
    .addColumn("name", "varchar(255)", (col) => col.primaryKey())
    .addColumn("room_id", "varchar(255)", (col) => col.notNull())
    .addColumn("closed_at", "varchar(32)", (col) => col.notNull())
    .execute();
}

/** LiveKit renews passes by minutes; a day later no old one is left. */
const CLOSED_FOR = 24 * 60 * 60_000;
/** So long after they were put out, LiveKit may still list them. */
const SETTLES = 2000;

const dayBefore = (now: number) => new Date(now - CLOSED_FOR).toISOString();

export class CallRooms {
  /** Whom this server put out of a room, and when. */
  private readonly out = new Map<string, Map<string, number>>();

  constructor(
    private readonly db: () => Promise<Db>,
    /** There is an old room to look after. */
    private readonly onClosed: () => void,
  ) {}

  async now(roomId: string): Promise<{ name: string; spent: boolean }> {
    const db = await this.db();
    const row = await db
      .selectFrom("call_rooms")
      .select(["name", "spent"])
      .where("room_id", "=", roomId)
      .executeTakeFirst();
    return row ?? { name: roomId, spent: false };
  }

  /** Who is in the call of the meeting, or null when nobody can say. */
  async identities(roomId: string): Promise<string[] | null> {
    if (!liveKitConfig().enabled) return null;
    try {
      return await identitiesInCall((await this.now(roomId)).name);
    } catch (error) {
      console.warn("[calendar-api] no room found for a call", error);
      return null;
    }
  }

  async tell(roomId: string, guests: readonly string[]): Promise<void> {
    try {
      await sendNews((await this.now(roomId)).name, guests);
    } catch (error) {
      console.warn("[calendar-api] no news for the guests of a call", error);
    }
  }

  /** Puts people out, and knows them again if they come back. */
  async putOut(name: string, identities: readonly string[]): Promise<void> {
    const gone = await Promise.all(
      identities.map((identity) => removeFromCall(name, identity)),
    );
    const now = Date.now();
    const known = this.out.get(name) ?? new Map<string, number>();
    identities.forEach((one, at) => gone[at] && known.set(one, now));
    if (known.size > 0) this.out.set(name, known);
  }

  /** A host takes a member out, by their id or call id. They may come back. */
  async remove(roomId: string, person: string): Promise<void> {
    const { name } = await this.now(roomId);
    if (isCallId(person)) await removeFromCall(name, person);
    else await removePersonFromCall(name, roomId, person);
  }

  /** Whether one of these had been put out when they were seen there. */
  isBack(name: string, identities: readonly string[], seenAt: number): boolean {
    const known = this.out.get(name);
    return identities.some(
      (one) => (known?.get(one) ?? Infinity) + SETTLES <= seenAt,
    );
  }

  /** The call is over, or these may be there again. */
  forget(name: string, identities?: readonly string[]): void {
    if (!identities) this.out.delete(name);
    for (const one of identities ?? []) this.out.get(name)?.delete(one);
  }

  /** From now on this room is no good for another call. */
  async spend(roomId: string, name: string): Promise<void> {
    const db = await this.db();
    await db
      .insertInto("call_rooms")
      .values({ room_id: roomId, name, spent: true })
      .onConflict((conflict) =>
        conflict
          .column("room_id")
          .doUpdateSet({ spent: true })
          .where("call_rooms.name", "=", name),
      )
      .execute();
  }

  /**
   * Gives the meeting a new room, unless another server just did, and closes
   * the old one. The pages of those who may be there ask for a pass again.
   */
  async replace(roomId: string, name: string): Promise<void> {
    const db = await this.db();
    const now = new Date().toISOString();
    // First of all, so that the old room is never forgotten.
    await db
      .insertInto("call_rooms_closed")
      .values({ name, room_id: roomId, closed_at: now })
      .onConflict((conflict) => conflict.column("name").doNothing())
      .execute();
    const fresh = { name: `call-${randomUUID()}`, spent: false };
    await db
      .insertInto("call_rooms")
      .values({ room_id: roomId, ...fresh })
      .onConflict((conflict) =>
        conflict
          .column("room_id")
          .doUpdateSet(fresh)
          .where("call_rooms.name", "=", name),
      )
      .execute();
    this.forget(name);
    this.onClosed();
    await endCall(name);
  }

  /** The call is over for everybody. */
  async end(roomId: string): Promise<void> {
    if (!liveKitConfig().enabled) return;
    const { name, spent } = await this.now(roomId);
    if (spent) await this.replace(roomId, name);
    else await endCall(name);
  }

  /** Closes the old rooms that somebody opened again. Says if there are any. */
  async closeOld(): Promise<boolean> {
    if (!liveKitConfig().enabled) return false;
    const db = await this.db();
    const rows = await db
      .selectFrom("call_rooms_closed as old")
      // A server that stopped halfway may have left the meeting its room.
      .innerJoin("call_rooms as room", "room.room_id", "old.room_id")
      .whereRef("room.name", "!=", "old.name")
      .where("old.closed_at", ">", dayBefore(Date.now()))
      .select("old.name")
      .execute();
    if (rows.length === 0) return false;
    const open = await openRooms(rows.map(({ name }) => name));
    await Promise.all(open.map(endCall));
    return true;
  }

  async cleanUp(now: number): Promise<void> {
    const db = await this.db();
    await db
      .deleteFrom("call_rooms_closed")
      .where("closed_at", "<", dayBefore(now))
      .execute();
  }
}
