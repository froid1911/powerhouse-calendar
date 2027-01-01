/** Saves an event in the calendar it is meant for, or moves it there. */
import { nextEventId } from "../schedule.js";
import type { CalendarEvent, EventInput } from "../api.js";
import { kindOf, type CalendarKind, type Change } from "./calendars.js";

/** Makes one change and shows it. Reports a failure itself and gives false. */
export type Write = (
  calendar: CalendarKind,
  what: string,
  change: Change,
  onError?: (message: string) => void,
) => Promise<boolean>;

export type Saved = {
  /** As it is now in its calendar. */
  event?: CalendarEvent;
  /** It was moved, but is still in its old calendar too. What to say of it. */
  isLeft?: string;
};

const LEFT: Record<CalendarKind, string> = {
  shared:
    "The event is in your private calendar now, but we couldn't take it out of the shared one. Everyone here can still see it there. Delete it there.",
  private:
    "Everyone here can see the event now, but we couldn't take it out of your private calendar. Delete it there.",
};

/**
 * Null when nothing was saved. An event that moves is made in the new calendar
 * first and only then taken out of the old one, so it is never lost. There it
 * is a new event: links to the old one must not lead to a private one.
 */
export async function saveEvent(
  write: Write,
  to: CalendarKind,
  input: EventInput,
  existing?: CalendarEvent,
): Promise<Saved | null> {
  const from = existing && kindOf(existing);
  const stays = from === to;
  const id = existing && stays ? existing.id : nextEventId();
  const saved: Saved = {};
  const isSaved = await write(to, "save the event", async (store) => {
    const answer = await (stays
      ? store.updateEvent(id, input)
      : store.createEvent(id, input));
    saved.event = answer.events.find((event) => event.id === id);
    return answer;
  });
  if (!isSaved) return null;
  if (existing && from && !stays)
    await write(
      from,
      "take the event out",
      (store) => store.removeEvent(existing.id),
      () => {
        saved.isLeft = LEFT[from];
      },
    );
  return saved;
}
