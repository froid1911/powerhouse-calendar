/**
 * Recovery and catch-up for the calendar index. Because the host starts each
 * new package version at `current`, the index compares calendar and meeting
 * room documents against its own rows once per start and writes only what is
 * missing or behind, directly from each document's state.
 */
import type { IProcessorHostModuleBase } from "@powerhousedao/shared/processors";
import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

export const INDEXED_TYPES = [
  "calendar/calendar",
  "calendar/meeting-room",
] as const;

export type IndexedType = (typeof INDEXED_TYPES)[number];

export function isIndexedType(type: string): type is IndexedType {
  return type === "calendar/calendar" || type === "calendar/meeting-room";
}

export type StoredDocument = {
  header: {
    id: string;
    documentType: string;
    createdAtUtcIso?: string;
    lastModifiedAtUtcIso?: string;
    /** The next operation index of each scope. */
    revision?: Record<string, number>;
  };
  state: { global: unknown; document?: { isDeleted?: boolean } };
};

export type DocumentReader = (
  id: string,
) => Promise<StoredDocument | undefined>;

export type DriveResolver = (documentId: string) => Promise<string | undefined>;

type Paged<T> = { results: T[]; nextCursor?: string | null };

/** The read client method catch-up uses, as `module.read` offers it. */
export type DocumentSource = {
  find(
    search: { type: string },
    view?: { branch?: string },
    paging?: { cursor: string; limit: number },
  ): Promise<unknown>;
};

export type CatchUpTarget = {
  syncDocument(document: StoredDocument): Promise<boolean>;
  forget(documentId: string): Promise<void>;
};

const setupTurns = new Map<string, Promise<void>>();

/**
 * Runs schema migrations for one namespace one drive at a time: PostgreSQL
 * refuses concurrent `create table if not exists` on the same table.
 */
export function inTurn(
  namespace: string,
  setUp: () => Promise<void>,
): Promise<void> {
  const turn = (setupTurns.get(namespace) ?? Promise.resolve()).then(
    setUp,
    setUp,
  );
  setupTurns.set(namespace, turn);
  return turn;
}

const documentChains = new Map<string, Promise<unknown>>();

/**
 * Serializes writes to one document across drive instances and background
 * catch-up so two writers never interleave on the same document's rows.
 */
