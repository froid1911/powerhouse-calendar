/**
 * The door: what somebody without an account can ask, with a link that anybody
 * may have passed on. Nothing here writes to a document. What a guest gets is
 * listed field by field, so that a new field in a document stays inside.
 */
import type { DocumentOf } from "document-model";
import type { MeetingRoom } from "../../../document-models/meeting-room/index.js";
import { isWallet } from "../../../lib/address.js";
import { publish } from "../bus.js";
import {
  callId,
  identitiesInCall,
  isPerson,
  liveKitConfig,
  removeFromCall,
  signGuestPass,
} from "../livekit.js";
import { linkState, type LinkChecks, type LinkState } from "./link-state.js";
import { cleanName, freeName, guestName, memberName } from "./names.js";
import { Pace } from "./pace.js";
import { isInside, isTeam, isWaiting } from "./present.js";
import { hashKey, newKey, newVisitId, openLink } from "./secrets.js";
import {
  addVisit,
  iso,
  linkById,
  move,
  seen,
  stateOf,
  visitOf,
  visitsIn,
} from "./store.js";
import type { Db, GuestLink, GuestVisit } from "./tables.js";

type RoomState = DocumentOf<typeof MeetingRoom>["state"]["global"];

export type GuestsDeps = {
  db: () => Promise<Db>;
  checks: LinkChecks;
  /** The guests' page on this Switchboard, such as `/api/…/call`. */
  path: () => string;
  /** Has somebody look every 20 seconds who is in this room. */
  watch: (roomId: string) => void;
};

export type Reply = {
  status: number;
  body?: Record<string, unknown>;
  retryAfter?: number;
};

export const GONE: Reply = { status: 200, body: { state: "GONE" } };

const TEN_MINUTES = 600_000;
const MOST_WAITING = 10;
/** One answer about the meeting serves everybody who waits, for so long. */
const SHARED_FOR = 5000;
const SEEN_EVERY = 5000;
const PASS_SECONDS = 120;
const MOST_LINES = 200;
/** A page that closes may only be loading again, and then it asks at once. */
const COMES_BACK = 20_000;

const refuse = (
  status: number,
  error: string,
  message: string,
  more: { state?: string; retryAfter?: number } = {},
): Reply => ({
  status,
  body: { ...(more.state ? { state: more.state } : {}), error, message },
  ...(more.retryAfter ? { retryAfter: more.retryAfter } : {}),
});

const slowDown = () =>
  refuse(429, "SLOW_DOWN", "That was too often. Wait a few minutes.", {
    retryAfter: 120,
  });

export const tryAgain = () =>
  refuse(
    503,
    "TRY_AGAIN",
    "That didn't work just now. Try again in a moment.",
    {
      retryAfter: 3,
    },
  );

/** The meeting's card, for whoever holds its link. */
function told(link: LinkState): Record<string, unknown> {
  if (link.state === "GONE") return { state: "GONE" };
  const { title, startsAt, endsAt, allDay } = link.card;
  return { state: link.state, title, startsAt, endsAt, allDay };
}

export function tellRoom(link: Pick<GuestLink, "drive_id" | "room_id">): void {
  publish({
    kind: "ROOM_UPDATED",
    driveId: link.drive_id,
    roomId: link.room_id,
    at: iso(Date.now()),
  });
}

/** What the waiting are told. It names nobody. */
type Hall = { link: LinkState; teamIsHere: boolean };

