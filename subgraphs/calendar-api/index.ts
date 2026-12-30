/**
 * Calendar API: one calendar per drive, with its events, members, working
 * hours, invitations and meeting rooms. Calls run on a LiveKit server when one
 * is configured. Switchboard signs the passes and never carries the media.
 */
import {
  AuthorizationPolicy,
  ForbiddenError,
  rejectionGraphQLError,
  Subgraph,
  type Context,
  type SchemaBuilder,
  type ScopedRouteHandle,
  type SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { setDriveIcon } from "@powerhousedao/shared/document-drive";
import { ph, type DocumentOf } from "document-model";
import { GraphQLError } from "graphql";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { findById, isWallet, sameId, storedId } from "../../lib/address.js";
import { guestName } from "../../lib/call-guests.js";
import { driveIconToSet } from "../../lib/app-icon.js";
import {
  actorId,
  assertCanEditEvent,
  assertMemberAction,
  findMember,
  type Member,
} from "./access.js";
import { offerAssistant } from "./assistant.js";
import { publish, subscribe } from "./bus.js";
import { CallKeeper, type Gone, type Verdict } from "./call-keeper.js";
import { CallRooms } from "./call-rooms.js";
import type { CalendarBusEvent, CalendarBusKind } from "./bus.js";
import {
  giveAccess,
  takeAccess,
  type DriveAccess,
  type DriveId,
  type GivenAccess,
  type TakenAccess,
} from "./drive-access.js";
import { byTime, Door, type GuestsDeps } from "./guests/door.js";
import { readOnce, type Reads } from "./guests/link-state.js";
import { memberName } from "./guests/names.js";
import { openPage } from "./guests/page.js";
import { openPicture } from "./guests/picture.js";
import { GUEST_PAGE, openDoor } from "./guests/routes.js";
import { isGuestId } from "./guests/secrets.js";
import {
  GUESTS_NAMESPACE,
  setUpTables,
  type Db,
  type GuestsDB,
} from "./guests/tables.js";
import { Team, type Meeting } from "./guests/team.js";
import {
  callId,
  isCallId,
  isPerson,
  liveKitConfig,
  removeFromCall,
  signLiveKitToken,
} from "./livekit.js";
import {
  CalendarEventLine,
  CalendarFeatures,
  CalendarGuestAnswer,
  CalendarGuestLink,
  CalendarRoom,
  CalendarSnapshot,
  CalendarVoicePass,
} from "./schema.js";

export const CALENDAR_TYPE = "calendar/calendar";
export const ROOM_TYPE = "calendar/meeting-room";

type CalendarDocument = DocumentOf<typeof Calendar>;
type CalendarState = CalendarDocument["state"]["global"];
type RoomDocument = DocumentOf<typeof MeetingRoom>;
type RoomState = RoomDocument["state"]["global"];
type Attendee = Parameters<
  typeof Calendar.actions.createEvent
>[0]["attendees"][number];
type Actions = Parameters<
  NonNullable<Context["clients"]["write"]>["execute"]
>[2];

const ROLES = ["OWNER", "ADMIN", "MEMBER", "GUEST"] as const;
const RESPONSES = ["YES", "NO", "MAYBE"] as const;
const CONFERENCES = ["ROOM", "LINK", "NONE"] as const;
const RECURRENCES = [
  "DAILY",
  "WEEKDAYS",
  "WEEKLY",
  "BIWEEKLY",
  "MONTHLY",
  "YEARLY",
] as const;
const WEEKDAYS = [
  "MONDAY",
  "TUESDAY",
  "WEDNESDAY",
  "THURSDAY",
  "FRIDAY",
  "SATURDAY",
  "SUNDAY",
] as const;

const PASS_SECONDS = 300;
const CACHE_KEY = Symbol.for("powerhouse-calendar.api.cache");

/** Survives a reload of this module, so two copies never create a document twice. */
function locks(): Map<string, Promise<unknown>> {
  const holder = globalThis as { [CACHE_KEY]?: Map<string, Promise<unknown>> };
  holder[CACHE_KEY] ??= new Map();
  return holder[CACHE_KEY];
}

async function withLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const held = locks();
  const previous = held.get(key) ?? Promise.resolve();
  const run = previous.then(task, task);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  held.set(key, settled);
  try {
    return await run;
  } finally {
    if (held.get(key) === settled) held.delete(key);
  }
}

const nowIso = () => new Date().toISOString();

function badInput(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });
}

function notAMember(message: string): GraphQLError {
  return new GraphQLError(message, { extensions: { code: "FORBIDDEN" } });
}

function notInRoom(): GraphQLError {
  return new GraphQLError("Join the meeting first.", {
    extensions: { code: "NOT_IN_ROOM" },
  });
}

function oneOf<const T extends string>(
  value: string,
  allowed: readonly T[],
  what: string,
): T {
  const found = allowed.find((item) => item === value);
  if (!found) throw badInput(`${what} must be one of ${allowed.join(", ")}.`);
  return found;
}

function iso(value: string, what: string): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) throw badInput(`${what} is not a date.`);
  return new Date(time).toISOString();
}

function eventDto(event: CalendarState["events"][number]) {
  return {
    ...event,
    description: event.description ?? null,
    location: event.location ?? null,
    timezone: event.timezone ?? "UTC",
    // Events from before this field had a room each.
    conference: event.conference ?? "ROOM",
    conferenceUrl: event.conferenceUrl ?? null,
    roomId: event.roomId ?? null,
    color: event.color ?? null,
    recurrence: event.recurrence ?? null,
    recurrenceUntil: event.recurrenceUntil ?? null,
    attendees: event.attendees.map((attendee) => ({
      ...attendee,
      email: attendee.email ?? null,
      response: attendee.response ?? null,
    })),
  };
}

function snapshot(
  driveId: string,
  calendarId: string,
  state: CalendarState,
  access: GivenAccess | TakenAccess | null = null,
) {
  return {
    driveId,
    calendarId,
    name: state.name,
    description: state.description ?? null,
    timezone: state.timezone,
    defaultDurationMinutes: state.defaultDurationMinutes,
    members: state.members.map((member) => ({
      ...member,
      email: member.email ?? null,
      avatarColor: member.avatarColor ?? null,
    })),
    availability: state.availability.map((rule) => ({ ...rule })),
    events: state.events.map(eventDto),
    access,
  };
}

function roomDto(id: string, room: RoomState, present = room.members) {
  const callIds = liveKitConfig().enabled
    ? room.members.map((member) => ({
        callId: callId(id, member.id),
        id: member.id,
      }))
    : [];
  const hands = new Set(
    room.raisedHands.filter((hand) => present.some(({ id }) => id === hand)),
  );
  return {
    id,
    title: room.title,
    purpose: room.purpose ?? null,
    calendarId: room.calendarId ?? null,
    eventId: room.eventId ?? null,
    kind: room.kind,
    hostId: room.hostId ?? null,
    startedBy: room.startedBy ?? null,
    startedAt: room.startedAt ?? null,
    endedAt: room.endedAt ?? null,
    locked: room.locked,
    recording: room.recording,
    allowGuests: room.allowGuests,
    live: present.length > 0 && !room.endedAt,
    members: present.map((member) => ({ ...member })),
    chat: room.chat.map((line) => ({ ...line })),
    raisedHands: [
      ...hands,
      ...callIds.filter(({ id }) => hands.has(id)).map((one) => one.callId),
    ],
    // Also of those LiveKit doesn't list yet: they are about to come in.
    callIds,
  };
}

