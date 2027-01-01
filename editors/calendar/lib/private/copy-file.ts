/** A copy of a private calendar in a file: saved by its owner, and read again. */
import type { CalendarEvent } from "../api.js";
import { readEvent, type PrivateEvent } from "./private-event.js";

const KIND = "workos-private-calendar";
const VERSION = 1;
/** Far more than a calendar needs, and little enough to read at once. */
const MAX_BYTES = 20_000_000;

export type Copy = {
  events: PrivateEvent[];
  /** How many entries weren't events. */
  unreadable: number;
};

export const makeCopy = (events: CalendarEvent[], now = new Date()): string =>
  JSON.stringify(
    {
      ...{ kind: KIND, version: VERSION, savedAt: now.toISOString() },
      events: events.flatMap((event) => readEvent(event) ?? []),
    },
    null,
    2,
  );

/** Throws a sentence for people when the file isn't such a copy. */
export function readCopy(text: string): Copy {
  const wrong = new Error(
    "This file isn't a copy of a private calendar. Choose a file that you got from “Save a copy”.",
  );
  let file: { kind?: unknown; version?: unknown; events?: unknown } | null;
  try {
    file = JSON.parse(text) as typeof file;
  } catch {
    throw wrong;
  }
  if (file?.kind !== KIND || !Array.isArray(file.events)) throw wrong;
  if (file.version !== VERSION)
    throw new Error(
      "This copy comes from a newer version of the calendar. Reload the page and try again.",
    );
  const events = file.events.flatMap((event) => readEvent(event) ?? []);
  return { events, unreadable: file.events.length - events.length };
}

export async function readCopyFile(file: File): Promise<Copy> {
  if (file.size > MAX_BYTES)
    throw new Error("This file is too large to be a copy of a calendar.");
  return readCopy(await file.text());
}
