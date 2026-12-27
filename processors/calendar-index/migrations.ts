import {
  namespaceSchemaOf,
  type IRelationalDb,
} from "@powerhousedao/shared/processors";
import { sql } from "kysely";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("documents")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("document_type", "varchar(255)", (col) => col.notNull())
    .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
    .addColumn("head_operation_index", "integer")
    .ifNotExists()
    .execute();
  // An index from an older version has no head_operation_index column yet.
  const schema = namespaceSchemaOf(db as never);
  const documents = sql.table(schema ? `${schema}.documents` : "documents");
  await sql`alter table ${documents} add column if not exists head_operation_index integer`.execute(
    db as never,
  );
  await db.schema
    .createTable("calendars")
    .addColumn("calendar_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("drive_id", "varchar(255)", (col) => col.notNull())
    .addColumn("name", "varchar(255)", (col) => col.notNull())
    .addColumn("timezone", "varchar(64)", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("events")
    .addColumn("event_id", "varchar(255)", (col) => col.notNull())
    .addColumn("calendar_id", "varchar(255)", (col) => col.notNull())
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("start_at", "varchar(64)", (col) => col.notNull())
    .addColumn("end_at", "varchar(64)", (col) => col.notNull())
    .addColumn("status", "varchar(32)", (col) => col.notNull())
    .addColumn("room_id", "varchar(255)")
    .addColumn("updated_at", "varchar(32)", (col) => col.notNull())
    .addPrimaryKeyConstraint("events_pk", ["calendar_id", "event_id"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("events_calendar_time")
    .on("events")
    .columns(["calendar_id", "start_at"])
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("rooms")
    .addColumn("room_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("calendar_id", "varchar(255)", (col) => col.notNull())
    .addColumn("event_id", "varchar(255)")
    .addColumn("title", "varchar(255)", (col) => col.notNull())
    .addColumn("started_by", "varchar(255)")
    .addColumn("started_at", "varchar(32)")
    .addColumn("ended_at", "varchar(32)")
    .addColumn("locked", "boolean", (col) => col.notNull().defaultTo(false))
    .addColumn("recording", "boolean", (col) => col.notNull().defaultTo(false))
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  await db.schema.dropTable("rooms").ifExists().execute();
  await db.schema.dropTable("events").ifExists().execute();
  await db.schema.dropTable("calendars").ifExists().execute();
  await db.schema.dropTable("documents").ifExists().execute();
}
