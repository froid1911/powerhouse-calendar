/** The one place that says whether a guest link opens anything right now. */
import type { Context } from "@powerhousedao/reactor-api";
import type { DocumentOf } from "document-model";
import { Calendar } from "../../../document-models/calendar/index.js";
import { MeetingRoom } from "../../../document-models/meeting-room/index.js";
import {
  knownZone,
  type Recurrence,
  type Repeating,
} from "../../../lib/recurrence.js";
import { can } from "../../../lib/schedule.js";
import { findMember, type Member } from "../access.js";
import { liveKitConfig } from "../livekit.js";
import { MEET_NOW_LASTS, meetingTime } from "./meeting-time.js";
import { forGuests } from "./names.js";
import type { GuestLink } from "./tables.js";

type RoomState = DocumentOf<typeof MeetingRoom>["state"]["global"];
type CalendarState = DocumentOf<typeof Calendar>["state"]["global"];
export type CalendarEvent = CalendarState["events"][number];

export type Reads = Pick<
  Context["clients"]["read"],
  "find" | "get" | "getIncomingRelationshipEdges"
>;

export type LinkChecks = {
  read: Reads;
  mayRead: (driveId: string, person: string) => Promise<boolean>;
};

/** What the holder of a link may know before somebody lets them in. */
export type MeetingCard = {
  title: string;
  startsAt: string | null;
  endsAt: string | null;
  /** Then the two are days, given as midnight UTC, and no moments. */
  allDay: boolean;
  /** For the guest's own calendar. The timezone moves it with summer time. */
  repeats: {
    every: Recurrence;
    until: string | null;
    timezone: string;
  } | null;
};

export type LinkState =
  | { state: "GONE" }
  | {
      state: "OPEN" | "EARLY" | "OVER" | "LOCKED";
      /** Over for good, unless the event is moved. */
      isPast: boolean;
      card: MeetingCard;
      /** Null for a meeting without one, which has no invitation either. */
      event: Repeating | null;
      /** When the date on the card is over. */
      over: number | null;
      room: RoomState;
      calendar: CalendarState;
    };

const GONE: LinkState = { state: "GONE" };

const isDeleted = (document: unknown) =>
  (document as { state?: { document?: { isDeleted?: boolean } } }).state
    ?.document?.isDeleted === true;

type View = Parameters<Reads["get"]>[1];
/** Enough to know that a document is there, without what is in it. */
const ITS_EXISTENCE: View = { scopes: ["document"] };

/** Null for a deleted document. Any other trouble is no answer, and throws. */
const orMissing = <T>(asked: Promise<T>): Promise<T | null> =>
  asked.catch((error: unknown) => {
    const { name, message } = error as Error;
    if (/^Document(NotFound|Deleted|Purged)Error$/.test(name)) return null;
    if (/^Document .*(not found|deleted|purged)/.test(message)) return null;
    throw error;
  });

/** Reads each document once. For one question only, or it would be a cache. */
export function readOnce(read: Reads): Reads {
  const documents = new Map<string, ReturnType<Reads["get"]>>();
  const edges = new Map<
    string,
    ReturnType<Reads["getIncomingRelationshipEdges"]>
  >();
  return {
    find: (...args) => read.find(...args),
    get: ((id: string, view?: View) => {
      const key = JSON.stringify([id, view]);
      const found = documents.get(key) ?? read.get(id, view);
      documents.set(key, found);
      return found;
    }) as Reads["get"],
    getIncomingRelationshipEdges: (id, type) => {
      const key = `${type} ${id}`;
      const found =
        edges.get(key) ?? read.getIncomingRelationshipEdges(id, type);
      edges.set(key, found);
      return found;
    },
  };
}

/** Who may make a link, and whose links go on working. */
export const mayInvite = (member: Member | null) =>
  member !== null && can(member.role, "createEvent", false);

