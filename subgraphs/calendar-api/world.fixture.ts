/** For tests: a Switchboard with one calendar, its rights, and a LiveKit. */
import { ForbiddenError, type Context } from "@powerhousedao/reactor-api";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { storedId } from "../../lib/address.js";
import { CalendarApiSubgraph } from "./index.js";

const wallet = (digit: string) => storedId(`0x${digit.repeat(40)}`);
/** Owner, admin, member and guest of the calendar. */
export const [OLA, ADA, MEL, GIL] = ["a", "b", "c", "d"].map(wallet);
/** Not in the calendar: one may read the drive, one write to it, one neither. */
export const [REA, WIL, NIL] = ["e", "f", "9"].map(wallet);
const AT = "2027-01-02T10:00:00.000Z";

export type Level = "READ" | "WRITE" | "ADMIN";
const RANK = { READ: 1, WRITE: 2, ADMIN: 3 };

type AnyDocument = ReturnType<
  typeof Calendar.utils.createDocument | typeof MeetingRoom.utils.createDocument
>;

export type RoomAnswer = {
  id: string;
  locked: boolean;
  members: Array<{ id: string }>;
  chat: Array<{ authorId: string; text: string }>;
  raisedHands: string[];
  callIds: Array<{ callId: string; id: string }>;
};

const compiled = compileSubgraph<
  CalendarApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "calendar-api",
  entries: CalendarApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});
export const MUTATIONS = [...compiled.bindings.values()].flatMap((one) =>
  one.kind === "mutation" && "fieldName" in one ? [one.fieldName] : [],
);

/** Knows who is in which room and answers the three calls that we make. */
export function standInLiveKit() {
  const rooms = new Map<string, Set<string>>();
  const asked: string[] = [];
  const state = { isAway: false };
  vi.stubEnv("LIVEKIT_URL", "wss://meet.test");
  vi.stubEnv("LIVEKIT_API_KEY", "key");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (state.isAway) throw new Error("no way there");
    const method = url.split("livekit.RoomService/")[1];
    const { room, identity } = JSON.parse(init.body) as {
      room: string;
      identity?: string;
    };
    asked.push(method);
    const people = rooms.get(room);
    if (method === "ListParticipants")
      return Response.json({
        participants: [...(people ?? [])].map((one) => ({ identity: one })),
      });
    const found =
      method === "DeleteRoom" ? rooms.delete(room) : people?.delete(identity!);
    return found
      ? Response.json({})
      : new Response("not found", { status: 404 });
  });
  return {
    asked,
    state,
    enter: (room: string, ...identities: string[]) => {
      rooms.set(room, new Set([...(rooms.get(room) ?? []), ...identities]));
    },
    leave: (room: string, identity: string) =>
      rooms.get(room)?.delete(identity),
    inside: (room: string) => [...(rooms.get(room) ?? [])],
  };
}

/** What a pass tells LiveKit, and through it everybody in the call. */
export const passOf = (token: string) =>
  JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
  ) as { sub: string; name: string; video: { room: string } };

