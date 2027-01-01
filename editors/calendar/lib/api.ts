/**
 * Browser client of the calendar-api subgraph. Every write goes through
 * GraphQL, so Switchboard checks roles and creates meeting rooms in one place.
 */
import {
  ambientRenownTokenProvider,
  useDefaultDrivesUrl,
  useSwitchboardUrl,
} from "@powerhousedao/reactor-browser";
import { useMemo } from "react";
import type { Recurrence } from "../../../lib/recurrence.js";
import type { CalendarRole } from "../../../lib/schedule.js";

export type { Recurrence, CalendarRole };
export type Response = "YES" | "NO" | "MAYBE";
export type Conference = "ROOM" | "LINK" | "NONE";
export type Weekday =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY"
  | "SUNDAY";

export type CalendarMember = {
  id: string;
  name: string;
  role: CalendarRole;
  email: string | null;
};

export type CalendarAttendee = {
  id: string;
  name: string;
  email: string | null;
  response: Response | null;
};

export type CalendarEvent = {
  id: string;
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  status: "PLANNED" | "CANCELLED";
  createdBy: string;
  conference: Conference;
  conferenceUrl: string | null;
  roomId: string | null;
  color: string | null;
  attendees: CalendarAttendee[];
  reminders: Array<{ id: string; minutesBefore: number }>;
  recurrence: Recurrence | null;
  recurrenceUntil: string | null;
  updatedAt: string;
  /** Only in the browser: it belongs to the person's own private calendar. */
  isPrivate?: true;
};

/** What adding or removing a member did to their access to the drive. */
export type MemberAccess =
  | "OPEN"
  | "HAD"
  | "GIVEN"
  | "NEEDS_ACCESS"
  | "TAKEN"
  | "KEEPS_ACCESS"
  | "MANAGES_DRIVE";

export type CalendarSnapshot = {
  driveId: string;
  calendarId: string;
  name: string;
  description: string | null;
  timezone: string;
  defaultDurationMinutes: number;
  members: CalendarMember[];
  availability: Array<{
    id: string;
    weekday: Weekday;
    startMinutes: number;
    endMinutes: number;
    kind: "WORK" | "BUSY" | "FREE";
  }>;
  events: CalendarEvent[];
  /** Only on the answer to adding or removing a member. */
  access?: MemberAccess | null;
};

export type CalendarFeatures = { live: boolean; checksIdentity: boolean };

/** Somebody without an account, who came with the guest link. */
export type RoomGuest = {
  /** What LiveKit calls them, too. */
  id: string;
  name: string;
  state: "WAITING" | "IN";
  /** Somebody from the team has a name like this. */
  sameName: boolean;
  /** What they said to the invitation, proved by their browser. */
  answer?: Response | null;
  /** The name they said it with, where that is another one. */
  answeredAs?: string | null;
};

/** What somebody with the guest link said to the invitation of an event. */
export type GuestAnswer = {
  id: string;
  name: string;
  answer: Response;
  sameName: boolean;
  /** The event had another time then. */
  isOld: boolean;
};

export type GuestLink = {
  url: string;
  madeBy: string;
  madeByName: string;
};

export type CalendarRoom = {
  id: string;
  title: string;
  eventId: string | null;
  hostId: string | null;
  startedAt: string | null;
  endedAt: string | null;
  locked: boolean;
  allowGuests: boolean;
  live: boolean;
  members: Array<{ id: string; name: string; role: string }>;
  chat: Array<{
    id: string;
    authorId: string;
    authorName: string;
    text: string;
    at: string;
  }>;
  raisedHands: string[];
  /** What LiveKit calls the people of this meeting, and who they are. */
  callIds: Array<{ callId: string; id: string }>;
  /** Those who wait and those in the call. Empty for whoever isn't a member. */
  guests: RoomGuest[];
};

export type CalendarChange = { kind: string; roomId: string | null };

export type EventInput = {
  title: string;
  description: string | null;
  location: string | null;
  startAt: string;
  endAt: string;
  allDay: boolean;
  timezone: string;
  conference: Conference;
  conferenceUrl: string | null;
  color: string | null;
  recurrence: Recurrence | null;
  recurrenceUntil: string | null;
  reminderMinutes: number | null;
  attendeeIds: string[];
  guestEmails: string[];
  /** Only for a private event. A shared one gets its room from the server. */
  roomId?: string | null;
};

