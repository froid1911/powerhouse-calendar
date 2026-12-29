/**
 * The team's side of the door: the link, who waits, letting in and putting
 * out. Whoever calls this has checked that the person may see the meeting.
 */
import { ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import { assertCanEditEvent, type Member } from "../access.js";
import type { Verdict } from "../call-keeper.js";
import { identitiesInCall, liveKitConfig, removeFromCall } from "../livekit.js";
import { tellRoom, type Door, type GuestsDeps } from "./door.js";
import { endFor, timeOf } from "./invitation.js";
import {
  eventOfLink,
  eventOfRoom,
  linkState,
  mayInvite,
  readOnce,
  type Reads,
  type CalendarEvent,
} from "./link-state.js";
import { isLike } from "./names.js";
import { isInside, isTeam, isWaiting } from "./present.js";
import { isGuestId, sealLink } from "./secrets.js";
import {
  addLink,
  answeredLinks,
  answersOfVisits,
  answersTo,
  cleanUp,
  endVisits,
  iso,
  KEEP,
  lastLineIn,
  linesIn,
  linkById,
  linkOfRoom,
  move,
  removeAnswers,
  seen,
  setHand,
  stopLink,
  unfinishedRooms,
  visitById,
  visitsIn,
} from "./store.js";
import type {
  Db,
  GuestAnswer,
  GuestChatLine,
  GuestLink,
  GuestVisit,
  VisitState,
} from "./tables.js";

const MOST_GUESTS = 10;
/** Without anybody from the team for so long, the call is over for guests. */
const ALONE_FOR = 120_000;
const CLEAN_EVERY = 3_600_000;
/** After a first look that failed, such as one without the database. */
const START_AGAIN = 30_000;
const NOTE_EVERY = 600_000;
/** A page in the background may ask only once a minute. */
const STILL_THERE = 90_000;
const IN_THIS_CALL: readonly VisitState[] = ["IN", "REFUSED", "REMOVED"];

export type Meeting = {
  roomId: string;
  driveId: string;
  room: { eventId?: string | null; allowGuests: boolean };
  /** The calendar of the drive that holds the room. */
  calendar: {
    id: string;
    state: {
      members: readonly Member[];
      events: readonly CalendarEvent[];
    };
  } | null;
  member: Member | null;
};

/** Where the event of an invitation stands. */
type Place = Pick<Meeting, "roomId" | "driveId" | "calendar">;

const badInput = (message: string) =>
  new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });
const NOT_WAITING = "They aren't waiting any more.";

/** Whoever may have a pass, though LiveKit may not list them right now. */
const letInOf = (visits: readonly GuestVisit[]) =>
  visits.filter(({ let_in_at }) => let_in_at).map(({ id }) => id);

export class Team {
  /** Since when a room with guests is without anybody from the team. */
  private readonly alone = new Map<string, number>();
  /** Who was there when the pages were last told. */
  private readonly told = new Map<string, string>();
  private cleaning: ReturnType<typeof setInterval> | undefined;
  private starting: ReturnType<typeof setTimeout> | undefined;
  private isStopped = false;

  constructor(
    private readonly deps: GuestsDeps,
    private readonly door: Door,
  ) {}

  /** Takes up what an earlier server left, and cleans up from now on. */
  async start(): Promise<void> {
    this.cleaning = setInterval(() => void this.clean(), CLEAN_EVERY);
    this.cleaning.unref();
    await this.clean();
    await this.takeUp();
  }

  private async clean(): Promise<void> {
    const now = Date.now();
    try {
      await cleanUp(await this.deps.db(), now);
      await this.deps.rooms.cleanUp(now);
      await this.forgetAnswers(await this.deps.db(), now);
    } catch (error) {
      console.warn("[calendar-api] old guests could not be deleted", error);
    }
    // Another server may have given rooms up and be gone since.
    this.deps.watchOld();
  }

  /** Tried again until it works, or nobody would look after those calls. */
  private async takeUp(): Promise<void> {
    try {
      const rooms = await unfinishedRooms(await this.deps.db(), Date.now());
      for (const roomId of rooms) this.deps.watch(roomId);
    } catch (error) {
      console.warn("[calendar-api] running calls could not be found", error);
      if (this.isStopped) return;
      this.starting = setTimeout(() => void this.takeUp(), START_AGAIN);
      this.starting.unref();
    }
  }

