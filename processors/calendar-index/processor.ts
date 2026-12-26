import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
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

export class CalendarIndex extends RelationalDbProcessor<DB> {
  async onOperations(operations: OperationWithContext[]): Promise<void> {
    for (const { operation, context } of operations) {
      if (
        operation.action.type === "DELETE_DOCUMENT" ||
        operation.action.type === "PURGE_DOCUMENT"
      ) {
        const input = operation.action.input as { documentId?: string };
        const documentId = input.documentId ?? context.documentId;
        if (this.isNamespaceDrive(documentId)) {
          await this.dropNamespace();
          return;
        }
        await this.deleteDocumentRows(documentId);
        await this.relationalDb
          .deleteFrom("events")
          .where("calendar_id", "=", documentId)
          .execute();
        await this.relationalDb
          .deleteFrom("calendars")
          .where("calendar_id", "=", documentId)
          .execute();
        await this.relationalDb
          .deleteFrom("rooms")
          .where("room_id", "=", documentId)
          .execute();
        continue;
      }
      if (
        operation.action.type !== "CREATE_DOCUMENT" &&
        context.scope !== "global"
      ) {
        continue;
      }
      await this.relationalDb
        .insertInto("documents")
        .values({
          document_id: context.documentId,
          document_type: context.documentType,
          updated_at: operation.timestampUtcMs,
        })
        .onConflict((oc) =>
          oc
            .column("document_id")
            .doUpdateSet({ updated_at: operation.timestampUtcMs }),
        )
        .execute();
      // A rejected operation is in the history, but it changed nothing.
      if (operation.error) continue;
      const input = operation.action.input as Record<string, unknown>;
      if (context.documentType === "calendar/calendar") {
        if (operation.action.type === "SET_CALENDAR") {
          await this.relationalDb
            .insertInto("calendars")
            .values({
              calendar_id: context.documentId,
              drive_id: this._driveId ?? "",
              name: text(input.name),
              timezone: text(input.timezone, "UTC"),
            })
            .onConflict((oc) =>
              oc.column("calendar_id").doUpdateSet({
                name: text(input.name),
                timezone: text(input.timezone, "UTC"),
              }),
            )
            .execute();
        }
        if (operation.action.type === "CREATE_EVENT") {
          await this.relationalDb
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
          await this.relationalDb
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
          await this.relationalDb
            .updateTable("events")
            .set({ status: text(input.status, "PLANNED") })
            .where("calendar_id", "=", context.documentId)
            .where("event_id", "=", text(input.id))
            .execute();
        }
        if (operation.action.type === "REMOVE_EVENT") {
          await this.relationalDb
            .deleteFrom("events")
            .where("calendar_id", "=", context.documentId)
            .where("event_id", "=", text(input.id))
            .execute();
        }
      }
      if (context.documentType === "calendar/meeting-room") {
        if (operation.action.type === "SET_UP_ROOM") {
          await this.relationalDb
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
            await this.relationalDb
              .updateTable("rooms")
              .set(changes)
              .where("room_id", "=", context.documentId)
              .execute();
          }
        }
        if (operation.action.type === "JOIN_ROOM") {
          // The first person to join starts the room.
          await this.relationalDb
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
          await this.relationalDb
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
          await this.relationalDb
            .updateTable("rooms")
            .set({ ended_at: text(input.endedAt), locked: false })
            .where("room_id", "=", context.documentId)
            .execute();
        }
      }
    }
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  static override getNamespace(driveId: string): string {
    return super.getNamespace(driveId);
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
