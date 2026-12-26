import { useMemo } from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import {
  addDays,
  addMinutes,
  dateKey,
  entriesBetween,
  formatDay,
  formatTime,
  formatWeekday,
  isBanner,
  isSameDay,
  monthDays,
} from "../lib/schedule.js";
import { EventChip, type OpenEntry } from "./EventChip.js";

const VISIBLE = 3;

export function MonthGrid({
  snapshot,
  date,
  me,
  canCreate,
  onOpen,
  onCreate,
  onSelectDay,
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  me: string;
  canCreate: boolean;
  onOpen: OpenEntry;
  onCreate: (start: Date, end: Date, allDay: boolean) => void;
  onSelectDay: (day: Date) => void;
}) {
  const days = useMemo(() => monthDays(date), [date]);
  const entries = useMemo(
    () => entriesBetween(snapshot.events, days[0], addDays(days[41], 1)),
    [snapshot.events, days],
  );
  const today = new Date();

  return (
    <div className="flex h-full min-h-[34rem] flex-col">
      <div className="grid grid-cols-7">
        {days.slice(0, 7).map((day) => (
          <span
            key={dateKey(day)}
            className="py-2 text-center text-xs text-(--cal-dim)"
          >
            {formatWeekday(day)}
          </span>
        ))}
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6">
        {days.map((day) => {
          const next = addDays(day, 1);
          const own = entries.filter(
            (entry) => entry.start < next && entry.end > day,
          );
          const shown = own.length > VISIBLE + 1 ? own.slice(0, VISIBLE) : own;
          const inMonth = day.getMonth() === date.getMonth();
          return (
            <div
              key={dateKey(day)}
              onClick={() => {
                if (!canCreate) return;
                const start = addMinutes(day, 9 * 60);
                onCreate(
                  start,
                  addMinutes(start, snapshot.defaultDurationMinutes),
                  false,
                );
              }}
              className={`min-w-0 overflow-hidden border-t border-l border-(--cal-line) px-1 pb-1 ${inMonth ? "" : "bg-(--cal-off) text-(--cal-dim)"}`}
            >
              <div className="flex justify-center py-1">
                <button
                  type="button"
                  aria-label={formatDay(day)}
                  aria-current={isSameDay(day, today) ? "date" : undefined}
                  onClick={(event) => {
                    event.stopPropagation();
                    onSelectDay(day);
                  }}
                  className={`grid size-7 place-items-center rounded-full text-xs tabular-nums ${isSameDay(day, today) ? "bg-(--cal-accent) font-semibold text-(--cal-on-accent)" : "hover:bg-(--cal-hover)"}`}
                >
                  {day.getDate()}
                </button>
              </div>
              <div className="space-y-0.5">
                {shown.map((entry) =>
                  isBanner(entry) ? (
                    <EventChip
                      key={entry.key}
                      entry={entry}
                      me={me}
                      onOpen={onOpen}
                      className="block w-full truncate rounded-md px-1.5 py-0.5 font-medium"
                    >
                      {entry.event.title}
                    </EventChip>
                  ) : (
                    <button
                      type="button"
                      key={entry.key}
                      data-hue={entry.event.color ?? ""}
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpen(
                          entry,
                          event.currentTarget.getBoundingClientRect(),
                        );
                      }}
                      className="flex w-full min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left text-xs text-(--cal-ink) hover:bg-(--cal-hover)"
                    >
                      <span className="size-2 shrink-0 rounded-full bg-(--hue)" />
                      <span className="shrink-0 text-(--cal-dim) tabular-nums max-lg:hidden">
                        {formatTime(entry.start)}
                      </span>
                      <span className="truncate font-medium">
                        {entry.event.title}
                      </span>
                    </button>
                  ),
                )}
                {own.length > shown.length && (
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onSelectDay(day);
                    }}
                    className="w-full rounded-md px-1.5 py-0.5 text-left text-xs font-medium text-(--cal-dim) hover:bg-(--cal-hover)"
                  >
                    {own.length - shown.length} more
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
