/** The two calendars somebody can have, and which of them this browser shows. */
import { useSyncExternalStore } from "react";
import type { CalendarEvent, CalendarSnapshot, EventInput } from "../api.js";

/** The team's calendar, or one's own that never leaves this browser. */
export type CalendarKind = "shared" | "private";
export type CalendarOption = { value: CalendarKind; label: string };
export type Shown = Record<CalendarKind, boolean>;

/** What both calendars can do with an event. */
export type EventStore<Answer extends { events: CalendarEvent[] }> = {
  createEvent(id: string, event: EventInput): Promise<Answer>;
  updateEvent(id: string, changes: Partial<EventInput>): Promise<Answer>;
  removeEvent(id: string): Promise<Answer>;
};
export type Change = <Answer extends { events: CalendarEvent[] }>(
  store: EventStore<Answer>,
) => Promise<Answer>;

export const kindOf = (
  event: Pick<CalendarEvent, "isPrivate">,
): CalendarKind => (event.isPrivate ? "private" : "shared");

/** The colour of an event: without one of its own, that of its calendar. */
export const eventHue = ({
  color,
  isPrivate,
}: Pick<CalendarEvent, "color" | "isPrivate">): string =>
  color || (isPrivate ? "private" : "");

const ALL: Shown = { shared: true, private: true };

/** One calendar for the views. Without private events it stays the same one. */
export function withPrivate(
  snapshot: CalendarSnapshot,
  mine: CalendarEvent[],
  shown = ALL,
): CalendarSnapshot {
  if (shown.shared && (mine.length === 0 || !shown.private)) return snapshot;
  const events = [
    ...(shown.shared ? snapshot.events : []),
    ...(shown.private ? mine : []),
  ];
  return { ...snapshot, events };
}

const KEY = "calendar:hidden";

function stored(): Shown {
  try {
    const hidden = localStorage.getItem(KEY)?.split(",") ?? [];
    return {
      shared: !hidden.includes("shared"),
      private: !hidden.includes("private"),
    };
  } catch {
    // Storage is blocked, or this isn't a browser.
    return ALL;
  }
}

let shown: Shown | null = null;
const listeners = new Set<() => void>();
const now = (): Shown => (shown ??= stored());

export function showCalendar(kind: CalendarKind, isShown: boolean): void {
  if (now()[kind] === isShown) return;
  const next = { ...now(), [kind]: isShown };
  shown = next;
  try {
    const hidden = (["shared", "private"] as const).filter((it) => !next[it]);
    localStorage.setItem(KEY, hidden.join());
  } catch {
    // Storage is blocked; the choice lasts until the page closes.
  }
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export const useShownCalendars = (): Shown =>
  useSyncExternalStore(subscribe, now, now);