async function* lines(events: AsyncIterableIterator<CalendarBusEvent>) {
  try {
    for await (const event of events) {
      yield {
        calendarEvents: {
          kind: event.kind,
          driveId: event.driveId,
          calendarId: event.calendarId ?? null,
          roomId: event.roomId ?? null,
          at: event.at,
        },
      };
    }
  } finally {
    await events.return?.();
  }
}

type LoadedCalendar = {
  driveId: string;
  calendarId: string;
  state: CalendarState;
  /** The caller's id, as the calendar has it when they are a member. */
  actor: string;
  member: CalendarState["members"][number] | null;
};

type LoadedRoom = {
  roomId: string;
  driveId: string;
  room: RoomState;
  actor: string;
  calendar: CalendarDocument | null;
  member: Member | null;
  isHost: boolean;
};

/** A locked room asks for more: only its hosts come in. */
const isWelcome = ({ member, room, isHost }: LoadedRoom) =>
  member !== null || room.allowGuests || isHost;

export class CalendarApiSubgraph extends Subgraph {
  static override readonly subgraphName = "calendar-api";

  /** Bots of other apps find here how to read and change a calendar. */
  override async onSetup(): Promise<void> {
    await super.onSetup();
    offerAssistant();
    try {
      this.routes = [openPage(this.http, (id) => this.door.preview(id))];
      this.routes.push(openPicture(this.http));
      this.routes.push(...openDoor(this.http, this.door));
    } catch (error) {
      console.warn("[calendar-api] guests can't join calls", error);
    }
    // In the background: the calendar works without it.
    this.team.start().catch((error: unknown) => {
      console.warn("[calendar-api] couldn't look after guests", error);
    });
  }

  private routes: ScopedRouteHandle[] = [];

  override async onDisconnect(): Promise<void> {
    for (const route of this.routes ?? []) route.dispose();
    this.routes = [];
    this.guestDoor?.stop();
    this.guestTeam?.stop();
    this.callKeeper?.stop();
    await super.onDisconnect();
  }

  private callKeeper?: CallKeeper;

  private get calls(): CallKeeper {
    return (this.callKeeper ??= new CallKeeper(
      this.callRooms,
      (roomId, identities, gone) => this.judge(roomId, identities, gone),
      PASS_SECONDS * 1000,
    ));
  }

  private callRoomsMade?: CallRooms;

  private get callRooms(): CallRooms {
    return (this.callRoomsMade ??= new CallRooms(
      () => this.guestsDeps.db(),
      () => this.calls.watchOld(),
    ));
  }

  private guestTables?: Promise<Db>;
  private guestDoor?: Door;
  private guestTeam?: Team;

  private get guestsDeps(): GuestsDeps {
    return {
      db: () => {
        this.guestTables ??= this.relationalDb
          .createNamespace<GuestsDB>(GUESTS_NAMESPACE)
          .then(setUpTables)
          .catch((error: unknown) => {
            // The next one tries again.
            this.guestTables = undefined;
            throw error;
          });
        return this.guestTables;
      },
      checks: {
        read: this.readClient,
        mayRead: (driveId, person) =>
          this.authorizationService.canRead(driveId as DriveId, person),
      },
      path: () => {
        const { pathname } = new URL(this.http.baseUrl, "http://localhost");
        return `${pathname.replace(/\/$/, "")}/${GUEST_PAGE}`;
      },
      rooms: this.callRooms,
      watch: (roomId, isSoon) => this.calls.watch(roomId, isSoon),
      watchOld: () => this.calls.watchOld(),
    };
  }

  private get door(): Door {
    return (this.guestDoor ??= new Door(this.guestsDeps));
  }

  private get team(): Team {
    return (this.guestTeam ??= new Team(this.guestsDeps, this.door));
  }

  /** Who has to go: first of the team, then of its guests. */
  private async judge(
    roomId: string,
    identities: readonly string[],
    gone?: Gone,
  ): Promise<Verdict> {
    const read = readOnce(this.readClient);
    const out =
      identities.length > 0
        ? await this.unwantedIn(read, roomId, identities, gone)
        : [];
    try {
      const [driveId = ""] = await this.drivesOf(read, roomId);
      const stay = identities.filter((one) => !out.includes(one));
      const guests = await this.team.check(driveId, roomId, stay, read);
      const room = identities.length > 0 ? await read.get(roomId) : null;
      // A host may have ended it at a server that knows no other room names.
      const isOver =
        MeetingRoom.utils.isDocumentOfType(room) &&
        Boolean(room.state.global.endedAt);
      return {
        out: [...out, ...guests.out],
        goOn: guests.goOn,
        isOver: isOver || guests.isOver,
      };
    } catch (error) {
      console.warn("[calendar-api] couldn't check a call's guests", error);
      return { out, goOn: true };
    }
  }

  /**
   * Who may not stay in a call: people who can't open the calendar any more,
   * and those who were just taken off it. Somebody who isn't a member may be
   * there with write access, as on the way in.
   */
  private async unwantedIn(
    read: Reads,
    roomId: string,
    identities: readonly string[],
    gone?: Gone,
  ): Promise<string[]> {
    // A Switchboard that is open to everyone only takes out who was removed.
    if (!gone && !this.checksIdentity()) return [];
    const [driveId] = await this.drivesOf(read, roomId);
    if (gone) {
      return gone.driveId === driveId
        ? identities.filter((one) => isPerson(one, roomId, gone.id))
        : [];
    }
    const room = await read.get(roomId);
    if (!MeetingRoom.utils.isDocumentOfType(room)) return [];
    const calendar = driveId ? await this.findCalendar(read, driveId) : null;
    const members = calendar?.state.global.members ?? [];
    const known = [...members, ...room.state.global.members];
    const may = async (identity: string): Promise<boolean> => {
      const person =
        known.find(({ id }) => isPerson(identity, roomId, id))?.id ??
        (isWallet(identity) ? identity : null);
      // An id of ours that belongs to nobody here; others aren't ours to judge.
      if (!person) return !isCallId(identity);
      const document = roomId as DriveId;
      return (
        (await this.authorizationService.canRead(document, person)) &&
        (findById(members, person) !== null ||
          (await this.authorizationService.canWrite(document, person)))
      );
    };
    const stays = await Promise.all(identities.map(may));
    return identities.filter((_, index) => !stays[index]);
  }

  private calendarByDriveMap?: Map<string, string>;

  /**
   * Which calendar a drive holds. The clients read and write with the server's
   * own rights, and callers are only checked against the drive. So an id gets
   * in here from the drive's children alone, never from a document's content,
   * and is checked against the drive again on each use.
   */
  private get calendarByDrive(): Map<string, string> {
    return (this.calendarByDriveMap ??= new Map());
  }

  private onlyReadersSet?: Set<string>;

  /**
   * Members who had no write access when last asked, by drive. It saves asking
   * again before their calendar is read, and never decides what they may do.
   */
  private get onlyReaders(): Set<string> {
    return (this.onlyReadersSet ??= new Set());
  }

  private isDeleted(document: unknown): boolean {
    return (
      (document as { state?: { document?: { isDeleted?: boolean } } }).state
        ?.document?.isDeleted === true
    );
  }

  /** The drives that hold a document. Loads no documents. */
  private async drivesOf(read: Reads, documentId: string): Promise<string[]> {
    const edges = await read.getIncomingRelationshipEdges(documentId, "child");
    return edges.results.map((edge) => edge.sourceId);
  }

  private checksIdentity(): boolean {
    return this.authorizationService.config.policy !== AuthorizationPolicy.OPEN;
  }

  private actor(request: Context, claimed: string | null | undefined): string {
    const id = actorId(request, claimed, this.checksIdentity());
    if (!id) throw new ForbiddenError("until you sign in");
    return id;
  }

