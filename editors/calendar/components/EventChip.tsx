import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { eventHue } from "../lib/private/calendars.js";
import type { Entry } from "../lib/schedule.js";

export type OpenEntry = (entry: Entry, anchor: DOMRect) => void;

/** How the reader answered, which decides how the event is drawn. */
export function answerOf(
  entry: Entry,
  me: string,
): "yes" | "no" | "maybe" | "none" {
  const mine = entry.event.attendees.find((attendee) => attendee.id === me);
  if (!mine) return "yes";
  if (mine.response === "NO") return "no";
  if (mine.response === "MAYBE") return "maybe";
  return mine.response === "YES" ? "yes" : "none";
}

export function EventChip({
  entry,
  me,
  onOpen,
  label,
  children,
  className = "",
  style,
  onPointerDown,
}: {
  entry: Entry;
  me: string;
  onOpen: OpenEntry;
  /** For screen readers, where the chip shows less than it says. */
  label?: string;
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  onPointerDown?: (event: PointerEvent<HTMLButtonElement>) => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      data-hue={eventHue(entry.event)}
      data-answer={answerOf(entry, me)}
      style={style}
      onPointerDown={onPointerDown}
      onClick={(event) => {
        event.stopPropagation();
        onOpen(entry, event.currentTarget.getBoundingClientRect());
      }}
      className={`cal-event overflow-hidden text-left text-xs leading-4 transition-[filter] hover:brightness-105 ${className}`}
    >
      {children}
    </button>
  );
}
