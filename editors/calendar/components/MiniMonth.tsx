import { useMemo, useState } from "react";
import {
  dateKey,
  formatDay,
  formatMonth,
  formatWeekday,
  isSameDay,
  monthDays,
  shiftDate,
} from "../lib/schedule.js";
import { useWeekStart } from "../lib/week-start.js";
import { IconButton } from "./ui.js";

/** The month's name, between the ways to the ones beside it. */
export function MonthHead({
  month,
  isLarge = false,
  onPage,
}: {
  month: Date;
  /** Under a finger. */
  isLarge?: boolean;
  onPage: (by: -1 | 1) => void;
}) {
  const size = isLarge ? "size-11" : "size-8 text-sm";
  return (
    <div className="flex items-center justify-between pl-2">
      <h2 className="text-sm font-medium">{formatMonth(month)}</h2>
      <div className="flex">
        <IconButton
          icon="left"
          label="Previous month"
          className={size}
          onClick={() => onPage(-1)}
        />
        <IconButton
          icon="right"
          label="Next month"
          className={size}
          onClick={() => onPage(1)}
        />
      </div>
    </div>
  );
}

const DAYS = "grid grid-cols-7 place-items-center tabular-nums";

/** The first letters of the weekdays, over the columns of `MonthDays`. */
export function WeekdayLetters({ isLarge = false }: { isLarge?: boolean }) {
  useWeekStart();
  return (
    <div className={`${DAYS} mt-1 ${isLarge ? "text-sm" : "text-xs"}`}>
      {monthDays(new Date())
        .slice(0, 7)
        .map((day) => (
          <span key={day.getDay()} className="py-1 text-(--cal-dim)">
            {formatWeekday(day).slice(0, 1)}
          </span>
        ))}
    </div>
  );
}

/** The six weeks around a month, to pick a day from. */
export function MonthDays({
  month,
  selected,
  isLarge = false,
  onDate,
}: {
  month: Date;
  selected: Date;
  isLarge?: boolean;
  onDate: (date: Date) => void;
}) {
  const firstDay = useWeekStart();
  const days = useMemo(() => monthDays(month), [month, firstDay]);
  const today = new Date();
  return (
    <div
      className={`${DAYS} mt-0.5 gap-y-0.5 ${isLarge ? "text-sm" : "text-xs"}`}
    >
      {days.map((day) => {
        const isSelected = isSameDay(day, selected);
        return (
          <button
            key={dateKey(day)}
            type="button"
            aria-label={formatDay(day)}
            aria-pressed={isSelected}
            onClick={() => onDate(day)}
            className={`grid place-items-center rounded-full ${isLarge ? "size-10" : "size-8"} ${
              isSameDay(day, today)
                ? "bg-(--cal-accent) font-semibold text-(--cal-on-accent)"
                : isSelected
                  ? "bg-(--cal-soft) text-(--cal-on-soft)"
                  : `hover:bg-(--cal-hover) ${day.getMonth() === month.getMonth() ? "" : "text-(--cal-dim) opacity-60"}`
            }`}
          >
            {day.getDate()}
          </button>
        );
      })}
    </div>
  );
}

export function MiniMonth({
  date,
  onDate,
}: {
  date: Date;
  onDate: (date: Date) => void;
}) {
  const [shown, setShown] = useState(date);
  const [followed, setFollowed] = useState(date);
  // The small month follows the main view, and can be paged on its own.
  if (followed !== date) {
    setFollowed(date);
    setShown(date);
  }
  return (
    <section aria-label="Pick a date">
      <MonthHead
        month={shown}
        onPage={(by) => setShown(shiftDate(shown, "month", by))}
      />
      <WeekdayLetters />
      <MonthDays month={shown} selected={date} onDate={onDate} />
    </section>
  );
}
