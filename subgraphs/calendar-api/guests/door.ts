/**
 * The door: what somebody without an account can ask, with a link that anybody
 * may have passed on. Nothing here writes to a document. What a guest gets is
 * listed field by field, so that a new field in a document stays inside.
 */
import type { DocumentOf } from "document-model";
import type { MeetingRoom } from "../../../document-models/meeting-room/index.js";
import { isWallet } from "../../../lib/address.js";
import { guestName } from "../../../lib/call-guests.js";
import type { Repeating } from "../../../lib/recurrence.js";
import { publish } from "../bus.js";
import {
  callId,
  identitiesInCall,
  isPerson,
  liveKitConfig,
  removeFromCall,
  signGuestPass,
} from "../livekit.js";
import { datesNow, RESPONSES, timeOf } from "./invitation.js";
import type { CallRooms } from "../call-rooms.js";
import { linkState, type LinkChecks, type LinkState } from "./link-state.js";
import { cleanName, cleanText, freeName, memberName } from "./names.js";
import { News } from "./news.js";
import { Pace } from "./pace.js";
import { isInside, isTeam, isWaiting } from "./present.js";
import {
  hashKey,
  isLinkId,
  newAnswerId,
  newKey,
  newLineId,
  newVisitId,
  openLink,
} from "./secrets.js";
import {
  addAnswer,
  addLine,
  addVisit,
  answerWith,
  changeAnswer,
  iso,
  linesIn,
  linkById,
  move,
  seen,
  setHand,
  stateOf,
  visitById,
  visitOf,
  visitsIn,
} from "./store.js";
import type {
  Db,
  GuestAnswer,
  GuestChatLine,
  GuestLink,
  GuestVisit,
} from "./tables.js";

type RoomState = DocumentOf<typeof MeetingRoom>["state"]["global"];

export type GuestsDeps = {
  db: () => Promise<Db>;
  checks: LinkChecks;
  /** The guests' page on this Switchboard, such as `/api/…/call`. */
  path: () => string;
  /** The LiveKit room of each meeting. */
  rooms: CallRooms;
  /** Has somebody look every 20 seconds who is in this room, or very soon. */
  watch: (roomId: string, isSoon?: boolean) => void;
  /** Has the rooms closed again that were given up. */
  watchOld: () => void;
};

export type Reply = {
  status: number;
  body?: Record<string, unknown>;
  retryAfter?: number;
};

/** What the preview of a link shows of its meeting. */
export type SharedMeeting = { title: string; isPlanned: boolean };

export const GONE: Reply = { status: 200, body: { state: "GONE" } };

const TEN_MINUTES = 600_000;
const MOST_WAITING = 10;
/** One answer about the meeting serves everybody who waits, for so long. */
const SHARED_FOR = 5000;
/** And one everybody who is in the call. */
const SHARED_INSIDE_FOR = 1000;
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

