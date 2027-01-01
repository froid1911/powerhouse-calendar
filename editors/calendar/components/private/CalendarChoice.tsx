import { useId } from "react";
import type { CalendarEvent } from "../../lib/api.js";
import type { EventForm } from "../../lib/event-form.js";
import type { CalendarOption } from "../../lib/private/calendars.js";
import { Icon } from "../icons.js";

/** What it means to be in the chosen calendar, where that isn't plain. */
export function calendarNote(
  { calendar, conference }: EventForm,
  event?: CalendarEvent,
): string | null {
  const isMoved =
    event && calendar !== (event.isPrivate ? "private" : "shared");
  if (calendar === "private")
    return `Only you see this, and only in this browser.${isMoved ? " Others may have seen it already, and its guests are taken off." : ""}`;
  if (!isMoved) return null;
  return event.roomId && conference === "ROOM"
    ? "Everyone here will see it, and it gets a new meeting room."
    : "Everyone here will see it.";
}

/** In which calendar an event is. With only one there is nothing to choose. */
export function CalendarChoice({
  calendars,
  form,
  onChange,
}: {
  calendars: CalendarOption[];
  form: EventForm;
  onChange: (form: EventForm) => void;
}) {
  const name = useId();
  if (calendars.length < 2) return null;
  return (
    <div
      role="radiogroup"
      aria-label="Calendar"
      className="inline-flex max-w-full rounded-full bg-(--cal-hover) p-1 text-sm whitespace-nowrap pointer-coarse:p-0!"
    >
      {calendars.map(({ value, label }) => (
        <label
          key={value}
          className="flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-full px-4 has-checked:bg-(--cal-accent) has-checked:font-medium has-checked:text-(--cal-on-accent) has-focus-visible:outline-2 pointer-coarse:h-11!"
        >
          <input
            type="radio"
            name={name}
            className="sr-only"
            checked={form.calendar === value}
            onChange={() => onChange({ ...form, calendar: value })}
          />
          {value === "private" && <Icon name="lock" className="text-base" />}
          <span className="truncate">{label}</span>
        </label>
      ))}
    </div>
  );
}
