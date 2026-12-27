import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  createTestRelationalDb,
  testOperation,
} from "@powerhousedao/shared/processors/testing";
import type { PHDocumentHeader } from "document-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Calendar } from "../../document-models/calendar/index.js";
import { MeetingRoom } from "../../document-models/meeting-room/index.js";
import { catchUp, type StoredDocument } from "./catch-up.js";
import { calendarIndexFactoryBuilder } from "./factory.js";
import { CalendarIndex } from "./processor.js";
import type { DB } from "./schema.js";

let db: IRelationalDb;

afterEach(async () => {
  await db?.destroy();
});

function buildCalendarDoc(id: string, name: string, events: number) {
  let doc = Calendar.utils.createDocument();
  doc.header.id = id;
  doc = Calendar.reducer(
    doc,
    Calendar.actions.setCalendar({
      name,
      timezone: "Europe/Berlin",
      defaultDurationMinutes: 30,
    }),
  );
  for (let i = 0; i < events; i += 1) {
    doc = Calendar.reducer(
      doc,
      Calendar.actions.createEvent({
        id: `evt-${i + 1}`,
        title: `Event ${i + 1}`,
        startAt: `2027-01-0${i + 1}T09:00:00.000Z`,
        endAt: `2027-01-0${i + 1}T10:00:00.000Z`,
        allDay: false,
        createdBy: "owner",
        conference: "NONE",
        attendees: [],
        updatedAt: "2027-01-01T00:00:00.000Z",
        allowOverlap: true,
      }),
    );
  }
  doc.header.revision = {
    document: 1,
    global: doc.operations.global?.length ?? 0,
  };
  return doc as unknown as StoredDocument;
}

function buildRoomDoc(id: string, calendarId: string, title: string) {
  let doc = MeetingRoom.utils.createDocument();
  doc.header.id = id;
  doc = MeetingRoom.reducer(
    doc,
    MeetingRoom.actions.setUpRoom({
      title,
      calendarId,
      eventId: "evt-1",
      kind: "MEET",
      locked: false,
      recording: true,
      allowGuests: true,
    }),
  );
  doc = MeetingRoom.reducer(
    doc,
    MeetingRoom.actions.joinRoom({
      id: "alice",
      name: "Alice",
      role: "HOST",
      canVideo: true,
      canScreen: true,
      canRecord: false,
      joinedAt: "2027-01-01T09:00:00.000Z",
    }),
  );
  doc.header.revision = {
    document: 1,
    global: doc.operations.global?.length ?? 0,
  };
  return doc as unknown as StoredDocument;
}

function createHostModule(
  relationalDb: IRelationalDb,
  docs: Map<string, StoredDocument>,
  driveByDoc: Map<string, string>,
  options: { failViewId?: string } = {},
) {
  const findCalls: string[] = [];
  const viewCalls: string[] = [];
  const module = {
    relationalDb,
    read: {
      find: vi.fn(async (search: { type: string }) => {
        findCalls.push(search.type);
        return {
          results: [...docs.values()].filter(
            (doc) => doc.header.documentType === search.type,
          ),
          nextCursor: null,
        };
      }),
    },
    getReadModel: vi.fn((name: string) => {
      if (name === "document-view") {
        return {
          get: async (id: string) => {
            viewCalls.push(id);
            if (options.failViewId === id) {
              throw new Error("temporary database failure");
            }
            const found = docs.get(id);
            if (!found) {
              const error = new Error(`Document ${id} not found`);
              error.name = "DocumentNotFoundError";
              throw error;
            }
            return found;
          },
        };
      }
      if (name === "document-indexer") {
        return {
          getIncoming: async (id: string) => ({
            results: driveByDoc.has(id)
              ? [{ sourceId: driveByDoc.get(id)! }]
              : [],
          }),
        };
      }
      throw new Error(`Unexpected read model ${name}`);
    }),
  } as unknown as IProcessorHostModule;
  return { module, findCalls, viewCalls };
}

