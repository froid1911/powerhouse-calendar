/** For tests: a Switchboard with one calendar, its rights, and a LiveKit. */
import { ForbiddenError, type Context } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { storedId } from "../../lib/address.js";
import { openDoor } from "./guests/routes.js";
import type { GuestsDB } from "./guests/tables.js";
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
  chat: Array<{ authorId: string; authorName: string; text: string }>;
  raisedHands: string[];
  callIds: Array<{ callId: string; id: string }>;
  guests: Array<{
    id: string;
    name: string;
    state: string;
    sameName: boolean;
    answer: string | null;
    answeredAs: string | null;
  }>;
};

/** One line of what guests said to an invitation. */
export type GuestAnswerLine = {
  id: string;
  name: string;
  answer: string;
  sameName: boolean;
  isOld: boolean;
};

/** What an address answers, with the status beside it. */
export type Answer = {
  status: number;
  state?: string;
  key?: string;
  token?: string;
  error?: string;
  [field: string]: unknown;
};

/** One database for a test file; each world has tables of its own in it. */
let database: IRelationalDb | undefined;
let worlds = 0;
const tick = () => new Promise((done) => setImmediate(done));

/** Leaves alone what the database needs. */
export const useFakeClock = (at?: string) =>
  vi.useFakeTimers({
    ...(at ? { now: Date.parse(at) } : {}),
    toFake: [
      "Date",
      "setTimeout",
      "clearTimeout",
      "setInterval",
      "clearInterval",
    ],
  });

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

/** So long a pass of LiveKit is good after it was last renewed. */
const PASS_LIVES = 600_000;

/** Knows who is in which room and answers the five calls that we make. */
export function standInLiveKit() {
  const rooms = new Map<string, Set<string>>();
  const asked: string[] = [];
  /** Whom each message to guests went to. */
  const told: string[][] = [];
  /** Until when each may not come in with a pass from before, or null. */
  const removed: Array<{
    room: string;
    identity: string;
    until: number | null;
  }> = [];
  const state = { isAway: false, revokes: false };
  /** Pages of their own making, by the only room that they have a pass for. */
  const stubborn = new Map<string, { room: string; until: number }>();
  const enter = (room: string, ...identities: string[]) => {
    rooms.set(room, new Set([...(rooms.get(room) ?? []), ...identities]));
  };
  /** LiveKit renewed their pass a moment ago, so they are back in a second. */
  const comesBack = (room: string, identity: string, revoked = 0) => {
    const page = stubborn.get(identity);
    if (page?.room !== room) return;
    const now = Date.now();
    page.until = state.revokes && revoked * 1000 > now ? 0 : now + PASS_LIVES;
    setTimeout(() => {
      if (stubborn.get(identity)?.room === room && Date.now() < page.until)
        enter(room, identity);
    }, 1000);
  };
  vi.stubEnv("LIVEKIT_URL", "wss://meet.test");
  vi.stubEnv("LIVEKIT_API_KEY", "key");
  vi.stubEnv("LIVEKIT_API_SECRET", "secret");
  vi.stubGlobal("fetch", async (url: string, init: { body: string }) => {
    if (state.isAway) throw new Error("no way there");
    const method = url.split("livekit.RoomService/")[1];
    const { room, identity, names, revoke_token_ts, ...message } = JSON.parse(
      init.body,
    ) as {
      room: string;
      identity?: string;
      names?: string[];
      revoke_token_ts?: string;
      topic?: string;
      destination_identities?: string[];
    };
    asked.push(method);
    const people = rooms.get(room);
    if (method === "ListParticipants")
      return Response.json({
        participants: [...(people ?? [])].map((one) => ({ identity: one })),
      });
    if (method === "SendData") {
      if (message.topic === "calendar-news")
        told.push(message.destination_identities ?? []);
      return Response.json({});
    }
    if (method === "ListRooms")
      return Response.json({
        rooms: [...rooms.keys()]
          .filter((name) => names?.includes(name))
          .map((name) => ({ name })),
      });
    const until = revoke_token_ts ? Number(revoke_token_ts) : null;
    if (identity) removed.push({ room, identity, until });
    const gone = identity ? [identity] : [...(people ?? [])];
    const found = identity ? people?.delete(identity) : rooms.delete(room);
    for (const one of gone) comesBack(room, one, until ?? 0);
    return found
      ? Response.json({})
      : new Response("not found", { status: 404 });
  });
  return {
    asked,
    told,
    state,
    removed,
    enter,
    /** From now on this one is back a second after they were put out. */
    clings: (room: string, identity: string) => {
      stubborn.set(identity, { room, until: Date.now() + PASS_LIVES });
    },
    leave: (room: string, identity: string) =>
      rooms.get(room)?.delete(identity),
    inside: (room: string) => [...(rooms.get(room) ?? [])],
    rooms: () => [...rooms.keys()],
  };
}

