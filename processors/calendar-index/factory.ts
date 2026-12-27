import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  catchUp,
  driveResolver,
  recovery,
  strictDocumentViewReader,
} from "./catch-up.js";
import { CalendarIndex, type TrackedHead } from "./processor.js";
import type { DB } from "./schema.js";

const NAMESPACE = CalendarIndex.getNamespace("");

let opened: Promise<IRelationalDb<DB>> | undefined;
/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let tracker: Map<string, TrackedHead> | undefined;

export const calendarIndexFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  let pass: ReturnType<typeof recovery> | undefined;
  return async (driveHeader: PHDocumentHeader) => {
    if (openedFor !== module.relationalDb) {
      openedFor = module.relationalDb;
      opened = undefined;
      tracker = undefined;
    }
    opened ??= module.relationalDb.createNamespace<DB>(NAMESPACE);
    tracker ??= new Map();
    let store: IRelationalDb<DB>;
    try {
      store = await opened;
    } catch (error) {
      // The next drive tries again, or one failure would stop them all.
      opened = undefined;
      throw error;
    }

    // Only calendar and meeting room documents: drive deletions are delivered
    // to a drive's processors regardless of filter, so listing document-drive
    // would only bring every unrelated drive operation across all drives.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: ["calendar/calendar", "calendar/meeting-room"],
      // Scope "document" carries DELETE_DOCUMENT and PURGE_DOCUMENT.
      scope: ["global", "document"],
    };

    const hasHostReads =
      Boolean(module.read) && typeof module.getReadModel === "function";
    const read = hasHostReads ? strictDocumentViewReader(module) : undefined;
    const driveOf = hasHostReads ? driveResolver(module) : undefined;

    const processor = new CalendarIndex(
      NAMESPACE,
      filter,
      store,
      driveHeader.id,
      { read, driveOf, tracker },
    );

    await processor.initAndUpgrade();

    // Run background catch-up once per package load, started here (not in the
    // outer builder) so the host has already fixed where live deliveries begin.
    if (!pass && read) {
      pass = recovery(
        "Bringing the calendar index up to date",
        () => catchUp(store, module.read, read, processor),
        () => openedFor === module.relationalDb,
      );
      pass.run().catch(() => undefined);
    }
    processor.refill = pass?.run;
    processor.retry = pass?.retry;

    return [
      {
        processor,
        filter,
        // Every package version is a new processor to the host, once per drive.
        // Starting at `current` avoids replaying the whole operation log for
        // each drive while background catch-up fills any missed documents.
        startFrom: "current",
        // The host runs `operations` replays before slower ones.
        replayState: "operations",
        id: "calendar-index",
      },
    ];
  };
};
