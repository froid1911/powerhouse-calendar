import type { CalendarEvent } from "../../lib/api.js";
import { Icon } from "../icons.js";

type Titled = Pick<CalendarEvent, "title" | "isPrivate">;

/** For a label that takes the place of what is drawn. */
export const spokenTitle = ({ title, isPrivate }: Titled) =>
  isPrivate ? `Private: ${title}` : title;

/** The title of an event. A lock says that nobody else sees it. */
export function EventTitle({ event }: { event: Titled }) {
  if (!event.isPrivate) return event.title;
  return (
    // Beside an icon in the text, a narrow day would break the line.
    <span className="relative pl-[1.15em]">
      <Icon name="lock" className="absolute top-[0.08em] left-0" />
      <span className="sr-only">Private: </span>
      {event.title}
    </span>
  );
}
