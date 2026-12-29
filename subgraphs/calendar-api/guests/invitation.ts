/** What an answer to an invitation was given for, and how long it is kept. */
import type { Repeating } from "../../../lib/recurrence.js";
import { lastOver } from "./meeting-time.js";
import { iso } from "./store.js";
import type { GuestAnswer, GuestResponse } from "./tables.js";

export const RESPONSES: readonly GuestResponse[] = ["YES", "MAYBE", "NO"];

type Dates = Pick<GuestAnswer, "last_date" | "first_start">;

/**
 * The event's time in one line, to see whether it is another one now. The end
 * of the repeats isn't in it: the dates before it are the same.
 */
export const timeOf = (event: Repeating): string =>
  [
    Date.parse(event.startAt),
    Date.parse(event.endAt),
    event.allDay ? "days" : "",
    event.recurrence ?? "",
    event.recurrence && !event.allDay ? event.timezone : "",
  ].join(" ");

/** The last date they know of. If the event was moved later, so was that. */
const lastKnown = (
  { last_date, first_start }: Dates,
  event: Repeating,
): number =>
  Date.parse(last_date) +
  Math.max(0, Date.parse(event.startAt) - Date.parse(first_start));

/** To be noted when they answer or open the link, for the date on the card. */
export const datesNow = (
  event: Repeating,
  over: number | null,
  before?: Dates,
): Dates => ({
  last_date: iso(
    Math.max(
      over ?? Date.parse(event.endAt),
      before ? lastKnown(before, event) : -Infinity,
    ),
  ),
  first_start: event.startAt,
});

/**
 * The end of the meeting that an answer belongs to. Of an event that repeats
 * for ever that is the last date they know of, and of a deleted one, too.
 */
export const endFor = (answer: Dates, event: Repeating | null): number =>
  event
    ? (lastOver(event) ?? lastKnown(answer, event))
    : Date.parse(answer.last_date);
