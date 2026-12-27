import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  createTestRelationalDb,
  testOperation,
} from "@powerhousedao/shared/processors/testing";
import type { PHDocumentHeader } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { calendarIndexFactoryBuilder } from "./factory.js";
import type { CalendarIndex } from "./processor.js";

let db: IRelationalDb;

afterEach(async () => {
  await db.destroy();
});

async function register() {
  db = createTestRelationalDb();
  const createRecords = await calendarIndexFactoryBuilder({
    relationalDb: db,
  } as unknown as IProcessorHostModule);
  const records = await createRecords({ id: "test-drive" } as PHDocumentHeader);
  expect(records).toHaveLength(1);
  return records[0];
}

describe("the calendar index's registration", () => {
  it("asks for calendars and rooms only, starts at current, and replays without state", async () => {
    const { filter, replayState, startFrom, id } = await register();
    expect(filter.documentType).toEqual([
      "calendar/calendar",
      "calendar/meeting-room",
    ]);
    expect(filter.scope).toContain("document");
    expect(startFrom).toBe("current");
    expect(replayState).toBe("operations");
    expect(id).toBe("calendar-index");
  });

  it("indexes the same events from a mixed history without the other types", async () => {
    const operations = [
      {
        documentId: "chat",
        documentType: "powerchat/message-bucket",
        type: "POST_MESSAGE",
        input: { id: "m" },
      },
      {
        documentId: "cal",
        documentType: "calendar/calendar",
        type: "SET_CALENDAR",
        input: { name: "Team", timezone: "UTC" },
      },
      {
        documentId: "cal",
        documentType: "calendar/calendar",
        type: "CREATE_EVENT",
        input: {
          id: "e1",
          title: "Standup",
          startAt: "2026-01-01T09:00:00.000Z",
          endAt: "2026-01-01T09:15:00.000Z",
        },
      },
    ].map((operation) => testOperation({ ...operation, scope: "global" }));

    const read = async (deliver: typeof operations) => {
      const { processor } = await register();
      await processor.onOperations(deliver);
      const store = (processor as CalendarIndex)["relationalDb"];
      const events = await store.selectFrom("events").selectAll().execute();
      const calendars = await store
        .selectFrom("calendars")
        .selectAll()
        .execute();
      await db.destroy();
      return { events, calendars };
    };

    const { filter } = await register();
    await db.destroy();
    const matching = operations.filter((o) =>
      filter.documentType?.includes(o.context.documentType),
    );
    expect(matching).toHaveLength(2);
    const strip = ({
      events,
      calendars,
    }: Awaited<ReturnType<typeof read>>) => ({
      events: events.map(({ event_id, title, start_at }) => ({
        event_id,
        title,
        start_at,
      })),
      calendars: calendars.map(({ calendar_id, name }) => ({
        calendar_id,
        name,
      })),
    });
    const filtered = strip(await read(matching));
    expect(filtered).toEqual(strip(await read(operations)));
    expect(filtered.events).toHaveLength(1);
    db = createTestRelationalDb();
  });
});
