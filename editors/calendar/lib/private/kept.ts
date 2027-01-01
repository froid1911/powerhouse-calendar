/**
 * Where a person's private calendar is: one text in what this browser keeps
 * for the site, the same for all its tabs.
 *
 * It isn't a document in Connect's own database, as Billing's private drafts
 * are. Each tab of Connect (6.3.21) holds that whole database in memory and
 * writes all of it back with its next change, so a tab that was open before
 * wipes what another one saved, without a word.
 */
import { readEvent, type PrivateEvent } from "./private-event.js";

const keyOf = (person: string) => `calendar:private:v1:${person.toLowerCase()}`;

/** The browser tells the other tabs of a change, but not the one that made it. */
const here = new Set<() => void>();

export function onKeptChange(onChange: () => void): () => void {
  here.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    here.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}
const tellHere = () => here.forEach((onChange) => onChange());

/** As it is kept, or null when there is none. */
export function keptText(person: string): string | null {
  try {
    return localStorage.getItem(keyOf(person));
  } catch {
    // This browser keeps nothing for the site.
    return null;
  }
}

/** Throws when it is damaged, so that nothing is saved over it. */
export function eventsIn(kept: string | null): PrivateEvent[] {
  if (kept === null) return [];
  const events = JSON.parse(kept) as unknown[];
  return events.flatMap((event) => readEvent(event) ?? []);
}

/** Throws when there is no room, and then changes nothing. */
export function keep(person: string, events: PrivateEvent[]): void {
  if (keptText(person) === null) askToStay();
  localStorage.setItem(keyOf(person), JSON.stringify(events));
  tellHere();
}

export function forget(person: string): void {
  localStorage.removeItem(keyOf(person));
  tellHere();
}

/** So that the browser doesn't clear it when the disk is full. It may refuse. */
function askToStay(): void {
  const { storage } = navigator as Partial<Navigator>;
  void storage
    ?.persisted?.()
    .then((isLasting) => isLasting || storage.persist())
    .catch(() => undefined);
}
