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
`;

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

export class CalendarApi {
  private readonly endpoint: string;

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
    } catch {
      throw new CalendarApiError(
        "The calendar server can't be reached.",
        "UNREACHABLE",
      );
    }
    const json = (await response.json().catch(() => null)) as {
      data?: Record<string, T>;
      errors?: Array<{ message: string; extensions?: { code?: string } }>;
    } | null;
    const error = json?.errors?.[0];
    if (error)
      throw new CalendarApiError(error.message, error.extensions?.code);
    const value = json?.data ? Object.values(json.data)[0] : undefined;
    if (!response.ok || value === undefined) {
      throw new CalendarApiError(
        `The calendar server answered ${response.status}.`,
        response.status === 404 ? "UNREACHABLE" : undefined,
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
      `mutation(${declared}){ ${field}(${passed}) { ${selection} } }`,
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

  features(): Promise<CalendarFeatures> {
    return this.call(`query { calendarFeatures { live checksIdentity } }`);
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

  voicePass(roomId: string): Promise<{ url: string; token: string }> {
    return this.mutate("calendarVoicePass", { roomId }, {}, {}, "url token");
  }

  /**
   * Calls `onChange` whenever the calendar or a room changes, and once after
   * each reconnect, for what happened in between. Returns the unsubscribe.
   */
  subscribe(onChange: (change: CalendarChange) => void): () => void {
    let stopped = false;
    let dropped = false;
    let signalStop: () => void = () => undefined;
    const stoppedPromise = new Promise<void>((resolve) => {
      signalStop = resolve;
    });
    let controller: AbortController | undefined;
    const connect = async () => {
      while (!stopped) {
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
          if (dropped) onChange({ kind: "RECONNECTED", roomId: null });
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
                  onChange(parsed.data.calendarEvents);
              } catch {
                // Keepalive or partial frame.
              }
            }
          }
        } catch {
          // Retry a dropped stream after a short pause.
        }
        dropped = true;
        await Promise.race([
          new Promise((resolve) => setTimeout(resolve, 1500)),
          stoppedPromise,
        ]);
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