  stop(): void {
    this.isStopped = true;
    clearInterval(this.cleaning);
    clearTimeout(this.starting);
  }

  /**
   * The LiveKit room for somebody of the team who comes in. One that guests
   * had passes for is used for one call only: their pass may still open it.
   */
  async enter(roomId: string): Promise<string> {
    const { rooms } = this.deps;
    const { name, spent } = await rooms.now(roomId);
    if (!spent) return name;
    const identities = await identitiesInCall(name);
    if (!identities || identities.some(isTeam)) return name;
    const guests = identities.filter(isGuestId);
    if (guests.length > 0) {
      const visits = await visitsIn(await this.deps.db(), roomId, Date.now());
      const isOn = visits.some(
        ({ id, state }) => state === "IN" && guests.includes(id),
      );
      // The last member was away for a moment, and the call goes on.
      if (isOn) return name;
    }
    await rooms.replace(roomId, name);
    return (await rooms.now(roomId)).name;
  }

  /** 7 days after the meeting. Only its calendar knows when that is. */
  private async forgetAnswers(db: Db, now: number): Promise<void> {
    const read = readOnce(this.deps.checks.read);
    for (const link of await answeredLinks(db))
      try {
        const event = await eventOfLink(link, read);
        const old = (await answersTo(db, link.id)).filter(
          (answer) => endFor(answer, event) + KEEP < now,
        );
        await removeAnswers(
          db,
          link.id,
          old.map(({ id }) => id),
        );
      } catch (error) {
        console.warn("[calendar-api] couldn't delete old answers", error);
      }
  }

  /** The meeting's link, or null when there is none that works. */
  async link(meeting: Meeting) {
    this.assertMayInvite(meeting);
    if (!liveKitConfig().enabled) return null;
    const link = await linkOfRoom(await this.deps.db(), meeting.roomId);
    const now = await linkState(link, this.deps.checks);
    return link && now.state !== "GONE" && !now.isPast
      ? this.linkDto(link, meeting)
      : null;
  }

  async makeLink(meeting: Meeting) {
    const member = this.assertMayInvite(meeting);
    if (!liveKitConfig().enabled) {
      throw new GraphQLError("Video calls aren't set up on this Switchboard.", {
        extensions: { code: "LIVE_NOT_CONFIGURED" },
      });
    }
    const { roomId, room, calendar } = meeting;
    if (!room.allowGuests)
      throw badInput(
        "Guests are switched off for this meeting. A host can let them in again.",
      );
    const event = calendar && eventOfRoom(calendar.state, roomId);
    if (!calendar || (room.eventId && !event))
      throw badInput(
        "This event was cancelled, or its call isn't in the calendar any more.",
      );
    const db = await this.deps.db();
    const now = Date.now();
    const checks = {
      ...this.deps.checks,
      read: readOnce(this.deps.checks.read),
    };
    const wanted = {
      drive_id: meeting.driveId,
      calendar_id: calendar.id,
      room_id: roomId,
      event_id: event?.id ?? null,
      made_by: member.id,
      made_at: iso(now),
    };
    const fresh = await linkState(
      { ...wanted, id: "", stopped_at: null, stopped_by: null },
      checks,
      now,
    );
    if (fresh.state === "GONE")
      throw badInput("This meeting can't have a guest link.");
    if (fresh.isPast) throw badInput("This meeting is over.");
    const old = await linkOfRoom(db, roomId);
    if (old) {
      const before = await linkState(old, checks, now);
      // A meeting without an event can go on after its link's 24 hours.
      if (before.state !== "GONE" && !before.isPast)
        return this.linkDto(old, meeting);
      await stopLink(db, old.id, member.id, now);
      this.door.forget(old.id);
    }
    const link = await addLink(db, wanted);
    if (!link)
      throw badInput("Somebody has just stopped this link. Try again.");
    return this.linkDto(link, meeting);
  }

  async stopLink(meeting: Meeting): Promise<void> {
    const member = this.assertMayInvite(meeting);
    const db = await this.deps.db();
    const link = await linkOfRoom(db, meeting.roomId);
    if (!link) return;
    await stopLink(db, link.id, member.id, Date.now());
    // Its answers go from the event, also where nobody asked to join yet.
    tellRoom(link);
    await this.shut(meeting);
  }