/** What a pass tells LiveKit, and through it everybody in the call. */
export const passOf = (token: string) =>
  JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
  ) as {
    sub: string;
    name: string;
    exp: number;
    iat: number;
    video: Record<string, unknown>;
  };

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
  const counts = { reads: 0, headers: 0, edges: 0, rights: 0, sql: 0 };
  /** Whose write access was asked for, each time. */
  const askedToWrite: Array<string | undefined> = [];
  /** Deleted, though their places and rights are still known, as on a server. */
  const gone = new Set<string>();
  /** Which drive holds a document; "drive-1" unless a test says otherwise. */
  const drives = new Map<string, string>();
  const has = (level: Level) => async (_id: string, address?: string) =>
    RANK[levels.get(address ?? "") ?? "READ"] >= RANK[level] &&
    levels.has(address ?? "");
  const authorizationService = {
    config: { policy: "DOCUMENT_PERMISSIONS" },
    canRead: (id: string, address?: string) => {
      counts.rights += 1;
      return has("READ")(id, address);
    },
    canWrite: (id: string, address?: string) => {
      askedToWrite.push(address);
      return has("WRITE")(id, address);
    },
    canManage: has("ADMIN"),
  };
  const readClient = {
    find: async () => ({ results: [docs.get("cal-1")] }),
    get: async (id: string, view?: { scopes?: string[] }) => {
      if (view?.scopes?.join() === "document") counts.headers += 1;
      else counts.reads += 1;
      if (id === "drive-1" && !gone.has(id)) return { state: {} };
      const found = docs.get(id);
      if (!found) throw new Error(`Document not found: ${id}`);
      return found;
    },
    getIncomingRelationshipEdges: async (id: string) => {
      counts.edges += 1;
      return {
        results:
          docs.has(id) || gone.has(id)
            ? [{ sourceId: drives.get(id) ?? "drive-1" }]
            : [],
      };
    },
  };
  database ??= createTestRelationalDb();
  const store = database;
  const namespace = `world-${++worlds}`;
  const tables = () => store.createNamespace<GuestsDB>(namespace);
  const relationalDb = {
    createNamespace: async () =>
      (await tables()).withPlugin({
        transformQuery: ({ node }) => {
          counts.sql += 1;
          return node;
        },
        // A Switchboard's own database doesn't say how many rows it changed.
        transformResult: ({ result: { rows } }) => Promise.resolve({ rows }),
      }),
  };
  type Handler = (request: Request) => Promise<Response>;
  let addresses = new Map<string, Handler>();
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
      relationalDb,
      http: {
        baseUrl: "https://switchboard.test/api/@froid1911/powerhouse-calendar",
      },
      resolveCanonicalDocumentId: async (id: string) => id,
      assertCanRead: assert(authorizationService.canRead, "read"),
      assertCanWrite: assert(authorizationService.canWrite, "write to"),
    }))
      Object.defineProperty(subgraph, key, { value });
    addresses = new Map();
    const post = (path: string, _options: object, handler: Handler) => {
      addresses.set(path, handler);
      return { url: path, dispose: () => addresses.delete(path) };
    };
    openDoor({ post } as never, subgraph["door"], 0);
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
    const { sub, video } = passOf(token);
    liveKit.enter(String(video.room), sub);
    return sub;
  };
  /** Asks one of the guests' addresses, as the internet does. */
  const ask = async (
    name: string,
    body: unknown,
    headers: Record<string, string> = {},
  ): Promise<Answer> => {
    const answer = await addresses.get(`call/${name}`)!(
      new Request(`https://switchboard.test/${name}`, {
        method: "POST",
        headers,
        body: typeof body === "string" ? body : JSON.stringify(body),
      }),
    );
    const text = await answer.text();
    return {
      ...(text ? (JSON.parse(text) as object) : {}),
      status: answer.status,
    };
  };
  /** Until the database has answered everything that was begun. */
  const settled = async () => {
    for (let left = 12; left > 0; left -= 1) {
      await (
        await tables()
      )
        .selectFrom("guest_links")
        .select("id")
        .limit(1)
        .execute()
        .catch(() => undefined);
      await tick();
    }
  };
  /** Lets the time go by, with a check every 20 seconds as on a server. */
  const seconds = async (count: number) => {
    for (let left = count; left > 0; left -= 20) {
      await vi.advanceTimersByTimeAsync(Math.min(left, 20) * 1000);
      await settled();
    }
  };
  /** The link as a guest has it, from what a member copies. */
  const makeLink = async (caller = MEL, roomId = "room-1") => {
    const { path } = await call<{ path: string }>(
      "calendarMakeGuestLink",
      caller,
      { roomId },
    );
    return path.split("#")[1];
  };
  /** With a pass, if they get one. Says into which room it lets them. */
  const goIn = async (
    liveKit: ReturnType<typeof standInLiveKit>,
    key: string,
  ) => {
    const { token } = await ask("pass", { key });
    if (!token) return null;
    const { sub, video } = passOf(token);
    liveKit.enter(String(video.room), sub);
    return { id: sub, room: String(video.room) };
  };
  /** Up to being connected, let in by `by`, who is in the call. */
  const letIn = async (
    liveKit: ReturnType<typeof standInLiveKit>,
    by: string,
    link: string,
    name = "Anna",
    roomId = "room-1",
  ) => {
    const { key = "" } = await ask("knock", { link, name });
    const { guests } = await call("calendarRoom", by, { roomId });
    const guest = guests.findLast((one) => one.state === "WAITING")!;
    await call("calendarAnswerGuest", by, {
      ...{ roomId, guestId: guest.id, letIn: true },
    });
    const inside = await goIn(liveKit, key);
    return { key, id: inside?.id ?? "" };
  };
  return {
    call,
    comeIn,
    ask,
    makeLink,
    letIn,
    goIn,
    /** What the page is told for a preview, from the id in its address. */
    preview: (id: string | null) => world.subgraph["door"].preview(id),
    /** What LiveKit calls the room of this meeting now. */
    roomName: async (roomId = "room-1") =>
      (await world.subgraph["callRooms"].now(roomId)).name,
    settled,
    seconds,
    tables,
    drives,
    add,
    delete: (id: string) => {
      docs.delete(id);
      gone.add(id);
    },
    server: () => world.subgraph,
    guestRows: async () => {
      const db = await tables();
      return Promise.all(
        (["guest_links", "guest_visits", "guest_answers"] as const).map(
          (table) =>
            db
              .selectFrom(table)
              .selectAll()
              .execute()
              .catch(() => []),
        ),
      );
    },
    /** As a server does when it starts. */
    start: () => world.subgraph["team"].start(),
    change,
    levels,
    counts,
    askedToWrite,
    stored: (id: string) => JSON.stringify(docs.get(id)?.state),
    members: () => {
      const calendar = docs.get("cal-1");
      return Calendar.utils.isDocumentOfType(calendar)
        ? calendar.state.global.members.map(({ id }) => id)
        : [];
    },
    /**
     * A second server on the same database, which answers from now on. The
     * first one goes on with what it began. Gives a way back to it.
     */
    another: () => {
      const first = world.subgraph;
      world.subgraph = newServer();
      return () => {
        world.subgraph = first;
      };
    },
    /** The package is updated: a new subgraph, and nothing it remembered. */
    restart: async () => {
      await CalendarApiSubgraph.prototype.onDisconnect.call(world.subgraph);
      world.subgraph = newServer();
    },
  };
}
