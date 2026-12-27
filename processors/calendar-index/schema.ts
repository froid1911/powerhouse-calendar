export interface DocumentsTable {
  document_id: string;
  document_type: string;
  updated_at: string;
  head_operation_index: number | null;
}

export interface CalendarsTable {
  calendar_id: string;
  drive_id: string;
  name: string;
  timezone: string;
}

export interface EventsTable {
  event_id: string;
  calendar_id: string;
  title: string;
  start_at: string;
  end_at: string;
  status: string;
  room_id: string | null;
  updated_at: string;
}

export interface RoomsTable {
  room_id: string;
  calendar_id: string;
  event_id: string | null;
  title: string;
  started_by: string | null;
  started_at: string | null;
  ended_at: string | null;
  locked: boolean;
  recording: boolean;
}

export interface DB {
  documents: DocumentsTable;
  calendars: CalendarsTable;
  events: EventsTable;
  rooms: RoomsTable;
}
