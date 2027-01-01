/**
 * Somebody's private calendar, kept only in this browser. It offers what the
 * screens use of the shared one (`CalendarApi`), and sends nothing anywhere.
 */
import type { CalendarEvent, EventInput } from "../api.js";
import type { EventStore } from "./calendars.js";
import { eventsIn, keep, keptText } from "./kept.js";
import {
  readEvent,
  shownEvent,
  type Owner,
  type PrivateEvent,
} from "./private-event.js";

type Answer = { events: CalendarEvent[] };

export const DAMAGED =
  "We can't read your private calendar in this browser any more. Bring in a copy, or start a new one.";

const now = () => new Date().toISOString();

function checked(event: unknown): PrivateEvent {
  const read = readEvent(event);
  if (!read) throw new Error("Check the event's times and try again.");
  return read;
}

export class PrivateCalendar implements EventStore<Answer> {
  constructor(private readonly owner: Owner) {}

  /** All private events. Throws when what is kept can't be read. */
  get(): Answer {
    return this.shown(this.read());
  }

  async createEvent(id: string, input: EventInput): Promise<Answer> {
    const event = checked({ ...input, id, updatedAt: now() });
    return this.save([...this.read(), event]);
  }

  /** Changes only the fields that are given. */
  async updateEvent(id: string, changes: Partial<EventInput>): Promise<Answer> {
    const events = this.read();
    if (!events.some((event) => event.id === id))
      throw new Error("This event isn't in your private calendar any more.");
    return this.save(
      events.map((event) =>
        event.id === id
          ? checked({ ...event, ...changes, updatedAt: now() })
          : event,
      ),
    );
  }

  async removeEvent(id: string): Promise<Answer> {
    return this.save(this.read().filter((event) => event.id !== id));
  }

  /** Adds the events of a copy that aren't here yet. Gives how many. */
  async bringIn(copy: PrivateEvent[]): Promise<Answer & { added: number }> {
    const events = new Map(this.read().map((event) => [event.id, event]));
    const before = events.size;
    for (const event of copy)
      if (!events.has(event.id)) events.set(event.id, event);
    const answer = this.save([...events.values()]);
    return { ...answer, added: events.size - before };
  }

  private shown = (events: PrivateEvent[]): Answer => ({
    events: events.map((event) => shownEvent(event, this.owner)),
  });

  /** Anew each time: another tab may have changed it. */
  private read(): PrivateEvent[] {
    try {
      return eventsIn(keptText(this.owner.id));
    } catch {
      throw new Error(DAMAGED);
    }
  }

  private save(events: PrivateEvent[]): Answer {
    try {
      keep(this.owner.id, events);
    } catch {
      throw new Error(
        "This browser has no room for it, or may not keep anything for this site. Free some space or change that in its settings, and try again.",
      );
    }
    return this.shown(events);
  }
}
