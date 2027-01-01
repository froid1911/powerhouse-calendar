import { useMemo } from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import {
  addDays,
  dateKey,
  entriesBetween,
  formatShortMonth,
  formatRange,
  formatWeekday,
  isBanner,
  isSameDay,
  startOfDay,
  type Entry,
} from "../lib/schedule.js";
import { eventHue } from "../lib/private/calendars.js";
import { type OpenEntry } from "./EventChip.js";
import { Icon } from "./icons.js";
import { EventTitle } from "./private/EventTitle.js";
import { Avatar, Button } from "./ui.js";

const DAYS = 60;

export function Agenda({
  snapshot,
  date,
  onOpen,
  onJoin,
  onCreate,
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  onOpen: OpenEntry;
  onJoin: (entry: Entry) => void;
  onCreate?: () => void;
}) {
  const days = useMemo(() => {
    const first = startOfDay(date);
    const entries = entriesBetween(
      snapshot.events,
      first,
      addDays(first, DAYS),
    );
    return Array.from({ length: DAYS }, (_, index) => addDays(first, index))
      .map((day) => ({
        day,
        entries: entries.filter(
          (entry) => entry.start < addDays(day, 1) && entry.end > day,
        ),
      }))
      .filter((group) => group.entries.length > 0);
  }, [snapshot.events, date]);

  if (days.length === 0) {
    return (
      <div className="grid h-full place-items-center p-8 text-center">
        <div>
          <p className="text-lg font-medium">
            Nothing planned for the next {DAYS} days
          </p>
          {onCreate && (
            <Button
              variant="primary"
              icon="plus"
              className="mt-4"
              onClick={onCreate}
            >
              Create an event
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-2 py-2 sm:px-4!">
      {days.map(({ day, entries }) => {
        const today = isSameDay(day, new Date());
        return (
          <section
            key={dateKey(day)}
            className="flex gap-3 border-b border-(--cal-line) py-3 last:border-0 sm:gap-6!"
          >
            <header className="flex w-20 shrink-0 items-start gap-2.5 pt-1.5 sm:w-24!">
              <span
                className={`grid size-9 shrink-0 place-items-center rounded-full text-lg tabular-nums ${today ? "bg-(--cal-accent) text-(--cal-on-accent)" : ""}`}
              >
                {day.getDate()}
              </span>
              <span className="pt-1 text-xs leading-4 text-(--cal-dim)">
                {formatWeekday(day)}
                <span className="block">{formatShortMonth(day)}</span>
              </span>
            </header>
            <ul className="min-w-0 flex-1 space-y-0.5">
              {entries.map((entry) => (
                <li
                  key={entry.key}
                  data-hue={eventHue(entry.event)}
                  className="flex items-center rounded-xl pr-2 hover:bg-(--cal-hover)"
                >
                  <button
                    type="button"
                    onClick={(event) =>
                      onOpen(entry, event.currentTarget.getBoundingClientRect())
                    }
                    className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-0.5 px-3 py-2.5 text-left text-sm sm:flex-nowrap!"
                  >
                    <span className="size-3 shrink-0 rounded-full bg-(--hue)" />
                    <span className="shrink-0 text-(--cal-dim) tabular-nums sm:w-32">
                      {isBanner(entry)
                        ? "All day"
                        : formatRange(entry.start, entry.end)}
                    </span>
                    <span className="min-w-0 truncate font-medium">
                      <EventTitle event={entry.event} />
                    </span>
                    {entry.event.location && (
                      <span className="flex min-w-0 items-center gap-1 text-(--cal-dim) max-md:hidden!">
                        <Icon name="pin" className="text-base" />
                        <span className="truncate">{entry.event.location}</span>
                      </span>
                    )}
                    <span className="ml-auto flex -space-x-1.5 max-md:hidden!">
                      {!entry.event.isPrivate &&
                        entry.event.attendees
                          .slice(0, 4)
                          .map((attendee) => (
                            <Avatar
                              key={attendee.id}
                              id={attendee.id}
                              name={attendee.name}
                              className="size-6 text-[10px] ring-2 ring-(--cal-surface)"
                            />
                          ))}
                    </span>
                  </button>
                  {entry.event.conference !== "NONE" &&
                    entry.end > new Date() && (
                      <Button
                        variant="plain"
                        className="h-9 px-4"
                        onClick={() => onJoin(entry)}
                      >
                        Join
                      </Button>
                    )}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}
