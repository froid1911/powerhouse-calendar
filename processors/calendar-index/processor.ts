import {
  deletedDocumentId,
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import type { Transaction } from "kysely";
import {
  inTurn,
  isIndexedType,
  serially,
  type DocumentReader,
  type DriveResolver,
  type StoredDocument,
} from "./catch-up.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";

/** The text columns hold 255 characters. */
function text(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value.slice(0, 255) : fallback;
}

function optionalText(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function flag(value: unknown): boolean {
  return value === true;
}

const EVENT_BATCH_SIZE = 200;

export type TrackedHead = {
  /** Last applied global operation index, or -1 after CREATE_DOCUMENT only. */
  head: number;
  /** Last live operation id applied, to skip duplicate deliveries across drives. */
  lastOpId?: string;
};

export type CalendarIndexDeps = {
  read?: DocumentReader;
  driveOf?: DriveResolver;
  tracker?: Map<string, TrackedHead>;
};

type CalendarGlobal = {
  name?: unknown;
  timezone?: unknown;
  events?: Array<{
    id?: unknown;
    title?: unknown;
    startAt?: unknown;
    endAt?: unknown;
    status?: unknown;
    roomId?: unknown;
    updatedAt?: unknown;
  }>;
};

type RoomGlobal = {
  calendarId?: unknown;
  eventId?: unknown;
  title?: unknown;
  startedBy?: unknown;
  startedAt?: unknown;
  endedAt?: unknown;
  locked?: unknown;
  recording?: unknown;
};

export class CalendarIndex extends RelationalDbProcessor<DB> {
  private readonly read: DocumentReader | undefined;
  private readonly driveOf: DriveResolver | undefined;
  private readonly tracker: Map<string, TrackedHead>;
  /** Rebuilds the tables from documents after `clear()`; the factory sets it. */
  refill: (() => Promise<void>) | undefined;
  /** Schedules a retry after a failed delivery; the factory sets it. */
  retry: (() => void) | undefined;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId?: string,
    deps: CalendarIndexDeps = {},
  ) {
    super(namespace, filter, relationalDb, driveId);
    this.read = deps.read;
    this.driveOf = deps.driveOf;
    this.tracker = deps.tracker ?? new Map<string, TrackedHead>();
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    // Group contiguous operations for the same document into one serialized
    // transaction so multi-action batches write `documents` once.
    let index = 0;
    while (index < operations.length) {
      const entry = operations[index];
      const deleted = deletedDocumentId(entry);
      if (deleted !== undefined) {
        index += 1;
        if (this.isNamespaceDrive(deleted)) {
          await this.dropNamespace();
          return;
        }
        try {
          await this.forget(deleted);
        } catch (error) {
          if (!this.retry) throw error;
          this.retry();
        }
        continue;
      }

      const documentId = entry.context.documentId;
      const group: OperationWithContext[] = [entry];
      index += 1;
      while (
        index < operations.length &&
        deletedDocumentId(operations[index]) === undefined &&
        operations[index].context.documentId === documentId
      ) {
        group.push(operations[index]);
        index += 1;
      }

      try {
        await serially(documentId, () =>
          this.applyGroupLocked(documentId, group),
        );
      } catch (error) {
        if (!this.retry) throw error;
        this.retry();
      }
    }
  }

  /**
   * Syncs a document's current state into the index if it is missing or behind.
   * It is read again here: a pass lists all documents first, and one that was
   * deleted since would come back and stay until the next start.
   */
  async syncDocument(listed: StoredDocument): Promise<boolean> {
    const { id } = listed.header;
    return serially(id, async () => {
      const document = this.read ? await this.read(id) : listed;
      return document ? this.syncDocumentLocked(document) : false;
    });
  }

  /** Deletes all rows belonging to a document. */
  async forget(documentId: string): Promise<void> {
    await serially(documentId, () => this.deleteDocumentLocked(documentId));
  }

  private async deleteDocumentLocked(documentId: string): Promise<void> {
    await this.relationalDb.transaction().execute(async (trx) => {
      await trx
        .deleteFrom("documents")
        .where("document_id", "=", documentId)
        .execute();
      await trx
        .deleteFrom("events")
        .where("calendar_id", "=", documentId)
        .execute();
      await trx
        .deleteFrom("calendars")
        .where("calendar_id", "=", documentId)
        .execute();
      await trx.deleteFrom("rooms").where("room_id", "=", documentId).execute();
    });
    this.tracker.delete(documentId);
  }

  private async readHeadLocked(documentId: string): Promise<number> {
    const tracked = this.tracker.get(documentId);
    if (tracked !== undefined) return tracked.head;
    const row = await this.relationalDb
      .selectFrom("documents")
      .select("head_operation_index")
      .where("document_id", "=", documentId)
      .executeTakeFirst();
    return row?.head_operation_index ?? -2;
  }

  private async applyGroupLocked(
    documentId: string,
    group: OperationWithContext[],
  ): Promise<void> {
    const relevant = group.filter(
      ({ operation, context }) =>
        operation.action.type === "CREATE_DOCUMENT" ||
        context.scope === "global",
    );
    if (relevant.length === 0) return;

    let tracked = this.tracker.get(documentId);
    let pending = relevant.filter(({ operation, context }) => {
      if (!tracked) return true;
      if (operation.action.type === "CREATE_DOCUMENT") {
        return tracked.head < 0 && tracked.lastOpId !== operation.id;
      }
      if (context.scope !== "global") return false;
      if (operation.index < tracked.head) return false;
      if (
        operation.index === tracked.head &&
        (tracked.lastOpId === undefined || tracked.lastOpId === operation.id)
      ) {
        return false;
      }
      return true;
    });
    if (pending.length === 0) return;

    const documentType = pending[0].context.documentType;
    const firstGlobal = pending.find(
      ({ context }) => context.scope === "global",
    );

    // If a global operation arrives while the index is empty or behind (before
    // background catch-up reached this document), sync from the document's
    // current state on the spot so earlier operations are never lost.
    if (firstGlobal && this.read && isIndexedType(documentType)) {
      const knownHead = await this.readHeadLocked(documentId);
      if (!tracked && knownHead >= 0) {
        pending = pending.filter(
          ({ operation, context }) =>
            context.scope !== "global" || operation.index > knownHead,
        );
        if (pending.length === 0) {
          this.tracker.set(documentId, {
            head: knownHead,
            lastOpId: relevant.at(-1)?.operation.id,
          });
          return;
        }
      }
      const nextGlobal = pending.find(
        ({ context }) => context.scope === "global",
      );
      const hasGap =
        nextGlobal !== undefined &&
        nextGlobal.operation.index > 0 &&
        (knownHead === -2 || nextGlobal.operation.index > knownHead + 1);
      if (hasGap) {
        const current = await this.read(documentId);
        if (current) {
          await this.syncDocumentLocked(current);
          tracked = this.tracker.get(documentId);
          const syncedHead = tracked?.head ?? -2;
          pending = pending.filter(
            ({ operation, context }) =>
              context.scope === "global" && operation.index > syncedHead,
          );
          if (pending.length === 0) {
            if (tracked) {
              this.tracker.set(documentId, {
                head: tracked.head,
                lastOpId: relevant.at(-1)?.operation.id,
              });
            }
            return;
          }
        }
      }
    }

    const needsDrive = pending.some(
      ({ operation, context }) =>
        !operation.error &&
        context.documentType === "calendar/calendar" &&
        operation.action.type === "SET_CALENDAR",
    );
    const resolvedDriveId = needsDrive
      ? ((await this.driveOf?.(documentId)) ?? this._driveId ?? "")
      : (this._driveId ?? "");

    let maxGlobalIndex: number | null = null;
    for (const { operation, context } of pending) {
      if (context.scope === "global") {
        maxGlobalIndex =
          maxGlobalIndex === null
            ? operation.index
            : Math.max(maxGlobalIndex, operation.index);
      }
    }
    const latestTimestamp = pending.at(-1)!.operation.timestampUtcMs;

    await this.relationalDb.transaction().execute(async (trx) => {
      if (maxGlobalIndex !== null) {
        await trx
          .insertInto("documents")
          .values({
            document_id: documentId,
            document_type: documentType,
            updated_at: latestTimestamp,
            head_operation_index: maxGlobalIndex,
          })
          .onConflict((oc) =>
            oc.column("document_id").doUpdateSet({
              updated_at: latestTimestamp,
              head_operation_index: maxGlobalIndex,
            }),
          )
          .execute();
      } else {
        await trx
          .insertInto("documents")
          .values({
            document_id: documentId,
            document_type: documentType,
            updated_at: latestTimestamp,
            head_operation_index: -1,
          })
          .onConflict((oc) =>
            oc.column("document_id").doUpdateSet({
              updated_at: latestTimestamp,
            }),
          )
          .execute();
      }

      for (const entry of pending) {
        // A rejected operation is in the history, but it changed nothing.
        if (entry.operation.error || entry.context.scope !== "global") continue;
        await this.applyOperation(trx, entry, resolvedDriveId);
      }
    });

    const nextHead =
      maxGlobalIndex !== null
        ? Math.max(tracked?.head ?? -1, maxGlobalIndex)
        : (tracked?.head ?? -1);
    this.tracker.set(documentId, {
      head: nextHead,
      lastOpId: pending.at(-1)?.operation.id,
    });
  }

  private async applyOperation(
    trx: Transaction<DB>,
    { operation, context }: OperationWithContext,
    driveId: string,
  ): Promise<void> {
    const input = operation.action.input as Record<string, unknown>;
    if (context.documentType === "calendar/calendar") {
      if (operation.action.type === "SET_CALENDAR") {
        await trx
          .insertInto("calendars")
          .values({
            calendar_id: context.documentId,
            drive_id: driveId,
            name: text(input.name),
            timezone: text(input.timezone, "UTC"),
          })
          .onConflict((oc) =>
            oc.column("calendar_id").doUpdateSet({
              drive_id: driveId,
              name: text(input.name),
              timezone: text(input.timezone, "UTC"),
            }),
          )
          .execute();
      }
      if (operation.action.type === "CREATE_EVENT") {
        await trx
          .insertInto("events")
          .values({
            event_id: text(input.id),
            calendar_id: context.documentId,
            title: text(input.title),
            start_at: text(input.startAt),
            end_at: text(input.endAt),
            status: "PLANNED",
            room_id: optionalText(input.roomId),
            updated_at: text(input.updatedAt, operation.timestampUtcMs),
          })
          .onConflict((oc) =>
            oc.columns(["calendar_id", "event_id"]).doUpdateSet({
              title: text(input.title),
              start_at: text(input.startAt),
              end_at: text(input.endAt),
              room_id: optionalText(input.roomId),
              updated_at: text(input.updatedAt, operation.timestampUtcMs),
            }),
          )
          .execute();
      }
      if (operation.action.type === "UPDATE_EVENT") {
        await trx
          .updateTable("events")
          .set({
            ...(typeof input.title === "string"
              ? { title: text(input.title) }
              : {}),
            ...(typeof input.startAt === "string"
              ? { start_at: text(input.startAt) }
              : {}),
            ...(typeof input.endAt === "string"
              ? { end_at: text(input.endAt) }
              : {}),
            ...(input.roomId === undefined
              ? {}
              : { room_id: optionalText(input.roomId) }),
            updated_at: text(input.updatedAt, operation.timestampUtcMs),
          })
          .where("calendar_id", "=", context.documentId)
          .where("event_id", "=", text(input.id))
          .execute();
      }
      if (operation.action.type === "SET_EVENT_STATUS") {
        await trx
          .updateTable("events")
          .set({ status: text(input.status, "PLANNED") })
          .where("calendar_id", "=", context.documentId)
          .where("event_id", "=", text(input.id))
          .execute();
      }
      if (operation.action.type === "REMOVE_EVENT") {
        await trx
          .deleteFrom("events")
          .where("calendar_id", "=", context.documentId)
          .where("event_id", "=", text(input.id))
          .execute();
      }
    }
    if (context.documentType === "calendar/meeting-room") {
      if (operation.action.type === "SET_UP_ROOM") {
        await trx
          .insertInto("rooms")
          .values({
            room_id: context.documentId,
            calendar_id: text(input.calendarId),
            event_id: optionalText(input.eventId),
            title: text(input.title),
            started_by: null,
            started_at: null,
            ended_at: null,
            locked: flag(input.locked),
            recording: flag(input.recording),
          })
          .onConflict((oc) =>
            oc.column("room_id").doUpdateSet({
              title: text(input.title),
              locked: flag(input.locked),
              recording: flag(input.recording),
            }),
          )
          .execute();
      }
      if (operation.action.type === "UPDATE_ROOM") {
        const changes = {
          ...(typeof input.title === "string"
            ? { title: text(input.title) }
            : {}),
          ...(typeof input.locked === "boolean"
            ? { locked: input.locked }
            : {}),
          ...(typeof input.recording === "boolean"
            ? { recording: input.recording }
            : {}),
        };
        if (Object.keys(changes).length > 0) {
          await trx
            .updateTable("rooms")
            .set(changes)
            .where("room_id", "=", context.documentId)
            .execute();
        }
      }
      if (operation.action.type === "JOIN_ROOM") {
        // The first person to join starts the room.
        await trx
          .updateTable("rooms")
          .set({
            started_by: text(input.id),
            started_at: text(input.joinedAt),
          })
          .where("room_id", "=", context.documentId)
          .where("started_by", "is", null)
          .execute();
      }
      if (operation.action.type === "START_ROOM") {
        await trx
          .updateTable("rooms")
          .set({
            started_by: text(input.startedBy),
            started_at: text(input.startedAt, operation.timestampUtcMs),
            ended_at: null,
          })
          .where("room_id", "=", context.documentId)
          .execute();
      }
      if (operation.action.type === "END_ROOM") {
        await trx
          .updateTable("rooms")
          .set({ ended_at: text(input.endedAt), locked: false })
          .where("room_id", "=", context.documentId)
          .execute();
      }
    }
  }

  private async syncDocumentLocked(document: StoredDocument): Promise<boolean> {
    const { id, documentType } = document.header;
    if (!isIndexedType(documentType)) return false;
    const expected = (document.header.revision?.global ?? 0) - 1;
    const currentHead = await this.readHeadLocked(id);
    if (currentHead >= expected) {
      this.tracker.set(id, { head: currentHead });
      return false;
    }

    const updatedAt = (
      document.header.lastModifiedAtUtcIso ??
      document.header.createdAtUtcIso ??
      new Date().toISOString()
    ).slice(0, 32);

    const driveId =
      documentType === "calendar/calendar"
        ? ((await this.driveOf?.(id)) ?? this._driveId ?? "")
        : "";

    await this.relationalDb.transaction().execute(async (trx) => {
      await trx
        .insertInto("documents")
        .values({
          document_id: id,
          document_type: documentType,
          updated_at: updatedAt,
          head_operation_index: expected,
        })
        .onConflict((oc) =>
          oc.column("document_id").doUpdateSet({
            document_type: documentType,
            updated_at: updatedAt,
            head_operation_index: expected,
          }),
        )
        .execute();

      if (documentType === "calendar/calendar") {
        const state = (document.state.global ?? {}) as CalendarGlobal;
        const name = text(state.name);
        if (name) {
          await trx
            .insertInto("calendars")
            .values({
              calendar_id: id,
              drive_id: driveId,
              name,
              timezone: text(state.timezone, "UTC"),
            })
            .onConflict((oc) =>
              oc.column("calendar_id").doUpdateSet({
                drive_id: driveId,
                name,
                timezone: text(state.timezone, "UTC"),
              }),
            )
            .execute();
        }

        const events = Array.isArray(state.events) ? state.events : [];
        const rows = events.map((event) => ({
          event_id: text(event.id),
          calendar_id: id,
          title: text(event.title),
          start_at: text(event.startAt),
          end_at: text(event.endAt),
          status: text(event.status, "PLANNED"),
          room_id: optionalText(event.roomId),
          updated_at: text(event.updatedAt, updatedAt),
        }));
        await trx.deleteFrom("events").where("calendar_id", "=", id).execute();
        for (let offset = 0; offset < rows.length; offset += EVENT_BATCH_SIZE) {
          const chunk = rows.slice(offset, offset + EVENT_BATCH_SIZE);
          await trx.insertInto("events").values(chunk).execute();
        }
      }

      if (documentType === "calendar/meeting-room") {
        const state = (document.state.global ?? {}) as RoomGlobal;
        const title = text(state.title);
        if (title) {
          await trx
            .insertInto("rooms")
            .values({
              room_id: id,
              calendar_id: text(state.calendarId),
              event_id: optionalText(state.eventId),
              title,
              started_by: optionalText(state.startedBy),
              started_at: optionalText(state.startedAt),
              ended_at: optionalText(state.endedAt),
              locked: flag(state.locked),
              recording: flag(state.recording),
            })
            .onConflict((oc) =>
              oc.column("room_id").doUpdateSet({
                calendar_id: text(state.calendarId),
                event_id: optionalText(state.eventId),
                title,
                started_by: optionalText(state.startedBy),
                started_at: optionalText(state.startedAt),
                ended_at: optionalText(state.endedAt),
                locked: flag(state.locked),
                recording: flag(state.recording),
              }),
            )
            .execute();
        }
      }
    });

    this.tracker.set(id, { head: expected });
    return true;
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** An admin's rerun rebuilds the tables from documents, since startFrom is current. */
  override async clear(): Promise<void> {
    await super.clear();
    this.tracker.clear();
    await this.refill?.();
  }

  /** One shared namespace for every drive. */
  static override getNamespace(_driveId: string): string {
    return "CalendarIndex";
  }

  override async initAndUpgrade(): Promise<void> {
    await inTurn(this._namespace, () => up(this.relationalDb));
  }
}
