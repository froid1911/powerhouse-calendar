/** Every question to the guests' tables. */
import { hashKey, newLinkId } from "./secrets.js";
import type {
  Db,
  GuestAnswer,
  GuestChatLine,
  GuestLink,
  GuestVisit,
  VisitState,
} from "./tables.js";

const HOUR = 3_600_000;
/** Without a sign of them for so long, a guest has to ask again. */
const FORGOTTEN_AFTER = HOUR;
/** A "no" ends with the call. This is for a call whose end nobody saw. */
const NO_LASTS = 12 * HOUR;
/** More of one call than anybody reads again. */
const MOST_LINES = 500;
/** For one link. An invitation to more people than that isn't a meeting. */
export const MOST_ANSWERS = 50;
/** Cleaned every hour, so nothing gets older than 7 days. */
export const KEEP = 7 * 24 * HOUR - HOUR;

export const iso = (at: number) => new Date(at).toISOString();

/** What a visit is worth now, whatever its row still says. */
export function stateOf(visit: GuestVisit, now: number): VisitState {
  const quiet = now - Date.parse(visit.seen_at);
  const lasts =
    visit.state === "REFUSED" || visit.state === "REMOVED"
      ? NO_LASTS
      : FORGOTTEN_AFTER;
  return quiet < lasts ? visit.state : "LEFT";
}

export const linkById = (db: Db, id: string): Promise<GuestLink | undefined> =>
  db
    .selectFrom("guest_links")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

export const linkOfRoom = (
  db: Db,
  roomId: string,
): Promise<GuestLink | undefined> =>
  db
    .selectFrom("guest_links")
    .selectAll()
    .where("room_id", "=", roomId)
    .where("stopped_at", "is", null)
    .executeTakeFirst();

/** Adds it, unless the meeting has got a link meanwhile. Gives the one it has. */
export async function addLink(
  db: Db,
  link: Omit<GuestLink, "id" | "stopped_at" | "stopped_by">,
): Promise<GuestLink | undefined> {
  await db
    .insertInto("guest_links")
    .values({ ...link, id: newLinkId(), stopped_at: null, stopped_by: null })
    .onConflict((conflict) => conflict.doNothing())
    .execute();
  return linkOfRoom(db, link.room_id);
}

export async function stopLink(
  db: Db,
  id: string,
  by: string,
  now: number,
): Promise<void> {
  await db
    .updateTable("guest_links")
    .set({ stopped_at: iso(now), stopped_by: by })
    .where("id", "=", id)
    .where("stopped_at", "is", null)
    .execute();
}

/** A visit with its link, by the key that only the guest's browser has. */
export async function visitOf(
  db: Db,
  key: unknown,
): Promise<{ visit: GuestVisit; link: GuestLink } | null> {
  const hash = hashKey(key);
  if (!hash) return null;
  const row = await db
    .selectFrom("guest_visits as visit")
    .innerJoin("guest_links as link", "link.id", "visit.link_id")
    .selectAll("visit")
    .select([
      "link.drive_id",
      "link.calendar_id",
      "link.event_id",
      "link.made_by",
      "link.made_at",
      "link.stopped_at",
      "link.stopped_by",
    ])
    .where("visit.key_hash", "=", hash)
    .executeTakeFirst();
  if (!row) return null;
  const { drive_id, calendar_id, event_id, ...rest } = row;
  const { made_by, made_at, stopped_at, stopped_by, ...visit } = rest;
  const { link_id: id, room_id } = visit;
  return {
    visit,
    link: {
      ...{ id, drive_id, calendar_id, room_id, event_id },
      ...{ made_by, made_at, stopped_at, stopped_by },
    },
  };
}

export const visitById = (
  db: Db,
  id: string,
): Promise<GuestVisit | undefined> =>
  db
    .selectFrom("guest_visits")
    .selectAll()
    .where("id", "=", id)
    .executeTakeFirst();

/** Everybody who still counts for the call in this room. */
export async function visitsIn(
  db: Db,
  roomId: string,
  now: number,
): Promise<GuestVisit[]> {
  const rows = await db
    .selectFrom("guest_visits")
    .selectAll()
    .where("room_id", "=", roomId)
    .where("state", "!=", "LEFT")
    .where("seen_at", ">", iso(now - NO_LASTS))
    .orderBy("asked_at")
    .limit(500)
    .execute();
  return rows.filter((visit) => stateOf(visit, now) !== "LEFT");
}

export async function addVisit(db: Db, visit: GuestVisit): Promise<void> {
  await db.insertInto("guest_visits").values(visit).execute();
}

export async function seen(db: Db, id: string, now: number): Promise<void> {
  await db
    .updateTable("guest_visits")
    .set({ seen_at: iso(now) })
    .where("id", "=", id)
    .execute();
}

/** Raises or lowers the hand of somebody who is in. Says if they are. */
export async function setHand(
  db: Db,
  id: string,
  hand: boolean,
): Promise<boolean> {
  const changed = await db
    .updateTable("guest_visits")
    .set({ hand })
    .where("id", "=", id)
    .where("state", "=", "IN")
    .returning("id")
    .execute();
  return changed.length > 0;
}

export async function addLine(db: Db, line: GuestChatLine): Promise<void> {
  await db.insertInto("guest_chat").values(line).execute();
}

/** The guests' last lines in this room, the oldest first. */
export async function linesIn(
  db: Db,
  roomId: string,
  since = "",
): Promise<GuestChatLine[]> {
  const rows = await db
    .selectFrom("guest_chat")
    .selectAll()
    .where("room_id", "=", roomId)
    .where("at", ">=", since)
    .orderBy("at", "desc")
    .limit(MOST_LINES)
    .execute();
  return rows.reverse();
}