const SNAPSHOT = `
  driveId calendarId name description timezone defaultDurationMinutes
  members { id name role email }
  availability { id weekday startMinutes endMinutes kind }
  events {
    id title description location startAt endAt allDay timezone status createdBy
    conference conferenceUrl roomId color recurrence recurrenceUntil updatedAt
    attendees { id name email response }
    reminders { id minutesBefore }
  }
`;

const ROOM = `
  id title eventId hostId startedAt endedAt locked allowGuests live
  members { id name role }
  chat { id authorId authorName text at }
  raisedHands
  callIds { callId id }
  guests { id name state sameName answer answeredAs }
`;

const GUEST_LINK = "path madeBy madeByName";
const GUEST_ANSWER = "id name answer sameName isOld";

const EVENT_VARIABLES = {
  title: "String",
  description: "String",
  location: "String",
  startAt: "String",
  endAt: "String",
  allDay: "Boolean",
  timezone: "String",
  conference: "String",
  conferenceUrl: "String",
  color: "String",
  recurrence: "String",
  recurrenceUntil: "String",
  reminderMinutes: "Int",
  attendeeIds: "[String!]",
  guestEmails: "[String!]",
} as const;

export class CalendarApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

async function headers(
  extra: Record<string, string> = {},
): Promise<Record<string, string>> {
  const token = await ambientRenownTokenProvider().catch(() => undefined);
  return {
    "content-type": "application/json",
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

/**
 * "Forbidden: insufficient permissions to change this event" reads better as
 * "You don't have permission to change this event." The server keeps its own
 * words, because the bots of Power Chat look for them.
 */
export function refusalOf(message: string): string {
  const why = /^Forbidden: insufficient permissions (.+?)\.?$/i.exec(message);
  if (!why || /document/.test(why[1])) return message;
  return why[1] === "until you sign in"
    ? "Please sign in again."
    : `You don't have permission ${why[1]}.`;
}

/** The Switchboard's GraphQL URL, such as https://switchboard.example.com/graphql. */
export function useGraphqlBase(): string | null {
  const switchboardUrl = useSwitchboardUrl();
  const drivesUrl = useDefaultDrivesUrl();
  return useMemo(() => {
    let override: string | null = null;
    try {
      override = localStorage.getItem("calendar:graphql");
    } catch {
      // Storage is blocked; the configured URLs still work.
    }
    if (override) return override.replace(/\/$/, "");
    for (const candidate of [switchboardUrl, drivesUrl]) {
      if (candidate && URL.canParse(candidate))
        return `${new URL(candidate).origin}/graphql`;
    }
    return null;
  }, [switchboardUrl, drivesUrl]);
}

type Variables = Record<string, unknown>;
type GuestLinkAnswer = Omit<GuestLink, "url"> & { path: string };

const SSE_RETRY_MIN_MS = 1_500;
const SSE_RETRY_MAX_MS = 30_000;

/** Waits this long, or until the reader comes back to the tab. */
function pause(ms: number, stopped: Promise<void>): Promise<void> {
  return new Promise<void>((resolve) => {
    const page = typeof document === "undefined" ? undefined : document;
    const done = () => {
      clearTimeout(timer);
      page?.removeEventListener("visibilitychange", onChange);
      resolve();
    };
    const onChange = () => {
      if (!page?.hidden) done();
    };
    const timer = setTimeout(done, ms);
    page?.addEventListener("visibilitychange", onChange);
    void stopped.then(done);
  });
}

export class CalendarApi {
  private readonly endpoint: string;
  private cachedFeatures: Promise<CalendarFeatures> | null = null;
  private readonly listeners = new Set<(change: CalendarChange) => void>();
  private stopStream: (() => void) | null = null;

  constructor(
    graphqlBase: string,
    readonly driveId: string,
    readonly actorId: string,
  ) {
    this.endpoint = `${graphqlBase}/calendar-api`;
  }

  private async call<T>(
    query: string,
    variables: Variables = {},
    keepalive = false,
  ): Promise<T> {
    let response: globalThis.Response;
    try {
      response = await fetch(this.endpoint, {
        method: "POST",
        headers: await headers(),
        body: JSON.stringify({ query, variables }),
        keepalive,
      });
    } catch (cause) {
      throw new CalendarApiError(
        `Network error: ${String(cause)}`,
        "UNREACHABLE",
      );
    }
    const json = (await response.json().catch(() => null)) as {
      data?: Record<string, T>;
      errors?: Array<{ message: string; extensions?: { code?: string } }>;
    } | null;
    const error = json?.errors?.[0];
    if (error)
      throw new CalendarApiError(
        refusalOf(error.message),
        error.extensions?.code,
      );
    const value = json?.data ? Object.values(json.data)[0] : undefined;
    if (response.status === 404) {
      throw new CalendarApiError(
        "The calendar isn't available here yet. If it stays like this, ask whoever looks after your workspace.",
        "UNREACHABLE",
      );
    }
    if (!response.ok || value === undefined) {
      throw new CalendarApiError(
        `The calendar server answered ${response.status}.`,
      );
    }
    return value;
  }

  /** Runs one mutation. `types` lists its variables, `scope` adds the drive or the room. */
  private mutate<T>(
    field: string,
    scope: { driveId: string } | { roomId: string },
    types: Record<string, string>,
    variables: Variables,
    selection: string,
    keepalive = false,
  ): Promise<T> {
    const all: Record<string, string> = {
      ...("driveId" in scope ? { driveId: "String!" } : { roomId: "String!" }),
      actorId: "String",
      ...types,
    };
    // A variable that isn't sent leaves its field as it is.
    const values: Variables = { ...variables, ...scope, actorId: this.actorId };
    const names = Object.keys(all).filter((name) => values[name] !== undefined);
    const declared = names.map((name) => `$${name}:${all[name]}`).join(",");
    const passed = names.map((name) => `${name}:$${name}`).join(",");
    return this.call(
      `mutation(${declared}){ ${field}(${passed})${selection && ` { ${selection} }`} }`,
      values,
      keepalive,
    );
  }

  private calendar(
    field: string,
    types: Record<string, string> = {},
    variables: Variables = {},
    selection = SNAPSHOT,
  ) {
    return this.mutate<CalendarSnapshot>(
      field,
      { driveId: this.driveId },
      types,
      variables,
      selection,
    );
  }

  private room(
    field: string,
    roomId: string,
    types: Record<string, string> = {},
    variables: Variables = {},
    keepalive = false,
  ) {
    return this.mutate<CalendarRoom>(
      field,
      { roomId },
      types,
      variables,
      ROOM,
      keepalive,
    );
  }

  features(fresh = false): Promise<CalendarFeatures> {
    if (!fresh && this.cachedFeatures) return this.cachedFeatures;
    const pending = this.call<CalendarFeatures>(
      `query { calendarFeatures { live checksIdentity } }`,
    );
    this.cachedFeatures = pending;
    pending.catch(() => {
      if (this.cachedFeatures === pending) this.cachedFeatures = null;
    });
    return pending;
  }

  get(): Promise<CalendarSnapshot> {
    return this.call(
      `query($driveId:String!){ calendarGet(driveId:$driveId){ ${SNAPSHOT} } }`,
      {
        driveId: this.driveId,
      },
    );
  }

  setUp(args: {
    name: string;
    timezone: string;
    yourName: string;
    email?: string;
  }) {
    return this.calendar(
      "calendarSetUp",
      {
        name: "String",
        timezone: "String",
        yourName: "String",
        email: "String",
      },
      args,
    );
  }

  join(args: { yourName: string; email?: string }) {
    return this.calendar(
      "calendarJoin",
      { yourName: "String!", email: "String" },
      args,
    );
  }

  updateProfile(args: { name: string; email: string | null }) {
    return this.calendar(
      "calendarUpdateProfile",
      { name: "String!", email: "String" },
      args,
    );
  }

  setSettings(args: {
    name: string;
    description: string | null;
    timezone: string;
    defaultDurationMinutes: number;
  }) {
    return this.calendar(
      "calendarSetSettings",
      {
        name: "String!",
        description: "String",
        timezone: "String!",
        defaultDurationMinutes: "Int!",
      },
      args,
    );
  }

  setWorkingHours(args: {
    weekdays: Weekday[];
    startMinutes: number;
    endMinutes: number;
  }) {
    return this.calendar(
      "calendarSetWorkingHours",
      { weekdays: "[String!]!", startMinutes: "Int!", endMinutes: "Int!" },
      args,
    );
  }

  setMemberRole(memberId: string, role: CalendarRole) {
    return this.calendar(
      "calendarSetMemberRole",
      { memberId: "String!", role: "String!" },
      { memberId, role },
    );
  }

  addMember(args: { address: string; name: string; role: CalendarRole }) {
    return this.calendar(
      "calendarAddMember",
      { address: "String!", name: "String!", role: "String" },
      args,
      `${SNAPSHOT} access`,
    );
  }

  removeMember(memberId: string) {
    return this.calendar(
      "calendarRemoveMember",
      { memberId: "String!" },
      { memberId },
      `${SNAPSHOT} access`,
    );
  }

  createEvent(id: string, event: EventInput) {
    return this.calendar(
      "calendarCreateEvent",
      {
        ...EVENT_VARIABLES,
        id: "String!",
        title: "String!",
        startAt: "String!",
        endAt: "String!",
        allDay: "Boolean!",
      },
      { ...event, id },
    );
  }

  /** Changes only the fields that are given. */
  updateEvent(id: string, changes: Partial<EventInput>) {
    return this.calendar(
      "calendarUpdateEvent",
      { ...EVENT_VARIABLES, id: "String!" },
      { ...changes, id },
    );
  }

  removeEvent(id: string) {
    return this.calendar("calendarRemoveEvent", { id: "String!" }, { id });
  }

  rsvp(id: string, response: Response) {
    return this.calendar(
      "calendarRsvp",
      { id: "String!", response: "String!" },
      { id, response },
    );
  }

  startInstantRoom() {
    return this.mutate<CalendarRoom>(
      "calendarStartInstantRoom",
      { driveId: this.driveId },
      {},
      {},
      ROOM,
    );
  }

  getRoom(roomId: string): Promise<CalendarRoom> {
    return this.call(
      `query($roomId:String!,$actorId:String){ calendarRoom(roomId:$roomId,actorId:$actorId){ ${ROOM} } }`,
      { roomId, actorId: this.actorId },
    );
  }

  /** Whether `joinRoom` would work. Throws for whoever may not see the meeting. */
  mayJoin(roomId: string): Promise<boolean> {
    return this.call(
      `query($roomId:String!,$actorId:String){ calendarMayJoin(roomId:$roomId,actorId:$actorId) }`,
      { roomId, actorId: this.actorId },
    );
  }

  joinRoom(roomId: string, name: string) {
    return this.room("calendarJoinRoom", roomId, { name: "String!" }, { name });
  }

  /** `closing` lets the request outlive the page, for a tab that is being closed. */
  leaveRoom(roomId: string, closing = false) {
    return this.room("calendarLeaveRoom", roomId, {}, {}, closing);
  }

  endRoom(roomId: string) {
    return this.room("calendarEndRoom", roomId);
  }

  removeFromRoom(roomId: string, participantId: string) {
    return this.room(
      "calendarRemoveFromRoom",
      roomId,
      { participantId: "String!" },
      { participantId },
    );
  }

  updateRoom(
    roomId: string,
    changes: { locked?: boolean; allowGuests?: boolean },
  ) {
    return this.room(
      "calendarUpdateRoomSettings",
      roomId,
      { locked: "Boolean", allowGuests: "Boolean" },
      changes,
    );
  }

  sendRoomChat(roomId: string, text: string) {
    return this.room(
      "calendarSendRoomChat",
      roomId,
      { text: "String!" },
      { text },
    );
  }

  setHand(roomId: string, raised: boolean, participantId?: string) {
    return this.room(
      "calendarSetHand",
      roomId,
      { raised: "Boolean!", participantId: "String" },
      { raised, participantId },
    );
  }

  /** Lets somebody in who waits, or refuses them until the call ends. */
  answerGuest(roomId: string, guestId: string, letIn: boolean) {
    return this.room(
      "calendarAnswerGuest",
      roomId,
      { guestId: "String!", letIn: "Boolean!" },
      { guestId, letIn },
    );
  }

  /** The link for people without an account, or null when none works now. */
  async guestLink(roomId: string): Promise<GuestLink | null> {
    const found = await this.call<GuestLinkAnswer | null>(
      `query($roomId:String!,$actorId:String){ calendarGuestLink(roomId:$roomId,actorId:$actorId){ ${GUEST_LINK} } }`,
      { roomId, actorId: this.actorId },
    );
    return found && this.whole(found);
  }

  /** Makes the meeting's guest link, or gives the one it has. */
  async makeGuestLink(roomId: string): Promise<GuestLink> {
    return this.whole(
      await this.mutate<GuestLinkAnswer>(
        "calendarMakeGuestLink",
        { roomId },
        {},
        {},
        GUEST_LINK,
      ),
    );
  }

  stopGuestLink(roomId: string): Promise<boolean> {
    return this.mutate("calendarStopGuestLink", { roomId }, {}, {}, "");
  }

  /** What guests said to the invitation. Empty for whoever is no member. */
  guestAnswers(roomId: string): Promise<GuestAnswer[]> {
    return this.call(
      `query($roomId:String!,$actorId:String){ calendarGuestAnswers(roomId:$roomId,actorId:$actorId){ ${GUEST_ANSWER} } }`,
      { roomId, actorId: this.actorId },
    );
  }

  /** Gives the answers that are left. */
  removeGuestAnswer(roomId: string, answerId: string): Promise<GuestAnswer[]> {
    return this.mutate(
      "calendarRemoveGuestAnswer",
      { roomId },
      { answerId: "String!" },
      { answerId },
      GUEST_ANSWER,
    );
  }

  /** The Switchboard knows its own path, and the browser where it is. */
  private whole({ path, ...rest }: GuestLinkAnswer): GuestLink {
    return { ...rest, url: new URL(path, this.endpoint).href };
  }

  voicePass(roomId: string): Promise<{ url: string; token: string }> {
    return this.mutate("calendarVoicePass", { roomId }, {}, {}, "url token");
  }

  /**
   * Calls `onChange` whenever the calendar or a room changes, and once after
   * each reconnect, for what happened in between. Multiple subscribers on one
   * `CalendarApi` share a single SSE connection. Returns the unsubscribe.
   */
  subscribe(onChange: (change: CalendarChange) => void): () => void {
    this.listeners.add(onChange);
    if (!this.stopStream) this.stopStream = this.openStream();
    return () => {
      this.listeners.delete(onChange);
      if (this.listeners.size === 0) {
        this.stopStream?.();
        this.stopStream = null;
      }
    };
  }

  private emit(change: CalendarChange): void {
    for (const listener of [...this.listeners]) listener(change);
  }

  private openStream(): () => void {
    let stopped = false;
    const isStopped = () => stopped;
    let dropped = false;
    let retryMs = SSE_RETRY_MIN_MS;
    let signalStop: () => void = () => undefined;
    const stoppedPromise = new Promise<void>((resolve) => {
      signalStop = resolve;
    });
    let controller: AbortController | undefined;
    const connect = async () => {
      while (!isStopped()) {
        controller = new AbortController();
        try {
          const response = await fetch(`${this.endpoint}/stream`, {
            method: "POST",
            headers: await headers({ accept: "text/event-stream" }),
            body: JSON.stringify({
              query: `subscription($driveId:String!){ calendarEvents(driveId:$driveId){ kind roomId } }`,
              variables: { driveId: this.driveId },
            }),
            signal: controller.signal,
          });
          if (!response.ok || !response.body)
            throw new Error(String(response.status));
          retryMs = SSE_RETRY_MIN_MS;
          if (dropped) this.emit({ kind: "RECONNECTED", roomId: null });
          dropped = false;
          const reader = response.body
            .pipeThrough(new TextDecoderStream())
            .getReader();
          let buffer = "";
          for (;;) {
            const result = await reader.read();
            if (result.done) break;
            buffer += result.value;
            let boundary = buffer.indexOf("\n\n");
            while (boundary !== -1) {
              const block = buffer.slice(0, boundary);
              buffer = buffer.slice(boundary + 2);
              boundary = buffer.indexOf("\n\n");
              const data = block
                .split("\n")
                .filter((line) => line.startsWith("data:"))
                .map((line) => line.slice(5).trimStart())
                .join("\n");
              if (!data) continue;
              try {
                const parsed = JSON.parse(data) as {
                  data?: { calendarEvents?: CalendarChange };
                };
                if (parsed.data?.calendarEvents)
                  this.emit(parsed.data.calendarEvents);
              } catch {
                // Keepalive or partial frame.
              }
            }
          }
        } catch {
          // Retry a dropped stream, less and less often. A hidden tab does so
          // too: it reminds people of events that others add or move.
        }
        if (isStopped()) break;
        dropped = true;
        const wait = retryMs;
        retryMs = Math.min(retryMs * 2, SSE_RETRY_MAX_MS);
        await pause(wait, stoppedPromise);
      }
    };
    void connect();
    return () => {
      stopped = true;
      signalStop();
      controller?.abort();
    };
  }
}