  /** What guests said to the invitation. Nothing once its link is dead. */
  async answers(place: Place) {
    const { roomId, driveId, calendar } = place;
    if (!liveKitConfig().enabled) return [];
    const db = await this.deps.db();
    const link = await linkOfRoom(db, roomId);
    if (link?.drive_id !== driveId || link.calendar_id !== calendar?.id)
      return [];
    const answers = await answersTo(db, link.id);
    if (answers.length === 0) return [];
    const meeting = await linkState(link, this.deps.checks);
    if (meeting.state === "GONE" || !meeting.event) return [];
    const time = timeOf(meeting.event);
    const names = calendar.state.members.map(({ name }) => name);
    return answers.map(({ id, name, answer, answered_for }) => ({
      ...{ id, name, answer },
      sameName: names.some((one) => isLike(name, one)),
      isOld: answered_for !== time,
    }));
  }

  /** For whoever may edit the event. */
  async removeAnswer(meeting: Meeting, answerId: string) {
    const { roomId, driveId, calendar, member } = meeting;
    const event = calendar && eventOfRoom(calendar.state, roomId);
    if (!event) throw badInput("This event no longer exists.");
    assertCanEditEvent(member, event);
    const db = await this.deps.db();
    const link = await linkOfRoom(db, roomId);
    if (link?.drive_id === driveId && link.calendar_id === calendar.id) {
      await removeAnswers(db, link.id, [answerId]);
      tellRoom(link);
    }
    return this.answers(meeting);
  }

  /** What those who wait had answered, by their visit. Never throws. */
  async invitedOf(
    guests: readonly GuestVisit[],
  ): Promise<ReadonlyMap<string, GuestAnswer>> {
    const waiting = guests.filter(({ state }) => state === "WAITING");
    if (waiting.length === 0) return new Map();
    try {
      const answers = await answersOfVisits(
        await this.deps.db(),
        waiting.map(({ id }) => id),
      );
      return new Map(answers.map((one) => [one.visit_id ?? "", one]));
    } catch (error) {
      console.warn("[calendar-api] couldn't read who was invited", error);
      return new Map();
    }
  }

  /** Those who wait and those in the call. Never throws: a meeting works without. */
  async guestsIn(
    roomId: string,
    identities: readonly string[] | null,
  ): Promise<GuestVisit[]> {
    if (!liveKitConfig().enabled) return [];
    try {
      const now = Date.now();
      const visits = await visitsIn(await this.deps.db(), roomId, now);
      return this.shown(visits, identities, now);
    } catch (error) {
      console.warn("[calendar-api] couldn't read a meeting's guests", error);
      return [];
    }
  }

  /** What guests wrote here in the last 7 days. Never throws either. */
  async chatIn(roomId: string): Promise<GuestChatLine[]> {
    if (!liveKitConfig().enabled) return [];
    try {
      return await linesIn(await this.deps.db(), roomId);
    } catch (error) {
      console.warn("[calendar-api] couldn't read what guests wrote", error);
      return [];
    }
  }

  /** The guests in the call ask for the room again. */
  tellGuests(roomId: string, guests: readonly GuestVisit[]): void {
    this.door.tell(
      roomId,
      guests.filter(({ state }) => state === "IN"),
    );
  }

  /** For hosts, as with the team's hands. Only the guest can raise it. */
  async lowerHand(
    { roomId, driveId }: Pick<Meeting, "roomId" | "driveId">,
    guestId: string,
  ): Promise<void> {
    const db = await this.deps.db();
    const visits = await visitsIn(db, roomId, Date.now());
    if (!visits.some(({ id, hand }) => id === guestId && hand)) return;
    await setHand(db, guestId, false);
    tellRoom({ drive_id: driveId, room_id: roomId });
  }

  /** `names` are those of the team, whom a stranger could pretend to be. */
  guestDto(
    visit: GuestVisit,
    names: readonly string[],
    invited?: Pick<GuestAnswer, "name" | "answer">,
  ) {
    const isAnother = invited && invited.name !== visit.name;
    return {
      id: visit.id,
      name: visit.name,
      state: visit.state,
      sameName: names.some((name) => isLike(visit.name, name)),
      answer: invited?.answer ?? null,
      answeredAs: isAnother ? invited.name : null,
    };
  }