describe("CalendarIndex startFrom=current catch-up and deduplication", () => {
  it("shares one namespace across 12 drives, runs catch-up once, and deduplicates live deliveries", async () => {
    db = createTestRelationalDb();
    const cal = buildCalendarDoc("cal-1", "Team Calendar", 3);
    const room = buildRoomDoc("room-1", "cal-1", "Standup");
    const docs = new Map<string, StoredDocument>([
      ["cal-1", cal],
      ["room-1", room],
    ]);
    const driveByDoc = new Map<string, string>([["cal-1", "drive-7"]]);
    const { module, findCalls } = createHostModule(db, docs, driveByDoc);

    const createRecords = await calendarIndexFactoryBuilder(module);
    const processors: CalendarIndex[] = [];
    for (let i = 1; i <= 12; i += 1) {
      const [record] = await createRecords({
        id: `drive-${i}`,
      } as PHDocumentHeader);
      expect(record.startFrom).toBe("current");
      expect(record.replayState).toBe("operations");
      const processor = record.processor as CalendarIndex;
      expect(processor.namespace).toBe("CalendarIndex");
      processors.push(processor);
    }

    // Wait for the single background catch-up pass to settle.
    await processors[0].refill?.();
    // 1 initial background pass + 1 explicit refill = 2 passes × 2 types = 4
    // find calls (NOT 12 drives × 2 types = 24).
    expect(findCalls.length).toBeLessThanOrEqual(4);

    const store = processors[0]["relationalDb"];
    const calendars = await store.selectFrom("calendars").selectAll().execute();
    expect(calendars).toEqual([
      {
        calendar_id: "cal-1",
        drive_id: "drive-7",
        name: "Team Calendar",
        timezone: "Europe/Berlin",
      },
    ]);
    const events = await store
      .selectFrom("events")
      .selectAll()
      .orderBy("event_id")
      .execute();
    expect(events).toHaveLength(3);
    const rooms = await store.selectFrom("rooms").selectAll().execute();
    expect(rooms).toMatchObject([
      {
        room_id: "room-1",
        calendar_id: "cal-1",
        event_id: "evt-1",
        title: "Standup",
        started_by: "alice",
        recording: true,
      },
    ]);

    // Spy on transactions when delivering the same live operation to all 12
    // drive instances: only the first instance should write to SQL.
    const txSpy = vi.spyOn(store, "transaction");
    const liveOp = testOperation({
      documentId: "cal-1",
      documentType: "calendar/calendar",
      scope: "global",
      type: "CREATE_EVENT",
      index: 4,
      input: {
        id: "evt-4",
        title: "Retro",
        startAt: "2027-01-05T09:00:00.000Z",
        endAt: "2027-01-05T10:00:00.000Z",
        updatedAt: "2027-01-01T01:00:00.000Z",
      },
    });
    await Promise.all(
      processors.map((processor) => processor.onOperations([liveOp])),
    );
    expect(txSpy).toHaveBeenCalledTimes(1);
    const afterEvents = await store.selectFrom("events").selectAll().execute();
    expect(afterEvents).toHaveLength(4);
  }, 20_000);

  it("brings a document up to date on the spot if a live op arrives before catch-up", async () => {
    db = createTestRelationalDb();
    const cal = buildCalendarDoc("cal-1", "Team Calendar", 2);
    const docs = new Map<string, StoredDocument>([["cal-1", cal]]);
    const driveByDoc = new Map<string, string>([["cal-1", "drive-1"]]);
    const namespace = CalendarIndex.getNamespace("drive-1");
    const store = await db.createNamespace<DB>(namespace);
    const { module } = createHostModule(db, docs, driveByDoc);
    const read = async (id: string) => docs.get(id);
    const processor = new CalendarIndex(namespace, {}, store, "drive-1", {
      read,
      driveOf: async (id) => driveByDoc.get(id),
    });
    await processor.initAndUpgrade();

    // Deliver only the 3rd global op (index 2) to an empty index.
    await processor.onOperations([
      testOperation({
        documentId: "cal-1",
        documentType: "calendar/calendar",
        scope: "global",
        type: "CREATE_EVENT",
        index: 2,
        input: {
          id: "evt-2",
          title: "Event 2",
          startAt: "2027-01-02T09:00:00.000Z",
          endAt: "2027-01-02T10:00:00.000Z",
          updatedAt: "2027-01-01T00:00:00.000Z",
        },
      }),
    ]);

    // Both earlier events and the calendar row were backfilled on the spot.
    expect(await store.selectFrom("calendars").selectAll().execute()).toEqual([
      {
        calendar_id: "cal-1",
        drive_id: "drive-1",
        name: "Team Calendar",
        timezone: "Europe/Berlin",
      },
    ]);
    expect(
      await store
        .selectFrom("events")
        .select("event_id")
        .orderBy("event_id")
        .execute(),
    ).toEqual([{ event_id: "evt-1" }, { event_id: "evt-2" }]);

    // A subsequent catchUp does zero syncs when nothing changed.
    const syncSpy = vi.spyOn(processor, "syncDocument");
    await catchUp(store, module.read, read, processor);
    expect(syncSpy).not.toHaveBeenCalled();
  }, 20_000);

  it("drops rows deleted while offline, keeps rows on transient read errors, and rebuilds on clear()", async () => {
    db = createTestRelationalDb();
    const cal1 = buildCalendarDoc("cal-1", "Keep", 1);
    const cal2 = buildCalendarDoc("cal-2", "Delete Offline", 1);
    const docs = new Map<string, StoredDocument>([
      ["cal-1", cal1],
      ["cal-2", cal2],
    ]);
    const driveByDoc = new Map<string, string>([
      ["cal-1", "drive-1"],
      ["cal-2", "drive-1"],
    ]);
    const { module } = createHostModule(db, docs, driveByDoc);
    const createRecords = await calendarIndexFactoryBuilder(module);
    const [record] = await createRecords({ id: "drive-1" } as PHDocumentHeader);
    const processor = record.processor as CalendarIndex;
    await processor.refill?.();

    const store = processor["relationalDb"];
    expect(
      await store.selectFrom("calendars").select("calendar_id").execute(),
    ).toHaveLength(2);

    // Delete cal-2 while the processor is offline.
    docs.delete("cal-2");
    await processor.refill?.();
    expect(
      await store.selectFrom("calendars").select("calendar_id").execute(),
    ).toEqual([{ calendar_id: "cal-1" }]);
    expect(
      await store.selectFrom("events").select("calendar_id").execute(),
    ).toEqual([{ calendar_id: "cal-1" }]);

    // Transient error reading cal-1 during catchUp must NOT drop its rows.
    const failing = createHostModule(db, new Map(), driveByDoc, {
      failViewId: "cal-1",
    });
    await expect(
      catchUp(
        store,
        failing.module.read,
        async (id) => {
          if (id === "cal-1") throw new Error("transient outage");
          return undefined;
        },
        processor,
      ),
    ).rejects.toThrow("transient outage");
    expect(
      await store.selectFrom("calendars").select("calendar_id").execute(),
    ).toEqual([{ calendar_id: "cal-1" }]);

    // Admin clear() wipes the namespace and refills it from the documents.
    await processor.clear();
    expect(
      await store.selectFrom("calendars").select("calendar_id").execute(),
    ).toEqual([{ calendar_id: "cal-1" }]);
    expect(
      await store.selectFrom("events").select("event_id").execute(),
    ).toEqual([{ event_id: "evt-1" }]);
  }, 20_000);

  it("doesn't bring back a document that was deleted while the pass ran", async () => {
    db = createTestRelationalDb();
    const cal = buildCalendarDoc("cal-1", "Deleted meanwhile", 1);
    const docs = new Map<string, StoredDocument>([["cal-1", cal]]);
    const store = await db.createNamespace<DB>("CalendarIndex");
    const { module } = createHostModule(db, docs, new Map());
    const read = async (id: string) => docs.get(id);
    const processor = new CalendarIndex("CalendarIndex", {}, store, "drive-1", {
      read,
    });
    await processor.initAndUpgrade();
    const source = {
      find: async (search: { type: string }) => {
        const listed = await module.read.find(search);
        // The deletion reaches the index after the pass listed the document.
        if (docs.delete("cal-1")) await processor.forget("cal-1");
        return listed;
      },
    };
    await catchUp(store, source, read, processor);
    expect(await store.selectFrom("calendars").selectAll().execute()).toEqual(
      [],
    );
    expect(await store.selectFrom("events").selectAll().execute()).toEqual([]);
  }, 20_000);

  it("keeps every calendar when one drive is deleted, and serves drives added later", async () => {
    db = createTestRelationalDb();
    const docs = new Map<string, StoredDocument>([
      ["cal-1", buildCalendarDoc("cal-1", "Stays", 1)],
    ]);
    const { module } = createHostModule(
      db,
      docs,
      new Map([["cal-1", "drive-1"]]),
    );
    const createRecords = await calendarIndexFactoryBuilder(module);
    const [first] = await createRecords({ id: "drive-1" } as PHDocumentHeader);
    const [second] = await createRecords({ id: "drive-2" } as PHDocumentHeader);
    const store = (first.processor as CalendarIndex)["relationalDb"];
    await (first.processor as CalendarIndex).refill?.();

    await second.processor.onOperations([
      testOperation({
        documentId: "drive-2",
        documentType: "powerhouse/document-drive",
        scope: "document",
        type: "DELETE_DOCUMENT",
        input: { documentId: "drive-2" },
      }),
    ]);
    const names = () => store.selectFrom("calendars").select("name").execute();
    expect(await names()).toEqual([{ name: "Stays" }]);

    const [third] = await createRecords({ id: "drive-3" } as PHDocumentHeader);
    await third.processor.onOperations([
      testOperation({
        documentId: "cal-3",
        documentType: "calendar/calendar",
        scope: "global",
        type: "SET_CALENDAR",
        input: { name: "Later", timezone: "UTC" },
      }),
    ]);
    expect(await names()).toHaveLength(2);
  }, 20_000);

  it("tries the database again for the next drive when it failed for one", async () => {
    db = createTestRelationalDb();
    const { module } = createHostModule(db, new Map(), new Map());
    const createRecords = await calendarIndexFactoryBuilder(module);
    vi.spyOn(db, "createNamespace").mockRejectedValueOnce(
      new Error("temporary database failure"),
    );
    await expect(
      createRecords({ id: "drive-1" } as PHDocumentHeader),
    ).rejects.toThrow("temporary database failure");
    expect(
      await createRecords({ id: "drive-2" } as PHDocumentHeader),
    ).toHaveLength(1);
  }, 20_000);

  it("upgrades an existing v1.0.5 documents table without head_operation_index", async () => {
    db = createTestRelationalDb();
    const namespace = CalendarIndex.getNamespace("drive-1");
    const store = await db.createNamespace<DB>(namespace);
    // Simulate older 1.0.5 documents table without head_operation_index.
    await store.schema
      .createTable("documents")
      .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
      .addColumn("document_type", "varchar(255)", (col) => col.notNull())
      .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
      .execute();
    await (store as unknown as IRelationalDb<any>)
      .insertInto("documents")
      .values({
        document_id: "cal-1",
        document_type: "calendar/calendar",
        updated_at: "2026-01-01T00:00:00.000Z",
      })
      .execute();

    const cal = buildCalendarDoc("cal-1", "Upgraded", 2);
    const docs = new Map<string, StoredDocument>([["cal-1", cal]]);
    const { module } = createHostModule(db, docs, new Map());
    const processor = new CalendarIndex(namespace, {}, store, "drive-1", {
      read: async (id) => docs.get(id),
    });
    await processor.initAndUpgrade();
    await catchUp(store, module.read, async (id) => docs.get(id), processor);

    const docRow = await store
      .selectFrom("documents")
      .selectAll()
      .where("document_id", "=", "cal-1")
      .executeTakeFirst();
    expect(docRow?.head_operation_index).toBe(2);
    expect(await store.selectFrom("events").selectAll().execute()).toHaveLength(
      2,
    );
  }, 20_000);
});