const tooFast = (state?: string) =>
  refuse(429, "TOO_FAST", "That was too fast. Wait a moment.", {
    state,
    retryAfter: 10,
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
  const { title, startsAt, endsAt, allDay, repeats } = link.card;
  const card = { title, startsAt, endsAt, allDay };
  return { state: link.state, ...card, ...(repeats ? { repeats } : {}) };
}

/** A guest's own answer. They never hear that there are others. */
const said = (
  answer: Pick<GuestAnswer, "name" | "answer" | "answered_for">,
  event: Repeating,
) => ({
  name: answer.name,
  answer: answer.answer,
  isOld: answer.answered_for !== timeOf(event),
});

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

/** One answer for all who ask within `ms`. One that failed is not kept. */
class Shared<Answer> {
  private readonly kept = new Map<
    string,
    { at: number; answer: Promise<Answer> }
  >();

  constructor(private readonly ms: number) {}

  get(id: string, ask: (now: number) => Promise<Answer>): Promise<Answer> {
    const now = Date.now();
    for (const [one, { at }] of this.kept)
      if (now - at >= this.ms) this.kept.delete(one);
    const known = this.kept.get(id);
    if (known) return known.answer;
    const mine = { at: now, answer: ask(now) };
    this.kept.set(id, mine);
    mine.answer.catch(() => {
      if (this.kept.get(id) === mine) this.kept.delete(id);
    });
    return mine.answer;
  }

  forget(id: string): void {
    this.kept.delete(id);
  }
}

/** What the server has to ask for a guest who is let in. */
type Inside = { meeting: LinkState; identities: readonly string[] | null };

/** A guest who is in the call right now, and all that was asked to know it. */
type Present = {
  db: Db;
  visit: GuestVisit;
  link: GuestLink;
  meeting: Exclude<LinkState, { state: "GONE" }>;
  identities: readonly string[];
  now: number;
};

export class Door {
  /**
   * For each link by itself: behind one proxy, everybody has one address, and
   * the guests of one meeting would shut out those of all others.
   */
  private readonly byAddress = new Pace(20, TEN_MINUTES);
  private readonly byLink = new Pace(30, TEN_MINUTES);
  /** Of their own: many answers keep nobody from asking to join. */
  private readonly answersByAddress = new Pace(20, TEN_MINUTES);
  private readonly answersByLink = new Pace(30, TEN_MINUTES);
  private readonly byVisit = new Pace(30, 60_000);
  /** A page asks once a minute, and after each piece of news. */
  private readonly states = new Pace(120, 60_000);
  private readonly lines = new Pace(10, 10_000);
  private readonly manyLines = new Pace(150, TEN_MINUTES);
  private readonly hands = new Pace(10, 10_000);
  /** For the guests in a call. The team's pages have the bus. */
  private readonly news: News;
  private readonly halls = new Shared<Hall>(SHARED_FOR);
  private readonly insides = new Shared<Inside>(SHARED_INSIDE_FOR);
  private readonly looks = new Map<string, Promise<LinkState>>();
  /** Previews of links: a made-up id costs a look into the database. */
  private readonly previews = new Pace(120, 60_000);
  /** Visits whose page has closed, until they count as left. */
  private readonly closing = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(private readonly deps: GuestsDeps) {
    this.news = new News(deps.rooms);
  }

  /** Something was changed here, so nobody gets an answer from before. */
  forget(linkId: string): void {
    this.halls.forget(linkId);
    this.insides.forget(linkId);
  }

  /** Has these guests ask for the room again, which is not as it was. */
  tell(roomId: string, guests: readonly GuestVisit[]): void {
    for (const { link_id } of guests) this.insides.forget(link_id);
    this.news.tell(
      roomId,
      guests.map(({ id }) => id),
    );
  }

  stop(): void {
    for (const timer of this.closing.values()) clearTimeout(timer);
    this.closing.clear();
    this.news.stop();
  }

  /** They ask for something, so their page is there. */
  private isHere(visitId: string): void {
    clearTimeout(this.closing.get(visitId));
    this.closing.delete(visitId);
  }

  /** Many who ask at the same moment share one answer. */
  private meetingOf(id: string): Promise<LinkState> {
    const asked =
      this.looks.get(id) ??
      this.deps
        .db()
        .then((db) => linkById(db, id))
        .then((link) => linkState(link, this.deps.checks))
        .finally(() => this.looks.delete(id));
    this.looks.set(id, asked);
    return asked;
  }

  /**
   * What a preview of the link says, where somebody shares it. It has the
   * meeting's name only: a time would stay as it was when the event is moved.
   */
  async preview(id: string | null): Promise<SharedMeeting | null> {
    if (!isLinkId(id) || !this.previews.allows("all")) return null;
    const meeting = await this.meetingOf(id);
    if (meeting.state === "GONE") return null;
    return { title: meeting.card.title, isPlanned: meeting.event !== null };
  }

  /** `key` is that of the answer from this browser, if it has given one. */
  async look(input: { link?: unknown; key?: unknown }): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    const meeting = await this.meetingOf(id);
    const body = told(meeting);
    if (meeting.state === "GONE" || !meeting.event || !hashKey(input.key))
      return { status: 200, body };
    const db = await this.deps.db();
    const mine = await answerWith(db, id, input.key);
    if (!mine) return { status: 200, body };
    const dates = datesNow(meeting.event, meeting.over, mine);
    if (
      dates.last_date !== mine.last_date ||
      dates.first_start !== mine.first_start
    )
      await changeAnswer(db, mine.id, dates);
    return { status: 200, body: { ...body, mine: said(mine, meeting.event) } };
  }

  /** Without a `key` it is a new answer, and with one it changes that answer. */
  async answer(
    input: { link?: unknown; name?: unknown; answer?: unknown; key?: unknown },
    address: string | null,
  ): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    const db = await this.deps.db();
    const link = await linkById(db, id);
    if (!link || link.stopped_at) return GONE;
    const now = Date.now();
    const inPace =
      (address === null ||
        this.answersByAddress.allows(`${address} ${id}`, now)) &&
      this.answersByLink.allows(id, now);
    if (!inPace) return this.tooOften(link);
    const meeting = await linkState(link, this.deps.checks, now);
    if (meeting.state === "GONE") return GONE;
    const { event } = meeting;
    if (!event)
      return refuse(
        409,
        "NO_INVITATION",
        "This meeting has no invitation to answer.",
      );
    if (meeting.isPast) return { status: 409, body: told(meeting) };

    const name = cleanName(input.name);
    if (!name) return refuse(400, "NAME", "Type your name first.");
    const answer = RESPONSES.find((one) => one === input.answer);
    if (!answer) return refuse(400, "ANSWER", "Say yes, maybe or no.");

    const before = await answerWith(db, id, input.key);
    const given = {
      name,
      answer,
      answered_for: timeOf(event),
      ...datesNow(event, meeting.over, before),
    };
    let key = input.key;
    // A member may have removed the old one a moment ago.
    if (!before || !(await changeAnswer(db, before.id, given))) {
      key = newKey();
      const added = await addAnswer(db, {
        ...given,
        id: newAnswerId(),
        link_id: id,
        key_hash: hashKey(key) ?? "",
        made_at: iso(now),
        visit_id: null,
      });
      if (!added)
        return refuse(409, "TOO_MANY", "This invitation has too many answers.");
    }
    tellRoom(link);
    const mine = said(given, event);
    return { status: 200, body: { ...told(meeting), key, mine } };
  }

  /** A dead link stays dead, however often somebody asks. */
  private async tooOften(link: GuestLink): Promise<Reply> {
    const { link: known } = await this.hall(link);
    return known.state === "GONE" ? GONE : slowDown();
  }

  /**
   * `key` is that of an earlier visit, if this browser has one, and `answerKey`
   * that of its answer to the invitation.
   */
  async knock(
    input: {
      link?: unknown;
      name?: unknown;
      key?: unknown;
      answerKey?: unknown;
    },
    address: string | null,
  ): Promise<Reply> {
    const id = openLink(input.link);
    if (!id) return GONE;
    const db = await this.deps.db();
    const link = await linkById(db, id);
    if (!link || link.stopped_at) return GONE;
    const now = Date.now();
    const inPace =
      (address === null || this.byAddress.allows(`${address} ${id}`, now)) &&
      this.byLink.allows(id, now);
    if (!inPace) return this.tooOften(link);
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
    const visitId = newVisitId();
    await addVisit(db, {
      id: visitId,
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
    const answer = await answerWith(db, link.id, input.answerKey);
    if (answer) await changeAnswer(db, answer.id, { visit_id: visitId });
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
    if (!this.states.allows(visit.id, now)) return tooFast();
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
    const { name, spent } = await this.deps.rooms.now(link.room_id);
    const identities = await identitiesInCall(name);
    if (!identities) return tryAgain();
    // LiveKit would tell a guest the address of whoever came with 1.0.9.
    if (!identities.some(isTeam) || identities.some(isWallet))
      return refuse(409, "NOBODY_HERE", "Nobody from the team is here now.", {
        state,
        retryAfter: 3,
      });
    // After the name of the room: whoever is put out while this runs gets no
    // pass for the room that comes after it.
    const isIn = await move(db, visit.id, ["IN"], {
      state: "IN",
      seen_at: iso(now),
    });
    if (!isIn) return tryAgain();
    if (!spent) await this.deps.rooms.spend(link.room_id, name);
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
          room: name,
          expiresInSeconds: PASS_SECONDS,
        }),
        expiresInSeconds: PASS_SECONDS,
      },
    };
  }

  async chat(input: { key?: unknown; text?: unknown }): Promise<Reply> {
    const at = await this.present(
      input.key,
      (id, now) => this.lines.allows(id, now) && this.manyLines.allows(id, now),
    );
    if ("status" in at) return at;
    const cleaned = cleanText(input.text);
    if ("error" in cleaned)
      return refuse(400, cleaned.error, "This message can't be sent.");
    const { db, visit, now } = at;
    await addLine(db, {
      id: newLineId(),
      room_id: visit.room_id,
      visit_id: visit.id,
      name: visit.name,
      text: cleaned.text,
      at: iso(now),
    });
    return this.changed(at);
  }

  async hand(input: { key?: unknown; raised?: unknown }): Promise<Reply> {
    const at = await this.present(input.key, (id, now) =>
      this.hands.allows(id, now),
    );
    if ("status" in at) return at;
    if (typeof input.raised !== "boolean")
      return refuse(400, "RAISED", "Say whether the hand is up.");
    const { db, visit } = at;
    // The row says whose hand it is, and nothing in the question does.
    if (!(await setHand(db, visit.id, input.raised)))
      return { status: 409, body: { state: "LEFT" } };
    return this.changed({ ...at, visit: { ...visit, hand: input.raised } });
  }

  /** Whoever writes or raises a hand has to be seen in the call. */
  private async present(
    key: unknown,
    inPace: (visitId: string, now: number) => boolean,
  ): Promise<Present | Reply> {
    const db = await this.deps.db();
    const found = await visitOf(db, key);
    if (!found) return GONE;
    const { visit, link } = found;
    this.isHere(visit.id);
    const now = Date.now();
    const state = stateOf(visit, now);
    if (state !== "IN") return { status: 409, body: { state } };
    if (!inPace(visit.id, now)) return tooFast(state);
    const [meeting, identities] = await Promise.all([
      linkState(link, this.deps.checks, now),
      this.deps.rooms.identities(link.room_id),
    ]);
    if (meeting.state === "GONE") return GONE;
    if (meeting.room.endedAt)
      return { status: 409, body: { ...told(meeting), state: "OVER" } };
    if (!identities) return tryAgain();
    if (!identities.includes(visit.id))
      return refuse(409, "NOT_IN_CALL", "You aren't in the call right now.", {
        state,
        retryAfter: 3,
      });
    return { db, visit, link, meeting, identities, now };
  }

  /** Tells everybody, and answers with the room as it is now. */
  private async changed(at: Present): Promise<Reply> {
    const { visit, link } = at;
    const { reply, guests } = await this.roomNow(at);
    tellRoom(link);
    this.tell(
      link.room_id,
      guests.filter(({ id }) => id !== visit.id),
    );
    return reply;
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
      // Put back, so that the next sign of them is noted at every server.
      const at = Date.now() - SEEN_EVERY;
      await seen(db, visit.id, at);
      const last = { ...visit, seen_at: iso(at) };
      const timer = setTimeout(() => {
        this.closing.delete(visit.id);
        this.goodbyeIfGone(db, last, link).catch(() => {
          console.warn("[calendar-api] couldn't note that a guest left");
        });
      }, COMES_BACK);
      timer.unref();
      this.closing.set(visit.id, timer);
    } else await this.goodbye(db, visit, link);
    return { status: 204 };
  }

  /** The page that came back may have asked another server, which noted it. */
  private async goodbyeIfGone(
    db: Db,
    visit: GuestVisit,
    link: GuestLink,
  ): Promise<void> {
    const now = await visitById(db, visit.id);
    if (now?.seen_at === visit.seen_at) await this.goodbye(db, visit, link);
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
    const { name } = await this.deps.rooms.now(link.room_id);
    await removeFromCall(name, visit.id);
  }

  private hall(link: GuestLink): Promise<Hall> {
    return this.halls.get(link.id, async (now) => {
      const [state, identities] = await Promise.all([
        linkState(link, this.deps.checks, now),
        this.deps.rooms.identities(link.room_id),
      ]);
      return { link: state, teamIsHere: identities?.some(isTeam) ?? false };
    });
  }

  private async inside(
    db: Db,
    visit: GuestVisit,
    link: GuestLink,
    now: number,
  ): Promise<Reply> {
    const { meeting, identities } = await this.insides.get(
      link.id,
      async (at) => {
        const meeting = await linkState(link, this.deps.checks, at);
        const isOn = meeting.state !== "GONE" && !meeting.room.endedAt;
        return {
          meeting,
          identities: isOn
            ? await this.deps.rooms.identities(link.room_id)
            : null,
        };
      },
    );
    if (meeting.state === "GONE") return GONE;
    if (meeting.room.endedAt)
      return { status: 200, body: { ...told(meeting), state: "OVER" } };
    const at = { db, visit, link, meeting, identities, now };
    return (await this.roomNow(at)).reply;
  }

  private async roomNow(
    at: Omit<Present, "identities"> & {
      identities: Present["identities"] | null;
    },
  ): Promise<{ reply: Reply; guests: GuestVisit[] }> {
    const { db, visit, link, identities, now } = at;
    const [visits, lines] = await Promise.all([
      visitsIn(db, link.room_id, now),
      // Nothing without a time: all that was ever said would be older.
      visit.let_in_at ? linesIn(db, link.room_id, visit.let_in_at) : [],
    ]);
    const guests = visits.filter((one) => isInside(one, identities, now));
    const room = this.roomFor(at, guests, lines);
    return { reply: { status: 200, body: { state: "IN", room } }, guests };
  }

  private roomFor(
    {
      visit,
      link,
      meeting: { card, room },
      identities,
    }: Pick<Present, "visit" | "link" | "meeting"> & {
      identities: Present["identities"] | null;
    },
    guests: readonly GuestVisit[],
    lines: readonly GuestChatLine[],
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
      raisedHands: [
        ...members
          .filter(({ id }) => room.raisedHands.includes(id))
          .map(({ id }) => nameOf(id)),
        ...guests.filter(({ hand }) => hand).map(({ id }) => id),
      ],
      chat: [
        ...chatSince(room, visit.let_in_at).map((line) => ({
          id: line.id,
          callId: nameOf(line.authorId),
          name: memberName(line.authorName),
          text: line.text,
          at: line.at,
          isGuest: false,
        })),
        ...lines.map((line) => ({
          id: line.id,
          callId: line.visit_id,
          name: line.name,
          text: line.text,
          at: line.at,
          isGuest: true,
        })),
      ]
        .sort(byTime)
        .slice(-MOST_LINES),
    };
  }
}

/** All dates of a repeating event share one chat, and it is never emptied. */
function chatSince(room: RoomState, letInAt: string | null) {
  const since = Date.parse(letInAt ?? "");
  return room.chat.filter((line) => Date.parse(line.at) >= since);
}

export const byTime = (one: { at: string }, other: { at: string }) =>
  Date.parse(one.at) - Date.parse(other.at);