  /** Checks access to the drive and returns its document id. */
  private async driveId(
    request: Context,
    driveId: string,
    write: boolean,
  ): Promise<string> {
    const handle: Awaited<ReturnType<Subgraph["assertCanRead"]>> | undefined =
      write
        ? await this.assertCanWrite(driveId, request)
        : await this.assertCanRead(driveId, request);
    return handle?.isResolved
      ? handle.canonicalId()
      : this.resolveCanonicalDocumentId(driveId, request);
  }

  private async findCalendar(
    read: Reads,
    driveId: string,
  ): Promise<CalendarDocument | null> {
    const cachedId = this.calendarByDrive.get(driveId);
    if (cachedId) {
      try {
        const [drives, document] = await Promise.all([
          this.drivesOf(read, cachedId),
          read.get(cachedId),
        ]);
        if (
          drives.includes(driveId) &&
          Calendar.utils.isDocumentOfType(document) &&
          !this.isDeleted(document)
        ) {
          return document;
        }
      } catch {
        // Deleted or unavailable: evict and scan the drive again.
      }
      this.calendarByDrive.delete(driveId);
    }
    let page = await read.find({
      parentId: driveId,
      type: CALENDAR_TYPE,
    });
    for (;;) {
      const match = page.results.find(
        (document): document is CalendarDocument =>
          Calendar.utils.isDocumentOfType(document) &&
          !this.isDeleted(document),
      );
      if (match) {
        this.calendarByDrive.set(driveId, match.header.id);
        return match;
      }
      if (!page.next) return null;
      page = await page.next();
    }
  }

  /**
   * For everything that changes the calendar. Members need no more than to
   * read the drive, as the server writes for them, so each command has to ask
   * for their role in the calendar itself.
   */
  private async loadCalendar(
    request: Context,
    args: { driveId: string; actorId?: string | null },
  ): Promise<LoadedCalendar> {
    const driveId = await this.driveId(request, args.driveId, false);
    const calendar = await this.findCalendar(request.clients.read, driveId);
    if (!calendar) {
      throw new GraphQLError("This drive has no calendar yet.", {
        extensions: { code: "CALENDAR_NOT_FOUND" },
      });
    }
    const state = calendar.state.global;
    const actor = this.actor(request, args.actorId);
    const member = findMember(state, actor);
    return {
      driveId,
      calendarId: calendar.header.id,
      state,
      actor: member?.id ?? actor,
      member,
    };
  }

  /** Whether the caller could change the documents without this API, too. */
  private async mayWrite(request: Context, id: string): Promise<boolean> {
    return this.authorizationService.canWrite(
      await this.resolveCanonicalDocumentId(id, request),
      request.user?.address,
    );
  }

  private async driveAccess(
    request: Context,
    loaded: LoadedCalendar,
  ): Promise<DriveAccess> {
    return {
      authorization: this.authorizationService,
      grants: this.documentPermissionService ?? null,
      driveId: await this.resolveCanonicalDocumentId(loaded.driveId, request),
      caller: request.user?.address,
    };
  }

  private async execute(
    request: Context,
    documentId: string,
    actions: Actions,
  ): Promise<void> {
    const write = await request.clients.write.execute(
      documentId,
      "main",
      actions,
    );
    const { job } = await write.readable;
    const rejected = job.result?.actions.find(
      (action) => action.kind !== "applied",
    );
    if (rejected) throw rejectionGraphQLError(rejected);
  }

  private async writeCalendar(
    request: Context,
    loaded: LoadedCalendar,
    actions: Actions,
    kind: CalendarBusKind = "CALENDAR_UPDATED",
  ) {
    await this.execute(request, loaded.calendarId, actions);
    publish({
      kind,
      driveId: loaded.driveId,
      calendarId: loaded.calendarId,
      at: nowIso(),
    });
    const updated = await request.clients.read.get(loaded.calendarId);
    if (!Calendar.utils.isDocumentOfType(updated))
      throw badInput("That is not a calendar.");
    return snapshot(loaded.driveId, loaded.calendarId, updated.state.global);
  }

  private eventOf(
    loaded: LoadedCalendar,
    id: string,
  ): CalendarState["events"][number] {
    const event = loaded.state.events.find((item) => item.id === id);
    if (!event) {
      throw new GraphQLError("This event no longer exists.", {
        extensions: { code: "EVENT_NOT_FOUND" },
      });
    }
    return event;
  }

  private async setUp(
    request: Context,
    args: {
      driveId: string;
      name?: string | null;
      timezone?: string | null;
      yourName?: string | null;
      email?: string | null;
      actorId?: string | null;
    },
  ) {
    const driveId = await this.driveId(request, args.driveId, true);
    return withLock(`calendar:${driveId}`, async () => {
      const existing = await this.findCalendar(request.clients.read, driveId);
      if (existing)
        return snapshot(driveId, existing.header.id, existing.state.global);
      const actor = this.actor(request, args.actorId);
      const drive = await request.clients.read.get(driveId);
      const name = args.name?.trim() || drive.header.name || "Calendar";
      const document = Calendar.utils.createDocument();
      document.header.name = name;
      const created = await request.clients.write.create(document, driveId);
      await created.readable;
      this.calendarByDrive.set(driveId, created.documentId);
      const timezone =
        args.timezone?.trim() ||
        process.env.CALENDAR_DEFAULT_TIMEZONE?.trim() ||
        "UTC";
      const calendar: LoadedCalendar = {
        driveId,
        calendarId: created.documentId,
        state: document.state.global,
        actor,
        member: null,
      };
      const saved = await this.writeCalendar(request, calendar, [
        Calendar.actions.setCalendar({
          name,
          timezone,
          defaultDurationMinutes: 30,
        }),
        Calendar.actions.addMember({
          id: storedId(actor),
          name: args.yourName?.trim() || "Owner",
          email: args.email ?? null,
          role: "OWNER",
          joinedAt: nowIso(),
        }),
      ]);
      const icon = driveIconToSet(
        (drive.state as { global?: { icon?: string | null } }).global?.icon,
      );
      if (icon) {
        // Decoration only: a drive without the icon still works.
        await this.execute(request, driveId, [setDriveIcon({ icon })]).catch(
          () => undefined,
        );
      }
      return saved;
    });
  }

  private async createRoom(
    request: Context,
    loaded: LoadedCalendar,
    room: { title: string; eventId: string | null; hostId: string },
  ): Promise<string> {
    const title = room.title.trim() || "Meeting";
    const document = MeetingRoom.utils.createDocument();
    document.header.name = title;
    const created = await request.clients.write.create(
      document,
      loaded.driveId,
    );
    await created.readable;
    await this.execute(request, created.documentId, [
      MeetingRoom.actions.setUpRoom({
        title,
        calendarId: loaded.calendarId,
        eventId: room.eventId,
        hostId: room.hostId,
        kind: "MEET",
        locked: false,
        recording: false,
        allowGuests: true,
      }),
    ]);
    return created.documentId;
  }

  private async readRoom(
    request: Context,
    args: { roomId: string; actorId?: string | null },
  ): Promise<{ roomId: string; room: RoomState; caller: string }> {
    const handle: Awaited<ReturnType<Subgraph["assertCanRead"]>> | undefined =
      await this.assertCanRead(args.roomId, request);
    const document = await request.clients.read.get(
      handle?.fetchIdentifier ?? args.roomId,
    );
    if (!MeetingRoom.utils.isDocumentOfType(document)) {
      throw new GraphQLError("This link doesn't lead to a meeting.", {
        extensions: { code: "ROOM_NOT_FOUND" },
      });
    }
    const caller = this.actor(request, args.actorId);
    return {
      roomId: document.header.id,
      room: document.state.global,
      caller,
    };
  }