/** `members` is the right to the drive that the calendar's people have. */
export function setUpWorld(members: Level = "WRITE") {
  const docs = new Map<string, AnyDocument>();
  const change = (id: string, actions: readonly unknown[]) => {
    let document = docs.get(id);
    if (!document) throw new Error(`Missing ${id}`);
    const outcomes = actions.map((action) => {
      document = Calendar.utils.isDocumentOfType(document)
        ? Calendar.reducer(document, action as never)
        : MeetingRoom.reducer(document as never, action as never);
      const error = document.operations.global?.at(-1)?.error;
      return error
        ? { kind: "reducer-error", message: error }
        : { kind: "applied" };
    });
    docs.set(id, document);
    return outcomes;
  };
  const add = (id: string, document: AnyDocument) => {
    document.header.id = id;
    docs.set(id, document);
  };
  add("cal-1", Calendar.utils.createDocument());
  const event = (id: string, createdBy: string) =>
    Calendar.actions.createEvent({
      ...{ id, createdBy, title: id, startAt: AT, allDay: false },
      ...{ endAt: "2027-01-02T11:00:00.000Z", timezone: "UTC" },
      ...{ conference: "NONE", updatedAt: AT, allowOverlap: true },
      attendees: [],
    });
  change("cal-1", [
    ...(
      [
        [OLA, "Ola", "OWNER"],
        [ADA, "Ada", "ADMIN"],
        [MEL, "Mel", "MEMBER"],
        [GIL, "Gil", "GUEST"],
      ] as const
    ).map(([id, name, role]) =>
      Calendar.actions.addMember({ id, name, role, joinedAt: AT }),
    ),
    event("evt-mel", MEL),
    event("evt-ola", OLA),
  ]);
  for (const id of ["room-1", "room-2"]) {
    add(id, MeetingRoom.utils.createDocument());
    change(id, [
      MeetingRoom.actions.setUpRoom({
        ...{ title: "Standup", calendarId: "cal-1", kind: "MEET" },
        ...{ hostId: OLA, locked: false, recording: false, allowGuests: true },
      }),
    ]);
  }

  const levels = new Map<string, Level>([
    [OLA, "ADMIN"],
    ...[ADA, MEL, GIL].map((one) => [one, members] as const),
    [REA, "READ"],
    [WIL, "WRITE"],
  ]);
  const counts = { reads: 0 };
  const has = (level: Level) => async (_id: string, address?: string) =>
    RANK[levels.get(address ?? "") ?? "READ"] >= RANK[level] &&
    levels.has(address ?? "");
  const authorizationService = {
    config: { policy: "DOCUMENT_PERMISSIONS" },
    canRead: has("READ"),
    canWrite: has("WRITE"),
    canManage: has("ADMIN"),
  };
  const readClient = {
    find: async () => ({ results: [docs.get("cal-1")] }),
    get: async (id: string) => {
      counts.reads += 1;
      const found = docs.get(id);
      if (!found) throw new Error(`Missing ${id}`);
      return found;
    },
    getIncomingRelationshipEdges: async (id: string) => ({
      results: docs.has(id) ? [{ sourceId: "drive-1" }] : [],
    }),
  };
  const clients = {
    read: readClient,
    write: {
      create: async (document: AnyDocument) => {
        const documentId = `new-${docs.size}`;
        add(documentId, document);
        return { documentId, readable: Promise.resolve({ job: {} }) };
      },
      execute: async (id: string, _branch: string, actions: unknown[]) => ({
        readable: Promise.resolve({
          job: { result: { actions: change(id, actions) } },
        }),
      }),
    },
  };
  const newServer = () => {
    const subgraph = Object.create(
      CalendarApiSubgraph.prototype,
    ) as CalendarApiSubgraph;
    const assert =
      (can: (id: string, address?: string) => Promise<boolean>, what: string) =>
      async (id: string, request: Context) => {
        if (!(await can(id, request.user?.address)))
          throw new ForbiddenError(`to ${what} this document`);
        return {
          isResolved: true,
          fetchIdentifier: id,
          canonicalId: () => id,
        };
      };
    for (const [key, value] of Object.entries({
      authorizationService,
      documentPermissionService: {
        getUserPermission: async (_id: string, address: string) =>
          levels.get(address) ?? null,
        grantPermission: async (_id: string, address: string, level: Level) =>
          void levels.set(address, level),
        revokePermission: async (_id: string, address: string) =>
          void levels.delete(address),
      },
      readClient,
      resolveCanonicalDocumentId: async (id: string) => id,
      assertCanRead: assert(authorizationService.canRead, "read"),
      assertCanWrite: assert(authorizationService.canWrite, "write to"),
    }))
      Object.defineProperty(subgraph, key, { value });
    return subgraph;
  };
  const world = { subgraph: newServer() };

  const call = async <T = RoomAnswer>(
    name: string,
    caller: string,
    args: Record<string, unknown> = {},
  ): Promise<T> => {
    const found = [...compiled.bindings.values()].find(
      (one) => "fieldName" in one && one.fieldName === name,
    );
    if (found?.kind !== "mutation" && found?.kind !== "query")
      throw new Error(`No ${name}`);
    return (await found.resolve({
      parent: undefined,
      args,
      request: { user: { address: caller }, clients } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph: world.subgraph,
    })) as T;
  };
  /** Joins as the app does, up to being connected. Returns the identity. */
  const comeIn = async (
    liveKit: ReturnType<typeof standInLiveKit>,
    caller: string,
    roomId = "room-1",
  ) => {
    await call("calendarJoinRoom", caller, { roomId, name: "Somebody" });
    const { token } = await call<{ token: string }>(
      "calendarVoicePass",
      caller,
      { roomId },
    );
    const { sub } = passOf(token);
    liveKit.enter(roomId, sub);
    return sub;
  };
  return {
    call,
    comeIn,
    change,
    levels,
    counts,
    stored: (id: string) => JSON.stringify(docs.get(id)?.state),
    members: () => {
      const calendar = docs.get("cal-1");
      return Calendar.utils.isDocumentOfType(calendar)
        ? calendar.state.global.members.map(({ id }) => id)
        : [];
    },
    /** The package is updated: a new subgraph, and nothing it remembered. */
    restart: async () => {
      await CalendarApiSubgraph.prototype.onDisconnect.call(world.subgraph);
      world.subgraph = newServer();
    },
  };
}
