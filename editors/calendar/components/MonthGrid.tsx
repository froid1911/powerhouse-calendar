import { useEffect, useMemo, useRef } from "react";
import type { CalendarSnapshot } from "../lib/api.js";
import { revealed } from "../lib/mark.js";
import {
  addDays,
  dateKey,
  entriesBetween,
  formatDay,
  formatTime,
  formatWeekday,
  isBanner,
  isSameDay,
  monthDays,
} from "../lib/schedule.js";
import { eventHue } from "../lib/private/calendars.js";
import type { Plan } from "../lib/use-plan.js";
import { useWeekStart } from "../lib/week-start.js";
import { EventChip, type OpenEntry } from "./EventChip.js";
import { EventTitle } from "./private/EventTitle.js";

const VISIBLE = 3;
/** What the half-open card covers at the end of the month, as in TimeGrid. */
const CARD = 288;

export function MonthGrid({
  snapshot,
  date,
  me,
  plan,
  isSmall = false,
  onOpen,
  onPick,
  onOpenPlan,
  onSelectDay,
}: {
  snapshot: CalendarSnapshot;
  date: Date;
  me: string;
  /** The event that is being planned: its days are marked. */
  plan: Plan | null;
  /** On a phone, where a day has room for little more than the names. */
  isSmall?: boolean;
  onOpen: OpenEntry;
  /** A day was pressed, beside its events. */
  onPick: (day: Date) => void;
  /** A marked day was pressed. */
  onOpenPlan?: () => void;
  onSelectDay: (day: Date) => void;
}) {
  const firstDay = useWeekStart();
  const days = useMemo(() => monthDays(date), [date, firstDay]);
  const entries = useMemo(
    () => entriesBetween(snapshot.events, days[0], addDays(days[41], 1)),
    [snapshot.events, days],
  );
  const today = new Date();
  const scroller = useRef<HTMLDivElement>(null);
  const cells = useRef<HTMLDivElement>(null);
  const isPlanned = (day: Date) =>
    Boolean(plan && plan.range.start < addDays(day, 1) && plan.range.end > day);

  // The card comes from below, and the marked day stays in sight.
  const planId = plan?.id;
  useEffect(() => {
    const [area, grid] = [scroller.current, cells.current];
    const cell = grid?.children[days.findIndex(isPlanned)];
    if (!area || !grid || !(cell instanceof HTMLElement)) return;
    const box = cell.getBoundingClientRect();
    const from = grid.getBoundingClientRect().top;
    const top = revealed(
      { top: box.top - from, bottom: box.bottom - from },
      {
        top: area.scrollTop,
        height: area.clientHeight - grid.offsetTop,
        covered: CARD,
      },
    );
    if (top !== null) area.scrollTo({ top, behavior: "smooth" });
    // Only when it is marked.
  }, [planId]);

  const month = (
    <div className={`flex h-full flex-col ${isSmall ? "" : "min-h-[34rem]"}`}>
      <div
        className={`grid grid-cols-7 ${isSmall ? "" : "sticky top-0 z-20 bg-(--cal-surface)"}`}
      >
        {days.slice(0, 7).map((day) => (
          <span
            key={dateKey(day)}
            className="py-2 text-center text-xs text-(--cal-dim)"
          >
            {formatWeekday(day)}
          </span>
        ))}
      </div>
      <div
        ref={cells}
        className="isolate grid min-h-0 flex-1 grid-cols-7 grid-rows-6"
      >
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
              onClick={() => onPick(day)}
              className={`relative min-w-0 overflow-hidden border-t border-l border-(--cal-line) pb-1 ${isSmall ? "px-px" : "px-1"} ${inMonth ? "" : "bg-(--cal-off) text-(--cal-dim)"}`}
            >
              {isPlanned(day) && (
                <button
                  type="button"
                  data-mark={onOpenPlan && ""}
                  aria-label={`Planned: ${formatDay(day)}. Open the form`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenPlan?.();
                  }}
                  className="absolute inset-0.5 z-10 rounded-md border-2 border-(--cal-accent) bg-(--cal-accent)/15"
                />
              )}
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
                  isSmall || isBanner(entry) ? (
                    <EventChip
                      key={entry.key}
                      entry={entry}
                      me={me}
                      onOpen={onOpen}
                      className={`block w-full font-medium ${isSmall ? "rounded px-1 text-[10px]! leading-4! whitespace-nowrap" : "truncate rounded-md px-1.5 py-0.5"}`}
                    >
                      <EventTitle event={entry.event} />
                    </EventChip>
                  ) : (
                    <button
                      type="button"
                      key={entry.key}
                      data-hue={eventHue(entry.event)}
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
                        <EventTitle event={entry.event} />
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
                    className={`w-full rounded-md text-left font-medium text-(--cal-dim) hover:bg-(--cal-hover) ${isSmall ? "px-1 text-[10px]" : "px-1.5 py-0.5 text-xs"}`}
                  >
                    {isSmall ? "+" : ""}
                    {own.length - shown.length}
                    {isSmall ? "" : " more"}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
  if (isSmall) return month;
  return (
    <div
      ref={scroller}
      data-grid=""
      className="h-full overflow-y-auto overscroll-contain"
    >
      {month}
      {/* Room for the card. It goes slowly, or the month would jump. */}
      <div
        className={
          plan ? "" : "motion-safe:transition-[height] motion-safe:duration-200"
        }
        style={{ height: plan ? CARD : 0 }}
      />
    </div>
  );
}