  /**
   * For everything that changes a meeting. It is for members of the calendar,
   * and for others who may write to the drive. Whoever may only read it looks.
   */
  private async loadRoom(
    request: Context,
    args: { roomId: string; actorId?: string | null },
    needsCalendar: boolean | ((caller: string) => boolean) = true,
  ): Promise<LoadedRoom> {
    const { roomId, room, caller } = await this.readRoom(request, args);
    const driveId =
      (await this.drivesOf(request.clients.read, roomId))[0] ?? "";
    const wantsCalendar =
      typeof needsCalendar === "function"
        ? needsCalendar(caller)
        : needsCalendar;
    const reader = `${driveId} ${caller}`;
    if (
      !wantsCalendar &&
      !this.onlyReaders.has(reader) &&
      (await this.mayWrite(request, roomId))
    ) {
      const actor = findById(room.members, caller)?.id ?? caller;
      return {
        roomId,
        driveId,
        room,
        actor,
        calendar: null,
        member: null,
        isHost: sameId(room.hostId, actor),
      };
    }
    // The drive's own calendar decides who is an admin here. The room names a
    // calendar too, but whoever writes to the room chooses that one.
    const calendar = driveId
      ? await this.findCalendar(request.clients.read, driveId)
      : null;
    const member = calendar ? findMember(calendar.state.global, caller) : null;
    if (member) {
      if (!wantsCalendar) this.onlyReaders.add(reader);
    } else {
      this.onlyReaders.delete(reader);
      if (!(await this.mayWrite(request, roomId))) {
        throw notAMember(
          "This meeting is for members of the calendar. Ask one of its owners or admins to add you.",
        );
      }
    }
    const actor = member?.id ?? caller;
    const isHost =
      sameId(room.hostId, actor) ||
      member?.role === "OWNER" ||
      member?.role === "ADMIN";
    return { roomId, driveId, room, actor, calendar, member, isHost };
  }

  private meetingOf(loaded: LoadedRoom): Meeting {
    const { roomId, driveId, room, calendar, member } = loaded;
    return {
      ...{ roomId, driveId, room, member },
      calendar: calendar && {
        id: calendar.header.id,
        state: calendar.state.global,
      },
    };
  }

  /** What guests said to an event's invitation. Only members learn of it. */
  private async guestAnswers(
    request: Context,
    args: { roomId: string; actorId?: string | null },
  ) {
    const { roomId, caller } = await this.readRoom(request, args);
    const { read } = request.clients;
    const [holder] = await this.drivesOf(read, roomId);
    if (!holder) return [];
    const driveId = await this.driveId(request, holder, false);
    const calendar = await this.findCalendar(read, driveId);
    if (!calendar || !findMember(calendar.state.global, caller)) return [];
    return this.team.answers({
      ...{ roomId, driveId },
      calendar: { id: calendar.header.id, state: calendar.state.global },
    });
  }

  /** A room as the app gets it. Only members learn of the guests. */
  private async roomFor(
    request: Context,
    actor: string,
    roomId: string,
    room: RoomState,
    identities: readonly string[] | null = null,
    isNews = false,
  ) {
    const dto = roomDto(
      roomId,
      room,
      identities
        ? room.members.filter(({ id }) =>
            identities.some((identity) => isPerson(identity, roomId, id)),
          )
        : room.members,
    );
    const [guests, lines] = await Promise.all([
      this.team.guestsIn(roomId, identities),
      this.team.chatIn(roomId),
    ]);
    if (isNews) this.team.tellGuests(roomId, guests);
    if (guests.length === 0 && lines.length === 0)
      return { ...dto, guests: [] };
    const { read } = request.clients;
    const [driveId] = await this.drivesOf(read, roomId);
    const calendar = driveId ? await this.findCalendar(read, driveId) : null;
    const members = calendar?.state.global.members ?? [];
    const isMember = findById(members, actor) !== null;
    // Others see what guests say and do while they are in the call with them.
    if (!isMember && !findById(room.members, actor))
      return { ...dto, guests: [] };
    const mixed = {
      ...dto,
      chat: [
        ...dto.chat,
        ...lines.map((line) => ({
          id: line.id,
          authorId: line.visit_id,
          // Up to 1.0.10 a page has only the name to tell them by.
          authorName: guestName(line.name),
          text: line.text,
          at: line.at,
        })),
      ].sort(byTime),
      raisedHands: [
        ...dto.raisedHands,
        ...guests
          .filter(({ state, hand }) => state === "IN" && hand)
          .map(({ id }) => id),
      ],
    };
    if (!isMember) return { ...mixed, guests: [] };
    const invited = await this.team.invitedOf(guests);
    const names = [...members, ...room.members].map(({ name }) => name);
    return {
      ...mixed,
      guests: guests.map((guest) =>
        this.team.guestDto(guest, names, invited.get(guest.id)),
      ),
    };
  }

  private async writeRoom(
    request: Context,
    loaded: Pick<LoadedRoom, "roomId" | "driveId" | "actor">,
    actions: Actions,
  ) {
    await this.execute(request, loaded.roomId, actions);
    publish({
      kind: "ROOM_UPDATED",
      driveId: loaded.driveId,
      roomId: loaded.roomId,
      at: nowIso(),
    });
    const updated = await request.clients.read.get(loaded.roomId);
    if (!MeetingRoom.utils.isDocumentOfType(updated))
      throw badInput("That is not a meeting.");
    return this.roomFor(
      request,
      loaded.actor,
      loaded.roomId,
      updated.state.global,
      null,
      true,
    );
  }

  private assertHost(loaded: LoadedRoom): void {
    if (!loaded.isHost) throw new ForbiddenError("to control this meeting");
  }

