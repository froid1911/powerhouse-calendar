/**
 * What guests leave behind, in tables of our own: the documents never hear of
 * them. Other versions use the same tables, so tables and columns are only
 * ever added.
 */
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import { createCallRooms, type CallRoomsDB } from "../call-rooms.js";

export const GUESTS_NAMESPACE = "calendar-guests";

export type VisitState = "WAITING" | "IN" | "REFUSED" | "REMOVED" | "LEFT";

export type GuestLink = {
  id: string;
  drive_id: string;
  calendar_id: string;
  room_id: string;
  /** Null for a meeting without an event. */
  event_id: string | null;
  made_by: string;
  made_at: string;
  stopped_at: string | null;
  stopped_by: string | null;
};

export type GuestVisit = {
  /** Also what LiveKit calls the guest. */
  id: string;
  link_id: string;
  room_id: string;
  name: string;
  key_hash: string;
  state: VisitState;
  asked_at: string;
  /** The last sign of them. */
  seen_at: string;
  let_in_by: string | null;
  let_in_at: string | null;
  hand: boolean;
};

export type GuestChatLine = {
  id: string;
  room_id: string;
  visit_id: string;
  name: string;
  text: string;
  at: string;
};

/** The words of the members' own answers. */
export type GuestResponse = "YES" | "MAYBE" | "NO";

/** What somebody with the link said to the invitation, for all its dates. */
export type GuestAnswer = {
  id: string;
  link_id: string;
  /** One of so many for each link, so that two servers can't add one more. */
  slot: number;
  name: string;
  key_hash: string;
  answer: GuestResponse;
  made_at: string;
  /** The time of the event that they said it to. */
  answered_for: string;
  /** The end of the last date they answered for or opened the link for… */
  last_date: string;
  /** …and when the event began then, to know how far it was moved since. */
  first_start: string;
  /** Their last visit to the call, proved by the key of this answer. */
  visit_id: string | null;
};

export type GuestsDB = CallRoomsDB & {
  guest_links: GuestLink;
  guest_visits: GuestVisit;
  guest_chat: GuestChatLine;
  guest_answers: GuestAnswer;
};

export type Db = IRelationalDb<GuestsDB>;

async function create(db: Db): Promise<void> {
  const { schema } = db;
  await schema
    .createTable("guest_links")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("calendar_id", "varchar(255)", (col) => col.notNull())
    .addColumn("room_id", "varchar(255)", (col) => col.notNull())
    .addColumn("event_id", "varchar(255)")
    .addColumn("made_by", "varchar(255)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("stopped_at", "varchar(32)")
    .addColumn("stopped_by", "varchar(255)")
    .execute();
  // Two servers may make a link for one meeting at the same moment.
  await schema
    .createIndex("guest_links_one_for_each_room")
    .ifNotExists()
    .unique()
    .on("guest_links")
    .column("room_id")
    .where(sql.ref("stopped_at"), "is", null)
    .execute();
  await schema
    .createTable("guest_visits")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("link_id", "varchar(64)", (col) => col.notNull())
    .addColumn("room_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("key_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("state", "varchar(16)", (col) => col.notNull())
    .addColumn("asked_at", "varchar(32)", (col) => col.notNull())
    .addColumn("seen_at", "varchar(32)", (col) => col.notNull())
    .addColumn("let_in_by", "varchar(255)")
    .addColumn("let_in_at", "varchar(32)")
    .addColumn("hand", "boolean", (col) => col.notNull().defaultTo(false))
    .execute();
  await schema
    .createIndex("guest_visits_key")
    .ifNotExists()
    .unique()
    .on("guest_visits")
    .column("key_hash")
    .execute();
  await schema
    .createIndex("guest_visits_room")
    .ifNotExists()
    .on("guest_visits")
    .columns(["room_id", "state"])
    .execute();
  await schema
    .createTable("guest_chat")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("room_id", "varchar(255)", (col) => col.notNull())
    .addColumn("visit_id", "varchar(64)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("text", "varchar(2000)", (col) => col.notNull())
    .addColumn("at", "varchar(32)", (col) => col.notNull())
    .execute();
  await schema
    .createIndex("guest_chat_room")
    .ifNotExists()
    .on("guest_chat")
    .columns(["room_id", "at"])
    .execute();
  await schema
    .createTable("guest_answers")
    .ifNotExists()
    .addColumn("id", "varchar(64)", (col) => col.primaryKey())
    .addColumn("link_id", "varchar(64)", (col) => col.notNull())
    .addColumn("slot", "integer", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("key_hash", "varchar(64)", (col) => col.notNull())
    .addColumn("answer", "varchar(16)", (col) => col.notNull())
    .addColumn("made_at", "varchar(32)", (col) => col.notNull())
    .addColumn("answered_for", "varchar(255)", (col) => col.notNull())
    .addColumn("last_date", "varchar(32)", (col) => col.notNull())
    .addColumn("first_start", "varchar(32)", (col) => col.notNull())
    .addColumn("visit_id", "varchar(64)")
    .execute();
  await schema
    .createIndex("guest_answers_key")
    .ifNotExists()
    .unique()
    .on("guest_answers")
    .column("key_hash")
    .execute();
  await schema
    .createIndex("guest_answers_slot")
    .ifNotExists()
    .unique()
    .on("guest_answers")
    .columns(["link_id", "slot"])
    .execute();
  await schema
    .createIndex("guest_answers_visit")
    .ifNotExists()
    .on("guest_answers")
    .column("visit_id")
    .execute();
  await createCallRooms(db);
}

/** PostgreSQL refuses one of two servers that create the same table at once. */
export async function setUpTables(db: Db): Promise<Db> {
  for (let left = 3; ; left -= 1) {
    try {
      await create(db);
      return db;
    } catch (error) {
      if (left === 0) throw error;
      await new Promise((done) => setTimeout(done, 200));
    }
  }
}
