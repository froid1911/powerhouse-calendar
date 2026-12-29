/** Verifies document lookup counts and SSE fan-out of CalendarApiSubgraph. */
import type { Context } from "@powerhousedao/reactor-api";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { compileSubgraph, createSubgraphEntryBuilders } from "document-model";
import type { GraphQLResolveInfo } from "graphql";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { storedId } from "../../lib/address.js";
import { subscribe, type CalendarBusEvent } from "./bus.js";
import { CalendarApiSubgraph } from "./index.js";

const OLA = storedId(`0x${"a".repeat(40)}`);
const MEL = storedId(`0x${"c".repeat(40)}`);
const AT = "2027-01-02T10:00:00.000Z";

const compiled = compileSubgraph<
  CalendarApiSubgraph,
  Context,
  GraphQLResolveInfo
>({
  name: "calendar-api",
  entries: CalendarApiSubgraph.getSchema(createSubgraphEntryBuilders()),
});

type CalendarDoc = ReturnType<typeof Calendar.utils.createDocument>;
type RoomDoc = ReturnType<typeof MeetingRoom.utils.createDocument>;

function setupWorld({ withRoom = true }: { withRoom?: boolean } = {}) {
  let calendar: CalendarDoc = Calendar.utils.createDocument();
  calendar.header.id = "cal-1";
  calendar = Calendar.reducer(
    calendar,
    Calendar.actions.setCalendar({
      name: "Team",
      timezone: "UTC",
      defaultDurationMinutes: 30,
    }),
  );
  calendar = Calendar.reducer(
    calendar,
    Calendar.actions.addMember({
      id: OLA,
      name: "Ola",
      role: "OWNER",
      joinedAt: AT,
    }),
  );
  calendar = Calendar.reducer(
    calendar,
    Calendar.actions.addMember({
      id: MEL,
      name: "Mel",
      role: "MEMBER",
      joinedAt: AT,
    }),
  );

  const docs = new Map<string, CalendarDoc | RoomDoc>([["cal-1", calendar]]);
  /** Which drive holds a document; "drive-1" unless a test says otherwise. */
  const drives = new Map<string, string>();
  const driveOf = (id: string) => drives.get(id) ?? "drive-1";
  let roomSeq = 1;
  let primaryRoomId = "";

  if (withRoom) {
    let room: RoomDoc = MeetingRoom.utils.createDocument();
    room.header.id = "room-1";
    room = MeetingRoom.reducer(
      room,
      MeetingRoom.actions.setUpRoom({
        title: "Standup",
        calendarId: "cal-1",
        kind: "MEET",
        hostId: OLA,
        locked: false,
        recording: false,
        allowGuests: true,
      }),
    );
    room = MeetingRoom.reducer(
      room,
      MeetingRoom.actions.joinRoom({
        id: OLA,
        name: "Ola",
        role: "HOST",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: AT,
      }),
    );
    room = MeetingRoom.reducer(
      room,
      MeetingRoom.actions.joinRoom({
        id: MEL,
        name: "Mel",
        role: "PARTICIPANT",
        canVideo: true,
        canScreen: true,
        canRecord: false,
        joinedAt: AT,
      }),
    );
    docs.set("room-1", room);
    primaryRoomId = "room-1";
  }

  const counts = {
    find: 0,
    get: 0,
    getCalendar: 0,
    getRoom: 0,
    incoming: 0,
    resolveCanonical: 0,
  };
  const resetCounts = () => {
    counts.find = 0;
    counts.get = 0;
    counts.getCalendar = 0;
    counts.getRoom = 0;
    counts.incoming = 0;
    counts.resolveCanonical = 0;
  };

  const clients = {
    read: {
      find: async (search: { parentId?: string; type?: string }) => {
        counts.find += 1;
        return {
          results: [...docs.values()].filter(
            (doc) =>
              (!search.type || doc.header.documentType === search.type) &&
              (!search.parentId || driveOf(doc.header.id) === search.parentId),
          ),
        };
      },
      get: async (id: string) => {
        counts.get += 1;
        const doc = docs.get(id);
        if (!doc) {
          const error = new Error(`Missing ${id}`);
          error.name = "DocumentNotFoundError";
          throw error;
        }
        if (doc.header.documentType === "calendar/calendar")
          counts.getCalendar += 1;
        if (doc.header.documentType === "calendar/meeting-room")
          counts.getRoom += 1;
        return doc;
      },
      // Loads the whole drive, which these requests have no use for.
      getIncomingRelationships: async (id: string) => {
        counts.incoming += 1;
        return { results: [{ header: { id: driveOf(id) } }] };
      },
      getIncomingRelationshipEdges: async (id: string) => ({
        results: docs.has(id)
          ? [{ sourceId: driveOf(id), targetId: id, relationshipType: "child" }]
          : [],
      }),
    },
    write: {
      create: async (doc: RoomDoc) => {
        const id = `room-new-${++roomSeq}`;
        doc.header.id = id;
        docs.set(id, doc);
        return {
          documentId: id,
          readable: Promise.resolve({ job: {} }),
        };
      },
      execute: async (id: string, _branch: string, list: unknown[]) => {
        const current = docs.get(id);
        if (!current) throw new Error(`Missing ${id}`);
        if (Calendar.utils.isDocumentOfType(current)) {
          let next = current;
          for (const action of list) {
            next = Calendar.reducer(
              next,
              action as Parameters<typeof Calendar.reducer>[1],
            );
          }
          docs.set(id, next);
        } else if (MeetingRoom.utils.isDocumentOfType(current)) {
          let next = current;
          for (const action of list) {
            next = MeetingRoom.reducer(
              next,
              action as Parameters<typeof MeetingRoom.reducer>[1],
            );
          }
          docs.set(id, next);
        }
        return { readable: Promise.resolve({ job: {} }) };
      },
    },
  };

  const subgraph = Object.create(
    CalendarApiSubgraph.prototype,
  ) as CalendarApiSubgraph;
  const resolvedHandle = (id: string) => ({
    isResolved: true,
    fetchIdentifier: id,
    canonicalId: () => id,
  });
  for (const [key, value] of Object.entries({
    // Knows how LiveKit calls the room.
    relationalDb: createTestRelationalDb(),
    authorizationService: {
      config: { policy: "DOCUMENT_PERMISSIONS" },
      canWrite: async () => true,
    },
    resolveCanonicalDocumentId: async (id: string) => {
      counts.resolveCanonical += 1;
      return id;
    },
    assertCanRead: async (id: string) => resolvedHandle(id),
    assertCanWrite: async (id: string) => resolvedHandle(id),
  })) {
    Object.defineProperty(subgraph, key, { value });
  }

  const call = async (
    kind: "query" | "mutation",
    name: string,
    caller: string | undefined,
    args: Record<string, unknown>,
  ) => {
    const found = [...compiled.bindings.values()].find(
      (binding) =>
        binding.kind === kind &&
        "fieldName" in binding &&
        binding.fieldName === name,
    );
    if (!found || found.kind !== kind) throw new Error(`No ${kind} ${name}`);
    return found.resolve({
      parent: undefined,
      args,
      request: {
        user: caller ? { address: caller } : undefined,
        clients,
      } as unknown as Context,
      info: {} as GraphQLResolveInfo,
      subgraph,
    });
  };

  return { call, counts, resetCounts, docs, drives, primaryRoomId };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

/** A calendar in drive-2 that the people of drive-1 have no rights to. */
function addForeignCalendar(world: ReturnType<typeof setupWorld>) {
  let foreign: CalendarDoc = Calendar.utils.createDocument();
  foreign.header.id = "cal-2";
  foreign = Calendar.reducer(
    foreign,
    Calendar.actions.setCalendar({
      name: "Private",
      timezone: "UTC",
      defaultDurationMinutes: 30,
    }),
  );
  foreign = Calendar.reducer(
    foreign,
    Calendar.actions.addMember({
      id: MEL,
      name: "Mel",
      role: "OWNER",
      joinedAt: AT,
    }),
  );
  world.docs.set("cal-2", foreign);
  world.drives.set("cal-2", "drive-2");
}

/** What anybody who may write to a room can do past this API. */
function pointRoomAt(world: ReturnType<typeof setupWorld>, calendarId: string) {
  const room = world.docs.get("room-1") as RoomDoc;
  world.docs.set(
    "room-1",
    MeetingRoom.reducer(
      room,
      MeetingRoom.actions.setUpRoom({
        title: "Standup",
        calendarId,
        kind: "MEET",
        hostId: OLA,
        locked: false,
        recording: false,
        allowGuests: true,
      }),
    ),
  );
}

describe("a calendar belongs to its drive, whatever a room says", () => {
  it("never serves another drive's calendar that a room names", async () => {
    const world = setupWorld();
    addForeignCalendar(world);
    pointRoomAt(world, "cal-2");
    await world.call("mutation", "calendarSendRoomChat", MEL, {
      roomId: "room-1",
      text: "Hello",
    });
    const read = (await world.call("query", "calendarGet", MEL, {
      driveId: "drive-1",
    })) as { name: string };
    expect(read.name).toBe("Team");
  });

  it("takes nobody for an admin because of a calendar the room names", async () => {
    const world = setupWorld();
    addForeignCalendar(world);
    pointRoomAt(world, "cal-2");
    await expect(
      world.call("mutation", "calendarEndRoom", MEL, { roomId: "room-1" }),
    ).rejects.toThrow("to control this meeting");
  });

  it("stops serving a calendar that moved to another drive", async () => {
    const world = setupWorld();
    await world.call("query", "calendarGet", MEL, { driveId: "drive-1" });
    world.drives.set("cal-1", "drive-2");
    await expect(
      world.call("query", "calendarGet", MEL, { driveId: "drive-1" }),
    ).rejects.toThrow("This drive has no calendar yet.");
  });
});

describe("CalendarApiSubgraph read efficiency", () => {
  it("caches driveId -> calendarId after the first lookup and evicts when deleted", async () => {
    const world = setupWorld();
    for (let i = 0; i < 5; i += 1) {
      await world.call("query", "calendarGet", OLA, { driveId: "drive-1" });
    }
    // Only the very first call scans children; the remaining 4 fetch by id.
    expect(world.counts.find).toBe(1);
    expect(world.counts.getCalendar).toBe(4);
    expect(world.counts.resolveCanonical).toBe(0);

    // If the calendar is deleted, the cache evicts and reports CALENDAR_NOT_FOUND.
    world.docs.delete("cal-1");
    await expect(
      world.call("query", "calendarGet", OLA, { driveId: "drive-1" }),
    ).rejects.toThrow("This drive has no calendar yet.");
    expect(world.counts.find).toBe(2);
  });

  it("calendarRoom and calendarVoicePass read only the room document", async () => {
    vi.stubEnv("LIVEKIT_URL", "wss://meet.test");
    vi.stubEnv("LIVEKIT_API_KEY", "key");
    vi.stubEnv("LIVEKIT_API_SECRET", "secret");
    const world = setupWorld();

    await world.call("query", "calendarRoom", OLA, { roomId: "room-1" });
    expect(world.counts.getRoom).toBe(1);
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(0);

    // Still refuses an unauthenticated caller.
    await expect(
      world.call("query", "calendarRoom", undefined, { roomId: "room-1" }),
    ).rejects.toThrow("until you sign in");

    world.resetCounts();
    const pass = (await world.call("mutation", "calendarVoicePass", MEL, {
      roomId: "room-1",
    })) as { roomId: string; token: string };
    expect(pass.roomId).toBe("room-1");
    expect(pass.token.split(".")).toHaveLength(3);
    expect(world.counts.getRoom).toBe(1);
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(0);
  });

  it("skips drive and calendar reads on chat, leave, and own hand raise once drive is known", async () => {
    const world = setupWorld();
    // Warm the driveId <-> calendarId mapping via calendarGet.
    await world.call("query", "calendarGet", OLA, { driveId: "drive-1" });
    world.resetCounts();

    await world.call("mutation", "calendarSendRoomChat", MEL, {
      roomId: "room-1",
      text: "Hello",
    });
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(0);

    world.resetCounts();
    await world.call("mutation", "calendarSetHand", MEL, {
      roomId: "room-1",
      raised: true,
    });
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(0);

    // Lowering someone else's hand still checks host/admin role against the calendar.
    world.resetCounts();
    await expect(
      world.call("mutation", "calendarSetHand", MEL, {
        roomId: "room-1",
        raised: false,
        participantId: OLA,
      }),
    ).rejects.toThrow("to control this meeting");
    expect(world.counts.getCalendar).toBe(1);
    expect(world.counts.find).toBe(0);

    world.resetCounts();
    await world.call("mutation", "calendarLeaveRoom", MEL, {
      roomId: "room-1",
    });
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(0);
  });

  it("calendarCreateEvent with a room publishes one SSE event and avoids redundant scans", async () => {
    const world = setupWorld();
    await world.call("query", "calendarGet", OLA, { driveId: "drive-1" });
    world.resetCounts();

    const received: CalendarBusEvent[] = [];
    const stream = subscribe("drive-1");
    const reader = (async () => {
      for await (const event of stream) received.push(event);
    })();

    const snapshot = (await world.call("mutation", "calendarCreateEvent", OLA, {
      driveId: "drive-1",
      id: "evt-1",
      title: "Planning",
      startAt: "2027-01-03T10:00:00.000Z",
      endAt: "2027-01-03T11:00:00.000Z",
      allDay: false,
      conference: "ROOM",
    })) as { events: Array<{ id: string; roomId: string | null }> };

    await stream.return?.();
    await reader;

    expect(snapshot.events[0]?.roomId).toBeTruthy();
    // 1 SSE broadcast instead of 2 (EVENT_CREATED + EVENT_UPDATED).
    expect(received.map((event) => event.kind)).toEqual(["EVENT_CREATED"]);
    // 0 child scans; 3 calendar gets (loadCalendar, attachRoom check, final snapshot)
    // instead of 2 child scans + 2 gets (4 full reads).
    expect(world.counts.find).toBe(0);
    expect(world.counts.getCalendar).toBe(3);

    // calendarStartInstantRoom also avoids loadRoom's drive + calendar rescan.
    world.resetCounts();
    await world.call("mutation", "calendarStartInstantRoom", OLA, {
      driveId: "drive-1",
      title: "Ad hoc",
    });
    expect(world.counts.find).toBe(0);
    expect(world.counts.incoming).toBe(0);
    expect(world.counts.getCalendar).toBe(1);
    expect(world.counts.getRoom).toBe(1);
  });
});