/** The planned event that this room belongs to. The room can't say it itself. */
export const eventOfRoom = (
  calendar: { events: readonly CalendarEvent[] },
  roomId: string,
): CalendarEvent | undefined =>
  calendar.events.find(
    (event) =>
      event.roomId === roomId &&
      event.status === "PLANNED" &&
      event.conference === "ROOM",
  );

const repeating = (event: CalendarEvent): Repeating => ({
  startAt: event.startAt,
  endAt: event.endAt,
  allDay: event.allDay,
  timezone: knownZone(event.timezone ?? "UTC"),
  recurrence: event.recurrence ?? null,
  recurrenceUntil: event.recurrenceUntil ?? null,
});

/** The event of a link, whatever else became of it. Null once it is deleted. */
export async function eventOfLink(
  link: Pick<GuestLink, "calendar_id" | "event_id">,
  read: Pick<Reads, "get">,
): Promise<Repeating | null> {
  const calendar = await orMissing(read.get(link.calendar_id));
  if (!Calendar.utils.isDocumentOfType(calendar) || isDeleted(calendar))
    return null;
  const event = calendar.state.global.events.find(
    ({ id }) => id === link.event_id,
  );
  return event ? repeating(event) : null;
}

/**
 * Asks everything again at each use, since the server reads with its own
 * rights: what stands in the row was true when a member made the link.
 */
export async function linkState(
  link: GuestLink | null | undefined,
  { read, mayRead }: LinkChecks,
  now = Date.now(),
): Promise<LinkState> {
  if (!link || link.stopped_at || !liveKitConfig().enabled) return GONE;
  const holds = async (id: string) => {
    const edges = await orMissing(
      read.getIncomingRelationshipEdges(id, "child"),
    );
    return edges?.results.some((edge) => edge.sourceId === link.drive_id);
  };
  const held = await Promise.all([
    holds(link.room_id),
    holds(link.calendar_id),
    mayRead(link.drive_id, link.made_by),
  ]);
  if (!held.every(Boolean)) return GONE;
  // A deleted drive leaves its documents, their places and the rights behind.
  const [drive, roomDocument, calendarDocument] = await Promise.all([
    orMissing(read.get(link.drive_id, ITS_EXISTENCE)),
    orMissing(read.get(link.room_id)),
    orMissing(read.get(link.calendar_id)),
  ]);
  if (
    !drive ||
    !MeetingRoom.utils.isDocumentOfType(roomDocument) ||
    !Calendar.utils.isDocumentOfType(calendarDocument) ||
    [drive, roomDocument, calendarDocument].some(isDeleted)
  )
    return GONE;
  const room = roomDocument.state.global;
  const calendar = calendarDocument.state.global;
  if (!room.allowGuests) return GONE;
  if (!mayInvite(findMember(calendar, link.made_by))) return GONE;

  const event = eventOfRoom(calendar, link.room_id);
  if ((event?.id ?? null) !== link.event_id) return GONE;
  const isOld = now >= Date.parse(link.made_at) + MEET_NOW_LASTS;
  const planned = event ? repeating(event) : null;
  const time = planned
    ? meetingTime(planned, room.endedAt, now)
    : {
        phase: room.endedAt || isOld ? ("OVER" as const) : ("OPEN" as const),
        isPast: isOld,
        startsAt: null,
        endsAt: null,
        over: null,
      };
  return {
    state: time.phase === "OPEN" && room.locked ? "LOCKED" : time.phase,
    isPast: time.isPast,
    card: {
      title: forGuests(event?.title ?? room.title),
      startsAt: time.startsAt,
      endsAt: time.endsAt,
      allDay: event?.allDay ?? false,
      repeats: planned?.recurrence
        ? {
            every: planned.recurrence,
            until: planned.recurrenceUntil,
            timezone: planned.timezone,
          }
        : null,
    },
    event: planned,
    over: time.over,
    room,
    calendar,
  };
}