  /** Members by id, everyone else by email. Known addresses resolve to the member. */
  private attendees(
    loaded: LoadedCalendar,
    memberIds: readonly string[],
    emails: readonly string[],
    before: CalendarState["events"][number]["attendees"],
  ): Attendee[] {
    const responseOf = (id: string) =>
      before.find((attendee) => sameId(attendee.id, id))?.response ?? null;
    const list: Attendee[] = [];
    const addMember = (member: CalendarState["members"][number]) => {
      if (list.some((attendee) => attendee.id === member.id)) return;
      list.push({
        id: member.id,
        name: member.name,
        email: member.email ?? null,
        response: responseOf(member.id),
      });
    };
    for (const id of memberIds) {
      const member = findMember(loaded.state, id);
      if (member) addMember(member);
    }
    for (const raw of emails) {
      const email = raw.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw badInput(`"${raw}" is not an email address.`);
      }
      const member = loaded.state.members.find((item) => item.email === email);
      if (member) addMember(member);
      else {
        const id = `mailto:${email}`;
        list.push({ id, name: email, email, response: responseOf(id) });
      }
    }
    return list;
  }

  static override getSchema(
    schema: SchemaBuilder<CalendarApiSubgraph>,
  ): readonly SubgraphSchemaEntry<CalendarApiSubgraph>[] {
    const drive = {
      driveId: ph.String({ required: true }),
      actorId: ph.String(),
    };
    const driveItem = { ...drive, id: ph.String({ required: true }) };
    const room = {
      roomId: ph.String({ required: true }),
      actorId: ph.String(),
    };
    const calendarType = ph.ref(CalendarSnapshot, { required: true });
    const roomType = ph.ref(CalendarRoom, { required: true });
    const answersType = ph.list(
      ph.ref(CalendarGuestAnswer, { required: true }),
      { required: true },
    );
    const eventFields = {
      description: ph.String(),
      location: ph.String(),
      timezone: ph.String(),
      conference: ph.String(),
      conferenceUrl: ph.String(),
      color: ph.String(),
      recurrence: ph.String(),
      recurrenceUntil: ph.String(),
      reminderMinutes: ph.Int(),
      attendeeIds: ph.list(ph.String({ required: true })),
      guestEmails: ph.list(ph.String({ required: true })),
      allowOverlap: ph.Boolean(),
    };

    return [
      schema.query("calendarFeatures", {
        description:
          "What this Switchboard offers: live calls, and whether it checks identity.",
        type: ph.ref(CalendarFeatures, { required: true }),
        resolve: ({ subgraph }) => {
          const config = liveKitConfig();
          return {
            live: config.enabled,
            liveKitUrl: config.url,
            checksIdentity: subgraph.checksIdentity(),
          };
        },
      }),
      schema.query("calendarGet", {
        description:
          "Reads a drive's calendar with its events, members and working hours.",
        args: { driveId: ph.String({ required: true }) },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const driveId = await subgraph.driveId(request, args.driveId, false);
          const calendar = await subgraph.findCalendar(
            request.clients.read,
            driveId,
          );
          if (!calendar) {
            throw new GraphQLError("This drive has no calendar yet.", {
              extensions: { code: "CALENDAR_NOT_FOUND" },
            });
          }
          return snapshot(driveId, calendar.header.id, calendar.state.global);
        },
      }),
      schema.mutation("calendarSetUp", {
        description:
          "Creates the drive's calendar with the caller as its owner. Returns the calendar unchanged when there is one.",
        args: {
          ...drive,
          name: ph.String(),
          timezone: ph.String(),
          yourName: ph.String(),
          email: ph.String(),
        },
        type: calendarType,
        resolve: ({ args, request, subgraph }) => subgraph.setUp(request, args),
      }),
      schema.mutation("calendarJoin", {
        description:
          "Adds the caller to the calendar as a member. Needs write access to the drive; everybody else is added by an owner or admin.",
        args: {
          ...drive,
          yourName: ph.String({ required: true }),
          email: ph.String(),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          if (loaded.member)
            return snapshot(loaded.driveId, loaded.calendarId, loaded.state);
          // Being let to look at a calendar isn't being let to change it.
          if (!(await subgraph.mayWrite(request, loaded.driveId))) {
            throw notAMember(
              "You can look at this calendar, but not join it yourself. Ask one of its owners or admins to add you in Settings.",
            );
          }
          return subgraph.writeCalendar(request, loaded, [
            Calendar.actions.addMember({
              id: storedId(loaded.actor),
              name: args.yourName,
              email: args.email ?? null,
              role: "MEMBER",
              joinedAt: nowIso(),
            }),
          ]);
        },
      }),
      schema.mutation("calendarUpdateProfile", {
        description:
          "Changes the caller's own name and email in this calendar.",
        args: {
          ...drive,
          name: ph.String({ required: true }),
          email: ph.String(),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          if (!loaded.member) {
            throw notAMember("You aren't a member of this calendar.");
          }
          return subgraph.writeCalendar(request, loaded, [
            Calendar.actions.updateMember({
              id: loaded.member.id,
              name: args.name,
              ...(args.email === undefined ? {} : { email: args.email }),
            }),
          ]);
        },
      }),
      schema.mutation("calendarSetSettings", {
        args: {
          ...drive,
          name: ph.String({ required: true }),
          description: ph.String(),
          timezone: ph.String({ required: true }),
          defaultDurationMinutes: ph.Int({ required: true }),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "manageSettings");
          return subgraph.writeCalendar(request, loaded, [
            Calendar.actions.setCalendar({
              name: args.name,
              description: args.description ?? null,
              timezone: args.timezone,
              defaultDurationMinutes: args.defaultDurationMinutes,
            }),
          ]);
        },
      }),
      schema.mutation("calendarSetWorkingHours", {
        description:
          "Replaces the working hours with one time range on the given weekdays.",
        args: {
          ...drive,
          weekdays: ph.list(ph.String({ required: true }), { required: true }),
          startMinutes: ph.Int({ required: true }),
          endMinutes: ph.Int({ required: true }),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "manageSettings");
          const stamp = Date.now().toString(36);
          return subgraph.writeCalendar(request, loaded, [
            ...loaded.state.availability
              .filter((rule) => rule.kind === "WORK")
              .map((rule) =>
                Calendar.actions.removeAvailability({ id: rule.id }),
              ),
            ...[...new Set(args.weekdays)].map((weekday) =>
              Calendar.actions.addAvailability({
                id: `work-${weekday.toLowerCase()}-${stamp}`,
                weekday: oneOf(weekday, WEEKDAYS, "weekday"),
                startMinutes: args.startMinutes,
                endMinutes: args.endMinutes,
                kind: "WORK",
              }),
            ),
          ]);
        },
      }),
      schema.mutation("calendarSetMemberRole", {
        args: {
          ...drive,
          memberId: ph.String({ required: true }),
          role: ph.String({ required: true }),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "manageMembers");
          const role = oneOf(args.role, ROLES, "role");
          const target = findMember(loaded.state, args.memberId);
          if (
            loaded.member.role !== "OWNER" &&
            (role === "OWNER" || target?.role === "OWNER")
          ) {
            throw new ForbiddenError("to change who owns this calendar");
          }
          return subgraph.writeCalendar(request, loaded, [
            Calendar.actions.setMemberRole({
              id: target?.id ?? args.memberId,
              role,
            }),
          ]);
        },
      }),
      schema.mutation("calendarAddMember", {
        description:
          "Adds somebody by wallet address, and gives them access to the drive when the caller may do that.",
        args: {
          ...drive,
          address: ph.String({ required: true }),
          name: ph.String({ required: true }),
          role: ph.String(),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "manageMembers");
          const role = oneOf(args.role ?? "MEMBER", ROLES, "role");
          if (role === "OWNER" && loaded.member.role !== "OWNER") {
            throw new ForbiddenError("to add an owner to this calendar");
          }
          const address = args.address.trim();
          if (!isWallet(address)) {
            throw badInput(
              "A wallet address is 0x and then 40 letters and digits.",
            );
          }
          const access = await subgraph.driveAccess(request, loaded);
          const existing = findMember(loaded.state, address);
          if (existing) {
            // Somebody who couldn't give access may have added them before.
            const given = await giveAccess(access, existing.id);
            if (given !== "GIVEN")
              throw badInput(`${existing.name} is already a member.`);
            return snapshot(
              loaded.driveId,
              loaded.calendarId,
              loaded.state,
              given,
            );
          }
          const id = storedId(address);
          const saved = await subgraph.writeCalendar(request, loaded, [
            Calendar.actions.addMember({
              id,
              name: args.name,
              role,
              joinedAt: nowIso(),
            }),
          ]);
          // The member comes first, so a rejected one gets no access.
          return { ...saved, access: await giveAccess(access, id) };
        },
      }),
      schema.mutation("calendarRemoveMember", {
        description:
          "Removes a member, and takes back their access to the drive when the caller may do that.",
        args: { ...drive, memberId: ph.String({ required: true }) },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "manageMembers");
          const target = findMember(loaded.state, args.memberId);
          if (!target) throw badInput("This person isn't a member any more.");
          if (target.id === loaded.member.id)
            throw badInput("You can't remove yourself.");
          if (loaded.member.role !== "OWNER" && target.role === "OWNER") {
            throw new ForbiddenError("to remove an owner of this calendar");
          }
          // The same person listed twice loses the entry and keeps the access.
          const listedTwice = loaded.state.members.some(
            (member) => member !== target && sameId(member.id, target.id),
          );
          // The access goes first: if that fails, they are still on the list to try again.
          const access = listedTwice
            ? null
            : await takeAccess(
                await subgraph.driveAccess(request, loaded),
                target.id,
              );
          const saved = await subgraph.writeCalendar(request, loaded, [
            Calendar.actions.removeMember({ id: target.id }),
          ]);
          if (!listedTwice) {
            await subgraph.calls.check({
              driveId: loaded.driveId,
              id: target.id,
            });
          }
          return { ...saved, access };
        },
      }),
      schema.mutation("calendarCreateEvent", {
        description:
          "Creates an event. Its conference is ROOM (its own meeting room, the default), LINK (conferenceUrl) or NONE. The caller attends it, unless attends is false: then only the people who are named are invited.",
        args: {
          ...driveItem,
          ...eventFields,
          attends: ph.Boolean(),
          title: ph.String({ required: true }),
          startAt: ph.String({ required: true }),
          endAt: ph.String({ required: true }),
          allDay: ph.Boolean({ required: true }),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "createEvent");
          const conference = oneOf(
            args.conference ?? "ROOM",
            CONFERENCES,
            "conference",
          );
          // Whoever creates an event attends it, unless they do it for others.
          const creator =
            args.attends === false
              ? []
              : [
                  {
                    id: loaded.actor,
                    name: "",
                    email: null,
                    response: "YES" as const,
                  },
                ];
          const attendees = subgraph.attendees(
            loaded,
            [
              ...new Set([
                ...creator.map(({ id }) => id),
                ...(args.attendeeIds ?? []),
              ]),
            ],
            args.guestEmails ?? [],
            creator,
          );
          const at = nowIso();
          const event = {
            id: args.id,
            title: args.title,
            description: args.description ?? null,
            location: args.location ?? null,
            startAt: iso(args.startAt, "startAt"),
            endAt: iso(args.endAt, "endAt"),
            allDay: args.allDay,
            timezone: args.timezone ?? loaded.state.timezone,
            createdBy: loaded.actor,
            conference,
            conferenceUrl: args.conferenceUrl ?? null,
            color: args.color ?? null,
            attendees,
            recurrence: args.recurrence
              ? oneOf(args.recurrence, RECURRENCES, "recurrence")
              : null,
            recurrenceUntil: args.recurrenceUntil
              ? iso(args.recurrenceUntil, "recurrenceUntil")
              : null,
            updatedAt: at,
            allowOverlap: args.allowOverlap ?? true,
          };
          const actions: Actions = [
            Calendar.actions.createEvent(event),
            ...(args.reminderMinutes == null
              ? []
              : [
                  Calendar.actions.setReminder({
                    eventId: args.id,
                    minutesBefore: args.reminderMinutes,
                    updatedAt: at,
                  }),
                ]),
          ];
          if (conference !== "ROOM") {
            return subgraph.writeCalendar(
              request,
              loaded,
              actions,
              "EVENT_CREATED",
            );
          }
          // The room comes second, so a rejected event leaves no room behind.
          await subgraph.execute(request, loaded.calendarId, actions);
          try {
            return await subgraph.attachRoom(
              request,
              loaded,
              args.id,
              args.title,
              loaded.actor,
              "EVENT_CREATED",
            );
          } catch (error) {
            // The event is already saved; tell subscribers before failing.
            publish({
              kind: "EVENT_CREATED",
              driveId: loaded.driveId,
              calendarId: loaded.calendarId,
              at: nowIso(),
            });
            throw error;
          }
        },
      }),
      schema.mutation("calendarUpdateEvent", {
        description:
          "Changes the fields that are given. A field that is null is cleared.",
        args: {
          ...driveItem,
          ...eventFields,
          title: ph.String(),
          startAt: ph.String(),
          endAt: ph.String(),
          allDay: ph.Boolean(),
        },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          const event = subgraph.eventOf(loaded, args.id);
          assertCanEditEvent(loaded.member, event);
          const changesGuests =
            args.attendeeIds !== undefined || args.guestEmails !== undefined;
          const conference =
            args.conference == null
              ? undefined
              : oneOf(args.conference, CONFERENCES, "conference");
          const at = nowIso();
          const actions: Actions = [
            Calendar.actions.updateEvent({
              id: args.id,
              ...(args.title == null ? {} : { title: args.title }),
              ...(args.description === undefined
                ? {}
                : { description: args.description }),
              ...(args.location === undefined
                ? {}
                : { location: args.location }),
              ...(args.startAt == null
                ? {}
                : { startAt: iso(args.startAt, "startAt") }),
              ...(args.endAt == null
                ? {}
                : { endAt: iso(args.endAt, "endAt") }),
              ...(args.allDay == null ? {} : { allDay: args.allDay }),
              ...(args.timezone == null ? {} : { timezone: args.timezone }),
              ...(conference === undefined ? {} : { conference }),
              ...(args.conferenceUrl === undefined
                ? {}
                : { conferenceUrl: args.conferenceUrl }),
              ...(args.color === undefined ? {} : { color: args.color }),
              ...(args.recurrence === undefined
                ? {}
                : {
                    recurrence: args.recurrence
                      ? oneOf(args.recurrence, RECURRENCES, "recurrence")
                      : null,
                  }),
              ...(args.recurrenceUntil === undefined
                ? {}
                : {
                    recurrenceUntil: args.recurrenceUntil
                      ? iso(args.recurrenceUntil, "recurrenceUntil")
                      : null,
                  }),
              ...(changesGuests
                ? {
                    attendees: subgraph.attendees(
                      loaded,
                      args.attendeeIds ?? [],
                      args.guestEmails ?? [],
                      event.attendees,
                    ),
                  }
                : {}),
              updatedAt: at,
              allowOverlap: args.allowOverlap ?? true,
            }),
            ...(args.reminderMinutes === undefined
              ? []
              : [
                  Calendar.actions.setReminder({
                    eventId: args.id,
                    minutesBefore: args.reminderMinutes,
                    updatedAt: at,
                  }),
                ]),
          ];
          if ((conference ?? event.conference) !== "ROOM" || event.roomId) {
            return subgraph.writeCalendar(
              request,
              loaded,
              actions,
              "EVENT_UPDATED",
            );
          }
          await subgraph.execute(request, loaded.calendarId, actions);
          try {
            return await subgraph.attachRoom(
              request,
              loaded,
              args.id,
              args.title ?? event.title,
              event.createdBy,
              "EVENT_UPDATED",
            );
          } catch (error) {
            publish({
              kind: "EVENT_UPDATED",
              driveId: loaded.driveId,
              calendarId: loaded.calendarId,
              at: nowIso(),
            });
            throw error;
          }
        },
      }),
      schema.mutation("calendarCancelEvent", {
        args: driveItem,
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertCanEditEvent(loaded.member, subgraph.eventOf(loaded, args.id));
          return subgraph.writeCalendar(
            request,
            loaded,
            [
              Calendar.actions.setEventStatus({
                id: args.id,
                status: "CANCELLED",
                updatedAt: nowIso(),
              }),
            ],
            "EVENT_STATUS",
          );
        },
      }),
      schema.mutation("calendarRemoveEvent", {
        args: driveItem,
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertCanEditEvent(loaded.member, subgraph.eventOf(loaded, args.id));
          return subgraph.writeCalendar(
            request,
            loaded,
            [Calendar.actions.removeEvent({ id: args.id })],
            "EVENT_STATUS",
          );
        },
      }),
      schema.mutation("calendarRsvp", {
        description: "Answers an invitation with YES, NO or MAYBE.",
        args: { ...driveItem, response: ph.String({ required: true }) },
        type: calendarType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "rsvp");
          return subgraph.writeCalendar(
            request,
            loaded,
            [
              Calendar.actions.rsvp({
                id: args.id,
                attendeeId: loaded.actor,
                response: oneOf(args.response, RESPONSES, "response"),
                updatedAt: nowIso(),
              }),
            ],
            "EVENT_UPDATED",
          );
        },
      }),
      schema.mutation("calendarStartInstantRoom", {
        description: "Creates a meeting room right now, without an event.",
        args: { ...drive, title: ph.String() },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadCalendar(request, args);
          assertMemberAction(loaded.member, "createEvent");
          const roomId = await subgraph.createRoom(request, loaded, {
            title: args.title?.trim() || `${loaded.member.name}'s meeting`,
            eventId: null,
            hostId: loaded.actor,
          });
          const created = await request.clients.read.get(roomId);
          if (!MeetingRoom.utils.isDocumentOfType(created))
            throw badInput("That is not a meeting.");
          return subgraph.roomFor(
            request,
            loaded.actor,
            roomId,
            created.state.global,
          );
        },
      }),
      schema.query("calendarRoom", {
        description:
          "Reads a meeting room. Its members are the people in the call right now.",
        args: room,
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const { roomId, room, caller } = await subgraph.readRoom(
            request,
            args,
          );
          const identities = await subgraph.callRooms.identities(roomId);
          // After a restart, this is how a running call is found again.
          if (identities && identities.length > 0) subgraph.calls.watch(roomId);
          return subgraph.roomFor(request, caller, roomId, room, identities);
        },
      }),
      schema.query("calendarMayJoin", {
        description:
          "Whether calendarJoinRoom would let the caller in right now. Refuses whoever may not see the meeting.",
        args: room,
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          return isWelcome(loaded) && (!loaded.room.locked || loaded.isHost);
        },
      }),
      schema.mutation("calendarJoinRoom", {
        description:
          "Adds the caller to a room, and starts the room again when it had ended. A locked room refuses newcomers.",
        args: { ...room, name: ph.String({ required: true }) },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          if (!isWelcome(loaded)) {
            throw new ForbiddenError(
              "to join: this meeting is for calendar members only",
            );
          }
          const inside = loaded.room.members.some(
            (item) => item.id === loaded.actor,
          );
          if (inside && !loaded.room.endedAt)
            return subgraph.roomFor(
              request,
              loaded.actor,
              loaded.roomId,
              loaded.room,
            );
          const at = nowIso();
          const unlock = loaded.room.locked && loaded.isHost;
          return subgraph.writeRoom(request, loaded, [
            ...(loaded.room.endedAt
              ? [
                  MeetingRoom.actions.startRoom({
                    startedBy: loaded.actor,
                    startedAt: at,
                  }),
                ]
              : []),
            // The host always gets in, and the room stays locked for the others.
            ...(unlock
              ? [MeetingRoom.actions.updateRoom({ locked: false })]
              : []),
            MeetingRoom.actions.joinRoom({
              id: loaded.actor,
              name: loaded.member?.name ?? (args.name.trim() || "Guest"),
              role: loaded.isHost
                ? "HOST"
                : loaded.member
                  ? "PARTICIPANT"
                  : "GUEST",
              canVideo: true,
              canScreen: true,
              canRecord: false,
              joinedAt: at,
            }),
            ...(unlock
              ? [MeetingRoom.actions.updateRoom({ locked: true })]
              : []),
          ]);
        },
      }),
      schema.mutation("calendarLeaveRoom", {
        args: room,
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          // Whoever is in it may go, also if they may not come in any more.
          const { roomId, room, caller } = await subgraph.readRoom(
            request,
            args,
          );
          const inside = findById(room.members, caller);
          if (!inside) return subgraph.roomFor(request, caller, roomId, room);
          const [driveId = ""] = await subgraph.drivesOf(
            request.clients.read,
            roomId,
          );
          const actor = inside.id;
          return subgraph.writeRoom(request, { roomId, driveId, actor }, [
            MeetingRoom.actions.leaveRoom({ id: inside.id }),
          ]);
        },
      }),
      schema.mutation("calendarRemoveFromRoom", {
        description:
          "Takes somebody out of the call, named by their id or call id, or a guest by theirs. For hosts.",
        args: { ...room, participantId: ph.String({ required: true }) },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          subgraph.assertHost(loaded);
          const { roomId, room, actor } = loaded;
          if (isGuestId(args.participantId)) {
            await subgraph.team.remove(loaded, args.participantId);
            return subgraph.roomFor(request, actor, roomId, room);
          }
          const person = subgraph.personIn(loaded, args.participantId);
          if (!person) {
            // The room has forgotten them, and LiveKit may still have them.
            await subgraph.callRooms.remove(roomId, args.participantId);
            return subgraph.roomFor(request, actor, roomId, room);
          }
          try {
            return await subgraph.writeRoom(request, loaded, [
              MeetingRoom.actions.leaveRoom({ id: person }),
            ]);
          } finally {
            await subgraph.callRooms.remove(roomId, person);
          }
        },
      }),
      schema.mutation("calendarEndRoom", {
        description: "Ends the call for everyone. For hosts.",
        args: room,
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          subgraph.assertHost(loaded);
          const updated = await subgraph.writeRoom(request, loaded, [
            MeetingRoom.actions.endRoom({ endedAt: nowIso() }),
          ]);
          await subgraph.team.end(loaded.roomId).catch((error: unknown) => {
            console.warn("[calendar-api] couldn't send guests away", error);
          });
          await subgraph.callRooms
            .end(loaded.roomId)
            .catch((error: unknown) => {
              console.warn("[calendar-api] a call could not be closed", error);
            });
          return { ...updated, guests: [] };
        },
      }),
      schema.mutation("calendarUpdateRoomSettings", {
        description:
          "Locks the room, or opens it to people outside the calendar and to guests with a link. For hosts.",
        args: { ...room, locked: ph.Boolean(), allowGuests: ph.Boolean() },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          subgraph.assertHost(loaded);
          const updated = await subgraph.writeRoom(request, loaded, [
            MeetingRoom.actions.updateRoom({
              ...(args.locked == null ? {} : { locked: args.locked }),
              ...(args.allowGuests == null
                ? {}
                : { allowGuests: args.allowGuests }),
            }),
          ]);
          if (args.allowGuests !== false) return updated;
          await subgraph.team.shut(loaded);
          return { ...updated, guests: [] };
        },
      }),
      schema.query("calendarGuestLink", {
        description:
          "The link that lets people without an account ask to join this meeting, or null when there is none that works. For members who may create events.",
        args: room,
        type: ph.ref(CalendarGuestLink),
        resolve: async ({ args, request, subgraph }) =>
          subgraph.team.link(
            subgraph.meetingOf(await subgraph.loadRoom(request, args)),
          ),
      }),
      schema.mutation("calendarMakeGuestLink", {
        description:
          "Makes the meeting's guest link, or gives the one it has. For members who may create events.",
        args: room,
        type: ph.ref(CalendarGuestLink, { required: true }),
        resolve: async ({ args, request, subgraph }) =>
          subgraph.team.makeLink(
            subgraph.meetingOf(await subgraph.loadRoom(request, args)),
          ),
      }),
      schema.mutation("calendarStopGuestLink", {
        description:
          "Ends the meeting's guest link, and puts out who came by it. For members who may create events.",
        args: room,
        type: ph.Boolean({ required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          await subgraph.team.stopLink(subgraph.meetingOf(loaded));
          return true;
        },
      }),
      schema.query("calendarGuestAnswers", {
        description:
          "What people with the guest link said to the invitation. For members, and empty for everybody else.",
        args: room,
        type: answersType,
        resolve: ({ args, request, subgraph }) =>
          subgraph.guestAnswers(request, args),
      }),
      schema.mutation("calendarRemoveGuestAnswer", {
        description:
          "Takes one answer off the invitation and gives those that are left. For whoever may edit the event.",
        args: { ...room, answerId: ph.String({ required: true }) },
        type: answersType,
        resolve: async ({ args, request, subgraph }) =>
          subgraph.team.removeAnswer(
            subgraph.meetingOf(await subgraph.loadRoom(request, args)),
            args.answerId,
          ),
      }),
      schema.mutation("calendarAnswerGuest", {
        description:
          "Lets a waiting guest in, or refuses them until the call ends. For members who are in the call.",
        args: {
          ...room,
          guestId: ph.String({ required: true }),
          letIn: ph.Boolean({ required: true }),
        },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args);
          const { roomId, room, member } = loaded;
          if (!member)
            throw notAMember("Only members of the calendar let guests in.");
          const { id } = subgraph.participantOf(loaded);
          const identities = await subgraph.callRooms.identities(roomId);
          if (!identities?.some((one) => isPerson(one, roomId, id)))
            throw notInRoom();
          if (args.letIn && identities.some(isWallet))
            throw badInput(
              "Somebody here joined before the last update. Ask them to reload the page, then let the guest in.",
            );
          await subgraph.team.answer(
            loaded,
            args.guestId,
            args.letIn,
            id,
            identities,
          );
          return subgraph.roomFor(request, id, roomId, room, identities);
        },
      }),
      schema.mutation("calendarSendRoomChat", {
        args: { ...room, text: ph.String({ required: true }) },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(request, args, false);
          const author = subgraph.participantOf(loaded);
          return subgraph.writeRoom(request, loaded, [
            MeetingRoom.actions.addChatLine({
              id: crypto.randomUUID(),
              authorId: author.id,
              authorName: author.name,
              text: args.text,
              at: nowIso(),
            }),
          ]);
        },
      }),
      schema.mutation("calendarSetHand", {
        description:
          "Raises or lowers the caller's hand. A host can lower anyone's, also a guest's.",
        args: {
          ...room,
          raised: ph.Boolean({ required: true }),
          participantId: ph.String(),
        },
        type: roomType,
        resolve: async ({ args, request, subgraph }) => {
          const loaded = await subgraph.loadRoom(
            request,
            args,
            (caller) =>
              args.participantId != null && !sameId(args.participantId, caller),
          );
          if (args.participantId != null && isGuestId(args.participantId)) {
            subgraph.assertHost(loaded);
            if (args.raised)
              throw badInput("You can only raise your own hand.");
            await subgraph.team.lowerHand(loaded, args.participantId);
            return subgraph.roomFor(
              request,
              loaded.actor,
              loaded.roomId,
              loaded.room,
              null,
              true,
            );
          }
          const id =
            args.participantId == null
              ? loaded.actor
              : (subgraph.personIn(loaded, args.participantId) ??
                args.participantId);
          let targetId = id;
          if (!sameId(id, loaded.actor)) {
            subgraph.assertHost(loaded);
            if (args.raised)
              throw badInput("You can only raise your own hand.");
            // The calendar may spell the address in another case than the room.
          } else targetId = subgraph.participantOf(loaded).id;
          return subgraph.writeRoom(request, loaded, [
            args.raised
              ? MeetingRoom.actions.raiseHand({ id: targetId })
              : MeetingRoom.actions.lowerHand({ id: targetId }),
          ]);
        },
      }),
      schema.mutation("calendarVoicePass", {
        description:
          "Signs a short-lived LiveKit pass for somebody in the room. Needs LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET.",
        args: room,
        type: ph.ref(CalendarVoicePass, { required: true }),
        resolve: async ({ args, request, subgraph }) => {
          const { url, apiKey, apiSecret } = liveKitConfig();
          if (!url || !apiKey || !apiSecret) {
            throw new GraphQLError(
              "Video calls aren't set up on this Switchboard.",
              {
                extensions: { code: "LIVE_NOT_CONFIGURED" },
              },
            );
          }
          const loaded = await subgraph.loadRoom(request, args, false);
          const { roomId } = loaded;
          const participant = subgraph.participantOf(loaded);
          const canTalk = participant.canVideo || participant.canScreen;
          const name = await subgraph.team.enter(roomId);
          subgraph.calls.watch(roomId);
          // Somebody whose call began with 1.0.9 is in it by their address, and
          // LiveKit would take this pass for another person's.
          void removeFromCall(name, participant.id);
          return {
            url,
            token: signLiveKitToken({
              apiKey,
              apiSecret,
              identity: callId(roomId, participant.id),
              // LiveKit tells it to guests, too.
              name: memberName(participant.name),
              room: name,
              canPublish: canTalk,
              expiresInSeconds: PASS_SECONDS,
            }),
            roomId,
            canTalk,
            expiresInSeconds: PASS_SECONDS,
          };
        },
      }),
      schema.subscription("calendarEvents", {
        description:
          "Says when a drive's calendar or one of its meeting rooms changed.",
        args: { driveId: ph.String({ required: true }) },
        type: ph.ref(CalendarEventLine, { required: true }),
        subscribe: async ({ args, request, subgraph }) =>
          lines(
            subscribe(await subgraph.driveId(request, args.driveId, false)),
          ),
      }),
    ];
  }

  /** The id of somebody in the room, who is named by it or by their call id. */
  private personIn({ roomId, room }: LoadedRoom, named: string): string | null {
    return (
      findById(room.members, named)?.id ??
      room.members.find(({ id }) => callId(roomId, id) === named)?.id ??
      null
    );
  }

  private participantOf(loaded: LoadedRoom): RoomState["members"][number] {
    const participant = findById(loaded.room.members, loaded.actor);
    if (!participant || loaded.room.endedAt) {
      throw notInRoom();
    }
    return participant;
  }

  /** Gives an event its room, once, and returns the calendar with it. */
  private attachRoom(
    request: Context,
    loaded: LoadedCalendar,
    eventId: string,
    title: string,
    hostId: string,
    kind: CalendarBusKind = "EVENT_UPDATED",
  ) {
    return withLock(`room:${loaded.calendarId}:${eventId}`, async () => {
      const calendar = await request.clients.read.get(loaded.calendarId);
      const current = Calendar.utils.isDocumentOfType(calendar)
        ? calendar.state.global.events.find((event) => event.id === eventId)
        : undefined;
      if (Calendar.utils.isDocumentOfType(calendar) && current?.roomId) {
        // Somebody else attached a room meanwhile; the event is saved all the same.
        publish({
          kind,
          driveId: loaded.driveId,
          calendarId: loaded.calendarId,
          at: nowIso(),
        });
        return snapshot(
          loaded.driveId,
          loaded.calendarId,
          calendar.state.global,
        );
      }
      const roomId = await this.createRoom(request, loaded, {
        title,
        eventId,
        hostId,
      });
      return this.writeCalendar(
        request,
        loaded,
        [
          Calendar.actions.updateEvent({
            id: eventId,
            roomId,
            updatedAt: nowIso(),
            allowOverlap: true,
          }),
        ],
        kind,
      );
    });
  }
}