/** Which line of the guests is the newest here, if there is one. */
export async function lastLineIn(db: Db, roomId: string): Promise<string> {
  const line = await db
    .selectFrom("guest_chat")
    .select("id")
    .where("room_id", "=", roomId)
    .orderBy("at", "desc")
    .orderBy("id")
    .limit(1)
    .executeTakeFirst();
  return line?.id ?? "";
}

/** Changes the state of a visit that is in one of `from`. Says if it was. */
export async function move(
  db: Db,
  id: string,
  from: readonly VisitState[],
  to: Pick<GuestVisit, "state"> & Partial<GuestVisit>,
): Promise<boolean> {
  const changed = await db
    .updateTable("guest_visits")
    .set(to)
    .where("id", "=", id)
    .where("state", "in", from)
    // A Switchboard on PGlite doesn't say how many rows it changed.
    .returning("id")
    .execute();
  return changed.length > 0;
}

/** The call is over for these: whoever wants to come back asks again. */
export async function endVisits(
  db: Db,
  roomId: string,
  states: readonly VisitState[],
): Promise<void> {
  await db
    .updateTable("guest_visits")
    .set({ state: "LEFT", hand: false })
    .where("room_id", "=", roomId)
    .where("state", "in", states)
    .execute();
}

/** An answer by the key that only the guest's browser has. */
export async function answerWith(
  db: Db,
  linkId: string,
  key: unknown,
): Promise<GuestAnswer | undefined> {
  const hash = hashKey(key);
  if (!hash) return undefined;
  return db
    .selectFrom("guest_answers")
    .selectAll()
    .where("key_hash", "=", hash)
    .where("link_id", "=", linkId)
    .executeTakeFirst();
}

/** Everybody's answers to one invitation, the oldest first. */
export const answersTo = (db: Db, linkId: string): Promise<GuestAnswer[]> =>
  db
    .selectFrom("guest_answers")
    .selectAll()
    .where("link_id", "=", linkId)
    .orderBy("made_at")
    .orderBy("id")
    .execute();

/** Adds it, unless there are too many already. Says if it did. */
export async function addAnswer(
  db: Db,
  answer: Omit<GuestAnswer, "slot">,
): Promise<boolean> {
  // Whoever finds their place taken meanwhile has one place less to try.
  for (let left = MOST_ANSWERS; left > 0; left -= 1) {
    const rows = await db
      .selectFrom("guest_answers")
      .select("slot")
      .where("link_id", "=", answer.link_id)
      .execute();
    const taken = new Set(rows.map(({ slot }) => slot));
    const free = Array.from({ length: MOST_ANSWERS }, (_, at) => at).filter(
      (slot) => !taken.has(slot),
    );
    if (free.length === 0) return false;
    const slot = free[Math.floor(Math.random() * free.length)];
    const added = await db
      .insertInto("guest_answers")
      .values({ ...answer, slot })
      .onConflict((conflict) => conflict.doNothing())
      .returning("id")
      .execute();
    if (added.length > 0) return true;
  }
  return false;
}

/** Says if the answer was still there. */
export async function changeAnswer(
  db: Db,
  id: string,
  changes: Partial<GuestAnswer>,
): Promise<boolean> {
  const changed = await db
    .updateTable("guest_answers")
    .set(changes)
    .where("id", "=", id)
    .returning("id")
    .execute();
  return changed.length > 0;
}

export async function removeAnswers(
  db: Db,
  linkId: string,
  ids: readonly string[],
): Promise<void> {
  if (ids.length === 0) return;
  await db
    .deleteFrom("guest_answers")
    .where("link_id", "=", linkId)
    .where("id", "in", ids)
    .execute();
}

/** What those who came with these visits had answered. */
export async function answersOfVisits(
  db: Db,
  visitIds: readonly string[],
): Promise<GuestAnswer[]> {
  if (visitIds.length === 0) return [];
  return db
    .selectFrom("guest_answers")
    .selectAll()
    .where("visit_id", "in", visitIds)
    .execute();
}

/** The links that anybody has answered. */
export const answeredLinks = (db: Db): Promise<GuestLink[]> =>
  db
    .selectFrom("guest_links")
    .selectAll()
    .where("id", "in", (eb) => eb.selectFrom("guest_answers").select("link_id"))
    .execute();

/** Rooms where somebody was let in or sent away, for a server that starts. */
export async function unfinishedRooms(db: Db, now: number): Promise<string[]> {
  const rows = await db
    .selectFrom("guest_visits")
    .select("room_id")
    .distinct()
    .where("state", "in", ["IN", "REFUSED", "REMOVED"])
    .where("seen_at", ">", iso(now - NO_LASTS))
    .limit(500)
    .execute();
  return rows.map((row) => row.room_id);
}

/** Deletes what is 7 days old, and links that can't open anything any more. */
export async function cleanUp(db: Db, now: number): Promise<void> {
  const before = iso(now - KEEP);
  await db.deleteFrom("guest_chat").where("at", "<", before).execute();
  await db.deleteFrom("guest_visits").where("asked_at", "<", before).execute();
  // Also those whose link an older version of this package has deleted.
  await db
    .deleteFrom("guest_answers")
    .where("link_id", "not in", (eb) =>
      eb
        .selectFrom("guest_links")
        .select("id")
        .where((link) =>
          link.or([
            link("stopped_at", "is", null),
            link("stopped_at", ">=", before),
          ]),
        ),
    )
    .execute();
  await db
    .deleteFrom("guest_links")
    .where((eb) =>
      eb.or([
        eb("stopped_at", "<", before),
        eb.and([eb("event_id", "is", null), eb("made_at", "<", before)]),
      ]),
    )
    .execute();
}
