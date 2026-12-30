import { PGlite } from "@electric-sql/pglite";
import type { IProcessorHostModule } from "@powerhousedao/reactor-browser";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { PHDocumentHeader } from "document-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { processorFactory } from "./factory.js";

let db: IRelationalDb;

afterEach(async () => {
  vi.restoreAllMocks();
  await db.destroy();
});

describe("the package's processors on a server", () => {
  it("cost nothing for 11 drives: no cursor to move, no statement, no list of documents", async () => {
    db = createTestRelationalDb();
    const statements = vi.spyOn(PGlite.prototype, "query");
    const find = vi.fn(async () => ({ results: [], nextCursor: null }));
    const createRecords = await processorFactory({
      processorApp: "switchboard",
      relationalDb: db,
      read: { find },
      getReadModel: () => ({}),
    } as unknown as IProcessorHostModule);

    // The host keeps one cursor for each record and moves it on its own.
    let cursors = 0;
    for (let i = 1; i <= 11; i += 1) {
      const records = await createRecords({
        id: `drive-${i}`,
      } as PHDocumentHeader);
      cursors += records.length;
    }

    expect({
      cursors,
      statements: statements.mock.calls.length,
      lists: find.mock.calls.length,
    }).toEqual({ cursors: 0, statements: 0, lists: 0 });
  });
});