export async function serially<T>(
  documentId: string,
  run: () => Promise<T>,
): Promise<T> {
  const previous = documentChains.get(documentId) ?? Promise.resolve();
  const turn = previous.then(run, run);
  const settled = turn.then(
    () => undefined,
    () => undefined,
  );
  documentChains.set(documentId, settled);
  try {
    return await turn;
  } finally {
    if (documentChains.get(documentId) === settled)
      documentChains.delete(documentId);
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const ABSENT = new Set([
  "DocumentNotFoundError",
  "DocumentPurgedError",
  "DocumentDeletedError",
]);

const isAbsent = (error: unknown) =>
  typeof error === "object" &&
  error !== null &&
  ABSENT.has((error as { name?: unknown }).name as string);

const isDeleted = (document: StoredDocument) =>
  document.state.document?.isDeleted === true;

type DocumentView = { get(id: string): Promise<StoredDocument> };

/**
 * Reads documents through the reactor's `document-view` read model. Returns
 * undefined only when the document is absent or deleted; transient errors
 * throw so catch-up retries rather than dropping live rows.
 */
export function strictDocumentViewReader(
  module: IProcessorHostModuleBase,
): DocumentReader {
  const view = module.getReadModel<DocumentView>("document-view");
  return async (id) => {
    let document: StoredDocument;
    try {
      document = await view.get(id);
    } catch (error) {
      if (isAbsent(error)) return undefined;
      throw error;
    }
    return isDeleted(document) ? undefined : document;
  };
}

type DocumentIndexer = {
  getIncoming(
    documentId: string,
    types?: string[],
  ): Promise<{ results: { sourceId: string }[] }>;
};

/** Resolves the drive that holds a document via `document-indexer`. */
export function driveResolver(
  module: IProcessorHostModuleBase,
): DriveResolver | undefined {
  let indexer: DocumentIndexer | undefined;
  try {
    indexer = module.getReadModel<DocumentIndexer>("document-indexer");
  } catch {
    return undefined;
  }
  if (!indexer || typeof indexer.getIncoming !== "function") return undefined;
  return async (documentId) => {
    const incoming = await indexer.getIncoming(documentId, [
      "child",
      "drive/child",
    ]);
    return incoming.results[0]?.sourceId;
  };
}

/** Pages every document of one type without missing rows moved across pages. */
export async function* eachDocument(
  source: DocumentSource,
  type: string,
): AsyncGenerator<StoredDocument> {
  const seen = new Set<string>();
  for (let more = true; more;) {
    let cursor = "";
    let pages = 0;
    let fresh = 0;
    do {
      const { results, nextCursor } = (await source.find(
        { type },
        { branch: "main" },
        { cursor, limit: 32_000 },
      )) as Paged<StoredDocument>;
      pages += 1;
      for (const document of results) {
        if (seen.has(document.header.id)) continue;
        seen.add(document.header.id);
        fresh += 1;
        yield document;
      }
      cursor = nextCursor ?? "";
    } while (cursor);
    more = pages > 1 && fresh > 0;
  }
}

const RETRY_MS = 5_000;
const LONGEST_RETRY_MS = 10 * 60_000;

/**
 * Runs a background recovery pass and retries with exponential backoff while
 * it fails, stopping once `active()` turns false.
 */
export function recovery(
  what: string,
  task: () => Promise<void>,
  active: () => boolean,
): { run: () => Promise<void>; retry: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let wait = RETRY_MS;
  const retry = () => {
    if (timer || !active()) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (active()) run().catch(() => undefined);
    }, wait);
    if (typeof timer === "object") timer.unref();
    wait = Math.min(wait * 2, LONGEST_RETRY_MS);
  };
  const run = async () => {
    try {
      await task();
      wait = RETRY_MS;
    } catch (error) {
      console.warn(`${what} failed: ${messageOf(error)}`);
      retry();
      throw error;
    }
  };
  return { run, retry };
}

/**
 * Compares every calendar and meeting-room document against the index tables
 * once, syncing only rows that are missing or behind and dropping rows whose
 * documents were deleted while the index was stopped.
 */
export async function catchUp(
  db: Kysely<DB>,
  source: DocumentSource,
  read: DocumentReader,
  target: CatchUpTarget,
): Promise<void> {
  const failures: string[] = [];
  const attempt = async (id: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch (error) {
      failures.push(`${id}: ${messageOf(error)}`);
    }
  };

  // Read existing index rows before scanning documents so a document created
  // concurrently is never mistaken for deleted.
  const [docRows, calRows, roomRows] = await Promise.all([
    db
      .selectFrom("documents")
      .select(["document_id", "head_operation_index"])
      .where("document_type", "in", [...INDEXED_TYPES])
      .execute(),
    db.selectFrom("calendars").select("calendar_id").execute(),
    db.selectFrom("rooms").select("room_id").execute(),
  ]);

  const heads = new Map<string, number>();
  const existing = new Set<string>();
  for (const row of docRows) {
    heads.set(row.document_id, row.head_operation_index ?? -2);
    existing.add(row.document_id);
  }
  for (const row of calRows) existing.add(row.calendar_id);
  for (const row of roomRows) existing.add(row.room_id);

  for (const type of INDEXED_TYPES) {
    await attempt(type, async () => {
      for await (const document of eachDocument(source, type)) {
        const id = document.header.id;
        existing.delete(id);
        const expected = (document.header.revision?.global ?? 0) - 1;
        const head = heads.get(id) ?? -2;
        if (head < expected) {
          await attempt(id, () => target.syncDocument(document));
        }
      }
    });
  }

  for (const id of existing) {
    await attempt(id, async () => {
      if ((await read(id)) === undefined) await target.forget(id);
    });
  }

  if (failures.length > 0) throw new Error(failures.join("\n"));
}