  /**
   * Whether this answer was given already: two people may press the same
   * button. Throws when somebody gave the other one.
   */
  private isAnswered(visit: GuestVisit | undefined, letIn: boolean): boolean {
    if (visit?.state === (letIn ? "IN" : "REFUSED")) return true;
    if (visit?.state === "IN")
      throw badInput(`${visit.name} is in already. You can remove them.`);
    if (visit?.state === "REFUSED")
      throw badInput(`Somebody else has just refused ${visit.name}.`);
    return false;
  }

  async answer(
    meeting: Pick<Meeting, "roomId" | "driveId">,
    guestId: string,
    letIn: boolean,
    by: string,
    identities: readonly string[],
  ): Promise<void> {
    const { roomId } = meeting;
    const db = await this.deps.db();
    const now = Date.now();
    const visits = await visitsIn(db, roomId, now);
    const visit = visits.find(({ id }) => id === guestId);
    if (this.isAnswered(visit, letIn)) return;
    if (
      visit?.state !== "WAITING" ||
      now - Date.parse(visit.seen_at) > STILL_THERE
    )
      throw badInput(NOT_WAITING);
    if (letIn) {
      const link = await linkById(db, visit.link_id);
      const { state } = await linkState(link, this.deps.checks, now);
      if (state === "LOCKED")
        throw badInput("The meeting is locked. Unlock it to let somebody in.");
      if (state !== "OPEN")
        throw badInput("The guest link doesn't work any more.");
      const inside = visits.filter((one) => isInside(one, identities, now));
      if (inside.length >= MOST_GUESTS)
        throw badInput(`There are ${MOST_GUESTS} guests in this call already.`);
    }
    const isDone = await move(
      db,
      visit.id,
      ["WAITING"],
      letIn
        ? {
            state: "IN",
            let_in_by: by,
            let_in_at: iso(now),
            seen_at: iso(now),
          }
        : { state: "REFUSED", seen_at: iso(now) },
    );
    if (!isDone) {
      // Somebody was faster: they hear what is true now, and not that they did it.
      if (this.isAnswered(await visitById(db, visit.id), letIn)) return;
      throw badInput(NOT_WAITING);
    }
    this.deps.watch(roomId);
    tellRoom({ drive_id: meeting.driveId, room_id: roomId });
  }

  /** The row first: with an old pass they would be back in a moment. */
  async remove(
    meeting: Pick<Meeting, "roomId" | "driveId">,
    guestId: string,
  ): Promise<void> {
    const { roomId } = meeting;
    const db = await this.deps.db();
    const now = Date.now();
    const visits = await visitsIn(db, roomId, now);
    if (visits.some(({ id }) => id === guestId))
      await move(db, guestId, ["WAITING", "IN"], {
        state: "REMOVED",
        hand: false,
        seen_at: iso(now),
      });
    const { name } = await this.deps.rooms.now(roomId);
    await this.deps.rooms.putOut(name, [guestId]);
    this.deps.watch(roomId, true);
    tellRoom({ drive_id: meeting.driveId, room_id: roomId });
  }

  /**
   * A host ended the call: all guests have to ask again. The caller closes the
   * room after this, and the next call gets another one.
   */
  async end(roomId: string): Promise<void> {
    if (!liveKitConfig().enabled) return;
    const db = await this.deps.db();
    // First of all, or a guest who asks meanwhile hears that the team just left.
    const link = await linkOfRoom(db, roomId);
    if (link) this.door.forget(link.id);
    const visits = await visitsIn(db, roomId, Date.now());
    await endVisits(db, roomId, ["WAITING", ...IN_THIS_CALL]);
    this.alone.delete(roomId);
    const { name } = await this.deps.rooms.now(roomId);
    await Promise.all(letInOf(visits).map((id) => removeFromCall(name, id)));
  }

