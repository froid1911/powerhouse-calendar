/** The signed-in person's private calendar in this browser, for the screens. */
import { useMemo, useSyncExternalStore } from "react";
import type { CalendarEvent } from "../api.js";
import { plainError } from "../plain-error.js";
import type { Change } from "./calendars.js";
import { forget, keptText, onKeptChange } from "./kept.js";
import { DAMAGED, PrivateCalendar } from "./private-calendar.js";
import type { PrivateEvent } from "./private-event.js";

export type Mine = {
  /** "off": nobody is signed in. "damaged": it can't be read any more. */
  status: "ready" | "off" | "damaged";
  /** Whether there is one in this browser. */
  isMade: boolean;
  events: CalendarEvent[];
  error: string | null;
  run: (
    what: string,
    change: Change,
    onError?: (message: string) => void,
  ) => Promise<boolean>;
  /** Adds what isn't there yet. Gives how many, or null when it failed. */
  bringIn: (
    events: PrivateEvent[],
    onError: (message: string) => void,
  ) => Promise<number | null>;
  /** Takes all of it away. The next event makes a new one. */
  remove: () => void;
};

const NOTHING: CalendarEvent[] = [];
const none = () => null;

export function usePrivateCalendar(
  reader: { id: string; name: string; signedIn: boolean },
  notify: (message: string, type: "error") => void,
): Mine {
  const { id, name, signedIn } = reader;
  const calendar = useMemo(() => new PrivateCalendar({ id, name }), [id, name]);
  const kept = useSyncExternalStore(
    onKeptChange,
    () => (signedIn ? keptText(id) : null),
    none,
  );
  const read = useMemo((): Pick<Mine, "status" | "events" | "error"> => {
    if (kept === null) return { status: "ready", events: NOTHING, error: null };
    try {
      return { status: "ready", events: calendar.get().events, error: null };
    } catch {
      return { status: "damaged", events: NOTHING, error: DAMAGED };
    }
  }, [kept, calendar]);

  const change = async <Answer>(
    what: string,
    act: () => Promise<Answer>,
    onError = (message: string) => notify(message, "error"),
  ): Promise<Answer | null> => {
    try {
      if (!signedIn) throw new Error("Please sign in again.");
      return await act();
    } catch (cause) {
      onError(plainError(cause, what));
      return null;
    }
  };

  return {
    ...read,
    status: signedIn ? read.status : "off",
    isMade: kept !== null,
    run: async (what, act, onError) =>
      (await change(what, () => act(calendar), onError)) !== null,
    bringIn: async (events, onError) => {
      if (read.status === "damaged") forget(id);
      const answer = await change(
        "bring in the copy",
        () => calendar.bringIn(events),
        onError,
      );
      return answer?.added ?? null;
    },
    remove: () => {
      if (signedIn) forget(id);
    },
  };
}
