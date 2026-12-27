import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { CalendarIndex } from "./processor.js";

export const calendarIndexFactoryBuilder: ProcessorFactoryBuilder =
  (module: IProcessorHostModule) => async (driveHeader: PHDocumentHeader) => {
    // Create a namespace for the processor and the provided drive id
    const namespace = CalendarIndex.getNamespace(driveHeader.id);

    // Create a namespaced db for the processor
    const store =
      await module.relationalDb.createNamespace<CalendarIndex>(namespace);

    // Only what the index stores: a drive can hold far more of other types,
    // and every new package version reads its whole history again. Drives are
    // in it so that deleting one drops the namespace.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "calendar/calendar",
        "calendar/meeting-room",
        "powerhouse/document-drive",
      ],
      // Scope "document" carries DELETE_DOCUMENT and PURGE_DOCUMENT.
      scope: ["global", "document"],
    };

    // The drive id lets the processor drop its namespace on the drive's deletion
    const processor = new CalendarIndex(
      namespace,
      filter,
      store,
      driveHeader.id,
    );

    // Run the processor's migrations. Nothing in the runtime calls this, so
    // without it the first write hits a database with no tables.
    await processor.initAndUpgrade();

    return [
      {
        processor,
        filter,
        // It reads each action's input, never a document's state, so a replay
        // needs none. The switchboard runs such replays before slower ones.
        replayState: "operations",
      },
    ];
  };
