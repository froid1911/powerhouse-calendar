import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  createTestRelationalDb,
  testOperation,
} from "@powerhousedao/shared/processors/testing";
import { afterEach, expect, it } from "vitest";
import { CalendarIndex } from "./processor.js";
import type { DB } from "./schema.js";

let db: IRelationalDb;
afterEach(async () => {
  await db.destroy();
});

it("keeps event and room rows in step with the documents", async () => {
  db = createTestRelationalDb();
  const namespace = CalendarIndex.getNamespace("drive");
  const store = await db.createNamespace<DB>(namespace);
  const processor = new CalendarIndex(namespace, {}, store, "drive");
  await processor.initAndUpgrade();
  let index = 0;
  const run = (documentType: string, type: string, input: object) =>
    processor.onOperations([
      testOperation({
        documentId: documentType,
        documentType,
        scope: "global",
        type,
        input,
        index: index++,
      }),
    ]);
  const event = {
    id: "evt-1",
    title: "Sync",
    startAt: "2027-01-02T10:00:00.000Z",
    endAt: "2027-01-02T11:00:00.000Z",
    updatedAt: "2027-01-01T00:00:00.000Z",
  };
  await run("calendar/calendar", "CREATE_EVENT", event);
  await run("calendar/calendar", "UPDATE_EVENT", {
    id: "evt-1",
    roomId: "room-1",
    startAt: "2027-01-02T10:30:00.000Z",
    updatedAt: "2027-01-01T01:00:00.000Z",
  });
  expect(
    await store.selectFrom("events").selectAll().executeTakeFirst(),
  ).toMatchObject({
    title: "Sync",
    start_at: "2027-01-02T10:30:00.000Z",
    end_at: "2027-01-02T11:00:00.000Z",
    room_id: "room-1",
  });

  await run("calendar/meeting-room", "SET_UP_ROOM", {
    title: "Sync",
    calendarId: "c",
    locked: false,
  });
  await run("calendar/meeting-room", "JOIN_ROOM", {
    id: "u1",
    joinedAt: "2027-01-02T10:29:00.000Z",
  });
  await run("calendar/meeting-room", "END_ROOM", {
    endedAt: "2027-01-02T11:00:00.000Z",
  });
  await run("calendar/meeting-room", "START_ROOM", {
    startedBy: "u2",
    startedAt: "2027-01-03T10:00:00.000Z",
  });
  await run("calendar/meeting-room", "UPDATE_ROOM", { locked: true });
  expect(
    await store.selectFrom("rooms").selectAll().executeTakeFirst(),
  ).toMatchObject({
    title: "Sync",
    started_by: "u2",
    ended_at: null,
    locked: true,
  });
}, 20_000);
