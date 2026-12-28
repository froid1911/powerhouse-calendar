/**
 * The team's side of the door: the link, who waits, letting in and putting
 * out. Whoever calls this has checked that the person may see the meeting.
 */
import { ForbiddenError } from "@powerhousedao/reactor-api";
import { GraphQLError } from "graphql";
import type { Member } from "../access.js";
import { liveKitConfig } from "../livekit.js";
import type { GuestsDeps } from "./door.js";
import {
  eventOfRoom,
  linkState,
  mayInvite,
  readOnce,
  type CalendarEvent,
} from "./link-state.js";
import { sealLink } from "./secrets.js";
import { addLink, cleanUp, iso, linkOfRoom, stopLink } from "./store.js";
import type { GuestLink } from "./tables.js";

const CLEAN_EVERY = 3_600_000;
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

const badInput = (message: string) =>
  new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

export class Team {
  private cleaning: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly deps: GuestsDeps) {}

  /** Cleans up now and every hour. */
  async start(): Promise<void> {
    const clean = () =>
      this.deps
        .db()
        .then((db) => cleanUp(db, Date.now()))
        .catch((error: unknown) => {
          console.warn("[calendar-api] couldn't delete old guests", error);
        });
    this.cleaning = setInterval(() => void clean(), CLEAN_EVERY);
    this.cleaning.unref();
    await clean();
  }

  stop(): void {
    clearInterval(this.cleaning);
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