  /** The link is dead or guests aren't wanted: everybody who came by it goes. */
  async shut(meeting: Pick<Meeting, "roomId" | "driveId">): Promise<void> {
    const { roomId } = meeting;
    if (!liveKitConfig().enabled) return;
    const db = await this.deps.db();
    const visits = await visitsIn(db, roomId, Date.now());
    if (visits.length === 0) return;
    // A "no" stays one: a new link doesn't end the call.
    await endVisits(db, roomId, ["WAITING", "IN"]);
    for (const { link_id } of visits) this.door.forget(link_id);
    const { name } = await this.deps.rooms.now(roomId);
    const present = ((await identitiesInCall(name)) ?? []).filter(isGuestId);
    // Also whoever is away for a moment, as they may still have a pass.
    await this.deps.rooms.putOut(name, [
      ...new Set([...present, ...letInOf(visits)]),
    ]);
    this.deps.watch(roomId, true);
    tellRoom({ drive_id: meeting.driveId, room_id: roomId });
  }

  /** The guests' part of the check every 20 seconds. */
  async check(
    driveId: string,
    roomId: string,
    identities: readonly string[],
    read: Reads,
  ): Promise<Verdict> {
    const now = Date.now();
    const db = await this.deps.db();
    const guests = identities.filter(isGuestId);
    const visits = await visitsIn(db, roomId, now);
    const settle = visits.filter(({ state }) => state !== "WAITING");
    if (guests.length === 0 && settle.length === 0) {
      this.alone.delete(roomId);
      const shown = this.shown(visits, identities, now);
      await this.tellIfNew(db, driveId, roomId, shown);
      return { out: [], goOn: false };
    }

    if (identities.some(isTeam)) this.alone.delete(roomId);
    else if (now - (this.alone.get(roomId) ?? now) >= ALONE_FOR) {
      await endVisits(db, roomId, IN_THIS_CALL);
      this.alone.delete(roomId);
      await this.tellIfNew(db, driveId, roomId, []);
      return { out: guests, goOn: false, isOver: true };
    } else if (!this.alone.has(roomId)) this.alone.set(roomId, now);

    const inside = visits.filter(({ state }) => state === "IN");
    const dead = new Set<string>();
    for (const linkId of new Set(inside.map(({ link_id }) => link_id))) {
      const link = await linkById(db, linkId);
      const checks = { ...this.deps.checks, read };
      const meeting = await linkState(link, checks, now);
      if (meeting.state === "GONE" || meeting.room.endedAt) dead.add(linkId);
    }
    const stay = inside.filter(({ link_id }) => !dead.has(link_id));
    for (const { id, link_id, seen_at } of inside) {
      if (dead.has(link_id)) await move(db, id, ["IN"], { state: "LEFT" });
      else if (guests.includes(id) && now - Date.parse(seen_at) >= NOTE_EVERY)
        await seen(db, id, now);
    }
    const left = visits.filter(
      (one) => one.state !== "IN" || stay.includes(one),
    );
    const shown = this.shown(left, identities, now);
    await this.tellIfNew(db, driveId, roomId, shown);
    return {
      out: guests.filter((one) => !stay.some(({ id }) => id === one)),
      goOn: settle.some(
        ({ state, link_id }) => state !== "IN" || !dead.has(link_id),
      ),
    };
  }

  /**
   * Another server may have heard the knock, the hand or the message, and
   * nobody hears a knock end.
   */
  private async tellIfNew(
    db: Db,
    driveId: string,
    roomId: string,
    shown: readonly GuestVisit[],
  ): Promise<void> {
    const line = shown.length > 0 ? await lastLineIn(db, roomId) : "";
    const people = shown.map(({ id, state, hand }) => `${id} ${state} ${hand}`);
    const now = [...people, line].join();
    const before = this.told.get(roomId) ?? "";
    if (now) this.told.set(roomId, now);
    else this.told.delete(roomId);
    if (now !== before) tellRoom({ drive_id: driveId, room_id: roomId });
  }

  private shown(
    visits: readonly GuestVisit[],
    identities: readonly string[] | null,
    now: number,
  ): GuestVisit[] {
    return visits.filter(
      (visit) => isWaiting(visit, now) || isInside(visit, identities, now),
    );
  }

  private assertMayInvite({ member }: Meeting): Member {
    if (member && mayInvite(member)) return member;
    throw new ForbiddenError("to invite guests to this meeting");
  }

  private linkDto(link: GuestLink, meeting: Meeting) {
    const maker = meeting.calendar?.state.members.find(
      ({ id }) => id === link.made_by,
    );
    return {
      path: `${this.deps.path()}#${sealLink(link.id)}`,
      madeBy: link.made_by,
      madeByName: maker?.name ?? "",
      madeAt: link.made_at,
    };
  }
}