export class Door {
  private readonly byAddress = new Pace(20, TEN_MINUTES);
  private readonly byLink = new Pace(30, TEN_MINUTES);
  private readonly byVisit = new Pace(30, 60_000);
  private readonly halls = new Map<
    string,
    { at: number; hall: Promise<Hall> }
  >();
  private readonly looks = new Map<string, Promise<LinkState>>();
  /** Visits whose page has closed, until they count as left. */
  private readonly closing = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly deps: GuestsDeps) {}

  /** Something was changed here, so nobody gets an answer from before. */
  forget(linkId: string): void {
    this.halls.delete(linkId);
  }

  stop(): void {
    for (const timer of this.closing.values()) clearTimeout(timer);
    this.closing.clear();
  }

  /** They ask for something, so their page is there. */
  private isHere(visitId: string): void {
    clearTimeout(this.closing.get(visitId));
    this.closing.delete(visitId);
  }

  async look(input: { link?: unknown }): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    // Many who ask at the same moment share one answer.
    const asked =
      this.looks.get(id) ??
      this.deps
        .db()
        .then((db) => linkById(db, id))
        .then((link) => linkState(link, this.deps.checks))
        .finally(() => this.looks.delete(id));
    this.looks.set(id, asked);
    return { status: 200, body: told(await asked) };
  }

  /** `key` is that of an earlier visit, if this browser has one. */
  async knock(
    input: { link?: unknown; name?: unknown; key?: unknown },
    address: string | null,
  ): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    const db = await this.deps.db();
    const link = await linkById(db, id);
    if (!link || link.stopped_at) return GONE;
    const now = Date.now();
    const inPace =
      (address === null || this.byAddress.allows(address, now)) &&
      this.byLink.allows(id, now);
    if (!inPace) {
      const { link: known } = await this.hall(link);
      return known.state === "GONE" ? GONE : slowDown();
    }
    const state = await linkState(link, this.deps.checks, now);
    if (state.state === "GONE") return GONE;

    const before = await visitOf(db, input.key);
    if (before?.link.room_id === link.room_id) {
      this.isHere(before.visit.id);
      const visit = stateOf(before.visit, now);
      // A "no" counts until the call ends, and a "yes" too.
      if (visit === "REFUSED" || visit === "REMOVED")
        return { status: 409, body: { state: visit } };
      if (visit !== "LEFT" && before.link.id === link.id) {
        await seen(db, before.visit.id, now);
        return { status: 200, body: { state: visit, key: input.key } };
      }
    }
    if (state.state !== "OPEN") return { status: 409, body: told(state) };

    const typed = cleanName(input.name);
    if (!typed) return refuse(400, "NAME", "Type your name first.");
    const others = await visitsIn(db, link.room_id, now);
    const waiting = others.filter((one) => isWaiting(one, now));
    if (waiting.length >= MOST_WAITING)
      return refuse(
        429,
        "FULL",
        "Many people are waiting already. Try again in a moment.",
        { retryAfter: 15 },
      );
    const names = others
      .filter((one) => one.state === "IN" || isWaiting(one, now))
      .map(({ name }) => name);
    const key = newKey();
    await addVisit(db, {
      id: newVisitId(),
      link_id: link.id,
      room_id: link.room_id,
      name: freeName(typed, names),
      key_hash: hashKey(key) ?? "",
      state: "WAITING",
      asked_at: iso(now),
      seen_at: iso(now),
      let_in_by: null,
      let_in_at: null,
      hand: false,
    });
    tellRoom(link);
    return { status: 200, body: { state: "WAITING", key } };
  }

  async state(input: { key?: unknown }): Promise<Reply> {
    const db = await this.deps.db();
    const found = await visitOf(db, input.key);
    if (!found) return GONE;
    const { visit, link } = found;
    this.isHere(visit.id);
    const now = Date.now();
    const state = stateOf(visit, now);
    if (state === "REFUSED" || state === "REMOVED")
      return { status: 200, body: { state } };
    if (state !== "LEFT" && now - Date.parse(visit.seen_at) >= SEEN_EVERY)
      await seen(db, visit.id, now);
    if (state === "IN") return this.inside(db, visit, link, now);

    const hall = await this.hall(link);
    if (state === "LEFT") {
      const isOver = hall.link.state === "GONE" || hall.link.state === "OVER";
      return { status: 200, body: isOver ? told(hall.link) : { state } };
    }
    return {
      status: 200,
      body:
        hall.link.state === "OPEN"
          ? { state, teamIsHere: hall.teamIsHere }
          : told(hall.link),
    };
  }

  async pass(input: { key?: unknown }): Promise<Reply> {
    const db = await this.deps.db();
    const found = await visitOf(db, input.key);
    const { url, apiKey, apiSecret } = liveKitConfig();
    if (!found || !url || !apiKey || !apiSecret) return GONE;
    const { visit, link } = found;
    const now = Date.now();
    const state = stateOf(visit, now);
    this.isHere(visit.id);
    if (state !== "IN") return { status: 409, body: { state } };
    if (!this.byVisit.allows(visit.id, now)) return slowDown();
    const meeting = await linkState(link, this.deps.checks, now);
    if (meeting.state === "GONE") return GONE;
    if (meeting.room.endedAt)
      return { status: 409, body: { ...told(meeting), state: "OVER" } };
    const identities = await identitiesInCall(link.room_id);
    if (!identities) return tryAgain();
    // LiveKit would tell a guest the address of whoever came with 1.0.9.
    if (!identities.some(isTeam) || identities.some(isWallet))
      return refuse(409, "NOBODY_HERE", "Nobody from the team is here now.", {
        state,
        retryAfter: 3,
      });
    await seen(db, visit.id, now);
    this.deps.watch(link.room_id);
    return {
      status: 200,
      body: {
        url,
        token: signGuestPass({
          apiKey,
          apiSecret,
          identity: visit.id,
          name: guestName(visit.name),
          room: link.room_id,
          expiresInSeconds: PASS_SECONDS,
        }),
        expiresInSeconds: PASS_SECONDS,
      },
    };
  }

  /**
   * `closing` is said by a page that goes away, and no browser says whether it
   * loads again: they have left unless they ask for something soon.
   */
  async leave(input: { key?: unknown; closing?: unknown }): Promise<Reply> {
    const db = await this.deps.db();
    const found = await visitOf(db, input.key);
    if (!found) return { status: 204 };
    const { visit, link } = found;
    this.isHere(visit.id);
    if (input.closing === true) {
      const timer = setTimeout(() => {
        this.closing.delete(visit.id);
        this.goodbye(db, visit, link).catch(() => {
          console.warn("[calendar-api] couldn't note that a guest left");
        });
      }, COMES_BACK);
      timer.unref();
      this.closing.set(visit.id, timer);
    } else await this.goodbye(db, visit, link);
    return { status: 204 };
  }

  private async goodbye(
    db: Db,
    visit: GuestVisit,
    link: GuestLink,
  ): Promise<void> {
    const left = await move(db, visit.id, ["WAITING", "IN"], {
      state: "LEFT",
      hand: false,
    });
    if (!left) return;
    tellRoom(link);
    await removeFromCall(link.room_id, visit.id);
  }

  private hall(link: GuestLink): Promise<Hall> {
    const now = Date.now();
    const kept = this.halls.get(link.id);
    if (kept && now - kept.at < SHARED_FOR) return kept.hall;
    const hall = Promise.all([
      linkState(link, this.deps.checks, now),
      identitiesInCall(link.room_id),
    ]).then(([state, identities]) => ({
      link: state,
      teamIsHere: identities?.some(isTeam) ?? false,
    }));
    for (const [id, { at }] of this.halls)
      if (now - at >= SHARED_FOR) this.halls.delete(id);
    this.halls.set(link.id, { at: now, hall });
    hall.catch(() => this.halls.delete(link.id));
    return hall;
  }

  private async inside(
    db: Db,
    visit: GuestVisit,
    link: GuestLink,
    now: number,
  ): Promise<Reply> {
    const meeting = await linkState(link, this.deps.checks, now);
    if (meeting.state === "GONE") return GONE;
    if (meeting.room.endedAt)
      return { status: 200, body: { ...told(meeting), state: "OVER" } };
    const [identities, visits] = await Promise.all([
      identitiesInCall(link.room_id),
      visitsIn(db, link.room_id, now),
    ]);
    const guests = visits.filter((one) => isInside(one, identities, now));
    return {
      status: 200,
      body: {
        state: "IN",
        room: this.roomFor(visit, link, meeting, identities, guests),
      },
    };
  }

  private roomFor(
    visit: GuestVisit,
    link: GuestLink,
    { card, room }: Exclude<LinkState, { state: "GONE" }>,
    identities: readonly string[] | null,
    guests: readonly GuestVisit[],
  ) {
    const nameOf = (id: string) => callId(link.room_id, id);
    const members = room.members.filter(
      ({ id }) =>
        !identities ||
        identities.some((identity) => isPerson(identity, link.room_id, id)),
    );
    return {
      title: card.title,
      startsAt: card.startsAt,
      endsAt: card.endsAt,
      allDay: card.allDay,
      locked: room.locked,
      hand: visit.hand,
      you: { callId: visit.id, name: visit.name },
      people: [
        ...members.map((member) => ({
          callId: nameOf(member.id),
          name: memberName(member.name),
          isGuest: false,
        })),
        ...guests.map((guest) => ({
          callId: guest.id,
          name: guest.name,
          isGuest: true,
        })),
      ],
      chat: chatSince(room, visit.let_in_at).map((line) => ({
        id: line.id,
        callId: nameOf(line.authorId),
        name: memberName(line.authorName),
        text: line.text,
        at: line.at,
        isGuest: false,
      })),
    };
  }
}

/** All dates of a repeating event share one chat, and it is never emptied. */
function chatSince(room: RoomState, letInAt: string | null) {
  const since = Date.parse(letInAt ?? "");
  return room.chat
    .filter((line) => Date.parse(line.at) >= since)
    .slice(-MOST_LINES);
}
