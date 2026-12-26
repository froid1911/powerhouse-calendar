/** Pure calendar and meeting-room rules shared by API, reducers, and UI. */

export type CalendarRole = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
export type RoleAction =
  | "manageSettings"
  | "manageMembers"
  | "createEvent"
  | "editOwnEvent"
  | "editAnyEvent"
  | "joinRoom"
  | "startRoom"
  | "recordRoom"
  | "rsvp"
  | "chat";

export function can(
  role: CalendarRole,
  action: RoleAction,
  own: boolean,
): boolean {
  switch (action) {
    case "manageSettings":
    case "manageMembers":
    case "editAnyEvent":
    case "startRoom":
    case "recordRoom":
      return role === "OWNER" || role === "ADMIN";
    case "createEvent":
    case "joinRoom":
      return role !== "GUEST";
    case "editOwnEvent":
      return role !== "GUEST" && own;
    case "rsvp":
    case "chat":
      return true;
  }
}

export function overlaps(
  startAt: string,
  endAt: string,
  otherStartAt: string,
  otherEndAt: string,
): boolean {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  const otherStart = Date.parse(otherStartAt);
  const otherEnd = Date.parse(otherEndAt);
  return start < otherEnd && otherStart < end;
}

export function validRange(startAt: string, endAt: string): boolean {
  const start = Date.parse(startAt);
  const end = Date.parse(endAt);
  return Number.isFinite(start) && Number.isFinite(end) && end > start;
}

export type ConflictEvent = {
  startAt: string;
  endAt: string;
  status?: string | null;
};

export function conflictAt(
  events: readonly ConflictEvent[],
  startAt: string,
  endAt: string,
  ignore?: { startAt?: string; endAt?: string },
): string | null {
  for (const event of events) {
    if (event.status && event.status !== "PLANNED") continue;
    if (
      ignore &&
      event.startAt === ignore.startAt &&
      event.endAt === ignore.endAt
    )
      continue;
    if (overlaps(startAt, endAt, event.startAt, event.endAt))
      return event.startAt;
  }
  return null;
}

export function humanDuration(ms: number): string {
  const totalMinutes = Math.max(0, Math.round(ms / 60_000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes}m`;
  if (minutes === 0) return `${hours}h`;
  return `${hours}h ${minutes}m`;
}

export function nextRoundTime(now: Date, minutes = 30): Date {
  const ms = minutes * 60_000;
  return new Date(Math.ceil(now.getTime() / ms) * ms);
}

export function hasMeeting(roomId: string | null | undefined): boolean {
  return typeof roomId === "string" && roomId.length > 0;
}

/** Converts a date input value and time value to a UTC ISO string. */
export function localDateTimeToIso(date: string, time: string): string {
  const parsed = new Date(`${date}T${time}:00`);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString()
    : parsed.toISOString();
}

/** A compact label for a calendar event when the user only reads one line. */
export function eventSummary(
  title: string,
  startAt: string,
  endAt: string,
): string {
  return `${title.trim() || "Untitled"} · ${startAt.slice(11, 16)}–${endAt.slice(11, 16)}`;
}
